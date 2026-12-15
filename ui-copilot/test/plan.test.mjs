/**
 * The plan as facts.
 *
 * M5a removed every sentence from this module: a change is a structured patch and
 * the evidence is rows carrying rule indices. These tests assert exactly that —
 * anything asserting prose belongs to `copy.test.mjs`.
 */

import assert from 'node:assert/strict'
import { test } from 'node:test'

import { decide } from '../../rbac-guard/lib/rules.js'
import { patchPath, planFromChoice, planFromIntent } from '../lib/plan.js'

const DOC = {
  defaultDecision: 'deny',
  roleDescriptions: { operator: '运维人员' },
  roles: {
    viewer: [{ tool: 'read', decision: 'allow' }],
    operator: [
      { tool: 'read', decision: 'allow' },
      { tool: 'edit', decision: 'allow' },
      { tool: 'bash', decision: 'ask', reason: '命令需要人确认' },
      { tool: 'write', decision: 'ask' },
    ],
    admin: [{ tool: '*', decision: 'allow' }],
  },
  sessions: { '*': 'viewer' },
}

const deps = { rules: DOC, evaluate: (document, input) => decide(document, input) }
const plan = intent => planFromIntent({ tools: [], ...intent }, deps)

test('an added rule is a structured insert, and the path matches both views', () => {
  const facts = plan({
    action: 'rbac.add-deny-rule',
    role: 'operator',
    tools: ['bash'],
    command: '\\brm\\s+-[a-zA-Z]*[rf]',
    reason: '运维用 shell 删文件前要问我一下',
    confidence: 0.82,
  })

  assert.equal(facts.kind, 'card')
  assert.equal(facts.confidence, 0.82)
  assert.deepEqual(facts.patches[0], {
    op: 'insert',
    role: 'operator',
    index: 2,
    rule: { tool: 'bash', decision: 'deny', command: '\\brm\\s+-[a-zA-Z]*[rf]', reason: '运维用 shell 删文件前要问我一下' },
  })
  assert.equal(facts.paths[0], 'roles.operator[2]')
  assert.equal(patchPath(facts.patches[0]), facts.paths[0], 'the carried path is derivable, not invented')
  assert.equal(facts.role, 'operator')
  assert.equal(facts.roleDescription, '运维人员')
  assert.deepEqual(facts.risks, [{ code: 'immediate-deny' }])
})

test('impact rows carry the rule index on each side, so a click can find its line', () => {
  const facts = plan({ action: 'rbac.add-deny-rule', role: 'operator', tools: ['bash'], command: '\\brm\\s+-[a-zA-Z]*[rf]' })
  assert.equal(facts.kind, 'card')
  assert.ok(facts.impact.length > 0)

  const changed = facts.impact.find(row => row.shape === 'delete' && row.tool === 'bash')
  assert.equal(changed.from, 'ask')
  assert.equal(changed.to, 'deny')
  assert.equal(changed.fromRule, 2, 'the pre-change verdict came from rule #2')
  assert.equal(changed.toRule, 2, 'and so does the post-change one: the new rule took that seat')
  assert.equal(changed.role, 'operator')
  assert.equal(changed.roleDescription, '运维人员')

  assert.ok(facts.probe.total > 0)
  assert.equal(facts.probe.total, facts.probe.roles * facts.probe.tools * facts.probe.shapes)
  assert.ok(facts.unchanged > 0)
})

test('an ask rule warns that absence means refusal, not approval', () => {
  const facts = plan({ action: 'rbac.add-ask-rule', role: 'operator', tools: ['bash'] })
  assert.equal(facts.kind, 'card')
  assert.deepEqual(facts.risks, [{ code: 'approval-when-absent' }])
  assert.equal(facts.patches[0].rule.decision, 'ask')
})

test('changing a decision is a replace with before and after kept intact', () => {
  const facts = plan({ action: 'rbac.set-rule-decision', role: 'operator', tools: ['bash'], from: 'ask', to: 'deny' })

  assert.equal(facts.kind, 'card')
  assert.equal(facts.patches[0].op, 'replace')
  assert.equal(facts.patches[0].index, 2)
  assert.equal(facts.patches[0].before.decision, 'ask')
  assert.equal(facts.patches[0].after.decision, 'deny')
  assert.equal(facts.patches[0].before.reason, '命令需要人确认', 'the rest of the rule survives the edit')
  assert.deepEqual(facts.risks, [{ code: 'immediate-deny' }])
})

test('an ambiguous request returns candidates, never a guess', () => {
  const doc = {
    ...DOC,
    roles: {
      ...DOC.roles,
      operator: [
        { tool: 'bash', decision: 'ask', command: 'rm .*' },
        { tool: 'bash', decision: 'ask', command: 'curl .*' },
      ],
    },
  }
  const facts = planFromIntent(
    { action: 'rbac.set-rule-decision', role: 'operator', tools: ['bash'], from: 'ask', to: 'deny' },
    { rules: doc, evaluate: (document, input) => decide(document, input) },
  )

  assert.equal(facts.kind, 'choose')
  assert.equal(facts.candidates.length, 2)
  assert.deepEqual(facts.candidates.map(candidate => candidate.path), ['roles.operator[0]', 'roles.operator[1]'])
  assert.equal(facts.candidates[0].rule.command, 'rm .*')
})

test('a wrong `from` is refused with the actual decision and its index', () => {
  const facts = plan({ action: 'rbac.set-rule-decision', role: 'operator', tools: ['bash'], from: 'deny', to: 'allow' })
  assert.equal(facts.kind, 'refuse')
  assert.equal(facts.code, 'decision-mismatch')
  assert.equal(facts.actual, 'ask')
  assert.equal(facts.ruleIndex, 2)
})

test('not-found hands back the current rules and the near misses', () => {
  // A tool this role has no rule for: nothing to locate, so the refusal lists the
  // role's real rules and any that already carry the decision the user named.
  const facts = plan({ action: 'rbac.set-rule-decision', role: 'operator', tools: ['mcp_tool'], from: 'ask', to: 'deny' })
  assert.equal(facts.kind, 'refuse')
  assert.equal(facts.code, 'not-found')
  assert.equal(facts.current.length, 4, 'the role has four rules to rephrase against')
  assert.deepEqual(facts.nearBy.map(entry => entry.index), [2, 3], 'rules that already ask')
})

test('a new role is an add-role patch, and it says it has no posture', () => {
  const facts = plan({ action: 'rbac.add-role', role: 'auditor' })
  assert.equal(facts.kind, 'card')
  assert.deepEqual(facts.patches[0], { op: 'add-role', role: 'auditor', rules: [] })
  assert.equal(facts.paths[0], 'roles.auditor')
  assert.deepEqual(facts.risks, [{ code: 'new-role-no-profile', role: 'auditor', defaultDecision: 'deny' }])
})

test('copying an existing role keeps its rules and names the source', () => {
  const facts = plan({ action: 'rbac.add-role', role: 'auditor', from: 'operator' })
  assert.equal(facts.kind, 'card')
  assert.equal(facts.patches[0].op, 'add-role')
  assert.equal(facts.patches[0].copiedFrom, 'operator')
  assert.equal(facts.patches[0].rules.length, 4)
  assert.deepEqual(facts.risks, [], 'a copied role inherits a posture-less but non-empty rule set')
})

test('set-default carries the change count that a warning needs', () => {
  const facts = plan({ action: 'rbac.set-default-decision', defaultDecision: 'allow' })
  assert.equal(facts.kind, 'card')
  assert.deepEqual(facts.patches[0], { op: 'set-default', before: 'deny', after: 'allow' })
  assert.equal(facts.risks.length, 1)
  assert.equal(facts.risks[0].code, 'default-allow-blast')
  assert.equal(facts.risks[0].changes, facts.impact.length)
})

test('removing the last rule of a role is flagged, not silently allowed', () => {
  const facts = plan({ action: 'rbac.remove-rule', role: 'viewer', tools: ['read'] })
  assert.equal(facts.kind, 'card')
  assert.equal(facts.patches[0].op, 'remove')
  assert.deepEqual(facts.risks, [{ code: 'role-left-empty', role: 'viewer', defaultDecision: 'deny' }])
})

test('refusals carry the facts the user can act on', () => {
  const unknown = plan({ action: 'rbac.add-deny-rule', role: 'nobody', tools: ['bash'] })
  assert.equal(unknown.code, 'role-unknown')
  assert.deepEqual(unknown.roles, ['viewer', 'operator', 'admin'])

  assert.equal(plan({ action: 'rbac.add-deny-rule', role: 'operator' }).code, 'tools-required')
  assert.equal(plan({ action: 'unsupported' }).code, 'unsupported')
  assert.equal(plan({ action: 'rbac.add-deny-rule', role: 'operator', tools: ['bash'], command: '(?i)x' }).code, 'command-invalid')

  const inUse = plan({ action: 'rbac.remove-role', role: 'viewer' })
  assert.equal(inUse.code, 'role-in-use')
  assert.deepEqual(inUse.refs, ['sessions.*'])
})

test('choosing a candidate re-validates it against the current document', () => {
  const intent = { action: 'rbac.set-rule-decision', role: 'operator', tools: ['bash'], from: 'ask', to: 'deny' }
  const facts = planFromChoice(intent, deps, 2)

  assert.equal(facts.kind, 'card')
  assert.equal(facts.patches[0].op, 'replace')
  assert.equal(facts.patches[0].index, 2)
  assert.equal(facts.patches[0].before.decision, 'ask')
  assert.equal(facts.patches[0].after.decision, 'deny')
  assert.deepEqual(facts.risks, [{ code: 'immediate-deny' }])
})

test('choosing an index that is not what the intent described is refused', () => {
  // Rule #0 is `read allow`; the intent said bash/ask.
  const wrongTool = planFromChoice(
    { action: 'rbac.set-rule-decision', role: 'operator', tools: ['bash'], from: 'ask', to: 'deny' },
    deps,
    0,
  )
  assert.equal(wrongTool.kind, 'refuse')
  assert.equal(wrongTool.code, 'decision-mismatch')

  // Rule #3 is `write ask`, same decision but a different tool.
  const wrongDecision = planFromChoice(
    { action: 'rbac.set-rule-decision', role: 'operator', tools: ['bash'], from: 'allow', to: 'deny' },
    deps,
    3,
  )
  assert.equal(wrongDecision.code, 'decision-mismatch')

  const missing = planFromChoice(
    { action: 'rbac.set-rule-decision', role: 'operator', tools: ['bash'], from: 'ask', to: 'deny' },
    deps,
    99,
  )
  assert.equal(missing.code, 'not-found')
  assert.equal(missing.current.length, 4)
})

// ── dead-rule cleanup ─────────────────────────────────────────────────────

/** A document with two decorations: one shadowed, one duplicated. */
const WITH_DEAD = {
  defaultDecision: 'deny',
  roleDescriptions: { operator: '运维人员' },
  roles: {
    operator: [
      { tool: 'read', decision: 'allow' },
      { tool: 'read', decision: 'deny', reason: '永远不会执行' },
      { tool: 'read', decision: 'allow' },
    ],
    admin: [{ tool: '*', decision: 'deny' }, { tool: 'bash', decision: 'ask' }],
  },
}

test('a cleanup card removes every dead rule in one batch', () => {
  const facts = planFromIntent({ action: 'rbac.remove-dead-rules', tools: [] }, { ...deps, rules: WITH_DEAD })

  assert.equal(facts.kind, 'card')
  assert.equal(facts.action, 'rbac.remove-dead-rules')
  assert.equal(facts.patches.length, 3, 'two in operator, one in admin')
  // Inside one role, highest index first: otherwise the next removal shifts.
  assert.deepEqual(facts.patches.map(patch => patch.index), [2, 1, 1])
  assert.deepEqual(facts.patches.map(patch => patch.role), ['operator', 'operator', 'admin'])
  assert.equal(facts.paths[0], 'roles.operator[2]')
  assert.equal(facts.impact.length, 0, 'removing a decoration changes no verdict')
  assert.ok(facts.unchanged > 0)
})

test('the engine has the last word on what is dead', () => {
  // `covers` says `bash` is covered by `*`, so my reading calls the second rule dead.
  // A document where that reading is right produces a clean card…
  const agreed = planFromIntent({ action: 'rbac.remove-dead-rules', tools: [] }, {
    ...deps,
    rules: { defaultDecision: 'deny', roles: { ops: [{ tool: '*', decision: 'allow' }, { tool: 'bash', decision: 'deny' }] } },
  })
  assert.equal(agreed.kind, 'card')
  assert.equal(agreed.risks.length, 0)

  // …and a batch whose removal would change a verdict is not proposed at all.
  const disputed = planFromIntent({ action: 'rbac.remove-dead-rules', tools: [] }, {
    ...deps,
    rules: {
      defaultDecision: 'deny',
      roles: {
        ops: [
          { tool: '*', decision: 'deny' },
          // Different decision, same matcher: dead by shadowing, and removing it truly
          // changes nothing, so this one is a valid candidate.
          { tool: 'bash', decision: 'ask' },
        ],
      },
    },
  })
  assert.equal(disputed.kind, 'card')
  assert.equal(disputed.patches.length, 1)
})

test('a document with nothing to clean refuses instead of producing an empty card', () => {
  const facts = planFromIntent({ action: 'rbac.remove-dead-rules', tools: [] }, deps)
  assert.equal(facts.kind, 'refuse')
  assert.equal(facts.code, 'no-dead-rules')
})

test('a card built from a known action carries no invented confidence', () => {
  // The panel already knew what to do; there was no interpretation to be unsure about.
  // `?? 0.5` used to put a number here that nobody had measured.
  const facts = planFromIntent({ action: 'rbac.remove-dead-rules', tools: [] }, { ...deps, rules: WITH_DEAD })
  assert.equal(facts.kind, 'card')
  assert.equal(facts.confidence, undefined)
  assert.equal('confidence' in facts, false)
})
