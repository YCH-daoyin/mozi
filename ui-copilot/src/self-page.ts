/**
 * **自己的本子（只读页）**：`/copilot/self`（2026-12-17，自我分身第一刀的可视化）。
 *
 * 老板问：「怎么知道墨子怎么进化的？怎么自动进化的？」——
 * 自记录落在 `~/.dsh/storages/self_state.json`（`self_state` 域，`self:main` 一条）。
 * 这页只**读**它、摊开给人看：当前 revision / hash、现在的 heuristics、
 * 每次改的 why 与 patch（hash 前→后）、时间线（动作 / 判断 / 改 / 被拦）。
 *
 * 只读：改它的唯一入口是模型自己调 `self_update`（只许 `heuristics`，8×80，带 evidence、CAS）。
 * 这里不提供任何写口。
 *
 * @module ui-copilot/self-page
 */
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'

import type { SelfBenchRun } from './self-auto-bench.js'

export interface SelfViewHeuristic {
  readonly id: string
  readonly text: string
  readonly since?: number
  readonly evidence?: readonly string[]
}

export interface SelfViewRevision {
  readonly revision: number
  readonly parentRevision?: number
  readonly at: number
  readonly why: string
  readonly hashBefore?: string
  readonly hashAfter?: string
  readonly patch?: readonly unknown[]
}

export interface SelfViewEvent {
  readonly id?: string
  readonly at: number
  readonly kind: string
  readonly summary: string
}

export interface SelfView {
  readonly selfId: string
  readonly revision: number
  readonly hash: string
  readonly updatedAt?: number
  readonly heuristics: readonly SelfViewHeuristic[]
  readonly revisions: readonly SelfViewRevision[]
  readonly events: readonly SelfViewEvent[]
}

/** `self_state.json` 的位置（跟着 DSH_HOME 的默认 `~/.dsh` 走；测试可传路径）。 */
export function selfStateFile(home = process.env.HOME ?? '/root'): string {
  return join(home, '.dsh', 'storages', 'self_state.json')
}

const text = (v: unknown): string => (typeof v === 'string' ? v : '')
const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0)

/** 把 `self_state.json` 的原样 json 读成给页面用的形状；没有/读不了 → null（不编）。 */
export function selfViewFrom(raw: unknown, selfId = 'self:main'): SelfView | null {
  const tables = (raw as { tables?: { selves?: Record<string, unknown> } } | null)?.tables?.selves
  if (tables === null || typeof tables !== 'object') return null
  const row = (tables as Record<string, unknown>)[selfId] ?? Object.values(tables as Record<string, unknown>)[0]
  if (row === null || typeof row !== 'object') return null
  const r = row as Record<string, unknown>
  const hs = Array.isArray(r['heuristics']) ? r['heuristics'] : []
  const rs = Array.isArray(r['revisions']) ? r['revisions'] : []
  const ev = Array.isArray(r['events']) ? r['events'] : []
  const heuristics: SelfViewHeuristic[] = hs.flatMap(h => {
    if (h === null || typeof h !== 'object') return []
    const o = h as Record<string, unknown>
    const ht = text(o['text'])
    if (ht === '') return []
    return [{
      id: text(o['id']) || '?', text: ht,
      ...(o['since'] === undefined ? {} : { since: num(o['since']) }),
      ...(Array.isArray(o['evidence']) ? { evidence: (o['evidence'] as unknown[]).map(x => text(x)).filter(x => x !== '') } : {}),
    }]
  })
  const revisions: SelfViewRevision[] = rs.flatMap(x => {
    if (x === null || typeof x !== 'object') return []
    const o = x as Record<string, unknown>
    return [{
      revision: num(o['revision']),
      ...(o['parentRevision'] === undefined ? {} : { parentRevision: num(o['parentRevision']) }),
      at: num(o['at']), why: text(o['why']),
      ...(o['hashBefore'] === undefined ? {} : { hashBefore: text(o['hashBefore']) }),
      ...(o['hashAfter'] === undefined ? {} : { hashAfter: text(o['hashAfter']) }),
      ...(Array.isArray(o['patch']) ? { patch: o['patch'] as unknown[] } : {}),
    }]
  })
  const events: SelfViewEvent[] = ev.flatMap(x => {
    if (x === null || typeof x !== 'object') return []
    const o = x as Record<string, unknown>
    return [{
      ...(typeof o['id'] === 'string' ? { id: o['id'] } : {}),
      at: num(o['at']), kind: text(o['kind']) || '?', summary: text(o['summary']),
    }]
  })
  return {
    selfId: text(r['selfId']) || selfId,
    revision: num(r['revision']),
    hash: text(r['hash']),
    ...(r['updatedAt'] === undefined ? {} : { updatedAt: num(r['updatedAt']) }),
    heuristics, revisions, events,
  }
}

/** 读当前这份本子（缺文件/坏 json 都回 null——页面会说「还没有」）。 */
export async function readSelfView(selfId = 'self:main', file = selfStateFile()): Promise<SelfView | null> {
  try {
    const raw = JSON.parse(await readFile(file, 'utf8')) as unknown
    return selfViewFrom(raw, selfId)
  } catch {
    return null
  }
}

const esc = (s: string): string =>
  s.replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch] ?? ch))

const clock = (at: number): string => {
  const d = new Date(at)
  const p = (n: number): string => String(n).padStart(2, '0')
  return `${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`
}

const KIND_LABEL: Record<string, string> = { action: '动作', decision: '判断', change: '改', denied: '被拦' }

/** 页面本体（服务端渲染，不要 JS）。 */
export function selfPageHtml(view: SelfView | null, runs: readonly SelfBenchRun[] = []): string {
  const head = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1"><title>自我 · 墨子</title>
<style>
:root { --paper:#f4efe6; --ink:#2a241d; --soft:#6b6155; --faint:#9a8f80; --line:#d8cfc0; --accent:#8a5a2b; }
body { margin:0; background:var(--paper); color:var(--ink); font:14px/1.7 "Noto Serif SC","Songti SC",serif; }
header { display:flex; align-items:center; gap:14px; padding:10px 18px; border-bottom:1px solid var(--line); background:#fbf7ee; }
header h1 { margin:0; font-size:15px; } header .sub { font-size:12px; color:var(--faint); }
.back { display:inline-flex; align-items:center; padding:6px 12px; border:1px solid #cfc3ac; border-radius:8px; background:#fffdf7; color:var(--ink); font-size:12.5px; text-decoration:none; }
main { max-width:860px; margin:0 auto; padding:16px 18px 40px; }
h2 { font-size:14px; margin:22px 0 8px; }
.card { border:1px solid var(--line); background:#fbf7ee; border-radius:8px; padding:10px 14px; }
.k { color:var(--faint); font-size:12px; }
.row { display:flex; gap:10px; border-bottom:1px dashed var(--line); padding:6px 0; font-size:13px; }
.row:last-child { border-bottom:0; }
.tag { display:inline-block; min-width:34px; text-align:center; font-size:11px; border:1px solid var(--line); border-radius:999px; padding:0 8px; color:var(--soft); margin-right:6px; }
.tag.denied { border-color:#b45a45; color:#b45a45; }
.time { color:var(--faint); font-size:12px; min-width:86px; }
.hint { color:var(--faint); font-size:12px; }
</style></head><body>
<header><a class="back" href="/copilot/world">← 世界</a><div><h1>自我（自己的本子）</h1>
<div class="sub">只读 · 数据：~/.dsh/storages/self_state.json</div></div></header><main>`
  if (view === null) {
    return `${head}<div class="card">还没有这份本子（<span class="k">self_state.json</span> 没建或读不了）。</div></main></body></html>`
  }
  const hs = view.heuristics.length === 0
    ? '<div class="hint">一条规矩也没有。</div>'
    : '<div class="card">' + view.heuristics.map(h =>
      `<div class="row"><span class="tag">规矩</span><div><div>${esc(h.text)}</div>`
      + `<div class="k">${esc(h.id)}${h.since === undefined ? '' : ` · 自 ${clock(h.since)}`}`
      + `${h.evidence !== undefined && h.evidence.length > 0 ? ` · 证据 ${esc(h.evidence.join('、'))}` : ''}</div></div></div>`).join('') + '</div>'
  const rs = view.revisions.length === 0
    ? '<div class="hint">还没改过。</div>'
    : '<div class="card">' + view.revisions.slice().reverse().map(r =>
      `<div class="row"><span class="time">${clock(r.at)}</span><div><b>r${r.revision}</b>`
      + `${r.parentRevision === undefined ? '' : ` ← r${r.parentRevision}`} · ${esc(r.why)}`
      + `<div class="k">hash ${esc((r.hashBefore ?? '').slice(0, 8))} → ${esc((r.hashAfter ?? '').slice(0, 8))}`
      + `${r.patch !== undefined && r.patch.length > 0 ? ` · patch ${esc(JSON.stringify(r.patch))}` : ''}</div></div></div>`).join('') + '</div>'
  const evs = view.events.length === 0
    ? '<div class="hint">还没有任何记录。</div>'
    : '<div class="card">' + view.events.slice(-40).reverse().map(e =>
      `<div class="row"><span class="time">${clock(e.at)}</span><div><span class="tag${e.kind === 'denied' ? ' denied' : ''}">${esc(KIND_LABEL[e.kind] ?? e.kind)}</span>${esc(e.summary)}</div></div>`).join('') + '</div>'
  const runsBlock = runs.length === 0
    ? '<div class="hint">还没跑过（改一次规矩，它就自动跑一轮）。</div>'
    : '<div class="card">' + runs.slice(-10).reverse().map(r =>
      `<div class="row"><span class="time">${clock(r.at)}</span><div><b>r${r.revision}</b> · 规矩 ${r.heuristics} 条 · <b>${r.passed}/${r.total}</b></div></div>`).join('') + '</div>'
  return `${head}
<div class="card">
  <div><b>${esc(view.selfId)}</b> · revision <b>${view.revision}</b></div>
  <div class="k">hash ${esc(view.hash.slice(0, 16))}…${view.updatedAt === undefined ? '' : ` · 最后更新 ${clock(view.updatedAt)}`}</div>
</div>
<h2>现在守着的规矩（只许改这里：最多 8 条 × 80 字）</h2>${hs}
<h2>变过几次（每次改都留 why、hash 前→后、patch）</h2>${rs}
<h2>时间线（最近 40 条：动作 / 判断 / 改 / 被拦）</h2>${evs}
<h2>自改后自动跑的卷子（21 题；每次 revision 变了自动跑一轮）</h2>${runsBlock}
<p class="hint">改它的唯一入口：它自己调 <code>self_update</code>（只许 heuristics，要 why + 已有 event 当证据，旧 revision 复核会拒）。
被拦的那条会记下「denied」并在下一轮卡片上带一句。这页只读。</p>
</main></body></html>`
}
