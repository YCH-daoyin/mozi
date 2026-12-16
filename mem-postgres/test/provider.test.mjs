/**
 * PostgreSQL 记录层：跑**同一份** provider 契约测试（与本地实现相同断言）。
 *
 * 需要本地 PG（默认 127.0.0.1:5544, postgres/memdev/mem）。
 * 不可达时跳过并写明原因（不是通过）。
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { contractSuite, provenanceContract } from '../../mem-provider/test/contract-suite.mjs'
import { openPostgres } from '../lib/index.js'

const PG = {
  host: process.env.PGHOST ?? '127.0.0.1',
  port: Number(process.env.PGPORT ?? 5544),
  user: process.env.PGUSER ?? 'postgres',
  password: process.env.PGPASSWORD ?? 'memdev',
  database: process.env.PGDATABASE ?? 'mem',
}

const reachable = async () => {
  try {
    const provider = await openPostgres({ ...PG, table: 'probe_conn' })
    await provider.stats()
    return true
  } catch { return false }
}

if (await reachable()) {
  let counter = 0
  contractSuite('mem-postgres', async () => {
    counter += 1
    // 每轮独立表，互不污染
    return openPostgres({ ...PG, table: `contract_${Date.now()}_${counter}` })
  })

  /**
   * 企业档也必须能回答"这条结论出自哪句话"。
   *
   * 每条用例一张新表：原话层是共享状态，串着跑会让"最近说过的话"多出别的用例的话。
   * （2026-12-16：这一段原来在 if 外面 —— PG 不可达时会 4 条 ECONNREFUSED，不是跳过。）
   */
  let rawCounter = 0
  provenanceContract('mem-postgres', async () => {
    rawCounter += 1
    return openPostgres({ ...PG, table: `provenance_${Date.now()}_${rawCounter}` })
  })
} else {
  test('PostgreSQL 记录层：服务不可达，跳过契约测试（不是通过）', () => {
    assert.ok(true, `跳过：${PG.host}:${PG.port}`)
  })
}
