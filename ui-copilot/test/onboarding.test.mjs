/**
 * The welcome screen's facts. No prose is asserted here — that is the point of M3:
 * the host answers with enums and numbers, and `test/copy.test.mjs` owns the words.
 */

import assert from 'node:assert/strict'
import { test } from 'node:test'

import { createWelcome } from '../lib/onboarding.js'

const DOC = {
  defaultDecision: 'deny',
  roleDescriptions: { operator: '运维人员' },
  roles: {
    viewer: [{ tool: 'read', decision: 'allow' }],
    operator: [{ tool: 'bash', decision: 'ask' }],
  },
}

/** A controllable clock plus a budget source that counts its calls. */
function harness({ rules = DOC, snapshot, entries = [], tenant = 'dept-a' } = {}) {
  let clock = 1_000
  const calls = { budget: 0, audit: 0 }
  const welcome = createWelcome({
    rules: () => rules,
    budget: snapshot === undefined ? undefined : {
      async snapshot() {
        calls.budget += 1
        return snapshot(calls.budget)
      },
    },
    audit: limit => {
      calls.audit += 1
      assert.equal(limit, 20, 'the tail is bounded, not the whole log')
      return entries
    },
    tenantOf: () => tenant,
    now: () => clock,
  }, { budgetTtlMs: 30_000, cardTimeoutMs: 20 })

  return { welcome, calls, tick: ms => { clock += ms } }
}

const budgetReady = async () => ({ tenantId: 'dept-a', limit: 50_000, used: 32_000, available: 18_000, reserved: 0 })

test('facts carry no sentences at all', async () => {
  const { welcome } = harness({ snapshot: budgetReady })
  const facts = await welcome.facts('ses_a')

  assert.equal(facts.lang, 'zh')
  const prose = /嗨|点进去|规矩已经设|还没|先看看/
  assert.equal(prose.test(JSON.stringify(facts)), false, 'every word on this screen belongs to the client')
})

test('each section states its own substance as data', async () => {
  const { welcome } = harness({
    snapshot: budgetReady,
    entries: [
      { at: 5, type: 'policy/denied', tool: 'bash', outcome: 'blocked', actor: '运维人员', tenantId: 'dept-a' },
      { at: 6, type: 'tool/result', tool: 'read', outcome: 'ran', actor: '会话 …a1b2c3', tenantId: 'dept-a' },
    ],
  })
  const facts = await welcome.facts('ses_a')

  assert.deepEqual(facts.policy, { state: 'ready', roles: 2, rules: 2 })
  assert.deepEqual(facts.health, { state: 'ready', tone: 'ok', reasons: [] })
  assert.deepEqual(facts.budget, {
    state: 'ready', limit: 50_000, used: 32_000, reserved: 0, available: 18_000, observedSince: null,
  })
  assert.equal(facts.audit.state, 'ready')
  assert.equal(facts.audit.total, 2)
  assert.equal(facts.audit.blocked, 1)
  assert.deepEqual(facts.audit.items[0], { at: 5, type: 'policy/denied', tool: 'bash', outcome: 'blocked', actor: '运维人员' })
  assert.equal(JSON.stringify(facts.audit.items).includes('tenantId'), false, 'the tenant key stays server-side')
  assert.deepEqual(facts.deployment, { singleNode: true })
})

test('the budget reading is cached for 30 s, then re-read', async () => {
  const h = harness({ snapshot: budgetReady })
  await h.welcome.facts()
  await h.welcome.facts()
  assert.equal(h.calls.budget, 1, 'one read inside the window')

  h.tick(29_000)
  await h.welcome.facts()
  assert.equal(h.calls.budget, 1)

  h.tick(2_000)
  await h.welcome.facts()
  assert.equal(h.calls.budget, 2, 're-read after the window')
})

test('a writer can invalidate the cache so the screen never shows a stale cap', async () => {
  const h = harness({
    snapshot: async n => ({ tenantId: 'dept-a', limit: n === 1 ? 50_000 : 80_000, used: 0, available: n === 1 ? 50_000 : 80_000, reserved: 0 }),
  })
  const first = await h.welcome.facts()
  assert.equal(first.budget.limit, 50_000)

  h.welcome.invalidate()
  const second = await h.welcome.facts()
  assert.equal(second.budget.limit, 80_000)
})

test('concurrent first paints share one ledger read', async () => {
  const h = harness({ snapshot: budgetReady })
  await Promise.all([h.welcome.facts(), h.welcome.facts(), h.welcome.facts()])
  assert.equal(h.calls.budget, 1, 'single flight')
})

test('a slow ledger is a timeout state on that section only', async () => {
  const h = harness({ snapshot: () => new Promise(() => {}) })
  const facts = await h.welcome.facts()

  assert.deepEqual(facts.budget, { state: 'timeout' })
  assert.equal(facts.policy.state, 'ready', 'other sections are unaffected')
})

test('a missing budget service is a stated fact', async () => {
  const { welcome } = harness({ snapshot: undefined })
  const facts = await welcome.facts()
  assert.deepEqual(facts.budget, { state: 'unavailable' })
})

test('the audit section distinguishes its three ways of having nothing', async () => {
  const off = createWelcome({ rules: () => DOC, now: () => 0 }, { budgetTtlMs: 30_000, cardTimeoutMs: 20 })
  assert.deepEqual((await off.facts()).audit, { state: 'unavailable', reason: 'channel-off' })

  const noTenant = createWelcome({
    rules: () => DOC,
    audit: () => [],
    tenantOf: () => undefined,
    now: () => 0,
  }, { budgetTtlMs: 30_000, cardTimeoutMs: 20 })
  assert.deepEqual((await noTenant.facts()).audit, { state: 'unavailable', reason: 'tenant-unknown' })

  const empty = harness({ entries: [] })
  assert.deepEqual((await empty.welcome.facts('ses_a')).audit, { state: 'empty' })
})

test('a throwing audit source is reported, not swallowed', async () => {
  const welcome = createWelcome({
    rules: () => DOC,
    audit: () => { throw new Error('ring broke') },
    tenantOf: () => 'dept-a',
    now: () => 0,
  }, { budgetTtlMs: 30_000, cardTimeoutMs: 20 })
  assert.deepEqual((await welcome.facts()).audit, { state: 'unavailable', reason: 'read-failed' })
})

test('another tenant never lands in these facts', async () => {
  const { welcome } = harness({
    entries: [
      { at: 1, type: 'policy/denied', tool: 'bash', outcome: 'blocked', actor: 'A 的人', tenantId: 'dept-a' },
      { at: 2, type: 'policy/denied', tool: 'bash', outcome: 'blocked', actor: 'B 的人', tenantId: 'dept-b' },
    ],
  })
  const facts = await welcome.facts('ses_a')
  assert.equal(facts.audit.total, 1)
  assert.equal(facts.audit.items[0].actor, 'A 的人')
})

test('a fresh tab with no session still filters, using the ledger tenant', async () => {
  const { welcome } = harness({
    snapshot: budgetReady,
    entries: [
      { at: 1, type: 'tool/result', tool: 'read', outcome: 'ran', actor: 'A 的人', tenantId: 'dept-a' },
      { at: 2, type: 'tool/result', tool: 'read', outcome: 'ran', actor: 'B 的人', tenantId: 'dept-b' },
    ],
  })
  // No session id: the ledger's tenant is the fallback filter, never a widening.
  const facts = await welcome.facts(undefined)
  assert.equal(facts.audit.state, 'ready')
  assert.equal(facts.audit.total, 1)
  assert.equal(facts.audit.items[0].actor, 'A 的人')
})

test('without rbac-guard the two policy sections say so, and the budget still works', async () => {
  const welcome = createWelcome({
    budget: { snapshot: budgetReady },
    now: () => 0,
    tenantOf: () => 'dept-a',
  }, { budgetTtlMs: 30_000, cardTimeoutMs: 20 })
  const facts = await welcome.facts()
  assert.deepEqual(facts.policy, { state: 'unavailable' })
  assert.deepEqual(facts.health, { state: 'unavailable' })
  assert.equal(facts.budget.state, 'ready')
})

test('a rules accessor that throws is a section state, not a failed screen', async () => {
  const welcome = createWelcome({
    rules: () => { throw new Error('rbac-guard is not mounted') },
    now: () => 0,
  }, { budgetTtlMs: 30_000, cardTimeoutMs: 20 })

  const facts = await welcome.facts()
  assert.deepEqual(facts.policy, { state: 'unavailable' })
  assert.deepEqual(facts.health, { state: 'unavailable' })
  assert.equal(facts.lang, 'zh', 'the rest of the screen still renders')
})

test('the budget section names its observation window instead of inventing one', async () => {
  const welcome = createWelcome({
    budget: { async snapshot() { return { tenantId: 'dept-a', limit: 100, used: 10, available: 90, reserved: 0, observedSince: 1_700_000_000_000 } } },
    now: () => 0,
  }, { budgetTtlMs: 30_000, cardTimeoutMs: 20 })
  const facts = await welcome.facts()
  assert.equal(facts.budget.observedSince, 1_700_000_000_000)
})

test('the rules document is offered as source data, and its absence is not an error', async () => {
  const withSource = createWelcome({
    rules: () => DOC,
    policySource: () => ({ path: '/etc/dsh/rbac.yaml', text: 'defaultDecision: deny\n' }),
    now: () => 0,
  }, { budgetTtlMs: 30_000, cardTimeoutMs: 20 })
  const facts = await withSource.facts()
  assert.equal(facts.policy.state, 'ready')
  assert.deepEqual(facts.policy.source, { path: '/etc/dsh/rbac.yaml', text: 'defaultDecision: deny\n' })

  const unreadable = createWelcome({
    rules: () => DOC,
    policySource: () => { throw new Error('EACCES') },
    now: () => 0,
  }, { budgetTtlMs: 30_000, cardTimeoutMs: 20 })
  const degraded = await unreadable.facts()
  assert.equal(degraded.policy.state, 'ready', 'the counts still work')
  assert.equal(degraded.policy.source, undefined, 'the disclosure simply has nothing to show')
})
