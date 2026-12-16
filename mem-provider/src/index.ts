/**
 * The memory provider contract.
 *
 * Mozhi's factory has to be able to build two very different colleagues: a shopkeeper
 * who must **remember accurately**, and a companion who is allowed to **remember
 * fuzzily**. They cannot share a storage engine — they can share a *contract*.
 *
 * Three methods, and deliberately no more:
 *
 * - `remember(record)` — one fact, one episode, one preference. No batch API in v1;
 *   a provider that needs batching can buffer internally.
 * - `recall(query)` — what this person's memory has to say about this text right now.
 *   **Freshness and importance are the provider's business**: an exact provider uses
 *   half-lives, an associative one uses a decay slider, a graph one walks hops. The
 *   caller only says "now" and "about what".
 * - `decay(now)` — let the provider age itself. Called on a schedule by the host, not
 *   by the reader, so that recall stays a pure-ish read.
 *
 * Everything is tenant- and user-scoped at the type level: a provider that cannot
 * isolate people cannot implement this interface honestly.
 *
 * @module @mozhi/mem-provider
 */

export { ProviderHub, canAttach, planMigration } from './hub.js'
export type { AttachVerdict, MemoryRequirement, MigrationLoss, MigrationPlan } from './hub.js'

/**
 * 记忆的七种样态（`ui-copilot/docs/哲学基座.md` §19）。
 *
 * 分法不是按存储引擎（图 / 向量 / 关系库是**存法**，不是记忆的种类），
 * 而是按**它是什么样的曾在**——三问定名：谁的事 / 原貌还是提炼 / 会不会老。
 *
 * - `utterance` 原话：一字不改（原貌）。
 * - `episode` 经历：发生过的事（经过她的注视）。
 * - `fact` 事实：事情本来是什么。
 * - `preference` 偏好：要什么（筹划方向）。
 * - `belief` 信念：她认定的事，可被新证据改（改要留痕，不是删）。
 * - `relation` 关系：之间的事（共在），来回累积。
 * - `world` 见闻：这世界怎么运转（她撞见的规矩）。
 *
 * 七种都在「曾在」这一格；"此刻"是当前，承诺是将来，都不是记忆。
 */
export const MEMORY_KINDS = /** @type {const} */ ([
  'utterance', 'episode', 'fact', 'preference', 'belief', 'relation', 'world',
])
export type MemoryKind = (typeof MEMORY_KINDS)[number]

/**
 * 七种样态的**默认半衰期**（天）——`哲学基座.md` §19.3 的那张表。
 *
 * 放在契约里而不是各家自己抄一份：provider 实现与消费方要按同一组数算新鲜度，
 * 两套数就是"同一条记忆两个年龄"。数值是起点，不是真理，部署可覆盖。
 */
export const DEFAULT_HALF_LIFE_DAYS: Readonly<Record<MemoryKind, number>> = {
  utterance: 3650,
  episode: 7,
  fact: 365,
  preference: 90,
  belief: 180,
  relation: 365,
  world: 730,
}

/** One memory, as stored. Text only: a provider must not be handed payloads. */
export interface MemoryRecord {
  /** Unique within the provider. */
  readonly id: string
  readonly tenantId: string
  readonly userHandle: string
  /**
   * 归属的实体（左侧那个人/团队）。
   *
   * **这是 agent 隔离的维度**：没有它，黄蓉和财务读的是同一份记忆。
   * 旧记录缺这一维时按 `'shopkeeper'` 兜底（历史记忆都属于掌柜）。
   */
  readonly entityId: string
  readonly kind: MemoryKind
  /** What it says. Tags and short phrases, never code or numbers-of-money. */
  readonly text: string
  /** When it was written, epoch ms. */
  readonly at: number
  /** 0..1: how much this mattered when it was written. */
  readonly importance: number
  /**
   * 原话（`kind='utterance'`）是谁说的：`user` 是他，`assistant` 是她，`world` 是世界。
   * 别的样态忽略此字段。**原话是原貌，不许加工**（`哲学基座.md` §19.4）。
   */
  readonly speaker?: 'user' | 'assistant' | 'world' | undefined
  /**
   * 关于谁：`belief` / `relation` 都对着一个人（或一个实体）。
   * 信念是"我认定他……"，关系是"我们之间……"——都要说清是**关于谁**。
   */
  readonly about?: string | undefined
  /** 0..1：这条判断有多硬。只有 `belief` / `relation` 用；别的样态忽略。 */
  readonly confidence?: number | undefined
  /** Free-form provider metadata (a node id, a cluster name). Not for business data. */
  readonly meta?: Readonly<Record<string, string>>
  /**
   * 情感标签。**存在即"这条值得被情绪召回"**，缺省表示普通记忆。
   * 门槛（低于多少不算情感记忆、高于多少自动钉住）由消费方裁决，
   * provider 只负责存与回——不要在这里再定一套阈值。
   */
  readonly affect?: {
    readonly pad: { readonly pleasure: number; readonly arousal: number; readonly dominance: number }
    /** 0..1。 */
    readonly intensity: number
    readonly label: 'sweet' | 'trauma' | 'neutral' | 'bitter' | 'yearning'
    readonly pinned: boolean
  }
  /** 上次被召回的时刻。缺省时按 `at` 处理（否则新记忆会被旧记忆饿死）。 */
  readonly lastRevealedAt?: number
  /**
   * 这条结论是从哪句话提炼出来的（`raw_events.id`）。
   *
   * **可溯源**：提炼会错，错了要能查回原话、能撤销。没有它，"记忆"就是无源之水。
   */
  readonly sourceEventId?: string | undefined
  /** 上次被用户提及的时刻。缺省为 0，表示从未提及。 */
  readonly lastMentionedAt?: number
  /**
   * 归档标记：**不是删除**。
   * 归档记录仍在库里、仍可找回，只是不参与默认召回，且不参与淘汰。
   */
  readonly archivedAt?: number
}

/**
 * 契约级谓词：这条记忆是否**豁免遗忘**。
 *
 * 五个地方都需要这个判断（provider 打分、两个 provider 的淘汰、消费方 decay）。
 * 复制五份，明天任何一处加规则就会漂——所以放在契约里，只有一份。
 * @param record - 待判定记录。
 * @returns true 表示不衰老、不淘汰。
 */
export function isImmortalMemory(record: {
  readonly kind: MemoryKind
  readonly affect?: { readonly pinned: boolean } | undefined
  readonly archivedAt?: number | undefined
}): boolean {
  return record.affect?.pinned === true || record.kind === 'affect' || record.archivedAt !== undefined
}


/**
 * 一句**原话**：对方真正说出口的那句话。
 *
 * 两段记忆的第一段。它永不改写、永不摘要、永不"提炼"——它是**唯一的真相**，
 * 提炼出的结论错了，只能靠它查回原文、靠它重来。没有这一层的"记忆"，
 * 是把自己编的话当成对方说的话（这是最坏的一种幻觉）。
 */
export interface RawEvent {
  readonly id: string
  readonly tenantId: string
  readonly userHandle: string
  /** 归属的实体：话是**对这个**人说的。 */
  readonly entityId: string
  readonly text: string
  readonly at: number
  readonly role: 'user' | 'assistant' | 'system'
  /** 说这句话时的情绪（由人格层给，provider 只存）。 */
  readonly emotion?: unknown
}

/** 记一句原话时给的字段；id 由 provider 生。 */
export type RawEventInput = Omit<RawEvent, 'id'>

/**
 * 原话 + 溯源的端口。
 *
 * 为什么它是**端口**而不是某张表：`mem-sqlite`、`mem-core`、企业档都必须能回答
 * "这条结论出自哪句话"，否则换引擎就等于丢掉可追责性。
 */
export interface ProvenancePort {
  /**
   * 记一句原话。
   * @param event - 原话与出处。
   * @returns 原话 id，供记忆挂 `sourceEventId`。
   */
  recordRaw(event: RawEventInput): Promise<string>

  /** 读一句原话。 */
  readRaw(id: string): Promise<RawEvent | undefined>

  /** 这个实体最近说过的话（倒序：新的在前）。 */
  recentRaw(filter: { readonly tenantId: string; readonly userHandle: string; readonly entityId: string }, limit?: number): Promise<readonly RawEvent[]>

  /** 一条记忆出自哪句话；结论没挂来源时返回 `undefined`。 */
  provenanceOf(memoryId: string): Promise<RawEvent | undefined>

  /**
   * 撤销一条**提炼**：删结论，**保留原话**。
   *
   * 与 `remove` 的分工：`remove` 是"用户要求忘掉这件事"（连原话一起走，
   * 由 `forget` 负责）；`revoke` 是"这条结论提炼错了"。
   * @param memoryId - 记录 id。
   * @param scope - 调用方租户与用户，用来校验归属（越权与不存在都返回 false）。
   */
  revoke(memoryId: string, scope: { readonly tenantId: string; readonly userHandle: string }): Promise<boolean>
}

/** A question to one person's memory. */
export interface RecallQuery {
  readonly tenantId: string
  readonly userHandle: string
  /** 只查这个实体的记忆；**必填**，不填就是跨实体泄漏。 */
  readonly entityId: string
  /** What the caller is thinking about. */
  readonly text: string
  /** The caller's clock — providers never read their own. */
  readonly now: number
  /**
   * **最终**条数（消费方要几条），不是 provider 的返回条数。
   *
   * provider 必须返回 `limit × 3` 的**粗筛候选**：它的内部 `score` 里没有 affect，
   * 若只返回 `limit` 条，一条"旧公式排第 11、情感公式排第 1"的记忆
   * 会在重排之前就被截断——消费方再准也救不回来。
   * 给了 `currentPad` 时，provider 的内部排序也应把 affect 计入，
   * 让粗筛与最终目标同向（两条一起做，才是真的不漏）。
   */
  readonly limit?: number | undefined
  /** Restrict to these kinds, when the caller knows what it wants. */
  readonly kinds?: readonly MemoryKind[] | undefined
  /**
   * **Agent 自己此刻**的情绪（不是用户的）。
   *
   * 语义已在产品层定死：**掌柜自己的心情触发自己的记忆**——累了更容易想起累的记忆。
   * 不是"用户难过所以想起安慰的话"（那是另一条能力，需要用户情绪输入，本轮不做）。
   *
   * 缺省时 `parts.affect` 恒为 0（provider 不猜情绪）。
   * provider 若支持情感打分就用它参与内部排序，否则只透传给最终打分方。
   */
  readonly currentPad?: { readonly pleasure: number; readonly arousal: number; readonly dominance: number } | undefined
}

/**
 * One hit, with the arithmetic kept so a reader can argue with it.
 *
 * **分数归属**：`score` 是 **provider 内部排序键**，只在同一 provider 内可比，
 * 不是最终分。最终分与 `parts` 由消费方（ui-copilot 的 `scoreAffect`）计算，
 * 并写回 `parts`——两个总分并存就是 M52 教训的反面：不是"只给总分"，
 * 而是"给两个总分"，用户只会更糊涂。
 */
export interface RecallHit extends MemoryRecord {
  /** The provider's internal ordering key. Comparable only within one provider. */
  readonly score: number
  /** Raw relatedness in 0..1, before any ageing. */
  readonly similarity: number
  /** The ageing multiplier applied, in 0..1. */
  readonly fresh: number
  /** 消费方写回的最终四因子分解（provider 可以不算）。 */
  readonly parts?: {
    readonly similarity: number
    readonly freshness: number
    readonly affect: number
    readonly importance: number
  }
}

/* ─────────────────────────── 端口（port） ─────────────────────────── */

/**
 * 相似索引端口。
 *
 * 开发档用 sqlite-vec / 暴力余弦；企业档用 Chroma / Qdrant / Milvus / pgvector。
 * **上层只依赖这个接口**，换实现不改召回逻辑。
 */
export interface VectorIndex {
  /** 写入或覆盖一条向量。 */
  upsert(id: string, vector: Float32Array, meta: IndexMeta): Promise<void>
  /** 取最近邻；`filter` 必须被实现方真正应用（不能只在上层过滤）。 */
  search(vector: Float32Array, k: number, filter: IndexFilter): Promise<Array<{ readonly id: string; readonly score: number }>>
  remove(id: string): Promise<void>
}

/** 向量索引的元数据（隔离三键 + 供过滤用的最小字段）。 */
export interface IndexMeta {
  readonly tenantId: string
  readonly userHandle: string
  readonly entityId: string
  readonly kind: MemoryKind
}

/** 向量检索的过滤条件。 */
export interface IndexFilter {
  readonly tenantId: string
  readonly userHandle: string
  readonly entityId: string
  readonly kinds?: readonly MemoryKind[] | undefined
}

/** 图节点：实体、人、事件都可以是节点。 */
export interface GraphNode {
  readonly type: 'entity' | 'person' | 'event'
  readonly id: string
}

/**
 * 关系索引端口。
 *
 * 开发档用 SQLite `edges` 表；企业档用 Neo4j（Cypher）/ NebulaGraph。
 * `query` 留给企业方写命名查询——上层不拼查询字符串。
 */
export interface GraphIndex {
  upsertEdge(edge: MemoryEdge): Promise<void>
  /** 一跳邻居；实现可以只支持 depth=1，多跳由适配器决定。 */
  neighbors(node: GraphNode, depth?: number, filter?: IndexFilter): Promise<MemoryEdge[]>
  /** 命名查询（企业方提供 Cypher/Gremlin 片段与参数）。 */
  query(named: string, params: Readonly<Record<string, unknown>>): Promise<unknown>
}

/** 一条关系边：强度会随重复出现取均值，并累计次数。 */
export interface MemoryEdge {
  readonly tenantId: string
  readonly userHandle: string
  readonly entityId: string
  readonly subject: GraphNode
  readonly predicate: string
  readonly object: GraphNode
  readonly intensity: number
  readonly count: number
  readonly firstSeen: number
  readonly lastSeen: number
  /** 哪句话产生了这条边——可溯源。 */
  readonly sourceEventId?: string | undefined
}

/**
 * What "getting older" means to one provider.
 *
 * **注意**：这是 provider **内部**排序用的第二套配置，不是最终事实源。
 * 最终分数以消费方的策略（`ui-copilot` 的 `affective.POLICY`）为准；
 * 接线时应把消费方策略注入进来，或在文档里写明两者的分工，否则同一条记忆
 * 会得到两个新鲜度。
 */
export interface DecayPolicy {
  /** Half-life in days, per kind. */
  readonly halfLifeDays: Readonly<Record<MemoryKind, number>>
  /** Relatedness floor: below it a candidate is not a hit, however fresh it is. */
  readonly gate: number
  /** Importance's share of the score. */
  readonly importanceBoost: number
}

/** What a provider can do, so a factory can refuse to offer what it cannot. */
export interface ProviderCapabilities {
  /** True when relatedness is computed from meaning-ish structure, not shared text. */
  readonly associative: boolean
  /** True when multi-hop relations are first class. */
  readonly graph: boolean
  /** True when long text can be matched by embedding rather than tokens. */
  readonly vector: boolean
  /** True when the store survives a restart. */
  readonly durable: boolean
}

/** How a provider introduces itself. */
export interface ProviderManifest {
  /** Package-ish name, e.g. `mem-sqlite`. */
  readonly name: string
  readonly version: string
  readonly capabilities: ProviderCapabilities
}

/** The contract every provider implements. */
export interface MemoryProvider {
  readonly manifest: ProviderManifest

  /** Keep one memory. Idempotent on `id`. */
  remember(record: MemoryRecord): Promise<void>

  /** What this person's memory has to say about `text`, best first. */
  recall(query: RecallQuery): Promise<RecallHit[]>

  /** Age, prune, consolidate. Called by the host on a schedule. */
  decay(now: number): Promise<{ readonly pruned: number }>

  /**
   * 删除**一条**记录（人格层遗忘的执行端）。
   *
   * 淘汰阈值由消费方（`affective.decay`）决定，provider 只负责真的删掉。
   * 删不存在的返回 `false` 且**不抛**——竞态下重复删除是正常现象。
   * **必须校验归属**：id 由调用方给，不校验就等于"知道 id 就能删别人的记忆"。
   * 归属不匹配时返回 `false`，且**不区分"不存在"与"无权"**——避免被用来探测。
   * @param id - 记录 id。
   * @param scope - 调用方自己的租户与用户，用来比对记录归属。
   * @returns 是否真的删掉了一条。
   */
  remove(id: string, scope: { readonly tenantId: string; readonly userHandle: string }): Promise<boolean>

  /** Erase one person entirely. Returns how many records went away. */
  forget(tenantId: string, userHandle: string): Promise<number>

  /** How much is held, for the "what I remember" panel and for tests. */
  stats(): Promise<{ readonly records: number }>

  /**
   * Every record this engine holds, for a migration.
   *
   * Required, not optional: an engine that cannot be read out cannot be swapped
   * honestly, and discovering that at swap time is too late.
   */
  snapshot(): Promise<readonly MemoryRecord[]>

  /**
   * 原话与溯源（两段记忆的第一段）。
   *
   * 可选能力，但**不支持就得自己说清楚**：返回 `undefined` 表示这个引擎只存结论，
   * 调用方必须据此提示"这条记忆不可溯源"，而不是假装有。
   */
  readonly provenance?: ProvenancePort | undefined
}

/** The freshness multiplier for one kind. */
export function freshness(ageDays: number, halfLifeDays: number): number {
  if (!(halfLifeDays > 0)) return 0
  return Math.exp((-Math.LN2 * Math.max(0, ageDays)) / halfLifeDays)
}

/**
 * Token-set relatedness.
 *
 * Overlap coefficient (`shared / min(|A|,|B|)`), not Jaccard: a short query that is
 * *part of* a longer memory is a match a person would recognise, and Jaccard scores
 * that case below most sensible gates.
 * @param left - one string.
 * @param right - the other.
 * @returns relatedness in 0..1.
 */
export function similarityOf(left: string, right: string): number {
  const a = tokensOf(left)
  const b = tokensOf(right)
  if (a.size === 0 || b.size === 0) return 0
  let shared = 0
  for (const token of a) if (b.has(token)) shared += 1
  return shared / Math.min(a.size, b.size)
}

/** Split text into comparable tokens; CJK by bigram, latin by word. */
export function tokensOf(text: string): Set<string> {
  const lower = text.toLowerCase().trim()
  const tokens = new Set<string>()
  for (const word of lower.match(/[a-z0-9_]+/g) ?? []) tokens.add(word)
  const cjk = lower.replace(/[^\u4e00-\u9fff]/g, ' ')
  for (const run of cjk.split(/\s+/).filter(Boolean)) {
    if (run.length === 1) tokens.add(run)
    for (let index = 0; index + 1 < run.length; index += 1) tokens.add(run.slice(index, index + 2))
  }
  return tokens
}

/**
 * Rank records by relatedness × freshness × importance.
 *
 * The gate runs **before** ageing, so freshness can never lift something unrelated
 * into an answer; it can only demote something old. This is the judgment the whole
 * family shares, whatever the engine underneath.
 * @param records - candidates.
 * @param options - query text, clock, policy and limit.
 * @returns hits, best first.
 */
export function rankByPolicy(
  records: readonly MemoryRecord[],
  options: {
    readonly text: string
    readonly now: number
    readonly policy: DecayPolicy
    readonly limit?: number | undefined
    readonly kinds?: readonly MemoryKind[] | undefined
  },
): RecallHit[] {
  const { policy, now, text } = options
  const limit = options.limit ?? 5
  const hits: RecallHit[] = []

  for (const record of records) {
    if (options.kinds !== undefined && !options.kinds.includes(record.kind)) continue
    const similarity = similarityOf(text, record.text)
    if (!(similarity >= policy.gate)) continue
    const ageDays = Math.max(0, (now - record.at) / 86_400_000)
    const halfLife: number = policy.halfLifeDays[record.kind] ?? policy.halfLifeDays.episode ?? 7
    /**
     * 情感记忆与钉住的记忆**不衰老**（fresh 恒 1）。
     *
     * 不加这条，provider 会把 affect 当普通 episode（7 天半衰期）算：
     * 30 天后 providerScore≈0.06 判它死了，而消费方认为它鲜活——
     * 两套世界观打架，粗筛方向与最终目标相反，3× 缓冲也兜不住。
     */
    const fresh = isImmortalMemory(record) ? 1 : freshness(ageDays, halfLife)
    const importance = Math.min(1, Math.max(0, record.importance))
    hits.push({ ...record, similarity, fresh, score: similarity * fresh * (policy.importanceBoost + importance) })
  }

  hits.sort((left, right) => right.score - left.score || right.at - left.at)
  return hits.slice(0, limit)
}
