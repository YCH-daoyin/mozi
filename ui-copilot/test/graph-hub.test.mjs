import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

/**
 * 把 HOME 指到空目录：这个文件里回退分支调的是真实的 `@mozhi/mem-graph` 库，
 * 而它默认读 `~/.dsh/ui-copilot/neo4j.env` —— 不隔离的话**会真往生产图里写**（2026-12-16 踩过：
 * 一条 `mozhi:a:1:user` 原话 + Chroma 向量，已删）。
 */
process.env.HOME = mkdtempSync(join(tmpdir(), 'ui-copilot-graph-hub-'))

import { attachGraphHub, graphApi, graphProvider } from '../lib/graph-hub.js'
import { noteBelief, noteRelationEvent, noteUtterance, noteWorld, worldOf } from '../lib/companion-graph.js'
import { openGraph } from '../lib/writing-store.js'
import { writingApi } from '../lib/graph-hub.js'

/**
 * R2 第四步：图记忆从 `memoryProviders` 取（`mem-graph` provider 的 `graph` 图面），
 * 没挂就回退本地库 —— 两条路都认。
 */

const manifest = {
  name: 'mem-graph',
  version: '0.1.0',
  capabilities: { associative: true, graph: true, vector: true, durable: true },
}

test('没有挂 hub / hub 里没有 mem-graph：图面回退到本地库（行为不变）', () => {
  attachGraphHub(undefined)
  assert.equal(graphProvider(), undefined)
  assert.equal(typeof graphApi().worldOf, 'function')

  attachGraphHub({ get: () => undefined })
  assert.equal(graphProvider(), undefined)

  attachGraphHub({ get: () => ({ manifest: { ...manifest, name: 'mem-sqlite' }, graph: {} }) })
  assert.equal(graphProvider(), undefined)

  attachGraphHub({ get: () => ({ manifest, graph: undefined }) })
  assert.equal(graphProvider(), undefined)
  attachGraphHub(undefined)
})

test('挂了 mem-graph provider：门面走注册表里的那一个（不再直接吃库）', async () => {
  const calls = []
  const fakeGraph = {
    worldOf: async (agent, limit) => {
      calls.push([agent, limit])
      return [{ content: '来自注册表', kind: 'rule' }]
    },
  }
  const fake = { manifest, graph: fakeGraph }
  attachGraphHub({ get: name => (name === 'mem-graph' ? fake : undefined) })
  assert.equal(graphProvider(), fake)
  assert.equal(graphApi().worldOf, fakeGraph.worldOf)

  const rows = await worldOf('a', 1)
  assert.deepEqual(rows, [{ content: '来自注册表', kind: 'rule' }])
  assert.deepEqual(calls, [['a', 1]])

  attachGraphHub(undefined)
  assert.equal(graphProvider(), undefined)
})

test('写作通道走同一座桥：挂了 provider 用它的 writing 面，没挂回退库', () => {
  attachGraphHub(undefined)
  assert.equal(typeof writingApi().openGraph, 'function')

  const fakeWriting = { openGraph: () => ({ ready: false, why: '来自注册表' }) }
  attachGraphHub({ get: () => ({ manifest, graph: {}, writing: fakeWriting }) })
  assert.equal(writingApi(), fakeWriting)
  assert.deepEqual(openGraph(), { ready: false, why: '来自注册表' })

  attachGraphHub(undefined)
  assert.equal(typeof openGraph().ready, 'boolean')
})

test('惰性 hub：apply 时服务还没挂上也能拿到（ui-copilot 排在 memoryProviders 前面）', () => {
  let mounted
  attachGraphHub(() => mounted)
  assert.equal(graphProvider(), undefined)
  mounted = { get: name => (name === 'mem-graph' ? { manifest, graph: {} } : undefined) }
  assert.equal(graphProvider()?.manifest.name, 'mem-graph')
  attachGraphHub(undefined)
})

test('写路径走契约动词 remember（七种样态里的四种），不是具名图面', async () => {
  const seen = []
  const fake = { manifest, graph: {}, remember: async record => { seen.push(record) } }
  attachGraphHub({ get: name => (name === 'mem-graph' ? fake : undefined) })

  await noteUtterance('a', 'user', '今晚的月亮很亮，风也不冷，我们慢慢走回去。', 1000, ['茶馆'])
  await noteBelief('a', 'boss', '他说话算数', 0.8, 2000)
  await noteWorld('a', '茶馆过午就散', 'rule', 3000)
  await noteRelationEvent('a', 'boss', '陌生', '熟络', '一起吃过饭', 4000)

  assert.deepEqual(seen.map(r => r.kind), ['utterance', 'belief', 'world', 'relation'])
  assert.equal(seen[0].speaker, 'user')
  assert.equal(seen[0].entityId, 'a')
  assert.equal(seen[0].meta?.mentions, '茶馆')
  assert.equal(seen[1].about, 'boss')
  assert.equal(seen[1].confidence, 0.8)
  assert.equal(seen[2].meta?.worldKind, 'rule')
  assert.equal(seen[3].about, 'boss')
  assert.deepEqual([seen[3].meta?.from, seen[3].meta?.to, seen[3].meta?.why], ['陌生', '熟络', '一起吃过饭'])

  attachGraphHub(undefined)
})

test('没挂 provider：写路径回退具名图面（没连接就是 false，不抛）', async () => {
  attachGraphHub(undefined)
  assert.equal(await noteUtterance('a', 'user', '一句够长的话用来走回退分支。', 1), false)
  assert.equal(await noteWorld('a', '茶馆过午就散', 'rule', 1), false)
})
