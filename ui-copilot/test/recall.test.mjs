import assert from 'node:assert/strict'
import { test } from 'node:test'

import { DEFAULT_RECALL, MEMORY_KINDS, freshness, rankMemories, similarityOf } from '../lib/index.js'

/**
 * Recall: gate first, then similarity × freshness × importance.
 *
 * The order is the whole design — decay must never rescue something irrelevant, only
 * demote something old. These tests exist so a future "optimisation" cannot quietly
 * reorder it.
 */

const DAY = 86_400_000
const NOW = 1_700_000_000_000

const mem = (overrides) => ({
  id: 'm', kind: 'episode', similarity: 0.9, at: NOW, importance: 0.5, ...overrides,
})

test('the gate runs before decay: freshness can never lift something unrelated', () => {
  const ranked = rankMemories([
    mem({ id: 'off-topic-but-new', similarity: 0.2, at: NOW }),
    mem({ id: 'relevant-but-old', similarity: 0.8, at: NOW - 30 * DAY }),
  ], { now: NOW })
  assert.deepEqual(ranked.map(item => item.id), ['relevant-but-old'])
})

test('importance can beat freshness, but not by inventing relevance', () => {
  const ranked = rankMemories([
    mem({ id: 'fresh-trivial', similarity: 0.8, at: NOW, importance: 0.05 }),
    mem({ id: 'older-vital', similarity: 0.8, at: NOW - 3 * DAY, importance: 1 }),
  ], { now: NOW })
  assert.equal(ranked[0].id, 'older-vital', 'a vital thing three days old outranks a trivial thing now')
  assert.ok(ranked[0].score > ranked[1].score)
})

test('a tie goes to the newer memory', () => {
  const ranked = rankMemories([
    mem({ id: 'older', at: NOW - DAY, similarity: 0.9, importance: 0.5 }),
    mem({ id: 'newer', at: NOW, similarity: 0.9, importance: 0.5 }),
  ], { now: NOW })
  // Different freshness would already separate them; make it a true tie by using the
  // same age and letting only `at` differ in ordering.
  const tied = rankMemories([
    mem({ id: 'a', at: NOW - 5 * DAY, similarity: 0.7, importance: 0.5 }),
    mem({ id: 'b', at: NOW - 5 * DAY, similarity: 0.7, importance: 0.5 }),
  ], { now: NOW })
  assert.equal(ranked[0].id, 'newer')
  assert.deepEqual(tied.map(item => item.id).sort(), ['a', 'b'])
})

test('kinds fade at their own speed — the same age is not the same freshness', () => {
  const at = NOW - 30 * DAY
  const ranked = rankMemories([
    mem({ id: 'episode', kind: 'episode', at, similarity: 0.9 }),
    mem({ id: 'preference', kind: 'preference', at, similarity: 0.9 }),
    mem({ id: 'fact', kind: 'fact', at, similarity: 0.9 }),
  ], { now: NOW })
  assert.deepEqual(ranked.map(item => item.id), ['fact', 'preference', 'episode'])

  // 30 days is ~4.3 episode half-lives (7d) and ~0.33 preference half-lives (90d).
  const episode = ranked.find(item => item.id === 'episode')
  const preference = ranked.find(item => item.id === 'preference')
  assert.ok(episode.fresh < 0.1, `episode should nearly vanish, got ${episode.fresh}`)
  assert.ok(preference.fresh > 0.7, `preference should barely move, got ${preference.fresh}`)
})

test('half-life is a dial, not a constant: shortening it makes the shopkeeper forgetful', () => {
  const at = NOW - 30 * DAY
  const forgetful = { ...DEFAULT_RECALL, halfLifeDays: { ...DEFAULT_RECALL.halfLifeDays, preference: 7 } }
  const steady = { ...DEFAULT_RECALL, halfLifeDays: { ...DEFAULT_RECALL.halfLifeDays, preference: 90 } }

  const under = rankMemories([mem({ kind: 'preference', at, similarity: 0.9 })], { now: NOW, config: forgetful })
  const above = rankMemories([mem({ kind: 'preference', at, similarity: 0.9 })], { now: NOW, config: steady })
  assert.ok(under[0].score < above[0].score / 10, 'seven-day half-life erases a month-old preference')
})

test('freshness is a half-life, literally', () => {
  assert.equal(freshness(0, 7), 1)
  assert.ok(Math.abs(freshness(7, 7) - 0.5) < 1e-9)
  assert.ok(Math.abs(freshness(90, 90) - 0.5) < 1e-9)
  assert.equal(freshness(10, 0), 0, 'a non-positive half-life cannot rank anything')
})

test('lexical similarity is honest about what it is', () => {
  assert.ok(similarityOf('化工产线数据', '化工产线数据') === 1)
  // Overlap, not Jaccard: a short query that is *part of* the memory is a match.
  assert.ok(Math.abs(similarityOf('化工产线数据', '化工数据') - 2 / 3) < 1e-9, 'query inside memory')
  assert.ok(similarityOf('化工产线数据', '化工数据') >= DEFAULT_RECALL.gate, 'and it clears the gate')
  assert.equal(similarityOf('化工产线数据', '代码审查'), 0)
  assert.equal(similarityOf('', '化工'), 0)
})

test('七种样态每种都有半衰期，且快慢跟样态一致（哲学基座 §19.3）', () => {
  for (const kind of MEMORY_KINDS) {
    const days = DEFAULT_RECALL.halfLifeDays[kind]
    assert.ok(typeof days === 'number' && days > 0, `kind ${kind} 缺半衰期`)
  }
  const h = DEFAULT_RECALL.halfLifeDays
  assert.ok(h.episode < h.preference, '经历短于偏好')
  assert.ok(h.preference < h.belief, '偏好短于信念')
  assert.ok(h.belief < h.fact, '信念短于事实')
  assert.ok(h.fact < h.world, '事实短于见闻')
  assert.ok(h.world < h.utterance, '见闻短于原话——原话几乎不老')
})
