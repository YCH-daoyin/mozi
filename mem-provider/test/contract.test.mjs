import assert from 'node:assert/strict'
import { test } from 'node:test'

import { freshness, rankByPolicy, similarityOf, tokensOf } from '../lib/index.js'
import { MEMORY_KINDS } from '../lib/index.js'

/**
 * The contract's pure half.
 *
 * A provider's engine may differ, but "relatedness × freshness × importance, gated
 * before ageing" is the judgment the whole family shares — so it is tested in the
 * family's own package, once.
 */

const DAY = 86_400_000
const NOW = 1_700_000_000_000
const POLICY = { halfLifeDays: { episode: 7, preference: 90, fact: 365 }, gate: 0.55, importanceBoost: 0.5 }

const record = (overrides) => ({
  id: 'm', tenantId: 't', userHandle: 'u', kind: 'episode',
  text: '化工产线数据', at: NOW, importance: 0.5, ...overrides,
})

test('the contract names seven kinds — 七种曾在的样态，不是三种（哲学基座 §19）', () => {
  assert.deepEqual([...MEMORY_KINDS], [
    'utterance', 'episode', 'fact', 'preference', 'belief', 'relation', 'world',
  ])
})

test('新样态走同一条召回通道：原话 / 信念 / 关系 / 见闻和旧三种一样能召回', () => {
  const hits = rankByPolicy([
    record({ id: 'u', kind: 'utterance', speaker: 'user', text: '化工产线数据' }),
    record({ id: 'b', kind: 'belief', about: 'boss', confidence: 0.8, text: '化工产线数据' }),
    record({ id: 'r', kind: 'relation', about: 'boss', confidence: 0.6, text: '化工产线数据' }),
    record({ id: 'w', kind: 'world', text: '化工产线数据' }),
  ], { text: '化工数据', now: NOW, policy: POLICY })
  assert.deepEqual(hits.map(hit => hit.id).sort(), ['b', 'r', 'u', 'w'])
})

test('the gate runs before ageing', () => {
  const hits = rankByPolicy([
    record({ id: 'unrelated', text: '代码审查', at: NOW }),
    record({ id: 'old-relevant', text: '化工产线数据', at: NOW - 60 * DAY }),
  ], { text: '化工数据', now: NOW, policy: POLICY })
  assert.deepEqual(hits.map(hit => hit.id), ['old-relevant'])
})

test('importance can beat freshness; freshness cannot beat relevance', () => {
  const hits = rankByPolicy([
    record({ id: 'fresh-trivial', importance: 0.02, at: NOW }),
    record({ id: 'older-vital', importance: 1, at: NOW - 3 * DAY }),
  ], { text: '化工数据', now: NOW, policy: POLICY })
  assert.equal(hits[0].id, 'older-vital')
})

test('each kind keeps its own half-life, literally', () => {
  assert.ok(Math.abs(freshness(7, 7) - 0.5) < 1e-9)
  assert.ok(Math.abs(freshness(90, 90) - 0.5) < 1e-9)
  const at30 = NOW - 30 * DAY
  const hits = rankByPolicy([
    record({ id: 'episode', kind: 'episode', at: at30 }),
    record({ id: 'preference', kind: 'preference', at: at30 }),
    record({ id: 'fact', kind: 'fact', at: at30 }),
  ], { text: '化工数据', now: NOW, policy: POLICY })
  assert.deepEqual(hits.map(hit => hit.id), ['fact', 'preference', 'episode'])
})

test('similarity is overlap, so a short query can match a longer memory', () => {
  assert.ok(Math.abs(similarityOf('化工产线数据', '化工数据') - 2 / 3) < 1e-9)
  assert.ok(similarityOf('化工产线数据', '化工数据') >= POLICY.gate)
  assert.equal(similarityOf('化工产线数据', '代码审查'), 0)
})

test('tokens: CJK by bigram, latin by word, nothing invented', () => {
  assert.deepEqual([...tokensOf('abc')], ['abc'])
  assert.deepEqual([...tokensOf('化工')], ['化工'])
  assert.equal(tokensOf('   ').size, 0)
})
