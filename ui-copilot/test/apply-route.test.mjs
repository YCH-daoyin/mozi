import assert from 'node:assert/strict'
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'

const mountedForks = []
after(async () => {
  while (mountedForks.length > 0) await mountedForks.pop()?.dispose()
})

import { Context } from '@deepseek-ai/cordis'
import { parse } from 'yaml'

import { decide, parseRulesDocument } from '../../rbac-guard/lib/rules.js'

import { apply, inject, name } from '../lib/index.js'

/**
 * `POST /copilot/apply`, end to end against a real file and the real engine.
 *
 * Two things only this level can prove: the **authorization gate is actually
 * called** by the route (not just unit-tested), and the **file on disk** ends up
 * in the state the response claims. The guard is a small fake that reads the file
 * on every `rules()` call — the same shape the real one has after a reload — and
 * evaluates with `rbac-guard`'s own `decide`, so verification compares the real
 * engine against itself.
 */

const POLICY = `# 演示策略
defaultDecision: deny
roles:
  operator:
    description: 运维人员
    rules:
      - tool: read
        decision: allow
      - tool: bash
        decision: ask
`

/** `ServerResponse` stand-in that records what the handler sent. */
function fakeRes() {
  const res = {
    status: 0,
    body: '',
    writableEnded: false,
    writeHead(status) { res.status = status },
    end(text) { res.body = text; res.writableEnded = true },
    once() {},
    on() {},
  }
  return res
}

/** `IncomingMessage` stand-in yielding one JSON body. */
function fakeReq(payload, method = 'POST') {
  return {
    method,
    async *[Symbol.asyncIterator]() {
      yield Buffer.from(JSON.stringify(payload))
    },
  }
}

/**
 * A guard that reads the file on demand.
 *
 * `frozen` keeps answering with the document it started with: the deployment
 * where `watchRulesFile` is off, or broken. That is the case the reload wait
 * exists for.
 */
function guardFace(path, { role = 'admin', frozen = false } = {}) {
  const loaded = parseRulesDocument(parse(readFileSync(path, 'utf8')))
  const active = () => (frozen ? loaded : parseRulesDocument(parse(readFileSync(path, 'utf8'))))
  return {
    roleOfSession: () => role,
    rulesPath: () => path,
    rules: () => active(),
    evaluate: (document, input) => decide(document ?? active(), input),
  }
}

/** Mount the plugin on a temp policy file. */
async function mount({ role = 'admin', frozen = false, config = {} } = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'copilot-apply-'))
  const path = join(dir, 'rbac.yaml')
  await writeFile(path, POLICY, { mode: 0o600 })

  const ctx = new Context()
  const routes = new Map()
  const auditEvents = []
  ctx.provide('auditBus', { emit(event) { auditEvents.push(event) } })
  ctx.provide('webServer', {
    register: ({ path: routePath, handler }) => {
      routes.set(routePath, handler)
      return () => routes.delete(routePath)
    },
  })
  ctx.provide('connection', { authorizeIndex: () => true })
  ctx.provide('llm', {})
  if (role !== null) ctx.provide('rbacGuard', guardFace(path, { role, frozen }))

  const fork = await ctx.plugin({ name, inject, apply }, {
    enabled: true,
    provider: 'deepseek-official',
    model: 'deepseek-chat',
    timeoutMs: 1_000,
    logEveryCall: false,
    prefix: '[copilot-apply-test]',
    budgetEntryId: 'tenant-budget',
    writeRoles: ['admin'],
    backupKeep: 5,
    reloadTimeoutMs: 1_000,
    reloadPollMs: 10,
    ...config,
  })
  mountedForks.push(fork)
  return { ctx, routes, path, dir, auditEvents }
}

/** Invoke the apply route; the plugin's poll sleep is unref'd, so keep the loop alive. */
async function post(routes, payload) {
  const res = fakeRes()
  const keepAlive = setInterval(() => {}, 20)
  try {
    await routes.get('/copilot/apply')(fakeReq(payload), res)
  } finally {
    clearInterval(keepAlive)
  }
  return { status: res.status, body: JSON.parse(res.body) }
}

const REPLACE = {
  op: 'replace',
  role: 'operator',
  index: 1,
  before: { tool: 'bash', decision: 'ask' },
  after: { tool: 'bash', decision: 'deny' },
}

test('a non-admin role cannot write, and the file is untouched', async () => {
  const { routes, path, dir } = await mount({ role: 'operator' })
  const { status, body } = await post(routes, { patch: REPLACE, sessionId: 's-ops' })

  assert.equal(status, 403)
  assert.equal(body.error, 'role-forbidden')
  assert.equal(await readFile(path, 'utf8'), POLICY)
  await rm(dir, { recursive: true, force: true })
})

test('an admin write lands on disk, takes a backup, and returns its inverse', async () => {
  const { routes, path, dir } = await mount()
  const { status, body } = await post(routes, { patch: REPLACE, sessionId: 's-admin' })

  assert.equal(status, 200)
  assert.equal(body.kind, 'applied')
  assert.equal(body.ok, true)

  const after = await readFile(path, 'utf8')
  assert.match(after, /- tool: bash\n {8}decision: deny/)
  assert.match(after, /# 演示策略/, 'comments survive the write')
  assert.equal(body.path, path)
  assert.ok(body.bytes > 0)
  assert.ok(body.probes > 0)

  assert.equal(await readFile(`${path}.bak`, 'utf8'), POLICY, 'the newest backup holds the pre-write file')
  assert.deepEqual(body.undo, [{ op: 'replace', role: 'operator', index: 1, before: { tool: 'bash', decision: 'deny' }, after: { tool: 'bash', decision: 'ask' } }])

  await rm(dir, { recursive: true, force: true })
})

test('undo goes through the same route and puts the file back', async () => {
  const { routes, path, dir } = await mount()
  const first = await post(routes, { patch: REPLACE, sessionId: 's-admin' })
  assert.equal(first.status, 200)

  const undone = await post(routes, { patches: first.body.undo, sessionId: 's-admin' })
  assert.equal(undone.status, 200)
  assert.equal(undone.body.kind, 'applied')
  assert.equal(await readFile(path, 'utf8'), POLICY, 'byte-for-byte the original')
  await rm(dir, { recursive: true, force: true })
})

test('a card built against an older file is refused with a conflict (409)', async () => {
  const { routes, path, dir } = await mount()
  // Someone else edits the file first: the same index now says something else.
  await writeFile(path, POLICY.replace('      - tool: bash\n        decision: ask\n', '      - tool: bash\n        decision: allow\n'))

  const { status, body } = await post(routes, { patch: REPLACE, sessionId: 's-admin' })
  assert.equal(status, 409)
  assert.equal(body.kind, 'conflict')
  assert.equal(body.code, 'rule-mismatch')
  assert.doesNotMatch(await readFile(path, 'utf8'), /decision: deny/, 'nothing was written')

  await rm(dir, { recursive: true, force: true })
})

test('a guard that never reloads triggers a rollback and the file goes back', async () => {
  const { routes, path, dir } = await mount({ frozen: true, config: { reloadTimeoutMs: 500, reloadPollMs: 10 } })
  const { status, body } = await post(routes, { patch: REPLACE, sessionId: 's-admin' })

  assert.equal(status, 500)
  assert.equal(body.kind, 'rolled-back')
  assert.equal(body.cause, 'reload-timeout')
  assert.equal(body.restored, true)
  assert.equal(await readFile(path, 'utf8'), POLICY)

  // Nothing is left lying around: the temp file was renamed or removed.
  const entries = await readdir(dir)
  assert.equal(entries.filter(entry => entry.endsWith('.tmp')).length, 0)
  await rm(dir, { recursive: true, force: true })
})

test('the documented fault hook makes the next write fail, once', async () => {
  process.env.COPILOT_APPLY_FAULT = 'verify-mismatch'
  try {
    const { routes, path, dir } = await mount()
    const injected = await post(routes, { patch: REPLACE, sessionId: 's-admin' })
    assert.equal(injected.status, 500)
    assert.equal(injected.body.cause, 'verify-mismatch')
    assert.equal(await readFile(path, 'utf8'), POLICY)

    // One-shot: the next write behaves normally again.
    const second = await post(routes, { patch: REPLACE, sessionId: 's-admin' })
    assert.equal(second.status, 200)
    await rm(dir, { recursive: true, force: true })
  } finally {
    delete process.env.COPILOT_APPLY_FAULT
  }
})

test('backups rotate and stop at five', async () => {
  const { routes, path, dir } = await mount()
  const states = []
  for (let round = 0; round < 6; round += 1) {
    const before = await readFile(path, 'utf8')
    states.push(before)
    const decision = round % 2 === 0 ? 'deny' : 'ask'
    const { status } = await post(routes, {
      patch: {
        op: 'replace',
        role: 'operator',
        index: 1,
        before: { tool: 'bash', decision: round % 2 === 0 ? 'ask' : 'deny' },
        after: { tool: 'bash', decision },
      },
      sessionId: 's-admin',
    })
    assert.equal(status, 200, `round ${round}`)
  }

  const entries = (await readdir(dir)).filter(entry => entry.includes('.bak'))
  assert.equal(entries.length, 5, `expected five backups, got ${entries.join(', ')}`)
  // Newest first: `.bak` is the state before the *last* write.
  assert.equal(await readFile(`${path}.bak`, 'utf8'), states.at(-1))
  assert.ok(entries.includes('rbac.yaml.bak.4'), 'the fifth slot exists')
  assert.ok(!entries.includes('rbac.yaml.bak.5'), 'and a sixth does not')

  await rm(dir, { recursive: true, force: true })
})

test('a successful write leaves one audit record naming who, what, and where', async () => {
  const { routes, path, dir, auditEvents } = await mount()
  const { status } = await post(routes, {
    patch: REPLACE,
    sessionId: 's-admin',
    intent: { utterance: '运维执行命令直接拒绝', source: 'plan' },
  })
  assert.equal(status, 200)

  assert.equal(auditEvents.length, 1)
  const [event] = auditEvents
  assert.equal(event.type, 'policy/applied')
  assert.equal(event.sessionId, 's-admin')
  assert.equal(event.role, 'admin')
  // The guard's fake declares no role descriptions, so the id travels alone here;
  // the business name is asserted in the audit unit tests and in rbac-guard's own.
  assert.equal(event.roleDescription, undefined)
  assert.equal(event.utterance, '运维执行命令直接拒绝')
  assert.equal(event.source, 'plan')
  assert.equal(event.op, 'replace')
  assert.equal(event.file, path)
  assert.equal(event.path, 'roles.operator[1]')
  assert.equal(event.before, JSON.stringify({ tool: 'bash', decision: 'ask' }))
  assert.equal(event.after, JSON.stringify({ tool: 'bash', decision: 'deny' }))
  assert.match(event.backup, /\.bak$/, 'the record says where the undo lives')
  await rm(dir, { recursive: true, force: true })
})

test('an undo is recorded as its own type', async () => {
  const { routes, dir, auditEvents } = await mount()
  const first = await post(routes, { patch: REPLACE, sessionId: 's-admin', intent: { source: 'plan' } })
  await post(routes, { patches: first.body.undo, sessionId: 's-admin', intent: { source: 'plan', undo: true } })

  assert.equal(auditEvents.length, 2)
  assert.equal(auditEvents[1].type, 'policy/undo')
  assert.equal(auditEvents[1].op, 'replace')
  await rm(dir, { recursive: true, force: true })
})

test('the manual gear writes through the same route, as one change', async () => {
  const { routes, path, dir, auditEvents } = await mount()
  const typed = POLICY.replace('      - tool: bash\n        decision: ask', '      - tool: bash\n        decision: deny')

  const { status, body } = await post(routes, {
    base: POLICY,
    text: typed,
    sessionId: 's-admin',
    intent: { source: 'manual' },
  })

  assert.equal(status, 200)
  assert.equal(body.kind, 'applied')
  assert.match(await readFile(path, 'utf8'), /decision: deny/)
  assert.equal(auditEvents.length, 1)
  assert.equal(auditEvents[0].source, 'manual')
  assert.equal(auditEvents[0].utterance, undefined, 'a hand edit has no sentence to quote')
  await rm(dir, { recursive: true, force: true })
})

test('a hand edit against a stale document is refused before the diff', async () => {
  const { routes, path, dir, auditEvents } = await mount()
  const typed = POLICY.replace('      - tool: bash\n        decision: ask', '      - tool: bash\n        decision: deny')
  // Someone else edits the file after the editor loaded it.
  await writeFile(path, `${POLICY}# 别人的改动\n`)

  const { status, body } = await post(routes, { base: POLICY, text: typed, sessionId: 's-admin' })
  assert.equal(status, 409)
  assert.equal(body.error, 'file-changed')
  assert.equal(auditEvents.length, 0)
  await rm(dir, { recursive: true, force: true })
})

test('a hand edit that is two changes is refused, not bundled', async () => {
  const { routes, path, dir, auditEvents } = await mount()
  const typed = POLICY
    .replace('defaultDecision: deny', 'defaultDecision: allow')
    .replace('      - tool: bash\n        decision: ask', '      - tool: bash\n        decision: deny')

  const { status, body } = await post(routes, { base: POLICY, text: typed, sessionId: 's-admin' })
  assert.equal(status, 422)
  assert.equal(body.error, 'multiple-changes')
  assert.equal(await readFile(path, 'utf8'), POLICY, 'nothing was written')
  assert.equal(auditEvents.length, 0)
  await rm(dir, { recursive: true, force: true })
})

test('/copilot/policy hands the editor the real document', async () => {
  const { routes, path, dir } = await mount()
  const res = fakeRes()
  await routes.get('/copilot/policy')({ method: 'GET' }, res)

  assert.equal(res.status, 200)
  const body = JSON.parse(res.body)
  assert.equal(body.ok, true)
  assert.equal(body.path, path)
  assert.equal(body.text, POLICY)
  assert.equal(body.bytes, Buffer.byteLength(POLICY))
  await rm(dir, { recursive: true, force: true })
})

// ── batch: the dead-rule cleanup ──────────────────────────────────────────

/** A policy with two decorations: a shadowed `read` and an exact duplicate. */
const DECORATED = `defaultDecision: deny
roles:
  operator:
    description: 运维人员
    rules:
      - tool: read
        decision: allow
      - tool: read
        decision: deny
        reason: 永远不会执行
  viewer:
    rules:
      - tool: read
        decision: allow
      - tool: read
        decision: allow
`

/** Mount on an explicit document. */
async function mountOn(text) {
  const dir = await mkdtemp(join(tmpdir(), 'copilot-batch-'))
  const path = join(dir, 'rbac.yaml')
  await writeFile(path, text, { mode: 0o600 })
  const ctx = new Context()
  const routes = new Map()
  const auditEvents = []
  ctx.provide('auditBus', { emit(event) { auditEvents.push(event) } })
  ctx.provide('webServer', {
    register: ({ path: routePath, handler }) => {
      routes.set(routePath, handler)
      return () => routes.delete(routePath)
    },
  })
  ctx.provide('connection', { authorizeIndex: () => true })
  ctx.provide('llm', {})
  ctx.provide('rbacGuard', guardFace(path, { role: 'admin' }))
  await ctx.plugin({ name, inject, apply }, {
    enabled: true,
    provider: 'deepseek-official',
    model: 'deepseek-chat',
    timeoutMs: 1_000,
    logEveryCall: false,
    prefix: '[copilot-batch-test]',
    budgetEntryId: 'tenant-budget',
    writeRoles: ['admin'],
    backupKeep: 5,
    reloadTimeoutMs: 1_000,
    reloadPollMs: 10,
  })
  return { routes, path, dir, auditEvents }
}

test('one card can delete several dead rules, atomically, with one inverse each', async () => {
  const { routes, path, dir, auditEvents } = await mountOn(DECORATED)
  const patches = [
    { op: 'remove', role: 'operator', index: 1, rule: { tool: 'read', decision: 'deny', reason: '永远不会执行' } },
    { op: 'remove', role: 'viewer', index: 1, rule: { tool: 'read', decision: 'allow' } },
  ]

  const { status, body } = await post(routes, {
    patches,
    sessionId: 's-admin',
    intent: { source: 'plan', utterance: '删掉那些永远不命中的冗余规矩', action: 'rbac.remove-dead-rules' },
  })

  assert.equal(status, 200)
  assert.equal(body.kind, 'applied')
  assert.equal(body.undo.length, 2, 'one inverse per change')
  const after = await readFile(path, 'utf8')
  assert.doesNotMatch(after, /永远不会执行/)
  assert.equal((after.match(/tool: read/g) ?? []).length, 2, 'one read rule left in each role')
  assert.equal(auditEvents.length, 2, 'one audit record per change: which rules went away matters')
  assert.ok(auditEvents.every(event => event.type === 'policy/applied'))

  await rm(dir, { recursive: true, force: true })
})

test('a cleanup whose removal would change behavior is refused, and nothing is written', async () => {
  // `bash ask` is *not* dead here: nothing above it covers bash. A card that claimed
  // otherwise must not get to delete it.
  const live = `defaultDecision: deny
roles:
  ops:
    rules:
      - tool: read
        decision: allow
      - tool: bash
        decision: ask
`
  const { routes, path, dir, auditEvents } = await mountOn(live)
  const { status, body } = await post(routes, {
    patches: [{ op: 'remove', role: 'ops', index: 1, rule: { tool: 'bash', decision: 'ask' } }],
    sessionId: 's-admin',
    intent: { source: 'plan', action: 'rbac.remove-dead-rules' },
  })

  assert.equal(status, 409)
  assert.equal(body.code, 'would-change-behavior')
  assert.equal(await readFile(path, 'utf8'), live, 'the file is untouched')
  assert.equal(auditEvents.length, 0)
  await rm(dir, { recursive: true, force: true })
})

test('undoing a batch puts every rule back where it was', async () => {
  const { routes, path, dir } = await mountOn(DECORATED)
  const patches = [
    { op: 'remove', role: 'operator', index: 1, rule: { tool: 'read', decision: 'deny', reason: '永远不会执行' } },
    { op: 'remove', role: 'viewer', index: 1, rule: { tool: 'read', decision: 'allow' } },
  ]
  const applied = await post(routes, {
    patches,
    sessionId: 's-admin',
    intent: { source: 'plan', action: 'rbac.remove-dead-rules' },
  })
  assert.equal(applied.status, 200)

  const undone = await post(routes, {
    patches: applied.body.undo,
    sessionId: 's-admin',
    intent: { source: 'plan', undo: true, action: 'rbac.remove-dead-rules' },
  })
  assert.equal(undone.status, 200)
  assert.equal(await readFile(path, 'utf8'), DECORATED, 'byte-for-byte, decorations included')
  await rm(dir, { recursive: true, force: true })
})

test('/copilot/policy/analyze answers with line numbers for the editor gutter', async () => {
  const { routes, dir } = await mountOn(DECORATED)
  const res = fakeRes()
  await routes.get('/copilot/policy/analyze')(fakeReq({ text: DECORATED }), res)

  assert.equal(res.status, 200)
  const body = JSON.parse(res.body)
  assert.equal(body.count, 2)
  assert.deepEqual(body.marks.map(mark => ({ line: mark.line, code: mark.code, role: mark.role })), [
    { line: 8, code: 'shadowed-rule', role: 'operator' },
    { line: 15, code: 'duplicate-rule', role: 'viewer' },
  ])
  assert.equal(DECORATED.split('\n')[7].trim(), '- tool: read', 'the mark sits on the rule line itself')

  // Unreadable text must not come back with guessed lines.
  const broken = fakeRes()
  await routes.get('/copilot/policy/analyze')(fakeReq({ text: 'roles: [unclosed\n' }), broken)
  assert.deepEqual(JSON.parse(broken.body).marks, [])

  await rm(dir, { recursive: true, force: true })
})

// ── the board ─────────────────────────────────────────────────────────────

test('the board page is a document, and its facts come from the endpoint', async () => {
  const { routes, dir } = await mountOn(DECORATED)

  const page = fakeRes()
  await routes.get('/copilot/dashboard')({ method: 'GET' }, page)
  assert.equal(page.status, 200)
  assert.match(page.body, /墨子 · 安全看板/)
  assert.match(page.body, /\/copilot\/dashboard\/facts/, 'the page fetches its numbers')
  assert.doesNotMatch(page.body, /roles\.operator/, 'no data is baked into the document')

  const facts = fakeRes()
  await routes.get('/copilot/dashboard/facts')({ method: 'GET' }, facts)
  assert.equal(facts.status, 200)
  const body = JSON.parse(facts.body)
  assert.equal(typeof body.now, 'number')
  assert.equal(typeof body.since, 'number')
  assert.equal(typeof body.scanned, 'number')
  assert.ok(Array.isArray(body.timeline))
  assert.equal(body.water.state, 'unavailable', 'no tenant-budget in this mount')

  await rm(dir, { recursive: true, force: true })
})

test('the board aggregates a ring of real rows', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'copilot-board-'))
  const path = join(dir, 'rbac.yaml')
  await writeFile(path, DECORATED, { mode: 0o600 })

  const now = Date.now()
  const rows = [
    { at: now - 3000, type: 'policy/denied', tool: 'bash', outcome: 'blocked', actor: '运维人员' },
    { at: now - 2000, type: 'policy/denied', tool: 'bash', outcome: 'blocked', actor: '运维人员' },
    { at: now - 1000, type: 'policy/asked', tool: 'write', outcome: 'asked', actor: '只读访客' },
    { at: now - 500, type: 'policy/applied', tool: 'rbac.yaml', outcome: 'policy', actor: '管理员', source: 'manual', path: 'roles.viewer[1]' },
  ]

  const ctx = new Context()
  const routes = new Map()
  ctx.provide('auditBus', { emit() {}, recent: () => rows })
  ctx.provide('webServer', {
    register: ({ path: routePath, handler }) => {
      routes.set(routePath, handler)
      return () => routes.delete(routePath)
    },
  })
  ctx.provide('connection', { authorizeIndex: () => true })
  ctx.provide('llm', {})
  ctx.provide('rbacGuard', guardFace(path, { role: 'admin' }))
  await ctx.plugin({ name, inject, apply }, {
    enabled: true,
    provider: 'deepseek-official',
    model: 'deepseek-chat',
    timeoutMs: 1_000,
    logEveryCall: false,
    prefix: '[copilot-board-test]',
    budgetEntryId: 'tenant-budget',
    writeRoles: ['admin'],
    backupKeep: 5,
    reloadTimeoutMs: 1_000,
    reloadPollMs: 10,
  })

  const res = fakeRes()
  await routes.get('/copilot/dashboard/facts')({ method: 'GET' }, res)
  const body = JSON.parse(res.body)

  assert.deepEqual(body.blockedByTool, [{ tool: 'bash', count: 2 }])
  assert.deepEqual(body.outcomes, { blocked: 2, asked: 1, failed: 0, ran: 0, policy: 1, budget: 0 })
  assert.deepEqual(body.actors, [
    { actor: '运维人员', total: 2, blocked: 2 },
    { actor: '只读访客', total: 1, blocked: 0 },
    { actor: '管理员', total: 1, blocked: 0 },
  ])
  assert.equal(body.timeline.length, 1)
  assert.deepEqual(body.timeline[0].roles, ['viewer'])
  assert.deepEqual(body.timeline[0].sources, ['manual'])
  assert.equal(body.timeline[0].actor, '管理员', 'the row named its actor, so it is shown by name')
  await rm(dir, { recursive: true, force: true })
})
