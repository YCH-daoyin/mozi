import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

/**
 * `mem-graph` 的 provider 面。用空 HOME，免得读到本机 `~/.dsh` 下的 env。
 */
process.env.HOME = mkdtempSync(join(tmpdir(), 'mem-graph-provider-'))
delete process.env.NEO4J_HTTP
delete process.env.NEO4J_PASSWORD
delete process.env.NEO4J_USER
delete process.env.NEO4J_NS

const {
  createGraphProvider,
  recordsOf,
  GRAPH_KINDS,
} = await import('../lib/index.js')

test('manifest：叫 mem-graph，图/向量/联想/持久都认', () => {
  const provider = createGraphProvider()
  assert.equal(provider.manifest.name, 'mem-graph')
  assert.deepEqual(provider.manifest.capabilities, { associative: true, graph: true, vector: true, durable: true })
  assert.deepEqual([...GRAPH_KINDS], ['utterance', 'belief', 'relation', 'world'])
})

test('图上读出的四类样态，各是一条 MemoryRecord、各是一个 kind', () => {
  const records = recordsOf({
    utterances: [{ id: 'u1', agent: 'a', role: 'user', text: '他说过的话', at: 1000 }],
    beliefs: [{ id: 'b1', agent: 'a', about: 'boss', content: '他靠得住', confidence: 0.8, at: 2000, active: true }],
    worlds: [{ id: 'w1', agent: 'a', content: '茶馆过午就散', kind: 'rule', at: 3000 }],
    relations: [{ agent: 'a', who: 'boss', from: '陌生', to: '熟络', why: '一起吃过饭', at: 4000 }],
  })
  assert.deepEqual(records.map(r => r.kind), ['utterance', 'belief', 'world', 'relation'])
  assert.equal(records[0].speaker, 'user')
  assert.equal(records[1].about, 'boss')
  assert.equal(records[1].confidence, 0.8)
  assert.equal(records[2].meta?.worldKind, 'rule')
  assert.equal(records[3].about, 'boss')
  assert.equal(records[3].meta?.from, '陌生')
  for (const r of records) assert.equal(r.entityId, 'a')
})

test('没配置时：snapshot / recall / stats 都老实说空，不假装连上', async () => {
  const provider = createGraphProvider()
  assert.deepEqual(await provider.snapshot(), [])
  assert.deepEqual(await provider.recall({
    tenantId: 'default', userHandle: 'default', entityId: 'a', text: '他靠得住', now: Date.now(),
  }), [])
  assert.deepEqual(await provider.stats(), { records: 0 })
  assert.equal(await provider.decay(Date.now()).then(r => r.pruned), 0)
  assert.equal(await provider.remove('u1', { tenantId: 'default', userHandle: 'default' }), false)
  assert.equal(await provider.forget('default', 'default'), 0)
})

test('remember：七种样态都收下、不抛；不属于这张图的三种是 no-op', async () => {
  const provider = createGraphProvider()
  const base = { id: 'x', tenantId: 'default', userHandle: 'default', entityId: 'a', text: '一句话', at: 1000, importance: 0.5 }
  for (const kind of ['utterance', 'belief', 'world', 'relation', 'episode', 'fact', 'preference']) {
    await provider.remember({ ...base, kind })
  }
  assert.equal((await provider.stats()).records, 0)
})

test('provider 带 graph 图面：与库是同一套 namespace（门面从注册表拿的就是它）', async () => {
  const lib = await import('../lib/index.js')
  const provider = createGraphProvider()
  assert.equal(typeof provider.graph.worldOf, 'function')
  assert.equal(typeof provider.graph.noteUtterance, 'function')
  assert.equal(provider.graph, lib.graph)
})

test('provider 带 writing 写作面：与库是同一套 namespace', async () => {
  const lib = await import('../lib/index.js')
  const provider = createGraphProvider()
  assert.equal(typeof provider.writing.openPg, 'function')
  assert.equal(typeof provider.writing.openGraph, 'function')
  assert.equal(provider.writing, lib.writing)
})
