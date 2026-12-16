/**
 * `mem-graph` 的 provider 面：把图里的四类样态接到 `MemoryProvider` 契约上。
 *
 * 对应 四种样态 ——
 * `utterance` 原话（原貌）· `belief` 信念 · `relation` 关系 · `world` 见闻。
 * 另外三种（`episode` / `fact` / `preference`）**不是这张图的活**：
 * 那是 `mem-sqlite` / `mem-neural` 的。`remember` 收到它们就当没看见。
 *
 * 一条记录一种样态：原话（`utterance`）不加工，加工过的话是 `belief` / `episode`。
 *
 * @module @mozhi/mem-graph/provider
 */
import { DEFAULT_HALF_LIFE_DAYS, rankByPolicy } from '@mozhi/mem-provider'
import type { MemoryKind, MemoryProvider, MemoryRecord, RecallHit, RecallQuery } from '@mozhi/mem-provider'
import * as graph from './graph.js'
import * as writing from './writing-store.js'
import type { GraphSnapshot } from './graph.js'

/** 这张图管得着的四种样态。 */
export const GRAPH_KINDS: readonly MemoryKind[] = ['utterance', 'belief', 'relation', 'world']

/** 图上没有租户/用户两维（`ns` 就是隔离），统一给一个中性值。 */
const NEUTRAL_TENANT = 'default'
const NEUTRAL_USER = 'default'

/** provider 内部排序用的默认策略（七种半衰期取契约里的那一份）。 */
const DEFAULT_POLICY = {
  halfLifeDays: DEFAULT_HALF_LIFE_DAYS,
  gate: 0.55,
  importanceBoost: 0.5,
} as const

const worldKindOf = (raw: string | undefined): 'can_do' | 'has' | 'is_a' | 'rule' | 'saw' =>
  raw === 'can_do' || raw === 'has' || raw === 'is_a' || raw === 'rule' || raw === 'saw' ? raw : 'saw'

/**
 * `mem-graph` 的 provider：**契约面（`MemoryProvider`）+ 图面（`graph`）**。
 *
 * `graph` 就是图存储那组函数（原话 / 信念 / 关系 / 见闻的具名查询）：
 * 消费方（ui-copilot 的 `companion-graph` 门面）从注册表拿它，而不是自己 import 库。
 */
export interface GraphMemoryProvider extends MemoryProvider {
  readonly graph: typeof graph
  /** 写作通道（PG 档案 + 图真相）：`configureWritingStores` / `openPg` / `openGraph`。 */
  readonly writing: typeof writing
}

/** 把图上读出来的四类样态翻成 `MemoryRecord`（一条一个样态）。 */
export function recordsOf(snap: GraphSnapshot): MemoryRecord[] {
  const out: MemoryRecord[] = []
  for (const row of snap.utterances) {
    out.push({
      id: row.id, tenantId: NEUTRAL_TENANT, userHandle: NEUTRAL_USER, entityId: row.agent,
      kind: 'utterance', text: row.text, at: row.at, importance: 0.5,
      speaker: row.role === 'assistant' ? 'assistant' : 'user',
    })
  }
  for (const row of snap.beliefs) {
    out.push({
      id: row.id, tenantId: NEUTRAL_TENANT, userHandle: NEUTRAL_USER, entityId: row.agent,
      kind: 'belief', text: row.content, at: row.at, importance: 0.5,
      about: row.about, confidence: row.confidence,
      ...(row.active ? {} : { meta: { superseded: 'true' } }),
    })
  }
  for (const row of snap.worlds) {
    out.push({
      id: row.id, tenantId: NEUTRAL_TENANT, userHandle: NEUTRAL_USER, entityId: row.agent,
      kind: 'world', text: row.content, at: row.at, importance: 0.5,
      meta: { worldKind: row.kind },
    })
  }
  for (const row of snap.relations) {
    out.push({
      id: `${row.agent}:relation:${row.who}:${row.at}`,
      tenantId: NEUTRAL_TENANT, userHandle: NEUTRAL_USER, entityId: row.agent,
      kind: 'relation', text: `${row.from} → ${row.to}：${row.why}`, at: row.at, importance: 0.5,
      about: row.who,
      meta: { from: row.from, to: row.to, why: row.why },
    })
  }
  return out
}

/**
 * 建 `mem-graph` 的 provider。
 *
 * 写：按 `kind` 分发到图上那四个写入口（`noteUtterance` / `noteBelief` /
 * `noteRelationEvent` / `noteWorld`）；读：`graphSnapshot()` → `rankByPolicy()`。
 */
export function createGraphProvider(): GraphMemoryProvider {
  const readAll = async (): Promise<MemoryRecord[]> => recordsOf(await graph.graphSnapshot())

  return {
    /** 图面：具名查询（门面/诊断用）。与上面的契约动词是同一套实现。 */
    graph,
    /** 写作面：PG 档案 + 图真值的通道。 */
    writing,

    manifest: {
      name: 'mem-graph',
      version: '0.1.0',
      capabilities: { associative: true, graph: true, vector: true, durable: true },
    },

    async remember(record: MemoryRecord): Promise<void> {
      switch (record.kind) {
        case 'utterance': {
          /** 提到了谁/什么（精确匹配的结果，不是猜的）：`meta.mentions` 逗号分隔，最多 8 个。 */
          const mentions = (record.meta?.['mentions'] ?? '')
            .split(',').map(name => name.trim()).filter(name => name !== '').slice(0, 8)
          await graph.noteUtterance(
            record.entityId,
            record.speaker === 'assistant' ? 'assistant' : 'user',
            record.text,
            record.at,
            mentions,
          )
          return
        }
        case 'belief':
          await graph.noteBelief(record.entityId, record.about ?? '', record.text, record.confidence ?? 0.7, record.at)
          return
        case 'world':
          await graph.noteWorld(record.entityId, record.text, worldKindOf(record.meta?.['worldKind']), record.at)
          return
        case 'relation':
          await graph.noteRelationEvent(
            record.entityId,
            record.about ?? '',
            record.meta?.['from'] ?? 'unknown',
            record.meta?.['to'] ?? 'unknown',
            record.meta?.['why'] ?? record.text,
            record.at,
          )
          return
        default:
          /** episode / fact / preference：不是这张图的活。 */
          return
      }
    },

    async recall(query: RecallQuery): Promise<RecallHit[]> {
      const kinds = query.kinds ?? GRAPH_KINDS
      const rows = (await readAll()).filter(record => record.entityId === query.entityId && kinds.includes(record.kind))
      return rankByPolicy(rows, {
        text: query.text,
        now: query.now,
        policy: DEFAULT_POLICY,
        limit: (query.limit ?? 5) * 3,
        kinds,
      })
    },

    async decay(): Promise<{ readonly pruned: number }> {
      return { pruned: 0 }
    },

    async remove(id: string, scope: { readonly tenantId: string; readonly userHandle: string }): Promise<boolean> {
      /** 图上没有租户/用户两维；不在这两维上假装能鉴权（只认中性值）。 */
      if (scope.tenantId !== NEUTRAL_TENANT || scope.userHandle !== NEUTRAL_USER) return false
      return graph.removeGraphRecord(id)
    },

    async forget(tenantId: string, userHandle: string): Promise<number> {
      if (tenantId !== NEUTRAL_TENANT || userHandle !== NEUTRAL_USER) return 0
      return graph.forgetGraphAll()
    },

    async stats(): Promise<{ readonly records: number }> {
      return { records: (await readAll()).length }
    },

    async snapshot(): Promise<readonly MemoryRecord[]> {
      return readAll()
    },
  }
}
