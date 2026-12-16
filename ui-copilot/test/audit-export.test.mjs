import assert from 'node:assert/strict'
import { test } from 'node:test'

import { AUDIT_COLUMNS, auditCsv, auditExport, auditRows } from '../lib/audit-export.js'

/**
 * issue #3：审计 / 复盘导出。只导白名单字段，JSON / CSV 两种。
 */

const entry = {
  at: 1700000000000,
  type: 'tool', tool: 'bash', outcome: 'blocked', actor: '张三',
  source: 'plan', tenantId: 'dept-a',
  extra: '不该出现在导出里',
}

test('白名单：只有固定 8 列，条目上多出来的字段不外带', () => {
  const rows = auditRows([entry])
  assert.deepEqual(Object.keys(rows[0]), [...AUDIT_COLUMNS])
  assert.equal(rows[0].actor, '张三')
  assert.equal(rows[0].outcome, 'blocked')
  assert.ok(rows[0].iso.startsWith('2023-11-14'), 'iso 该是可读时间')
  assert.ok(!JSON.stringify(rows).includes('不该出现在导出里'))
})

test('CSV：表头 + 一行一条；逗号/引号/换行按 RFC 4180 加引号', () => {
  const csv = auditCsv([entry, { ...entry, actor: 'a,b"c' }])
  const lines = csv.trimEnd().split('\n')
  assert.equal(lines[0], AUDIT_COLUMNS.join(','))
  assert.equal(lines.length, 3)
  assert.ok(lines[2].includes('"a,b""c"'))
})

test('JSON 导出；没有 auditBus 时（空数组）就是空表，不编', () => {
  assert.deepEqual(JSON.parse(auditExport([])), [])
  assert.equal(auditExport([]), '[]\n')
  const parsed = JSON.parse(auditExport([entry], 'json'))
  assert.equal(parsed.length, 1)
  assert.equal(parsed[0].type, 'tool')
  assert.ok(auditExport([entry], 'csv').startsWith('at,iso,type,outcome,actor,tool,source,tenantId\n'))
})
