/**
 * 相似索引的企业档适配器：Chroma（HTTP API v2）。
 *
 * 隔离落在 **metadata 的 where 过滤**上（`tenant/user/entity` 三键），
 * 企业部署可进一步按租户拆 collection——接口不变。
 *
 * 语义与本地实现一致：`search` 返回 `score = 1 - distance`（越大越近）。
 *
 * @module @mozhi/mem-chroma
 */
import type { IndexFilter, IndexMeta, VectorIndex } from '@mozhi/mem-provider'

/** 连接参数。 */
export interface ChromaOptions {
  /** 例如 `http://127.0.0.1:8123` */
  readonly url: string
  /** 集合名；默认 `mem_vectors`。 */
  readonly collection?: string
  readonly tenant?: string
  readonly database?: string
}

interface ChromaQueryResponse {
  ids?: string[][]
  distances?: number[][]
}

/**
 * 建一个 Chroma 向量索引。
 * @param options - 连接参数。
 * @returns 实现 `VectorIndex` 的适配器。
 */
export function openChromaVector(options: ChromaOptions): VectorIndex {
  const base = options.url.replace(/\/$/, '')
  const tenant = options.tenant ?? 'default_tenant'
  const database = options.database ?? 'default_database'
  const collectionName = options.collection ?? 'mem_vectors'
  const root = `${base}/api/v2/tenants/${tenant}/databases/${database}`
  let collectionId: string | undefined

  const call = async (path: string, body?: unknown, method = 'POST'): Promise<unknown> => {
    const response = await fetch(`${root}${path}`, {
      method,
      headers: { 'content-type': 'application/json' },
      ...body === undefined ? {} : { body: JSON.stringify(body) },
    })
    if (!response.ok) {
      const text = await response.text()
      throw new Error(`chroma ${method} ${path} → ${response.status}: ${text.slice(0, 200)}`)
    }
    return response.json()
  }

  /** 集合按名取，取不到就建。 */
  const ensure = async (): Promise<string> => {
    if (collectionId !== undefined) return collectionId
    try {
      const found = await call(`/collections/${collectionName}`, undefined, 'GET') as { id?: string }
      if (typeof found.id === 'string') { collectionId = found.id; return collectionId }
    } catch { /* 不存在，往下建 */ }
    /**
     * 显式指定 **cosine** 空间。
     *
     * Chroma 默认是 L2（平方欧氏距离），`score = 1 - distance` 会变成负分，
     * 语义相近的句子反而拿不到分。实测踩过：同一句改写 distance≈0.96 → score 0.038。
     */
    const created = await call('/collections', {
      name: collectionName,
      get_or_create: true,
      configuration: { hnsw: { space: 'cosine' } },
    }) as { id?: string }
    if (typeof created.id !== 'string') throw new Error('chroma: create collection returned no id')
    collectionId = created.id
    return collectionId
  }

  const whereOf = (filter: IndexFilter): Record<string, unknown> => ({
    $and: [
      { tenant: { $eq: filter.tenantId } },
      { user: { $eq: filter.userHandle } },
      { entity: { $eq: filter.entityId } },
    ],
  })

  return {
    async upsert(id: string, vector: Float32Array, meta: IndexMeta) {
      const collection = await ensure()
      await call(`/collections/${collection}/upsert`, {
        ids: [id],
        embeddings: [Array.from(vector)],
        metadatas: [{ tenant: meta.tenantId, user: meta.userHandle, entity: meta.entityId, kind: meta.kind }],
      })
    },

    async search(vector: Float32Array, k: number, filter: IndexFilter) {
      const collection = await ensure()
      const body: Record<string, unknown> = {
        query_embeddings: [Array.from(vector)],
        n_results: Math.max(1, Math.min(1000, Math.floor(k) || 1)),
        where: whereOf(filter),
      }
      if (filter.kinds !== undefined) {
        body.where = { $and: [whereOf(filter), { kind: { $in: [...filter.kinds] } }] }
      }
      const result = await call(`/collections/${collection}/query`, body) as ChromaQueryResponse
      const ids = result.ids?.[0] ?? []
      const distances = result.distances?.[0] ?? []
      return ids.map((id, index) => ({ id, score: 1 - (distances[index] ?? 1) }))
    },

    async remove(id: string) {
      const collection = await ensure()
      await call(`/collections/${collection}/delete`, { ids: [id] })
    },
  }
}
