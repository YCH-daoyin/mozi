import assert from 'node:assert/strict'
import { test } from 'node:test'

import { DEFAULT_INITIATIVE, isStale, pickThread, shouldSpeak, urgencyOf } from '../lib/index.js'

/**
 * Initiative: whether to speak is a number, not a timer.
 *
 * The tests below are the behaviour contract — the ones a person would actually
 * notice if they broke: he does not invent topics, he shuts up when waved off, and he
 * names the thread that slipped rather than the newest one.
 */

const HOUR = 3_600_000
const DAY = 86_400_000
const NOW = 1_700_000_000_000

const thread = (overrides) => ({ what: '盯住那份数据的异常', at: NOW - 2 * DAY, ...overrides })

test('no threads, no talking — he never invents a reason', () => {
  const decision = shouldSpeak({ threads: [], dismissalsInWindow: 0 }, { now: NOW })
  assert.equal(decision.speak, false)
  assert.equal(decision.reason, 'no-threads')
  assert.equal(decision.thread, undefined)
})

test('being waved off buys silence longer than any urgency can buy speech', () => {
  const input = {
    threads: [thread(), thread({ what: '看那份报告' }), thread({ what: '审一段代码' })],
    lastSeenAt: NOW - 30 * DAY,
    dismissalsInWindow: 3,
    lastDismissedAt: NOW - 10 * HOUR,
  }
  // Urgency would be high on its own; the dismissal gate wins before arithmetic.
  const decision = shouldSpeak(input, { now: NOW })
  assert.equal(decision.speak, false)
  assert.equal(decision.reason, 'dismissed-recently')

  const later = shouldSpeak({ ...input, lastDismissedAt: NOW - 5 * DAY }, { now: NOW })
  assert.notEqual(later.reason, 'dismissed-recently', 'the silence expires')
})

test('a cooldown floor holds even when urgency is maximal', () => {
  const input = {
    threads: [thread(), thread({ what: 'b' }), thread({ what: 'c' })],
    lastSeenAt: NOW - 30 * DAY,
    lastSpokeAt: NOW - 1 * HOUR,
    dismissalsInWindow: 0,
  }
  const decision = shouldSpeak(input, { now: NOW })
  assert.equal(decision.speak, false)
  assert.equal(decision.reason, 'cooling-down')
  assert.ok(decision.urgency > DEFAULT_INITIATIVE.threshold, 'urgency was high; the floor still held')
})

test('urgency rises with what he owes and how long the boss has been away', () => {
  const base = { threads: [thread()], dismissalsInWindow: 0 }
  const justLeft = urgencyOf({ ...base, lastSeenAt: NOW - 1 * HOUR }, NOW, DEFAULT_INITIATIVE)
  const weekAway = urgencyOf({ ...base, lastSeenAt: NOW - 10 * DAY }, NOW, DEFAULT_INITIATIVE)
  assert.ok(weekAway > justLeft)

  const oneThread = urgencyOf({ ...base, lastSeenAt: NOW - 10 * DAY }, NOW, DEFAULT_INITIATIVE)
  const threeThreads = urgencyOf({
    threads: [thread(), thread({ what: 'b' }), thread({ what: 'c' })],
    lastSeenAt: NOW - 10 * DAY,
    dismissalsInWindow: 0,
  }, NOW, DEFAULT_INITIATIVE)
  assert.ok(threeThreads > oneThread)
})

test('repeated dismissals lower urgency, and never below zero', () => {
  const base = { threads: [thread()], lastSeenAt: NOW - 10 * DAY, lastDismissedAt: NOW - 10 * DAY }
  const once = urgencyOf({ ...base, dismissalsInWindow: 1 }, NOW, DEFAULT_INITIATIVE)
  const many = urgencyOf({ ...base, dismissalsInWindow: 9 }, NOW, DEFAULT_INITIATIVE)
  assert.ok(many < once)
  assert.ok(many >= 0)
})

test('the thread named is the one that slipped, not the newest', () => {
  const fresh = thread({ what: '刚接的事', at: NOW - HOUR })
  const slipped = thread({ what: '早就该办的事', at: NOW - 40 * DAY })
  assert.equal(pickThread([fresh, slipped], NOW, DEFAULT_INITIATIVE).what, '早就该办的事')

  // A passed deadline marks it stale even when it was touched recently.
  const expired = thread({ what: '过期的', at: NOW - HOUR, deadline: NOW - HOUR })
  assert.equal(isStale(expired, NOW, DEFAULT_INITIATIVE.staleDays), true)
  assert.equal(pickThread([fresh, expired], NOW, DEFAULT_INITIATIVE).what, '过期的')
})

test('a stale thread is flagged so the counter can admit it out loud', () => {
  const decision = shouldSpeak({
    threads: [thread({ at: NOW - 30 * DAY })],
    lastSeenAt: NOW - 30 * DAY,
    dismissalsInWindow: 0,
  }, { now: NOW })
  assert.equal(decision.stale, true)
  assert.equal(decision.speak, true, 'a slip worth admitting is worth mentioning')
})

test('one thread is not reason enough; two is — that is the threshold doing its job', () => {
  const one = {
    threads: [thread({ at: NOW - 3 * DAY })],
    lastSeenAt: NOW - 3 * DAY,
    dismissalsInWindow: 0,
  }
  const two = {
    threads: [thread({ at: NOW - 3 * DAY }), thread({ what: '另一件', at: NOW - 3 * DAY })],
    lastSeenAt: NOW - 3 * DAY,
    dismissalsInWindow: 0,
  }
  assert.equal(shouldSpeak(one, { now: NOW }).speak, false, 'one open thread does not justify a nudge')
  assert.equal(shouldSpeak(two, { now: NOW }).speak, true)
})

test('threshold is a dial: raising it makes a quieter shopkeeper', () => {
  const two = {
    threads: [thread({ at: NOW - 3 * DAY }), thread({ what: '另一件', at: NOW - 3 * DAY })],
    lastSeenAt: NOW - 3 * DAY,
    dismissalsInWindow: 0,
  }
  const quiet = { ...DEFAULT_INITIATIVE, threshold: 0.8 }
  assert.equal(shouldSpeak(two, { now: NOW }).speak, true)
  assert.equal(shouldSpeak(two, { now: NOW, config: quiet }).speak, false)
})
