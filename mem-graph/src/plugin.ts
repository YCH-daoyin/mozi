/**
 * `@mozhi/mem-graph` 的 Cordis 插件面：登记 provider，别的不做。
 *
 * 跟 `mem-sqlite` / `mem-neural` 一样的形状：`name` + `inject: ['memoryProviders']` +
 * `apply(ctx, config)` → `ctx.memoryProviders.register(provider)`。
 * 连接参数（`GraphStoreConfig`）在这里注入，`ui-copilot` 不再自己读 env 文件。
 *
 * @module @mozhi/mem-graph/plugin
 */
import { configureGraphStores } from './graph.js'
import type { GraphStoreConfig } from './graph.js'
import { createGraphProvider } from './provider.js'

/** Cordis 插件名。 */
export const name = 'mem-graph'

/** 注册表得先挂上。 */
export const inject = ['memoryProviders']

/**
 * 注册 provider 到 hub。
 * @param ctx - 带 `memoryProviders` 的宿主上下文。
 * @param config - 连接参数（profile config 的那一份，空 = 不覆盖）。
 */
export function apply(
  ctx: {
    memoryProviders?: { register(provider: unknown): () => void }
    effect?: (fn: () => () => void) => unknown
  },
  config: GraphStoreConfig = {},
): void {
  /**
   * 空配置**不擦**现有连接设置：ui-copilot 的 `apply()` 可能已经把 profile 的 `stores`
   * 注入进来了（`configureGraphStores` 是整块替换，不是合并）。
   */
  const hasAny = Object.values(config).some(value =>
    typeof value === 'string' ? value.trim() !== '' : value === true)
  if (hasAny) configureGraphStores(config)
  const hub = ctx.memoryProviders
  if (hub === undefined) {
    throw new Error('mem-graph: ctx.memoryProviders is not mounted')
  }
  const provider = createGraphProvider()
  const register = () => {
    console.log(`[mem-graph] registered provider name=${provider.manifest.name}`)
    return hub.register(provider)
  }
  if (ctx.effect === undefined) register()
  else ctx.effect(() => register())
}
