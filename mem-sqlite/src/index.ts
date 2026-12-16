/**
 * `@mozhi/mem-sqlite` — the light provider, and the shopkeeper's default.
 *
 * Exact records, half-life ageing, lexical relatedness. No encoder, no matrix: the
 * claim this provider makes is **"what it says, it remembers exactly"** — which is the
 * right claim for a shopkeeper who must not invent what a boss said.
 *
 * Storage is injected, not imported. That keeps the package honest about being a
 * *provider* rather than a database: the host passes a key-value store (DSH's
 * `storageDomain`, a plain `Map` in tests, or a SQLite-backed adapter), and this file
 * only decides what a memory is and how it ages.
 *
 * @module @mozhi/mem-sqlite
 */

import { isImmortalMemory, rankByPolicy } from '@mozhi/mem-provider'
import { RawJournal, journalPort } from './provenance.js'
/** 粗筛条数：夹在 [1, 1000]，非法值退化为 1（而不是负数或 NaN）。 */
const coarseLimit = (value: number): number => Math.max(1, Math.min(1_000, Math.floor(Number(value) || 0))) * 3

import type {
  DecayPolicy,
  MemoryProvider,
  MemoryRecord,
  RecallHit,
  RecallQuery,
} from '@mozhi/mem-provider'

/** The minimum a backing store has to offer. Async on purpose: a real one hits disk. */
export interface RecordStore {
  get(key: string): Promise<MemoryRecord | undefined> | MemoryRecord | undefined
  set(key: string, value: MemoryRecord): Promise<void> | void
  delete(key: string): Promise<boolean> | boolean
  /** Snapshot of every record this store holds. */
  all(): Promise<readonly MemoryRecord[]> | readonly MemoryRecord[]
}

/** An in-memory store; also the reference implementation for adapters. */
export class MemoryStore implements RecordStore {
  private readonly rows = new Map<string, MemoryRecord>()

  get(key: string): MemoryRecord | undefined {
    return this.rows.get(key)
  }

  set(key: string, value: MemoryRecord): void {
    this.rows.set(key, value)
  }

  delete(key: string): boolean {
    return this.rows.delete(key)
  }

  all(): readonly MemoryRecord[] {
    return [...this.rows.values()]
  }
}

/** Tunables of the light provider. */
export { FileStore } from './file-store.js'

export interface SqliteProviderConfig {
  /**
   * 原话层（两段记忆的第一段）的存储。
   *
   * 不给时纯内存：结论落盘而原话不落盘，是更糟的一种谎——所以插件必须给路径。
   */
  readonly journal?: RawJournal | undefined
  readonly policy?: DecayPolicy | undefined
  /**
   * Below this importance **and** older than `pruneAgeDays`, a record is dropped by
   * `decay()`. Deliberately two conditions: a trivial thing said a minute ago is still
   * worth keeping until it ages.
   */
  readonly pruneImportance?: number | undefined
  /** @deprecated 旧名；语义是存储层物理清理，不是人格遗忘。用 `storagePruneDays`。 */
  readonly pruneAgeDays?: number | undefined
  /** 存储层物理清理阈值（天）。**不是遗忘**——遗忘由 `affective.decay` 决定。 */
  readonly storagePruneDays?: number | undefined
  /** Default page size for `recall`. */
  readonly limit?: number | undefined
}

/** What the shopkeeper starts with: episodes fade fast, facts almost never. */
export const DEFAULT_POLICY: DecayPolicy = {
  halfLifeDays: {
    utterance: 3650, episode: 7, fact: 365, preference: 90,
    belief: 180, relation: 365, world: 730,
  },
  gate: 0.55,
  importanceBoost: 0.5,
}

/** Build the provider. */
export function createSqliteProvider(
  store: RecordStore = new MemoryStore(),
  config: SqliteProviderConfig = {},
): MemoryProvider {
  const policy = config.policy ?? DEFAULT_POLICY
  const limit = config.limit ?? 5

  const base: MemoryProvider = {
    manifest: {
      name: 'mem-sqlite',
      version: '0.1.0',
      capabilities: { associative: false, graph: false, vector: false, durable: true },
    },

    async remember(record) {
      await store.set(record.id, record)
    },

    async recall(query: RecallQuery): Promise<RecallHit[]> {
      const all = await store.all()
      /**
       * 三键过滤，**包含实体**。
       * 旧记录没有 `entityId` 时按 `shopkeeper` 兜底（历史记忆都属于掌柜）——
       * 宁可把老数据归给掌柜，也不让它跨实体泄漏。
       */
      // 未指定实体时按 shopkeeper 处理：老调用方还能用，但绝不会跨实体泄漏。
      const wantEntity = query.entityId ?? 'shopkeeper'
      // 归档记录不参与默认召回（与契约、与 mem-core 一致）
      const recallable = all.filter(row => (row as { archivedAt?: number }).archivedAt === undefined)
      const mine = recallable.filter(row =>
        row.tenantId === query.tenantId
        && row.userHandle === query.userHandle
        && (row.entityId ?? 'shopkeeper') === wantEntity)
      return rankByPolicy(mine, {
        text: query.text,
        now: query.now,
        policy,
        /**
         * 粗筛：最终条数 × 3。终筛在消费方（finalizeHits）完成，多给候选才不会漏。
         * 必须夹住范围：`-1` 会让 slice 变"去掉最后 3 条"，`NaN` 会静默返回空数组，
         * 上限 1000 是防调用方传 1e9 拉全库。
         */
        limit: coarseLimit(query.limit ?? limit),
        ...query.kinds === undefined ? {} : { kinds: query.kinds },
      })
    },

    async decay(now) {
      /**
       * R2-A：这里只做**物理清理**（容量/损坏），不做"遗忘"。
       *
       * 人格层的遗忘由 `affective.decay`（4×半衰期）决定，再显式删除落盘。
       * 两套阈值并存会让"28 天沉底"在 sqlite 里变成假话。
       * `pruneAgeDays` 为旧名，保留兼容；新名 `storagePruneDays`。
       */
      const pruneImportance = config.pruneImportance ?? 0.2
      const pruneAgeDays = config.storagePruneDays ?? config.pruneAgeDays ?? 180
      let pruned = 0
      for (const record of await store.all()) {
        const ageDays = (now - record.at) / 86_400_000
        const staleEnough = ageDays > pruneAgeDays
        const trivial = record.importance < pruneImportance
        // Facts are never pruned for being old: "where the plant is" does not expire,
        // it gets corrected.
        // 情感/钉住/归档的记录不淘汰：provider 也不能替消费方"遗忘"。
        const archived = (record as { archivedAt?: number }).archivedAt !== undefined
        const prunable = record.kind !== 'fact' && !archived && !isImmortalMemory(record)
        if (prunable && staleEnough && trivial) {
          await store.delete(record.id)
          pruned += 1
        }
      }
      return { pruned }
    },

    async remove(id, scope) {
      const existing = await store.get(id)
      // 归属不符与不存在一律 false：不让调用方靠返回值区分"无权"和"没有"。
      if (existing === undefined) return false
      if (existing.tenantId !== scope.tenantId || existing.userHandle !== scope.userHandle) return false
      return store.delete(id)
    },

    async forget(tenantId, userHandle) {
      let removed = 0
      for (const record of await store.all()) {
        if (record.tenantId !== tenantId || record.userHandle !== userHandle) continue
        if (await store.delete(record.id)) removed += 1
      }
      return removed
    },

    async stats() {
      return { records: (await store.all()).length }
    },

    async snapshot() {
      return await store.all()
    },
  }

  const journal = config.journal ?? new RawJournal()
  const removeRecord = base.remove.bind(base)
  const eraseAll = base.forget.bind(base)

  /**
   * 两段记忆：`remember` 带 `sourceEventId` 时顺手挂上链接，`forget` 连原话一起擦。
   *
   * 包一层而不是改内部：`remove` 是**忘掉一件事**（结论走，原话由 `forget` 决定），
   * `revoke` 是**提炼错了**（结论走，原话留）。两者走不同的门，才不会互相误伤。
   */
  return {
    ...base,
    async remember(record) {
      await base.remember(record)
      if (record.sourceEventId !== undefined) await journal.link(record.id, record.sourceEventId)
    },
    async forget(tenantId, userHandle) {
      const removed = await eraseAll(tenantId, userHandle)
      await journal.erase(tenantId, userHandle)
      return removed
    },
    provenance: journalPort(journal, (memoryId, scope) => removeRecord(memoryId, scope)),
  }
}
