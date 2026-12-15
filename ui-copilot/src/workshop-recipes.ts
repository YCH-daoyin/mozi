/**
 * 鲁班的**配方账 / 教训账**（P3，2026-12-15 15:46）。
 *
 * 五层记忆的第 4 层：造物经验。每条都带溯源（orderId / ship 结果），可查、可关键词搜。
 * 存 `~/.dsh/ui-copilot/workshop/recipes.ndjson`（只增，一行一条）。
 */
import { readFileSync } from 'node:fs'
import { appendFile, mkdir, readFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'

export interface RecipeEntry {
  readonly id: string
  readonly at: number
  readonly kind: 'craft' | 'lesson'
  /** 从哪张单/哪次 ship 来的（可空）。 */
  readonly orderId?: string
  /** 需求原话或一句话描述。 */
  readonly want: string
  /** craft=成功/失败结果；lesson=教训正文。 */
  readonly outcome?: 'ok' | 'failed'
  readonly note?: string
  /** 规格摘要（层名 → 选了啥），不存整个人设正文。 */
  readonly layers?: Record<string, unknown>
}

function recipesPath(): string {
  return join(process.env.HOME ?? '/root', '.dsh', 'ui-copilot', 'workshop', 'recipes.ndjson')
}

export async function readRecipes(): Promise<RecipeEntry[]> {
  try {
    const raw = await readFile(recipesPath(), 'utf8')
    return raw.split('\n').filter(line => line.trim() !== '')
      .map(line => { try { return JSON.parse(line) as RecipeEntry } catch { return null } })
      .filter((row): row is RecipeEntry => row !== null && typeof row.id === 'string'
        && (row.kind === 'craft' || row.kind === 'lesson') && typeof row.want === 'string')
  } catch { return [] }
}

export async function recordRecipe(input: {
  kind: 'craft' | 'lesson'; want: string; orderId?: string; outcome?: 'ok' | 'failed'; note?: string; layers?: Record<string, unknown>
}): Promise<RecipeEntry> {
  const entry: RecipeEntry = {
    id: `recipe-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    at: Date.now(),
    kind: input.kind,
    want: input.want.trim(),
    ...input.orderId === undefined || input.orderId.trim() === '' ? {} : { orderId: input.orderId.trim() },
    ...input.outcome === undefined ? {} : { outcome: input.outcome },
    ...input.note === undefined || input.note.trim() === '' ? {} : { note: input.note.trim() },
    ...input.layers === undefined ? {} : { layers: input.layers },
  }
  await mkdir(dirname(recipesPath()), { recursive: true })
  await appendFile(recipesPath(), JSON.stringify(entry) + '\n', 'utf8')
  return entry
}

/** 关键词搜（want / note / orderId）。 */
export async function searchRecipes(keyword: string, kind?: 'craft' | 'lesson'): Promise<RecipeEntry[]> {
  const key = keyword.trim()
  const rows = await readRecipes()
  return rows.filter(row => (kind === undefined || row.kind === kind)
    && (key === '' || row.want.includes(key) || (row.note ?? '').includes(key) || (row.orderId ?? '').includes(key)))
    .slice(-20)
}

/** 同步读（给每轮上下文拼装用）。 */
export function readRecipesSync(limit = 20): RecipeEntry[] {
  try {
    const raw = readFileSync(recipesPath(), 'utf8')
    return raw.split('\n').filter(line => line.trim() !== '')
      .map(line => { try { return JSON.parse(line) as RecipeEntry } catch { return null } })
      .filter((row): row is RecipeEntry => row !== null && typeof row.id === 'string' && (row.kind === 'craft' || row.kind === 'lesson'))
      .slice(-limit)
  } catch { return [] }
}

export interface SkillCandidate {
  readonly signature: string
  readonly count: number
  readonly want: string
  readonly packs: readonly string[]
  readonly purpose: string
}

/**
 * **同类做法出现 ≥2 次的候选**（P3）：按「用途 + 手包组合」归并成功的 craft，
 * 不是替鲁班下结论，只是把"这类单做过好几回"摆出来——要不要蒸馏成 skill 由他（或老板）定。
 */
export function skillCandidates(minCount = 2): SkillCandidate[] {
  const groups = new Map<string, { count: number; want: string; packs: string[]; purpose: string }>()
  for (const row of readRecipesSync(200)) {
    if (row.kind !== 'craft' || row.outcome !== 'ok') continue
    const layers = (row.layers ?? {}) as { purpose?: unknown; packs?: unknown }
    const packs = Array.isArray(layers.packs) ? layers.packs.filter((p): p is string => typeof p === 'string') : []
    const purpose = typeof layers.purpose === 'string' ? layers.purpose : ''
    const signature = `${purpose || 'work'}|${[...packs].sort().join(',')}`
    const cur = groups.get(signature) ?? { count: 0, want: row.want, packs, purpose }
    cur.count += 1
    groups.set(signature, cur)
  }
  return [...groups.entries()]
    .filter(([, g]) => g.count >= minCount)
    .map(([signature, g]) => ({ signature, count: g.count, want: g.want, packs: g.packs, purpose: g.purpose }))
    .sort((a, b) => b.count - a.count)
}
