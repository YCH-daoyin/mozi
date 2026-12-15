/**
 * 自查：**这个身体还讲不讲得通。**
 *
 * 老板 19:14："随时自查模型合理性。"
 *
 * 这一层不拦、不改，只让不合理变得看得见——改了就等于让她永远健康。
 */
import assert from 'node:assert/strict'
import test from 'node:test'

import { HOMEOSTASIS } from '../lib/companion-body-model.js'
import { auditOf, worstOf } from '../lib/companion-sanity.js'

const ok = (over = {}) => ({
  hunger: 0.3, thirst: 0.2, fatigue: 0.3, bladder: 0.1, cleanliness: 0.1,
  strength: 0.8, hr: 72, tempSkin: 36.5, cortisol: 0.3, ...over,
})

test('身上正常的时候一句话不说', () => {
  assert.deepEqual(auditOf(ok()), [])
})

/**
 * **判据本身也要有出处。**
 *
 * 踩过（19:20）：原先拿 `tempSkin < 34.5` 当濒死线，一上线就把她判成冻僵——
 * 可 33.3℃ 是平静时的**体表**温度（baselineTemp − 3.2），不是核心体温。
 * 看生死看核心；皮温只说手脚凉不凉。
 */
test('皮温三十三度三是正常的（平静时的体表温度），不许报警', () => {
  assert.deepEqual(auditOf(ok({ tempSkin: 33.3 })), [])
})

test('皮温掉到二十九度：那才是冻伤了', () => {
  const found = auditOf(ok({ tempSkin: 29 }))
  assert.equal(found[0].code, 'skin-frozen')
  assert.equal(found[0].level, 3)
})

test('饿透了还满力：这两件事在活人身上不会同时成立', () => {
  const found = auditOf(ok({ hunger: 0.92, strength: 1 }))
  assert.ok(found.some(row => row.code === 'starving-but-strong'))
})

test('饿渴累全在零附近：这个身体没在过日子', () => {
  const found = auditOf(ok({ hunger: 0, thirst: 0, fatigue: 0, bladder: 0, cleanliness: 0 }))
  assert.ok(found.some(row => row.code === 'nothing-accumulates'))
})

test('激素贴着零：身上没有任何动静', () => {
  const found = auditOf(ok({ cortisol: 0, ...{ dopamine: 0 } }))
  assert.ok(found.some(row => /hormones-dead|cortisol-floor/.test(row.code)))
})

test('四个回归量全正好在设定点：这一步没演化过', () => {
  const found = auditOf(
    { ...ok(), strength: HOMEOSTASIS.relax.strength.set, hr: HOMEOSTASIS.relax.hr.set,
      tempSkin: HOMEOSTASIS.relax.tempSkin.set, cortisol: HOMEOSTASIS.relax.cortisol.set },
    HOMEOSTASIS,
  )
  assert.ok(found.some(row => row.code === 'no-evolution'))
})

test('严重的排在前面（先报活人不可能的那条）', () => {
  const found = auditOf(ok({ tempSkin: 29, cortisol: 0.01 }))
  assert.equal(worstOf(found)?.level, 3)
})

test('只报告，不修正：查完状态一个数都不变', () => {
  const before = ok({ tempSkin: 33.3, strength: 1, hunger: 0.95 })
  const copy = { ...before }
  auditOf(before)
  assert.deepEqual(before, copy)
})
