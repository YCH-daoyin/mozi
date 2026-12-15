/**
 * 运行时模型通道（2026-12-15 16:30）：把「底层模型的 provider / model」做成可随时改的。
 * 存 `~/.dsh/ui-copilot/runtime-model.json`；没写就退回插件配置里的默认。
 */
import { readFileSync } from 'node:fs'
import { mkdir, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'

export interface RuntimeModel { readonly provider?: string; readonly model?: string }

function pathOf(): string {
  return join(process.env.HOME ?? '/root', '.dsh', 'ui-copilot', 'runtime-model.json')
}

export function readRuntimeModelSync(): RuntimeModel | undefined {
  try {
    const raw = JSON.parse(readFileSync(pathOf(), 'utf8')) as { provider?: unknown; model?: unknown }
    const provider = typeof raw.provider === 'string' && raw.provider.trim() !== '' ? raw.provider.trim() : undefined
    const model = typeof raw.model === 'string' && raw.model.trim() !== '' ? raw.model.trim() : undefined
    if (provider === undefined && model === undefined) return undefined
    return { ...provider === undefined ? {} : { provider }, ...model === undefined ? {} : { model } }
  } catch { return undefined }
}

export async function setRuntimeModel(next: { provider?: string; model?: string }): Promise<RuntimeModel> {
  const cur = readRuntimeModelSync() ?? {}
  const merged: RuntimeModel = {
    ...cur.provider === undefined ? {} : { provider: cur.provider },
    ...cur.model === undefined ? {} : { model: cur.model },
    ...typeof next.provider === 'string' && next.provider.trim() !== '' ? { provider: next.provider.trim() } : {},
    ...typeof next.model === 'string' && next.model.trim() !== '' ? { model: next.model.trim() } : {},
  }
  await mkdir(dirname(pathOf()), { recursive: true })
  await writeFile(pathOf(), JSON.stringify(merged, null, 2), 'utf8')
  return merged
}
