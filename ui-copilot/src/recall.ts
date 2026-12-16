/**
 * Recall ranking: **similarity × freshness × importance**, with a hard gate first.
 *
 * The judgment is borrowed from the soulmate project's neural recall
 * (`agent_core/neural_memory.py:129–170`): filter on raw similarity, *then* multiply
 * by a decay that depends on age, *then* sort. Copying the order matters — decay must
 * never rescue an irrelevant memory, only demote an old relevant one.
 *
 * What is **not** borrowed is the constant. That engine uses a half-life of about 34
 * minutes (`0.98 ** (age/60)`), which is right for "the taste of the tea we just
 * talked about" and wrong for "this boss always looks at the chemical line first".
 * Half-life is therefore **per memory kind** and configurable: an episode can fade in
 * days, a standing preference in months, a fact in years.
 *
 * Every number here is a starting value, not a truth. See the design note (§37) for
 * what each one means in business terms, including what breaks if it is shortened.
 *
 * @module dsh-plugin-ui-copilot/recall
 */

import type { MemoryKind } from './mempalace.js'

/** The tunables of recall. All configurable; none of them are magic. */
export interface RecallConfig {
  /**
   * Half-life in days, per kind.
   *
   * `episode` — "what we were just doing". Short: a stale episode is noise.
   * `preference` — "what he keeps coming back to". Long: a short half-life here makes
   * the shopkeeper look forgetful, which is the one thing this memory exists to avoid.
   * `fact` — "where the plant is". Longest: facts do not decay, they get corrected.
   */
  readonly halfLifeDays: {
    readonly utterance: number
    readonly episode: number
    readonly preference: number
    readonly fact: number
    readonly belief: number
    readonly relation: number
    readonly world: number
  }
  /**
   * Raw-similarity gate (0..1). Below it, a candidate is dropped **before** decay —
   * so freshness can never lift something unrelated into the answer.
   */
  readonly gate: number
  /**
   * Importance's share of the score. The multiplier is `importanceBoost + importance`,
   * so 0.5 lets a maximally important memory score 1.5× a trivial one of equal
   * freshness, and a trivial one still scores 0.5× (never zero).
   */
  readonly importanceBoost: number
  /** How many to return. */
  readonly limit: number
}

/** Starting values, with reasons; override them per deployment. */
export const DEFAULT_RECALL: RecallConfig = {
  halfLifeDays: {
    utterance: 3650, episode: 7, preference: 90, fact: 365,
    belief: 180, relation: 365, world: 730,
  },
  gate: 0.55,
  importanceBoost: 0.5,
  limit: 5,
}

/** One candidate as the caller hands it over. */
export interface MemoryCandidate {
  /** Stable id, echoed back. */
  readonly id: string
  /** Which half-life applies. */
  readonly kind: MemoryKind
  /** Raw similarity to the query, 0..1 — before any decay. */
  readonly similarity: number
  /** When it was written, epoch ms. */
  readonly at: number
  /** 0..1; how much this mattered when it was written. */
  readonly importance: number
  /** Anything the caller wants back. */
  readonly text?: string
}

/** A candidate that survived, with the arithmetic kept for explanations. */
export interface RankedMemory extends MemoryCandidate {
  /** What the ranking actually used. */
  readonly score: number
  /** Similarity after the freshness multiplier. */
  readonly fresh: number
  /** Age in days at ranking time. */
  readonly ageDays: number
}

/**
 * The freshness multiplier for one kind.
 * @param ageDays - age in days (never negative).
 * @param halfLifeDays - half-life for this kind.
 * @returns the multiplier in (0, 1].
 */
export function freshness(ageDays: number, halfLifeDays: number): number {
  if (!(halfLifeDays > 0)) return 0
  const age = Math.max(0, ageDays)
  return Math.exp((-Math.LN2 * age) / halfLifeDays)
}

/**
 * Rank candidates for one query.
 *
 * Rules, in the order they apply:
 *
 * 1. **gate** — drop `similarity < gate`, whatever the freshness;
 * 2. **score** — `similarity × freshness(age, halfLife[kind]) × (boost + importance)`;
 * 3. **order** — score descending, then `at` descending (a tie goes to the newer one);
 * 4. **trim** — at most `limit`.
 *
 * @param candidates - what the store returned.
 * @param options - ranking clock and tunables.
 * @returns the survivors, best first.
 */
export function rankMemories(
  candidates: readonly MemoryCandidate[],
  options: { readonly now: number; readonly config?: RecallConfig | undefined },
): RankedMemory[] {
  const config = options.config ?? DEFAULT_RECALL
  const ranked: RankedMemory[] = []

  for (const candidate of candidates) {
    if (!(candidate.similarity >= config.gate)) continue
    const ageDays = Math.max(0, (options.now - candidate.at) / 86_400_000)
    const halfLife = config.halfLifeDays[candidate.kind as keyof RecallConfig['halfLifeDays']]
      ?? config.halfLifeDays.episode
    const fresh = freshness(ageDays, halfLife)
    const importance = Math.min(1, Math.max(0, candidate.importance))
    const score = candidate.similarity * fresh * (config.importanceBoost + importance)
    ranked.push({ ...candidate, score, fresh, ageDays })
  }

  ranked.sort((left, right) => right.score - left.score || right.at - left.at)
  return ranked.slice(0, config.limit)
}

/**
 * A similarity the deployment can actually compute.
 *
 * We have no embedding service in this profile (and a fake vector would make every
 * number downstream meaningless), so recall compares **token sets**: CJK as
 * character bigrams, latin as lower-cased words. It is the same fallback the
 * soulmate project keeps for when its vector store is down
 * (`agent_core/memory.py:1343`, Jaccard over tokens), and it is honest about what it
 * is — a lexical match, not a semantic one.
 *
 * @param left - one string.
 * @param right - the other.
 * @returns overlap in 0..1.
 */
export function similarityOf(left: string, right: string): number {
  const a = tokensOf(left)
  const b = tokensOf(right)
  if (a.size === 0 || b.size === 0) return 0
  let shared = 0
  for (const token of a) if (b.has(token)) shared += 1
  // Overlap coefficient, not Jaccard. Jaccard punishes a short query against a long
  // memory: 「化工数据」vs「化工产线数据」scores 0.33 there and would never clear a 0.55
  // gate, although a person would call that a match. Dividing by the smaller set keeps
  // "the query is part of the memory" as the thing being measured, which is what a
  // recall tool actually means.
  return shared / Math.min(a.size, b.size)
}

/** Split a string into comparable tokens; CJK by bigram, the rest by word. */
function tokensOf(text: string): Set<string> {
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
