/**
 * 读空气的观察层。
 *
 * 三件事必须成立，否则"体谅"会变成"打扰"：
 * 一是阈值（<3s 不算犹豫），二是新鲜度（七天前的悬停不算），
 * 三是记性（同一条建议一天一次、被拒七天）。
 */

import assert from 'node:assert/strict'
import { beforeEach, test } from 'node:test'

/** A `localStorage` stand-in; `broken` throws on every call, like private mode. */
function installStorage({ broken = false } = {}) {
  const data = new Map()
  globalThis.window = {
    localStorage: {
      getItem: key => {
        if (broken) throw new Error('denied')
        return data.has(key) ? data.get(key) : null
      },
      setItem: (key, value) => {
        if (broken) throw new Error('denied')
        data.set(key, String(value))
      },
    },
  }
  return data
}

const S = await import('../src/client/sensing.js')

beforeEach(() => {
  installStorage()
})

test('each input has its own threshold, because the gestures are not the same cost', () => {
  // A pointer resting is free; a finger pressing is not. One number for all three
  // would either ignore touch or turn a mouse glance into a signal.
  S.noteDwell('policy', S.DWELL_MS.pointer - 1, 'pointer')
  assert.equal(S.readSense().cards.policy.dwells, 0)
  S.noteDwell('policy', S.DWELL_MS.pointer, 'pointer')
  assert.equal(S.readSense().cards.policy.dwells, 1)

  S.noteDwell('policy', S.DWELL_MS.keyboard - 1, 'keyboard')
  assert.equal(S.readSense().cards.policy.dwells, 1, '1.9 s of keyboard focus is tabbing through')
  S.noteDwell('policy', S.DWELL_MS.keyboard, 'keyboard')
  assert.equal(S.readSense().cards.policy.dwells, 2)

  S.noteDwell('policy', S.DWELL_MS.touch - 1, 'touch')
  assert.equal(S.readSense().cards.policy.dwells, 2, 'a 0.9 s touch is a tap')
  S.noteDwell('policy', S.DWELL_MS.touch, 'touch')
  assert.equal(S.readSense().cards.policy.dwells, 3)
})

test('opening and closing without pressing anything is a quiet close', () => {
  S.noteOpen('budget')
  S.noteClose('budget', false)
  S.noteOpen('budget')
  S.noteClose('budget', true)
  const card = S.readSense().cards.budget
  assert.equal(card.opens, 2)
  assert.equal(card.quietCloses, 1, 'the visit where something was pressed does not count')
})

test('abandonments are kept as timestamps, newest last', () => {
  S.notePlanAbandoned(1_000)
  S.noteChooseAbandoned(2_000)
  const sense = S.readSense()
  assert.deepEqual(sense.planAbandons, [1_000])
  assert.deepEqual(sense.chooseAbandons, [2_000])
})

test('a hint speaks once a day', () => {
  const now = 1_000_000
  assert.equal(S.canHint('budget', now).ok, true)
  S.markShown('budget', now)
  assert.deepEqual(S.canHint('budget', now + 60_000), { ok: false, reason: 'recent' })
  assert.equal(S.canHint('budget', now + S.HINT_COOLDOWN_MS + 1).ok, true)
  assert.equal(S.canHint('policy', now).ok, true, 'the cooldown is per kind')
})

test('being told "not now" buys a week of silence for that kind only', () => {
  const now = 2_000_000
  S.silence('policy', now)
  assert.deepEqual(S.canHint('policy', now + 1), { ok: false, reason: 'silenced' })
  assert.equal(S.canHint('policy', now + S.HINT_SILENCE_MS + 1).ok, true)
  assert.equal(S.canHint('budget', now + 1).ok, true, 'one kind going quiet does not silence the others')
})

test('a resolved question forgets its own hesitation, and nothing else', () => {
  const now = 3_000_000
  S.noteDwell('policy', 4_000, 'pointer', now)
  S.noteOpen('policy', now)
  S.noteOpen('budget', now)
  S.noteClose('budget', false, now)
  S.notePlanAbandoned(now)
  S.noteChooseAbandoned(now)
  S.markShown('policy', now)

  const after = S.clearSensing(['plan', 'policy'], now)
  assert.equal(after.cards.policy.dwells, 0, 'the policy question was just answered')
  assert.equal(after.cards.policy.opens, 0)
  assert.deepEqual(after.planAbandons, [], 'a finished write is no longer an abandoned card')
  assert.deepEqual(after.chooseAbandons, [])

  assert.equal(after.cards.budget.quietCloses, 1, 'the budget question is still open')
  const quiet = S.readQuiet()
  assert.equal(quiet.shown.policy, now, 'forgetting the hesitation is not forgetting that we spoke')
})

test('three ways to disappear, three meanings', () => {
  const now = 4_000_000
  // The × : a refusal, a week of quiet.
  S.closeHint('policy', 'explicit', now)
  assert.equal(S.canHint('policy', now + 1).reason, 'silenced')

  // A timeout or a screen change: not a refusal. Only the daily cooldown applies,
  // and neither of them even touches it.
  S.closeHint('budget', 'timeout', now)
  assert.equal(S.canHint('budget', now + 1).ok, true, 'reading slowly is not saying no')
  S.closeHint('budget', 'unmount', now)
  assert.equal(S.canHint('budget', now + 1).ok, true, 'a screen change is not an answer')
})

test('a hostile store leaves the reader working, just without memory', () => {
  installStorage({ broken: true })
  S.noteOpen('policy')
  S.noteDwell('policy', 5_000, 'pointer')
  assert.equal(S.readSense().cards.policy.opens, 0)
  assert.equal(S.canHint('policy').ok, true)
})
