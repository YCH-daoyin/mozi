/**
 * 召回流程：把"迁移 → 取情绪 → 粗筛 → 终筛"顺序固定在一处。
 *
 * 顺序错一步就会出问题，而且都是静默的：
 * - 不先 `migrateRecord`：旧记录 `lastRevealedAt` 是 undefined，排序会当成
 *   "最久未召回"，一上线全被优先召回、把新记忆挤掉；
 * - 不给 PAD：`parts.affect` 恒为 0，情感召回退化成普通召回；
 * - 不按 3× 粗筛：provider 的乘法公式会先把情感记忆截掉，重排救不回来。
 *
 * **这里没有 `stimulate`**：PAD 只来自真实状态，查不到就用基线并如实标 0。
 * 测试会扫描本文件：只要出现 stimulate 的**调用**就视为把测试逻辑混进生产。
 *
 * @module dsh-plugin-ui-copilot/recall-flow
 */

import { finalizeHits, migrateRecord, PAD_BASELINE } from './affective.js'
import type { AffectiveRecord, Pad, ScoreParts } from './affective.js'

/** 流程对 provider 的最小要求（结构注入，测试时用假 provider）。 */
export interface RecallProviderLike {
  recall(query: {
    readonly tenantId: string
    readonly userHandle: string
    readonly entityId?: string
    readonly text: string
    readonly now: number
    readonly limit?: number
    readonly currentPad?: Pad
  }): Promise<ReadonlyArray<AffectiveRecord & { readonly similarity: number }>>
}

/** 一次召回的结果与它的来源标注。 */
export interface RecallFlowResult {
  readonly hits: ReadonlyArray<AffectiveRecord & {
    readonly similarity: number
    readonly score: number
    readonly parts: ScoreParts
  }>
  /** PAD 从哪来：`persona` 是真实状态，`baseline` 是兜底（此时 affect 恒 0）。 */
  readonly padSource: 'persona' | 'baseline'
  /** provider 粗筛返回的条数（排查"是不是又被截断了"）。 */
  readonly coarseCount: number
}

/**
 * 跑一次完整召回。
 * @param options.provider - 记忆提供方。
 * @param options.query - 租户、用户、文本。
 * @param options.pad - 当前情绪；undefined 表示用基线。
 * @param options.now - 判定时刻（可注入）。
 * @param options.limit - **最终**条数；provider 会拿到 3 倍粗筛。
 * @returns 已排序、已截断、每条都带 `parts` 的结果。
 */
export async function runRecallFlow(options: {
  readonly provider: RecallProviderLike
  readonly query: {
    readonly tenantId: string
    readonly userHandle: string
    /** 只查这个实体的记忆。**必填**：漏了就会拿到掌柜的记忆（跨人串台）。 */
    readonly entityId: string
    readonly text: string
  }
  readonly pad: Pad | undefined
  readonly now: number
  readonly limit: number
}): Promise<RecallFlowResult> {
  const finalLimit = Math.max(1, Math.min(50, Math.floor(Number(options.limit) || 0)))
  const coarse = await options.provider.recall({
    ...options.query,
    now: options.now,
    // 粗筛给 3 倍：provider 的乘法公式会先筛一遍，不多给就救不回来。
    limit: finalLimit * 3,
    ...options.pad === undefined ? {} : { currentPad: options.pad },
  })
  // 迁移必须在排序之前：旧记录没有 lastRevealedAt，否则会被当成最久未召回。
  const migrated = coarse.map(hit => ({ ...migrateRecord(hit), similarity: hit.similarity }))
  const hits = finalizeHits(migrated, options.pad ?? PAD_BASELINE, options.now, finalLimit)
  return {
    hits,
    padSource: options.pad === undefined ? 'baseline' : 'persona',
    coarseCount: coarse.length,
  }
}
