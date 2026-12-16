import assert from 'node:assert/strict'
import { test } from 'node:test'

import { DEFAULT_POLICY, MemoryStore, createSqliteProvider } from '../lib/index.js'

/**
 * The light provider's promise: **what it says, it remembers exactly.**
 *
 * So the tests care about exactness, isolation, pruning and the one thing a factory
 * must be able to rely on: it never invents a hit.
 */

const DAY = 86_400_000
const NOW = 1_700_000_000_000
const mem = (overrides) => ({
  id: 'm1', tenantId: 'dept-a', userHandle: 'zhang', kind: 'preference',
  text: '化工产线数据', at: NOW, importance: 0.5, ...overrides,
})

test('remember then recall: the record comes back with its arithmetic', async () => {
  const provider = createSqliteProvider()
  await provider.remember(mem())
  const hits = await provider.recall({ tenantId: 'dept-a', userHandle: 'zhang', text: '化工数据', now: NOW })
  assert.equal(hits.length, 1)
  assert.equal(hits[0].id, 'm1')
  assert.ok(hits[0].similarity > 0.6)
  assert.ok(hits[0].fresh > 0.99)
  assert.ok(hits[0].score > 0)
})

test('no invented answers: an unrelated query returns nothing', async () => {
  const provider = createSqliteProvider()
  await provider.remember(mem())
  const hits = await provider.recall({ tenantId: 'dept-a', userHandle: 'zhang', text: '代码审查', now: NOW })
  assert.deepEqual(hits, [])
})

test('two tenants never share a memory, even with the same handle', async () => {
  const provider = createSqliteProvider()
  await provider.remember(mem())
  const other = await provider.recall({ tenantId: 'dept-b', userHandle: 'zhang', text: '化工数据', now: NOW })
  assert.deepEqual(other, [])
})

test('decay prunes trivial episodes and never prunes facts', async () => {
  const provider = createSqliteProvider()
  await provider.remember(mem({ id: 'trivial-episode', kind: 'episode', importance: 0.05, at: NOW - 400 * DAY }))
  await provider.remember(mem({ id: 'old-fact', kind: 'fact', importance: 0.05, at: NOW - 400 * DAY }))
  await provider.remember(mem({ id: 'fresh-episode', kind: 'episode', importance: 0.05, at: NOW }))

  const { pruned } = await provider.decay(NOW)
  assert.equal(pruned, 1)
  const left = (await provider.stats()).records
  assert.equal(left, 2, 'the fact survives age; the fresh episode survives being trivial')

  const facts = await provider.recall({ tenantId: 'dept-a', userHandle: 'zhang', text: '化工数据', now: NOW, kinds: ['fact'] })
  assert.deepEqual(facts.map(hit => hit.id), ['old-fact'])
})

test('forget erases one person and reports how much went away', async () => {
  const provider = createSqliteProvider()
  await provider.remember(mem({ id: 'a' }))
  await provider.remember(mem({ id: 'b' }))
  const removed = await provider.forget('dept-a', 'zhang')
  assert.equal(removed, 2)
  assert.equal((await provider.stats()).records, 0)
})

test('a custom store is honoured — the provider owns no database', async () => {
  const store = new MemoryStore()
  const provider = createSqliteProvider(store, { policy: DEFAULT_POLICY, limit: 1 })
  await provider.remember(mem({ id: 'a', text: '化工产线数据' }))
  await provider.remember(mem({ id: 'b', text: '化工产线数据 2' }))
  const hits = await provider.recall({ tenantId: 'dept-a', userHandle: 'zhang', text: '化工数据', now: NOW })
  // 契约改了：provider 返回 limit×3 的**粗筛**候选（这里只有 2 条记录，故是 2）。
  // 最终条数由消费方 finalizeHits 截断，不是 provider 决定。
  assert.equal(hits.length, 2, 'coarse candidates = limit×3, capped by availability')
  assert.equal(store.all().length, 2)
})

test('a file store survives a restart — the same records come back', async () => {
  const { FileStore } = await import('../lib/file-store.js')
  const { mkdtemp, rm } = await import('node:fs/promises')
  const { tmpdir } = await import('node:os')
  const { join } = await import('node:path')

  const dir = await mkdtemp(join(tmpdir(), 'mem-sqlite-'))
  const path = join(dir, 'records.jsonl')
  try {
    const first = createSqliteProvider(new FileStore(path))
    await first.remember(mem({ id: 'kept', text: '化工产线数据' }))
    await first.remember(mem({ id: 'gone', text: '这段别留' }))
    await first.forget('dept-a', 'zhang').catch(() => 0)
    await first.remember(mem({ id: 'kept-2', text: '厂在泰兴' }))

    // A new process would build a new store from the same file.
    const second = createSqliteProvider(new FileStore(path))
    const records = await second.snapshot()
    assert.deepEqual(records.map(row => row.id).sort(), ['kept-2'])
    const hits = await second.recall({ tenantId: 'dept-a', userHandle: 'zhang', text: '泰兴', now: NOW })
    assert.equal(hits[0].id, 'kept-2')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

// ── 共享契约：与 mem-neural 跑同一组断言（不许各写一份）────────────────────
import { contractSuite, provenanceContract } from '../../mem-provider/test/contract-suite.mjs'
contractSuite('mem-sqlite', () => createSqliteProvider())
// 每条用例一个新实例：原话层是共享状态，串着跑会互相污染
provenanceContract('mem-sqlite', () => createSqliteProvider())
