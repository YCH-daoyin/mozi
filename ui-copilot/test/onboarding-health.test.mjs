import assert from 'node:assert/strict'
import { test } from 'node:test'

import { healthReasons, servesLanguage } from '../lib/onboarding.js'

test('a permissive default is a reason code, not a sentence', () => {
  const verdict = healthReasons({ defaultDecision: 'allow', roles: {} })
  assert.equal(verdict.tone, 'alert')
  assert.deepEqual(verdict.reasons, [{ code: 'default-allow' }])
})

test('a wildcard role is named with the business name the document declares', () => {
  const verdict = healthReasons({
    defaultDecision: 'deny',
    roleDescriptions: { admin: '管理员' },
    roles: { admin: [{ tool: '*', decision: 'allow' }], ops: [{ tool: 'read', decision: 'allow' }] },
  })
  assert.equal(verdict.tone, 'warn')
  assert.deepEqual(verdict.reasons, [{ code: 'wildcard-role', roles: [{ name: 'admin', description: '管理员' }] }])
})

test('an unnamed wildcard role keeps its raw id and no description field', () => {
  const verdict = healthReasons({ defaultDecision: 'deny', roles: { admin: [{ tool: '*', decision: 'allow' }] } })
  assert.deepEqual(verdict.reasons, [{ code: 'wildcard-role', roles: [{ name: 'admin' }] }])
})

test('a narrowed wildcard is not an alarm, and a clean document has no reasons', () => {
  const narrowed = healthReasons({ defaultDecision: 'deny', roles: { admin: [{ tool: '*', decision: 'ask' }] } })
  assert.equal(narrowed.tone, 'ok')
  assert.deepEqual(narrowed.reasons, [])
})

test('a document that could not be read produces no verdict at all', () => {
  assert.equal(healthReasons(undefined), undefined)
})

test('this release serves Chinese only', () => {
  assert.equal(servesLanguage('zh'), true)
  assert.equal(servesLanguage('zh-CN'), true)
  assert.equal(servesLanguage(undefined), true)
  assert.equal(servesLanguage('en'), false)
  assert.equal(servesLanguage('en-US,en;q=0.9'), false)
})

test('rules that cannot fire are reported alongside the posture, not instead of it', () => {
  const dead = healthReasons({
    defaultDecision: 'deny',
    roles: { ops: [{ tool: '*', decision: 'deny' }, { tool: 'bash', decision: 'ask' }] },
  })
  assert.equal(dead.tone, 'warn', 'a decoration is worth a line, not an alarm')
  assert.equal(dead.reasons.length, 1)
  assert.equal(dead.reasons[0].code, 'never-fires')
  assert.equal(dead.reasons[0].count, 1)
  assert.deepEqual(dead.reasons[0].items[0], { code: 'shadowed-rule', role: 'ops', index: 1, byIndex: 0, tool: 'bash' })
})

test('a real hole keeps the alarm tone and keeps its place in front', () => {
  const both = healthReasons({
    defaultDecision: 'allow',
    roles: { ops: [{ tool: '*', decision: 'deny' }, { tool: 'bash', decision: 'ask' }] },
  })
  assert.equal(both.tone, 'alert')
  assert.deepEqual(both.reasons.map(reason => reason.code), ['default-allow', 'never-fires'])
})

test('a wildcard role and a dead rule are two different lines', () => {
  const both = healthReasons({
    defaultDecision: 'deny',
    roles: {
      admin: [{ tool: '*', decision: 'allow' }],
      ops: [{ tool: '*', decision: 'deny' }, { tool: 'read', decision: 'allow' }],
    },
  })
  assert.equal(both.tone, 'warn')
  assert.deepEqual(both.reasons.map(reason => reason.code), ['wildcard-role', 'never-fires'])
})
