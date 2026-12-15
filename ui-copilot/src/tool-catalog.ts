/**
 * **渐进式工具披露**（2026-12-15 17:48）的目录：常驻工具之外的"后置工具"
 * 只先露一个名字让 `tool_search` 可查，查到再拿到它的参数 schema。
 * 做法：注册时打 `deferLoading: true`（DSH 0.3 会转成 deepseek 的 defer_loading），
 * 同时把定义收进这张目录表，`tool_search` 按意图搜。
 */
export interface CatalogTool {
  readonly name: string
  readonly description: string
  readonly parameters: unknown
  readonly definition?: unknown
}
const catalog = new Map<string, CatalogTool>()

/** 记进目录（由注册包装层调用；同名的后注册覆盖）。 */
export function catalogAdd(def: { name: string; description?: string; parameters?: unknown; [k: string]: unknown }): void {
  if (typeof def.name !== 'string' || def.name === '') return
  catalog.set(def.name, {
    name: def.name,
    description: typeof def.description === 'string' ? def.description : '',
    parameters: def.parameters ?? {},
    definition: def,
  })
}

export function catalogNames(): string[] {
  return [...catalog.keys()]
}

/** 说话和工具名不是一套词：这几句口语里常冒出来的词，补一截同义说法（只影响搜，不改工具）。 */
const ALIASES: readonly (readonly [string, readonly string[]])[] = [
  ['测试', ['单测', 'test']],
  ['源码', ['read']],
  ['配方', ['recipe', 'tune']],
  ['手艺', ['skill', 'commit']],
  ['短期', ['memo']],
]

/** 中文没空格：整词对不上就按两字滑窗比，过半算沾边（"读源码" → "读项目文档或源码的一段"）。 */
function touches(word: string, hay: string): boolean {
  if (hay.includes(word)) return true
  if (word.length < 2 || !/[\u4e00-\u9fa5]/.test(word)) return false
  const grams: string[] = []
  for (let i = 0; i < word.length - 1; i += 1) grams.push(word.slice(i, i + 2))
  return grams.filter(g => hay.includes(g)).length / grams.length >= 0.5
}

/** 按词命中搜（名字 / 描述），query 空返回全部（限 limit）。 */
export function catalogSearch(query: string, limit = 6): CatalogTool[] {
  const q = query.trim().toLowerCase()
  const all = [...catalog.values()]
  if (q === '') return all.slice(0, limit)
  const words = q.split(/[\s,，、|]+/).filter(w => w !== '')
  for (const [spoken, extra] of ALIASES) if (q.includes(spoken)) words.push(...extra)
  const scored = all.map((tool, order) => {
    const hay = `${tool.name} ${tool.description}`.toLowerCase()
    let score = 0
    for (const w of words) {
      if (hay.includes(w)) score += 2
      else if (touches(w, hay)) score += 1
    }
    if (tool.name.toLowerCase().includes(q)) score += 3
    return { tool, score, order }
  })
  return scored
    .filter(s => s.score > 0)
    .sort((a, b) => b.score - a.score || a.order - b.order)
    .slice(0, limit)
    .map(s => s.tool)
}
