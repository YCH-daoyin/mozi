/**
 * 图记忆：**一句话不只是字符串，它是跟人、跟物、跟念头连在一起的一个点。**
 *
 * 这一层是照着旧项目的 `graph_memory.py` 接的：那套东西记的是
 * 「谁说了什么」「提到了谁」「跟谁有关系」「他信什么」「他能做什么」——
 * 一张网，不是一堆字段。
 *
 * 三条硬规矩：
 *
 * 一、**命名空间隔离**。本机的 Neo4j 是社区版（只有一个库），
 *    所以这里的每一个标签都以 `Mozhi` 开头、每个节点都带 `ns`。
 *    旧项目那边是 `Utterance`/`Entity`/`Agent`，两边**物理上不相交**。
 * 二、**只记发生过的事**。没人说的话不写；抽不出实体就不抽，不硬凑。
 * 三、**写不进去不能拦住说话**。图挂了就降级，别让"记不住"变成"说不了"。
 *
 * @module ui-copilot/companion-graph
 */

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'

/**
 * 连接参数：**profile config → 环境变量 → ~/.dsh/ui-copilot/neo4j.env**。
 *
 * 2026-12-16 加了第一级：原来只认环境变量和那个 env 文件，而文件路径按
 * `homedir()` 写死 —— host 和数据库不在同一台机器（容器/别的用户）就断。
 * 现在 profile 的 `cordis.patch.yml` 里 `ui-copilot` 的 `config.stores` 缺省空串 = 不覆盖。
 */
export interface GraphStoreConfig {
  readonly http?: string
  readonly user?: string
  readonly password?: string
  readonly ns?: string
  readonly chromaUrl?: string
  readonly chromaDisabled?: boolean
  readonly embedUrl?: string
  readonly embedModel?: string
}

let storeConfig: GraphStoreConfig = {}

/** `apply()` 启动时调一次。空串/未给 = 不覆盖（向后兼容老读法）。 */
export function configureGraphStores(next: GraphStoreConfig): void {
  const clean: Record<string, string | boolean> = {}
  for (const [key, value] of Object.entries(next)) {
    if (typeof value === 'boolean') { clean[key] = value; continue }
    if (typeof value === 'string' && value.trim() !== '') clean[key] = value.trim()
  }
  storeConfig = clean as GraphStoreConfig
  cached = undefined
}

interface GraphConfig {
  readonly http: string
  readonly user: string
  readonly password: string
  readonly ns: string
}

let cached: GraphConfig | null | undefined

function config(): GraphConfig | null {
  if (cached !== undefined) return cached
  const env = process.env
  let http = storeConfig.http ?? env.NEO4J_HTTP ?? ''
  let user = storeConfig.user ?? env.NEO4J_USER ?? 'neo4j'
  let password = storeConfig.password ?? env.NEO4J_PASSWORD ?? ''
  let ns = storeConfig.ns ?? env.NEO4J_NS ?? 'mozhi'
  if (http === '' || password === '') {
    try {
      const raw = readFileSync(join(homedir(), '.dsh', 'ui-copilot', 'neo4j.env'), 'utf8')
      for (const line of raw.split('\n')) {
        /** 键名里有数字（`NEO4J_HTTP`），别只写成 `[A-Z_]`——那一版读不到任何一行。 */
        const hit = /^\s*([A-Z0-9_]+)\s*=\s*(.*)$/.exec(line)
        if (hit === null) continue
        const key = hit[1] ?? ''
        const value = (hit[2] ?? '').trim()
        if (key === 'NEO4J_HTTP') http = value
        else if (key === 'NEO4J_USER') user = value
        else if (key === 'NEO4J_PASSWORD') password = value
        else if (key === 'NEO4J_NS') ns = value
      }
    } catch {
      cached = null
      return null
    }
  }
  cached = http === '' || password === '' ? null : { http, user, password, ns }
  return cached
}

/** 图库现在能不能用（给面板和日志说一句实话）。 */
export function graphReady(): boolean {
  return config() !== null
}

/**
 * 跑一句 Cypher。
 *
 * 用 HTTP 接口而不是 bolt 驱动：这样不用多装一个依赖，
 * 而且失败时能拿到明确的错误文本，不至于在驱动里闷着。
 * @param statement - Cypher。
 * @param params - 参数（永远用参数，不拼字符串）。
 * @returns 行数据；连不上或出错就是空数组。
 */
async function run(statement: string, params: Record<string, unknown> = {}): Promise<unknown[][]> {
  const conf = config()
  if (conf === null) return []
  try {
    const auth = `Basic ${Buffer.from(`${conf.user}:${conf.password}`, 'utf8').toString('base64')}`
    const response = await fetch(`${conf.http}/db/neo4j/tx/commit`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: auth },
      body: JSON.stringify({ statements: [{ statement, parameters: params }] }),
      signal: AbortSignal.timeout(8000),
    })
    if (!response.ok) return []
    const body = await response.json() as { results?: { data?: { row?: unknown[] }[] }[]; errors?: unknown[] }
    if ((body.errors ?? []).length > 0) return []
    return (body.results?.[0]?.data ?? []).map(row => row.row ?? [])
  } catch {
    return []
  }
}

/**
 * 向量：**模糊记忆靠这个，不靠字面。**
 *
 * 本机 `11434` 上跑着 Ollama，装了 `bge-m3`（1024 维，中文强）。
 * 一句话进来就先算向量，存进 Neo4j 节点的 `embedding` 属性；
 * 回忆时把问句也算一遍，用 `db.index.vector.queryNodes` 按余弦找最近的几条。
 *
 * **这才是"上次那个事"能找回来的原因**——字面一个字都不重合，余弦也能把它们拉到一起。
 */
const embedUrl = (): string => storeConfig.embedUrl ?? process.env.OLLAMA_EMBED_URL ?? 'http://127.0.0.1:11434/api/embeddings'
const embedModel = (): string => storeConfig.embedModel ?? process.env.OLLAMA_EMBED_MODEL ?? 'bge-m3:latest'
/** 向量索引名（跟 `companion-graph` 一起在本机建好，维度写死 1024）。 */
const VECTOR_INDEX = 'mozhi_utterance_vec'

/**
 * 算一段文字的向量。
 * @param text - 原话（太长就截前 1000 字，够表达意思了）。
 * @returns 1024 个浮点数；算不出来就是 null（**算不出来就不存，别存个零向量冒充**）。
 */
export async function embed(text: string): Promise<number[] | null> {
  const clean = text.trim().slice(0, 1000)
  if (clean === '') return null
  try {
    const response = await fetch(embedUrl(), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ model: embedModel(), prompt: clean }),
      signal: AbortSignal.timeout(15_000),
    })
    if (!response.ok) return null
    const body = await response.json() as { embedding?: unknown }
    const vector = body.embedding
    return Array.isArray(vector) && vector.length > 0 ? vector.map(Number) : null
  } catch {
    return null
  }
}

/**
 * **Chroma：专业的那个向量库。**
 *
 * 它本来就在机器上（`chromadb/chroma:latest` 镜像拉过），但一次没起、一行没接——
 * 跟 mem-neural 一样是个摆设。现在起在 `127.0.0.1:8000`，数据落在 `~/.dsh/chroma`。
 *
 * 分工：
 * - **Chroma** 管"按意思找"——专业向量库，带 metadata 过滤（只找她自己的话）。
 * - **Neo4j 向量索引**留作兜底（Chroma 挂了还能查），也方便"在图上按向量走一步"。
 *
 * 两边用**同一个 embedding**（bge-m3），否则向量空间不一致，距离没有意义。
 */
const chromaBase = (): string => storeConfig.chromaUrl ?? process.env.CHROMA_URL ?? 'http://127.0.0.1:8000/api/v2'
const CHROMA_TENANT = 'default_tenant'
const CHROMA_DB = 'default_database'
const CHROMA_COLLECTION = 'mozhi_utterance'
let chromaCollectionId: string | null | undefined

/** Chroma 现在能不能用。 */
export function chromaReady(): boolean {
  if (storeConfig.chromaDisabled === true) return false
  return process.env.CHROMA_DISABLED !== '1'
}

/**
 * 拿到集合 id（第一次去问，之后记住）。
 * @returns 集合 id；连不上或没有这个集合就是 null。
 */
async function chromaCollection(): Promise<string | null> {
  if (chromaCollectionId !== undefined) return chromaCollectionId
  /**
   * **失败不许缓存成 null。**
   *
   * 踩过（2026-11-23 凌晨，老板："还是把向量库给我弄丢了"）：
   * 原来的写法是"查到就存起来，查不到也存 null"。
   * 于是一次网络抖动 / 服务重启之后，`chromaCollectionId` 被钉成 null，
   * **之后每一条写入都直接 return false，再也不重试**，而且没有任何日志。
   *
   * 实测后果：Neo4j 里她的原话 1148 条、最新到 00:31；
   * Chroma 里同一个人停在 22:12——两个多小时、几十轮对话，向量一条没进。
   *
   * 现在：只有成功才缓存；失败记一次（限流），下次调用重试。
   * 重试间隔 60 秒——不让它每句话都去打一次死掉的服务。
   */
  try {
    const response = await fetch(
      `${chromaBase()}/tenants/${CHROMA_TENANT}/databases/${CHROMA_DB}/collections/${CHROMA_COLLECTION}`,
      { signal: AbortSignal.timeout(4000) },
    )
    if (!response.ok) {
      warnChroma(`collection 查询失败 http=${response.status}`)
      return null
    }
    const body = await response.json() as { id?: string }
    if (typeof body.id !== 'string') {
      warnChroma('collection 返回里没有 id')
      return null
    }
    chromaCollectionId = body.id
    return chromaCollectionId
  } catch (error) {
    warnChroma(`连不上：${String((error as Error)?.message ?? error).slice(0, 60)}`)
    return null
  }
}

/** Chroma 的失败以前全被 `.catch(() => false)` 吃掉。一分钟最多说一次，别刷屏。 */
let chromaWarnAt = 0
function warnChroma(why: string): void {
  const now = Date.now()
  if (now - chromaWarnAt < 60_000) return
  chromaWarnAt = now
  console.log(`[ui-copilot] chroma.unavailable why=${why}（向量写入暂停，稍后自动重试）`)
}

/**
 * 往 Chroma 里 upsert 一条（带 agent/role/at 元数据，查的时候好过滤）。
 * @param agent - 谁说的。
 * @param id - 唯一 id（跟图里的节点同一个）。
 * @param role - 谁说的（user/assistant）。
 * @param text - 原话。
 * @param at - 什么时候。
 * @param vector - 已经算好的向量（复用，别再算一遍）。
 * @returns 成功没有。
 */
async function chromaUpsert(
  agent: string, id: string, role: string, text: string, at: number, vector: readonly number[],
): Promise<boolean> {
  const collection = await chromaCollection()
  if (collection === null) return false
  try {
    const response = await fetch(`${chromaBase()}/tenants/${CHROMA_TENANT}/databases/${CHROMA_DB}/collections/${collection}/upsert`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        ids: [id],
        embeddings: [vector],
        documents: [text],
        metadatas: [{ agent, role, at }],
      }),
      signal: AbortSignal.timeout(8000),
    })
    if (!response.ok) {
      warnChroma(`upsert http=${response.status}`)
      return false
    }
    return true
  } catch (error) {
    warnChroma(`upsert 抛错：${String((error as Error)?.message ?? error).slice(0, 50)}`)
    return false
  }
}

/**
 * **增量对账：把图里有、Chroma 里没有的补齐。**
 *
 * 为什么需要它：Chroma 挂过的两次（collection id 缓存成 null、写超时），
 * 都是"图在长、索引不动"，而且没有任何报错。靠写入路径保证一致性，
 * 在副存储上是做不到的——所以改成"定期对账"。
 *
 * 算法（incremental reconciliation，arXiv 2307.08381 那个思路的简化）：
 *   1. 记一个水位 `lastAt`（上次同步到哪个时间点）
 *   2. 从图里取 `at > lastAt` 且带 embedding 的原话
 *   3. 批量 upsert 进 Chroma
 *   4. 水位推进到最后一条
 * 幂等：id 跟图里同一个，重复补只是覆盖。
 *
 * @param limit - 一次最多补多少条（别一次拉太多把内存撑爆）。
 * @returns 这次补了多少条。
 */
export async function reconcileChroma(limit = 500): Promise<number> {
  if (!chromaReady()) return 0
  const conf = config()
  if (conf === null) return 0
  const collection = await chromaCollection()
  if (collection === null) return 0
  const since = readSyncWatermark()
  const rows = await run(
    `MATCH (u:MozhiUtterance)
     WHERE u.at > $since AND u.embedding IS NOT NULL AND size(u.embedding) > 0
     RETURN u.id AS id, u.role AS role, u.text AS text, u.at AS at, u.embedding AS embedding
     ORDER BY u.at ASC LIMIT $limit`,
    { since, limit },
  ).catch(() => [] as unknown[][])
  if (rows.length === 0) return 0
  /** `run` 返回的是二维数组（每行是一条语句的列），按列序取。 */
  let done = 0
  let lastAt = since
  for (let index = 0; index < rows.length; index += 50) {
    const batch = rows.slice(index, index + 50)
    let ok = true
    for (const row of batch) {
      const [id, role, text, at, embedding] = row as [string, string, string, number, number[]]
      const agent = String(id).split(':')[1] ?? ''
      const wrote = await chromaUpsert(agent, String(id), String(role), String(text), Number(at), embedding)
      if (!wrote) { ok = false; break }
      done += 1
      lastAt = Math.max(lastAt, Number(at))
    }
    if (!ok) break
  }
  if (done > 0) {
    writeSyncWatermark(lastAt)
    console.log(`[ui-copilot] chroma.reconcile ns=${conf.ns} filled=${done} watermark=${lastAt}`)
  }
  return done
}

/** 水位存在一个小文件里：它只是"同步到哪儿了"，丢了最多重补一遍，无副作用。 */
function watermarkPath(): string {
  return join(homedir(), '.dsh', 'ui-copilot', 'chroma-sync.json')
}
function readSyncWatermark(): number {
  try {
    const raw = readFileSync(watermarkPath(), 'utf8')
    const value = Number((JSON.parse(raw) as { lastAt?: number }).lastAt ?? 0)
    return Number.isFinite(value) ? value : 0
  } catch { return 0 }
}
function writeSyncWatermark(lastAt: number): void {
  try {
    mkdirSync(dirname(watermarkPath()), { recursive: true })
    writeFileSync(watermarkPath(), JSON.stringify({ lastAt, at: Date.now() }), 'utf8')
  } catch { /* 写不进去就下次重补，不影响正确性 */ }
}

/**
 * 按意思找话（不是按字）。
 * @param agent - 谁的记忆。
 * @param query - 她问的那句。
 * @param limit - 最多几条。
 * @returns 找到的话 + 相似度；找不到就是空。
 */
/**
 * 这句话是不是"他自己刚问的那句"。
 *
 * 只比精确相等不够：他这回问"……哪一种吗"，库里存的是"……哪一种吗？"，
 * 差一个标点就漏过去，于是他的问句被当成证据捞回来。
 * 判据放宽到"互相包含且重合部分够长（>=8 字）"——短句不这样比，免得误伤。
 */
export function isSameQuestion(candidate: string, exclude?: string): boolean {
  const a = candidate.trim().replace(/[\s，。？！、,.?!]/g, '')
  const b = (exclude ?? '').trim().replace(/[\s，。？！、,.?!]/g, '')
  if (b === '') return false
  if (a === b) return true
  const shorter = a.length <= b.length ? a : b
  const longer = a.length <= b.length ? b : a
  return shorter.length >= 8 && longer.includes(shorter)
}

export async function semanticRecall(
  agent: string,
  query: string,
  limit = 6,
  /** 要排除的原话（通常是"他刚问的那句"）：**别把问句自己当成答案找回来**。 */
  exclude?: string,
): Promise<{ text: string; role: string; at: number; score: number }[]> {
  const conf = config()
  if (conf === null) return []
  const vector = await embed(query)
  if (vector === null) return []
  /**
   * **先问 Chroma**（专业库，`where` 直接过滤到她自己的话）。
   *
   * 拿不到才回落 Neo4j 的向量索引——两条路用同一个 embedding，结果可比。
   */
  const collection = await chromaCollection()
  if (collection !== null) {
    try {
      const response = await fetch(`${chromaBase()}/tenants/${CHROMA_TENANT}/databases/${CHROMA_DB}/collections/${collection}/query`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          query_embeddings: [vector],
          /**
           * **多要几倍再筛。**
           *
           * 踩过：只要 `limit` 条，而这四条恰好全是"问句自己"，
           * 过滤完就成了空——真正那句"我妈住院了"排在第 6 位，根本没机会上来。
           * 先多取，再剔，再截。
           */
          /**
           * 取这么多条，是因为**要剔掉的（问句、自指）可能占满前面一大截**。
           * 实测：问句能霸占前十几名（相似度 0.8~1.0），真正那句话排在第 20 名开外。
           * 少取一点，答案就永远浮不上来。
           */
          n_results: Math.max(limit * 8, 40),
          where: { agent },
          include: ['documents', 'metadatas', 'distances'],
        }),
        signal: AbortSignal.timeout(8000),
      })
      if (response.ok) {
        const body = await response.json() as {
          documents?: string[][]
          metadatas?: { role?: string; at?: number }[][]
          distances?: number[][]
        }
        const docs = body.documents?.[0] ?? []
        const metas = body.metadatas?.[0] ?? []
        const dists = body.distances?.[0] ?? []
        const hits = docs.map((text, index) => ({
          text,
          role: metas[index]?.role ?? '',
          at: Number(metas[index]?.at ?? 0),
          /** Chroma 给的是余弦**距离**（越小越像），翻成相似度好跟 Neo4j 那边对齐。 */
          score: 1 - Number(dists[index] ?? 1),
        }))
          /**
           * **把"问句自己"剔掉。**
           *
           * 踩过：他反复问"那件让我发愁的事"，语义检索每次都把这几个问句原样找回来
           * （0.78 相似），真正的那句"我妈住院了，心里堵得慌"被挤在后面——
           * 她于是答"想不起来了"。**问题不是她记不住，是检索出来的全是问题本身。**
           */
          /**
           * **剔除"他自己这句问话"。**
           *
           * 踩过（2026-11-24 21:0x）：只做精确相等比对，而他这次问的是
           * "昨天我说要带酒来，你记得是哪一种吗"，库里存的那句少一个问号——
           * 没相等，于是**他自己的问句成了相似度最高的一条证据**（0.68），
           * 真正该用的"下次我给你带点法国红葡萄酒"被挤到第三。
           */
          .filter(row => !isSameQuestion(row.text, exclude))
          .filter(row => row.score < 0.93)
          .filter(row => !isQuestion(row.text, row.role))
          /**
           * **太短的碎片不是证据。**
           *
           * 踩过（2026-11-24 20:5x，老板问"为什么记忆里查不到东西"）：
           * 库里 2402 条，中位 25 字，但**最短 3 字**（"想。""过来坐。"）。
           * 这类短句在余弦空间里跟谁都"有点像"，于是挤掉真正的长句——
           * 取证官拿到的证据是「想。」，她当然答不出东西。
           *
           * 8 字以下的不进证据。宁可少一条，不要一条空话。
           */
          .filter(row => row.text.trim().length >= 8)
          .slice(0, limit)
        if (hits.length > 0) return hits
      }
    } catch {
      /* Chroma 挂了就往下走 Neo4j */
    }
  }
  /**
   * `k` 多要几倍：向量索引只能按全局最近取，`ns` 过滤得放在后面做。
   * 不多要，就会被她自己的旧命名空间之外的东西挤掉。
   */
  const rows = await run(
    `CALL db.index.vector.queryNodes('${VECTOR_INDEX}', $k, $vec)
     YIELD node, score
     WHERE node.ns = $ns AND node.id STARTS WITH $prefix
     RETURN node.text AS text, node.role AS role, node.at AS at, score
     ORDER BY score DESC LIMIT $limit`,
    /** 只在她自己的话里找：`id` 以 `ns:她的名字:` 开头。 */
    { ns: conf.ns, prefix: `${conf.ns}:${agent}:`, k: Math.max(limit * 4, 12), vec: vector, limit },
  )
  return rows.map(row => ({
    text: String(row[0] ?? ''),
    role: String(row[1] ?? ''),
    at: Number(row[2] ?? 0),
    score: Number(row[3] ?? 0),
  }))
    /**
     * **兜底这条路也要剔自指。**
     *
     * 踩过：Chroma 那边剔掉之后结果为空，代码落到 Neo4j 兜底——
     * 而兜底没有剔除，于是"问题本身"又原样回来了（相似度 1.00）。
     * 两条路得守同一条规矩，不然等于没修。
     */
    .filter(row => row.text.trim() !== '' && !isSameQuestion(row.text, exclude) && row.score < 0.93)
    .filter(row => !isQuestion(row.text, row.role))
    /** 跟 Chroma 那条守同一条规矩：短碎片不算证据。 */
    .filter(row => row.text.trim().length >= 8)
}

/**
 * 这句话是不是"在提问"，而不是"在说一件事"。
 *
 * **问句不是记忆的内容，是提问这个动作本身。**
 * 踩过：他反复问"那件让我发愁的事是什么"，检索每次都把这几个问句原样找回来
 * （相似度 0.80～1.00），真正那句"我妈住院了，心里堵得慌"永远排在十六名之外——
 * 她于是答"想不起来了"。**问题不是她记不住，是问句把答案挤出去了。**
 * @param text - 原话。
 * @param role - 谁说的。
 * @returns true = 这是个问句，检索时跳过。
 */
function isQuestion(text: string, role: string): boolean {
  if (role !== 'user') return false
  return /[？?]\s*$/.test(text.trim())
}

/** 她说的一句话是什么角色。 */
export type SayRole = 'user' | 'assistant'

/**
 * 记一句话。
 *
 * 一句话到一个点上、再连回说话的人——**这就是"我记得我说过什么"能对得上的原因**。
 * @param agent - 谁说的（实体名）。
 * @param role - 是老板说的，还是她说的。
 * @param text - 原话。
 * @param at - 什么时候。
 * @param mentions - 这句话里提到了谁/什么（精确匹配出来的，不是猜的）。
 */
export async function noteUtterance(
  agent: string,
  role: SayRole,
  text: string,
  at: number,
  mentions: readonly string[] = [],
): Promise<boolean> {
  const conf = config()
  if (conf === null) return false
  const clean = text.trim().slice(0, 2000)
  if (clean === '') return false
  /**
   * **短句不入库。**
   *
   * 踩过（2026-11-24 20:5x）：库里 2402 条里混着"想。""过来坐。"这种 3 字碎片，
   * 它们在余弦空间里跟任何查询都"有点像"，把真正的长句挤下去——
   * 于是取证官拿到的证据是「想。」。
   *
   * 8 字以下不存：这些话在窗口里就够了，进库只会变成噪声。
   * （写日记、记事实走的是别的路，不受这条影响。）
   */
  if ([...clean].length < 8) return false
  /**
   * **带协议标记的话不入库。**
   *
   * 2026-11-28 17:14 老板贴的对话：她的回复里出现了
   *   `<tool_call>web_search<tool_call>金瓶梅 第一卷 第一回 内容 梗概</tool_call>`
   * 那是模型用文本模仿工具调用（它想要一只自己手上没有的手）。
   *
   * 更糟的是：这句话**被当成"她怎么说话"的样本存进了库**，
   * 下一轮又出现在【你以前这个调子的起手】里，于是她照着学了一遍。
   * 一次协议泄漏，喂回来的是一整段"她自己"的假声音。
   *
   * 所以：带尖括号标记的话，不入库。宁可少一条样本，不许存一句机器话。
   */
  if (/<\/?[a-z_][\w:-]*>/i.test(clean)) return false
  const id = `${conf.ns}:${agent}:${at}:${role}`
  /**
   * **先算向量，再落图。**
   *
   * 算不出来（Ollama 没起、模型没装）就照常存节点——只是这条话将来只能用字面找。
   * 不编一个零向量来充数：那会让余弦全是 0，把所有东西都拉到一起。
   */
  const vector = await embed(clean)
  const rows = await run(
    `MERGE (a:MozhiAgent {ns:$ns, id:$agent})
     CREATE (u:MozhiUtterance {ns:$ns, id:$id, role:$role, text:$text, at:$at, embedding:$embedding})
     CREATE (a)-[:SAID {ns:$ns}]->(u)
     RETURN 1 AS ok`,
    { ns: conf.ns, agent, id, role, text: clean, at, embedding: vector },
  )
  if (rows.length === 0) return false
  /**
   * **向量那份不阻塞主流程，也不靠它保命。**
   *
   * 原来这里是 `await chromaUpsert(...)`：Chroma 一慢，整轮对话就跟着慢；
   * 它一失败，这条话就只在图里，而没人知道。
   *
   * 现在：图是**唯一真相源**，Chroma 是**派生索引**。
   * 写不进去不要紧——`reconcileChroma()` 每十分钟会照图补一遍。
   * 这是搜索结果索引的标准做法（索引可从主库重建），也是
   * arXiv 2307.08381 说的 incremental reconciliation：
   * 不要求"同时成功"，只要"最终对得上"。
   */
  if (vector !== null) void chromaUpsert(agent, id, role, clean, at, vector).catch(() => false)
  for (const name of mentions.slice(0, 8)) {
    await run(
      `MATCH (u:MozhiUtterance {ns:$ns, id:$id})
       MERGE (e:MozhiEntity {ns:$ns, name:$name})
       MERGE (u)-[:MENTIONED {ns:$ns}]->(e)`,
      { ns: conf.ns, id, name },
    )
  }
  return true
}

/**
 * 记一条信念：**他信什么，她信什么。**
 *
 * 跟"事实卡"的区别：信念带 `confidence`，会随证据变；
 * 事实是"他叫老赵"，信念是"老赵这人靠得住"。
 * @param agent - 谁的念头。
 * @param about - 关于谁（没有对象就是空串）。
 * @param content - 信念内容（她的原话）。
 * @param confidence - 她自报的把握（0..1）。
 * @param at - 什么时候。
 */
export async function noteBelief(
  agent: string,
  about: string,
  content: string,
  confidence: number,
  at: number,
): Promise<boolean> {
  const conf = config()
  if (conf === null) return false
  const clean = content.trim().slice(0, 300)
  if (clean === '') return false
  const id = `${conf.ns}:belief:${agent}:${about}:${clean.slice(0, 40)}`

  /**
   * **信念会自迭代，不是换个字就算新信念。**
   *
   * 三步：
   * 1. 同一句话再次被确认（id 相同）→ **加固**：confidence 往上报一点，记一次事件
   * 2. 同一人身上出现了**另一句话**（同 about、内容不同）→ **取代**：
   *    旧的 `active = false` 并记 `supersededBy`，新的上架。旧的**不删**——
   *    "她以前怎么看这个人"是可以查的，那才叫成长，不是覆盖。
   * 3. 每一次变动都留一条 `MozhiBeliefEvent`，带时间与原因（为什么变了）。
   */
  const existing = await run(
    `MATCH (b:MozhiBelief {ns:$ns, id:$id}) RETURN b.confidence AS c`,
    { ns: conf.ns, id },
  )
  const previousConfidence = existing.length === 0 ? undefined : Number(existing[0]?.[0] ?? 0)

  /** 同一人身上还活着的旧信念：内容跟这句不一样的，全部下架。 */
  const superseded = await run(
    `MATCH (b:MozhiBelief {ns:$ns, agent:$agent, about:$about})
     WHERE b.active = true AND b.id <> $id
     SET b.active = false, b.supersededBy = $id, b.supersededAt = $at
     RETURN b.id AS id, b.content AS content`,
    { ns: conf.ns, agent, about, id, at },
  )

  const rows = await run(
    `MERGE (a:MozhiAgent {ns:$ns, id:$agent})
     MERGE (b:MozhiBelief {ns:$ns, id:$id})
       ON CREATE SET b.at = $at, b.createdAt = $at
     SET b.content = $content, b.agent = $agent, b.about = $about,
         b.confidence = $confidence, b.updatedAt = $at, b.active = true
     MERGE (a)-[:BELIEVES {ns:$ns}]->(b)
     ${about === '' ? '' : `MERGE (t:MozhiAgent {ns:$ns, id:$about}) MERGE (b)-[:ABOUT {ns:$ns}]->(t)`}
     RETURN 1 AS ok`,
    { ns: conf.ns, agent, id, content: clean, confidence, at, about },
  )
  if (rows.length === 0) return false

  /** 事件：加固 / 取代。**每一次变动都要能查"她什么时候、为什么改的主意"**。 */
  const kind = previousConfidence === undefined ? 'born' : 'strengthen'
  await run(
    `MATCH (b:MozhiBelief {ns:$ns, id:$id})
     CREATE (e:MozhiBeliefEvent {ns:$ns, kind:$kind, at:$at,
       from:$from, to:$to, why:$why})
     CREATE (b)-[:CHANGED]->(e)`,
    {
      ns: conf.ns, id, kind, at,
      from: previousConfidence ?? null, to: confidence,
      why: superseded.length === 0 ? '又确认了一次' : `改主意：${String(superseded[0]?.[1] ?? '').slice(0, 40)} → 现在这句`,
    },
  )
  for (const row of superseded) {
    await run(
      `MATCH (b:MozhiBelief {ns:$ns, id:$oldId})
       CREATE (e:MozhiBeliefEvent {ns:$ns, kind:'superseded', at:$at, why:$why})
       CREATE (b)-[:CHANGED]->(e)`,
      { ns: conf.ns, oldId: String(row[0] ?? ''), at, why: `被「${clean.slice(0, 40)}」取代` },
    )
  }
  if (superseded.length > 0) {
    console.log(`[ui-copilot] belief.supersede agent=${agent} about=${about} old=${superseded.length} new=${clean.slice(0, 24)}`)
  }
  return true
}

/**
 * 记一条"世界怎么运转"（她知道的规矩、能做的事）。
 * @param agent - 谁的世界模型。
 * @param content - 一条（"老板能自己改策略" / "茶馆过午就散"）。
 * @param kind - can_do / has / is_a / rule。
 * @param at - 什么时候知道的。
 */
export async function noteWorld(
  agent: string,
  content: string,
  /** rule = 规矩；saw = 她这一趟亲眼看到的；is_a = 谁是什么；can_do = 谁能做什么；has = 谁有什么。 */
  kind: 'can_do' | 'has' | 'is_a' | 'rule' | 'saw',
  at: number,
): Promise<boolean> {
  const conf = config()
  if (conf === null) return false
  const clean = content.trim().slice(0, 200)
  if (clean === '') return false
  const rows = await run(
    `MERGE (a:MozhiAgent {ns:$ns, id:$agent})
     MERGE (w:MozhiWorld {ns:$ns, id:$id})
       ON CREATE SET w.at = $at
     SET w.content = $content, w.kind = $kind, w.updatedAt = $at
     MERGE (a)-[:KNOWS {ns:$ns}]->(w)
     RETURN 1 AS ok`,
    { ns: conf.ns, agent, id: `${conf.ns}:world:${agent}:${kind}:${clean.slice(0, 40)}`, content: clean, kind, at },
  )
  return rows.length > 0
}

/**
 * 她提到过谁、提过几次（按次数倒序）。
 * @param agent - 谁。
 * @param limit - 最多几条。
 */
export async function entitiesOf(agent: string, limit = 8): Promise<{ name: string; times: number }[]> {
  const conf = config()
  if (conf === null) return []
  const rows = await run(
    `MATCH (a:MozhiAgent {ns:$ns, id:$agent})-[:SAID]->(:MozhiUtterance)-[:MENTIONED]->(e:MozhiEntity)
     RETURN e.name AS name, count(*) AS times
     ORDER BY times DESC LIMIT $limit`,
    { ns: conf.ns, agent, limit },
  )
  return rows.map(row => ({ name: String(row[0] ?? ''), times: Number(row[1] ?? 0) })).filter(row => row.name !== '')
}

/**
 * 翻最近说过的话（按时间倒序）。
 * @param agent - 谁。
 * @param role - 只翻某一方说的（不给就两边都翻）。
 * @param limit - 最多几句。
 */
export async function recentWords(
  agent: string,
  role: SayRole | undefined,
  limit = 6,
): Promise<{ role: string; text: string; at: number }[]> {
  const conf = config()
  if (conf === null) return []
  const rows = await run(
    `MATCH (a:MozhiAgent {ns:$ns, id:$agent})-[:SAID]->(u:MozhiUtterance)
     ${role === undefined ? '' : 'WHERE u.role = $role'}
     RETURN u.role AS role, u.text AS text, u.at AS at
     ORDER BY u.at DESC LIMIT $limit`,
    { ns: conf.ns, agent, role, limit },
  )
  return rows.map(row => ({ role: String(row[0] ?? ''), text: String(row[1] ?? ''), at: Number(row[2] ?? 0) }))
}

/**
 * 她跟某个人之间，图里有什么。
 * @param agent - 谁。
 * @param about - 关于谁。
 */
export async function beliefAbout(agent: string, about: string, limit = 6): Promise<{ content: string; confidence: number }[]> {
  const conf = config()
  if (conf === null) return []
  /** **只取还活着的那些**：被取代的旧信念不参与"她现在怎么想"。 */
  const rows = await run(
    `MATCH (:MozhiAgent {ns:$ns, id:$agent})-[:BELIEVES]->(b:MozhiBelief)-[:ABOUT]->(:MozhiAgent {ns:$ns, id:$about})
     WHERE b.active = true
     RETURN b.content AS content, b.confidence AS confidence
     ORDER BY b.updatedAt DESC LIMIT $limit`,
    { ns: conf.ns, agent, about, limit },
  )
  return rows.map(row => ({ content: String(row[0] ?? ''), confidence: Number(row[1] ?? 0) }))
}

/**
 * 她**以前**怎么看这个人——被取代的那些，还有它们什么时候被取代的。
 *
 * 这不是"黑历史"，是成长的证据："我以前觉得他话能接住，后来改主意了"。
 * 人不会因为改了主意就把从前的判断删掉。
 * @param agent - 谁。
 * @param about - 关于谁。
 * @param limit - 最多几条。
 */
export async function beliefHistory(
  agent: string,
  about: string,
  limit = 3,
): Promise<{ content: string; confidence: number; supersededAt: number }[]> {
  const conf = config()
  if (conf === null) return []
  const rows = await run(
    `MATCH (:MozhiAgent {ns:$ns, id:$agent})-[:BELIEVES]->(b:MozhiBelief)-[:ABOUT]->(:MozhiAgent {ns:$ns, id:$about})
     WHERE b.active = false
     RETURN b.content AS content, b.confidence AS confidence, b.supersededAt AS at
     ORDER BY b.supersededAt DESC LIMIT $limit`,
    { ns: conf.ns, agent, about, limit },
  )
  return rows.map(row => ({
    content: String(row[0] ?? ''),
    confidence: Number(row[1] ?? 0),
    supersededAt: Number(row[2] ?? 0),
  }))
}

/**
 * **关系演变史**：她跟一个人怎么走到今天这一步的。
 *
 * 原来的 `stage` 只是一个当前值——改一次就覆盖一次，历史全没了。
 * 可"人是历史性的存在"：**你们不是"现在是摩擦"，是"从熟到摩擦，因为那三次"**。
 *
 * 每一次变化写一个点，连起来就是那条线：谁、从哪一档、到哪一档、为什么、什么时候。
 * @param agent - 谁。
 * @param who - 跟谁。
 * @param from - 原来哪一档。
 * @param to - 现在哪一档。
 * @param why - 为什么（平台给的判据，或她自己的话）。
 * @param at - 什么时候。
 */
export async function noteRelationEvent(
  agent: string,
  who: string,
  from: string,
  to: string,
  why: string,
  at: number,
): Promise<boolean> {
  if (from === to) return false
  const conf = config()
  if (conf === null) return false
  const rows = await run(
    `MERGE (a:MozhiAgent {ns:$ns, id:$agent})
     CREATE (e:MozhiRelationEvent {ns:$ns, agent:$agent, with:$who,
             from:$from, to:$to, why:$why, at:$at})
     CREATE (a)-[:FELT]->(e)
     RETURN 1 AS ok`,
    { ns: conf.ns, agent, who, from, to, why: why.slice(0, 160), at },
  )
  return rows.length > 0
}

/**
 * 她跟某个人的关系，一路是怎么变的。
 * @param agent - 谁。
 * @param who - 跟谁。
 * @param limit - 最多几条（按时间正序给，读起来才像一条线）。
 */
export async function relationHistory(
  agent: string,
  who: string,
  limit = 8,
): Promise<{ from: string; to: string; why: string; at: number }[]> {
  const conf = config()
  if (conf === null) return []
  const rows = await run(
    `MATCH (a:MozhiAgent {ns:$ns, id:$agent})-[:FELT]->(e:MozhiRelationEvent)
     WHERE e.with = $who
     RETURN e.from AS from, e.to AS to, e.why AS why, e.at AS at
     ORDER BY e.at DESC LIMIT $limit`,
    { ns: conf.ns, agent, who, limit },
  )
  return rows.reverse().map(row => ({
    from: String(row[0] ?? ''),
    to: String(row[1] ?? ''),
    why: String(row[2] ?? ''),
    at: Number(row[3] ?? 0),
  }))
}

/**
 * 她知道的世上的事（按更新时间倒序）。
 * @param agent - 谁。
 * @param limit - 最多几条。
 */
export async function worldOf(agent: string, limit = 8): Promise<{ content: string; kind: string }[]> {
  const conf = config()
  if (conf === null) return []
  const rows = await run(
    `MATCH (:MozhiAgent {ns:$ns, id:$agent})-[:KNOWS]->(w:MozhiWorld)
     RETURN w.content AS content, w.kind AS kind
     ORDER BY w.updatedAt DESC LIMIT $limit`,
    { ns: conf.ns, agent, limit },
  )
  return rows.map(row => ({ content: String(row[0] ?? ''), kind: String(row[1] ?? '') }))
}

/**
 * 从一句话里精确找出提到了谁/什么。
 *
 * **不用模型猜，也不用词表判情绪**：只认名册上的人、世界里的东西、地点名。
 * 精确匹配不会错，漏了也只是漏，不会编。
 * @param text - 原话。
 * @param names - 名单（人名 + 物名 + 地名）。
 * @returns 提到了哪些。
 */
export function mentionsIn(text: string, names: readonly string[]): string[] {
  const hit = new Set<string>()
  for (const name of names) {
    if (name.length < 2) continue
    if (text.includes(name)) hit.add(name)
  }
  return [...hit].slice(0, 8)
}

/**
 * 把图里的四类样态读出来（给 `mem-graph` 的 provider 面用：`snapshot` / `recall`）。
 *
 * 对应 `哲学基座.md` §19 的四种样态：原话 / 信念 / 关系 / 见闻。
 * 连不上（`config()` 为 null）就是四个空数组——**不假装**。
 */
export interface GraphSnapshot {
  readonly utterances: readonly { id: string; agent: string; role: string; text: string; at: number }[]
  readonly beliefs: readonly { id: string; agent: string; about: string; content: string; confidence: number; at: number; active: boolean }[]
  readonly worlds: readonly { id: string; agent: string; content: string; kind: string; at: number }[]
  readonly relations: readonly { agent: string; who: string; from: string; to: string; why: string; at: number }[]
}

export async function graphSnapshot(): Promise<GraphSnapshot> {
  const empty: GraphSnapshot = { utterances: [], beliefs: [], worlds: [], relations: [] }
  const conf = config()
  if (conf === null) return empty
  const [utteranceRows, beliefRows, worldRows, relationRows] = await Promise.all([
    run(
      `MATCH (a:MozhiAgent {ns:$ns})-[:SAID {ns:$ns}]->(u:MozhiUtterance {ns:$ns})
       RETURN u.id AS id, a.id AS agent, u.role AS role, u.text AS text, u.at AS at`,
      { ns: conf.ns },
    ),
    run(
      `MATCH (b:MozhiBelief {ns:$ns})
       RETURN b.id AS id, b.agent AS agent, coalesce(b.about, '') AS about, b.content AS content,
              b.confidence AS confidence, b.at AS at, b.active AS active`,
      { ns: conf.ns },
    ),
    run(
      `MATCH (a:MozhiAgent {ns:$ns})-[:KNOWS {ns:$ns}]->(w:MozhiWorld {ns:$ns})
       RETURN w.id AS id, a.id AS agent, w.content AS content, w.kind AS kind,
              coalesce(w.at, w.updatedAt, 0) AS at`,
      { ns: conf.ns },
    ),
    run(
      `MATCH (a:MozhiAgent {ns:$ns})-[:FELT]->(e:MozhiRelationEvent {ns:$ns})
       RETURN a.id AS agent, coalesce(e.with, '') AS who, e.from AS from, e.to AS to, e.why AS why, e.at AS at`,
      { ns: conf.ns },
    ),
  ])
  return {
    utterances: utteranceRows.map(row => ({
      id: String(row[0] ?? ''), agent: String(row[1] ?? ''), role: String(row[2] ?? 'user'),
      text: String(row[3] ?? ''), at: Number(row[4] ?? 0),
    })),
    beliefs: beliefRows.map(row => ({
      id: String(row[0] ?? ''), agent: String(row[1] ?? ''), about: String(row[2] ?? ''),
      content: String(row[3] ?? ''), confidence: Number(row[4] ?? 0), at: Number(row[5] ?? 0),
      active: row[6] !== false,
    })),
    worlds: worldRows.map(row => ({
      id: String(row[0] ?? ''), agent: String(row[1] ?? ''), content: String(row[2] ?? ''),
      kind: String(row[3] ?? ''), at: Number(row[4] ?? 0),
    })),
    relations: relationRows.map(row => ({
      agent: String(row[0] ?? ''), who: String(row[1] ?? ''), from: String(row[2] ?? ''),
      to: String(row[3] ?? ''), why: String(row[4] ?? ''), at: Number(row[5] ?? 0),
    })),
  }
}

/**
 * 删一条图里的记忆（provider 的 `remove`）。
 *
 * 只有带 `id` 的三种节点删得掉（原话 / 信念 / 见闻）；关系事件在图上没有 id，
 * 删不了就返回 `false`——不假装删过。
 */
export async function removeGraphRecord(id: string): Promise<boolean> {
  const conf = config()
  if (conf === null) return false
  const rows = await run(
    `MATCH (n {ns:$ns, id:$id})
     WHERE n:MozhiUtterance OR n:MozhiBelief OR n:MozhiWorld
     DETACH DELETE n RETURN 1 AS ok`,
    { ns: conf.ns, id },
  )
  return rows.length > 0
}

/**
 * 清空这个 ns 下四类样态（provider 的 `forget`）。
 * @returns 删了多少个节点。
 */
export async function forgetGraphAll(): Promise<number> {
  const conf = config()
  if (conf === null) return 0
  const rows = await run(
    `MATCH (n)
     WHERE n.ns = $ns AND (n:MozhiUtterance OR n:MozhiBelief OR n:MozhiWorld OR n:MozhiRelationEvent)
     DETACH DELETE n RETURN count(*) AS n`,
    { ns: conf.ns },
  )
  return Number(rows[0]?.[0] ?? 0)
}
