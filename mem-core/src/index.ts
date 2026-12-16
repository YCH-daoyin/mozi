/**
 * 记忆核心（dev / single 档实现）。
 *
 * 一个 SQLite 文件承载四种索引：
 *   ① `memories`      事实库（唯一真相）
 *   ② `memories_fts`  全文索引（中文用**自建 bigram**，见 `bigrams()`）
 *   ③ `edges`         关系边（强度取均值、次数累加）
 *   ④ `working`       工作记忆（带 ttl，供上下文装配）
 *
 * 企业档把 ② 换成 Chroma/Qdrant、③ 换成 Neo4j 时，只换适配器，不动这里的召回逻辑。
 *
 * 隔离：所有查询强制 `tenant × user × entity` 三键；`entityId` 是 agent 隔离的维度。
 *
 * @module @mozhi/mem-core
 */
import { DatabaseSync } from 'node:sqlite'

import type {
  ProvenancePort,
  RawEvent,
  DecayPolicy,
  GraphIndex,
  IndexFilter,
  MemoryEdge,
  MemoryProvider,
  MemoryRecord,
  RecallHit,
  RecallQuery,
  VectorIndex,
} from '@mozhi/mem-provider'

/** 向量化端口（召回层只依赖它；实现可以是 bge-m3 / 别的 embedding 服务）。 */
export interface EmbedderLike {
  embed(texts: readonly string[]): Promise<Float32Array[]>
}

/** `openCore` 的可选企业件：给了就把向量那一路接上。 */
export interface CoreOptions {
  readonly embedder?: EmbedderLike | undefined
  readonly vector?: VectorIndex | undefined
}

/** 默认衰减策略（与 affective.POLICY 同源；provider 只管存与回，阈值由上层裁决）。 */
export const CORE_POLICY: DecayPolicy = {
  halfLifeDays: {
    utterance: 3650, episode: 7, preference: 90, fact: 365,
    belief: 180, relation: 365, world: 730, affect: Infinity,
  },
  gate: 0.0,
  importanceBoost: 0.5,
}

/**
 * 中文/英文统一切词：中文按二元组，英文按词。
 *
 * 为什么自己做：FTS5 的 unicode61 把整串中文当一个词，trigram 又要求 ≥3 字，
 * 「产线」这种两字词两头都查不到。二元组落库 + 二元组查询，两种长度都能命中。
 * @param text - 原文。
 * @returns 空格分隔的索引词。
 */
export function bigrams(text: string): string {
  const out: string[] = []
  const cleaned = text.replace(/[^\u4e00-\u9fffA-Za-z0-9]+/g, ' ').trim()
  for (const run of cleaned.split(/\s+/)) {
    if (run === '') continue
    if (/^[A-Za-z0-9]+$/.test(run)) { out.push(run.toLowerCase()); continue }
    for (let index = 0; index + 1 < run.length; index += 1) out.push(run.slice(index, index + 2))
    if (run.length === 1) out.push(run)
  }
  return out.join(' ')
}

/** FTS5 查询串：每个二元组精确匹配，OR 连接。 */
export function ftsQuery(text: string): string {
  const parts = bigrams(text).split(' ').filter(Boolean)
  if (parts.length === 0) return ''
  return parts.map(part => `"${part}"`).join(' OR ')
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS memories (
  id TEXT PRIMARY KEY,
  tenant TEXT NOT NULL,
  user TEXT NOT NULL,
  entity TEXT NOT NULL,
  kind TEXT NOT NULL,
  text TEXT NOT NULL,
  at INTEGER NOT NULL,
  importance REAL NOT NULL,
  importance_initial REAL NOT NULL,
  access_count INTEGER NOT NULL DEFAULT 0,
  pinned INTEGER NOT NULL DEFAULT 0,
  archived_at INTEGER,
  last_revealed_at INTEGER,
  last_mentioned_at INTEGER,
  affect_json TEXT,
  meta_json TEXT,
  source_event_id TEXT
);
CREATE INDEX IF NOT EXISTS memories_scope ON memories(tenant, user, entity, kind);
CREATE VIRTUAL TABLE IF NOT EXISTS memories_fts USING fts5(id UNINDEXED, body, tokenize='unicode61');
CREATE TABLE IF NOT EXISTS raw_events (
  id TEXT PRIMARY KEY,
  tenant TEXT NOT NULL,
  "user" TEXT NOT NULL,
  entity TEXT NOT NULL,
  text TEXT NOT NULL,
  at INTEGER NOT NULL,
  role TEXT NOT NULL,
  emotion_json TEXT
);
CREATE INDEX IF NOT EXISTS raw_events_scope ON raw_events(tenant, "user", entity, at);

CREATE TABLE IF NOT EXISTS edges (
  tenant TEXT NOT NULL,
  user TEXT NOT NULL,
  entity TEXT NOT NULL,
  subject_type TEXT NOT NULL,
  subject_id TEXT NOT NULL,
  predicate TEXT NOT NULL,
  object_type TEXT NOT NULL,
  object_id TEXT NOT NULL,
  intensity REAL NOT NULL,
  count INTEGER NOT NULL,
  first_seen INTEGER NOT NULL,
  last_seen INTEGER NOT NULL,
  source_event_id TEXT,
  PRIMARY KEY (tenant, user, entity, subject_type, subject_id, predicate, object_type, object_id)
);
CREATE TABLE IF NOT EXISTS working (
  id TEXT PRIMARY KEY,
  tenant TEXT NOT NULL,
  user TEXT NOT NULL,
  entity TEXT NOT NULL,
  seq INTEGER NOT NULL,
  role TEXT NOT NULL,
  text TEXT NOT NULL,
  at INTEGER NOT NULL,
  ttl_ms INTEGER NOT NULL,
  importance REAL NOT NULL DEFAULT 0.5
);
CREATE INDEX IF NOT EXISTS working_scope ON working(tenant, user, entity, seq);
`

interface Row {
  id: string; tenant: string; user: string; entity: string; kind: string; text: string
  at: number; importance: number; importance_initial: number; access_count: number
  pinned: number; archived_at: number | null; last_revealed_at: number | null
  last_mentioned_at: number | null; affect_json: string | null; meta_json: string | null
  source_event_id: string | null
}

type EdgeRow = {
  tenant: string; user: string; entity: string
  subject_type: string; subject_id: string; predicate: string
  object_type: string; object_id: string; intensity: number; count: number
  first_seen: number; last_seen: number; source_event_id: string | null
}

const toEdge = (row: EdgeRow): MemoryEdge => ({
  tenantId: row.tenant, userHandle: row.user, entityId: row.entity,
  subject: { type: row.subject_type as MemoryEdge['subject']['type'], id: row.subject_id },
  predicate: row.predicate,
  object: { type: row.object_type as MemoryEdge['object']['type'], id: row.object_id },
  intensity: row.intensity, count: row.count,
  firstSeen: row.first_seen, lastSeen: row.last_seen,
  ...row.source_event_id === null ? {} : { sourceEventId: row.source_event_id },
})

const toRecord = (row: Row): MemoryRecord => ({
  id: row.id,
  tenantId: row.tenant,
  userHandle: row.user,
  entityId: row.entity,
  kind: row.kind as MemoryRecord['kind'],
  text: row.text,
  at: row.at,
  importance: row.importance,
  ...row.archived_at === null ? {} : { archivedAt: row.archived_at },
  ...row.last_revealed_at === null ? {} : { lastRevealedAt: row.last_revealed_at },
  ...row.last_mentioned_at === null ? {} : { lastMentionedAt: row.last_mentioned_at },
  ...row.affect_json === null ? {} : { affect: JSON.parse(row.affect_json) },
  ...row.meta_json === null ? {} : { meta: JSON.parse(row.meta_json) },
  ...row.source_event_id === null ? {} : { sourceEventId: row.source_event_id },
})

/**
 * 打开记忆核心。
 * @param path - SQLite 文件路径；`:memory:` 用于测试。
 * @returns provider + 图端口 + 工作记忆端口。
 */
/** 原话表的一行。 */
interface RawRow {
  id: string; tenant: string; user: string; entity: string
  text: string; at: number; role: string; emotion_json: string | null
}

const rawOf = (row: RawRow): RawEvent => ({
  id: row.id, tenantId: row.tenant, userHandle: row.user, entityId: row.entity,
  text: row.text, at: row.at, role: row.role as RawEvent['role'],
  ...row.emotion_json === null ? {} : { emotion: JSON.parse(row.emotion_json) as unknown },
})

export function openCore(path: string, options: CoreOptions = {}): MemoryProvider & {
  readonly graph: GraphIndex
  /** 原话层：记一句原话，永不改写。 */
  provenance: ProvenancePort
  readonly working: {
    append(entry: { tenantId: string; userHandle: string; entityId: string; role: string; text: string; at: number; ttlMs: number }): void
    recent(filter: IndexFilter, at: number, limit?: number): Array<{ id: string; role: string; text: string; at: number }>
    prune(at: number): number
  }
} {
  const db = new DatabaseSync(path)
  db.exec('PRAGMA journal_mode = WAL')
  db.exec(SCHEMA)

  const insertMemory = db.prepare(`INSERT INTO memories
    (id, tenant, user, entity, kind, text, at, importance, importance_initial, access_count, pinned, archived_at, last_revealed_at, last_mentioned_at, affect_json, meta_json, source_event_id)
    VALUES (?,?,?,?,?,?,?,?,?,0,?,?,?,?,?,?,?)
    ON CONFLICT(id) DO UPDATE SET text=excluded.text, importance=excluded.importance, affect_json=excluded.affect_json, meta_json=excluded.meta_json, archived_at=excluded.archived_at`)
  const insertFts = db.prepare('INSERT INTO memories_fts (id, body) VALUES (?, ?)')
  const deleteFts = db.prepare('DELETE FROM memories_fts WHERE id = ?')

  const provider: MemoryProvider = {
    manifest: {
      name: 'mem-core',
      version: '0.1.0',
      capabilities: { associative: false, graph: true, vector: false, durable: true },
    },

    async remember(record) {
      insertMemory.run(
        record.id, record.tenantId, record.userHandle, record.entityId, record.kind, record.text,
        record.at, record.importance, record.importance,
        record.affect?.pinned === true ? 1 : 0,
        record.archivedAt ?? null, record.lastRevealedAt ?? null, record.lastMentionedAt ?? null,
        record.affect === undefined ? null : JSON.stringify(record.affect),
        record.meta === undefined ? null : JSON.stringify(record.meta),
        record.sourceEventId ?? null,
      )
      deleteFts.run(record.id)
      insertFts.run(record.id, bigrams(record.text))
      // 有向量化器与向量索引时，顺手把语义那一路也写上（失败不阻断落库，但要留痕）
      if (options.embedder !== undefined && options.vector !== undefined) {
        try {
          const [vector] = await options.embedder.embed([record.text])
          if (vector !== undefined) {
            await options.vector.upsert(record.id, vector, {
              tenantId: record.tenantId, userHandle: record.userHandle, entityId: record.entityId, kind: record.kind,
            })
          }
        } catch (error) {
          console.log(`[mem-core] embed skipped for ${record.id}: ${String((error as Error)?.message ?? error).slice(0, 120)}`)
        }
      }
    },

    async recall(query: RecallQuery): Promise<RecallHit[]> {
      const limit = Math.max(1, Math.min(1000, Math.floor(Number(query.limit ?? 5) || 0)))
      const scope = [query.tenantId, query.userHandle, query.entityId]
      /** 词面命中（走全文索引）；**与向量命中分开记**，否则字面 0.8 的地板会盖掉语义排序。 */
      const ftsMatched = new Set<string>()
      /** 向量那一路的分数（id → 相似度）。 */
      const vectorScore = new Map<string, number>()
      /** 候选集：两路命中的并集。 */
      const candidateIds = new Set<string>()
      const q = ftsQuery(query.text)
      if (q !== '') {
        for (const row of db.prepare('SELECT id FROM memories_fts WHERE memories_fts MATCH ? LIMIT 500').all(q) as unknown as Array<{ id: string }>) {
          ftsMatched.add(row.id)
          candidateIds.add(row.id)
        }
      }
      if (options.embedder !== undefined && options.vector !== undefined) {
        try {
          const [vector] = await options.embedder.embed([query.text])
          if (vector !== undefined) {
            const hits = await options.vector.search(vector, Math.max(limit * 2, 10), {
              tenantId: query.tenantId, userHandle: query.userHandle, entityId: query.entityId,
              ...query.kinds === undefined ? {} : { kinds: query.kinds },
            })
            for (const hit of hits) {
              vectorScore.set(hit.id, hit.score)
              candidateIds.add(hit.id)
            }
          }
        } catch (error) {
          console.log(`[mem-core] vector search skipped: ${String((error as Error)?.message ?? error).slice(0, 120)}`)
        }
      }
      // 全文没命中就退化为范围扫描（宁可慢，不可漏——调用方可据此判断索引是否健康）
      const rows = (candidateIds.size > 0
        ? db.prepare(`SELECT * FROM memories WHERE tenant=? AND user=? AND entity=? AND id IN (${[...candidateIds].map(() => '?').join(',') || "''"})`).all(...scope, ...candidateIds)
        : db.prepare('SELECT * FROM memories WHERE tenant=? AND user=? AND entity=?').all(...scope)) as unknown as Row[]

      const now = query.now
      const hits: RecallHit[] = []
      for (const row of rows) {
        if (row.archived_at !== null) continue
        if (query.kinds !== undefined && !query.kinds.includes(row.kind as MemoryRecord['kind'])) continue
        const halfLife = CORE_POLICY.halfLifeDays[row.kind as MemoryRecord['kind']] ?? 7
        const immortal = row.pinned === 1 || row.kind === 'affect'
        const ageDays = Math.max(0, (now - row.at) / 86_400_000)
        const fresh = immortal ? 1 : Math.exp(-ageDays / halfLife)
        const importance = Math.min(1, Math.max(0, row.importance))
        /**
         * 相似度取两路**各自的**最好值：词面命中记 0.8，语义用向量分。
         * 不能把向量命中也当成"词面命中"给 0.8 地板——那会让语义排序失效
         * （实测：两条都进候选后地板把真正相近的那条压下去了）。
         */
        const similarity = Math.max(ftsMatched.has(row.id) ? 0.8 : 0, vectorScore.get(row.id) ?? 0)
        hits.push({
          ...toRecord(row),
          similarity,
          fresh,
          score: similarity * fresh * (CORE_POLICY.importanceBoost + importance),
        })
      }
      hits.sort((left, right) => right.score - left.score || right.at - left.at)
      const top = hits.slice(0, limit)
      // 活权重：被召回一次就 +0.05（上限 1.0），并记下 last_revealed_at
      for (const hit of top) {
        db.prepare('UPDATE memories SET importance = MIN(1.0, importance + 0.05), access_count = access_count + 1, last_revealed_at = ? WHERE id = ?').run(now, hit.id)
      }
      return top
    },

    async decay(now: number) {
      let pruned = 0
      const rows = db.prepare('SELECT * FROM memories').all() as unknown as Row[]
      for (const row of rows) {
        if (row.pinned === 1 || row.kind === 'affect' || row.archived_at !== null) continue
        const halfLife = CORE_POLICY.halfLifeDays[row.kind as MemoryRecord['kind']] ?? 7
        if (!Number.isFinite(halfLife)) continue
        const ageDays = (now - row.at) / 86_400_000
        if (ageDays > halfLife * 4 && row.importance < 0.2) {
          db.prepare('DELETE FROM memories WHERE id = ?').run(row.id)
          deleteFts.run(row.id)
          pruned += 1
        }
      }
      return { pruned }
    },

    async remove(id, scope) {
      const row = db.prepare('SELECT * FROM memories WHERE id = ?').get(id) as unknown as Row | undefined
      if (row === undefined) return false
      if (row.tenant !== scope.tenantId || row.user !== scope.userHandle) return false
      db.prepare('DELETE FROM memories WHERE id = ?').run(id)
      deleteFts.run(id)
      return true
    },

    async forget(tenantId, userHandle) {
      const rows = db.prepare('SELECT id FROM memories WHERE tenant=? AND user=?').all(tenantId, userHandle) as unknown as Array<{ id: string }>
      for (const row of rows) deleteFts.run(row.id)
      db.prepare('DELETE FROM memories WHERE tenant=? AND user=?').run(tenantId, userHandle)
      return rows.length
    },

    async stats() {
      const row = db.prepare('SELECT COUNT(*) AS n FROM memories').get() as unknown as { n: number }
      return { records: row.n }
    },

    async snapshot() {
      return (db.prepare('SELECT * FROM memories').all() as unknown as Row[]).map(toRecord)
    },
  }

  const graph: GraphIndex = {
    async upsertEdge(edge: MemoryEdge) {
      db.prepare(`INSERT INTO edges (tenant,user,entity,subject_type,subject_id,predicate,object_type,object_id,intensity,count,first_seen,last_seen,source_event_id)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)
        ON CONFLICT(tenant,user,entity,subject_type,subject_id,predicate,object_type,object_id)
        DO UPDATE SET intensity = (intensity + excluded.intensity) / 2.0, count = count + 1, last_seen = excluded.last_seen`).run(
        edge.tenantId, edge.userHandle, edge.entityId,
        edge.subject.type, edge.subject.id, edge.predicate, edge.object.type, edge.object.id,
        edge.intensity, edge.count, edge.firstSeen, edge.lastSeen, edge.sourceEventId ?? null,
      )
    },

    async neighbors(node, depth = 1, filter) {
      /**
       * 多跳用**广度优先逐层展开**（不是"本地实现就不支持"）。
       *
       * 为什么不用递归 CTE：CTE 只能定方向，而"邻居"要看无向两侧；
       * BFS 先把当前层节点集拿出来，取与它们相连的边，再滚到下一层——语义直白、可测。
       * 企业档（Neo4j）用变长路径做同一件事，两者跑同一份契约测试。
       */
      const maxDepth = Math.max(1, Math.min(5, Math.floor(depth)))
      const seen = new Set<string>()
      const edges: unknown[] = []
      let frontier = [`${node.type}:${node.id}`]

      for (let step = 0; step < maxDepth && frontier.length > 0; step += 1) {
        const types: string[] = []
        const ids: string[] = []
        for (const key of frontier) {
          const [type, id] = key.split(':')
          types.push(String(type))
          ids.push(String(id))
        }
        const placeholders = ids.map(() => '?').join(',')
        const scopeSql = filter === undefined ? '' : ' AND tenant=? AND user=? AND entity=?'
        const scopeArgs = filter === undefined ? [] : [filter.tenantId, filter.userHandle, filter.entityId]
        const rows = db.prepare(`SELECT * FROM edges
          WHERE ((subject_id IN (${placeholders}) AND subject_type IN (${placeholders}))
              OR (object_id IN (${placeholders}) AND object_type IN (${placeholders})))${scopeSql}`)
          .all(...ids, ...types, ...ids, ...types, ...scopeArgs) as unknown as Array<{
            tenant: string; user: string; entity: string
            subject_type: string; subject_id: string; predicate: string
            object_type: string; object_id: string; intensity: number; count: number
            first_seen: number; last_seen: number; source_event_id: string | null
          }>
        const next = new Set<string>()
        for (const row of rows) {
          const key = `${row.tenant}|${row.user}|${row.entity}|${row.subject_type}|${row.subject_id}|${row.predicate}|${row.object_type}|${row.object_id}`
          if (!seen.has(key)) { seen.add(key); edges.push(toEdge(row)) }
          next.add(`${row.subject_type}:${row.subject_id}`)
          next.add(`${row.object_type}:${row.object_id}`)
        }
        frontier = [...next].filter(key => key !== `${node.type}:${node.id}`)
      }
      return edges as MemoryEdge[]
    },

    /**
     * 命名查询：**注册名字到参数化 SQL**，不接受上层拼字符串。
     *
     * 企业档（Neo4j）把同名查询映射到 Cypher；名字与参数语义保持一致，
     * 于是上层（追问、面板）不需要知道自己跑在哪个图上。
     */
    async query(named: string, params: Readonly<Record<string, unknown>>) {
      const scopeArgs: string[] = [String(params.tenantId), String(params.userHandle), String(params.entityId)]
      switch (named) {
        case 'top_objects': {
          // 某个谓词下，被提到次数最多的对象
          return db.prepare(`SELECT object_type AS type, object_id AS id, SUM(count) AS hits, AVG(intensity) AS intensity
            FROM edges WHERE tenant=? AND user=? AND entity=? AND predicate=?
            GROUP BY object_type, object_id ORDER BY hits DESC LIMIT ?`)
            .all(...scopeArgs, String(params.predicate ?? ''), Number(params.limit ?? 10))
        }
        case 'recent_edges': {
          return db.prepare(`SELECT subject_type, subject_id, predicate, object_type, object_id, intensity, count, last_seen
            FROM edges WHERE tenant=? AND user=? AND entity=? ORDER BY last_seen DESC LIMIT ?`)
            .all(...scopeArgs, Number(params.limit ?? 20))
        }
        default:
          throw new Error(`mem-core query(): 未注册的命名查询 "${named}"（已注册：top_objects / recent_edges）`)
      }
    },
  }

  const working = {
    append(entry: { tenantId: string; userHandle: string; entityId: string; role: string; text: string; at: number; ttlMs: number }) {
      const seq = (db.prepare('SELECT COALESCE(MAX(seq),0) AS s FROM working WHERE tenant=? AND user=? AND entity=?').get(entry.tenantId, entry.userHandle, entry.entityId) as unknown as { s: number }).s + 1
      db.prepare('INSERT INTO working (id,tenant,user,entity,seq,role,text,at,ttl_ms,importance) VALUES (?,?,?,?,?,?,?,?,?,0.5)').run(
        `${entry.entityId}:${seq}`, entry.tenantId, entry.userHandle, entry.entityId, seq, entry.role, entry.text, entry.at, entry.ttlMs,
      )
    },
    recent(filter: IndexFilter, at: number, limit = 20) {
      return db.prepare('SELECT id, role, text, at FROM working WHERE tenant=? AND user=? AND entity=? AND at + ttl_ms >= ? ORDER BY seq DESC LIMIT ?')
        .all(filter.tenantId, filter.userHandle, filter.entityId, at, limit)
        .reverse() as unknown as Array<{ id: string; role: string; text: string; at: number }>
    },
    prune(at: number) {
      const info = db.prepare('DELETE FROM working WHERE at + ttl_ms < ?').run(at)
      return Number(info.changes ?? 0)
    },
  }

  return {
    ...provider,
    graph,
    working,
    /**
     * 原话层（两段记忆的第一段）：记一句原话，**永不删改**。
     *
     * 它是唯一的真相：提炼出的记忆如果错了，靠它查回原文、靠它重来。
     */
    provenance: {
      async recordRaw(event) {
        const id = `raw-${event.entityId}-${event.at.toString(36)}-${Math.random().toString(36).slice(2, 8)}`
        db.prepare('INSERT INTO raw_events (id, tenant, "user", entity, text, at, role, emotion_json) VALUES (?,?,?,?,?,?,?,?)').run(
          id, event.tenantId, event.userHandle, event.entityId, event.text, event.at, event.role,
          event.emotion === undefined ? null : JSON.stringify(event.emotion),
        )
        return id
      },

      async readRaw(id) {
        const row = db.prepare('SELECT id, tenant, "user", entity, text, at, role, emotion_json FROM raw_events WHERE id = ?')
          .get(id) as unknown as RawRow | undefined
        return row === undefined ? undefined : rawOf(row)
      },

      async recentRaw(filter, limit = 20) {
        const rows = db.prepare(`SELECT id, tenant, "user", entity, text, at, role, emotion_json FROM raw_events
          WHERE tenant = ? AND "user" = ? AND entity = ? ORDER BY at DESC LIMIT ?`)
          .all(filter.tenantId, filter.userHandle, filter.entityId, Math.max(1, limit)) as unknown as RawRow[]
        return rows.map(rawOf)
      },

      /** 溯源：这条结论出自哪句话。 */
      async provenanceOf(memoryId) {
        const row = db.prepare(`SELECT r.id, r.tenant, r."user", r.entity, r.text, r.at, r.role, r.emotion_json
          FROM memories m JOIN raw_events r ON r.id = m.source_event_id WHERE m.id = ?`)
          .get(memoryId) as unknown as RawRow | undefined
        return row === undefined ? undefined : rawOf(row)
      },

      /**
       * 撤销一条提炼：删结论、**留原话**。
       *
       * 与 `remove` 的分工：`remove` 是"用户要求忘掉这件事"，`revoke` 是"这条结论错了"。
       */
      async revoke(memoryId, scope) {
        const row = db.prepare('SELECT tenant, "user" FROM memories WHERE id = ?').get(memoryId) as unknown as
          { tenant: string; user: string } | undefined
        // 归属不符与不存在都返回 false：不让调用方靠返回值区分"无权"和"没有"。
        if (row === undefined) return false
        if (row.tenant !== scope.tenantId || row.user !== scope.userHandle) return false
        db.prepare('DELETE FROM memories WHERE id = ?').run(memoryId)
        deleteFts.run(memoryId)
        return true
      },
    },
  }
}
