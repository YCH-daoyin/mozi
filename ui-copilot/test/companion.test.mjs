/**
 * 陪伴心跳的判定：**每一条'不该说话'都必须有理由**。
 *
 * 这一组测的不是"她会不会说话"，是"她能不能闭嘴"——
 * 陪伴型最容易做成的样子是定时问候机器人，那就不是陪伴了。
 */
import assert from 'node:assert/strict'
import test from 'node:test'

import { beat, wakeNotice, DEFAULT_RHYTHM } from '../lib/companion.js'

const base = { sinceLastUserMs: 8 * 3600_000, spokeToday: 0, lastAttemptIgnored: false, hour: 15 }

test('安静够久、今天没开过口、白天 → 可以开口', () => {
  assert.equal(beat(base), 'speak')
})

test('老板刚说完话 → 安静（还在聊，别插嘴）', () => {
  assert.equal(beat({ ...base, sinceLastUserMs: 60_000 }), 'quiet')
})

test('今天已经开过口 → 安静（别黏人）', () => {
  assert.equal(beat({ ...base, spokeToday: DEFAULT_RHYTHM.maxSpokePerDay }), 'quiet')
})

test('上次开口老板没接 → 安静（再开口就是骚扰）', () => {
  assert.equal(beat({ ...base, lastAttemptIgnored: true }), 'quiet')
})

test('深夜 → 安静（不许打扰）', () => {
  assert.equal(beat({ ...base, hour: 23 }), 'quiet')
  assert.equal(beat({ ...base, hour: 3 }), 'quiet')
  assert.equal(beat({ ...base, hour: 8 }), 'speak')
})

test('从没说过话 → 安静（还不熟，不主动）', () => {
  assert.equal(beat({ ...base, sinceLastUserMs: null }), 'quiet')
})

test('叫醒时只给事实，不给台词', () => {
  const notice = wakeNotice(base)
  assert.match(notice, /8 小时/)
  assert.doesNotMatch(notice, /你应该|你可以问问|想不想/)
})
