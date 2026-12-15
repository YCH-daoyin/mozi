import assert from 'node:assert/strict'
import { after, test } from 'node:test'

const mountedForks = []
after(async () => {
  while (mountedForks.length > 0) await mountedForks.pop()?.dispose()
})

import { Context } from '@deepseek-ai/cordis'

import { apply, inject, name } from '../lib/index.js'

/**
 * Route-level authorization tests.
 *
 * `authorizeWriter` already has unit tests; these mount the plugin and go
 * through `POST /copilot/budget/apply`, because the failure worth catching is
 * "the check exists but the route does not call it". Each refusal also asserts
 * that **nothing was written** — an authorization answer that arrives after the
 * write is not an authorization answer.
 */

/** A `ServerResponse` stand-in that records what the handler sent. */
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

/** An `IncomingMessage` stand-in yielding one JSON body. */
function fakeReq(payload, method = 'POST') {
  return {
    method,
    async *[Symbol.asyncIterator]() {
      yield Buffer.from(JSON.stringify(payload))
    },
  }
}

/** A budget face that reports a healthy single-node ledger. */
function budgetFace(limit = 10_000) {
  let live = limit
  return {
    active: true,
    singleNode: true,
    reservePerCall: 5_000,
    async snapshot() {
      return {
        limit: live, totalLimit: live, shardLimit: live,
        used: 0, reserved: 0, available: live, shardCount: 1, shardIndex: 0,
      }
    },
    async previewTotal(total) {
      return {
        previousTotal: live, previousShardLimit: live,
        totalLimit: total, shardLimit: total, used: 0, reserved: 0, available: total,
      }
    },
    async setTotal(total) { live = total },
  }
}

/**
 * Mount the plugin with fakes.
 * `rbacGuard: null` leaves the service unregistered (the "not mounted" case);
 * every other value is registered as the role lookup.
 */
async function mount({ rbacGuard = { roleOfSession: () => undefined }, budget, editor, audit, config = {} } = {}) {
  const ctx = new Context()
  const routes = new Map()
  const writes = []

  ctx.provide('webServer', {
    register: ({ path, handler }) => {
      routes.set(path, handler)
      return () => routes.delete(path)
    },
  })
  ctx.provide('connection', { authorizeIndex: () => true })
  ctx.provide('llm', {})
  if (rbacGuard !== null) ctx.provide('rbacGuard', rbacGuard)
  if (budget !== undefined) ctx.provide('tenantBudget', budget)
  if (editor !== undefined) ctx.provide('configEditor', editor)
  if (audit !== undefined) ctx.provide('auditBus', { emit: event => audit.push(event) })

  // `ctx.plugin` passes the object through without applying schema defaults, so
  // the test spells out every field the plugin reads.
  const fork = await ctx.plugin({ name, inject, apply }, {
    enabled: true,
    provider: 'deepseek-official',
    model: 'deepseek-chat',
    timeoutMs: 30_000,
    logEveryCall: false,
    prefix: '[copilot-test]',
    budgetEntryId: 'tenant-budget',
    writeRoles: ['admin'],
    reloadTimeoutMs: 5_000,
    reloadPollMs: 100,
    ...config,
  })
  mountedForks.push(fork)
  return { ctx, routes, writes }
}

/** A config-editor fake whose `edit` performs a reload, like the real one. */
function editorThatReloads(writes, { onEdited } = {}) {
  return {
    entries: () => [{ options: { id: 'tenant-budget' } }],
    async edit(_entry, change) {
      writes.push(change({ totalLimit: 10_000 }, {}))
      await onEdited?.()
    },
  }
}

/**
 * Invoke the route.
 *
 * The plugin's poll sleep is `unref`'d (correct in production, where the socket
 * holds the loop open), so the test keeps the event loop alive itself.
 */
const post = async (routes, payload) => {
  const res = fakeRes()
  const keepAlive = setInterval(() => {}, 20)
  try {
    await routes.get('/copilot/budget/apply')(fakeReq(payload), res)
  } finally {
    clearInterval(keepAlive)
  }
  return { status: res.status, body: JSON.parse(res.body) }
}

test('a non-admin role cannot change the budget (403, nothing written)', async () => {
  const writes = []
  const { routes } = await mount({
    rbacGuard: { roleOfSession: () => 'operator' },
    budget: budgetFace(),
    editor: editorThatReloads(writes),
  })

  const { status, body } = await post(routes, { total: 25_000, sessionId: 's-ops' })

  assert.equal(status, 403)
  assert.equal(body.error, 'role-forbidden')
  assert.equal(writes.length, 0, 'the write must not happen before authorization')
})

test('an anonymous session is refused, not given a default role (403)', async () => {
  const writes = []
  const { routes } = await mount({
    rbacGuard: { roleOfSession: () => undefined },
    budget: budgetFace(),
    editor: editorThatReloads(writes),
  })

  const { status, body } = await post(routes, { total: 25_000, sessionId: 's-anon' })

  assert.equal(status, 403)
  assert.equal(body.error, 'role-unknown')
  assert.equal(writes.length, 0)
})

test('without rbac-guard the route refuses with 503 instead of assuming (unmounted)', async () => {
  const writes = []
  const { routes } = await mount({
    rbacGuard: null,
    budget: budgetFace(),
    editor: editorThatReloads(writes),
  })

  const { status, body } = await post(routes, { total: 25_000, sessionId: 's-admin' })

  assert.equal(status, 503)
  assert.equal(body.error, 'role-unavailable')
  assert.equal(writes.length, 0)
})

test('a missing session id is refused before the lookup (403)', async () => {
  const writes = []
  const { routes } = await mount({
    rbacGuard: { roleOfSession: () => 'admin' },
    budget: budgetFace(),
    editor: editorThatReloads(writes),
  })

  const { status, body } = await post(routes, { total: 25_000 })

  assert.equal(status, 403)
  assert.equal(body.error, 'session-required')
  assert.equal(writes.length, 0)
})

test('an admin gets through the gate — the wiring is not refusing everything', async () => {
  const writes = []
  const { routes } = await mount({
    rbacGuard: { roleOfSession: () => 'admin' },
    budget: budgetFace(),
    // 稳定实例无法伪造"重载后换了对象"，所以这里期望的是 202：
    // 授权通过了、patch 写了，但回读验证明智地不肯说成功。
    editor: editorThatReloads(writes),
    config: { reloadTimeoutMs: 500, reloadPollMs: 10 },
  })

  const { status, body } = await post(routes, { total: 25_000, sessionId: 's-admin' })

  assert.equal(status, 202)
  assert.equal(body.code, 'reload-timeout')
  assert.equal(writes.length, 1, 'the gate opened: the patch was written exactly once')
  assert.equal(writes[0].totalLimit, 25_000)
})

test('a budget write leaves a record: who, what total, and whether the cap was seen', async () => {
  const writes = []
  const audit = []
  const { routes } = await mount({
    rbacGuard: { roleOfSession: () => 'admin', rules: () => ({ rules: [], defaultDecision: 'deny', roles: {}, roleDescriptions: { admin: '管理员' } }) },
    budget: budgetFace(),
    editor: editorThatReloads(writes),
    audit,
    config: { reloadTimeoutMs: 500, reloadPollMs: 10 },
  })

  const { status } = await post(routes, { total: 25_000, sessionId: 's-admin' })
  assert.equal(status, 202, 'this fake cannot prove the reload, so the write is unverified')

  assert.equal(audit.length, 1, 'one write, one record')
  const event = audit[0]
  assert.equal(event.type, 'budget/applied')
  assert.equal(event.role, 'admin')
  assert.equal(event.roleDescription, '管理员')
  assert.equal(event.after, 25_000)
  assert.equal(event.verified, false, 'the record must not claim a reload it never saw')
  assert.equal(event.path, 'totalLimit')
  assert.equal(typeof event.time, 'number')
})

test('the undo button reads as an undo in the record, not as another write', async () => {
  const writes = []
  const audit = []
  const { routes } = await mount({
    rbacGuard: { roleOfSession: () => 'admin' },
    budget: budgetFace(),
    editor: editorThatReloads(writes),
    audit,
    config: { reloadTimeoutMs: 500, reloadPollMs: 10 },
  })

  await post(routes, { total: 25_000, sessionId: 's-admin', undo: true, source: 'manual' })
  assert.equal(audit[0].type, 'budget/undo')
  assert.equal(audit[0].op, 'undo-total')
  assert.equal(audit[0].source, 'manual')

  // `/copilot/apply` spells it `intent.undo`; the budget route must understand both,
  // or an undo would be filed as a fresh raise.
  await post(routes, { total: 30_000, sessionId: 's-admin', intent: { undo: true, source: 'manual' } })
  assert.equal(audit[1].type, 'budget/undo')
})
