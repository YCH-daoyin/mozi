import assert from 'node:assert/strict'
import { test } from 'node:test'

import { diffToPatch } from '../lib/index.js'

/**
 * Reading a raw YAML edit back as **one** structured change.
 *
 * The manual gear's whole safety story rests on this function: if it can name the
 * change, the edit goes through the same write path as the guide's; if it cannot,
 * the edit is refused. So every test here is about *refusal* as much as success.
 */

const BASE = `# 演示策略
defaultDecision: deny
roles:
  operator:
    description: 运维人员
    rules:
      - tool: read
        decision: allow
      - tool: bash
        decision: ask
        reason: 命令需要人确认
  viewer:
    rules:
      - tool: read
        decision: allow
`

test('one changed decision is a replace', () => {
  const edited = BASE.replace('      - tool: bash\n        decision: ask', '      - tool: bash\n        decision: deny')
  const result = diffToPatch(BASE, edited)

  assert.equal(result.ok, true)
  assert.equal(result.patch.op, 'replace')
  assert.equal(result.patch.role, 'operator')
  assert.equal(result.patch.index, 1)
  assert.deepEqual(result.patch.before, { tool: 'bash', decision: 'ask', reason: '命令需要人确认' })
  assert.deepEqual(result.patch.after, { tool: 'bash', decision: 'deny', reason: '命令需要人确认' })
})

test('one added rule is an insert at the index the user typed', () => {
  const added = BASE.replace(
    '      - tool: read\n        decision: allow\n      - tool: bash',
    '      - tool: read\n        decision: allow\n      - tool: write\n        decision: deny\n      - tool: bash',
  )
  const result = diffToPatch(BASE, added)

  assert.equal(result.ok, true)
  assert.equal(result.patch.op, 'insert')
  assert.equal(result.patch.index, 1)
  assert.deepEqual(result.patch.rule, { tool: 'write', decision: 'deny' })
})

test('one removed rule is a remove', () => {
  const fewer = BASE.replace('      - tool: bash\n        decision: ask\n        reason: 命令需要人确认\n', '')
  const result = diffToPatch(BASE, fewer)

  assert.equal(result.ok, true)
  assert.equal(result.patch.op, 'remove')
  assert.equal(result.patch.index, 1)
  assert.deepEqual(result.patch.rule, { tool: 'bash', decision: 'ask', reason: '命令需要人确认' })
})

test('a default decision change is a set-default', () => {
  const result = diffToPatch(BASE, BASE.replace('defaultDecision: deny', 'defaultDecision: allow'))
  assert.equal(result.ok, true)
  assert.deepEqual(result.patch, { op: 'set-default', before: 'deny', after: 'allow' })
})

test('a new role is an add-role, and a deleted one is a remove-role', () => {
  const withRole = `${BASE}  auditor:\n    rules:\n      - tool: read\n        decision: allow\n`
  const added = diffToPatch(BASE, withRole)
  assert.equal(added.ok, true)
  assert.equal(added.patch.op, 'add-role')
  assert.equal(added.patch.role, 'auditor')
  assert.deepEqual(added.patch.rules, [{ tool: 'read', decision: 'allow' }])

  const removed = diffToPatch(BASE, BASE.replace(/  viewer:\n    rules:\n      - tool: read\n        decision: allow\n/, ''))
  assert.equal(removed.ok, true)
  assert.equal(removed.patch.op, 'remove-role')
  assert.equal(removed.patch.role, 'viewer')
  assert.equal(removed.patch.ruleCount, 1)
})

test('two changes in one edit are refused, not bundled', () => {
  const both = BASE
    .replace('      - tool: bash\n        decision: ask', '      - tool: bash\n        decision: deny')
    .replace('  viewer:\n    rules:\n      - tool: read\n        decision: allow', '  viewer:\n    rules:\n      - tool: read\n        decision: deny')
  const result = diffToPatch(BASE, both)

  assert.equal(result.ok, false)
  assert.equal(result.code, 'multiple-changes')
  assert.match(result.detail ?? '', /2 roles/)
})

test('a default change plus a role change is refused too', () => {
  const both = BASE
    .replace('defaultDecision: deny', 'defaultDecision: allow')
    .replace('      - tool: bash\n        decision: ask', '      - tool: bash\n        decision: deny')
  const result = diffToPatch(BASE, both)

  assert.equal(result.ok, false)
  assert.equal(result.code, 'multiple-changes')
})

test('comments-only and formatting-only edits are refused, with the reason named', () => {
  const commented = BASE.replace('# 演示策略', '# 演示策略（改）\n# 多了一行注释')
  const result = diffToPatch(BASE, commented)

  assert.equal(result.ok, false)
  assert.equal(result.code, 'unsupported-change')
  assert.match(result.detail ?? '', /comment/i)
})

test('the same text is "no-change", and broken YAML is "not-parseable"', () => {
  assert.equal(diffToPatch(BASE, BASE).code, 'no-change')
  assert.equal(diffToPatch(BASE, 'roles: [unclosed\n').code, 'not-parseable')
})

test('an edit that changes a rule and its reason at once is not "one decision change"', () => {
  const edited = BASE.replace(
    '      - tool: bash\n        decision: ask\n        reason: 命令需要人确认',
    '      - tool: bash\n        decision: deny\n        reason: 换了个理由',
  )
  const result = diffToPatch(BASE, edited)
  // Not expressible as `replace` (that op only moves the decision), and not an
  // insert/remove either: refused rather than approximated.
  assert.equal(result.ok, false)
  assert.equal(result.code, 'unsupported-change')
})
