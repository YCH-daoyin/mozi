import assert from 'node:assert/strict'
import { test } from 'node:test'

import { attachGraphHub, graphApi, graphProvider } from '../lib/graph-hub.js'
import { worldOf } from '../lib/companion-graph.js'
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
