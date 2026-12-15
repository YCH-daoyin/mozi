import assert from 'node:assert/strict'
import { test } from 'node:test'

import { parseIntent } from '../lib/intent.js'

test('parses a bare JSON intent', () => {
  const out = parseIntent('{"action":"rbac.add-deny-rule","role":"ops","tools":["bash"],"reason":"限制运维","confidence":0.9}')
  assert.equal(out.ok, true)
  assert.equal(out.intent.action, 'rbac.add-deny-rule')
  assert.deepEqual(out.intent.tools, ['bash'])
  assert.equal(out.intent.confidence, 0.9)
})

test('tolerates code fences and surrounding prose', () => {
  const text = '好的，这是结果：\n```json\n{"action":"rbac.set-default-decision","defaultDecision":"deny","confidence":0.8}\n```\n'
  const out = parseIntent(text)
  assert.equal(out.ok, true)
  assert.equal(out.intent.defaultDecision, 'deny')
})

test('rejects an action outside the allowlist', () => {
  const out = parseIntent('{"action":"rbac.delete-everything"}')
  assert.equal(out.ok, false)
  assert.match(out.reason, /schema/)
})

test('rejects a reply with no JSON at all', () => {
  const out = parseIntent('我需要更多信息才能回答。')
  assert.equal(out.ok, false)
  assert.match(out.reason, /no JSON/)
})

test('rejects confidence outside 0..1', () => {
  const out = parseIntent('{"action":"unsupported","confidence":42}')
  assert.equal(out.ok, false)
})

test('defaults are applied for omitted optional fields', () => {
  const out = parseIntent('{"action":"rbac.add-role","role":"auditor"}')
  assert.equal(out.ok, true)
  assert.deepEqual(out.intent.tools, [])
  assert.equal(out.intent.confidence, 0.5)
  assert.equal(out.intent.reason, '')
})

test('a JSON object embedded in a longer string is extracted by brace balance', () => {
  const out = parseIntent('prefix {"action":"unsupported","reason":"含 } 的说明"} suffix')
  assert.equal(out.ok, true)
  assert.equal(out.intent.reason, '含 } 的说明')
})

test('null means "absent" for optional fields (observed from the real model)', () => {
  const out = parseIntent('{"action":"rbac.add-deny-rule","role":"ops","tools":["bash"],'
    + '"defaultDecision":null,"reason":"为 ops 添加拒绝规则","confidence":0.95}')
  assert.equal(out.ok, true)
  assert.equal(out.intent.action, 'rbac.add-deny-rule')
  assert.equal(out.intent.defaultDecision, undefined)
  assert.deepEqual(out.intent.tools, ['bash'])
  assert.equal(out.intent.confidence, 0.95)
})

test('null tools normalises to an empty list', () => {
  const out = parseIntent('{"action":"rbac.set-default-decision","defaultDecision":"deny","tools":null,"role":null}')
  assert.equal(out.ok, true)
  assert.deepEqual(out.intent.tools, [])
  assert.equal(out.intent.role, undefined)
})

test('empty string means "absent" too (also observed from the model)', () => {
  const out = parseIntent('{"action":"rbac.set-default-decision","role":"","tools":[],'
    + '"defaultDecision":"deny","reason":"改成默认拒绝","confidence":0.95}')
  assert.equal(out.ok, true)
  assert.equal(out.intent.role, undefined)
  assert.equal(out.intent.defaultDecision, 'deny')
})

test('an empty defaultDecision is dropped rather than rejected', () => {
  const out = parseIntent('{"action":"rbac.add-ask-rule","role":"","tools":["subagent"],'
    + '"defaultDecision":"","reason":"需要审批","confidence":0.9}')
  assert.equal(out.ok, true)
  assert.equal(out.intent.defaultDecision, undefined)
  assert.deepEqual(out.intent.tools, ['subagent'])
})

test('the action allowlist covers what the planner can actually do', async () => {
  // M5b fix: `set-rule-decision` was missing from the allowlist, so the model could
  // never ask to change a decision — and the pick-one path was unreachable.
  const { INTENT_ACTIONS } = await import('../lib/intent.js')
  for (const action of ['rbac.set-rule-decision', 'rbac.remove-rule', 'rbac.remove-role']) {
    assert.ok(INTENT_ACTIONS.includes(action), `${action} must be allowed`)
  }
})
