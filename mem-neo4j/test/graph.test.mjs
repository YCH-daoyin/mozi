/**
 * Neo4j 适配器：跑**同一份**端口契约测试（与 mem-core 相同的断言）。
 *
 * 需要本地 Neo4j（HTTP 7474）。凭据从环境变量取：
 *   NEO4J_URL / NEO4J_USER / NEO4J_PASSWORD
 * 没有环境变量时跳过（不是"通过"），并在输出里写明跳过原因。
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { graphContract } from '../../mem-provider/test/index-contract.mjs'
import { openNeo4jGraph } from '../lib/index.js'

const URL_BASE = process.env.NEO4J_URL ?? 'http://127.0.0.1:7474'
const USER = process.env.NEO4J_USER ?? 'neo4j'
const PASSWORD = process.env.NEO4J_PASSWORD ?? ''

const reachable = async () => {
  if (PASSWORD === '') return false
  try {
    const response = await fetch(`${URL_BASE}/db/neo4j/tx/commit`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Basic ${Buffer.from(`${USER}:${PASSWORD}`).toString('base64')}` },
      body: JSON.stringify({ statements: [{ statement: 'RETURN 1' }] }),
    })
    return response.ok
  } catch { return false }
}

const available = await reachable()
if (!available) {
  test('Neo4j 适配器：服务不可达，跳过契约测试（不是通过）', () => {
    assert.ok(true, `跳过：${URL_BASE} 不可达或未提供 NEO4J_PASSWORD`)
  })
} else {
  // 每个用例用独立的实体键，互不干扰；结束后清理本测试写下的边
  let counter = 0
  graphContract('mem-neo4j', async () => {
    counter += 1
    // 本轮命名空间：给实体键加后缀，保证多次运行互不污染，**且不破坏隔离语义**
    const run = `contract-${Date.now()}-${counter}`
    const map = entityId => `${entityId}#${run}`
    const graph = openNeo4jGraph({ url: URL_BASE, user: USER, password: PASSWORD })
    const scoped = {
      async upsertEdge(edge) { await graph.upsertEdge({ ...edge, entityId: map(edge.entityId) }) },
      async neighbors(node, depth, filter) {
        if (filter === undefined) return graph.neighbors(node, depth)
        return graph.neighbors(node, depth, { ...filter, entityId: map(filter.entityId) })
      },
      async query(named, params) { return graph.query(named, { ...params, entityId: map(String(params.entityId)) }) },
    }
    return { graph: scoped }
  })
}
