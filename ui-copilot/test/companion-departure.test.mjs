/**
 * **出门可以，但得先让人把话说完。**
 *
 * 来历（2026-11-24 20:49，老板原话"妲己不开心直接丢下我自己去茶馆了"）：
 *
 *   20:49:47  他：怎么不出去走走，窝在洞里干什么？
 *   20:49:52  【act_done】出门去城南茶馆
 *   20:49:53  她：说得也是。……我出去一趟。你别急着走，回来我还有话。
 *
 * 她其实一点都不生气（`p=0.11`），出门也有由头（`curiosity=1.00`），
 * 甚至还留了一句"你别急着走"。**坏在时序**：说"我出去一趟"和"人已经在茶馆"
 * 是同一秒。他下一句「去哪里？这么晚了」是对着空气说的。
 *
 * 所以这里加一条：**正在说话的时候，出门有个"收拾一下"的空档**。
 * 人不是瞬移的——她说了要走，也要过几分钟才真的走。
 * 这几分钟里他还能拦她一句，她也有机会改主意（改主意走的是同一条 `go_out`）。
 */
import assert from 'node:assert/strict'
import test from 'node:test'

import { planDeparture, presenceOf } from '../lib/companion-place.js'

const NOW = new Date('2026-11-24T20:49:52+08:00').getTime()

test('I-03 正在说话时出门：先说走，过几分钟才真走', () => {
  const plan = planDeparture({
    now: NOW,
    minutes: 45,
    place: 'teahouse',
    why: '去听个热闹',
    liveTalk: true,
  })
  assert.equal(plan.deferred, true, '对话还没完，就不能当场搬她走')
  assert.ok(plan.presence.departAt > NOW, '得有个"几点走"')

  /** 说出口的那一秒：她还在屋里（他还能接一句）。 */
  const right = presenceOf({ 妲己: plan.presence }, '妲己', NOW + 1_000)
  assert.equal(right.place, 'room', '刚说完"我出去一趟"，人还得在屋里')

  /**
   * **空档过了只是"抬脚"，还没到（2026-12-13 23:5x）。**
   *
   * 老板："去打水的路上能被看到。"
   * `departAt` 是抬脚，`since` 是到达，中间那段路是真的。
   */
  const walking = presenceOf({ 妲己: plan.presence }, '妲己', plan.presence.departAt + 1_000)
  assert.equal(walking.place, 'room', '刚抬脚，人还在路上')
  const later = presenceOf({ 妲己: plan.presence }, '妲己', plan.presence.since + 1_000)
  assert.equal(later.place, 'teahouse', '走完这段路才到')
  assert.ok(later.until > plan.presence.since, '四十五分钟是从到的那一刻算')
})

test('I-03 没人在说话：该走就走，不给她凭空加一段等待', () => {
  const plan = planDeparture({
    now: NOW,
    minutes: 45,
    place: 'teahouse',
    why: '去听个热闹',
    liveTalk: false,
  })
  assert.equal(plan.deferred, false)
  const here = presenceOf({ 妲己: plan.presence }, '妲己', NOW + 1_000)
  assert.equal(here.place, 'room', '没人拦她，当场抬脚——但路还是要走')
  const arrived = presenceOf({ 妲己: plan.presence }, '妲己', plan.presence.since + 1_000)
  assert.equal(arrived.place, 'teahouse', '不凭空多等，走完就到')
})

test('I-03 空档里他再多说几句，也不会把出门时间一直往后推', () => {
  const first = planDeparture({ now: NOW, minutes: 45, place: 'teahouse', why: '去听个热闹', liveTalk: true })
  /** 他拦了一句 → 同一趟出门再计划一次：时间只能往后挪，不许无限延长。 */
  const again = planDeparture({
    now: NOW + 20_000,
    minutes: 45,
    place: 'teahouse',
    why: '去听个热闹',
    liveTalk: true,
    previous: first.presence,
  })
  assert.equal(again.presence.departAt, first.presence.departAt, '已经定下的出门时间不因再说话而改')
})

test('I-03 标记只在"还没到点"时生效；过了点，读到的就是她真在外面', () => {
  const plan = planDeparture({ now: NOW, minutes: 45, place: 'teahouse', why: '去听个热闹', liveTalk: true })
  const before = presenceOf({ 妲己: plan.presence }, '妲己', NOW)
  assert.equal(before.place, 'room')
  /**
   * 2026-12-13 23:5x：`departAt` 那一秒是"抬脚"，不是"到"。
   * 路上这一段是真的（老板要"去打水的路上能被看到"），到了才是 teahouse。
   */
  const stepping = presenceOf({ 妲己: plan.presence }, '妲己', plan.presence.departAt)
  assert.equal(stepping.place, 'room', '抬脚那一秒还在路上')
  const after = presenceOf({ 妲己: plan.presence }, '妲己', plan.presence.since)
  assert.equal(after.place, 'teahouse')
  /** 说清"她打算去哪"——面板上要能看出她在收拾东西准备走。 */
  assert.equal(after.why, '去听个热闹')
})
