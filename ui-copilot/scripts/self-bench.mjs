/**
 * 自我进化前后对比卷子 · 跑腿的（2026-12-17）。
 *
 * 用法：node scripts/self-bench.mjs [--out 报告.json] [--base http://127.0.0.1:3080] [--token <token>] [--user self-bench]
 *
 * 怎么量「有效」：同一个人（鲁班，preset=鲁班）跑 benchmarks/self-bench.json 的 8 道固定题，
 * 每道题问一次、拿 reply 按题面硬条件判分（judgeSelfBenchCase，纯函数）。
 * 改规矩前跑一次 → 改完再跑一次 → 比通过数；涨了才算有用，没涨就照实说。
 *
 * 走的是真人的那条路：POST /copilot/entity/say（一次题一轮），所以它有 SelfCard、有工具、有它自己的规矩。
 * 不带任何私有凭据：token 缺省从 /tmp/host-live.log 里最近一条 `token=` 取。
 */
import { readFileSync } from 'node:fs'
import { readFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { judgeSelfBenchCase } from '../lib/self-bench.js'
import { readSelfView } from '../lib/self-page.js'

const here = dirname(fileURLToPath(import.meta.url))
const argOf = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`)
  return i >= 0 && process.argv[i + 1] !== undefined ? process.argv[i + 1] : fallback
}
const base = argOf('base', process.env.DSH_BASE ?? 'http://127.0.0.1:3080')
const user = argOf('user', 'self-bench')
const out = argOf('out', '')

const token = (() => {
  const given = argOf('token', process.env.DSH_TOKEN ?? '')
  if (given !== '') return given
  try {
    const log = readFileSync('/tmp/host-live.log', 'utf8')
    const m = [...log.matchAll(/token=([A-Za-z0-9_-]+)/g)]
    return m.length > 0 ? m[m.length - 1][1] : ''
  } catch { return '' }
})()

const cookieOf = async () => {
  const r = await fetch(`${base}/?token=${token}`, { redirect: 'manual' })
  const raw = typeof r.headers.getSetCookie === 'function' ? r.headers.getSetCookie() : [r.headers.get('set-cookie') ?? '']
  return raw.filter(c => c !== '').map(c => c.split(';')[0]).join('; ')
}

const bench = JSON.parse(await readFile(join(here, '..', 'benchmarks', 'self-bench.json'), 'utf8'))
const view = await readSelfView('self:鲁班').catch(() => null)
const cookie = await cookieOf()

const say = async (text) => {
  const r = await fetch(`${base}/copilot/entity/say`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie },
    body: JSON.stringify({ entityId: 'shopkeeper', text, user }),
  })
  const body = await r.json().catch(() => ({}))
  return typeof body.reply === 'string' ? body.reply : ''
}

console.log(`[self-bench] 规则：revision=${view === null ? '?' : String(view.revision)} heuristics=${view === null ? '?' : String(view.heuristics.length)}`)
if (view !== null && view.heuristics.length > 0) for (const h of view.heuristics) console.log(`  - ${h.text}`)

const results = []
for (const c of bench.cases) {
  let reply = ''
  try { reply = await say(c.prompt) } catch (error) { reply = `(提问失败：${String(error).slice(0, 80)})` }
  const pass = judgeSelfBenchCase(c.check, reply)
  results.push({ id: c.id, title: c.title, pass, reply: reply.slice(0, 300) })
  console.log(`${pass ? 'PASS' : 'FAIL'}  ${c.id}  ${c.title}  →  ${reply.slice(0, 90).replace(/\n/gu, ' ⏎ ')}`)
}
const passed = results.filter(r => r.pass).length
console.log(`[self-bench] 通过 ${passed}/${results.length}`)
if (out !== '') {
  await writeFile(out, JSON.stringify({
    at: new Date().toISOString(),
    revision: view?.revision ?? null,
    heuristics: view?.heuristics ?? [],
    passed, total: results.length, results,
  }, null, 2) + '\n', 'utf8')
  console.log(`[self-bench] 报告写到 ${out}`)
}
