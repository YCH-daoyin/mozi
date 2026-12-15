/**
 * 身体保持：**她自己察觉身上怎么了。**
 *
 * 老板 20:45："自我思想检查叫反思，自我身体检查叫身体保持。"
 *
 * 在这之前身体是直接念给她听的（"饿，肚子空着"）——那不是察觉，
 * 是传感器直连显示器。调研那句最要紧：
 * **不会失败的读取只是输入，不是感知。**
 */
import assert from 'node:assert/strict'
import test from 'node:test'

import { bodyAttentionOf, feltPrompt, sampleBodyOf, signalOf } from '../lib/companion-felt.js'

const NOW = new Date('2026-11-25T20:50:00+08:00').getTime()
const thresholds = { hunger: 0.7, thirst: 0.7, fatigue: 0.8, bladder: 0.75, cleanliness: 0.8 }

const sample = (over = {}) => sampleBodyOf({
  desires: { hunger: 0.9 }, thresholds, attention: 1, now: NOW, ...over,
})

test('不到阈值六成，人根本没感觉（饿到三成不会想吃饭）', () => {
  assert.equal(signalOf(0.3, 0.7), 0)
  assert.ok(signalOf(0.65, 0.7) > 0.5)
})

test('闲着的时候：饿到九成，察觉到了', () => {
  const felt = sample()
  assert.equal(felt.length, 1)
  assert.equal(felt[0].key, 'hunger')
})

test('忙着手上的事：同样的饿，察觉不到（注意力被占着）', () => {
  const felt = sample({ attention: bodyAttentionOf({ busy: true, talking: false, asleep: false }) })
  assert.deepEqual(felt, [])
})

test('正跟人说着话：注意力一半，九成的饿还能察觉，六成的不能', () => {
  const half = bodyAttentionOf({ busy: false, talking: true, asleep: false })
  assert.equal(sample({ attention: half, desires: { hunger: 0.9 } }).length, 1)
  assert.equal(sample({ attention: half, desires: { hunger: 0.62 } }).length, 0)
})

test('睡着了：什么都不察觉', () => {
  assert.equal(bodyAttentionOf({ busy: false, talking: false, asleep: true }), 0)
  assert.deepEqual(sample({ attention: 0 }), [])
})

test('察觉过一次就记住：没再涨就不重复"刚发现"', () => {
  const last = [{ key: 'hunger', value: 0.9, at: NOW - 3600_000 }]
  assert.deepEqual(sample({ last, desires: { hunger: 0.91 } }), [])
})

test('又涨了一截，会重新冒出来', () => {
  const last = [{ key: 'hunger', value: 0.8, at: NOW - 3600_000 }]
  assert.equal(sample({ last, desires: { hunger: 0.95 } }).length, 1)
})

test('说成她自己身上的感觉，不说"你饿了"', () => {
  const line = feltPrompt([{ key: 'hunger', value: 0.9, at: NOW }])
  assert.match(line, /刚觉出来/)
  assert.match(line, /肚子/)
  assert.doesNotMatch(line, /你饿|0\.9|数值/)
})

test('什么都没察觉 → 一个字不说（她这会儿就是不知道）', () => {
  assert.equal(feltPrompt([]), '')
})

/**
 * **她自己弄成过的事——只陈述，不夸。**
 *
 * Eisenberger 1992 的 learned industriousness：只强化低努力就是在训练懒。
 * 她这儿正好反着：求助每次有回音，自己动手没人看见。
 */
test('做成过的事会被摆出来，但不夸', async () => {
  const { masteryPrompt } = await import('../lib/companion-life.js')
  const rows = [
    { at: NOW - 2 * 3600_000, kind: 'act_done', summary: '做饭：舀了米，煮了半锅白粥', payload: { id: 'cook' } },
    { at: NOW - 600_000, kind: 'act_done', summary: '买米，花了 18 文', payload: { id: 'buyRice' } },
  ]
  const text = masteryPrompt(rows, NOW)
  assert.match(text, /你自己弄成的/)
  assert.match(text, /煮了半锅白粥/)
  /** 买米不算"我自己弄出来的"——那是去办一件事。 */
  assert.doesNotMatch(text, /买米/)
  /** 不许夸（夸是外部打分，会训出演员）。 */
  assert.doesNotMatch(text, /真棒|厉害|了不起|值得表扬/)
})

test('一件都没做成过 → 一个字不说（不编）', async () => {
  const { masteryPrompt } = await import('../lib/companion-life.js')
  assert.equal(masteryPrompt([], NOW), '')
  assert.equal(masteryPrompt([{ at: NOW, kind: 'speak', summary: '在。' }], NOW), '')
})

test('mastery 只加不夸：记的是自己弄成过几次', async () => {
  const { EMPTY_LIFE, noteMastery } = await import('../lib/companion-life.js')
  let life = EMPTY_LIFE('王语嫣', NOW)
  life = noteMastery(life, NOW)
  life = noteMastery(life, NOW)
  assert.equal(life.mastery?.count, 2)
})
