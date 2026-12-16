/**
 * 写作通道：门面。
 *
 * 实现（PG 档案 + 图真值）在 `@mozhi/mem-graph`；
 * 本仓里所有 `from './writing-store.js'` 的引用不用改。
 *
 * **R2 第四步（2026-12-16）**：跟 `companion-graph` 同一条路 —— 每个函数经 `writingApi()`，
 * 先取 `memoryProviders` 里的 `mem-graph` provider（`writing` 写作面），没挂就回退本地库。
 * 见 `graph-hub.ts`。
 *
 * @module ui-copilot/writing-store
 */
import * as direct from '@mozhi/mem-graph'
import { writingApi } from './graph-hub.js'

export type {
  Rows,
  PgChannel,
  PgMissing,
  GraphChannel,
  GraphMissing,
  WritingStoreConfig,
} from '@mozhi/mem-graph'

export const configureWritingStores: typeof direct.configureWritingStores =
  (...args) => writingApi().configureWritingStores(...args)
export const openPg: typeof direct.openPg =
  (...args) => writingApi().openPg(...args)
export const openGraph: typeof direct.openGraph =
  (...args) => writingApi().openGraph(...args)
