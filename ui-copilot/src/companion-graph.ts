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
 * **写 vs 读的边界（issue #1，2026-12-16 定）**：
 * - **写**（`noteUtterance` / `noteBelief` / `noteWorld` / `noteRelationEvent`）走契约动词
 *   `provider.remember(record)` —— 七种样态里的 `utterance` / `belief` / `world` / `relation`。
 * - **读**（`worldOf` / `beliefAbout` / `beliefHistory` / `relationHistory` / `recentWords` /
 *   `entitiesOf` / `semanticRecall`）仍走 `graph` 具名图面。原因：`recall(text)` 是**按相关性**的动词；
 *   这几条是**结构查询**（按 kind/about 列、按时间排、提到次数聚合、向量近邻），不是同一种语义。
 *   要迁成 `recall` 得先给契约加过滤条件（`about`、无 `text` 的"按时间列"），留作下一版。
 *
 * @module ui-copilot/companion-graph
 */
import * as direct from '@mozhi/mem-graph'
import type { MemoryRecord } from '@mozhi/mem-provider'
import { graphApi, graphProvider } from './graph-hub.js'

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
/**
 * 写路径走**契约动词** `remember(record)`（七种样态），不再调具名图面：
 * `noteUtterance → utterance`、`noteBelief → belief`、`noteWorld → world`、`noteRelationEvent → relation`。
 * 注册表里没有 `mem-graph` provider → 回退具名图面（本地库，行为不变）。
 *
 * 说明：`remember` 契约返回 `void`，这里的 boolean 只表示"这次写有没有被接住"，
 * 不再代表"图上真的落了点"（短句/协议标记的过滤在 mem-graph 里面，调用方本来也没用这个返回值）。
 */
async function rememberRecord(record: MemoryRecord): Promise<boolean> {
  const provider = graphProvider()
  if (provider !== undefined && typeof provider.remember === 'function') {
    await provider.remember(record)
    return true
  }
  return false
}

/** 图上没有租户/用户两维（ns 就是隔离）；跟 mem-graph provider 用同一对中性值。 */
const NEUTRAL_TENANT = 'default'
const NEUTRAL_USER = 'default'

export const noteUtterance: typeof direct.noteUtterance = async (agent, role, text, at, mentions = []) => {
  const handled = await rememberRecord({
    id: `ui-copilot:utterance:${agent}:${at}:${role}`,
    tenantId: NEUTRAL_TENANT, userHandle: NEUTRAL_USER, entityId: agent,
    kind: 'utterance', text, at, importance: 0.5, speaker: role,
    ...(mentions.length > 0 ? { meta: { mentions: mentions.join(',') } } : {}),
  })
  return handled ? true : graphApi().noteUtterance(agent, role, text, at, mentions)
}
export const noteBelief: typeof direct.noteBelief = async (agent, about, content, confidence, at) => {
  const handled = await rememberRecord({
    id: `ui-copilot:belief:${agent}:${about}:${at}`,
    tenantId: NEUTRAL_TENANT, userHandle: NEUTRAL_USER, entityId: agent,
    kind: 'belief', text: content, at, importance: 0.5, about, confidence,
  })
  return handled ? true : graphApi().noteBelief(agent, about, content, confidence, at)
}
export const noteWorld: typeof direct.noteWorld = async (agent, content, kind, at) => {
  const handled = await rememberRecord({
    id: `ui-copilot:world:${agent}:${kind}:${at}`,
    tenantId: NEUTRAL_TENANT, userHandle: NEUTRAL_USER, entityId: agent,
    kind: 'world', text: content, at, importance: 0.5, meta: { worldKind: kind },
  })
  return handled ? true : graphApi().noteWorld(agent, content, kind, at)
}
export const entitiesOf: typeof direct.entitiesOf =
  (...args) => graphApi().entitiesOf(...args)
export const recentWords: typeof direct.recentWords =
  (...args) => graphApi().recentWords(...args)
export const beliefAbout: typeof direct.beliefAbout =
  (...args) => graphApi().beliefAbout(...args)
export const beliefHistory: typeof direct.beliefHistory =
  (...args) => graphApi().beliefHistory(...args)
export const noteRelationEvent: typeof direct.noteRelationEvent = async (agent, who, from, to, why, at) => {
  const handled = await rememberRecord({
    id: `ui-copilot:relation:${agent}:${who}:${at}`,
    tenantId: NEUTRAL_TENANT, userHandle: NEUTRAL_USER, entityId: agent,
    kind: 'relation', text: `${from} → ${to}：${why}`, at, importance: 0.5, about: who,
    meta: { from, to, why },
  })
  return handled ? true : graphApi().noteRelationEvent(agent, who, from, to, why, at)
}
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
