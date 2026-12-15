/**
 * 写入门槛的单测：这是"为什么记住了这句"的唯一依据，必须能复现。
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { WRITE_THRESHOLD, affectIntensityOf, gateWrite } from '../lib/write-gate.js'

test('明确要求记住 → 必写，且理由里说得出来', () => {
  const verdict = gateWrite({ text: '记住，财务口径以月底结账那张表为准' })
  assert.equal(verdict.write, true)
  assert.ok(verdict.reasons.some(reason => reason.startsWith('explicit-remember')))
  assert.equal(verdict.candidates[0].kind, 'fact')
  assert.equal(verdict.candidates[0].text, '记住，财务口径以月底结账那张表为准'.slice(0, 120))
})

test('纯寒暄 → 不写（原话仍由原话层保留）', () => {
  const verdict = gateWrite({ text: '好' })
  assert.equal(verdict.write, false)
  assert.deepEqual(verdict.candidates, [])
  assert.ok(verdict.score < WRITE_THRESHOLD)
})

test('偏好 → 写成 preference，importance 不虚高', () => {
  const verdict = gateWrite({ text: '我讨厌周末加班，尤其是临时加的' })
  assert.equal(verdict.write, true)
  const candidate = verdict.candidates.find(row => row.kind === 'preference')
  assert.ok(candidate, '应有一条 preference')
  assert.ok(candidate.importance <= 0.7)
})

test('结论不许改写原话：文本必须是原话本身', () => {
  const text = '我这个月手头紧，别排大项目'
  const verdict = gateWrite({ text })
  for (const candidate of verdict.candidates) {
    assert.ok(text.includes(candidate.text.replace('…', '')), `结论不得凭空改写：${candidate.text}`)
  }
})

test('情绪很重的话，没有偏好词也要记一条', () => {
  const verdict = gateWrite({
    text: '算了，不说了',
    pad: { pleasure: -0.9, arousal: 0.85, dominance: -0.6 },
  })
  assert.equal(verdict.write, true)
  assert.equal(verdict.candidates[0].kind, 'episode')
  assert.ok(verdict.reasons.some(reason => reason.startsWith('affect:')))
})

test('平静的难过不该和炸毛一样重', () => {
  const calm = affectIntensityOf({ pleasure: -0.8, arousal: 0.1, dominance: 0 })
  const angry = affectIntensityOf({ pleasure: -0.8, arousal: 0.9, dominance: 0.5 })
  assert.ok(calm < angry, `低唤起应更轻：calm=${calm} angry=${angry}`)
  assert.ok(angry <= 1 && calm >= 0)
})

test('同输入同输出：判两次结果一致（可复现）', () => {
  const input = { text: '记住下周三是评审', pad: { pleasure: 0.1, arousal: 0.4, dominance: 0.2 } }
  assert.deepEqual(gateWrite(input), gateWrite(input))
})

test('多信号叠加收敛：三条弱信号不压过一条「记住」', () => {
  const explicit = gateWrite({ text: '记住我不喜欢周六的安排，我会提前说' })
  const weak = gateWrite({ text: '我不喜欢，我会提前说' })
  assert.ok(explicit.score >= weak.score)
  assert.ok(explicit.score <= 1)
})

/**
 * 问句不是事实。
 *
 * 实测踩过：老板问"你还记得我是做什么的吗？"，因含"我是做"被当成身份事实写进记忆，
 * 之后模型真拿这句当"老板说过的话"。记忆一旦被问题污染，后面所有"记得"都是假的。
 */
test('问句不写成事实（除非明确要求记住）', async () => {
  const { gateWrite } = await import('../lib/write-gate.js')
  assert.equal(gateWrite({ text: '你还记得我是做什么的吗？' }).write, false)
  assert.equal(gateWrite({ text: '我叫什么名字？' }).write, false)
  assert.equal(gateWrite({ text: '记住：我是做化工的' }).write, true)
  assert.equal(gateWrite({ text: '我叫老赵，做化工产线数据' }).write, true)
})
