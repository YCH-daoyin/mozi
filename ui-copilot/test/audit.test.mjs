import assert from 'node:assert/strict'
import { test } from 'node:test'

import { budgetWriteEvent, emitBudgetWrite, emitPolicyWrite, policyWriteEvent, sidesOfPatch } from '../lib/index.js'

/**
 * The audit record of a policy write.
 *
 * Two properties: it carries **what an investigation needs** (who, with which
 * words, where, on both sides), and a broken bus can **never** turn a successful
 * write into a failure.
 */

const REPLACE = {
  op: 'replace',
  role: 'operator',
  index: 2,
  before: { tool: 'bash', decision: 'ask' },
  after: { tool: 'bash', decision: 'deny' },
}

const FACTS = {
  undo: false,
  sessionId: 'session-abc',
  role: 'admin',
  source: 'plan',
  utterance: '运维执行命令直接拒绝',
  file: '/etc/dsh/rbac.yaml',
  patch: REPLACE,
  backup: '/etc/dsh/rbac.yaml.bak',
  bytes: 651,
  reloadMs: 100,
}

test('a write becomes one flat record naming the change on both sides', () => {
  const event = policyWriteEvent(FACTS, 1_700_000_000_000)

  assert.equal(event.schema, 1)
  assert.equal(event.type, 'policy/applied')
  assert.equal(event.time, 1_700_000_000_000)
  assert.equal(event.sessionId, 'session-abc')
  assert.equal(event.role, 'admin')
  assert.equal(event.op, 'replace')
  assert.equal(event.file, '/etc/dsh/rbac.yaml')
  assert.equal(event.path, 'roles.operator[2]')
  assert.equal(event.before, JSON.stringify({ tool: 'bash', decision: 'ask' }))
  assert.equal(event.after, JSON.stringify({ tool: 'bash', decision: 'deny' }))
  assert.equal(event.utterance, '运维执行命令直接拒绝')
  assert.equal(event.source, 'plan')
  assert.equal(event.backup, '/etc/dsh/rbac.yaml.bak')
  assert.equal(event.bytes, 651)
  assert.equal(event.reloadMs, 100)
  // Flat: a columnar sink writes one row, not a nested payload.
  assert.equal(Object.values(event).some(value => typeof value === 'object'), false)
})

test('an undo is its own type, and a hand edit carries no utterance', () => {
  const undo = policyWriteEvent({ ...FACTS, undo: true, patch: { op: 'set-default', before: 'deny', after: 'allow' } }, 2)
  assert.equal(undo.type, 'policy/undo')
  assert.equal(undo.path, 'defaultDecision')
  assert.equal(undo.before, 'deny')
  assert.equal(undo.after, 'allow')

  const manual = policyWriteEvent({
    ...FACTS,
    source: 'manual',
    utterance: undefined,
    patch: { op: 'insert', role: 'operator', index: 1, rule: { tool: 'write', decision: 'deny' } },
  }, 3)
  assert.equal(manual.utterance, undefined, 'a hand edit has no sentence to quote')
  assert.equal(manual.before, undefined, 'an insert has no before side')
  assert.equal(manual.after, JSON.stringify({ tool: 'write', decision: 'deny' }))
})

test('every patch op names its two sides, or says it has none', () => {
  assert.deepEqual(sidesOfPatch({ op: 'remove', role: 'r', index: 0, rule: { tool: 'read', decision: 'allow' } }), {
    before: JSON.stringify({ tool: 'read', decision: 'allow' }),
  })
  assert.deepEqual(sidesOfPatch({ op: 'add-role', role: 'auditor', rules: [] }), {
    after: JSON.stringify({ role: 'auditor', rules: [] }),
  })
  assert.deepEqual(sidesOfPatch({ op: 'remove-role', role: 'auditor', ruleCount: 3 }), {
    before: JSON.stringify({ role: 'auditor', ruleCount: 3 }),
  })
})

test('a tenant is passed only when it is known', () => {
  assert.equal(policyWriteEvent(FACTS, 1).tenantId, undefined)
  assert.equal(policyWriteEvent({ ...FACTS, tenantId: 'dept-a' }, 1).tenantId, 'dept-a')
})

test('a broken bus is reported and swallowed, never turned into a failed write', () => {
  const seen = []
  const ok = emitPolicyWrite({ emit() { throw new Error('sink on fire') } }, FACTS, 1, message => seen.push(message))
  assert.equal(ok, false)
  assert.equal(seen.length, 1)
  assert.match(seen[0], /audit bus rejected/)

  assert.equal(emitPolicyWrite(undefined, FACTS, 1), false, 'no bus is a "not recorded", not a throw')

  let delivered
  assert.equal(emitPolicyWrite({ emit(event) { delivered = event } }, FACTS, 1), true)
  assert.equal(delivered.type, 'policy/applied')
})

test('a money change is its own record: who, from what to what, and whether it was seen', () => {
  const facts = {
    sessionId: 'session-abc',
    role: 'admin',
    roleDescription: '管理员',
    undo: false,
    before: 50_000,
    after: 90_000,
    verified: true,
    source: 'plan',
    file: '/home/x/.dsh/profiles/web/cordis.patch.yml',
    reloadMs: 3,
  }
  const event = budgetWriteEvent(facts, 1_700_000_000_000)

  assert.equal(event.type, 'budget/applied')
  assert.equal(event.op, 'set-total')
  assert.equal(event.role, 'admin')
  assert.equal(event.before, 50_000)
  assert.equal(event.after, 90_000)
  assert.equal(event.verified, true)
  assert.equal(event.path, 'totalLimit')
  assert.equal(event.time, 1_700_000_000_000)
  assert.notEqual(event.type, 'policy/applied', 'money is not a rule edit')

  const undo = budgetWriteEvent({ ...facts, undo: true, before: 90_000, after: 50_000 }, 1)
  assert.equal(undo.type, 'budget/undo')
  assert.equal(undo.op, 'undo-total')

  // An unverified write is recorded too, and says so rather than looking clean.
  const unsure = budgetWriteEvent({ ...facts, verified: false }, 1)
  assert.equal(unsure.verified, false)

  // Never a guess about the previous total: absent when the writer did not know it.
  const { before, ...withoutBefore } = facts
  assert.equal('before' in budgetWriteEvent(withoutBefore, 1), false)

  // A broken bus cannot turn a moved ceiling into a failure.
  assert.equal(emitBudgetWrite(undefined, facts, 1), false)
  const broken = { emit() { throw new Error('sink is down') } }
  const reported = []
  assert.equal(emitBudgetWrite(broken, facts, 1, message => reported.push(message)), false)
  assert.match(reported[0], /audit bus rejected a budget write record/)
})
