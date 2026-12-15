import assert from 'node:assert/strict'
import { test } from 'node:test'

import { foldProfile, sanitizeDeposit, sanitizeTag, userKey } from '../lib/index.js'

/**
 * The palace's two red lines, and the arithmetic that keeps it small.
 *
 * These are pure functions on purpose: "what the model asked for" and "what the
 * palace kept" have to be separable without a database, or the rules rot.
 */

test('the address is never the model\'s to write', () => {
  const fromModel = sanitizeDeposit({ address: { value: '亲爱的', source: 'model' } })
  assert.equal(fromModel.accepted.address, undefined)
  assert.deepEqual(fromModel.rejected, [{ what: 'address:亲爱的', rule: 'address-not-from-user' }])

  const fromUser = sanitizeDeposit({ address: { value: '张总', source: 'user' } })
  assert.equal(fromUser.accepted.address, '张总')
  assert.equal(fromUser.rejected.length, 0)
})

test('a palace that can hold a stack trace is a stack-trace store nobody audited', () => {
  assert.deepEqual(sanitizeTag('化工产线数据'), { ok: true, value: '化工产线数据' })

  // Money, paths, code and secrets are refused before they reach a table.
  assert.equal(sanitizeTag('额度还剩 38734').ok, false)
  assert.equal(sanitizeTag('/tmp/dsh-m3/rbac.yaml').ok, false)
  assert.equal(sanitizeTag('const x = 1;').ok, false)
  assert.equal(sanitizeTag('token=abc').ok, false)
  assert.equal(sanitizeTag('   ').ok, false)

  const deposit = sanitizeDeposit({
    interests: ['化工产线数据', '额度还剩 38734'],
    commitments: [{ type: 'REMINDER', what: '盯住那份数据的异常' }],
    interactions: [{ kind: 'expert', ref: 'code-red-team' }],
  })
  assert.deepEqual(deposit.accepted.interests, ['化工产线数据'])
  assert.deepEqual(deposit.accepted.commitments, ['盯住那份数据的异常'])
  assert.deepEqual(deposit.accepted.interactions, ['expert:code-red-team'])
  assert.equal(deposit.rejected.length, 1)
  assert.equal(deposit.rejected[0].rule, 'looks-like-money')
})

test('interests gain weight, cap out, and the palace forgets the weakest', () => {
  const base = { tenantId: 'dept-a', userHandle: 'zhang' }

  const once = foldProfile(undefined, { interests: ['化工产线数据'], commitments: [], interactions: [] }, 1_000, base)
  assert.equal(once.interests[0].weight, 1)
  assert.equal(once.visits, 0, 'a deposit does not count as a visit')

  const twice = foldProfile(once, { interests: ['化工产线数据'], commitments: [], interactions: [] }, 2_000, base)
  assert.equal(twice.interests[0].weight, 2)
  assert.equal(twice.interests[0].lastAt, 2_000)

  // Twelve topics in, eight kept: the strongest survive.
  const many = foldProfile(twice, {
    interests: ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j', 'k', 'l'],
    commitments: [],
    interactions: [],
  }, 3_000, base)
  assert.equal(many.interests.length, 8)
  assert.equal(many.interests[0].topic, '化工产线数据', 'the one seen twice outranks the ones seen once')
})

test('a correction wins over what was stored, and a handle is tenant-scoped', () => {
  const base = { tenantId: 'dept-a', userHandle: 'zhang' }
  const first = foldProfile(undefined, { interests: [], commitments: [], interactions: [], address: '张总' }, 1, base)
  const corrected = foldProfile(first, { interests: [], commitments: [], interactions: [], address: '老张' }, 2, base)
  assert.equal(corrected.address, '老张')
  assert.equal(corrected.firstSeenAt, 1, 'first seen does not move on correction')

  const quiet = foldProfile(corrected, { interests: [], commitments: [], interactions: [] }, 3, base)
  assert.equal(quiet.address, '老张', 'silence does not erase what he told us')

  assert.equal(userKey('dept-a', 'zhang'), 'dept-a:zhang')
  assert.notEqual(userKey('dept-a', 'zhang'), userKey('dept-b', 'zhang'), 'two tenants never share a palace')
})
