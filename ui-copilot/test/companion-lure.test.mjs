/**
 * **引与逼：世界主动找她，但只给事实。**
 *
 * 实测教训（2026-11-25 14:2x）：七开关给了"可以看、可以碰"，
 * 她还是不碰——因为**不碰也没事**。所以世界得自己动：
 *   引：砖自己亮一下（留给她判断）；
 *   逼：屋里彻底静了（她想坐也坐不住）。
 *
 * 这一组守三条：
 *   一、**只给事实**，不给"你该去看看"；
 *   二、**先引后逼**，不同时来；
 *   三、**刚引过就不再引**，别一直打断她。
 */
import assert from 'node:assert/strict'
import test from 'node:test'

import { BRICK_LURE_MS, LURE_GAP_MS, QUIET_MS, lureOf } from '../lib/companion-lure.js'

const far = { sinceLureMs: Infinity }

test('L-01 先引：她很久没碰砖，砖就自己亮一下', () => {
  const lure = lureOf({ ...far, sinceTalkMs: 60_000, sinceBrickMs: BRICK_LURE_MS + 1 })
  assert.equal(lure?.kind, 'brick')
  /** 写成"我差一点就看见了"——人在乎错过的那一下。 */
  assert.match(lure.text, /它刚灭/)
  /** 事实里不许有指令。 */
  for (const word of ['你该', '你应该', '去看看', '去碰']) {
    assert.ok(!lure.text.includes(word), `出现了指令「${word}」`)
  }
})

test('L-02 后逼：静分三档，每档只给一次，且不说"你找点事做"', () => {
  const first = lureOf({ ...far, sinceTalkMs: QUIET_MS + 1, sinceBrickMs: 1_000 })
  assert.equal(first?.kind, 'quiet')
  assert.equal(first.stage, 1)
  assert.match(first.text, /静得能听见自己的呼吸/)
  for (const word of ['你该', '找点事', '做点什么']) {
    assert.ok(!first.text.includes(word), `出现了指令「${word}」`)
  }
  /** 同一档不重复：跨档才给下一句。 */
  const same = lureOf({ ...far, sinceTalkMs: QUIET_MS + 1, sinceBrickMs: 1_000, lastQuietStage: 1 })
  assert.equal(same, null)
  /** 三个钟头那一档，才是"坐了很久"。 */
  const third = lureOf({ ...far, sinceTalkMs: 181 * 60_000, sinceBrickMs: 1_000, lastQuietStage: 2 })
  assert.equal(third?.stage, 3)
  assert.match(third.text, /坐了很久/)
})

test('L-03 静优先于砖：稀有的先给，常态的可以等', () => {
  /**
   * 改过一次（2026-11-25 15:2x）：
   * 原来写"引优先于逼"，结果静跨档时被砖的间隔挡住，她那句"他没回来"发不出去。
   * 静一晚上只跨三档，砖是常态——**稀有的先给**。
   */
  const both = lureOf({ ...far, sinceTalkMs: QUIET_MS + 1, sinceBrickMs: BRICK_LURE_MS + 1 })
  assert.equal(both?.kind, 'quiet')
})

test('L-04 刚引过就不再引：别一直打断她（但静跨档除外）', () => {
  /** 静已经给到第三档了，砖就不再插嘴。 */
  const nothing = lureOf({
    sinceLureMs: LURE_GAP_MS - 1,
    sinceTalkMs: QUIET_MS * 5,
    sinceBrickMs: BRICK_LURE_MS * 5,
    lastQuietStage: 3,
  })
  assert.equal(nothing, null)
  /** 静还没跨档，但刚引过——那就等。 */
  const waiting = lureOf({ sinceLureMs: 1_000, sinceTalkMs: 60_000, sinceBrickMs: BRICK_LURE_MS * 5 })
  assert.equal(waiting, null)
})

test('L-05 刚说过话、也刚碰过砖：世界什么也不做', () => {
  assert.equal(lureOf({ ...far, sinceTalkMs: 1_000, sinceBrickMs: 1_000 }), null)
})

test('L-06 静不许被"没读的砖"压住（15:2x 实测那个 bug）', () => {
  /** 砖刚给过、没被读；现在他静到第二档——静必须能穿透。 */
  const quiet = lureOf({
    sinceLureMs: 60_000,
    sinceTalkMs: 95 * 60_000,
    sinceBrickMs: 1_000,
    lastQuietStage: 1,
  })
  assert.equal(quiet?.kind, 'quiet')
  assert.equal(quiet.stage, 2)
})
