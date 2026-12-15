/**
 * 鲁班里间的**规格草稿**（P1，2026-12-15 15:42）。
 *
 * 他能看懂图纸（workshop_list/read/search），能把一句需求写成一份 blueprint 草稿，
 * 但**不出发货**：草稿只落盘、只给自己和老板看，后厂出厂仍走人/装配线那一步。
 *
 * 存 `~/.dsh/ui-copilot/workshop/drafts.ndjson`，一行一份；带 orderId 就挂回鲁班那张单。
 */
import { mkdir, readFile, appendFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'

export interface DraftLayers {
  readonly identity?: { readonly name?: string; readonly gender?: string; readonly age?: number; readonly purpose?: string }
  readonly persona?: Record<string, string>
  readonly hands?: { readonly packs?: readonly string[]; readonly tools?: readonly string[]; readonly pathScope?: string; readonly shellPolicy?: string }
  readonly boundary?: { readonly roleId?: string }
  readonly memory?: { readonly provider?: string }
  readonly skill?: { readonly skills?: readonly string[] }
}

export interface WorkshopDraft {
  readonly id: string
  readonly at: number
  /** 从哪张单来的（可空）。 */
  readonly orderId?: string
  /** 需求原话（不改写）。 */
  readonly want: string
  readonly must?: readonly string[]
  /** 七层草稿（还没验证过能不能真出厂）。 */
  readonly layers: DraftLayers
  /** 为什么这么配 / 还差什么（鲁班写给人看的）。 */
  readonly notes?: string
  readonly status: 'draft'
}

function draftsPath(): string {
  return join(process.env.HOME ?? '/root', '.dsh', 'ui-copilot', 'workshop', 'drafts.ndjson')
}

export async function readDrafts(): Promise<WorkshopDraft[]> {
  try {
    const raw = await readFile(draftsPath(), 'utf8')
    return raw.split('\n').map(line => line.trim()).filter(line => line !== '')
      .map(line => { try { return JSON.parse(line) as WorkshopDraft } catch { return null } })
      .filter((row): row is WorkshopDraft => row !== null && typeof row.id === 'string' && typeof row.want === 'string')
  } catch { return [] }
}

/** 写一份草稿（只增）。 */
export async function saveDraft(input: {
  orderId?: string; want: string; must?: readonly string[]; layers: DraftLayers; notes?: string
}): Promise<WorkshopDraft> {
  const draft: WorkshopDraft = {
    id: `draft-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    at: Date.now(),
    ...input.orderId === undefined || input.orderId.trim() === '' ? {} : { orderId: input.orderId.trim() },
    want: input.want.trim(),
    ...input.must === undefined || input.must.length === 0 ? {} : { must: input.must },
    layers: input.layers,
    ...input.notes === undefined || input.notes.trim() === '' ? {} : { notes: input.notes.trim() },
    status: 'draft',
  }
  await mkdir(dirname(draftsPath()), { recursive: true })
  await appendFile(draftsPath(), JSON.stringify(draft) + '\n', 'utf8')
  return draft
}
