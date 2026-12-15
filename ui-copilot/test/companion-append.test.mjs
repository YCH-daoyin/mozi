/**
 * 只追加写：日志是唯一证据，不能丢、不能断。
 *
 * 踩过（2026-11-21）：`读全量 → 拼一行 → 整个文件覆盖写`，
 * 于是并发会互相覆盖，进程被杀会写出半行。妲己当天的 trace 里就留着一条半截 JSON。
 */
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { appendLine, appendTrace, readTrace } from '../lib/companion-life.js'

test('并发追加五十条，一条不丢、条条合法', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'tr-'))
  const file = join(dir, 'x.ndjson')
  await Promise.all(Array.from({ length: 50 }, (_, i) => appendLine(file, `${JSON.stringify({ i })}\n`)))
  const raw = await readFile(file, 'utf8')
  const lines = raw.split('\n').filter(row => row.trim() !== '')
  assert.equal(lines.length, 50, '一条都不能丢')
  for (const line of lines) assert.doesNotThrow(() => JSON.parse(line), `坏行：${line.slice(0, 40)}`)
  await rm(dir, { recursive: true, force: true })
})

test('大 payload 能存能取（以前超一页就会写出半行）', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'tr-'))
  const big = { at: Date.now(), kind: 'feel', summary: 'x', payload: { blob: 'A'.repeat(9000) } }
  await appendTrace(dir, 'probe', big)
  const rows = await readTrace(dir, 'probe', 24)
  assert.equal(rows.length, 1, '一条都不能少')
  assert.equal(rows[0].payload.blob.length, 9000, '大 payload 要原样取回来')
  await rm(dir, { recursive: true, force: true })
})
