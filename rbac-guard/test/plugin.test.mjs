/**
 * Plugin wiring tests: what `apply` registers on a Cordis-shaped context, and
 * exactly which `PreToolDecision` each policy answer produces.
 *
 * P0 semantics under test: `allow` delegates, `deny` denies with RBAC_DENIED,
 * and `ask` fails closed with RBAC_APPROVAL_UNAVAILABLE until P2 wires
 * `ctx.approval`. The guard is the monotonic backstop for `deny` only.
 */

import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

import { apply, bindRole } from '../lib/index.js'
import {
  RBAC_APPROVAL_CANCELLED,
  RBAC_APPROVAL_DENIED,
  RBAC_APPROVAL_TIMEOUT,
  RBAC_APPROVAL_UNAVAILABLE,
  RBAC_DENIED,
  parseRulesDocument,
} from '../lib/rules.js'

const DOCUMENT = `defaultDecision: allow
roles:
  operator:
    - tool: bash
      command: '\\brm\\s+-[a-zA-Z]*[rf]'
      decision: ask
      reason: 破坏性删除需要人类确认
    - tool: write_file
      paths: ['/etc/**']
      decision: deny
      reason: 受保护路径
    - tool: '*'
      decision: allow
sessions:
  '*': operator
`

/** Mount the plugin against a temp rules file and return everything it registered. */
async function mount(body = DOCUMENT, options = {}) {
  const { services = {}, config = {} } = options
  const dir = mkdtempSync(join(tmpdir(), 'rbac-guard-'))
  const rulesFile = join(dir, 'rbac.yaml')
  writeFileSync(rulesFile, body, 'utf8')

  const handlers = new Map()
  const guards = []
  const logs = { info: [], warn: [] }
  const ctx = {
    on(event, listener) {
      handlers.set(event, listener)
      return () => true
    },
    get(key) {
      return services[key]
    },
    logger: {
      info: message => logs.info.push(message),
      warn: message => logs.warn.push(message),
    },
    tools: {
      guard(guard) {
        guards.push(guard)
        return () => true
      },
    },
    effect(callback) {
      return callback()
    },
  }

  apply(ctx, {
    enabled: true,
    rulesFile,
    onConfigError: 'deny-all',
    presetBinding: false,
    watchRulesFile: false,
    approvalTimeoutMs: 60000,
    enforceRoleProfiles: false,
    dangerFullAccessRoles: ['admin'],
    approvalPrompt: { en: 'Allow {tool} to run {operation}?', zh: '允许 {tool} 执行 {operation} 吗？' },
    ...config,
  })

  return {
    handlers,
    guards,
    logs,
    preExecute: handlers.get('tools/pre-execute'),
    cleanup: () => rm(dir, { recursive: true, force: true }),
  }
}

/** One execution object shaped like the pipeline's `ToolExecution`. */
function execution({ tool = 'bash', args = {}, sessionId = 'ses_1' } = {}) {
  const session = {
    id: sessionId,
    events: [],
    append(type, data) {
      this.events.push({ type, data })
    },
  }
  return {
    callId: 'call-1',
    rootCallId: 'call-1',
    name: tool,
    arguments: args,
    agent: { id: sessionId, session },
    token: Symbol('token'),
    signal: new AbortController().signal,
  }
}

test('registers a pre-execute listener and a monotonic guard', async () => {
  const mounted = await mount()
  try {
    assert.equal(typeof mounted.preExecute, 'function')
    assert.equal(mounted.guards.length, 1)
    assert.match(mounted.logs.info.join('\n'), /loaded 3 rule\(s\) from /)
  } finally {
    await mounted.cleanup()
  }
})

test('allows a call no rule objects to, by delegating to next()', async () => {
  const mounted = await mount()
  try {
    const exec = execution({ args: { command: 'ls -la' } })
    const downstream = { kind: 'allow' }
    let called = false
    const decision = await mounted.preExecute(exec, async () => {
      called = true
      return downstream
    })
    assert.equal(called, true)
    assert.equal(decision, downstream)
  } finally {
    await mounted.cleanup()
  }
})

test('denies a call with the rule reason and RBAC_DENIED', async () => {
  const mounted = await mount()
  try {
    const exec = execution({ tool: 'write_file', args: { path: '/etc/hosts', content: 'x' } })
    let called = false
    const decision = await mounted.preExecute(exec, async () => {
      called = true
      return { kind: 'allow' }
    })
    assert.equal(called, false, 'a denied call must never reach the tool body')
    assert.equal(decision.kind, 'deny')
    assert.equal(decision.reason, '受保护路径')
    assert.equal(decision.info.code, RBAC_DENIED)
    assert.equal(decision.info.name, 'RbacDeniedError')
  } finally {
    await mounted.cleanup()
  }
})

test('fails an ask rule closed until the approval channel exists', async () => {
  const mounted = await mount()
  try {
    const exec = execution({ args: { command: 'rm -rf /tmp/build' } })
    let called = false
    const decision = await mounted.preExecute(exec, async () => {
      called = true
      return { kind: 'allow' }
    })
    assert.equal(called, false)
    assert.equal(decision.kind, 'deny')
    assert.equal(decision.info.code, RBAC_APPROVAL_UNAVAILABLE)
    assert.match(decision.reason, /破坏性删除需要人类确认/)
    assert.match(decision.reason, /failing closed/)
  } finally {
    await mounted.cleanup()
  }
})

test('the guard denies only hard denials, never asks', async () => {
  const mounted = await mount()
  try {
    const guard = mounted.guards[0]

    const denied = guard(execution({ tool: 'write_file', args: { path: '/etc/shadow' } }))
    assert.equal(denied, '受保护路径')

    const asked = guard(execution({ args: { command: 'rm -rf /tmp/x' } }))
    assert.equal(asked, undefined, 'an ask decision is left to the approval channel')

    const allowed = guard(execution({ args: { command: 'ls' } }))
    assert.equal(allowed, undefined)
  } finally {
    await mounted.cleanup()
  }
})

test('stays inert — no listener, no guard, one warning — when no rules file is configured', () => {
  const handlers = new Map()
  const guards = []
  const warned = []
  const ctx = {
    on(event, listener) {
      handlers.set(event, listener)
      return () => true
    },
    logger: { info() {}, warn: message => warned.push(message) },
    tools: { guard(guard) {
      guards.push(guard)
      return () => true
    } },
  }

  apply(ctx, { enabled: true, rulesFile: '' })

  assert.equal(handlers.size, 0)
  assert.equal(guards.length, 0)
  assert.match(warned.join('\n'), /rulesFile is not configured/)
})

test('fails closed — denying every call — when the configured rules file cannot be read', async () => {
  const handlers = new Map()
  const guards = []
  const out = []
  const err = []
  const ctx = {
    on(event, listener) {
      handlers.set(event, listener)
      return () => true
    },
    logger: { info() {}, warn() {} },
    tools: { guard(guard) {
      guards.push(guard)
      return () => true
    } },
  }

  const originalLog = console.log
  const originalError = console.error
  console.log = message => out.push(String(message))
  console.error = message => err.push(String(message))
  try {
    apply(ctx, {
      enabled: true,
      rulesFile: join(tmpdir(), 'rbac-guard-missing', 'rbac.yaml'),
      onConfigError: 'deny-all',
    })
  } finally {
    console.log = originalLog
    console.error = originalError
  }

  assert.match(err.join('\n'), /RBAC_CONFIG_INVALID/)
  assert.match(err.join('\n'), /failing closed/)
  assert.match(out.join('\n'), /active but unconfigured/)
  assert.equal(guards.length, 1)

  let called = false
  const decision = await handlers.get('tools/pre-execute')(execution(), async () => {
    called = true
    return { kind: 'allow' }
  })
  assert.equal(called, false, 'no call may reach the tool body while the policy is unreadable')
  assert.equal(decision.kind, 'deny')
  assert.equal(decision.info.code, 'RBAC_CONFIG_INVALID')
  assert.equal(guards[0](execution()), decision.reason, 'the guard repeats the same denial')
})

test('onConfigError: fail-mount throws during activation instead', () => {
  const ctx = {
    on() {
      throw new Error('should not register anything')
    },
    logger: { info() {}, warn() {} },
    tools: { guard() { return () => true } },
  }
  const originalError = console.error
  console.error = () => {}
  try {
    assert.throws(
      () => apply(ctx, {
        enabled: true,
        rulesFile: join(tmpdir(), 'rbac-guard-missing', 'rbac.yaml'),
        onConfigError: 'fail-mount',
      }),
      /cannot read rules file/,
    )
  } finally {
    console.error = originalError
  }
})

test('disabled leaves the plugin completely inert even with a valid file', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'rbac-guard-'))
  const rulesFile = join(dir, 'rbac.yaml')
  writeFileSync(rulesFile, DOCUMENT, 'utf8')
  try {
    const handlers = new Map()
    const ctx = {
      on(event, listener) {
        handlers.set(event, listener)
        return () => true
      },
      logger: { info() {}, warn() {} },
      tools: { guard: () => () => true },
    }
    apply(ctx, { enabled: false, rulesFile })
    assert.equal(handlers.size, 0)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('bindRole lets an extra source (the future preset adapter) win over the session map', () => {
  const rules = parseRulesDocument({
    roles: { operator: [], admin: [], viewer: [] },
    sessions: { ses_1: 'viewer', '*': 'viewer' },
  })
  const exec = execution({ sessionId: 'ses_1' })

  const withoutSource = bindRole(rules)
  assert.equal(withoutSource(exec), 'viewer')

  const presetSource = candidate => (String(candidate.agent?.id) === 'ses_1' ? 'admin' : undefined)
  const withSource = bindRole(rules, [presetSource])
  assert.equal(withSource(exec), 'admin', 'explicit sources are consulted first')

  const stars = bindRole(parseRulesDocument({ roles: {}, sessions: { '*': 'operator' } }))
  assert.equal(stars(execution({ sessionId: 'ses_unmapped' })), 'operator')
})


/** A document where the session fallback and the preset disagree, to prove precedence. */
const PRESET_DOC = `defaultDecision: deny
roles:
  operator:
    - tool: bash
      decision: allow
  viewer:
    - tool: read
      decision: allow
sessions:
  '*': viewer
`

test('presetBinding takes the role from the Agent preset id before the session map', async () => {
  const mounted = await mount(PRESET_DOC, {
    services: { agentPresets: { presetForSession: () => 'operator' } },
    config: { presetBinding: true },
  })
  try {
    const decision = await mounted.preExecute(
      execution({ args: { command: 'ls' } }),
      async () => ({ kind: 'allow' }),
    )
    assert.equal(decision.kind, 'allow', 'preset operator may run bash; the * fallback (viewer) may not')

    const read = await mounted.preExecute(execution({ tool: 'read', args: {} }), async () => ({ kind: 'allow' }))
    assert.equal(read.kind, 'deny', 'operator has no read rule; whitelist default applies')
  } finally {
    await mounted.cleanup()
  }
})

test('a preset id the document does not define denies with RBAC_UNKNOWN_ROLE', async () => {
  const mounted = await mount(PRESET_DOC, {
    services: { agentPresets: { presetForSession: () => 'ghost' } },
    config: { presetBinding: true },
  })
  try {
    const decision = await mounted.preExecute(execution({ args: { command: 'ls' } }), async () => ({ kind: 'allow' }))
    assert.equal(decision.kind, 'deny')
    assert.equal(decision.info.code, 'RBAC_UNKNOWN_ROLE')
    assert.match(decision.reason, /"ghost"/)
  } finally {
    await mounted.cleanup()
  }
})

test('presetBinding off keeps the session mapping authoritative', async () => {
  const mounted = await mount(PRESET_DOC, {
    services: { agentPresets: { presetForSession: () => 'operator' } },
    config: { presetBinding: false },
  })
  try {
    const decision = await mounted.preExecute(execution({ args: { command: 'ls' } }), async () => ({ kind: 'allow' }))
    assert.equal(decision.kind, 'deny', 'viewer (sessions[*]) has no bash rule')
    assert.match(decision.reason, /defaultDecision=deny/)
  } finally {
    await mounted.cleanup()
  }
})

test('a mounted presetBinding without the service warns and falls back to sessions', async () => {
  const mounted = await mount(PRESET_DOC, { config: { presetBinding: true } })
  try {
    assert.match(mounted.logs.warn.join('\n'), /no agentPresets service/)
    const decision = await mounted.preExecute(execution({ tool: 'read', args: {} }), async () => ({ kind: 'allow' }))
    assert.equal(decision.kind, 'allow', 'viewer (sessions[*]) may read')
  } finally {
    await mounted.cleanup()
  }
})


// ── P2: ctx.approval wiring ────────────────────────────────────────────────

/** Mount with a recording fake approval service; `answer` decides the outcome. */
async function mountWithApproval(answer, config = {}) {
  const requests = []
  const mounted = await mount(DOCUMENT, {
    services: {
      approval: {
        async request(request) {
          requests.push(request)
          return answer(request)
        },
      },
    },
    config,
  })
  return { ...mounted, requests }
}

test('allowed-once lets the call proceed', async () => {
  const mounted = await mountWithApproval(() => 'allowed-once')
  try {
    const exec = execution({ args: { command: 'rm -rf /tmp/build' } })
    const downstream = { kind: 'allow' }
    const decision = await mounted.preExecute(exec, async () => downstream)
    assert.equal(decision, downstream)

    assert.equal(mounted.requests.length, 1)
    const request = mounted.requests[0]
    assert.equal(request.toolName, 'bash')
    assert.equal(request.callId, 'call-1')
    assert.equal(request.reason, '破坏性删除需要人类确认', 'the audit reason stays the rule text')
    assert.equal(request.displayReason.en, 'Allow bash to run rm -rf /tmp/build?')
    assert.equal(request.displayReason.zh, '允许 bash 执行 rm -rf /tmp/build 吗？')
  } finally {
    await mounted.cleanup()
  }
})

test('rejected denies with RBAC_APPROVAL_DENIED and never reaches the tool', async () => {
  const mounted = await mountWithApproval(() => 'rejected')
  try {
    let called = false
    const decision = await mounted.preExecute(execution({ args: { command: 'rm -rf /tmp/x' } }), async () => {
      called = true
      return { kind: 'allow' }
    })
    assert.equal(called, false)
    assert.equal(decision.kind, 'deny')
    assert.equal(decision.info.code, RBAC_APPROVAL_DENIED)
    assert.match(decision.reason, /rejected/)
  } finally {
    await mounted.cleanup()
  }
})

test('withdrawn approval denies with RBAC_APPROVAL_CANCELLED', async () => {
  const mounted = await mountWithApproval(() => 'cancelled')
  try {
    const decision = await mounted.preExecute(execution({ args: { command: 'rm -rf /tmp/x' } }), async () => ({ kind: 'allow' }))
    assert.equal(decision.kind, 'deny')
    assert.equal(decision.info.code, RBAC_APPROVAL_CANCELLED)
  } finally {
    await mounted.cleanup()
  }
})

test('unavailable answerer fails closed', async () => {
  const mounted = await mountWithApproval(() => 'unavailable')
  try {
    const decision = await mounted.preExecute(execution({ args: { command: 'rm -rf /tmp/x' } }), async () => ({ kind: 'allow' }))
    assert.equal(decision.kind, 'deny')
    assert.equal(decision.info.code, RBAC_APPROVAL_UNAVAILABLE)
    assert.match(decision.reason, /no approval answerer/)
  } finally {
    await mounted.cleanup()
  }
})

test('a throwing approval service fails closed too', async () => {
  const mounted = await mountWithApproval(() => {
    throw new Error('answerer exploded')
  })
  try {
    const decision = await mounted.preExecute(execution({ args: { command: 'rm -rf /tmp/x' } }), async () => ({ kind: 'allow' }))
    assert.equal(decision.kind, 'deny')
    assert.equal(decision.info.code, RBAC_APPROVAL_UNAVAILABLE)
  } finally {
    await mounted.cleanup()
  }
})

test('nobody answering before the deadline denies with RBAC_APPROVAL_TIMEOUT and aborts the request', async () => {
  let seenSignal
  const mounted = await mountWithApproval(
    (request) => {
      seenSignal = request.signal
      return new Promise(() => {})   // an answerer that never answers
    },
    { approvalTimeoutMs: 1000 },
  )
  try {
    const started = Date.now()
    const decision = await mounted.preExecute(execution({ args: { command: 'rm -rf /tmp/x' } }), async () => ({ kind: 'allow' }))
    const elapsed = Date.now() - started

    assert.equal(decision.kind, 'deny')
    assert.equal(decision.info.code, RBAC_APPROVAL_TIMEOUT)
    assert.match(decision.reason, /within 1000ms/)
    assert.ok(elapsed >= 950 && elapsed < 3000, `settled near the 1000ms budget, took ${elapsed}ms`)
    assert.equal(seenSignal.aborted, true, 'the request signal is aborted so the answerer can withdraw')
  } finally {
    await mounted.cleanup()
  }
})

test('a rule-level displayReason reaches the approval request', async () => {
  const doc = `defaultDecision: deny
roles:
  operator:
    - tool: bash
      decision: ask
      reason: 原始原因（进审计）
      displayReason:
        en: 'Delete the build cache?'
        zh: '要清空构建缓存吗？'
sessions:
  '*': operator
`
  const requests = []
  const mounted = await mount(doc, {
    services: { approval: { async request(request) { requests.push(request); return 'rejected' } } },
  })
  try {
    await mounted.preExecute(execution({ args: { command: 'rm -rf dist' } }), async () => ({ kind: 'allow' }))
    assert.equal(requests[0].reason, '原始原因（进审计）')
    assert.deepEqual(requests[0].displayReason, { en: 'Delete the build cache?', zh: '要清空构建缓存吗？' })
  } finally {
    await mounted.cleanup()
  }
})

test('cancelling the caller aborts the pending approval', async () => {
  let seenSignal
  const mounted = await mountWithApproval((request) => {
    seenSignal = request.signal
    return new Promise((resolve) => {
      request.signal.addEventListener('abort', () => resolve('cancelled'), { once: true })
    })
  })
  try {
    const controller = new AbortController()
    const exec = execution({ args: { command: 'rm -rf /tmp/x' } })
    exec.signal = controller.signal
    const pending = mounted.preExecute(exec, async () => ({ kind: 'allow' }))
    controller.abort()
    const decision = await pending
    assert.equal(seenSignal.aborted, true)
    assert.equal(decision.kind, 'deny')
    assert.equal(decision.info.code, RBAC_APPROVAL_CANCELLED)
  } finally {
    await mounted.cleanup()
  }
})


// ── P3: role → execution posture ───────────────────────────────────────────

/** A whitelist-shaped document with one profile per role. */
const PROFILE_DOC = `defaultDecision: deny
roles:
  viewer:
    - tool: read
      decision: allow
  admin:
    - tool: '*'
      decision: allow
sessions:
  '*': viewer
roleProfiles:
  viewer:
    sandbox: read-only
    approval: never
  admin:
    sandbox: danger-full-access
    approval: ask
`

test('the calling session is moved into its role posture before dispatch', async () => {
  const mounted = await mount(PROFILE_DOC, { config: { enforceRoleProfiles: true } })
  try {
    const exec = execution({ tool: 'read', args: {} })
    const decision = await mounted.preExecute(exec, async () => ({ kind: 'allow' }))

    assert.equal(decision.kind, 'allow')
    assert.deepEqual(exec.agent.session.events, [
      { type: 'sandbox/mode', data: { mode: 'read-only' } },
      { type: 'approval/policy', data: { policy: 'never' } },
    ])
  } finally {
    await mounted.cleanup()
  }
})

test('a second call in the same session appends nothing', async () => {
  const mounted = await mount(PROFILE_DOC, { config: { enforceRoleProfiles: true } })
  try {
    const exec = execution({ tool: 'read', args: {} })
    await mounted.preExecute(exec, async () => ({ kind: 'allow' }))
    const afterFirst = exec.agent.session.events.length
    await mounted.preExecute(exec, async () => ({ kind: 'allow' }))
    assert.equal(exec.agent.session.events.length, afterFirst)
  } finally {
    await mounted.cleanup()
  }
})

test('the live sandbox fold suppresses a redundant mode write', async () => {
  const mounted = await mount(PROFILE_DOC, {
    services: { sandboxPolicy: { overrideOf: () => 'read-only' } },
    config: { enforceRoleProfiles: true },
  })
  try {
    const exec = execution({ tool: 'read', args: {} })
    await mounted.preExecute(exec, async () => ({ kind: 'allow' }))
    assert.deepEqual(exec.agent.session.events, [{ type: 'approval/policy', data: { policy: 'never' } }])
  } finally {
    await mounted.cleanup()
  }
})

test('enforceRoleProfiles: false leaves the knobs alone', async () => {
  const mounted = await mount(PROFILE_DOC, { config: { enforceRoleProfiles: false } })
  try {
    const exec = execution({ tool: 'read', args: {} })
    await mounted.preExecute(exec, async () => ({ kind: 'allow' }))
    assert.deepEqual(exec.agent.session.events, [])
  } finally {
    await mounted.cleanup()
  }
})

test('a danger-full-access profile for a non-listed role fails the load (fail-closed)', async () => {
  const originalError = console.error
  const errors = []
  console.error = message => errors.push(String(message))
  let mounted
  try {
    mounted = await mount(PROFILE_DOC, {
      config: { enforceRoleProfiles: true, dangerFullAccessRoles: ['operator'] },
    })
  } finally {
    console.error = originalError
  }

  try {
    assert.match(errors.join('\n'), /danger-full-access.*only allowed for operator/s)

    let called = false
    const decision = await mounted.preExecute(execution({ tool: 'read', args: {} }), async () => {
      called = true
      return { kind: 'allow' }
    })
    assert.equal(called, false, 'a rejected policy denies every call')
    assert.equal(decision.info.code, 'RBAC_CONFIG_INVALID')
  } finally {
    await mounted.cleanup()
  }
})

test('an admin session may be moved to danger-full-access when allow-listed', async () => {
  const mounted = await mount(PROFILE_DOC, {
    config: { enforceRoleProfiles: true, dangerFullAccessRoles: ['admin'] },
  })
  try {
    // The mount accepted the profile: a normal call still decides by the rules.
    const viewer = await mounted.preExecute(execution({ tool: 'read', args: {} }), async () => ({ kind: 'allow' }))
    assert.equal(viewer.kind, 'allow')

    // The plugin's own binding is sessions[*] = viewer; the admin posture is
    // covered through the same reconciler the plugin installs.
    const rules = parseRulesDocument({
      defaultDecision: 'deny',
      roles: {
        viewer: [{ tool: 'read', decision: 'allow' }],
        admin: [{ tool: '*', decision: 'allow' }],
      },
      sessions: { '*': 'viewer' },
      roleProfiles: {
        viewer: { sandbox: 'read-only', approval: 'never' },
        admin: { sandbox: 'danger-full-access', approval: 'ask' },
      },
    })

    const { createProfileSync } = await import('../lib/profile.js')
    const session = { id: 'ses_admin', events: [], append(type, data) { this.events.push({ type, data }) } }
    createProfileSync({ profiles: () => rules.roleProfiles, overrideOf: () => undefined })(session, 'admin')

    assert.deepEqual(session.events, [
      { type: 'sandbox/mode', data: { mode: 'danger-full-access' } },
      { type: 'approval/policy', data: { policy: 'ask' } },
    ])
  } finally {
    await mounted.cleanup()
  }
})


// ── audit bus: policy events ───────────────────────────────────────────────

/** Mount with a recording audit bus (and optionally an approval service). */
async function mountWithBus({ answer, config = {}, approval = true } = {}) {
  const events = []
  const services = { auditBus: { emit: event => events.push(event) } }
  if (approval) {
    services.approval = {
      async request() {
        return answer === undefined ? 'rejected' : answer()
      },
    }
  }
  const mounted = await mount(DOCUMENT, { services, config })
  return { ...mounted, events }
}

test('publishes policy/denied with role, rule, and code', async () => {
  const mounted = await mountWithBus()
  try {
    const exec = execution({ tool: 'write_file', args: { path: '/etc/hosts' } })
    await mounted.preExecute(exec, async () => ({ kind: 'allow' }))

    assert.equal(mounted.events.length, 1)
    const [event] = mounted.events
    assert.equal(event.type, 'policy/denied')
    assert.equal(event.tool, 'write_file')
    assert.equal(event.callId, 'call-1')
    assert.equal(event.sessionId, 'ses_1')
    assert.equal(event.role, 'operator')
    assert.equal(event.rule, 1)
    assert.equal(event.code, 'RBAC_DENIED')
    assert.equal(event.reason, '受保护路径')
    assert.equal(event.schema, 1)
  } finally {
    await mounted.cleanup()
  }
})

test('an event carries the role’s business name when the document declares one', async () => {
  const named = `defaultDecision: allow
roles:
  operator:
    description: 运维人员
    rules:
      - tool: write_file
        paths: ['/etc/**']
        decision: deny
        reason: 受保护路径
sessions:
  '*': operator
`
  const events = []
  const mounted = await mount(named, { services: { auditBus: { emit: event => events.push(event) } } })
  try {
    await mounted.preExecute(execution({ tool: 'write_file', args: { path: '/etc/hosts' } }), async () => ({ kind: 'allow' }))
    assert.equal(events[0].role, 'operator', 'the id still travels: a consumer may need to match on it')
    assert.equal(events[0].roleDescription, '运维人员', 'and so does the name a person reads')
  } finally {
    await mounted.cleanup()
  }
})

test('publishes policy/asked then policy/approval on a grant', async () => {
  const mounted = await mountWithBus({ answer: () => 'allowed-once' })
  try {
    const exec = execution({ args: { command: 'rm -rf /tmp/build' } })
    const downstream = { kind: 'allow' }
    const decision = await mounted.preExecute(exec, async () => downstream)
    assert.equal(decision, downstream)

    assert.deepEqual(mounted.events.map(event => event.type), ['policy/asked', 'policy/approval'])
    const [asked, approval] = mounted.events
    assert.equal(asked.reason, '破坏性删除需要人类确认')
    assert.equal(asked.displayReason.en, 'Allow bash to run rm -rf /tmp/build?')
    assert.equal(approval.outcome, 'allowed-once')
    assert.equal(approval.code, undefined)
    assert.ok(approval.durationMs >= 0)
  } finally {
    await mounted.cleanup()
  }
})

test('policy/approval carries the denial code when the human rejects', async () => {
  const mounted = await mountWithBus({ answer: () => 'rejected' })
  try {
    const decision = await mounted.preExecute(execution({ args: { command: 'rm -rf /tmp/x' } }), async () => ({ kind: 'allow' }))
    assert.equal(decision.info.code, 'RBAC_APPROVAL_DENIED')

    const approval = mounted.events.at(-1)
    assert.equal(approval.type, 'policy/approval')
    assert.equal(approval.outcome, 'rejected')
    assert.equal(approval.code, 'RBAC_APPROVAL_DENIED')
  } finally {
    await mounted.cleanup()
  }
})

test('records no-service when no approval channel is mounted', async () => {
  const mounted = await mountWithBus({ approval: false })
  try {
    const decision = await mounted.preExecute(execution({ args: { command: 'rm -rf /tmp/x' } }), async () => ({ kind: 'allow' }))
    assert.equal(decision.info.code, 'RBAC_APPROVAL_UNAVAILABLE')

    assert.equal(mounted.events.length, 1, 'no asked event: the question was never put')
    assert.equal(mounted.events[0].type, 'policy/approval')
    assert.equal(mounted.events[0].outcome, 'no-service')
    assert.equal(mounted.events[0].code, 'RBAC_APPROVAL_UNAVAILABLE')
  } finally {
    await mounted.cleanup()
  }
})

test('records a timeout as its own outcome', async () => {
  const mounted = await mountWithBus({
    answer: () => new Promise(() => {}),
    config: { approvalTimeoutMs: 1000 },
  })
  try {
    const decision = await mounted.preExecute(execution({ args: { command: 'rm -rf /tmp/x' } }), async () => ({ kind: 'allow' }))
    assert.equal(decision.info.code, 'RBAC_APPROVAL_TIMEOUT')

    const approval = mounted.events.at(-1)
    assert.equal(approval.type, 'policy/approval')
    assert.equal(approval.outcome, 'timeout')
    assert.ok(approval.durationMs >= 950)
  } finally {
    await mounted.cleanup()
  }
})

test('without a bus nothing breaks, and a throwing bus changes no decision', async () => {
  const plain = await mount(DOCUMENT)
  try {
    const decision = await plain.preExecute(execution({ tool: 'write_file', args: { path: '/etc/hosts' } }), async () => ({ kind: 'allow' }))
    assert.equal(decision.kind, 'deny')
  } finally {
    await plain.cleanup()
  }

  const errors = []
  const original = console.error
  console.error = message => errors.push(String(message))
  let mounted
  try {
    mounted = await mount(DOCUMENT, { services: { auditBus: { emit() { throw new Error('bus down') } } } })
    const decision = await mounted.preExecute(execution({ tool: 'write_file', args: { path: '/etc/hosts' } }), async () => ({ kind: 'allow' }))
    assert.equal(decision.kind, 'deny', 'the verdict is unchanged')
  } finally {
    console.error = original
    await mounted?.cleanup()
  }
  assert.match(errors.join('\n'), /audit bus rejected a policy event/)
})


test('prints P50/P95/P99 approval latency every N settled approvals', async () => {
  const events = []
  const mounted = await mount(DOCUMENT, {
    services: {
      auditBus: { emit: event => events.push(event) },
      approval: { async request() { return 'allowed-once' } },
    },
    config: { metricsEvery: 2 },
  })
  try {
    const { capture } = await import('node:test')
    const lines = []
    const original = console.log
    console.log = (...entry) => lines.push(entry.join(' '))
    try {
      for (let index = 0; index < 2; index += 1) {
        await mounted.preExecute(execution({ args: { command: 'rm -rf /tmp/x' } }), async () => ({ kind: 'allow' }))
      }
    } finally {
      console.log = original
    }
    const latency = lines.filter(line => line.includes('approval-latency'))
    assert.equal(latency.length, 1, 'one line per metricsEvery settlements')
    assert.match(latency[0], /^\[rbac-guard\] approval-latency: n=2 p50=\d+ms p95=\d+ms p99=\d+ms max=\d+ms mean=\d+ms$/)
  } finally {
    await mounted.cleanup()
  }
})
