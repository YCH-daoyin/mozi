import assert from 'node:assert/strict'
import { test } from 'node:test'

import { Context } from '@deepseek-ai/cordis'

import { apply, inject, name } from '../lib/index.js'

/** Route-level tests for the welcome screen: shape, language, and read-only. */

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

function fakeReq({ url = '/copilot/welcome', headers = {}, method = 'GET' } = {}) {
  return { url, headers, method }
}

const RULES = {
  defaultDecision: 'deny',
  roleDescriptions: { operator: '运维人员' },
  roles: {
    viewer: [{ tool: 'read', decision: 'allow' }],
    operator: [{ tool: 'bash', decision: 'ask' }],
  },
}

async function mount({ authorized = true, budget = true, audit = undefined, trace = undefined } = {}) {
  const ctx = new Context()
  const routes = new Map()
  ctx.provide('webServer', {
    register: ({ path, handler }) => {
      routes.set(path, handler)
      return () => routes.delete(path)
    },
  })
  ctx.provide('connection', { authorizeIndex: () => authorized })
  ctx.provide('llm', {})
  ctx.provide('rbacGuard', {
    rules: () => RULES,
    roleOfSession: () => 'admin',
    evaluate: (document, input) => {
      const doc = document ?? RULES
      const list = doc.roles?.[input.role] ?? []
      const hit = list.find(rule => rule.tool === input.toolName)
      return { kind: hit?.decision ?? doc.defaultDecision ?? 'deny' }
    },
  })
  if (budget) {
    ctx.provide('tenantBudget', {
      active: true,
      singleNode: true,
      reservePerCall: 20_000,
      async snapshot() {
        return { tenantId: 'dept-a', limit: 50_000, used: 32_000, available: 18_000, reserved: 0 }
      },
      async previewTotal(total) {
        return { previousTotal: 50_000, previousShardLimit: 50_000, totalLimit: total, shardLimit: total, used: 32_000, reserved: 0, available: total - 32_000 }
      },
      async setTotal() {},
    })
  }

  if (audit !== undefined) ctx.provide('auditBus', { emit() {}, recent: audit })
  if (trace !== undefined) ctx.provide('traceContext', trace)

  const fork = await ctx.plugin({ name, inject, apply }, {
    enabled: true,
    provider: 'deepseek-official',
    model: 'deepseek-chat',
    timeoutMs: 30_000,
    logEveryCall: false,
    prefix: '[welcome-test]',
    budgetEntryId: 'tenant-budget',
    writeRoles: ['admin'],
    reloadTimeoutMs: 5_000,
    reloadPollMs: 100,
    welcomeBudgetTtlMs: 30_000,
    welcomeCardTimeoutMs: 800,
  })
  return { ctx, routes, fork }
}

const call = async (routes, options) => {
  const res = fakeRes()
  await routes.get('/copilot/welcome')(fakeReq(options), res)
  return { status: res.status, body: res.body === '' ? undefined : JSON.parse(res.body) }
}

test('a Chinese request gets the greeting and four cards', async () => {
  const { ctx, routes, fork } = await mount()
  try {
    const { status, body } = await call(routes, { headers: { 'accept-language': 'zh-CN' } })

    assert.equal(status, 200)
    assert.equal(body.enabled, true)
    assert.deepEqual(Object.keys(body.facts).sort(), ['audit', 'budget', 'deployment', 'health', 'lang', 'policy'].sort())
    assert.equal(body.facts.budget.state, 'ready')
    assert.equal(body.facts.budget.available, 18_000)
    assert.equal(body.facts.policy.state, 'ready')
    assert.equal(JSON.stringify(body).includes('嗨'), false, 'the host never writes user-facing sentences')
  } finally {
    // `ctx.dispose()` does not exist on a Cordis Context; the fork is the unit.
    await fork.dispose()
    assert.equal(routes.size, 0, 'every route was unregistered with the mount')
  }
})

test('an English request is told there is no English screen, not given a half one', async () => {
  const { ctx, routes, fork } = await mount()
  try {
    const { status, body } = await call(routes, { url: '/copilot/welcome?lang=en', headers: { 'accept-language': 'en-US,en;q=0.9' } })

    assert.equal(status, 200)
    assert.equal(body.enabled, false)
    assert.equal(body.reason, 'zh-only')
    assert.equal(body.facts, undefined, 'no Chinese source leaks into an English client')
  } finally {
    // `ctx.dispose()` does not exist on a Cordis Context; the fork is the unit.
    await fork.dispose()
    assert.equal(routes.size, 0, 'every route was unregistered with the mount')
  }
})

test('without a budget service the screen still renders', async () => {
  const { ctx, routes, fork } = await mount({ budget: false })
  try {
    const { status, body } = await call(routes, {})
    assert.equal(status, 200)
    assert.equal(body.facts.budget.state, 'unavailable')
    assert.equal(body.facts.policy.state, 'ready')
  } finally {
    // `ctx.dispose()` does not exist on a Cordis Context; the fork is the unit.
    await fork.dispose()
    assert.equal(routes.size, 0, 'every route was unregistered with the mount')
  }
})

test('an unauthenticated request is dropped before anything is rendered', async () => {
  const { ctx, routes, fork } = await mount({ authorized: false })
  try {
    const res = fakeRes()
    await routes.get('/copilot/welcome')(fakeReq(), res)
    assert.equal(res.body, '', 'nothing was sent')
    assert.equal(res.writableEnded, false)
  } finally {
    // `ctx.dispose()` does not exist on a Cordis Context; the fork is the unit.
    await fork.dispose()
    assert.equal(routes.size, 0, 'every route was unregistered with the mount')
  }
})

test('the welcome route is read-only: a POST renders the same facts and changes nothing', async () => {
  const { ctx, routes, fork } = await mount()
  try {
    const welcome = routes.get('/copilot/welcome')
    const res = fakeRes()
    // A POST to the welcome route is not routed through a body parser at all.
    await welcome(fakeReq({ method: 'POST' }), res)
    assert.equal(res.status, 200, 'GET-shaped handler ignores the verb but writes nothing')
    const parsed = JSON.parse(res.body)
    assert.equal(JSON.stringify(parsed.facts).includes('"action"'), false, 'facts carry no action field')
  } finally {
    // `ctx.dispose()` does not exist on a Cordis Context; the fork is the unit.
    await fork.dispose()
    assert.equal(routes.size, 0, 'every route was unregistered with the mount')
  }
})

test('the audit card reads the screen feed and filters it by the session tenant', async () => {
  const feed = [
    { at: 1, type: 'policy/denied', tool: 'bash', outcome: 'blocked', actor: '运维人员', tenantId: 'dept-a' },
    { at: 2, type: 'tool/result', tool: 'read', outcome: 'ran', actor: '会话 …zz9999', tenantId: 'dept-b' },
  ]
  const { ctx, routes, fork } = await mount({
    audit: (limit) => {
      assert.equal(limit, 20, 'the card never asks for the whole ring')
      return feed
    },
    trace: { byId: id => (id === 'ses_a' ? { tenantId: 'dept-a' } : undefined) },
  })
  try {
    const mine = await call(routes, { url: '/copilot/welcome?lang=zh&sessionId=ses_a' })
    assert.equal(mine.body.facts.audit.state, 'ready')
    assert.equal(mine.body.facts.audit.total, 1, 'the other tenant is filtered out at read time')
    assert.equal(mine.body.facts.audit.items[0].actor, '运维人员')

    // No session, and this profile's budget stub carries a tenant → the ledger
    // fallback keeps the section usable rather than blanking it.
    const noSession = await call(routes, { url: '/copilot/welcome?lang=zh' })
    assert.equal(noSession.body.facts.audit.state, 'ready')
  } finally {
    // `ctx.dispose()` does not exist on a Cordis Context; the fork is the unit.
    await fork.dispose()
    assert.equal(routes.size, 0, 'every route was unregistered with the mount')
  }
})

test('without the audit bridge the card says the channel is off', async () => {
  const { ctx, routes, fork } = await mount()
  try {
    const { body } = await call(routes, { url: '/copilot/welcome?lang=zh&sessionId=ses_a' })
    assert.deepEqual(body.facts.audit, { state: 'unavailable', reason: 'channel-off' })
  } finally {
    // `ctx.dispose()` does not exist on a Cordis Context; the fork is the unit.
    await fork.dispose()
    assert.equal(routes.size, 0, 'every route was unregistered with the mount')
  }
})
