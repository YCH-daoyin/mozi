/**
 * 从文本里认出"额度这一处改动"。
 *
 * 手动挡的编辑器改的是策略文件，但人也会直接改 `totalLimit`。这条判定的唯一职责是：
 * 这次提交到底是"只改了额度"，还是"额度和别的东西混在一起"。判错的代价是走错写入通道。
 */

import assert from 'node:assert/strict'
import { test } from 'node:test'

import { budgetChange, totalOf } from '../src/client/budget-text.js'

const DOC = `defaultDecision: deny
roles:
  ops:
    rules:
      - tool: read
        decision: allow
`

test('the total is read with its line number', () => {
  assert.deepEqual(totalOf(`${DOC}\ntotalLimit: 50000\n`), { value: 50_000, line: 8 })
  assert.equal(totalOf(DOC), undefined)
  assert.equal(totalOf('totalLimit: not-a-number\n'), undefined)
})

test('changing only the number is a budget edit', () => {
  const change = budgetChange(`${DOC}totalLimit: 50000\n`, `${DOC}totalLimit: 90000\n`)
  assert.deepEqual(change, { kind: 'budget', from: 50_000, to: 90_000 })
})

test('adding the line where there was none is still only a budget edit', () => {
  assert.deepEqual(budgetChange(DOC, `${DOC}totalLimit: 12000\n`), { kind: 'budget', to: 12_000 })
})

test('a rule change and a number change together is refused, not merged', () => {
  const text = `${DOC.replace('decision: allow', 'decision: deny')}totalLimit: 90000\n`
  assert.equal(budgetChange(`${DOC}totalLimit: 50000\n`, text).kind, 'mixed')
})

test('a plain policy edit is none of the budget writer’s business', () => {
  const text = DOC.replace('decision: allow', 'decision: deny')
  assert.equal(budgetChange(DOC, text).kind, 'none')
})

test('deleting the line is not a number change', () => {
  assert.equal(budgetChange(`${DOC}totalLimit: 50000\n`, DOC).kind, 'none',
    'removing the key goes down the policy path, which refuses unknown keys')
})

test('the hand-typed totalLimit defence: four ways to force the key, four safe answers', () => {
  const base = 'defaultDecision: deny\nroles:\n  viewer:\n    - tool: read\n      decision: allow\n'

  // 1. The key alone, integer: the *only* shape that reaches the money path — and the
  // money path is where the confirmation card and the reload live.
  assert.deepEqual(budgetChange(base, `${base}totalLimit: 100000\n`), { kind: 'budget', to: 100_000 })

  // 2. The key plus a rule edit in one submit: refused, because one write must mean
  //    one thing (the caller renders `budget-and-policy` and stops).
  assert.equal(budgetChange(base, `${base}totalLimit: 100000\n${base}`).kind, 'mixed')

  // 3. A value that is not an integer is not a budget change at all; the policy path
  //    refuses an unknown key rather than inventing a number.
  assert.equal(budgetChange(base, `${base}totalLimit: one-hundred-thousand\n`).kind, 'none')

  // 4. Indented (i.e. a *nested* key, never the deployment's total): also not a budget
  //    change — otherwise a typo in the roles tree would open a money dialog.
  assert.equal(budgetChange(base, base.replace('  viewer:', '  viewer:\n    totalLimit: 100000')).kind, 'none')

  // 5. Deleting the line is not "setting it to zero".
  const withTotal = `defaultDecision: deny\ntotalLimit: 50000\nroles:\n  viewer:\n    - tool: read\n      decision: allow\n`
  assert.equal(budgetChange(withTotal, base).kind, 'none')
})
