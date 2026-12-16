/**
 * 图记忆：门面。
 *
 * 实现（连接 + Cypher + Chroma + 嵌入）在 `@mozhi/mem-graph`；
 * 本仓里所有 `from './companion-graph.js'` 的引用不用改。
 *
 * **R2 第四步（2026-12-16）**：不再直接吃库 —— 每个函数经 `graphApi()`，
 * 先取 `memoryProviders` 里的 `mem-graph` provider（`graph` 图面），没挂就回退本地库。
 * 见 `graph-hub.ts`。
 *
 * @module ui-copilot/companion-graph
 */
import * as direct from '@mozhi/mem-graph'
import { graphApi } from './graph-hub.js'

export type { GraphSnapshot, GraphStoreConfig, SayRole } from '@mozhi/mem-graph'

export const configureGraphStores: typeof direct.configureGraphStores =
  (...args) => graphApi().configureGraphStores(...args)
export const graphReady: typeof direct.graphReady =
  (...args) => graphApi().graphReady(...args)
export const embed: typeof direct.embed =
  (...args) => graphApi().embed(...args)
export const chromaReady: typeof direct.chromaReady =
  (...args) => graphApi().chromaReady(...args)
export const reconcileChroma: typeof direct.reconcileChroma =
  (...args) => graphApi().reconcileChroma(...args)
export const isSameQuestion: typeof direct.isSameQuestion =
  (...args) => graphApi().isSameQuestion(...args)
export const semanticRecall: typeof direct.semanticRecall =
  (...args) => graphApi().semanticRecall(...args)
export const noteUtterance: typeof direct.noteUtterance =
  (...args) => graphApi().noteUtterance(...args)
export const noteBelief: typeof direct.noteBelief =
  (...args) => graphApi().noteBelief(...args)
export const noteWorld: typeof direct.noteWorld =
  (...args) => graphApi().noteWorld(...args)
export const entitiesOf: typeof direct.entitiesOf =
  (...args) => graphApi().entitiesOf(...args)
export const recentWords: typeof direct.recentWords =
  (...args) => graphApi().recentWords(...args)
export const beliefAbout: typeof direct.beliefAbout =
  (...args) => graphApi().beliefAbout(...args)
export const beliefHistory: typeof direct.beliefHistory =
  (...args) => graphApi().beliefHistory(...args)
export const noteRelationEvent: typeof direct.noteRelationEvent =
  (...args) => graphApi().noteRelationEvent(...args)
export const relationHistory: typeof direct.relationHistory =
  (...args) => graphApi().relationHistory(...args)
export const worldOf: typeof direct.worldOf =
  (...args) => graphApi().worldOf(...args)
export const mentionsIn: typeof direct.mentionsIn =
  (...args) => graphApi().mentionsIn(...args)
export const graphSnapshot: typeof direct.graphSnapshot =
  (...args) => graphApi().graphSnapshot(...args)
export const removeGraphRecord: typeof direct.removeGraphRecord =
  (...args) => graphApi().removeGraphRecord(...args)
export const forgetGraphAll: typeof direct.forgetGraphAll =
  (...args) => graphApi().forgetGraphAll(...args)
