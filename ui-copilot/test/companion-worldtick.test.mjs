/**
 * **第三条通路：她看世界。**
 *
 * 老板指出的架构缺口：
 *   消息（他说话才运行）+ 主动性（内部压力攒够才动）——
 *   **少一条：世界变了、或者世界静太久了，她自己会动。**
 *
 * 这一组守四条：
 *   一、**有东西动过没看 → 先惦记**（被动应激比主动更急）；
 *   二、**静太久 → 待不住**（主动）；
 *   三、**理由用世界的话说**，不用"你该去看看"；
 *   四、**两种刹车**：刚因世界动过、刚因压力动过，都不插队。
 */
import assert from 'node:assert/strict'
import test from 'node:test'

import {
  NOTICE_AFTER_MS,
  STIR_AFTER_MS,
  WORLD_ACT_GAP_MS,
  worldTriggerOf,
} from '../lib/companion-worldtick.js'

const far = { lastWorldActMs: Infinity, lastPressureActMs: Infinity }

test('W-01 有东西动过、她还没去看 → 她惦记（被动应激）', () => {
  const got = worldTriggerOf({ ...far, pendingEventMs: NOTICE_AFTER_MS + 1, sinceTalkMs: 60_000 })
  assert.equal(got?.kind, 'notice')
  assert.match(got.reason, /还没去看|还记着/)
  for (const word of ['你该', '去看看', '应该']) {
    assert.ok(!got.reason.includes(word), `理由里出现了指令「${word}」`)
  }
})

test('W-02 静太久 → 待不住（主动），并且说得出多久', () => {
  const got = worldTriggerOf({ ...far, pendingEventMs: -1, sinceTalkMs: 2 * 3_600_000 + 15 * 60_000 })
  assert.equal(got?.kind, 'stir')
  assert.match(got.reason, /2 个钟头/)
  assert.match(got.reason, /待不住/)
})

test('W-03 惦记比待不住更急：两样都成立时，先给"还没去看"', () => {
  const got = worldTriggerOf({ ...far, pendingEventMs: NOTICE_AFTER_MS + 1, sinceTalkMs: STIR_AFTER_MS * 4 })
  assert.equal(got?.kind, 'notice')
})

test('W-04 刹车一：刚因世界动过，不插队', () => {
  const got = worldTriggerOf({
    lastWorldActMs: WORLD_ACT_GAP_MS - 1,
    lastPressureActMs: Infinity,
    pendingEventMs: NOTICE_AFTER_MS * 3,
    sinceTalkMs: STIR_AFTER_MS * 3,
  })
  assert.equal(got, null)
})

test('W-05 刹车二：刚因压力动过，也不插队（免得像被遥控）', () => {
  const got = worldTriggerOf({
    lastWorldActMs: Infinity,
    lastPressureActMs: WORLD_ACT_GAP_MS - 1,
    pendingEventMs: NOTICE_AFTER_MS * 3,
    sinceTalkMs: STIR_AFTER_MS * 3,
  })
  assert.equal(got, null)
})

test('W-06 世界没什么事：不动（刚说过话、也没东西动过）', () => {
  assert.equal(worldTriggerOf({ ...far, pendingEventMs: -1, sinceTalkMs: 60_000 }), null)
  /** 事件刚发生、还没到"惦记"的程度，也别急。 */
  assert.equal(worldTriggerOf({ ...far, pendingEventMs: 1_000, sinceTalkMs: 60_000 }), null)
})
