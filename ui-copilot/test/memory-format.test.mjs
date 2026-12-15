/**
 * 事实卡的格式：**每条都要带出处和分量**，且不许编。
 *
 * 这一组测的是"给模型看的方式"，不是检索：同样几条记忆，
 * 平铺和带分量，模型用起来的差别就是"念稿"和"有底"。
 */
import assert from 'node:assert/strict'
import test from 'node:test'

import { memoryCard, memorySection, whenZh } from '../lib/memory-format.js'

const now = 1_700_000_000_000
const DAY = 86_400_000

test('多久以前用人的说法，不假精确', () => {
  assert.equal(whenZh(30 * 60_000), '刚才')
  assert.equal(whenZh(5 * 3_600_000), '5 小时前')
  assert.equal(whenZh(DAY), '昨天')
  assert.equal(whenZh(3 * DAY), '3 天前')
  assert.equal(whenZh(14 * DAY), '2 周前')
  assert.equal(whenZh(90 * DAY), '3 个月前')
})

test('卡片带类型、时间、提过几次', () => {
  const card = memoryCard({ text: '老赵做化工产线数据', kind: 'fact', at: now - 21 * DAY, recallCount: 2 }, now)
  assert.match(card, /老赵做化工产线数据/)
  assert.match(card, /事实/)
  assert.match(card, /3 周前/)
  assert.match(card, /提过 2 次/)
})

test('有情绪才写语气，没强度不猜', () => {
  const warm = memoryCard({ text: '想换工作', kind: 'episode', at: now - 7 * DAY, affect: { pad: { v: -0.6 }, intensity: 0.8 } }, now)
  assert.match(warm, /当时语气：不太好/)
  const plain = memoryCard({ text: '想换工作', kind: 'episode', at: now - 7 * DAY, affect: { pad: { v: -0.6 }, intensity: 0.1 } }, now)
  assert.doesNotMatch(plain, /语气/)
})

test('什么都没有时只写内容，不编括号', () => {
  assert.equal(memoryCard({ text: '他养了只猫' }, now), '· 他养了只猫')
})

test('段落开头有规矩：别复述、别翻旧账、别编故事', () => {
  const section = memorySection([{ text: '老赵做化工产线数据', kind: 'fact', at: now - 21 * DAY }], now)
  assert.match(section, /不是台词/)
  assert.match(section, /别逐条复述/)
  assert.match(section, /不要把卡片编成故事/)
})

test('没有记忆就不占上下文', () => {
  assert.equal(memorySection([], now), '')
})
