/**
 * 记忆召回影子评测 · 跑腿的（2026-12-17，设计 §48 第 0 刀）。
 *
 * 用法：node scripts/recall-bench.mjs [--records 路径] [--gate 0.55] [--limit 5] [--boost 0.5]
 *   --records 缺省 ~/.dsh/mem-sqlite/records.jsonl
 * 只读：不写记忆、不调模型。
 */
import { readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { DEFAULT_RECALL } from '../lib/recall.js'
import { evalRecallBench, evalRecallBenchLive } from '../lib/recall-bench.js'

const here = dirname(fileURLToPath(import.meta.url))
const argOf = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`)
  return i >= 0 && process.argv[i + 1] !== undefined ? process.argv[i + 1] : fallback
}
const numOf = (name, fallback) => {
  const v = Number(argOf(name, ''))
  return Number.isFinite(v) && argOf(name, '') !== '' ? v : fallback
}
const recordsPath = argOf('records', join(homedir(), '.dsh', 'mem-sqlite', 'records.jsonl'))
const bench = JSON.parse(await readFile(join(here, '..', 'benchmarks', 'recall-bench.json'), 'utf8'))
const raw = (await readFile(recordsPath, 'utf8')).split('\n').filter(l => l.trim() !== '')
const records = raw.flatMap(l => {
  try {
    const r = JSON.parse(l)
    if (typeof r.text !== 'string' || typeof r.at !== 'number') return []
    return [{
      id: String(r.id ?? ''), entity: String(r.entityId ?? 'shopkeeper'), kind: r.kind,
      text: r.text, at: r.at, importance: Number(r.importance ?? 0.5),
    }]
  } catch { return [] }
})
const config = {
  ...DEFAULT_RECALL,
  gate: numOf('gate', DEFAULT_RECALL.gate),
  limit: numOf('limit', DEFAULT_RECALL.limit),
  importanceBoost: numOf('boost', DEFAULT_RECALL.importanceBoost),
}
const now = Date.now()
const result = evalRecallBench({ cases: bench.cases, records, now, config })
const live = evalRecallBenchLive({ cases: bench.cases, records, now, config })
console.log(`[recall-bench] 记录 ${records.length} 条 · 题 ${result.total} · 配置 gate=${config.gate} limit=${config.limit} boost=${config.importanceBoost}`)
for (const c of result.cases) {
  const topText = c.top.length === 0 ? '(没捞到)' : c.top[0].text.slice(0, 60).replace(/\n/g, ' ')
  console.log(`${c.hit ? 'HIT ' : 'MISS'}  ${c.id}  →  ${topText}`)
}
console.log(`[recall-bench] recall.ts 那条路（宫殿回退） 命中 ${result.hits}/${result.total}（${(result.rate * 100).toFixed(0)}%）`)
console.log(`[recall-bench] 线上真路（mem-sqlite 粗筛 → affective 终筛） 命中 ${live.hits}/${live.total}（${(live.rate * 100).toFixed(0)}%）`)
