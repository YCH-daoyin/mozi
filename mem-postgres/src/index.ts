/**
 * 记录层企业档：PostgreSQL。
 *
 * 中文检索用 **pg_trgm**（三元组 GIN 索引）而不是 tsvector：
 * PG 默认全文分词不认识中文词边界，`to_tsvector('simple', ...)` 会把整句当一坨；
 * trigram 走子串相似，两字词也能命中，与本地 bigram 方案同一目标。
 *
 * 语义与本地实现一致：三键过滤、活权重（召回一次 +0.05）、
 * 情感/归档不衰老不淘汰。**跑同一份契约测试**，不过就不算支持企业档。
 *
 * @module @mozhi/mem-postgres
 */
import { Pool } from 'pg'

import type {
  MemoryProvider,
  MemoryRecord,
  RawEvent,
  RawEventInput,
  RecallHit,
  RecallQuery,
} from '@mozhi/mem-provider'

/** 连接参数。 */
export interface PostgresOptions {
  readonly host: string
  readonly port: number
  readonly user: string
  readonly password: string
  readonly database: string
  /** 表名，默认 `memories`。 */
  readonly table?: string
}

const SCHEMA = (table: string): string => `
CREATE EXTENSION IF NOT EXISTS pg_trgm;
CREATE TABLE IF NOT EXISTS ${table} (
  id TEXT PRIMARY KEY,
  tenant TEXT NOT NULL,
  "user" TEXT NOT NULL,
  entity TEXT NOT NULL,
  kind TEXT NOT NULL,
  text TEXT NOT NULL,
  at BIGINT NOT NULL,
  importance DOUBLE PRECISION NOT NULL,
  importance_initial DOUBLE PRECISION NOT NULL,
  access_count INTEGER NOT NULL DEFAULT 0,
  pinned BOOLEAN NOT NULL DEFAULT FALSE,
  archived_at BIGINT,
  last_revealed_at BIGINT,
  last_mentioned_at BIGINT,
  affect_json TEXT,
  meta_json TEXT,
  source_event_id TEXT
);
ALTER TABLE ${table} ADD COLUMN IF NOT EXISTS source_event_id TEXT;

-- 原话层：**永不改写**的那一段（两段记忆的第一段）
CREATE TABLE IF NOT EXISTS ${table}_raw (
  id TEXT PRIMARY KEY,
  tenant TEXT NOT NULL,
  "user" TEXT NOT NULL,
  entity TEXT NOT NULL,
  text TEXT NOT NULL,
  at BIGINT NOT NULL,
  role TEXT NOT NULL,
  emotion_json TEXT
);
CREATE INDEX IF NOT EXISTS ${table}_raw_scope ON ${table}_raw(tenant, "user", entity, at);
CREATE INDEX IF NOT EXISTS ${table}_scope ON ${table}(tenant, "user", entity, kind);
CREATE INDEX IF NOT EXISTS ${table}_trgm ON ${table} USING gin (text gin_trgm_ops);
`

interface Row {
  id: string; tenant: string; user: string; entity: string; kind: string; text: string
  at: string | number; importance: number; access_count: number; pinned: boolean
  archived_at: string | number | null; last_revealed_at: string | number | null
  last_mentioned_at: string | number | null; affect_json: string | null; meta_json: string | null
  source_event_id?: string | null
}

interface RawRow {
  id: string; tenant: string; user: string; entity: string; text: string
  at: string | number; role: string; emotion_json: string | null
}

const toRaw = (row: RawRow): RawEvent => ({
  id: row.id, tenantId: row.tenant, userHandle: row.user, entityId: row.entity,
  text: row.text, at: Number(row.at), role: row.role as RawEvent['role'],
  ...row.emotion_json === null ? {} : { emotion: JSON.parse(row.emotion_json) as unknown },
})

const toRecord = (row: Row): MemoryRecord => ({
  ...row.source_event_id === null || row.source_event_id === undefined ? {} : { sourceEventId: row.source_event_id },
  id: row.id,
  tenantId: row.tenant,
  userHandle: row.user,
  entityId: row.entity,
  kind: row.kind as MemoryRecord['kind'],
  text: row.text,
  at: Number(row.at),
  importance: Number(row.importance),
  ...row.archived_at === null ? {} : { archivedAt: Number(row.archived_at) },
  ...row.last_revealed_at === null ? {} : { lastRevealedAt: Number(row.last_revealed_at) },
  ...row.last_mentioned_at === null ? {} : { lastMentionedAt: Number(row.last_mentioned_at) },
  ...row.affect_json === null ? {} : { affect: JSON.parse(row.affect_json) },
  ...row.meta_json === null ? {} : { meta: JSON.parse(row.meta_json) },
})

const HALF_LIFE: Record<string, number> = { episode: 7, preference: 90, fact: 365, affect: Number.POSITIVE_INFINITY }

/**
 * 打开 PostgreSQL 记忆层。
 * @param options - 连接参数。
 * @returns 实现 `MemoryProvider` 的适配器（初始化表结构后返回）。
 */
export async function openPostgres(options: PostgresOptions): Promise<MemoryProvider> {
  const table = options.table ?? 'memories'
  const pool = new Pool({
    host: options.host, port: options.port, user: options.user, password: options.password, database: options.database,
  })
  await pool.query(SCHEMA(table))

  return {
    manifest: { name: 'mem-postgres', version: '0.1.0', capabilities: { associative: false, graph: false, vector: false, durable: true } },

    async remember(record) {
      await pool.query(`
        INSERT INTO ${table} (id, tenant, "user", entity, kind, text, at, importance, importance_initial, pinned, archived_at, last_revealed_at, last_mentioned_at, affect_json, meta_json, source_event_id)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$8,$9,$10,$11,$12,$13,$14,$15)
        ON CONFLICT (id) DO UPDATE SET text=EXCLUDED.text, importance=EXCLUDED.importance,
          affect_json=EXCLUDED.affect_json, meta_json=EXCLUDED.meta_json, archived_at=EXCLUDED.archived_at,
          source_event_id=EXCLUDED.source_event_id
      `, [
        // 旧记录可能没有 entityId：按 shopkeeper 兜底（与本地实现一致）
        record.id, record.tenantId, record.userHandle, record.entityId ?? 'shopkeeper', record.kind, record.text,
        record.at, record.importance, record.affect?.pinned === true,
        record.archivedAt ?? null, record.lastRevealedAt ?? null, record.lastMentionedAt ?? null,
        record.affect === undefined ? null : JSON.stringify(record.affect),
        record.meta === undefined ? null : JSON.stringify(record.meta),
        record.sourceEventId ?? null,
      ])
    },

    async recall(query: RecallQuery) {
      const limit = Math.max(1, Math.min(1000, Math.floor(Number(query.limit ?? 5) || 0)))
      // 粗筛给 3 倍：最终条数由消费方裁决（与本地实现同一约定）
      const coarse = limit * 3
      const entity = query.entityId ?? 'shopkeeper'
      const kinds = query.kinds === undefined ? null : [...query.kinds]
      // similarity 用 trigram 的 similarity()；两字词也能算，不受分词限制
      const { rows } = await pool.query(`
        SELECT *, similarity(text, $4) AS sim
        FROM ${table}
        WHERE tenant=$1 AND "user"=$2 AND entity=$3
          AND archived_at IS NULL
          AND ($5::text[] IS NULL OR kind = ANY($5::text[]))
        ORDER BY sim DESC, at DESC
        LIMIT $6
      `, [query.tenantId, query.userHandle, entity, query.text, kinds, coarse])

      const hits: RecallHit[] = (rows as unknown as Array<Row & { sim: number }>).map(row => {
        const record = toRecord(row)
        const halfLife = HALF_LIFE[record.kind] ?? 7
        const immortal = row.pinned || record.kind === 'affect'
        const ageDays = Math.max(0, (query.now - record.at) / 86_400_000)
        const fresh = immortal || !Number.isFinite(halfLife) ? 1 : Math.exp(-ageDays / halfLife)
        const similarity = Math.max(0, Math.min(1, Number(row.sim)))
        return {
          ...record,
          similarity,
          fresh,
          score: similarity * fresh * (0.5 + Math.min(1, Math.max(0, record.importance))),
        }
      })

      for (const hit of hits) {
        await pool.query(`UPDATE ${table} SET importance = LEAST(1.0, importance + 0.05), access_count = access_count + 1, last_revealed_at = $2 WHERE id = $1`, [hit.id, query.now])
      }
      return hits
    },

    async decay(now: number) {
      const { rows } = await pool.query(`SELECT * FROM ${table} WHERE pinned = FALSE AND kind <> 'affect' AND archived_at IS NULL`)
      let pruned = 0
      for (const row of rows as unknown as Row[]) {
        const halfLife = HALF_LIFE[row.kind] ?? 7
        if (!Number.isFinite(halfLife)) continue
        const ageDays = (now - Number(row.at)) / 86_400_000
        if (ageDays > halfLife * 4 && Number(row.importance) < 0.2) {
          await pool.query(`DELETE FROM ${table} WHERE id = $1`, [row.id])
          pruned += 1
        }
      }
      return { pruned }
    },

    async remove(id, scope) {
      const { rowCount } = await pool.query(`DELETE FROM ${table} WHERE id=$1 AND tenant=$2 AND "user"=$3`, [id, scope.tenantId, scope.userHandle])
      return (rowCount ?? 0) > 0
    },

    async forget(tenantId, userHandle) {
      const { rowCount } = await pool.query(`DELETE FROM ${table} WHERE tenant=$1 AND "user"=$2`, [tenantId, userHandle])
      // 原话也要一起走：这是"忘掉这个人"，不是"撤销一条提炼"。
      await pool.query(`DELETE FROM ${table}_raw WHERE tenant=$1 AND "user"=$2`, [tenantId, userHandle])
      return rowCount ?? 0
    },

    /**
     * 原话层 + 溯源（企业档）。
     *
     * 与本地实现同一组契约用例：**换引擎不许丢可追责性**。
     */
    provenance: {
      async recordRaw(event: RawEventInput) {
        const id = `raw-${event.entityId}-${event.at.toString(36)}-${Math.random().toString(36).slice(2, 8)}`
        await pool.query(
          `INSERT INTO ${table}_raw (id, tenant, "user", entity, text, at, role, emotion_json)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
          [id, event.tenantId, event.userHandle, event.entityId, event.text, event.at, event.role,
            event.emotion === undefined ? null : JSON.stringify(event.emotion)],
        )
        return id
      },

      async readRaw(id) {
        const { rows } = await pool.query(`SELECT * FROM ${table}_raw WHERE id=$1`, [id])
        const row = rows[0] as unknown as RawRow | undefined
        return row === undefined ? undefined : toRaw(row)
      },

      async recentRaw(filter, limit = 20) {
        const { rows } = await pool.query(
          `SELECT * FROM ${table}_raw WHERE tenant=$1 AND "user"=$2 AND entity=$3 ORDER BY at DESC LIMIT $4`,
          [filter.tenantId, filter.userHandle, filter.entityId, Math.max(1, limit)],
        )
        return (rows as unknown as RawRow[]).map(toRaw)
      },

      async provenanceOf(memoryId) {
        const { rows } = await pool.query(
          `SELECT r.* FROM ${table} m JOIN ${table}_raw r ON r.id = m.source_event_id WHERE m.id=$1`,
          [memoryId],
        )
        const row = rows[0] as unknown as RawRow | undefined
        return row === undefined ? undefined : toRaw(row)
      },

      async revoke(memoryId, scope) {
        // 一条语句里带上归属条件：DELETE 影响 0 行就是"不存在或无权"，两者不区分。
        const { rowCount } = await pool.query(
          `DELETE FROM ${table} WHERE id=$1 AND tenant=$2 AND "user"=$3`,
          [memoryId, scope.tenantId, scope.userHandle],
        )
        return (rowCount ?? 0) > 0
      },
    },

    async stats() {
      const { rows } = await pool.query(`SELECT COUNT(*)::int AS n FROM ${table}`)
      return { records: Number((rows[0] as { n: number }).n) }
    },

    async snapshot() {
      const { rows } = await pool.query(`SELECT * FROM ${table}`)
      return (rows as unknown as Row[]).map(toRecord)
    },
  }
}
