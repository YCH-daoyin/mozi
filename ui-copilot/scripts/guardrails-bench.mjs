/**
 * guardrails-bench —— 文章 02 的六条护栏 + 第 7 条「分层门」+ 第 8 条「文档数字」，每条钉到一个**可跑**的检查上。
 *
 * 为什么要有它：
 *   护栏写在文章里是一段话；写成一段话的东西没人会去跑。
 *   这个脚本把每条护栏变成一个 PASS/FAIL，退出码非 0 就是有护栏破了。
 *
 * 跑法（在 ui-copilot 目录下）：
 *   node scripts/guardrails-bench.mjs
 * 前置：docs/quickstart.md §2 的三件（ffmpeg / context-blocks 夹具 / TZ=Asia/Shanghai）。
 *
 * 它**只查这个仓库现在的样子**：机制在不在（file-match）、测试基线掉没掉（test-count）、
 * 有没有靠 skip 把测试改绿（test-zero）。它不测"人有没有违规"——那不在机器能查的范围里。
 */
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const PKG_DIR = join(HERE, '..')            // ui-copilot
const REPO = join(PKG_DIR, '..')            // 仓库根
const SPEC = JSON.parse(readFileSync(join(PKG_DIR, 'benchmarks', 'guardrails.json'), 'utf8'))

// ── 跑一遍测试，拿数字（护栏 3 / 6 要用） ──────────────────────────
function runTests(pkg) {
  const dir = join(REPO, pkg)
  const testDir = join(dir, 'test')
  if (!existsSync(testDir)) return { error: 'no test dir' }
  const files = readdirSync(testDir).filter((f) => f.endsWith('.test.mjs')).map((f) => join('test', f))
  const r = spawnSync(process.execPath, ['--test', ...files], {
    cwd: dir, encoding: 'utf8', timeout: 600_000,
    env: { ...process.env, TZ: process.env.TZ || 'Asia/Shanghai' },
  })
  const out = `${r.stdout || ''}\n${r.stderr || ''}`
  const pick = (k) => { const m = out.match(new RegExp(`^# ${k} (\\d+)`, 'm')); return m ? Number(m[1]) : null }
  return { tests: pick('tests'), pass: pick('pass'), fail: pick('fail'), skipped: pick('skipped'), code: r.status }
}

const measured = {}
for (const pkg of SPEC.packages) measured[pkg] = runTests(pkg)

// ── 逐条跑 check ────────────────────────────────────────────────
function checkOne(c) {
  switch (c.type) {
    case 'file-match': {
      const p = join(REPO, c.path)
      if (!existsSync(p)) return { ok: false, detail: `缺文件 ${c.path}` }
      const text = readFileSync(p, 'utf8')
      return new RegExp(c.pattern).test(text)
        ? { ok: true, detail: '' }
        : { ok: false, detail: `${c.path} 里没找到 /${c.pattern}/` }
    }
    case 'pkg-script': {
      const p = join(REPO, c.pkg, 'package.json')
      const scripts = JSON.parse(readFileSync(p, 'utf8')).scripts ?? {}
      return typeof scripts[c.script] === 'string'
        ? { ok: true, detail: '' }
        : { ok: false, detail: `${c.pkg}/package.json 没有 script ${c.script}` }
    }
    case 'test-count': {
      const m = measured[c.pkg]
      if (!m || m.tests == null) return { ok: false, detail: `${c.pkg} 没跑出测试条数` }
      return m.tests >= c.min
        ? { ok: true, detail: `${m.tests} >= ${c.min}` }
        : { ok: false, detail: `${c.pkg} 测试条数 ${m.tests} < 基线 ${c.min}（少了 ${c.min - m.tests} 条）` }
    }
    case 'test-zero': {
      const m = measured[c.pkg]
      const v = m?.[c.field]
      return v === 0 ? { ok: true, detail: '' } : { ok: false, detail: `${c.pkg} ${c.field}=${v}` }
    }
    case 'debt-ratchet': {
      const roots = (c.roots || []).map((r) => join(REPO, r))
      const excluded = (c.exclude || []).map((r) => join(REPO, r))
      const pats = (c.patterns || []).map((p) => new RegExp(p))
      const hits = []
      const walk = (dir) => {
        for (const ent of readdirSync(dir, { withFileTypes: true })) {
          const full = join(dir, ent.name)
          if (ent.isDirectory()) { if (!excluded.includes(full)) walk(full); continue }
          if (!ent.name.endsWith('.ts')) continue
          const lines = readFileSync(full, 'utf8').split('\n')
          lines.forEach((ln, i) => { if (pats.some((re) => re.test(ln))) hits.push(`${full.replace(`${REPO}/`, '')}:${i + 1}`) })
        }
      }
      roots.forEach(walk)
      const n = hits.length
      if (n > c.baseline) return { ok: false, detail: `直连存储的命中 ${n} 处，超过基线 ${c.baseline}（新增了 ${n - c.baseline} 处）: ${hits.slice(0, 5).join(' ')}` }
      return { ok: true, detail: n < c.baseline ? `债务在减：${n} < 基线 ${c.baseline}` : `${n} = 基线 ${c.baseline}（R2 待还）` }
    }
    case 'doc-number': {
      const p = join(REPO, c.path)
      if (!existsSync(p)) return { ok: false, detail: `缺文件 ${c.path}` }
      const text = readFileSync(p, 'utf8')
      const m = text.match(new RegExp(c.pattern))
      if (!m) return { ok: false, detail: `${c.path} 里没找到 /${c.pattern}/` }
      const claimed = Number(m[1])
      const field = c.field ?? 'tests'
      const actual = measured[c.pkg]?.[field]
      return claimed === actual
        ? { ok: true, detail: `${c.path} = ${claimed}` }
        : { ok: false, detail: `${c.path} 写 ${claimed}，实跑 ${c.pkg}.${field} = ${actual}` }
    }
    default:
      return { ok: false, detail: `未知 check 类型 ${c.type}` }
  }
}

let failed = 0
console.log(`[guardrails-bench] ${SPEC.guardrails.length} 条护栏 · 测试数字：` +
  SPEC.packages.map((p) => `${p} ${measured[p].tests}/${measured[p].pass}（fail=${measured[p].fail},skip=${measured[p].skipped}）`).join(' · '))
console.log('')

for (const g of SPEC.guardrails) {
  const results = g.checks.map((c) => ({ c, r: checkOne(c) }))
  const bad = results.filter((x) => !x.r.ok)
  const ok = bad.length === 0
  if (!ok) failed += 1
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${g.id}  ${g.title}   （${results.length - bad.length}/${results.length} 检查）`)
  for (const b of bad) console.log(`        ✗ ${b.c.type} ${b.c.path ?? b.c.pkg ?? ''} — ${b.r.detail}`)
}

console.log('')
console.log(failed === 0 ? `✓ ${SPEC.guardrails.length}/${SPEC.guardrails.length} 条护栏都在` : `✗ ${failed} 条护栏破了`)
process.exit(failed === 0 ? 0 : 1)
