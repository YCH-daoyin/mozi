/**
 * 忽然想起：**"忘"是功能，不是故障。**
 *
 * 这组测试守四件事：
 *
 * 一、**太新的不算想起**。刚发生的事不需要"想起"，它就在眼前。
 * 二、**没有被撞到就不浮**。这是普鲁斯特那条：回忆是被撞出来的，不是调出来的。
 * 三、**淡到底的撞不动**。老而轻的事，撞也撞不出来——这就是"忘"。
 * 四、**不产出摘要**。输出只有半截话，不给日期、不给经过、不给结论。
 *    一旦给了，她就有了一份"今日回顾"，那是最像档案员的东西。
 */
import assert from 'node:assert/strict'
import test from 'node:test'

import { etchOf, weightOf } from '../lib/companion-etch.js'

const NOW = new Date('2026-11-25T18:00:00+08:00').getTime()
const day = n => NOW - n * 86_400_000

const row = (at, kind, summary) => ({ at, kind, summary })

test('太新的事不说"想起"（它就在眼前）', () => {
  const fresh = row(NOW - 3600_000, 'feel', '炭味让他想起小时候')
  assert.equal(etchOf([fresh], ['炭'], NOW), null)
})

test('旧事被同一个词撞到 → 浮上来', () => {
  const old = row(day(5), 'journal', '在茶楼坐到炉子灭了才走')
  const etch = etchOf([old], ['茶楼', '炭'], NOW)
  assert.ok(etch !== null)
  assert.match(etch.line, /忽然想起/)
  assert.match(etch.line, /茶楼/)
})

test('没撞到 → 一直沉着（不主动提）', () => {
  const old = row(day(5), 'journal', '在茶楼坐到炉子灭了才走')
  assert.equal(etchOf([old], ['米', '水', '冷'], NOW), null)
})

test('输出里不许有日期、不许有经过（那是档案，不是回忆）', () => {
  const old = row(day(9), 'feel', '他说"你像雪"那天，我在窗边站了很久')
  const etch = etchOf([old], ['窗'], NOW)
  assert.ok(etch !== null)
  assert.doesNotMatch(etch.line, /\d{4}|\d+月|\d+日|那天.*说/)
  assert.match(etch.line, /记不太清/)
})

test('淡到底的撞不动（四十天前喝口水这种事，根本浮不上来）', () => {
  const trivial = row(day(40), 'act_done', '喝水：舀了半瓢')
  assert.ok(weightOf(trivial, NOW) < 0.18)
  assert.equal(etchOf([trivial], ['水'], NOW), null)
})

test('同样旧，"被顶了一下"比"喝了口水"重得多', () => {
  const felt = row(day(10), 'feel', '他说我像在演')
  const drank = row(day(10), 'act_done', '喝水：舀了半瓢')
  assert.ok(weightOf(felt, NOW) > weightOf(drank, NOW) * 3)
})

test('冷却：刚想起过一回，短时间内不再想起第二件', () => {
  const a = row(day(5), 'journal', '在茶楼坐到炉子灭了')
  const b = row(day(6), 'journal', '茶楼那个说书的讲了一半就走了')
  const etch = etchOf([a, b], ['茶楼'], NOW, { lastEtchAt: NOW - 5 * 60_000 })
  assert.equal(etch, null)
})

test('冷却过了就可以再想起', () => {
  const a = row(day(5), 'journal', '在茶楼坐到炉子灭了')
  assert.ok(etchOf([a], ['茶楼'], NOW, { lastEtchAt: NOW - 90 * 60_000 }) !== null)
})

test('不是"最重的那件"天天冒头，是"这次恰好被撞到的那件"', () => {
  const heavy = row(day(2), 'feel', '他说我像在演，我半天说不出话')
  const light = row(day(20), 'journal', '茶楼的伙计认得我了')
  const etch = etchOf([heavy, light], ['茶楼'], NOW)
  assert.ok(etch !== null)
  assert.equal(etch.row.summary, light.summary)
})
