/**
 * 鲁班的**限域自进化**（P4，2026-12-15 15:50）：改自己的手面（里间可选工具）——带门禁与回滚。
 *
 * 门禁：
 * 1. 只能动 **TUNE_ALLOWED** 里的里间工具（开/关），不能加任意工具；
 * 2. **MANDATORY**（店里的手）一只都不许关；
 * 3. 每次改动版本号 +1，写 history；`rollbackTune` 回到上一版；
 * 4. 存 `~/.dsh/ui-copilot/workshop/self-tune.json`，错了能改回来。
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { readFileSync } from 'node:fs'
import { readWorkshopModeSync } from './workshop-mode.js'
import { dirname, join } from 'node:path'

export const TUNE_MANDATORY = [
  'shop_point', 'shop_order', 'shop_order_list', 'shop_order_update', 'shop_quote',
  'entity_handoff', 'staff_hire', 'staff_dismiss',
] as const
export const TUNE_ALLOWED = [
  'workshop_list', 'workshop_read', 'workshop_search', 'workshop_capabilities',
  'shop_memo', 'workshop_draft', 'workshop_stage', 'workshop_commit', 'workshop_rollback', 'workshop_recipe',
  'workshop_tune',
  'workshop_patch', 'workshop_run', 'workshop_log', 'workshop_probe', 'workshop_restart',
] as const

interface TuneState {
  version: number
  at: number
  /** 关掉的可选工具（其余可选保持开）。 */
  disabled: string[]
  history: { version: number; at: number; disabled: string[] }[]
}

const EMPTY: TuneState = { version: 0, at: 0, disabled: [], history: [] }

function tunePath(): string {
  return join(process.env.HOME ?? '/root', '.dsh', 'ui-copilot', 'workshop', 'self-tune.json')
}

async function load(): Promise<TuneState> {
  try {
    const raw = JSON.parse(await readFile(tunePath(), 'utf8')) as Partial<TuneState>
    return {
      version: typeof raw.version === 'number' ? raw.version : 0,
      at: typeof raw.at === 'number' ? raw.at : 0,
      disabled: Array.isArray(raw.disabled) ? raw.disabled.filter(x => typeof x === 'string') : [],
      history: Array.isArray(raw.history) ? raw.history : [],
    }
  } catch { return { ...EMPTY } }
}

export function readTuneSync(): TuneState {
  try {
    const raw = JSON.parse(readFileSync(tunePath(), 'utf8')) as Partial<TuneState>
    return {
      version: typeof raw.version === 'number' ? raw.version : 0,
      at: typeof raw.at === 'number' ? raw.at : 0,
      disabled: Array.isArray(raw.disabled) ? raw.disabled.filter((x): x is string => typeof x === 'string') : [],
      history: Array.isArray(raw.history) ? raw.history : [],
    }
  } catch { return { ...EMPTY } }
}

/** 门禁：校验要关掉的可选工具；合法则落盘新版本。 */
export async function setTune(disabled: string[]): Promise<{ ok: boolean; error?: string; state?: TuneState }> {
  const wanted = [...new Set(disabled.map(x => x.trim()).filter(x => x !== ''))]
  if (wanted.some(name => !(TUNE_ALLOWED as readonly string[]).includes(name))) {
    return { ok: false, error: `只能动里间可选工具（${TUNE_ALLOWED.join(' / ')}）` }
  }
  if (wanted.some(name => (TUNE_MANDATORY as readonly string[]).includes(name))) {
    return { ok: false, error: '店里的手是命根子，一只都不许关' }
  }
  const cur = await load()
  const now = Date.now()
  const next: TuneState = {
    version: cur.version + 1, at: now, disabled: wanted,
    history: [...cur.history, { version: cur.version + 1, at: now, disabled: wanted }].slice(-50),
  }
  await mkdir(dirname(tunePath()), { recursive: true })
  await writeFile(tunePath(), JSON.stringify(next, null, 2), 'utf8')
  return { ok: true, state: next }
}

/** 回到上一版（history 里倒数第二条）；没有上一版就清空 disabled。 */
export async function rollbackTune(): Promise<{ ok: boolean; state?: TuneState; error?: string }> {
  const cur = await load()
  if (cur.history.length === 0) return { ok: true, state: cur }
  const remaining = cur.history.slice(0, -1)
  const prev = remaining[remaining.length - 1]
  const next: TuneState = {
    version: cur.version + 1, at: Date.now(),
    disabled: prev?.disabled ?? [],
    history: [...remaining, { version: cur.version + 1, at: Date.now(), disabled: prev?.disabled ?? [] }].slice(-50),
  }
  await mkdir(dirname(tunePath()), { recursive: true })
  await writeFile(tunePath(), JSON.stringify(next, null, 2), 'utf8')
  return { ok: true, state: next }
}

/** 鲁班实际手面 = 名册基础列表 − 他自关掉的里间工具（只作用于里间可选工具）。 */
export function effectiveShopkeeperTools<T extends string>(base: readonly T[]): readonly T[] {
  const disabled = new Set(readTuneSync().disabled)
  if (disabled.size === 0) return base
  return base.filter(name => !(disabled.has(name) && (TUNE_ALLOWED as readonly string[]).includes(name)))
}

/** 2026-12-15 15:52：显式手面开关——店面只给店里的手；里间才给里间可选工具（再经自关名单过滤）。 */
export function visibleShopkeeperTools<T extends string>(base: readonly T[]): readonly T[] {
  if (readWorkshopModeSync() !== 'inner') {
    return base.filter(name => (TUNE_MANDATORY as readonly string[]).includes(name))
  }
  return effectiveShopkeeperTools(base)
}
