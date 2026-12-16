/**
 * 图记忆的注册表桥（R2 第四步，2026-12-16）。
 *
 * ui-copilot 不再自己吃 `@mozhi/mem-graph` 的库：每次调用经 `graphApi()` ——
 * ① 先问 `memoryProviders` 里有没有 `mem-graph` provider（它带一个 `graph` 图面）；
 * ② 没有（没挂插件）→ 回退本地库 `@mozhi/mem-graph`（向后兼容，行为不变）。
 *
 * **为什么每次现取、不存一次**：插件挂载顺序不保证 —— ui-copilot 的 `apply()`
 * 可能在 mem-graph 注册之前跑完。注册表是个 Map，取一次很便宜。
 *
 * @module ui-copilot/graph-hub
 */
import * as direct from '@mozhi/mem-graph'
import type { GraphMemoryProvider } from '@mozhi/mem-graph'

interface HubLike {
  get(name: string): unknown
}

let hub: HubLike | undefined

/** `apply()` 启动时给一次（`memoryProviders` 服务）。 */
export function attachGraphHub(next: HubLike | undefined): void {
  hub = next
}

/** 注册表里的 `mem-graph` provider（没有 / 不是它 → `undefined`）。 */
export function graphProvider(): GraphMemoryProvider | undefined {
  const candidate = hub?.get('mem-graph') as GraphMemoryProvider | undefined
  if (candidate === undefined) return undefined
  if (candidate.manifest?.name !== 'mem-graph') return undefined
  if (candidate.graph === undefined) return undefined
  return candidate
}

/** 图面：注册表里的那个，或者本地库（回退）。 */
export function graphApi(): typeof direct.graph {
  return graphProvider()?.graph ?? direct.graph
}

/** 写作面（PG 档案 + 图真值）：注册表里 provider 的 `writing`，没挂回退本地库。 */
export function writingApi(): typeof direct.writing {
  return graphProvider()?.writing ?? direct.writing
}
