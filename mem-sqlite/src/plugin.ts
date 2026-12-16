/**
 * The Cordis face of `@mozhi/mem-sqlite`.
 *
 * A provider package is two things: a library (`createSqliteProvider`) and a plugin
 * (`apply`). Splitting them keeps the library testable without a host, and keeps the
 * plugin thin enough to read in one screen — it registers the provider and nothing
 * else.
 *
 * @module @mozhi/mem-sqlite/plugin
 */

import { FileStore, MemoryStore, createSqliteProvider } from './index.js'
import { RawJournal } from './provenance.js'
import type { SqliteProviderConfig } from './index.js'

/** Cordis plugin name. */
export const name = 'mem-sqlite'

/** The hub must be mounted before a provider can register itself. */
export const inject = ['memoryProviders']

/**
 * Plugin config: the provider's knobs plus where its records live.
 *
 * `filePath` defaults to `$DSH_HOME/mem-sqlite/records.jsonl` when the host passes a
 * home; without one the provider runs in memory and says so at mount — a shopkeeper
 * who forgets across restarts must announce it, not discover it.
 */
export interface Config extends SqliteProviderConfig {
  readonly filePath?: string | undefined
  /**
   * 原话层文件路径。
   *
   * 默认与记录文件并排（`<filePath>.raw.jsonl`）：结论与原话**必须一起长寿**，
   * 一个落盘一个不落盘，就等于"我记得我说过，但我说不清你说什么"。
   */
  readonly rawPath?: string | undefined
}

/**
 * Register the provider with the hub.
 *
 * The hub is resolved structurally (`{ register }`) rather than by importing Cordis:
 * a provider package must not depend on the host just to announce itself.
 * @param ctx - host context carrying `memoryProviders`.
 * @param config - provider knobs.
 * @returns nothing; the registration is disposed with the plugin.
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
    throw new Error('mem-sqlite: ctx.memoryProviders is not mounted')
  }
  const store = config.filePath === undefined
    ? new MemoryStore()
    : new FileStore(config.filePath)
  if (config.filePath === undefined) {
    console.warn('[mem-sqlite] no filePath configured: records live in memory and will not survive a restart')
  }
  const rawPath = config.rawPath ?? (config.filePath === undefined ? undefined : `${config.filePath}.raw.jsonl`)
  const provider = createSqliteProvider(store, { ...config, journal: new RawJournal(rawPath) })
  const register = () => {
    console.log(`[mem-sqlite] registered provider name=${provider.manifest.name} durable=${provider.manifest.capabilities.durable}`
      + `${config.filePath === undefined ? ' store=memory' : ` store=file:${config.filePath}`}`)
    return hub.register(provider)
  }
  if (ctx.effect === undefined) register()
  else ctx.effect(() => register())
}
