/**
 * `@mozhi/mem-neural` — the heavy provider: associative recall, with the forgetting
 * rate on a slider.
 *
 * This is for the colleague a customer builds who is *allowed* to be fuzzy — a
 * companion, a mood reader, a "she remembers how you sounded last week" agent. It is
 * **not** the shopkeeper's default, and the manifest says so (`associative: true`,
 * `durable: false`): a factory that needs exactness must not pick this provider.
 *
 * ## What is borrowed, and what is not
 *
 * Borrowed from the reference implementation (`agent_core/neural_memory.py:108–170`):
 *
 * - a **GRU cell whose weights are never trained** — a random projection with
 *   recurrence, used as a "fingerprint of what we were just talking about";
 * - recall = cosine against stored fingerprints, multiplied by an age decay;
 * - a similarity floor, so decay only demotes relevant things.
 *
 * Not borrowed: its constant. There `λ = 0.98` **per minute** (half-life ≈ 34 min).
 * Here λ is a **slider** (`decayLambda`, 0.98 … 0.999) with the half-life computed and
 * documented, because "how forgetful is she" is a product decision, not a constant.
 *
 * Not borrowed either: a 7B encoder. Text becomes a vector by hashing tokens into
 * buckets; it is deterministic, dependency-free, and honest about being lexical.
 *
 * @module @mozhi/mem-neural
 */

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'

import { isImmortalMemory } from '@mozhi/mem-provider'
import type { MemoryProvider, MemoryRecord, RecallHit, RecallQuery } from '@mozhi/mem-provider'

/** Tunables. Every number is a dial a customer may turn. */
export interface NeuralConfig {
  /** Embedding width; larger distinguishes more topics, costs more multiply-adds. */
  readonly dim?: number | undefined
  /** GRU hidden width — the "state" carried across turns of one person. */
  readonly hidden?: number | undefined
  /**
   * Per-minute retention, 0.98 … 0.999.
   *
   * 0.98 ≈ 34 分钟半衰期（几乎只记得刚才）；0.999 ≈ 11.5 小时半衰期（记得住一两天）；
   * 0.9999 才是一个月级别，但那已经不是"联想"，是"档案"——请改用 mem-sqlite。
   */
  readonly decayLambda?: number | undefined
  /** Cosine floor. Below it, a memory is not a hit however fresh. */
  readonly similarityThreshold?: number | undefined
  /** How many memories one person may hold; oldest/weakest drop first. */
  readonly capacity?: number | undefined
  /** Recall page size. */
  readonly limit?: number | undefined
  /** Fixed seed so tests and demos are reproducible. */
  readonly seed?: number | undefined
  /**
   * **落盘路径**。
   *
   * 不给就默认 `~/.dsh/mem-neural/state.json`；给 `false` 就彻底不落盘（测试用）。
   *
   * 为什么要落盘：`hidden` 是"她说话的惯性"，不是一次性的情绪。
   * 原来不落盘，重启就清零——她第二天醒来，不知道自己昨天是什么调子。
   * 一个只记得当下的"说话习惯"，不算习惯。
   */
  readonly file?: string | false | undefined
}

/** A memory as this provider keeps it: a fingerprint, not a paragraph. */
interface NeuralMemory {
  readonly record: MemoryRecord
  /** Unit-normalised hidden state at write time. */
  readonly vector: Float64Array
  /** Ageing weight at write time, always 1; kept for symmetry and future edits. */
  readonly written: number
}

/** Half-life in minutes implied by a per-minute lambda — printed, not guessed. */
export function halfLifeMinutes(decayLambda: number): number {
  if (!(decayLambda > 0) || decayLambda >= 1) return Number.POSITIVE_INFINITY
  return Math.log(0.5) / Math.log(decayLambda)
}

/** Small deterministic PRNG (mulberry32); a neural net with a seed is debuggable. */
function prng(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6D2B79F5) >>> 0
    let t = state
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296
  }
}

/** Xavier-uniform weights, like the GRU it copies. */
function matrix(rows: number, cols: number, random: () => number): Float64Array {
  const out = new Float64Array(rows * cols)
  const limit = Math.sqrt(6 / (rows + cols))
  for (let index = 0; index < out.length; index += 1) out[index] = (random() * 2 - 1) * limit
  return out
}

const sigmoid = (value: number): number => 1 / (1 + Math.exp(-value))

/**
 * Deterministic text → unit vector, by hashing tokens into buckets.
 *
 * Not an embedding model; a **fingerprint**. Two texts that share tokens land near
 * each other, which is exactly the "associative" behaviour this provider claims. The
 * doc comment says lexical so nobody mistakes it for semantics.
 * @param text - what was said.
 * @param dim - vector width.
 * @returns a unit vector (all zeros when the text has no tokens).
 */
export function embed(text: string, dim: number): Float64Array {
  const vector = new Float64Array(dim)
  const lower = text.toLowerCase().trim()
  const tokens: string[] = [...(lower.match(/[a-z0-9_]+/g) ?? [])]
  const cjk = lower.replace(/[^\u4e00-\u9fff]/g, ' ')
  for (const run of cjk.split(/\s+/).filter(Boolean)) {
    if (run.length === 1) tokens.push(run)
    for (let index = 0; index + 1 < run.length; index += 1) tokens.push(run.slice(index, index + 2))
  }
  for (const token of tokens) {
    let hash = 2_166_136_261
    for (let index = 0; index < token.length; index += 1) {
      hash ^= token.charCodeAt(index)
      hash = Math.imul(hash, 16_777_619) >>> 0
    }
    const bucket = hash % dim
    vector[bucket] = (vector[bucket] ?? 0) + 1
  }
  return unit(vector)
}

/** Normalise in place; returns the vector for chaining. */
function unit(vector: Float64Array): Float64Array {
  let norm = 0
  for (const value of vector) norm += value * value
  norm = Math.sqrt(norm)
  if (norm === 0) return vector
  for (let index = 0; index < vector.length; index += 1) vector[index] = (vector[index] ?? 0) / norm
  return vector
}

/** One GRU step: `h' = GRU(x, h)`. */
function gruStep(x: Float64Array, h: Float64Array, weights: {
  readonly wz: Float64Array, readonly uz: Float64Array
  readonly wr: Float64Array, readonly ur: Float64Array
  readonly wh: Float64Array, readonly uh: Float64Array
}, hidden: number): Float64Array {
  const input = x.length
  const z = new Float64Array(hidden)
  const r = new Float64Array(hidden)
  const candidate = new Float64Array(hidden)

  for (let row = 0; row < hidden; row += 1) {
    let zSum = 0
    let rSum = 0
    for (let col = 0; col < input; col += 1) {
      const value = x[col] ?? 0
      zSum += value * (weights.wz[col * hidden + row] ?? 0)
      rSum += value * (weights.wr[col * hidden + row] ?? 0)
    }
    for (let col = 0; col < hidden; col += 1) {
      const value = h[col] ?? 0
      zSum += value * (weights.uz[col * hidden + row] ?? 0)
      rSum += value * (weights.ur[col * hidden + row] ?? 0)
    }
    z[row] = sigmoid(zSum)
    r[row] = sigmoid(rSum)
  }

  for (let row = 0; row < hidden; row += 1) {
    let sum = 0
    for (let col = 0; col < input; col += 1) sum += (x[col] ?? 0) * (weights.wh[col * hidden + row] ?? 0)
    for (let col = 0; col < hidden; col += 1) sum += ((r[col] ?? 0) * (h[col] ?? 0)) * (weights.uh[col * hidden + row] ?? 0)
    candidate[row] = Math.tanh(sum)
  }

  const next = new Float64Array(hidden)
  for (let row = 0; row < hidden; row += 1) {
    const gate = z[row] ?? 0
    next[row] = (1 - gate) * (h[row] ?? 0) + gate * (candidate[row] ?? 0)
  }
  return next
}

/** Cosine of two unit vectors. */
function cosine(left: Float64Array, right: Float64Array): number {
  let sum = 0
  const length = Math.min(left.length, right.length)
  for (let index = 0; index < length; index += 1) sum += (left[index] ?? 0) * (right[index] ?? 0)
  return sum
}

/** Build the provider. */
export function createNeuralProvider(config: NeuralConfig = {}): MemoryProvider {
  const dim = Math.max(16, Math.min(1_024, config.dim ?? 128))
  const hidden = Math.max(8, Math.min(256, config.hidden ?? 32))
  /**
   * 默认 **0.999**（半衰期约 11.5 小时），不是 0.995（约 138 分钟）。
   *
   * 理由：这一层记的是**说话习惯**，不是刚聊过什么。
   * 两个半小时就淡掉一半，等于她睡一觉就不认识自己昨天的口气——
   * 那就不是习惯，只是一次性的情绪。
   *
   * 再往上（0.9999 ≈ 48 天）就成档案了：它本该是"联想"，不该是"记录"。
   */
  const decayLambda = Math.min(0.9999, Math.max(0.9, config.decayLambda ?? 0.999))
  /**
   * 相似度地板：**0.35，不是 0.55**。
   *
   * 它的向量是"哈希桶 + GRU 递推"，比的是**状态像不像**，不是内容像不像。
   * 那个 0.55 是按"内容检索"定的，用在这儿会把"同一个口气"全挡在外面
   * （实测：'堵就堵着吧，这会儿谁劝你想开点都是空话' 对 '别劝我，我心里烦' 不过线）。
   */
  const threshold = Math.min(1, Math.max(0, config.similarityThreshold ?? 0.35))
  const capacity = Math.max(1, config.capacity ?? 500)
  const limit = Math.max(1, config.limit ?? 5)

  const random = prng(config.seed ?? 20_261_116)
  const weights = {
    wz: matrix(dim, hidden, random), uz: matrix(hidden, hidden, random),
    wr: matrix(dim, hidden, random), ur: matrix(hidden, hidden, random),
    wh: matrix(dim, hidden, random), uh: matrix(hidden, hidden, random),
  }

  /** Per-person state: the hidden state of the conversation, and its memories. */
  const users = new Map<string, { hidden: Float64Array; memories: NeuralMemory[] }>()

  /**
   * 落盘。
   *
   * 存的是**状态**：每个人一份 hidden（那是她说话的惯性）+ 一份 memories
   * （每条带当时的指纹）。`Float64Array` 按普通数组存，读回来再转回去。
   *
   * 写入用 500ms 防抖：她说话很快，一句一存会把磁盘刷成筛子。
   */
  const storeFile = config.file === false
    ? null
    : (config.file ?? join(homedir(), '.dsh', 'mem-neural', 'state.json'))

  type Snapshot = Record<string, { hidden: number[]; memories: { record: MemoryRecord; vector: number[] }[] }>

  const load = (): void => {
    if (storeFile === null || !existsSync(storeFile)) return
    try {
      const raw = JSON.parse(readFileSync(storeFile, 'utf8')) as Snapshot
      for (const [key, row] of Object.entries(raw)) {
        if (row === null || typeof row !== 'object') continue
        users.set(key, {
          hidden: Float64Array.from(row.hidden ?? []),
          memories: (row.memories ?? []).map(item => ({
            record: item.record,
            vector: Float64Array.from(item.vector ?? []),
            written: 1,
          })),
        })
      }
      console.log(`[mem-neural] loaded ${users.size} person(s) from ${storeFile}`)
    } catch (error) {
      /** 文件坏了就当空：**别让一份读不动的状态拦住宿主启动**。 */
      console.log(`[mem-neural] state unreadable, starting empty: ${String((error as Error)?.message ?? error).slice(0, 80)}`)
    }
  }

  let saveTimer: ReturnType<typeof setTimeout> | null = null
  const flush = (): void => {
    if (storeFile === null) return
    try {
      mkdirSync(dirname(storeFile), { recursive: true })
      const out: Snapshot = {}
      for (const [key, state] of users.entries()) {
        out[key] = {
          hidden: Array.from(state.hidden),
          memories: state.memories.map(item => ({ record: item.record, vector: Array.from(item.vector) })),
        }
      }
      const temp = `${storeFile}.${process.pid}.tmp`
      writeFileSync(temp, JSON.stringify(out), 'utf8')
      renameSync(temp, storeFile)
    } catch (error) {
      console.log(`[mem-neural] state write failed: ${String((error as Error)?.message ?? error).slice(0, 80)}`)
    }
  }
  const scheduleSave = (): void => {
    if (storeFile === null || saveTimer !== null) return
    saveTimer = setTimeout(() => { saveTimer = null; flush() }, 500)
    saveTimer.unref?.()
  }

  load()

  const keyOf = (tenantId: string, userHandle: string): string => `${tenantId}\u0000${userHandle}`
  const stateOf = (tenantId: string, userHandle: string) => {
    const key = keyOf(tenantId, userHandle)
    let state = users.get(key)
    if (state === undefined) {
      state = { hidden: new Float64Array(hidden), memories: [] }
      users.set(key, state)
    }
    return state
  }

  return {
    manifest: {
      name: 'mem-neural',
      version: '2.0.0',
      /**
       * 落了盘就是 durable；给了 `file: false` 才是"只活在这次运行里"。
       *
       * 装配线用它判"这个引擎能不能交给一个要精确保存的任务"——
       * 现在它能扛重启了，但仍然是联想引擎，**不该被派去记账**。
       */
      capabilities: { associative: true, graph: false, vector: true, durable: storeFile !== null },
    },

    async remember(record) {
      const state = stateOf(record.tenantId, record.userHandle)
      const embedding = embed(record.text, dim)
      // The write advances the conversation state, so the next memory is stored
      // *relative to what we were just talking about* — that is the association.
      state.hidden = gruStep(embedding, state.hidden, weights, hidden)
      const vector = unit(Float64Array.from(state.hidden))
      state.memories.push({ record, vector, written: 1 })
      while (state.memories.length > capacity) state.memories.shift()
      scheduleSave()
    },

    async recall(query: RecallQuery): Promise<RecallHit[]> {
      const state = stateOf(query.tenantId, query.userHandle)
      if (state.memories.length === 0) return []
      // Forward a *copy*: asking a question must not change where the conversation is.
      const probe = unit(gruStep(embed(query.text, dim), Float64Array.from(state.hidden), weights, hidden))
      const hits: RecallHit[] = []

      for (const memory of state.memories) {
        // 三键过滤（含实体）；旧记录缺 entityId 时按 shopkeeper 兜底，不跨实体泄漏。
        if ((memory.record.entityId ?? 'shopkeeper') !== (query.entityId ?? 'shopkeeper')) continue
        // 归档记录不参与默认召回
        if (memory.record.archivedAt !== undefined) continue
        if (query.kinds !== undefined && !query.kinds.includes(memory.record.kind)) continue
        const similarity = cosine(probe, memory.vector)
        if (!(similarity >= threshold)) continue
        const minutes = Math.max(0, (query.now - memory.record.at) / 60_000)
        // 情感/钉住记忆不衰老，判定统一走契约谓词（只有一份）。
        const fresh = isImmortalMemory(memory.record) ? 1 : decayLambda ** minutes
        hits.push({
          ...memory.record,
          similarity,
          fresh,
          score: similarity * fresh * (0.5 + Math.min(1, Math.max(0, memory.record.importance))),
        })
      }

      hits.sort((left, right) => right.score - left.score || right.at - left.at)
      /**
       * 粗筛：最终条数 × 3，理由同 mem-sqlite——终筛在消费方，多给候选才不会漏。
       * 夹住范围：负数会让 slice(0, -N) 变成"去掉最后 N 条"，NaN 会返回空数组。
       */
      const coarse = Math.max(1, Math.min(1_000, Math.floor(Number(query.limit ?? limit) || 0))) * 3
      return hits.slice(0, coarse)
    },

    async decay(now) {
      let pruned = 0
      for (const state of users.values()) {
        const kept: NeuralMemory[] = []
        for (const memory of state.memories) {
          const minutes = Math.max(0, (now - memory.record.at) / 60_000)
          // 情感/钉住/归档的记录不淘汰——provider 不能替消费方"遗忘"。
          const archived = memory.record.archivedAt !== undefined
          if (!archived && !isImmortalMemory(memory.record) && decayLambda ** minutes < 1e-4) {
            pruned += 1
            continue
          }
          kept.push(memory)
        }
        state.memories.length = 0
        state.memories.push(...kept)
      }
      return { pruned }
    },

    async remove(id, scope) {
      const state = users.get(keyOf(scope.tenantId, scope.userHandle))
      if (state === undefined) return false
      const index = state.memories.findIndex(memory => memory.record.id === id)
      if (index < 0) return false
      state.memories.splice(index, 1)
      return true
    },

    async forget(tenantId, userHandle) {
      const key = keyOf(tenantId, userHandle)
      const state = users.get(key)
      if (state === undefined) return 0
      const count = state.memories.length
      // Forgetting also forgets *how* we were talking: a reset hidden state is the
      // only honest reading of "erase me".
      users.delete(key)
      return count
    },

    async stats() {
      let records = 0
      for (const state of users.values()) records += state.memories.length
      return { records }
    },

    async snapshot() {
      const out: MemoryRecord[] = []
      for (const state of users.values()) for (const memory of state.memories) out.push(memory.record)
      return out
    },
  }
}
