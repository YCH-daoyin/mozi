/**
 * 关系索引的企业档适配器：Neo4j。
 *
 * 用 HTTP 事务端点（`/db/{db}/tx/commit`）而不是 bolt 驱动：少一个原生依赖，
 * 部署时只要能访问 7474 即可。**语义与本地 SQLite 实现完全一致**——
 * 两者跑同一份 `index-contract.mjs`，谁不通过谁就不算支持企业档。
 *
 * @module @mozhi/mem-neo4j
 */
import type { GraphIndex, IndexFilter, MemoryEdge, GraphNode } from '@mozhi/mem-provider'

/** 连接参数。 */
export interface Neo4jOptions {
  /** 例如 `http://127.0.0.1:7474` */
  readonly url: string
  readonly user: string
  readonly password: string
  /** 默认 `neo4j`。 */
  readonly database?: string
}

interface TxRow { row: unknown[] }
interface TxResponse { results?: Array<{ columns: string[]; data: TxRow[] }>; errors?: Array<{ code: string; message: string }> }

const keyOf = (node: GraphNode): string => `${node.type}:${node.id}`

/**
 * 建一个 Neo4j 关系索引。
 * @param options - 连接参数。
 * @returns 实现 `GraphIndex` 的适配器。
 */
export function openNeo4jGraph(options: Neo4jOptions): GraphIndex {
  const endpoint = `${options.url.replace(/\/$/, '')}/db/${options.database ?? 'neo4j'}/tx/commit`
  const auth = `Basic ${Buffer.from(`${options.user}:${options.password}`).toString('base64')}`

  const run = async (statement: string, parameters: Record<string, unknown>): Promise<unknown[][]> => {
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: auth },
      body: JSON.stringify({ statements: [{ statement, parameters }] }),
    })
    if (!response.ok) throw new Error(`neo4j http ${response.status}`)
    const body = await response.json() as TxResponse
    if (body.errors !== undefined && body.errors.length > 0) {
      throw new Error(`neo4j: ${body.errors.map(error => `${error.code} ${error.message}`).join('; ')}`)
    }
    return (body.results?.[0]?.data ?? []).map(entry => entry.row)
  }

  const toEdge = (row: unknown[]): MemoryEdge => {
    const [tenantId, userHandle, entityId, subjectType, subjectId, predicate, objectType, objectId, intensity, count, firstSeen, lastSeen, sourceEventId] = row as [
      string, string, string, MemoryEdge['subject']['type'], string, string, MemoryEdge['object']['type'], string,
      number, number, number, number, string | null,
    ]
    return {
      tenantId, userHandle, entityId,
      subject: { type: subjectType, id: subjectId },
      predicate,
      object: { type: objectType, id: objectId },
      intensity, count, firstSeen, lastSeen,
      ...sourceEventId === null ? {} : { sourceEventId },
    }
  }

  const scopeWhere = (filter: IndexFilter | undefined): string =>
    filter === undefined ? '' : ' AND r.tenant = $tenant AND r.user = $user AND r.entity = $entity'

  return {
    async upsertEdge(edge: MemoryEdge) {
      /**
       * MERGE 按 (起点, 谓词, 终点) 唯一；重复出现时
       * 强度取均值、次数 +1、last_seen 前移——与本地实现同一算术。
       */
      await run(`
        MERGE (s:MemNode {key: $subjectKey})
        MERGE (o:MemNode {key: $objectKey})
        MERGE (s)-[r:MEM_EDGE {predicate: $predicate, tenant: $tenant, user: $user, entity: $entity}]->(o)
        ON CREATE SET r.intensity = $intensity, r.count = $count, r.first_seen = $firstSeen, r.last_seen = $lastSeen, r.source_event = $sourceEvent
        ON MATCH SET r.intensity = (r.intensity + $intensity) / 2.0, r.count = r.count + 1, r.last_seen = $lastSeen
      `, {
        subjectKey: keyOf(edge.subject), objectKey: keyOf(edge.object),
        predicate: edge.predicate, tenant: edge.tenantId, user: edge.userHandle, entity: edge.entityId,
        intensity: edge.intensity, count: edge.count,
        firstSeen: edge.firstSeen, lastSeen: edge.lastSeen,
        sourceEvent: edge.sourceEventId ?? null,
      })
    },

    async neighbors(node: GraphNode, depth = 1, filter?: IndexFilter) {
      const maxDepth = Math.max(1, Math.min(5, Math.floor(depth)))
      const parameters: Record<string, unknown> = { key: keyOf(node) }
      if (filter !== undefined) {
        parameters.tenant = filter.tenantId
        parameters.user = filter.userHandle
        parameters.entity = filter.entityId
      }
      // 无向展开，深度由变长路径表达；返回路径上的每条边
      const rows = await run(`
        MATCH path = (start:MemNode {key: $key})-[:MEM_EDGE*1..${maxDepth}]-(other:MemNode)
        UNWIND relationships(path) AS r
        WITH DISTINCT r
        WHERE true${scopeWhere(filter)}
        RETURN r.tenant, r.user, r.entity,
               split(startNode(r).key, ':')[0], split(startNode(r).key, ':')[1],
               r.predicate,
               split(endNode(r).key, ':')[0], split(endNode(r).key, ':')[1],
               r.intensity, r.count, r.first_seen, r.last_seen, r.source_event
      `, parameters)
      return rows.map(toEdge)
    },

    async query(named: string, params: Readonly<Record<string, unknown>>) {
      if (named === 'top_objects') {
        const rows = await run(`
          MATCH (s:MemNode)-[r:MEM_EDGE]->(o:MemNode)
          WHERE r.tenant = $tenant AND r.user = $user AND r.entity = $entity AND r.predicate = $predicate
          RETURN split(o.key, ':')[0] AS type, split(o.key, ':')[1] AS id, sum(r.count) AS hits, avg(r.intensity) AS intensity
          ORDER BY hits DESC LIMIT $limit
        `, {
          tenant: params.tenantId, user: params.userHandle, entity: params.entityId,
          predicate: String(params.predicate ?? ''), limit: Number(params.limit ?? 10),
        })
        return rows.map(row => ({ type: row[0], id: row[1], hits: row[2], intensity: row[3] }))
      }
      if (named === 'recent_edges') {
        const rows = await run(`
          MATCH (s:MemNode)-[r:MEM_EDGE]->(o:MemNode)
          WHERE r.tenant = $tenant AND r.user = $user AND r.entity = $entity
          RETURN split(s.key, ':')[0], split(s.key, ':')[1], r.predicate,
                 split(o.key, ':')[0], split(o.key, ':')[1], r.intensity, r.count, r.last_seen
          ORDER BY r.last_seen DESC LIMIT $limit
        `, {
          tenant: params.tenantId, user: params.userHandle, entity: params.entityId,
          limit: Number(params.limit ?? 20),
        })
        return rows.map(row => ({
          subject_type: row[0], subject_id: row[1], predicate: row[2],
          object_type: row[3], object_id: row[4], intensity: row[5], count: row[6], last_seen: row[7],
        }))
      }
      throw new Error(`neo4j query(): 未注册的命名查询 "${named}"（已注册：top_objects / recent_edges）`)
    },
  }
}
