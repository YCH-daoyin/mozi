/**
 * 索引端口的**共享契约测试**。
 *
 * 规则：同一份断言，换一个实现。本地 SQLite、Chroma、Neo4j 都必须通过同一组用例，
 * **谁没通过，谁就不算"支持企业档"**。不接受"能连上、能写一条"这种中间态。
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'

const NOW = 1_700_000_000_000
const scope = (entityId = 'shopkeeper') => ({ tenantId: 'dept-a', userHandle: 'zhang', entityId })

const edge = (over = {}) => ({
  ...scope(),
  subject: { type: 'person', id: 'zhang' },
  predicate: 'LIKES',
  object: { type: 'entity', id: 'rain' },
  intensity: 0.8,
  count: 1,
  firstSeen: NOW,
  lastSeen: NOW,
  ...over,
})

/**
 * 关系索引契约。
 * @param {string} name - 实现名。
 * @param {() => Promise<{ graph: object, cleanup?: () => Promise<void> }>} make - 工厂：返回 graph 端口。
 */
export function graphContract(name, make) {
  test(`[${name}] 图：写入一条边，能按起点查到`, async () => {
    const { graph } = await make()
    await graph.upsertEdge(edge())
    const out = await graph.neighbors({ type: 'person', id: 'zhang' }, 1, scope())
    assert.equal(out.length, 1)
    assert.equal(out[0].predicate, 'LIKES')
    assert.equal(out[0].object.id, 'rain')
  })

  test(`[${name}] 图：重复出现时强度取均值、次数累加`, async () => {
    const { graph } = await make()
    await graph.upsertEdge(edge({ intensity: 0.8 }))
    await graph.upsertEdge(edge({ intensity: 0.4 }))
    const [out] = await graph.neighbors({ type: 'person', id: 'zhang' }, 1, scope())
    assert.equal(out.count, 2, '次数累加')
    assert.ok(Math.abs(out.intensity - 0.6) < 1e-6, `强度应取均值，实际 ${out.intensity}`)
  })

  test(`[${name}] 图：三键隔离——别的实体查不到`, async () => {
    const { graph } = await make()
    await graph.upsertEdge(edge({ ...scope('companion-huangrong') }))
    const out = await graph.neighbors({ type: 'person', id: 'zhang' }, 1, scope('finance'))
    assert.equal(out.length, 0)
  })

  test(`[${name}] 图：多跳（depth=2）能走通`, async () => {
    const { graph } = await make()
    // zhang -LIKES-> rain ; rain -MENTIONED_IN-> 那天的对话
    await graph.upsertEdge(edge())
    await graph.upsertEdge(edge({
      subject: { type: 'entity', id: 'rain' },
      predicate: 'MENTIONED_IN',
      object: { type: 'event', id: 'conv-1' },
      intensity: 0.7,
    }))
    const out = await graph.neighbors({ type: 'person', id: 'zhang' }, 2, scope())
    const ids = out.map(item => `${item.subject.id}-${item.predicate}-${item.object.id}`)
    assert.ok(ids.includes('rain-MENTIONED_IN-conv-1'), `两跳应包含到 event 的边，实际 ${JSON.stringify(ids)}`)
  })

  test(`[${name}] 图：命名查询 top_objects 按次数排序`, async () => {
    const { graph } = await make()
    await graph.upsertEdge(edge({ object: { type: 'entity', id: 'rain' } }))
    await graph.upsertEdge(edge({ object: { type: 'entity', id: 'rain' } }))
    await graph.upsertEdge(edge({ object: { type: 'entity', id: 'sun' } }))
    const rows = await graph.query('top_objects', { ...scope(), predicate: 'LIKES', limit: 10 })
    assert.ok(Array.isArray(rows) && rows.length === 2, `应返回两个对象，实际 ${JSON.stringify(rows)}`)
    assert.equal(rows[0].id ?? rows[0].object_id, 'rain', '出现多的排前面')
  })

  test(`[${name}] 图：未注册的命名查询要报错，不静默返回空`, async () => {
    const { graph } = await make()
    await assert.rejects(() => graph.query('no_such_query', scope()))
  })
}

/**
 * 向量索引契约。
 * @param {string} name - 实现名。
 * @param {() => Promise<{ index: object }>} make - 工厂：返回 vector 端口。
 * @param {(text: string) => Float32Array} embed - 测试用向量化（**只用于验证索引**，不冒充语义）。
 */
export function vectorContract(name, make, embed) {
  const meta = (entityId = 'shopkeeper') => ({ ...scope(entityId), kind: 'fact' })

  test(`[${name}] 向量：写入后能按相似度查回自己`, async () => {
    const { index } = await make()
    await index.upsert('v1', embed('化工产线数据'), meta())
    const hits = await index.search(embed('化工产线数据'), 3, scope())
    assert.equal(hits[0]?.id, 'v1')
  })

  test(`[${name}] 向量：三键隔离——别的实体查不到`, async () => {
    const { index } = await make()
    await index.upsert('v2', embed('老板喜欢下雨天'), meta('companion-huangrong'))
    const hits = await index.search(embed('老板喜欢下雨天'), 3, scope('finance'))
    assert.equal(hits.length, 0)
  })

  test(`[${name}] 向量：删除后查不到`, async () => {
    const { index } = await make()
    await index.upsert('v3', embed('一次性记录'), meta())
    await index.remove('v3')
    const hits = await index.search(embed('一次性记录'), 3, scope())
    assert.equal(hits.some(hit => hit.id === 'v3'), false)
  })

  test(`[${name}] 向量：重复 upsert 幂等（不产生两条）`, async () => {
    const { index } = await make()
    await index.upsert('v4', embed('同一条'), meta())
    await index.upsert('v4', embed('同一条'), meta())
    const hits = await index.search(embed('同一条'), 10, scope())
    assert.equal(hits.filter(hit => hit.id === 'v4').length, 1)
  })
}
