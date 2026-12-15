/**
 * 情感记忆的算术测试（V3）。
 *
 * 边界写死：这些测试只证明"公式对注入的 now 正确"，
 * 不证明"30 天真实运行不漂移"——那需要真的跑 30 天。
 */
import assert from 'node:assert/strict'
import test from 'node:test'

import {
  POLICY, cosine3, decay, finalizeHits, isImmortal, markRevealed, migrateRecord, normalizeAffect, recallable, restore, scoreAffect, selectPinned,
} from '../lib/affective.js'
import { peekPersona } from '../lib/persona.js'

const DAY = 86_400_000
const T0 = Date.UTC(2026, 10, 17, 0, 0, 0)

const record = (id, over = {}) => ({
  id, kind: 'affect', text: `记忆${id}`, at: T0, importance: 0.7,
  affect: { pad: { pleasure: 0.9, arousal: 0.6, dominance: 0 }, intensity: 0.9, label: 'sweet', pinned: true },
  ...over,
})

test('pinned：永不衰减，30 天后 freshness 仍是 1', () => {
  const { parts } = scoreAffect(record('a'), 0.5, T0 + 30 * DAY)
  assert.equal(parts.freshness, POLICY.weights.freshness, '不变质记忆的新鲜度必须满分')
})

test('affect：30 天后仍可被召回，且共鸣参与打分', () => {
  const now = T0 + 30 * DAY
  const warm = scoreAffect(record('a'), 0.6, now, { pleasure: 0.9, arousal: 0.6, dominance: 0 })
  assert.ok(warm.parts.affect > 0, `共鸣应大于 0，实际 ${warm.parts.affect}`)
  assert.ok(warm.score > 0.45, `30 天后仍应可召回，score=${warm.score}`)
})

test('触景生情：情绪反向时不产生共鸣分', () => {
  const cold = scoreAffect(record('a'), 0.6, T0 + 30 * DAY, { pleasure: -0.9, arousal: -0.6, dominance: 0 })
  assert.equal(cold.parts.affect, 0, '情绪反向不该被"触景生情"')
})

test('普通 episode 会衰减，第 60 天几乎沉底', () => {
  const { parts } = scoreAffect({ id: 'e', kind: 'episode', text: 'x', at: T0, importance: 0.5 }, 0.5, T0 + 60 * DAY)
  assert.ok(parts.freshness < 0.05, `60 天后应接近 0，实际 ${parts.freshness}`)
})

test('isImmortal：只有 pinned 与 affect 豁免淘汰，fact 会正常衰减', () => {
  assert.equal(isImmortal(record('a')), true)
  // fact 从 Infinity 改成 365 天：蓝图 P5「永不遗忘只给情感记忆」。
  assert.equal(isImmortal({ id: 'f', kind: 'fact', text: '', at: T0, importance: 0.5 }), false)
  assert.equal(isImmortal({ id: 'e', kind: 'episode', text: '', at: T0, importance: 0.5 }), false)
})

test('pinned 池轮转：20 条 3 席，7 次召回必须全覆盖（不再手工 markRevealed）', () => {
  // 这是红队指出的洞：按 freshness 排序永远取同一批，剩下 17 条永久沉底。
  // 现在回写在 selectPinned 内部完成，调用方只要整体替换 nextPool——忘不了。
  let pool = Array.from({ length: 20 }, (_, index) => record(`r${index}`))
  const seen = new Set()
  const sequence = []
  for (let round = 0; round < 7; round += 1) {
    const { chosen, nextPool } = selectPinned(pool, 3, T0 + round * 1000)
    sequence.push(chosen.map(item => item.id))
    pool = nextPool
    for (const item of chosen) seen.add(item.id)
  }
  assert.equal(seen.size, 20, `7 次应覆盖全部 20 条，实际 ${seen.size}；序列=${JSON.stringify(sequence)}`)
  console.log('轮转序列', JSON.stringify(sequence))
})

test('affectFloor：强度 0.54 不算情感记忆，0.86 自动钉住', () => {
  const weak = normalizeAffect(record('w', { affect: { pad: { pleasure: 0.5, arousal: 0.5, dominance: 0 }, intensity: 0.54, label: 'sweet', pinned: false } }))
  assert.equal(weak.affect, undefined, '低于门槛应剥掉 affect')
  const strong = normalizeAffect(record('s', { affect: { pad: { pleasure: 0.5, arousal: 0.5, dominance: 0 }, intensity: 0.86, label: 'trauma', pinned: false } }))
  assert.equal(strong.affect.pinned, true, '达到 pinFloor 应自动钉住')
})

test('decay：pinned/affect 十年后仍在库，普通 episode 已淘汰', () => {
  const pool = [
    record('pinned'),
    { id: 'ep', kind: 'episode', text: 'x', at: T0, importance: 0.5 },
  ]
  const { kept, dropped } = decay(pool, T0 + 3650 * DAY)
  assert.deepEqual(dropped, ['ep'])
  assert.deepEqual(kept.map(item => item.id), ['pinned'])
})

test('fact 是有限半衰期：365 天后 freshness 明显下降但仍保留', () => {
  const factRec = { id: 'f', kind: 'fact', text: 'f', at: T0, importance: 0.6 }
  const { parts } = scoreAffect(factRec, 0.6, T0 + 365 * DAY)
  assert.ok(parts.freshness < POLICY.weights.freshness, 'fact 不能恒满')
  assert.equal(decay([factRec], T0 + 365 * DAY).kept.length, 1, '365 天还没到 4 倍半衰期，应保留')
})

test('迁移：lastRevealedAt 缺失按创建时间初始化，新记忆不被 300 条旧记忆饿死', () => {
  const old = Array.from({ length: 300 }, (_, index) => ({
    id: `old${index}`, kind: 'affect', text: 'x', at: T0 + index,
    importance: 0.6,
    affect: { pad: { pleasure: 0.9, arousal: 0.6, dominance: 0 }, intensity: 0.9, label: 'sweet', pinned: true },
  }))
  const fresh = { ...record('new'), at: T0 + 10_000 }
  assert.equal(migrateRecord(old[0]).lastRevealedAt, T0, '缺失应等于创建时间，不是 0')
  const { chosen } = selectPinned([...old, fresh], 3, T0 + 20_000 + 3 * 1000)
  // 旧记忆 lastRevealedAt 都是创建时间，比新记忆早 → 先轮到旧的最早那批；
  // 关键断言：新记忆在旧记忆被消耗完之后必须能被选中。
  let pool = [...old, fresh]
  let hitNew = false
  for (let round = 0; round < 120; round += 1) {
    const result = selectPinned(pool, 3, T0 + 30_000 + round * 1000)
    pool = result.nextPool
    if (result.chosen.some(item => item.id === 'new')) { hitNew = true; break }
  }
  assert.ok(hitNew, '新记忆必须在有限轮次内被召回')
  assert.equal(chosen.length, 3)
})

test('提及加成有时效：一年前的提及不再加分', () => {
  const old = { ...record('m'), lastMentionedAt: T0 }
  const now = T0 + 365 * DAY
  const { parts } = scoreAffect(old, 0.5, now)
  const noMention = scoreAffect(record('n'), 0.5, now)
  assert.equal(parts.importance, noMention.parts.importance, '窗口外的提及应与从未提及等同')
})

test('中心化余弦：接近基线的两种情绪不再"恒共鸣"', () => {
  const a = { pleasure: 0.12, arousal: 0.22, dominance: 0.1 }
  const b = { pleasure: 0.9, arousal: 0.8, dominance: 0.5 }
  const cos = cosine3(a, b)
  assert.ok(cos < 0.99, `未中心化时会接近 1，实际 ${cos}`)
})

test('被用户提及即提升：lastMentionedAt 最大的先出', () => {
  const pool = [record('old'), record('hot', { lastMentionedAt: T0 + 5_000 }), record('mid')]
  const { chosen } = selectPinned(pool, 1, T0 + 6_000)
  assert.equal(chosen[0].id, 'hot')
})

test('余弦在基线点上为 0（中心化后不再"恒共鸣"）', () => {
  const baseline = { pleasure: 0.1, arousal: 0.2, dominance: 0.1 }
  assert.equal(cosine3(baseline, { pleasure: 0.9, arousal: 0.8, dominance: 0.5 }), 0)
})

test('归档是标记不是删除：505 条落盘重载后一条不少', () => {
  // 上一版把 archived 从 nextPool 移除，调用方整体替换就等于删数据。
  const many = Array.from({ length: POLICY.pinnedCap + 5 }, (_, index) =>
    record(`p${index}`, { at: T0 + index, importance: 0.9 }))
  const now = T0 + 30 * 86400000
  const result = selectPinned(many, 3, now)
  assert.equal(result.nextPool.length, POLICY.pinnedCap + 5, 'nextPool 必须保住全部记录')
  assert.equal(result.archived.length, 5, '超限的 5 条应被归档')
  assert.equal(result.archived.every(item => item.archivedAt === now), true, '归档必须带时间戳')
  assert.equal(recallable(result.nextPool).length, POLICY.pinnedCap, '默认召回只剩 500 条')
  // 落盘 → 重载：一条不少
  const persisted = JSON.parse(JSON.stringify(result.nextPool))
  assert.equal(persisted.length, POLICY.pinnedCap + 5, '重载后条数不变')
})

test('硬伤2：归档按"低重要度/最久未提及"，不按"最久未召回"', () => {
  const now = T0 + 30 * 86400000
  const overflowPool = [
    record('keep-me', { at: T0, importance: 0.95 }),
    record('drop-me', { at: T0 + 1, importance: 0.05, lastMentionedAt: T0 }),
  ]
  const padded = [...overflowPool, ...Array.from({ length: POLICY.pinnedCap - 2 }, (_, index) =>
    record(`filler${index}`, { at: T0 + 10 + index, importance: 0.8 }))]
  const atCap = selectPinned(padded, 3, now)
  assert.equal(atCap.archived.length, 0, '正好等于上限时不归档')
  const beyond = [...padded, record('extra', { at: T0 + 999, importance: 0.5 })]
  const over = selectPinned(beyond, 3, now)
  // 最低重要度是 drop-me(0.05)；最久未召回的是 keep-me(at=T0)，但它重要度 0.95 不该被砍。
  assert.deepEqual(over.archived.map(item => item.id), ['drop-me'])
})

test('归档宽限期：7 天内的新记忆不参与归档', () => {
  const recent = Array.from({ length: POLICY.pinnedCap + 3 }, (_, index) =>
    record(`n${index}`, { at: T0 + index, importance: 0.05 }))
  const soon = selectPinned(recent, 3, T0 + 86400000)   // 才过 1 天
  assert.equal(soon.archived.length, 0, '宽限期内一条都不许归档')
  const later = selectPinned(recent, 3, T0 + 8 * 86400000)
  assert.equal(later.archived.length, 3, '过宽限期后才按规则归档')
})

test('容量压力：池内全是高价值记忆时给出告警而不是静默', () => {
  const allHigh = Array.from({ length: POLICY.pinnedCap + 2 }, (_, index) =>
    record(`h${index}`, { at: T0 + index, importance: 0.95 }))
  const result = selectPinned(allHigh, 3, T0 + 30 * 86400000)
  assert.equal(result.archived.length, 2)
  assert.equal(result.capacityPressure, true, '全是高价值记忆却必须归档时，必须告警')
})

test('硬伤3：不手动调 normalizeAffect，scoreAffect 也要用上门槛', () => {
  // 0.54 的记录：自动剥掉 affect，共鸣分必须为 0（而不是"函数存在但没人调"）。
  const weak = scoreAffect(
    record('w', { affect: { pad: { pleasure: 0.9, arousal: 0.9, dominance: 0.5 }, intensity: 0.54, label: 'sweet', pinned: false } }),
    0.6, T0 + DAY, { pleasure: 0.9, arousal: 0.9, dominance: 0.5 },
  )
  assert.equal(weak.parts.affect, 0, '低于 affectFloor 不该产生共鸣分')
  // 0.86 的记录：入库即钉住，decay 十年后仍在库。
  const strong = record('s', { affect: { pad: { pleasure: 0.9, arousal: 0.9, dominance: 0.5 }, intensity: 0.86, label: 'trauma', pinned: false } })
  const { kept, dropped } = decay([strong], T0 + 3650 * DAY)
  assert.deepEqual(dropped, [], '达到 pinFloor 应自动钉住，十年后仍在')
  assert.equal(kept.length, 1)
})

test('P1：基线附近 0.0001 的抖动，共鸣必须是 0 而不是 ±1', () => {
  const a = { pleasure: 0.1, arousal: 0.2001, dominance: 0.1 }
  const b = { pleasure: 0.1, arousal: 0.1999, dominance: 0.1 }
  assert.equal(cosine3(a, b), 0, '模长过小应判为方向不可辨')
})

test('B1：归档里只要有一条高价值，就必须告警（some 而非 every）', () => {
  // 500 条 0.99 打底，外加 [0.95, 0.95, 0.5]：
  // 按重要度升序归档 → 3 条是 0.5、0.95、0.95（混着低价值）。
  // 这正是 every 会漏报、some 必须报警的场景。
  const fillers = Array.from({ length: POLICY.pinnedCap }, (_, index) =>
    record(`f${index}`, { at: T0 + index, importance: 0.99 }))
  const mixed = [record('hi1', { at: T0, importance: 0.95 }), record('hi2', { at: T0 + 1, importance: 0.95 }), record('lo', { at: T0 + 2, importance: 0.5 })]
  const result = selectPinned([...fillers, ...mixed], 3, T0 + 30 * 86400000)
  assert.equal(result.archived.length, 3)
  const hasHigh = result.archived.some(item => item.importance >= 0.8)
  assert.equal(hasHigh, true)
  assert.equal(result.capacityPressure, true, '有高价值被归档就必须告警，不能因混着低价值而漏报')
})

test('B2/B3：restore 接 now，并同时更新 lastMentionedAt（避免立刻又被归档）', () => {
  const now = T0 + 40 * 86400000
  const archived = { ...record('a', { at: T0, importance: 0.05 }), archivedAt: T0 + 30 * 86400000 }
  const back = restore(archived, now)
  assert.equal(back.archivedAt, undefined, '必须真的离开归档区')
  assert.equal(back.lastRevealedAt, now)
  assert.equal(back.lastMentionedAt, now, '找回即提及，否则下轮又被归档')
  // 反证：找回它之后，容量压力时被归档的应是最久未提及的另一条
  const other = record('b', { at: T0 + 1, importance: 0.05, lastMentionedAt: T0 })
  const padded = [back, other, ...Array.from({ length: POLICY.pinnedCap - 2 }, (_, index) =>
    record(`f${index}`, { at: T0 + 10 + index, importance: 0.8 }))]
  const over = selectPinned(padded, 3, now)
  assert.equal(over.archived.some(item => item.id === 'a'), false, '刚找回的不该立刻又被归档')
})

test('B4：宽限期导致无法归档时，报 overCapacity 而不是静默超限', () => {
  const fresh = Array.from({ length: POLICY.pinnedCap + 3 }, (_, index) =>
    record(`n${index}`, { at: T0 + index, importance: 0.9 }))
  const result = selectPinned(fresh, 3, T0 + 86400000)   // 1 天，全在宽限期
  assert.equal(result.archived.length, 0, '宽限期内不归档')
  assert.equal(result.overCapacity, 3, '超出的 3 条必须报出来')
  assert.equal(result.capacityPressure, true)
})

test('B4 反例：归档成功之后 overCapacity 必须归零，不许每轮报警', () => {
  // 503 条、全部超过宽限期、重要度都只有 0.5 → 可以归档 3 条，且不触发高价值告警。
  const pool = Array.from({ length: POLICY.pinnedCap + 3 }, (_, index) =>
    record(`c${index}`, { at: T0 + index, importance: 0.5 }))
  const result = selectPinned(pool, 3, T0 + 30 * 86400000)
  assert.equal(result.archived.length, 3, '本轮应成功归档 3 条')
  assert.equal(result.overCapacity, 0, '归档之后活跃池已回到上限，不得再报超载')
  assert.equal(result.capacityPressure, false, '没有高价值被归档、也不超载 → 不该告警')
})

test('承诺边界 A：归档记录豁免 decay，28 天后仍可找回', () => {
  const archived = { ...record('ep-arch', { kind: 'episode', at: T0, importance: 0.4 }), archivedAt: T0 + 86400000 }
  const plain = { id: 'ep-plain', kind: 'episode', text: 'x', at: T0, importance: 0.4 }
  // episode 半衰期 7 天，淘汰线 4 倍 = 28 天；取 60 天确保普通记录已被淘汰。
  const { kept, dropped } = decay([archived, plain], T0 + 60 * 86400000)
  assert.deepEqual(dropped, ['ep-plain'])
  assert.deepEqual(kept.map(item => item.id), ['ep-arch'], '归档=冷藏，不能被 decay 删')
})

test('第7条：旧公式排第 11、情感公式排第 1 的记忆，limit=10 时必须出现', () => {
  // provider 内部 score 不含 affect：这条甜蜜记忆在旧公式里垫底。
  const hits = Array.from({ length: 12 }, (_, index) => ({
    id: `h${index}`, kind: 'fact', text: 'x', at: T0, importance: 0.9,
    // 前 10 条相似度高、无 affect；最后两条相似度低但情绪强烈
    // 旧公式只看相似度：10 条 0.8 在前，甜蜜那条 0.5 只能排第 11。
    // 新公式里它的共鸣拉满（intensity 1.0），总分反超。
    similarity: index < 10 ? 0.8 : 0.5,
    // 只有后两条带情感标签：前 10 条是普通事实。
    affect: index < 10 ? undefined : { pad: { pleasure: 0.95, arousal: 0.9, dominance: 0.5 }, intensity: 1, label: 'sweet', pinned: true },
  }))
  const warm = { pleasure: 0.95, arousal: 0.9, dominance: 0.5 }
  // 模拟 provider 只按旧公式（similarity）截断到 10 条 → 甜蜜记忆被截掉
  const naive = hits.slice().sort((a, b) => b.similarity - a.similarity).slice(0, 10)
  assert.equal(naive.some(hit => hit.id === 'h10'), false, '旧公式下它确实进不了候选')
  // 按契约返回 3×limit 粗筛候选，再由 finalizeHits 裁决
  const coarse = hits.slice().sort((a, b) => b.similarity - a.similarity).slice(0, 30)
  const final = finalizeHits(coarse, warm, T0 + DAY, 10)
  const target = final.find(hit => hit.id === 'h10' || hit.id === 'h11')
  assert.ok(target, '情感强的那条必须进入最终结果')
  assert.ok(target.parts.affect > 0, `它的共鸣分必须大于 0，实际 ${target?.parts?.affect}`)
})

test('第8条：peekPersona 不创建状态，空 agentId 返回 undefined', () => {
  assert.equal(peekPersona('never-seen-agent'), undefined)
  assert.equal(peekPersona(''), undefined)
  // 确认没有副作用：再查一次仍是 undefined（若创建过就不是了）
  assert.equal(peekPersona('never-seen-agent'), undefined)
})

test('第9条：finalizeHits 返回的每条 hit 都带 parts', () => {
  const hits = [{ id: 'a', kind: 'affect', text: 'x', at: T0, importance: 0.8, similarity: 0.5 }]
  const out = finalizeHits(hits, undefined, T0 + DAY, 5)
  assert.equal(out.length, 1)
  assert.ok(out[0].parts !== undefined)
  assert.equal(out[0].parts.affect, 0, '不传 PAD 时共鸣必须为 0')
})

test('跨包对齐：ui-copilot 的 isImmortal 与 mem-provider 的 isImmortalMemory 结论一致', async () => {
  // 两边各写一份判定，必须给出同一答案；漂了这里会先红。
  const { isImmortalMemory } = await import('../../mem-provider/lib/index.js')
  const cases = [
    { kind: 'affect', affect: { pinned: false }, archivedAt: undefined },
    { kind: 'fact', affect: { pinned: true }, archivedAt: undefined },
    { kind: 'episode', affect: undefined, archivedAt: 123 },
    { kind: 'episode', affect: undefined, archivedAt: undefined },
    { kind: 'fact', affect: undefined, archivedAt: undefined },
  ]
  for (const record of cases) {
    assert.equal(isImmortal(record), isImmortalMemory(record),
      `结论不一致：${JSON.stringify(record)} — affective=${isImmortal(record)} provider=${isImmortalMemory(record)}`)
  }
})
