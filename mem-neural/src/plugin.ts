/**
 * The Cordis face of `@mozhi/mem-neural`.
 *
 * Same shape as the light provider's: register with the hub, nothing else. The
 * manifest it brings says `associative: true, durable: false` — which is what the
 * assembly line reads to refuse it for an exact job.
 *
 * @module @mozhi/mem-neural/plugin
 */

import { createNeuralProvider } from './index.js'
import type { NeuralConfig } from './index.js'

/** Cordis plugin name. */
export const name = 'mem-neural'

/** The hub must be mounted before a provider can register itself. */
export const inject = ['memoryProviders']

/** Plugin config: dim, hidden, decayLambda, threshold, capacity. */
export type Config = NeuralConfig

/**
 * Register the provider with the hub.
 * @param ctx - host context carrying `memoryProviders`.
 * @param config - provider knobs, including the decay slider.
 */
export function apply(
  ctx: {
    memoryProviders?: { register(provider: unknown): () => void }
    effect?: (fn: () => () => void) => unknown
  },
  config: Config = {},
): void {
  const hub = ctx.memoryProviders
  if (hub === undefined) {
    throw new Error('mem-neural: ctx.memoryProviders is not mounted')
  }
  const provider = createNeuralProvider(config)
  const register = () => {
    console.log(`[mem-neural] registered provider name=${provider.manifest.name} associative=${provider.manifest.capabilities.associative}`)
    return hub.register(provider)
  }
  if (ctx.effect === undefined) register()
  else ctx.effect(() => register())
}
