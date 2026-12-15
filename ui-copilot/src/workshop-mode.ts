/**
 * 鲁班的**显式手面开关**（P4，2026-12-15 15:52）：店面 / 里间。
 * 默认 `store`（只带店里的 8 只手）；`inner` 才带上里间可选工具（workshop_* / shop_memo）。
 * 存 `~/.dsh/ui-copilot/workshop/mode.json`；界面按钮与 `/copilot/workshop/mode` 读写同一处。
 */
import { readFileSync } from 'node:fs'
import { mkdir, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'

export type WorkshopMode = 'store' | 'inner'

function modePath(): string {
  return join(process.env.HOME ?? '/root', '.dsh', 'ui-copilot', 'workshop', 'mode.json')
}

export function readWorkshopModeSync(): WorkshopMode {
  try {
    const raw = JSON.parse(readFileSync(modePath(), 'utf8')) as { mode?: unknown }
    return raw.mode === 'inner' ? 'inner' : 'store'
  } catch { return 'store' }
}

export async function setWorkshopMode(mode: string): Promise<{ ok: boolean; mode: WorkshopMode }> {
  const next: WorkshopMode = mode === 'inner' ? 'inner' : 'store'
  await mkdir(dirname(modePath()), { recursive: true })
  await writeFile(modePath(), JSON.stringify({ mode: next, at: Date.now() }, null, 2), 'utf8')
  return { ok: true, mode: next }
}
