import assert from 'node:assert/strict'
import { test } from 'node:test'

import { createNeuralProvider, embed, halfLifeMinutes } from '../lib/index.js'

/**
 * The heavy provider's promise: **associative recall, with the forgetting rate on a
 * slider.** These tests are about the two things a customer would notice — does it
 * bring back the right conversation, and does the slider actually change how fast she
 * forgets.
 */

const NOW = 1_700_000_000_000
const MIN = 60_000
const mem = (overrides) => ({
  id: 'm1', tenantId: 'dept-a', userHandle: 'zhang', kind: 'episode',
  text: '化工产线的数据今天有点怪', at: NOW, importance: 0.5, ...overrides,
})

test('recall brings back the conversation this one is about', async () => {
  const provider = createNeuralProvider({ seed: 7, file: false })
  await provider.remember(mem({ id: 'chemical', text: '化工产线的数据今天有点怪' }))
  await provider.remember(mem({ id: 'code', text: '那段代码的回滚路径没覆盖' }))

  const hits = await provider.recall({ tenantId: 'dept-a', userHandle: 'zhang', text: '化工产线数据', now: NOW })
  assert.ok(hits.length >= 1)
  assert.equal(hits[0].id, 'chemical')
})

test('the decay slider changes how fast she forgets — same memory, two settings', async () => {
  const old = mem({ at: NOW - 240 * MIN })   // four hours ago
  const quick = createNeuralProvider({ seed: 7, decayLambda: 0.98, file: false })
  const slow = createNeuralProvider({ seed: 7, decayLambda: 0.999, file: false })
  for (const provider of [quick, slow]) await provider.remember(old)

  const query = { tenantId: 'dept-a', userHandle: 'zhang', text: '化工产线数据', now: NOW }
  const quickHits = await quick.recall(query)
  const slowHits = await slow.recall(query)

  const quickFresh = quickHits[0]?.fresh ?? 0
  const slowFresh = slowHits[0]?.fresh ?? 0
  assert.ok(slowFresh > quickFresh * 100, `0.999 should retain far more: ${slowFresh} vs ${quickFresh}`)
  assert.ok(quickFresh < 0.01, '0.98 is a 34-minute half-life — four hours is nearly gone')
})

test('the half-life of a lambda is printed, not guessed', () => {
  assert.ok(Math.abs(halfLifeMinutes(0.98) - 34.3) < 0.5, '0.98 per minute ≈ 34 min')
  assert.ok(halfLifeMinutes(0.999) > 600, '0.999 per minute ≈ 11.5 hours')
  assert.equal(halfLifeMinutes(1), Number.POSITIVE_INFINITY)
})

test('two people never share a state, even with the same wording', async () => {
  const provider = createNeuralProvider({ seed: 7, file: false })
  await provider.remember(mem({ id: 'zhang-had-it', userHandle: 'zhang' }))
  const hits = await provider.recall({ tenantId: 'dept-a', userHandle: 'li', text: '化工产线数据', now: NOW })
  assert.deepEqual(hits, [])
})

test('asking does not change where the conversation is', async () => {
  const provider = createNeuralProvider({ seed: 7, file: false })
  await provider.remember(mem({ id: 'a', text: '化工产线的数据今天有点怪' }))
  const first = await provider.recall({ tenantId: 'dept-a', userHandle: 'zhang', text: '化工产线数据', now: NOW })
  const second = await provider.recall({ tenantId: 'dept-a', userHandle: 'zhang', text: '化工产线数据', now: NOW })
  assert.deepEqual(first.map(hit => hit.id), second.map(hit => hit.id), 'recall is a read, not a write')
  assert.equal(first[0].score, second[0].score)
})

test('capacity is enforced; forget erases the state itself', async () => {
  const provider = createNeuralProvider({ seed: 7, capacity: 3, file: false })
  for (let index = 0; index < 5; index += 1) {
    await provider.remember(mem({ id: `m${index}`, text: `第 ${index} 号化工数据` }))
  }
  assert.equal((await provider.stats()).records, 3)

  const removed = await provider.forget('dept-a', 'zhang')
  assert.equal(removed, 3)
  assert.equal((await provider.stats()).records, 0)
})

test('decay prunes what can never win again', async () => {
  const provider = createNeuralProvider({ seed: 7, decayLambda: 0.98, file: false })
  await provider.remember(mem({ id: 'ancient', at: NOW - 5_000 * MIN }))
  await provider.remember(mem({ id: 'recent', at: NOW - 1 * MIN }))
  const { pruned } = await provider.decay(NOW)
  assert.equal(pruned, 1)
  assert.equal((await provider.stats()).records, 1)
})

test('the manifest is honest about what it is', async () => {
  const provider = createNeuralProvider({ file: false })
  assert.equal(provider.manifest.name, 'mem-neural')
  assert.equal(provider.manifest.capabilities.associative, true)
  assert.equal(provider.manifest.capabilities.durable, false, 'a GRU state is a mood, not a record')
})

test('embed is deterministic and unit-length', () => {
  const a = embed('化工产线数据', 64)
  const b = embed('化工产线数据', 64)
  assert.deepEqual([...a], [...b])
  const norm = Math.sqrt([...a].reduce((sum, value) => sum + value * value, 0))
  assert.ok(Math.abs(norm - 1) < 1e-9)
})

// ── 共享契约：与 mem-sqlite 跑同一组断言 ──────────────────────────────────
import { contractSuite } from '../../mem-provider/test/contract-suite.mjs'
contractSuite('mem-neural', () => createNeuralProvider({ file: false }))
