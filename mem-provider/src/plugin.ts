/**
 * The hub as a Cordis plugin.
 *
 * Providers announce themselves into `ctx.memoryProviders`; the factory asks that
 * service what is mounted. Keeping the hub in this package (rather than a fourth
 * package) is deliberate: the contract and the registry change together, and a
 * registry that disagrees with the contract is worse than no registry.
 *
 * @module @mozhi/mem-provider/plugin
 */

import { ProviderHub } from './hub.js'

/** Cordis plugin name. */
export const name = 'mem-provider'

/**
 * Mount the registry.
 *
 * Declared structurally: this package must not depend on the host just to be a
 * plugin, so an object with `provide`/`effect` is enough.
 * @param ctx - host context.
 */
export function apply(ctx: {
  provide?: (key: string, value: unknown) => void
  effect?: (fn: () => () => void) => unknown
  memoryProviders?: unknown
}): void {
  const hub = new ProviderHub()
  if (typeof ctx.provide !== 'function') {
    // A bare object (tests, scripts): attach the registry directly.
    ctx.memoryProviders = hub
    return
  }
  try {
    ctx.provide('memoryProviders', hub)
  } catch (error) {
    // Someone else already owns the registry; two registries would disagree, and a
    // disagreement here means the factory and the agents use different memories.
    console.error(`[mem-provider] memoryProviders already mounted: ${String(error)}`)
  }
}
