/**
 * **记忆召回的影子评测**（2026-12-17，设计 §48 第 0 刀）。
 *
 * 20 道问答（`benchmarks/recall-bench.json`），每题写明「应该被捞到的那条记忆里有的词」；
 * 同一份记忆、同一排序，拿 `RecallConfig` 跑 `rankMemories`（recall.ts 那一套旋钮），
 * 看 expect 关键词有没有出现在前 `limit` 条里 → 命中率。
 *
 * **只读**：不动记忆、不调模型、不碰线上。它是以后「旋钮提案」能不能过的唯一裁判。
 *
 * v0 边界（说清）：相似度用 `similarityOf`（字面 bigram 重合），不是线上 mem-sqlite
 * provider 的 FTS 相似度 + affective.finalizeHits 全链路；这一版只量「recall.ts 这一路」。
 *
 * @module ui-copilot/recall-bench
 */
import { finalizeHits, migrateRecord, PAD_BASELINE } from './affective.js'
import type { AffectiveRecord } from './affective.js'
import { DEFAULT_RECALL, rankMemories, similarityOf } from './recall.js'
import type { RecallConfig } from './recall.js'

export interface RecallBenchCase {
  readonly id: string
  readonly entity: string
  readonly question: string
  readonly expect: readonly string[]
  readonly deny?: readonly string[]
}

export interface RecallBenchRecord {
  readonly id: string
  readonly entity: string
  readonly kind: 'utterance' | 'episode' | 'preference' | 'fact' | 'belief' | 'relation' | 'world'
  readonly text: string
  readonly at: number
  readonly importance: number
}

export interface RecallBenchCaseResult {
  readonly id: string
  readonly hit: boolean
  readonly top: readonly { readonly text: string; readonly score: number }[]
}

export interface RecallBenchResult {
  readonly total: number
  readonly hits: number
  readonly rate: number
  readonly cases: readonly RecallBenchCaseResult[]
}

/** 跑一遍影子评测（纯函数：给题、给记录、给配置）。 */
export function evalRecallBench(input: {
  readonly cases: readonly RecallBenchCase[]
  readonly records: readonly RecallBenchRecord[]
  readonly now: number
  readonly config?: RecallConfig
}): RecallBenchResult {
  const config = input.config ?? DEFAULT_RECALL
  const results: RecallBenchCaseResult[] = []
  for (const c of input.cases) {
    const pool = input.records.filter(r => r.entity === c.entity)
    const candidates = pool.map(r => ({
      id: r.id, kind: r.kind, similarity: similarityOf(c.question, r.text),
      at: r.at, importance: r.importance, text: r.text,
    }))
    const ranked = rankMemories(candidates, { now: input.now, config })
    const top = ranked.map(row => ({ text: row.text ?? '', score: row.score }))
    const found = top.some(row => c.expect.some(word => row.text.includes(word)))
    const denied = (c.deny ?? []).some(word => top.some(row => row.text.includes(word)))
    results.push({ id: c.id, hit: found && !denied, top })
  }
  const hits = results.filter(r => r.hit).length
  return { total: results.length, hits, rate: results.length === 0 ? 0 : hits / results.length, cases: results }
}


/**
 * **线上真路的模拟**（2026-12-17，对齐用）：
 * provider 粗筛（同 mem-sqlite `rankByPolicy` 的算式：gate → similarity × fresh × (boost + importance)，取 limit×3）
 * → `finalizeHits`（affective：0.45·sim + 0.15·fresh + 0.30·affect + 0.10·importance，无 affects 时按其 0）。
 * 跟上面 `evalRecallBench`（recall.ts 那条宫殿回退路径）的口径不同——这一步就是为了让卷子量到线上那份。
 */
export function evalRecallBenchLive(input: {
  readonly cases: readonly RecallBenchCase[]
  readonly records: readonly RecallBenchRecord[]
  readonly now: number
  readonly config?: RecallConfig
}): RecallBenchResult {
  const config = input.config ?? DEFAULT_RECALL
  const results: RecallBenchCaseResult[] = []
  for (const c of input.cases) {
    const pool = input.records.filter(r => r.entity === c.entity)
    // ① provider 粗筛（mem-sqlite rankByPolicy）
    const coarse: Array<RecallBenchRecord & { readonly similarity: number; readonly score: number }> = []
    for (const r of pool) {
      const similarity = similarityOf(c.question, r.text)
      if (!(similarity >= config.gate)) continue
      const ageDays = Math.max(0, (input.now - r.at) / 86_400_000)
      const halfLife = config.halfLifeDays[(r.kind ?? 'episode') as keyof RecallConfig['halfLifeDays']] ?? config.halfLifeDays.episode
      const fresh = Math.exp((-Math.LN2 * ageDays) / halfLife)
      const importance = Math.min(1, Math.max(0, r.importance))
      coarse.push({ ...r, similarity, score: similarity * fresh * (config.importanceBoost + importance) })
    }
    coarse.sort((l, r) => r.score - l.score || r.at - l.at)
    const top3 = coarse.slice(0, config.limit * 3)
    // ② 消费方终筛（affective.finalizeHits）
    const hits = top3.map(h => {
      const kind: AffectiveRecord['kind'] = h.kind === 'fact' || h.kind === 'preference' ? h.kind : 'episode'
      const migrated = migrateRecord({ id: h.id, kind, text: h.text, at: h.at, importance: h.importance })
      return { ...migrated, similarity: h.similarity }
    })
    const final = finalizeHits(hits, PAD_BASELINE, input.now, config.limit)
    const top = final.map(row => ({ text: row.text ?? '', score: row.score }))
    const found = top.some(row => c.expect.some(word => row.text.includes(word)))
    const denied = (c.deny ?? []).some(word => top.some(row => row.text.includes(word)))
    results.push({ id: c.id, hit: found && !denied, top })
  }
  const hits = results.filter(r => r.hit).length
  return { total: results.length, hits, rate: results.length === 0 ? 0 : hits / results.length, cases: results }
}
