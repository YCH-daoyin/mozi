/**
 * 情感记忆的打分与轮转（V3 核心）。
 *
 * 只有两件事要在这层做对：
 * 1. **永不遗忘**：`pinned`/`affect` 的记忆不参与淘汰，但也不该永远霸占召回位；
 * 2. **触景生情**：当前情绪与记忆情绪的共鸣参与排序，理由必须可解释。
 *
 * 时钟是**参数**（`now`），不是 `Date.now()`——测试可以注入 `t0 + 30d`，
 * 但生产代码没有任何"拨钟"入口。这是 V3 的边界。
 *
 * @module dsh-plugin-ui-copilot/affective
 */

/** PAD 三维情绪，−1..1。与 persona.ts 同构。 */
export interface Pad {
  readonly pleasure: number
  readonly arousal: number
  readonly dominance: number
}

/** 情绪标签：向量 + 强度 + 人读的名字 + 是否钉住。 */
export interface AffectTag {
  readonly pad: Pad
  /** 0..1，决定遗忘豁免与召回权重。 */
  readonly intensity: number
  readonly label: 'sweet' | 'trauma' | 'neutral' | 'bitter' | 'yearning'
  /** true = 永不淘汰。 */
  readonly pinned: boolean
}

/** 一条可参与情感召回的记忆。 */
export interface AffectiveRecord {
  readonly id: string
  readonly kind: 'episode' | 'preference' | 'fact' | 'affect'
  readonly text: string
  readonly at: number
  readonly importance: number
  readonly affect?: AffectTag
  readonly recallCount?: number
  /** 上次被召回的时间；从未召回为 0（最久远，优先轮转）。 */
  readonly lastRevealedAt?: number
  /** 上次被用户提及的时间；提及即提升。 */
  readonly lastMentionedAt?: number
  /**
   * 归档标记：**不是删除**。
   *
   * 归档的记录仍在池子里，只是不参与默认召回（`recallable()` 会过滤掉）。
   * 用时间戳而不是布尔值，是为了能回答"什么时候被归档的"，也便于撤销。
   */
  readonly archivedAt?: number
}

/** 打分结果：总分 + 每个因子的贡献。只给总分就是在制造玄学。 */
export interface ScoreParts {
  readonly similarity: number
  readonly freshness: number
  readonly affect: number
  readonly importance: number
}

/**
 * 权重与门槛。数值是产品决策，集中在这里才敢改。
 *
 * **半衰期只有这一份**：`recall.ts` 的 `DEFAULT_RECALL.halfLifeDays` 是它的历史副本
 * （7/90/365），接线时由这一份覆盖；两套并存会让同一条记忆在两条路径上得到不同分数。
 *
 * `fact` 必须是**有限值**：蓝图 P5 写明"永不遗忘只给情感记忆，事实仍按期衰减"，
 * 全都不忘等于全都不重要。只有 `affect` 拿 `Infinity`。
 */
export const POLICY = {
  weights: { similarity: 0.45, freshness: 0.15, affect: 0.30, importance: 0.10 },
  halfLifeDays: { episode: 7, preference: 90, fact: 365, affect: Infinity },
  /** 低于此强度不算情感记忆（不参与情绪加分，也不自动钉住）。 */
  affectFloor: 0.55,
  /** 强度达到它就自动钉住。 */
  pinFloor: 0.85,
  /** pinned 池软上限：超过就移入归档区（仍保留在池中，可召回）。 */
  pinnedCap: 500,
  /** 归档宽限期：这段时间内的新记忆不参与归档，避免"刚说的话转头就忘"。 */
  archiveGraceDays: 7,
  /** 「被提及」的有效窗口：超过这个时长，提及加成失效。 */
  mentionWindowDays: 30,
} as const

/** 中心化后向量的最小模长：低于它视为"方向不可辨"，共鸣记 0。 */
export const MIN_PAD_NORM = 0.05

/** 情绪基线：persona 的回归目标。中心化用它，否则 cosine 恒接近 1。 */
export const PAD_BASELINE: Pad = { pleasure: 0.1, arousal: 0.2, dominance: 0.1 }

const DAY = 86_400_000

/**
 * 三维余弦，**先减基线**再算。
 *
 * persona 的 PAD 回归目标是 (0.1, 0.2, 0.1) 全正，真实运行里很少进负象限；
 * 不减基线的话 cos 恒接近 1，`resonance` 退化成"只看强度、不看共鸣"。
 * @param a - 当前情绪。
 * @param b - 记忆当时的情绪。
 * @returns 中心化后的余弦，−1..1。
 */
export function cosine3(a: Pad, b: Pad): number {
  const ca = { pleasure: a.pleasure - PAD_BASELINE.pleasure, arousal: a.arousal - PAD_BASELINE.arousal, dominance: a.dominance - PAD_BASELINE.dominance }
  const cb = { pleasure: b.pleasure - PAD_BASELINE.pleasure, arousal: b.arousal - PAD_BASELINE.arousal, dominance: b.dominance - PAD_BASELINE.dominance }
  const dot = ca.pleasure * cb.pleasure + ca.arousal * cb.arousal + ca.dominance * cb.dominance
  const na = Math.hypot(ca.pleasure, ca.arousal, ca.dominance)
  const nb = Math.hypot(cb.pleasure, cb.arousal, cb.dominance)
  /**
   * 模长门槛：基线附近 PAD 的模长可能只有 0.02~0.05，方向完全由浮点噪声决定，
   * 此时余弦会在 ±1 之间乱跳，把"共鸣"变成噪声放大器。宁可判为 0。
   */
  if (na < MIN_PAD_NORM || nb < MIN_PAD_NORM) return 0
  return dot / (na * nb)
}

/**
 * 决定一条记录的 affect 是否算数（V1-2：让 affectFloor / pinFloor 真的生效）。
 *
 * 强度低于门槛 → 剥掉 affect，它只是一条普通记忆；
 * 达到 pinFloor → 自动钉住，不需要人来点。
 * @param record - 原始记录。
 * @returns 归一化后的记录（可能是同一条）。
 */
export function normalizeAffect(record: AffectiveRecord): AffectiveRecord {
  const tag = record.affect
  if (tag === undefined) return record
  if (tag.intensity < POLICY.affectFloor) {
    const { affect: _dropped, ...rest } = record
    return rest
  }
  if (tag.intensity >= POLICY.pinFloor && !tag.pinned) {
    return { ...record, affect: { ...tag, pinned: true } }
  }
  return record
}

/** 自然序：r2 排在 r10 前（字典序会让日志看起来像乱序）。 */
function naturalCompare(a: string, b: string): number {
  return a.localeCompare(b, 'en', { numeric: true })
}

/**
 * 该记录是否豁免淘汰。
 *
 * 与 `mem-provider` 的 `isImmortalMemory` 必须给出同一结论——
 * 跨包对齐由 `test/affective.test.mjs` 的对照用例保证（本包不反向依赖 provider）。
 */
export function isImmortal(record: AffectiveRecord): boolean {
  if (record.affect?.pinned === true) return true
  if (record.kind === 'affect') return true
  if (record.archivedAt !== undefined) return true
  return !Number.isFinite(POLICY.halfLifeDays[record.kind])
}

/**
 * 情感打分：相似度 × 新鲜度 × 情绪共鸣 × 重要性。
 *
 * `affect` 记忆的 freshness 恒为 1——**永不遗忘不等于永远排第一**：
 * 一条创伤记忆在平静时沉底，在情绪相似时才浮上来。这才是海马体，不是硬盘。
 * @param record - 候选记忆。
 * @param similarity - 文本相似度 0..1（上层算好传进来）。
 * @param now - 判定时刻（可注入）。
 * @param current - 当前 PAD，缺省则不计共鸣。
 * @returns 各因子贡献与总分。
 */
export function scoreAffect(
  input: AffectiveRecord,
  similarity: number,
  now: number,
  current?: Pad,
): { parts: ScoreParts; score: number } {
  // 入口即归一化：任何走打分的路径都绕不过 affectFloor / pinFloor。
  const record = normalizeAffect(input)
  const w = POLICY.weights
  const halfLife = POLICY.halfLifeDays[record.kind]
  const age = Math.max(0, now - record.at)
  const fresh = Number.isFinite(halfLife) ? Math.exp(-age / (halfLife * DAY)) : 1
  const resonance = record.affect === undefined || current === undefined
    ? 0
    : Math.max(0, cosine3(record.affect.pad, current)) * record.affect.intensity
  const recalled = Math.min(record.recallCount ?? 0, 10)
  // 一年前提过和一分钟前提过不能一样：给一个有效窗口，窗口内线性衰减到 0。
  const mentionedAge = record.lastMentionedAt === undefined ? Infinity : now - record.lastMentionedAt
  const window = POLICY.mentionWindowDays * DAY
  const mentioned = Number.isFinite(mentionedAge) && mentionedAge <= window
    ? 0.1 * (1 - mentionedAge / window)
    : 0
  const parts: ScoreParts = {
    similarity: similarity * w.similarity,
    freshness: fresh * w.freshness,
    affect: resonance * w.affect,
    importance: (record.importance + 0.05 * recalled + mentioned) * w.importance,
  }
  return { parts, score: parts.similarity + parts.freshness + parts.affect + parts.importance }
}

/**
 * pinned 池的配额轮转：**最久未被召回优先**。
 *
 * 为什么不是按 freshness 排：freshness 只随时间单调下降、不会因为"没被召回"而变，
 * 于是 freshness 降序取前 N 永远是同一批，剩下的人永久沉底——那是假的不遗忘。
 * 用 `lastRevealedAt` 升序，20 条 / 3 席在 7 次内必然全覆盖（3×7=21 ≥ 20）。
 * @param pool - pinned 池。
 * @param slots - 本轮配额。
 * @param now - 判定时刻（可注入）。
 * @returns 本轮入选的记录与被挤掉的（若有）。
 */
export function selectPinned(
  pool: readonly AffectiveRecord[],
  slots: number,
  now: number,
): {
  readonly chosen: readonly AffectiveRecord[]
  /** 已写入本轮 `lastRevealedAt` 的整池——调用方整体替换即可，忘不了。 */
  readonly nextPool: readonly AffectiveRecord[]
  /** 本轮被打上归档标记的记录（**仍在 nextPool 里**，不是删除）。 */
  readonly archived: readonly AffectiveRecord[]
  /** 有高价值记忆被移出召回，或池子超限却无法归档：调用方必须告警。 */
  readonly capacityPressure: boolean
  /** 超出上限但仍留在召回层（宽限期保护下无法归档）的条数。 */
  readonly overCapacity: number
} {
  const ranked = pool
    .map(migrateRecord)
    .map(record => ({
      record,
      // 被提及过的一律优先（用户提过 = 现在就在心上）。
      mentioned: record.lastMentionedAt ?? 0,
      revealed: record.lastRevealedAt ?? 0,
    }))
    // 时间戳相等时必须还有一层确定性次序：否则同一批人永远排前面，
    // 轮转会在"时钟精度不够"的场合静默退化（测试就用同一毫秒暴露过）。
    .sort((a, b) => (b.mentioned - a.mentioned)
      || (a.revealed - b.revealed)
      || ((a.record.recallCount ?? 0) - (b.record.recallCount ?? 0))
      || naturalCompare(a.record.id, b.record.id))

  /**
   * 归档与轮转必须**正交**。
   *
   * 轮转按"最久未被召回"捞人；如果归档也按"最久未被召回"砍，就等于
   * "因为不常提所以扔掉"——正是轮转要救的那批。所以归档用另一把尺子：
   * 重要性最低 → 最久没被提及 → 创建最早。
   *
   * 两条护栏：
   * 1. **宽限期**：7 天内的新记忆不参与归档（否则"今天吃了面"第一轮就没了）；
   * 2. **归档是标记不是删除**：被打标的记录仍在 nextPool 里，`recallable()` 才过滤。
   */
  const graceMs = POLICY.archiveGraceDays * DAY
  const eligible = ranked.filter(row => now - row.record.at >= graceMs && row.record.archivedAt === undefined)
  const archiveOrder = [...eligible].sort((a, b) =>
    (a.record.importance - b.record.importance)
    || ((a.record.lastMentionedAt ?? 0) - (b.record.lastMentionedAt ?? 0))
    || (a.record.at - b.record.at)
    || a.record.id.localeCompare(b.record.id))

  const liveRows = ranked.filter(row => row.record.archivedAt === undefined)
  const pickedIds = new Set(liveRows.slice(0, Math.max(0, slots)).map(row => row.record.id))
  const picked = (row: { record: AffectiveRecord }): boolean => pickedIds.has(row.record.id)
  const liveCount = liveRows.length
  const overBy = Math.max(0, liveCount - POLICY.pinnedCap)
  const archiveIds = new Set(archiveOrder.slice(0, overBy).map(row => row.record.id))

  // 打标而不是移除：调用方整体替换 nextPool，一条都不会丢。
  const nextPool = ranked.map(row => {
    const seen = picked(row)
    const base = seen ? markRevealed(row.record, now) : row.record
    return archiveIds.has(row.record.id) ? { ...base, archivedAt: now } : base
  })
  const chosen = nextPool.filter(record => pickedIds.has(record.id))
  const archived = nextPool.filter(record => archiveIds.has(record.id))
  /**
   * 告警口径用 `some` 而不是 `every`：
   * 归档 [0.95, 0.95, 0.5] 时 `every` 为 false 就漏报了——已经有高价值记忆被移出召回。
   * 另外：宽限期让"超限却无可归档"成为合法状态，此时也必须报，而不是静默超限。
   */
  const highValueArchived = archived.some(record => record.importance >= 0.8)
  /**
   * 超载量必须**扣掉本轮已归档的**。
   * 不扣的话，归档成功了 3 条仍然报 overCapacity=3，
   * 于是每轮都报警——告警变噪音，真正卡在宽限期的那种反而被淹没。
   */
  const overCapacity = Math.max(0, liveCount - archiveIds.size - POLICY.pinnedCap)
  const capacityPressure = highValueArchived || overCapacity > 0
  return { chosen, nextPool, archived, capacityPressure, overCapacity }
}

/**
 * 淘汰一轮：**唯一**决定"谁该消失"的地方。
 *
 * 这里是 `isImmortal()` 唯一被调用的位置——它不是一个方便的函数，
 * 是淘汰链路上的闸门；离开这里，`pinned` 就只是口号。
 * @param pool - 全库记录。
 * @param now - 判定时刻（可注入）。
 * @returns 保留下来的记录与被淘汰的 id。
 */
export function decay(
  pool: readonly AffectiveRecord[],
  now: number,
): { kept: AffectiveRecord[]; dropped: string[] } {
  const kept: AffectiveRecord[] = []
  const dropped: string[] = []
  for (const record of pool) {
    /**
     * 产品决策 **A**：归档 = 冷藏，不是遗忘。
     *
     * 归档区的承诺是"仍可找回"，那就不能被 `decay` 删掉；
     * 否则文案说着可找回，28 天后却查无此条。
     */
    if (record.archivedAt !== undefined) { kept.push(record); continue }
    if (isImmortal(record)) { kept.push(record); continue }
    const halfLife = POLICY.halfLifeDays[record.kind]
    const ageDays = (now - record.at) / DAY
    // 半衰期 4 倍以上即视为沉底（freshness < 0.0625），与 keep 阈值一致。
    if (ageDays > halfLife * 4) dropped.push(record.id)
    else kept.push(record)
  }
  return { kept, dropped }
}

/** 旧记录迁移：`lastRevealedAt` 缺失时按**创建时间**初始化，而不是 0。 */
export function migrateRecord(input: AffectiveRecord): AffectiveRecord {
  // 按 0 初始化的话，300 条旧记忆会永远排在前面，新记忆要 100 轮才轮到——会被饿死。
  const record = normalizeAffect(input)
  const revealed = record.lastRevealedAt ?? record.at
  const mentioned = record.lastMentionedAt ?? 0
  return { ...record, lastRevealedAt: revealed, lastMentionedAt: mentioned }
}

/**
 * 消费方的最终重排：算分、写回 `parts`、按 `limit` 截断。
 *
 * **为什么必须有它**：provider 的 `score` 里没有 affect，
 * 一条"甜蜜记忆"可能在旧公式里排第 11 —— `limit=10` 时它进不了候选集，
 * 消费方再准也救不回来。所以契约要求 provider 返回 `limit × 3` 的粗筛候选
 * （见 `mem-provider` 的 `RecallQuery.limit` 注释），这里才是最终裁决定点。
 * @param hits - provider 返回的粗筛候选（每条至少带 similarity 与记录本体）。
 * @param currentPad - **掌柜自己的**情绪：自己的心情触发自己的记忆。
 * @param now - 判定时刻（可注入）。
 * @param limit - 最终条数（不是 provider 返回条数）。
 * @returns 已排序、已截断、且**每条都带 parts** 的结果。
 *
 * **`score` 的语义在这里变化**：进入本函数前它是 provider 的内部排序键，
 * 返回时它已被**最终分覆盖**；provider 的原始值另存为 `providerScore`，
 * 一个字段两种语义是下一个人的坑。
 */
export function finalizeHits<T extends { readonly similarity: number } & AffectiveRecordLike>(
  hits: readonly T[],
  currentPad: Pad | undefined,
  now: number,
  limit: number,
): ReadonlyArray<T & { readonly score: number; readonly parts: ScoreParts }> {
  const scored = hits.map(hit => {
    const { parts, score } = scoreAffect(hit, hit.similarity, now, currentPad)
    // 保留 provider 的原始排序键，别让它在覆盖中消失。
    const providerScore = (hit as { score?: number }).score
    return { ...hit, parts, score, ...providerScore === undefined ? {} : { providerScore } }
  })
  scored.sort((a, b) => b.score - a.score)
  const out = scored.slice(0, Math.max(0, limit))
  // provider 的 parts 是可选的，但到了这里必须条条都有——否则又回到"只给总分"。
  for (const hit of out) {
    if (hit.parts === undefined || typeof hit.parts.affect !== 'number') {
      throw new Error(`finalizeHits: hit ${hit.id} is missing parts`)
    }
  }
  return out
}

/** `finalizeHits` 需要的最小记录形状（与 provider 的 RecallHit 结构兼容）。 */
export interface AffectiveRecordLike extends AffectiveRecord {
  readonly similarity: number
}

/** 可召回集合：剔除已归档（仍在库里，只是默认不召回）。 */
export function recallable(pool: readonly AffectiveRecord[]): AffectiveRecord[] {
  return pool.filter(record => record.archivedAt === undefined)
}

/**
 * 从归档区捞回一条（用户主动要看时用）。
 *
 * 两处必须与其它函数一致：
 * 1. `now` 是**参数**，不读 `Date.now()`——否则这条行为在测试里不可复现；
 * 2. 同时更新 `lastMentionedAt`：用户点"找回"就是一次提及，否则它仍是
 *    "最久未被提及"的那条，下一次容量压力时立刻又被归档（死循环）。
 * @param record - 被归档的记录。
 * @param now - 操作时刻（可注入）。
 * @returns 已恢复召回的记录。
 */
export function restore(record: AffectiveRecord, now: number): AffectiveRecord {
  if (record.archivedAt === undefined) return record
  const { archivedAt: _dropped, ...rest } = record
  return { ...rest, lastRevealedAt: now, lastMentionedAt: now }
}

/** 命中后回写时间戳；返回新记录，不改入参。 */
export function markRevealed(record: AffectiveRecord, now: number): AffectiveRecord {
  return { ...record, lastRevealedAt: now, recallCount: (record.recallCount ?? 0) + 1 }
}
