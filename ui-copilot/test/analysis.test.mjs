/**
 * What a policy *says* versus what it *does*.
 *
 * The engine stops at the first matching rule, so a rule behind a blanket rule is a
 * decoration: it reassures the person who wrote it and can never fire. These tests
 * pin down that reading — and, just as important, the cases where a rule is *not*
 * dead (a rule with `paths` or `command` only matches part of the traffic).
 */

import assert from 'node:assert/strict'
import { test } from 'node:test'

import { deadRules, findingsOf } from '../lib/index.js'

const role = (...rules) => rules

test('a rule behind a blanket rule can never fire', () => {
  const findings = findingsOf({
    roles: {
      ops: role(
        { tool: '*', decision: 'allow' },
        { tool: 'bash', decision: 'deny', reason: '这条永远不会执行' },
      ),
    },
  })
  assert.deepEqual(findings, [
    { code: 'shadowed-rule', role: 'ops', index: 1, byIndex: 0, tool: 'bash' },
  ])
})

test('a broader glob covers a narrower one', () => {
  const findings = findingsOf({
    roles: { ops: role({ tool: 'ba*', decision: 'deny' }, { tool: 'bash', decision: 'ask' }) },
  })
  assert.equal(findings.length, 1)
  assert.equal(findings[0].code, 'shadowed-rule')
  assert.equal(findings[0].tool, 'bash')
})

test('a rule with paths or a command only covers part of the traffic', () => {
  const narrowed = findingsOf({
    roles: {
      ops: role(
        { tool: 'bash', decision: 'deny', paths: ['/etc/**'] },
        { tool: 'bash', decision: 'ask' },
      ),
    },
  })
  assert.deepEqual(narrowed, [], 'the second rule still fires for other paths')

  const commanded = findingsOf({
    roles: {
      ops: role(
        { tool: 'bash', decision: 'deny', command: '\\brm\\b' },
        { tool: 'bash', decision: 'ask' },
      ),
    },
  })
  assert.deepEqual(commanded, [], 'the second rule still fires for other commands')
})

test('an exact copy is called a duplicate, not a shadow', () => {
  const findings = findingsOf({
    roles: {
      ops: role(
        { tool: 'bash', decision: 'deny', command: '\\brm\\b' },
        { tool: 'bash', decision: 'deny', command: '\\brm\\b' },
      ),
    },
  })
  assert.deepEqual(findings, [
    { code: 'duplicate-rule', role: 'ops', index: 1, ofIndex: 0, tool: 'bash' },
  ])
})

test('a different decision on the same matcher is a shadow, and it is a real one', () => {
  const findings = findingsOf({
    roles: { ops: role({ tool: 'bash', decision: 'allow' }, { tool: 'bash', decision: 'deny' }) },
  })
  assert.equal(findings[0].code, 'shadowed-rule')
})

test('only the rule behind matters: the first one is alive', () => {
  const findings = findingsOf({
    roles: { ops: role({ tool: '*', decision: 'deny' }, { tool: 'read', decision: 'allow' }, { tool: 'read', decision: 'ask' }) },
  })
  assert.deepEqual(findings.map(finding => finding.index), [1, 2])
  assert.ok(findings.every(finding => finding.byIndex === 0))
})

test('an empty role is reported, but kept out of the "dead rules" question', () => {
  const rules = { roles: { ghost: [], ops: role({ tool: '*', decision: 'deny' }) } }
  assert.deepEqual(findingsOf(rules), [{ code: 'empty-role', role: 'ghost' }])
  assert.deepEqual(deadRules(rules), [], 'a role with no rules is honest; it just does nothing')
})

test('several roles are read independently', () => {
  const findings = findingsOf({
    roles: {
      admin: role({ tool: '*', decision: 'allow' }, { tool: 'write', decision: 'deny' }),
      ops: role({ tool: '*', decision: 'deny' }, { tool: 'bash', decision: 'ask' }),
    },
  })
  assert.deepEqual(findings.map(finding => finding.role), ['admin', 'ops'])
})

test('a clean document produces nothing', () => {
  const findings = findingsOf({
    roles: {
      ops: role({ tool: 'bash', decision: 'ask' }, { tool: 'read', decision: 'allow' }),
      admin: role({ tool: 'read', decision: 'allow' }),
    },
  })
  assert.deepEqual(findings, [])
})
