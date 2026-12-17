/**
 * 鲁班里间的**只读手**（P1，2026-12-15 15:38）。
 *
 * 他原来只有店里的手（指人/开单/报价）——问「这东西怎么做的」「上次为啥失败」只能凭手册。
 * 里间先给三只只读手：看目录、读文件、搜源码/文档；再加一只能力现查。
 * 只读、只能看白名单目录（代码文档 + 世界数据只读）（插件 docs/src、仓库 docs），拒绝越界路径；不改任何东西。
 */
import { existsSync } from 'node:fs'
import { readdir, readFile, stat } from 'node:fs/promises'
import { dirname, join, relative, resolve, isAbsolute } from 'node:path'
import { fileURLToPath } from 'node:url'
import { dshRoot } from './workshop-code.js'

export interface WorkshopDeps {
  /** 白名单根目录（绝对路径）。读/搜都只能落在这里面。 */
  readonly roots: readonly string[]
  /** 这台机器现在真有什么（工具/记忆引擎/货架/体检等）——运行时现查。 */
  readonly capabilities: () => Promise<Record<string, unknown>>
}

function pluginDir(): string {
  return resolve(dirname(fileURLToPath(import.meta.url)), '..')
}

/**
 * 默认白名单：ui-copilot/docs、ui-copilot/src、ui-copilot/test、dsh-plugins/docs、world。
 *
 * 2026-12-17（老板选 A：给鲁班一双能伸进 DSH 的手）：再加**DSH 的 packages 与 docs 只读**——
 * 他要照着 DSH 现有包（time-context、storage-domain…）写三个新包，得先读得到它们。
 * 写手（workshop-code.ts）只管 `packages/self` 与 `packages/context/self-context` 两个根；这里读给全 packages。
 */
export function defaultWorkshopRoots(): string[] {
  const p = pluginDir()
  const world = join(process.env.HOME ?? '/root', '.dsh', 'ui-copilot', 'companions', 'world')
  /** 2026-12-15 17:30：老板要鲁班自己看世界数据（屋里对话/presence/edges/gossip）——只读，不给写。 */
  const base = [join(p, 'docs'), join(p, 'src'), join(p, 'test'), join(p, '..', 'docs'), world]
  const dsh = dshRoot()
  return dsh === undefined ? base : [...base, join(dsh, 'packages'), join(dsh, 'docs')]
}

function inside(roots: readonly string[], target: string): string | undefined {
  if (isAbsolute(target)) {
    const abs = resolve(target)
    for (const root of roots) {
      const absRoot = resolve(root)
      if (abs === absRoot || abs.startsWith(absRoot + '/')) return abs
    }
    return undefined
  }
  const clean = target.replace(/^\.\/+/, '')
  /**
   * 相对路径：按白名单根依次试，命中存在的那个。
   * 2026-12-15 16:20：也试「白名单根的上一级」——文档里常写 `src/companion-self.ts`，
   * 而 roots[0] 是 `ui-copilot/docs`，直接拼出来是 `docs/src/...`；
   * 上一级拼出来才是 `ui-copilot/src/...`。**仍要求解析结果落在某个白名单根里**，不越界。
   */
  for (const root of roots) {
    const absRoot = resolve(root)
    for (const base of [absRoot, resolve(absRoot, '..')]) {
      const abs = resolve(base, clean)
      if (inside(roots, abs) === undefined) continue
      if (existsSync(abs)) return abs
    }
  }
  return undefined
}

const MAX_READ_LINES = 200
const MAX_READ_BYTES = 8_000_000
const MAX_SEARCH_HITS = 40
const MAX_SEARCH_BYTES = 5_000_000
const SKIP_DIRS = new Set(['node_modules', '.git', 'lib', 'dist', '.next'])

export function registerWorkshopTools(
  ctx: { tools: { register(definition: unknown): () => void } },
  deps: WorkshopDeps,
): void {
  const roots = deps.roots.length > 0 ? deps.roots : defaultWorkshopRoots()

  const listDir = async (rel: string, depth: number): Promise<string[]> => {
    const abs = inside(roots, rel === '' ? '.' : rel)
    if (abs === undefined) return []
    const out: string[] = []
    const walk = async (dir: string, pad: string): Promise<void> => {
      let entries: { name: string; isDirectory(): boolean }[]
      try { entries = await readdir(dir, { withFileTypes: true }) } catch { return }
      entries.sort((a, b) => a.name.localeCompare(b.name))
      for (const entry of entries) {
        if (entry.isDirectory()) {
          if (SKIP_DIRS.has(entry.name)) continue
          out.push(`${pad}${entry.name}/`)
          if (depth > 0) await walk(join(dir, entry.name), pad + '  ')
        } else {
          out.push(`${pad}${entry.name}`)
        }
      }
    }
    await walk(abs, '')
    return out.slice(0, 300)
  }

  ctx.tools.register({
    name: 'workshop_list',
    description: '里间只读：列出项目文档/源码目录（只能看白名单目录（代码文档 + 世界数据只读））。不知道有什么文件时先看这里。',
    parameters: {
      dir: { type: 'string', description: '相对路径（可空）；例如 docs 或 src' },
      depth: { type: 'number', description: '展开几层目录（默认 1，最多 3）' },
    },
    output: {
      schema: { type: 'object', additionalProperties: false, required: ['lines'], properties: { lines: { type: 'array', items: { type: 'string' } } } },
      render: (_a: unknown, v: unknown) => [{ type: 'text', text: ((v as { lines?: string[] }).lines ?? []).join('\n') }],
    },
    async execute(args: unknown): Promise<unknown> {
      const input = (args ?? {}) as { dir?: string; depth?: number }
      const depth = Math.max(0, Math.min(3, Number.isFinite(input.depth) ? Math.floor(input.depth as number) : 1))
      return { lines: await listDir((input.dir ?? '').trim(), depth) }
    },
  })

  ctx.tools.register({
    name: 'workshop_read',
    description: '里间只读：读项目文档或源码的一段（只能读白名单目录里的文件）。',
    parameters: {
      path: { type: 'string', required: true, description: '文件路径（相对 ui-copilot/docs 或直接给白名单内的相对路径）' },
      offset: { type: 'number', description: '从第几行开始（默认 1）' },
      limit: { type: 'number', description: '读多少行（默认 80，最多 200）' },
    },
    output: {
      schema: { type: 'object', additionalProperties: false, required: ['path', 'lines', 'total'], properties: { path: { type: 'string' }, lines: { type: 'array', items: { type: 'string' } }, total: { type: 'number' } } },
      render: (_a: unknown, v: unknown) => [{ type: 'text', text: ((v as { lines?: string[] }).lines ?? []).join('\n') }],
    },
    async execute(args: unknown): Promise<unknown> {
      const input = (args ?? {}) as { path?: string; offset?: number; limit?: number }
      const rel = (input.path ?? '').trim()
      if (rel === '') throw new Error('要读哪个文件？给个路径。')
      const abs = inside(roots, rel)
      if (abs === undefined) throw new Error(`这个路径不在里间的范围内（只读 docs/、src/、test/ 与 world/（世界数据））：${rel}`)
      const info = await stat(abs).catch(() => undefined)
      if (info === undefined || !info.isFile()) throw new Error(`没有这个文件：${rel}`)
      /** 大文件（如 index.ts ~1MB/两万行）：整份读进来再按 offset/limit 切片，绝不先截断（截了后头全是空的，16:23 鲁班实测）。 */
      const raw = await readFile(abs, 'utf8').catch(() => '')
      const text = raw.length > MAX_READ_BYTES ? raw.slice(0, MAX_READ_BYTES) : raw
      const all = text.split('\n')
      const offset = Math.max(1, Number.isFinite(input.offset) ? Math.floor(input.offset as number) : 1)
      const limit = Math.max(1, Math.min(MAX_READ_LINES, Number.isFinite(input.limit) ? Math.floor(input.limit as number) : 80))
      const lines = all.slice(offset - 1, offset - 1 + limit).map((line, i) => `${offset + i}: ${line}`)
      return { path: relative(resolve(roots[0] ?? '.'), abs), lines, total: all.length }
    },
  })

  ctx.tools.register({
    name: 'workshop_search',
    description: '里间只读：在项目文档/源码里按关键词或正则搜（只搜白名单目录）。找"某个功能在哪"时用。',
    parameters: {
      /* 注意：不能叫 pattern——`pattern` 是 JSON Schema 的关键字，会被模型 API 拒（2026-12-15 16:12 实测）。 */
      query: { type: 'string', required: true, description: '关键词或正则（不要写太宽，会截断）' },
      dir: { type: 'string', description: '限定子目录（可空）' },
      max: { type: 'number', description: '最多几条（默认 20，最多 40）' },
    },
    output: {
      schema: { type: 'object', additionalProperties: false, required: ['hits'], properties: { hits: { type: 'array', items: { type: 'string' } } } },
      render: (_a: unknown, v: unknown) => [{ type: 'text', text: ((v as { hits?: string[] }).hits ?? []).join('\n') || '（没搜到）' }],
    },
    async execute(args: unknown): Promise<unknown> {
      const input = (args ?? {}) as { query?: string; pattern?: string; dir?: string; max?: number }
      const pattern = (input.query ?? input.pattern ?? '').trim()
      if (pattern === '') throw new Error('搜什么？给个关键词。')
      let re: RegExp
      try { re = new RegExp(pattern) } catch { re = new RegExp(pattern.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')) }
      const max = Math.max(1, Math.min(MAX_SEARCH_HITS, Number.isFinite(input.max) ? Math.floor(input.max as number) : 20))
      const base = inside(roots, (input.dir ?? '').trim() === '' ? '.' : (input.dir ?? '').trim())
      if (base === undefined) throw new Error('这个目录不在里间范围内。')
      const hits: string[] = []
      const walk = async (dir: string): Promise<void> => {
        if (hits.length >= max) return
        let entries: { name: string; isDirectory(): boolean; isFile(): boolean }[]
        try { entries = await readdir(dir, { withFileTypes: true }) } catch { return }
        for (const entry of entries) {
          if (hits.length >= max) return
          const full = join(dir, entry.name)
          if (entry.isDirectory()) {
            if (SKIP_DIRS.has(entry.name)) continue
            await walk(full)
          } else if (entry.isFile() && /\.(ts|tsx|js|jsx|md|json|yml|yaml)$/.test(entry.name)) {
            const info = await stat(full).catch(() => undefined)
            if (info === undefined || info.size > MAX_SEARCH_BYTES) continue
            const text = await readFile(full, 'utf8').catch(() => '')
            if (!text.includes('\n') && text.length > 200_000) continue
            const lines = text.split('\n')
            for (let i = 0; i < lines.length && hits.length < max; i += 1) {
              if (re.test(lines[i] ?? '')) {
                hits.push(`${relative(resolve(roots[0] ?? '.'), full)}:${i + 1}: ${(lines[i] ?? '').trim().slice(0, 160)}`)
              }
            }
          }
        }
      }
      await walk(base)
      return { hits }
    },
  })

  ctx.tools.register({
    name: 'workshop_capabilities',
    description: '里间只读：这台机器现在真有什么（工具/记忆引擎/货架/单子/基座版本等），现查不靠记忆猜。',
    parameters: {},
    output: {
      schema: { type: 'object', additionalProperties: true, required: ['ok'], properties: { ok: { type: 'boolean' } } },
      render: (_a: unknown, v: unknown) => [{ type: 'text', text: JSON.stringify(v).slice(0, 4000) }],
    },
    async execute(): Promise<unknown> {
      return { ok: true, ...(await deps.capabilities()) }
    },
  })
}
