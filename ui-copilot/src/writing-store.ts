/**
 * 司墨的数据通道：PG（名词档案）+ 图（动词真相）+ 向量（像不像）。
 *
 * 为什么单独一层，不直接写在工具里：
 * 工具只该关心"怎么答"，不该关心"凭据放哪儿、连不上怎么办"。
 * 而且**连不上必须说出来**——《接入DSH》§7 定了：不许静默降级。
 *
 * 凭据来源：
 * - `~/.dsh/ui-copilot/pg.env`（600，PG）
 * - `~/.dsh/ui-copilot/neo4j.env`（600，图）
 *
 * 读不到就是 `null`，工具拿 `null` 就返回 degraded，而不是假装查过。
 *
 * @module ui-copilot/writing-store
 */

import { readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

/** 一条查询结果（只取行，不暴露驱动类型）。 */
export type Rows = readonly Readonly<Record<string, unknown>>[]

/** PG 通道。`null` 表示没配好，不是"没有数据"。 */
export interface PgChannel {
  readonly ready: true
  query(sql: string, params?: readonly unknown[]): Promise<Rows>
  close(): Promise<void>
}
export interface PgMissing {
  readonly ready: false
  readonly why: string
}

/** 图通道。 */
export interface GraphChannel {
  readonly ready: true
  run(statement: string, params?: Readonly<Record<string, unknown>>): Promise<Rows>
}
export interface GraphMissing {
  readonly ready: false
  readonly why: string
}

/**
 * profile config 下发的 PG / 图连接参数（2026-12-16 加）。
 *
 * 原来这两样只认 `~/.dsh/ui-copilot/{pg,neo4j}.env` —— 路径按 `homedir()` 写死，
 * host 和数据库不在同一台机器（或容器里没这个 home）就断。
 * 现在 profile config（`ui-copilot.config.stores`）在前，env 文件兜底；空串 = 没配。
 */
export interface WritingStoreConfig {
  readonly pg?: Readonly<Record<string, string>>
  readonly neo4j?: Readonly<Record<string, string>>
}

let injectedPg: Record<string, string> = {}
let injectedNeo4j: Record<string, string> = {}

const cleanEnvRecord = (raw: Readonly<Record<string, string>> | undefined): Record<string, string> => {
  const out: Record<string, string> = {}
  for (const [key, value] of Object.entries(raw ?? {})) {
    if (typeof value === 'string' && value.trim() !== '') out[key] = value.trim()
  }
  return out
}

/** `apply()` 启动时调一次。 */
export function configureWritingStores(next: WritingStoreConfig): void {
  injectedPg = cleanEnvRecord(next.pg)
  injectedNeo4j = cleanEnvRecord(next.neo4j)
}

function readEnvFile(path: string): Record<string, string> {
  try {
    const out: Record<string, string> = {}
    for (const line of readFileSync(path, 'utf8').split('\n')) {
      const trimmed = line.trim()
      if (trimmed === '' || trimmed.startsWith('#') || !trimmed.includes('=')) continue
      const at = trimmed.indexOf('=')
      out[trimmed.slice(0, at).trim()] = trimmed.slice(at + 1).trim().replace(/^['"]|['"]$/g, '')
    }
    return out
  } catch {
    return {}
  }
}

/**
 * 开 PG。
 *
 * 用连接池而不是每次 new Client：工具可能被连续调用（一章跑六类检查），
 * 每次握手既慢又在日志里刷屏。
 */
export async function openPg(): Promise<PgChannel | PgMissing> {
  const cfg = { ...readEnvFile(join(homedir(), '.dsh', 'ui-copilot', 'pg.env')), ...injectedPg }
  const missing = ['PGHOST', 'PGPORT', 'PGUSER', 'PGPASSWORD', 'PGDATABASE'].filter(key => (cfg[key] ?? '') === '')
  if (missing.length > 0) {
    return { ready: false, why: `pg.env 缺 ${missing.join('/')}（路径 ~/.dsh/ui-copilot/pg.env）` }
  }
  let Pool: unknown
  try {
    ({ Pool } = (await import('pg')) as unknown as { Pool: unknown })
  } catch {
    return { ready: false, why: '没有 pg 驱动（npm install pg）' }
  }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- 驱动是动态装的，类型在这里没有意义
  const pool = new (Pool as any)({
    host: cfg.PGHOST, port: Number(cfg.PGPORT), user: cfg.PGUSER,
    password: cfg.PGPASSWORD, database: cfg.PGDATABASE,
    max: 4, idleTimeoutMillis: 30_000, connectionTimeoutMillis: 4_000,
  })
  // 先探一次，别等到工具跑起来才发现连不上
  try {
    const probe = await pool.query('select 1 as ok')
    if (probe.rows?.[0]?.ok !== 1) throw new Error('probe returned unexpected result')
  } catch (error) {
    await pool.end().catch(() => undefined)
    return { ready: false, why: `PG 连不上：${(error as Error).message.slice(0, 120)}` }
  }
  return {
    ready: true,
    async query(sql, params) {
      const result = await pool.query(sql, params === undefined ? undefined : [...params])
      return (result.rows ?? []) as Rows
    },
    async close() {
      await pool.end().catch(() => undefined)
    },
  }
}

/** 开图。走 HTTP，不多装一个驱动（与 `companion-graph.ts` 同一套理由）。 */
export function openGraph(): GraphChannel | GraphMissing {
  const cfg = { ...readEnvFile(join(homedir(), '.dsh', 'ui-copilot', 'neo4j.env')), ...injectedNeo4j }
  const http = cfg.NEO4J_HTTP ?? ''
  const password = cfg.NEO4J_PASSWORD ?? ''
  if (http === '' || password === '') {
    return { ready: false, why: 'neo4j.env 缺 NEO4J_HTTP / NEO4J_PASSWORD' }
  }
  const auth = Buffer.from(`${cfg.NEO4J_USER ?? 'neo4j'}:${password}`).toString('base64')
  return {
    ready: true,
    async run(statement, params) {
      const response = await fetch(`${http}/db/neo4j/tx/commit`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Basic ${auth}` },
        body: JSON.stringify({ statements: [{ statement, parameters: params ?? {} }] }),
      })
      if (!response.ok) throw new Error(`图 HTTP ${response.status}`)
      const body = (await response.json()) as {
        errors?: { message?: string }[]
        results?: { columns?: string[]; data?: { row?: unknown[] }[] }[]
      }
      if (body.errors !== undefined && body.errors.length > 0) {
        throw new Error(`Cypher: ${(body.errors[0]?.message ?? '').slice(0, 200)}`)
      }
      const first = body.results?.[0]
      const columns = first?.columns ?? []
      /**
       * **按列名映射，不能按位置编 `c0/c1`**（2026-11-30）。
       *
       * 上一版把 cells 映射成 `{c0, c1, c2}`，调用方写的是 `row.phrase`——
       * 永远拿到 undefined。于是知识库查询"四问四空"，
       * 而库里有四条；司墨还一本正经说"库里确实是空的"。
       *
       * 这类 bug 最坏的地方不是报错，是**它看起来很诚实**：
       * 工具返回空、模型如实转述"没有"，整条链上没人说谎，
       * 但结论是错的。所以宁可多写一行读 columns，也不要猜列名。
       */
      const rows = first?.data ?? []
      return rows.map(row => {
        const cells = row.row ?? []
        return Object.fromEntries(cells.map((cell, index) => [columns[index] ?? `c${index}`, cell]))
      })
    },
  }
}
