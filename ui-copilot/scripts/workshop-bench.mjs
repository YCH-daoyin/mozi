/**
 * 鲁班 P1.5 行为基准集（最小版）runner（2026-12-15 15:45）。
 *
 * 每次改鲁班/装配线/蓝图后跑这同一组题：校验题面里引用的能力/角色档位/用途都真实存在，
 * 且 composePersona 能为每题产出非空人设。通过率记进输出；不通过退出码非 0。
 */
import { readFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { HAND_PACKS, LAYERS, composePersona } from '../lib/blueprint.js'

const here = dirname(fileURLToPath(import.meta.url))
const benchPath = join(here, '..', 'benchmarks', 'workshop-bench.json')
const bench = JSON.parse(await readFile(benchPath, 'utf8'))
const packs = new Set(HAND_PACKS.map(pack => pack.id))
const boundary = LAYERS.find(layer => layer.id === 'boundary')
const roleOptions = new Set((boundary?.fields[0]?.options ?? []).map(option => option.value))
const purposes = new Set(['work', 'companion', 'crew', 'task'])

let pass = 0
const failures = []
for (const row of bench.cases) {
  const errs = []
  const e = row.expect ?? {}
  if (typeof row.want !== 'string' || row.want.trim() === '') errs.push('want 为空')
  if (row.must !== undefined && !Array.isArray(row.must)) errs.push('must 不是数组')
  if (e.purpose !== undefined && !purposes.has(e.purpose)) errs.push(`purpose 不在枚举里: ${e.purpose}`)
  for (const packId of e.packs ?? []) if (!packs.has(packId)) errs.push(`能力包不存在: ${packId}`)
  if (e.roleId !== undefined && !roleOptions.has(e.roleId)) errs.push(`边界档位不存在: ${e.roleId}`)
  const persona = composePersona({
    identity: { ...(e.name === undefined ? {} : { name: e.name }), ...(e.purpose === undefined ? {} : { purpose: e.purpose }) },
    persona: { temperament: 'calm', style: 'short' },
    hands: { packs: e.packs ?? [] },
  })
  if (typeof persona !== 'string' || persona.trim() === '') errs.push('composePersona 产出为空')
  if (errs.length === 0) pass += 1
  else failures.push({ id: row.id, errs })
}
const total = bench.cases.length
console.log(`[workshop-bench] ${pass}/${total} 通过`)
for (const f of failures) console.log(`  FAIL ${f.id}: ${f.errs.join('; ')}`)
if (pass !== total) process.exit(1)
