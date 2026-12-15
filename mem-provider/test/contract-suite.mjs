/**
 * 共享契约测试：**同一组断言，换 provider 实例**。
 *
 * 两个实现各写一份脚本一定会漂——上一个实现加了字段，另一个没加，
 * 而两份测试都"绿"。所以这里只有一个 `contractSuite(makeProvider)`，
 * mem-sqlite 与 mem-neural 各自调用一次。
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'

const DAY = 86_400_000
const NOW = 1_700_000_000_000

/** 造一条记录；`affect` 只在显式给出时存在。 */
const mem = overrides => ({
  id: 'c1', tenantId: 'dept-a', userHandle: 'zhang', entityId: 'shopkeeper',
  kind: 'preference', text: '化工产线数据', at: NOW, importance: 0.5, ...overrides,
})

/** 默认三键；测试都用它查。 */
const scope = (entityId = 'shopkeeper') => ({ tenantId: 'dept-a', userHandle: 'zhang', entityId })

/**
 * 注册契约测试。
 * @param {string} name - provider 名（只用于测试标题）。
 * @param {() => Promise<{ remember(record: object): Promise<void>, recall(query: object): Promise<any[]>, decay(now: number): Promise<{ pruned: number }> }> | { remember: Function, recall: Function, decay: Function }} makeProvider - 实例工厂。
 */
export function contractSuite(name, makeProvider) {
  const make = async () => makeProvider()

  test(`[${name}] 情感字段可存可回：affect / lastRevealedAt / lastMentionedAt / archivedAt`, async () => {
    const provider = await make()
    await provider.remember(mem({
      id: 'aff1',
      kind: 'affect',
      affect: { pad: { pleasure: 0.9, arousal: 0.6, dominance: 0.2 }, intensity: 0.9, label: 'sweet', pinned: true },
      lastRevealedAt: NOW - DAY,
      lastMentionedAt: NOW - 2 * DAY,
    }))
    const hits = await provider.recall({ ...scope(), text: '化工产线数据', now: NOW })
    const hit = hits.find(row => row.id === 'aff1')
    assert.ok(hit, '带情感字段的记录必须被召回')
    assert.equal(hit.affect.intensity, 0.9)
    assert.equal(hit.affect.pinned, true)
    assert.equal(hit.lastRevealedAt, NOW - DAY)
    assert.equal(hit.lastMentionedAt, NOW - 2 * DAY)
  })

  test(`[${name}] 归档不参与默认召回（但记录仍在库里）`, async () => {
    const provider = await make()
    await provider.remember(mem({ id: 'arch-1', archivedAt: NOW - DAY }))
    const hits = await provider.recall({ ...scope(), text: '化工产线数据', now: NOW, limit: 10 })
    assert.equal(hits.some(hit => hit.id === 'arch-1'), false, '归档记录不该出现在默认召回里')
    const all = await provider.snapshot()
    assert.equal(all.some(record => record.id === 'arch-1'), true, '但记录必须还在库里')
  })

  test(`[${name}] 缺字段兜底：lastRevealedAt 缺失不报错（按 at 处理交给消费方）`, async () => {
    const provider = await make()
    await provider.remember(mem({ id: 'plain1' }))
    const hits = await provider.recall({ ...scope(), text: '化工产线数据', now: NOW })
    const hit = hits.find(row => row.id === 'plain1')
    assert.ok(hit)
    assert.equal(hit.lastRevealedAt, undefined, 'provider 不替消费方编造时间戳')
  })

  test(`[${name}] 粗筛 3×：limit=3、库存 12 时必须返回 9 条`, async () => {
    const provider = await make()
    for (let index = 0; index < 12; index += 1) {
      await provider.remember(mem({ id: `bulk${index}`, text: `化工产线数据 第${index}批`, importance: 0.5 + index / 100 }))
    }
    const hits = await provider.recall({ ...scope(), text: '化工产线数据', now: NOW, limit: 3 })
    // 契约：返回 limit×3 的粗筛候选；**库存不足时返回全部，不得重复、不得补假**。
    assert.equal(hits.length, Math.min(9, 12), `库存 12 时应返回 9 条，实际 ${hits.length}`)
    assert.equal(new Set(hits.map(hit => hit.id)).size, hits.length, '不得重复返回同一条')
  })

  test(`[${name}] 库存不足时返回全部且不补假`, async () => {
    const provider = await make()
    for (let index = 0; index < 4; index += 1) {
      await provider.remember(mem({ id: `few${index}`, text: `化工产线数据 第${index}批` }))
    }
    const hits = await provider.recall({ ...scope(), text: '化工产线数据', now: NOW, limit: 3 })
    assert.equal(hits.length, 4, `库存只有 4 条，就返回 4 条（目标 9）`)
    assert.equal(new Set(hits.map(hit => hit.id)).size, 4, '不得重复')
  })

  test(`[${name}] limit 边界：-1 / 0 / NaN 都不得变成"砍尾巴"或空数组`, async () => {
    const provider = await make()
    for (let index = 0; index < 5; index += 1) {
      await provider.remember(mem({ id: `lim${index}`, text: `化工产线数据 第${index}批` }))
    }
    const base = { ...scope(), text: '化工产线数据', now: NOW }
    for (const limitValue of [-1, 0, Number.NaN]) {
      const hits = await provider.recall({ ...base, limit: limitValue })
      // 合法化后至少 1×3=3；库存 5 → 返回 3 或 5，但绝不能是 0 或"去掉最后几条"
      assert.ok(hits.length >= 3, `limit=${limitValue} 时应至少返回 3 条，实际 ${hits.length}`)
      assert.ok(hits.length <= 5, `不得超出库存，实际 ${hits.length}`)
    }
    const huge = await provider.recall({ ...base, limit: 1e9 })
    assert.equal(huge.length, 5, '上限夹取后仍不超过库存')
  })

  test(`[${name}] 旧记录兜底：只有基础字段也能召回，不抛错`, async () => {
    const provider = await make()
    // 模拟旧 records.jsonl：没有 affect / lastRevealedAt / archivedAt
    await provider.remember({ id: 'legacy1', tenantId: 'dept-a', userHandle: 'zhang', kind: 'fact', text: '化工产线数据', at: NOW - 30 * DAY, importance: 0.5 })
    const hits = await provider.recall({ ...scope(), text: '化工产线数据', now: NOW })
    const hit = hits.find(row => row.id === 'legacy1')
    assert.ok(hit, '旧记录必须能被召回')
    assert.equal(hit.affect, undefined, '缺字段就是 undefined，provider 不编造')
    assert.equal(hit.lastRevealedAt, undefined)
  })

  test(`[${name}] 情感记忆不衰老：400 天前仍能进粗筛前列`, async () => {
    const provider = await make()
    // 10 条新鲜普通事实打底（同文本、高重要度）
    for (let index = 0; index < 10; index += 1) {
      await provider.remember(mem({ id: `fresh${index}`, text: `化工产线数据 第${index}批`, at: NOW - DAY, importance: 0.9 }))
    }
    await provider.remember(mem({
      id: 'old-sweet', kind: 'affect', text: '化工产线数据', at: NOW - 400 * DAY, importance: 0.7,
      affect: { pad: { pleasure: 0.95, arousal: 0.9, dominance: 0.5 }, intensity: 0.95, label: 'sweet', pinned: true },
    }))
    const hits = await provider.recall({ tenantId: 'dept-a', userHandle: 'zhang', text: '化工产线数据', now: NOW, limit: 4 })
    const hit = hits.find(row => row.id === 'old-sweet')
    assert.ok(hit, `400 天的情感记忆必须出现在粗筛里（返回 ${hits.length} 条）`)
    assert.equal(hit.fresh, 1, '情感记忆的 fresh 必须恒为 1')
  })

  test(`[${name}] decay 落盘删除：未归档的真的消失、归档的真的留下`, async () => {
    const provider = await make()
    // 老且不重要的普通记录：应被淘汰
    await provider.remember(mem({ id: 'doomed', kind: 'episode', at: NOW - 400 * DAY, importance: 0.05 }))
    // 同样老，但已归档：必须留下
    await provider.remember(mem({ id: 'archived', kind: 'episode', at: NOW - 400 * DAY, importance: 0.05, archivedAt: NOW - 300 * DAY }))
    // 情感记忆：必须留下
    await provider.remember(mem({
      id: 'sweet', kind: 'affect', at: NOW - 400 * DAY, importance: 0.3,
      affect: { pad: { pleasure: 0.9, arousal: 0.8, dominance: 0.4 }, intensity: 0.9, label: 'sweet', pinned: true },
    }))
    await provider.decay(NOW)
    // 归档不参与默认召回，所以"还在不在"必须查快照，不能查召回结果
    const ids = (await provider.snapshot()).map(row => row.id)
    assert.equal(ids.includes('doomed'), false, '未归档的老记录必须从存储里真的消失')
    assert.equal(ids.includes('archived'), true, '归档记录必须留下')
    assert.equal(ids.includes('sweet'), true, '情感记忆必须留下')
  })

  test(`[${name}] remove：删存在的返回 true，删不存在的返回 false 且不抛`, async () => {
    const provider = await make()
    await provider.remember(mem({ id: 'to-remove' }))
    const scope = { tenantId: 'dept-a', userHandle: 'zhang' }
    assert.equal(await provider.remove('to-remove', scope), true, '删存在的必须返回 true')
    assert.equal(await provider.remove('to-remove', scope), false, '删不存在的返回 false，不抛')
    const hits = await provider.recall({ tenantId: 'dept-a', userHandle: 'zhang', text: '化工产线数据', now: NOW, limit: 10 })
    assert.equal(hits.some(hit => hit.id === 'to-remove'), false, '删掉的必须查不到')
  })

  test(`[${name}] remove 越权：A 租户删 B 租户的记录必须 false 且记录仍在`, async () => {
    const provider = await make()
    await provider.remember(mem({ id: 'b-secret', tenantId: 'dept-b', userHandle: 'li' }))
    const attacker = { tenantId: 'dept-a', userHandle: 'zhang' }
    assert.equal(await provider.remove('b-secret', attacker), false, '越权删除必须返回 false')
    const still = await provider.recall({ tenantId: 'dept-b', userHandle: 'li', entityId: 'shopkeeper', text: '化工产线数据', now: NOW, limit: 10 })
    assert.equal(still.some(hit => hit.id === 'b-secret'), true, '记录必须仍在')
    assert.equal(await provider.remove('b-secret', { tenantId: 'dept-b', userHandle: 'li' }), true, '本人可以删')
  })

  test(`[${name}] 隔离：别的实体（agent）看不到`, async () => {
    const provider = await make()
    await provider.remember(mem({ id: 'hr-only', entityId: 'companion-huangrong', text: '老板喜欢下雨天' }))
    const asFinance = await provider.recall({ ...scope('finance'), text: '老板喜欢下雨天', now: NOW, limit: 10 })
    assert.equal(asFinance.some(hit => hit.id === 'hr-only'), false, '财务不该看到黄蓉的记忆')
    const asHuangrong = await provider.recall({ ...scope('companion-huangrong'), text: '老板喜欢下雨天', now: NOW, limit: 10 })
    assert.equal(asHuangrong.some(hit => hit.id === 'hr-only'), true, '本人能查到')
  })

  test(`[${name}] 隔离：别的租户与别的用户都看不到`, async () => {
    const provider = await make()
    await provider.remember(mem({ id: 'mine' }))
    await provider.remember(mem({ id: 'other-tenant', tenantId: 'dept-b' }))
    await provider.remember(mem({ id: 'other-user', userHandle: 'li' }))
    const hits = await provider.recall({ ...scope(), text: '化工产线数据', now: NOW })
    assert.deepEqual(hits.map(hit => hit.id), ['mine'])
  })
}


/**
 * 原话 + 溯源契约（两段记忆的第一段）。
 *
 * 换引擎不能丢掉"这条结论出自哪句话"——所以这组断言对每个 provider 都跑一遍。
 * @param {string} name - provider 名（只用于测试标题）。
 * @param {() => Promise<{ provenance: object, snapshot(): Promise<any[]> }> | { provenance: object }} makeProvider - 实例工厂。
 */
export function provenanceContract(name, makeProvider) {
  const make = async () => makeProvider()

  test(`[${name}] 原话：记一句能读回，原话不会被改写`, async () => {
    const provider = await make()
    const raw = await provider.provenance.recordRaw({
      ...scope(), text: '周末别找我，我要陪孩子', at: NOW, role: 'user',
      emotion: { pad: { pleasure: -0.4, arousal: 0.3, dominance: 0.1 }, intensity: 0.6, label: 'bitter' },
    })
    const back = await provider.provenance.readRaw(raw)
    assert.equal(back?.text, '周末别找我，我要陪孩子')
    assert.equal(back?.role, 'user')
    assert.equal(back?.at, NOW)
    assert.equal(back?.emotion.intensity, 0.6, '当时的情绪也要留住：那是这句话的意思的一部分')
  })

  test(`[${name}] 溯源：结论指回原话，撤销后只剩原话`, async () => {
    const provider = await make()
    const raw = await provider.provenance.recordRaw({ ...scope(), text: '我这个月手头紧', at: NOW, role: 'user' })
    await provider.remember(mem({ id: 'p1', kind: 'fact', text: '老板这个月预算紧', sourceEventId: raw }))

    const trace = await provider.provenance.provenanceOf('p1')
    assert.equal(trace?.id, raw, '结论必须能指回原话')
    assert.equal(trace?.text, '我这个月手头紧')

    assert.equal(await provider.provenance.revoke('p1', scope()), true, '撤销应成功')
    const left = await provider.snapshot()
    assert.equal(left.some(row => row.id === 'p1'), false, '结论应被删掉')
    assert.equal((await provider.provenance.recentRaw(scope())).length, 1, '原话必须留下')
    assert.equal(await provider.provenance.provenanceOf('p1'), undefined, '撤销后不可再溯')
  })

  test(`[${name}] 撤销必须校验归属：别人撤不动我的结论`, async () => {
    const provider = await make()
    const raw = await provider.provenance.recordRaw({ ...scope(), text: '原话', at: NOW, role: 'user' })
    await provider.remember(mem({ id: 'p2', kind: 'fact', text: '结论', sourceEventId: raw }))
    assert.equal(await provider.provenance.revoke('p2', { tenantId: 'dept-b', userHandle: 'zhang' }), false, '换租户不许撤')
    assert.equal(await provider.provenance.revoke('p2', { tenantId: 'dept-a', userHandle: 'li' }), false, '换用户不许撤')
    assert.equal((await provider.snapshot()).some(row => row.id === 'p2'), true, '结论应还在')
    assert.equal(await provider.provenance.revoke('p2', scope()), true)
  })

  test(`[${name}] 最近的话：三键隔离、新的在前`, async () => {
    const provider = await make()
    await provider.provenance.recordRaw({ ...scope(), text: '第一句', at: NOW - 1000, role: 'user' })
    await provider.provenance.recordRaw({ ...scope(), text: '第二句', at: NOW, role: 'assistant' })
    await provider.provenance.recordRaw({ ...scope('companion-huangrong'), text: '别人的话', at: NOW - 500, role: 'user' })
    const recent = await provider.provenance.recentRaw(scope())
    assert.deepEqual(recent.map(row => row.text), ['第二句', '第一句'])
  })
}
