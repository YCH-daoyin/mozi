/**
 * 鲁班的**短期状态层**（2026-12-15 15:40，P1 配套）。
 *
 * 五层记忆里的第 2 层：会话级、带 TTL、key 白名单、自动过期，不进长期记忆。
 * 管的是「这会儿我答应过老板什么、手上正办什么」——免得跨轮就忘了。
 *
 * 存 `~/.dsh/ui-copilot/shopkeeper-state.json`，按人（who）分开，不串台。
 */
import { readFileSync } from 'node:fs'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'

export const MEMO_KEYS = ['current_task', 'pending_question', 'recent_event'] as const
export type MemoKey = typeof MEMO_KEYS[number]
/** 默认有效期（小时）：key 白名单 + 各自上限。 */
export const MEMO_TTL_HOURS: Record<MemoKey, number> = {
  current_task: 2,
  pending_question: 24,
  recent_event: 72,
}

export interface MemoEntry {
  readonly summary: string
  readonly at: number
  readonly until: number
}

interface MemoFile {
  [who: string]: Partial<Record<MemoKey, MemoEntry>>
}

function statePath(): string {
  return join(process.env.HOME ?? '/root', '.dsh', 'ui-copilot', 'shopkeeper-state.json')
}

export async function readMemos(who: string, now = Date.now()): Promise<Partial<Record<MemoKey, MemoEntry>>> {
  let all: MemoFile = {}
  try {
    all = JSON.parse(await readFile(statePath(), 'utf8')) as MemoFile
  } catch { all = {} }
  const mine = all[who] ?? {}
  const out: Partial<Record<MemoKey, MemoEntry>> = {}
  for (const key of MEMO_KEYS) {
    const entry = mine[key]
    if (entry === undefined) continue
    if (typeof entry.summary !== 'string' || entry.summary.trim() === '') continue
    if (typeof entry.until !== 'number' || entry.until <= now) continue
    out[key] = entry
  }
  return out
}

/** 写或清一条：summary 为空串 = 清掉。返回写入后的条目（清掉时为 undefined）。 */
export async function writeMemo(
  who: string,
  key: string,
  summary: string,
  ttlHours?: number,
  now = Date.now(),
): Promise<{ ok: boolean; error?: string; entry?: MemoEntry }> {
  if (!(MEMO_KEYS as readonly string[]).includes(key)) {
    return { ok: false, error: `key 只能从 ${MEMO_KEYS.join(' / ')} 里选` }
  }
  const k = key as MemoKey
  let all: MemoFile = {}
  try {
    all = JSON.parse(await readFile(statePath(), 'utf8')) as MemoFile
  } catch { all = {} }
  const mine = { ...(all[who] ?? {}) }
  const text = summary.trim()
  if (text === '') {
    delete mine[k]
    all[who] = mine
    await mkdir(dirname(statePath()), { recursive: true })
    await writeFile(statePath(), JSON.stringify(all, null, 2), 'utf8')
    return { ok: true }
  }
  const max = MEMO_TTL_HOURS[k]
  const hours = typeof ttlHours === 'number' && Number.isFinite(ttlHours) && ttlHours > 0
    ? Math.min(max, ttlHours)
    : max
  const entry: MemoEntry = { summary: text.slice(0, 200), at: now, until: now + hours * 3_600_000 }
  mine[k] = entry
  all[who] = mine
  await mkdir(dirname(statePath()), { recursive: true })
  await writeFile(statePath(), JSON.stringify(all, null, 2), 'utf8')
  return { ok: true, entry }
}

/** 同步读（给每轮拼上下文的同步路径用；文件很小，直接读盘不缓存，改了立刻见）。 */
export function readMemosSync(who: string, now = Date.now()): Partial<Record<MemoKey, MemoEntry>> {
  let all: MemoFile = {}
  try {
    all = JSON.parse(readFileSync(statePath(), 'utf8')) as MemoFile
  } catch { return {} }
  const mine = all[who] ?? {}
  const out: Partial<Record<MemoKey, MemoEntry>> = {}
  for (const key of MEMO_KEYS) {
    const entry = mine[key]
    if (entry === undefined) continue
    if (typeof entry.summary !== 'string' || entry.summary.trim() === '') continue
    if (typeof entry.until !== 'number' || entry.until <= now) continue
    out[key] = entry
  }
  return out
}
