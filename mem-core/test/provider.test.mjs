/**
 * 记忆核心的测试：隔离、全文、活权重、关系边、工作记忆、遗忘。
 *
 * 这一层是"记忆"而不是"会话"：所有查询都强制三键（tenant × user × entity）。
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { openCore } from '../lib/index.js'

const DAY = 86_400_000
const NOW = 1_700_000_000_000
const scope = (entityId = 'shopkeeper') => ({ tenantId: 'dept-a', userHandle: 'zhang', entityId })

const mem = over => ({
  id: 'm1', tenantId: 'dept-a', userHandle: 'zhang', entityId: 'shopkeeper',
  kind: 'preference', text: '化工产线数据', at: NOW, importance: 0.5, ...over,
})

test('隔离：黄蓉记住的事，财务查不到', async () => {
  const core = openCore(':memory:')
  await core.remember(mem({ id: 'hr-1', entityId: 'companion-huangrong', text: '老板喜欢下雨天' }))
  const asFinance = await core.recall({ ...scope('finance'), text: '老板喜欢下雨天', now: NOW })
  assert.equal(asFinance.length, 0, '财务不该看到黄蓉的记忆')
  const asHuangrong = await core.recall({ ...scope('companion-huangrong'), text: '老板喜欢下雨天', now: NOW })
  assert.equal(asHuangrong.length, 1, '本人能查到')
})

test('中文全文：两字词也能命中（自建 bigram 索引）', async () => {
  const core = openCore(':memory:')
  await core.remember(mem({ id: 'kw', text: '化工产线数据要按批次核对' }))
  const hits = await core.recall({ ...scope(), text: '产线', now: NOW })
  assert.equal(hits.length, 1, '「产线」两字必须能查到')
  assert.equal(hits[0].id, 'kw')
})

test('活权重：被召回一次，重要性 +0.05 且记录 lastRevealedAt', async () => {
  const core = openCore(':memory:')
  await core.remember(mem({ id: 'boost', importance: 0.5 }))
  await core.recall({ ...scope(), text: '化工产线数据', now: NOW })
  const [after] = await core.snapshot()
  assert.equal(after.importance, 0.55)
  assert.equal(after.lastRevealedAt, NOW)
})

test('情感记忆不衰老：400 天后 fresh 仍为 1', async () => {
  const core = openCore(':memory:')
  await core.remember(mem({
    id: 'sweet', kind: 'affect', at: NOW - 400 * DAY,
    affect: { pad: { pleasure: 0.9, arousal: 0.8, dominance: 0.4 }, intensity: 0.9, label: 'sweet', pinned: true },
  }))
  const hits = await core.recall({ ...scope(), text: '化工产线数据', now: NOW })
  assert.equal(hits[0].fresh, 1)
})

test('关系边：重复出现时强度取均值、次数累加', async () => {
  const core = openCore(':memory:')
  const edge = (intensity, count) => ({
    ...scope(), subject: { type: 'person', id: 'zhang' }, predicate: 'LIKES',
    object: { type: 'entity', id: 'rain' }, intensity, count, firstSeen: NOW, lastSeen: NOW,
  })
  await core.graph.upsertEdge(edge(0.8, 1))
  await core.graph.upsertEdge(edge(0.4, 1))
  const [out] = await core.graph.neighbors({ type: 'person', id: 'zhang' }, 1, scope())
  assert.equal(out.count, 2, '次数累加')
  assert.ok(Math.abs(out.intensity - 0.6) < 1e-9, `强度应取均值，实际 ${out.intensity}`)
})

test('关系边：越界查询（别的实体）查不到', async () => {
  const core = openCore(':memory:')
  await core.graph.upsertEdge({
    ...scope('companion-huangrong'), subject: { type: 'person', id: 'zhang' },
    predicate: 'LIKES', object: { type: 'entity', id: 'rain' },
    intensity: 0.9, count: 1, firstSeen: NOW, lastSeen: NOW,
  })
  const out = await core.graph.neighbors({ type: 'person', id: 'zhang' }, 1, scope('finance'))
  assert.equal(out.length, 0, '财务不该看到黄蓉的关系边')
})

test('工作记忆：按 ttl 过期，过期的不再返回', async () => {
  const core = openCore(':memory:')
  core.working.append({ ...scope(), role: 'user', text: '先看化工产线', at: NOW, ttlMs: DAY })
  assert.equal(core.working.recent(scope(), NOW + 1000).length, 1)
  assert.equal(core.working.recent(scope(), NOW + 2 * DAY).length, 0, '过期后不返回')
  assert.equal(core.working.prune(NOW + 2 * DAY), 1)
})

test('遗忘：老的、不重要的会被删；情感与归档的留下', async () => {
  const core = openCore(':memory:')
  await core.remember(mem({ id: 'doomed', kind: 'episode', at: NOW - 400 * DAY, importance: 0.05 }))
  await core.remember(mem({ id: 'archived', kind: 'episode', at: NOW - 400 * DAY, importance: 0.05, archivedAt: NOW - 300 * DAY }))
  await core.remember(mem({
    id: 'sweet', kind: 'affect', at: NOW - 400 * DAY, importance: 0.3,
    affect: { pad: { pleasure: 0.9, arousal: 0.8, dominance: 0.4 }, intensity: 0.9, label: 'sweet', pinned: true },
  }))
  const { pruned } = await core.decay(NOW)
  assert.equal(pruned, 1)
  const ids = (await core.snapshot()).map(record => record.id).sort()
  assert.deepEqual(ids, ['archived', 'sweet'])
})

test('remove 归属校验：别的租户删不动', async () => {
  const core = openCore(':memory:')
  await core.remember(mem({ id: 'x' }))
  assert.equal(await core.remove('x', { tenantId: 'dept-b', userHandle: 'zhang' }), false)
  assert.equal(await core.remove('x', { tenantId: 'dept-a', userHandle: 'zhang' }), true)
})

// ── 共享端口契约：本地 SQLite 实现必须过同一份用例 ─────────────────────────
import { graphContract } from '../../mem-provider/test/index-contract.mjs'

graphContract('mem-core(sqlite)', async () => {
  const core = openCore(':memory:')
  return { graph: core.graph }
})

// ── 全链路：真向量（bge-m3）+ 真向量库（Chroma）+ 本地事实库 ────────────────
import { openChromaVector } from '../../mem-chroma/lib/index.js'
import { openOllamaEmbedder } from '../../mem-embed-ollama/lib/index.js'

const OLLAMA = process.env.OLLAMA_URL ?? 'http://127.0.0.1:11434'
const CHROMA = process.env.CHROMA_URL ?? 'http://127.0.0.1:8123'

const bothUp = async () => {
  try {
    const [a, b] = await Promise.all([fetch(`${OLLAMA}/api/tags`), fetch(`${CHROMA}/api/v2/heartbeat`)])
    return a.ok && b.ok
  } catch { return false }
}

if (await bothUp()) {
  test('全链路：语义召回——字面零重合的句子也能被找回', async () => {
    const embedder = openOllamaEmbedder({ url: OLLAMA, model: 'bge-m3' })
    const vector = openChromaVector({ url: CHROMA, collection: `core_${Date.now()}` })
    const core = openCore(':memory:', { embedder, vector })
    await core.remember(mem({ id: 'wronged', kind: 'episode', text: '老板被合伙人摆了一道' }))
    await core.remember(mem({ id: 'unrelated', kind: 'episode', text: '明天要买牛奶和面包' }))

    // 查询句与目标记忆**没有任何共同 bigram**
    const hits = await core.recall({ ...scope(), text: '被人背后使坏', now: NOW })
    assert.equal(hits[0]?.id, 'wronged', `语义应把这条排第一，实际 ${JSON.stringify(hits.map(h => h.id))}`)
    assert.ok(hits[0].similarity > 0.5, `相似度应来自向量，实际 ${hits[0].similarity}`)
  })

  test('全链路：向量那一路也要守三键隔离', async () => {
    const embedder = openOllamaEmbedder({ url: OLLAMA, model: 'bge-m3' })
    const vector = openChromaVector({ url: CHROMA, collection: `core_iso_${Date.now()}` })
    const core = openCore(':memory:', { embedder, vector })
    await core.remember(mem({ id: 'hr-secret', entityId: 'companion-huangrong', text: '老板被合伙人摆了一道' }))
    const hits = await core.recall({ ...scope('finance'), text: '被人背后使坏', now: NOW })
    assert.equal(hits.length, 0, '财务不该通过向量那一路看到黄蓉的记忆')
  })
} else {
  test('全链路：Ollama 或 Chroma 不可用，跳过（不是通过）', () => {
    assert.ok(true, '跳过：需要 OLLAMA_URL 与 CHROMA_URL 同时可用')
  })
}

test('两段记忆：原话永不丢，结论可溯源、可撤销', async () => {
  const core = openCore(':memory:')
  // 1) 先记原话（唯一的真相）
  const rawId = await core.provenance.recordRaw({
    ...scope(), text: '我这人最讨厌加班，尤其是周末', at: NOW, role: 'user',
    emotion: { pad: { pleasure: -0.6, arousal: 0.4, dominance: -0.3 }, intensity: 0.8, label: 'bitter' },
  })
  // 2) 再记一条从它提炼出来的结论
  await core.remember(mem({ id: 'derived', kind: 'preference', text: '老板不喜欢周末加班', sourceEventId: rawId }))

  // 溯源：结论能指回原话
  const trace = await core.provenance.provenanceOf('derived')
  assert.equal(trace?.id, rawId, '必须能指回原话事件')
  assert.match(trace?.text ?? '', /最讨厌加班/)

  // 撤销：结论删掉，原话还在
  assert.equal(await core.provenance.revoke('derived', scope()), true)
  const left = await core.snapshot()
  assert.equal(left.some(record => record.id === 'derived'), false, '结论应被撤销')
  // 原话仍在：用「最近说过的话」查，而不是内部计数
  assert.equal((await core.provenance.recentRaw(scope())).length, 1, '原话必须保留')
  const gone = await core.provenance.provenanceOf('derived')
  assert.equal(gone, undefined, '撤销后不再有结论可溯')
})

test('记忆带 sourceEventId 时，快照里能读出来', async () => {
  const core = openCore(':memory:')
  const rawId = await core.provenance.recordRaw({ ...scope(), text: '原话', at: NOW, role: 'user' })
  await core.remember(mem({ id: 'm-with-source', sourceEventId: rawId }))
  const [record] = await core.snapshot()
  assert.equal(record.sourceEventId, rawId)
})


import { provenanceContract } from '../../mem-provider/test/contract-suite.mjs'
provenanceContract('mem-core', () => openCore(':memory:'))
