import assert from 'node:assert/strict'
import { test } from 'node:test'

import { parse } from 'yaml'

import {
  editPolicyText,
  editPolicyTextMany,
  projectDocument,
  roleBeforeRemoval,
  ruleSignature,
  sameProjection,
} from '../lib/index.js'

/**
 * The text editor behind a policy write.
 *
 * Two properties matter more than any single op: **the rest of the file is
 * untouched** (comments, order, other roles), and **every conflict is named**
 * rather than written through. Both are asserted against a document shaped like
 * the demo policy, because that is the shape with `{ description, rules }`
 * mappings — the one a naive `setIn(['roles', role, index])` would corrupt.
 */

const DEMO = `# 演示策略：给角色起业务名
defaultDecision: deny

roles:
  viewer:
    description: 只读访客
    rules:
      - tool: read
        decision: allow
  operator:
    description: 运维人员
    rules:
      - tool: read
        decision: allow
      - tool: edit
        decision: allow
      - tool: bash
        decision: ask
        reason: 命令需要人确认   # 这行注释要活着
      - tool: write
        decision: ask
  admin:
    description: 管理员
    rules:
      - tool: '*'
        decision: allow

sessions:
  '*': viewer

roleProfiles:
  admin:
    sandbox: danger-full-access
    approval: never
`

/** The operator rules, as the planner would have seen them. */
const OPERATOR = [
  { tool: 'read', decision: 'allow' },
  { tool: 'edit', decision: 'allow' },
  { tool: 'bash', decision: 'ask', reason: '命令需要人确认' },
  { tool: 'write', decision: 'ask' },
]

test('a replace changes one decision and leaves the file’s comments and order alone', () => {
  const patch = { op: 'replace', role: 'operator', index: 2, before: OPERATOR[2], after: { ...OPERATOR[2], decision: 'deny' } }
  const result = editPolicyText(DEMO, patch)

  assert.equal(result.ok, true)
  assert.match(result.text, /# 演示策略：给角色起业务名/, 'the header comment survives')
  assert.match(result.text, /# 这行注释要活着/, 'the trailing comment survives')
  assert.match(result.text, /- tool: bash\n {8}decision: deny/)
  assert.match(result.text, /- tool: viewer|viewer:/, 'other roles are still there')
  // The projection differs in exactly one decision.
  const before = projectDocument(parse(DEMO))
  const after = projectDocument(parse(result.text))
  assert.equal(before.roles.operator[2].decision, 'ask')
  assert.equal(after.roles.operator[2].decision, 'deny')
  assert.equal(ruleSignature(after.roles.operator[0]), ruleSignature(before.roles.operator[0]))
})

test('the inverse of a replace puts the original decision back', () => {
  const patch = { op: 'replace', role: 'operator', index: 2, before: OPERATOR[2], after: { ...OPERATOR[2], decision: 'deny' } }
  const first = editPolicyText(DEMO, patch)
  assert.equal(first.ok, true)

  const back = editPolicyText(first.text, first.undo)
  assert.equal(back.ok, true)
  assert.ok(sameProjection(projectDocument(parse(back.text)), projectDocument(parse(DEMO))),
    'undo restores the same policy, even if whitespace differs')
})

test('an insert lands at the index the planner computed', () => {
  const rule = { tool: 'bash', decision: 'deny', reason: '先拦一下' }
  const result = editPolicyText(DEMO, { op: 'insert', role: 'operator', index: 2, rule })

  assert.equal(result.ok, true)
  const after = projectDocument(parse(result.text))
  assert.equal(after.roles.operator.length, 5)
  assert.equal(after.roles.operator[2].decision, 'deny')
  assert.equal(after.roles.operator[3].tool, 'bash', 'the existing bash rule moved down, not away')
  assert.deepEqual(result.undo, { op: 'remove', role: 'operator', index: 2, rule })
})

test('an insert refuses when the insertion point has moved', () => {
  const rule = { tool: 'bash', decision: 'deny' }
  const result = editPolicyText(DEMO, { op: 'insert', role: 'operator', index: 0, rule })
  assert.equal(result.ok, false)
  assert.equal(result.code, 'insert-point-moved')
})

test('a remove takes the rule out and can be put back at the same index', () => {
  const result = editPolicyText(DEMO, { op: 'remove', role: 'operator', index: 3, rule: OPERATOR[3] })
  assert.equal(result.ok, true)
  assert.equal(projectDocument(parse(result.text)).roles.operator.length, 3)

  const back = editPolicyText(result.text, result.undo)
  assert.equal(back.ok, true)
  assert.ok(sameProjection(projectDocument(parse(back.text)), projectDocument(parse(DEMO))))
})

test('a replace refuses when the rule is not what the card said', () => {
  const stale = { op: 'replace', role: 'operator', index: 2, before: { tool: 'bash', decision: 'allow' }, after: { tool: 'bash', decision: 'deny' } }
  const result = editPolicyText(DEMO, stale)
  assert.equal(result.ok, false)
  assert.equal(result.code, 'rule-mismatch')
})

test('a replace refuses when the index no longer exists', () => {
  const gone = { op: 'replace', role: 'operator', index: 9, before: OPERATOR[2], after: { ...OPERATOR[2], decision: 'deny' } }
  const result = editPolicyText(DEMO, gone)
  assert.equal(result.ok, false)
  assert.equal(result.code, 'rule-not-found')
})

test('set-default only applies when the file still says what the card assumed', () => {
  const ok = editPolicyText(DEMO, { op: 'set-default', before: 'deny', after: 'allow' })
  assert.equal(ok.ok, true)
  assert.match(ok.text, /defaultDecision: allow/)

  const stale = editPolicyText(DEMO, { op: 'set-default', before: 'allow', after: 'deny' })
  assert.equal(stale.ok, false)
  assert.equal(stale.code, 'default-mismatch')
})

test('a new role follows the document’s own shape and refuses a duplicate', () => {
  const added = editPolicyText(DEMO, { op: 'add-role', role: 'auditor', rules: [{ tool: 'read', decision: 'allow' }] })
  assert.equal(added.ok, true)
  // The demo declares roles as mappings, so the new one must be a mapping too:
  // a bare list next to `{ description, rules }` entries reads like two formats.
  assert.match(added.text, /auditor:\n {4}rules:\n {6}- tool: read/)
  assert.equal(projectDocument(parse(added.text)).roles.auditor.length, 1)

  const duplicate = editPolicyText(DEMO, { op: 'add-role', role: 'operator', rules: [] })
  assert.equal(duplicate.ok, false)
  assert.equal(duplicate.code, 'role-exists')
})

test('a bare-list document gets a bare list, not a mapping', () => {
  const flat = `defaultDecision: deny\nroles:\n  viewer:\n    - tool: read\n      decision: allow\n`
  const added = editPolicyText(flat, { op: 'add-role', role: 'auditor', rules: [{ tool: 'write', decision: 'deny' }] })
  assert.equal(added.ok, true)
  assert.match(added.text, /auditor:\n {4}- tool: write/)
})

test('removing a role refuses while sessions still point at it', () => {
  const result = editPolicyText(DEMO, { op: 'remove-role', role: 'viewer', ruleCount: 1 })
  assert.equal(result.ok, false)
  assert.equal(result.code, 'role-in-use')
  assert.match(result.detail ?? '', /sessions\.\*/)
})

test('removing a role reports the profile it had to drop, and undo restores it', () => {
  const captured = roleBeforeRemoval(DEMO, 'admin')
  assert.equal(captured.description, '管理员')
  assert.deepEqual(captured.profile, { sandbox: 'danger-full-access', approval: 'never' })

  const result = editPolicyText(DEMO, { op: 'remove-role', role: 'admin', ruleCount: 1 })
  assert.equal(result.ok, true)
  assert.deepEqual(result.alsoRemoved, ['roleProfiles.admin'])
  assert.doesNotMatch(result.text, /roleProfiles/)
  assert.equal(projectDocument(parse(result.text)).roles.admin, undefined)

  // The inverse carries the rules, the business name and the posture: a role that
  // came back without its profile would run under someone else's sandbox.
  assert.equal(result.undo.op, 'add-role')
  assert.equal(result.undo.description, '管理员')
  assert.deepEqual(result.undo.profile, { sandbox: 'danger-full-access', approval: 'never' })
  assert.equal(result.undo.rules.length, 1)

  const back = editPolicyText(result.text, result.undo)
  assert.equal(back.ok, true)
  assert.ok(sameProjection(projectDocument(parse(back.text)), projectDocument(parse(DEMO))))
})

test('a document that does not parse is refused, never edited', () => {
  const broken = 'roles: [unclosed\n'
  const result = editPolicyText(broken, { op: 'set-default', before: 'deny', after: 'allow' })
  assert.equal(result.ok, false)
  assert.equal(result.code, 'yaml-invalid')
})

test('a rule that also carries displayReason still compares equal to the planner’s face', () => {
  const text = `defaultDecision: deny
roles:
  ops:
    - tool: bash
      decision: ask
      displayReason:
        en: Run this?
`
  const patch = {
    op: 'replace',
    role: 'ops',
    index: 0,
    before: { tool: 'bash', decision: 'ask' },
    after: { tool: 'bash', decision: 'deny' },
  }
  const result = editPolicyText(text, patch)
  assert.equal(result.ok, true)
  assert.match(result.text, /displayReason:/, 'the untouched key is still there')
  assert.match(result.text, /decision: deny/)
})

test('a batch removes several rules in one pass, and its undo puts them all back', () => {
  // Two removals in one role, highest index first — the order the plan produces.
  const text = `defaultDecision: deny
roles:
  ops:
    - tool: read
      decision: allow
    - tool: read
      decision: deny
    - tool: read
      decision: ask
`
  const result = editPolicyTextMany(text, [
    { op: 'remove', role: 'ops', index: 2, rule: { tool: 'read', decision: 'ask' } },
    { op: 'remove', role: 'ops', index: 1, rule: { tool: 'read', decision: 'deny' } },
  ])

  assert.equal(result.ok, true)
  assert.equal(result.undo.length, 2)
  assert.deepEqual(projectDocument(parse(result.text)).roles.ops, [{ tool: 'read', decision: 'allow' }])

  // The inverses are ordinary inserts, lowest index first, so putting them back in
  // order restores the original list exactly. `restore` is the mode for that: an undo
  // puts a rule back where it was, without re-deciding whether that spot is a good one.
  const back = editPolicyTextMany(result.text, result.undo, { insert: 'restore' })
  assert.equal(back.ok, true)
  assert.ok(sameProjection(projectDocument(parse(back.text)), projectDocument(parse(text))))
})

test('a batch is all or nothing: one bad op means nothing changes', () => {
  const text = `defaultDecision: deny
roles:
  ops:
    - tool: read
      decision: allow
    - tool: bash
      decision: ask
`
  const result = editPolicyTextMany(text, [
    { op: 'remove', role: 'ops', index: 1, rule: { tool: 'bash', decision: 'ask' } },
    // Stale: after the first removal this index does not hold what the second expects.
    { op: 'remove', role: 'ops', index: 1, rule: { tool: 'read', decision: 'allow' } },
  ])
  assert.equal(result.ok, false)
  assert.equal(result.code, 'rule-not-found')
})
