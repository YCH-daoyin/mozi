/**
 * MemPalace — what the shopkeeper remembers about one boss.
 *
 * Three tables, and nothing else: **profile** (how to address you, how you like to
 * be spoken to, what you keep asking about), **commitments** (things he promised to
 * follow up, with a state machine), **interactions** (pointers to what happened,
 * never the content itself).
 *
 * ## Two rules this file exists to enforce
 *
 * **1. The address is never the model's to write.** A model asked to remember a
 * user's name will happily write "亲爱的" into the record the first time someone is
 * friendly. So `address` is accepted **only** from `source: 'user'` — the boss's own
 * words, or a correction he typed. A deposit that tries to set it any other way is
 * dropped and counted, not repaired.
 *
 * **2. This is not the audit trail.** The palace *fades*: weights decay, threads go
 * stale, the boss can delete any of it. The audit stream (`policy/applied`,
 * `budget/applied`, …) never fades and is never touched from here. Keeping the two in
 * separate domains is what lets "forget me" be safe: erasing the palace must not
 * erase the record of what the system actually did.
 *
 * ## Why the palace and the ledger are different files
 *
 * A budget total is a fact about *the deployment*; a preference is a fact about *a
 * person* with a different half-life and a different owner. The palace is keyed by
 * `tenantId:userHandle` and can be cleared per person; the ledger cannot.
 *
 * @module dsh-plugin-ui-copilot/mempalace
 */

import { z } from 'zod'
import { defineDomain, domainTable } from '@deepseek-ai/dsh-storage-domain'

/**
 * The seven kinds of thing the palace keeps about a person
 * (`docs/哲学基座.md` §19 — 记忆的七种样态).
 *
 * The kinds exist because they **decay at different speeds** (see `recall.ts`) and
 * because they are **different shapes of 曾在**: an utterance is "what he said, word
 * for word" (原貌), an episode is "what we were just doing", a preference is "what he
 * keeps coming back to", a fact is "where the plant is", a belief is "what I hold
 * about him" (can be overturned, with a trace), a relation is "what is between us",
 * a world is "how this place runs". One half-life for all of them is how a memory
 * system becomes either a stalker or an amnesiac.
 *
 * **存储引擎（图 / 向量 / 关系库）是存法，不是记忆的种类** —— 见 §19.1。
 */
export const MEMORY_KINDS = /** @type {const} */ ([
  'utterance', 'episode', 'fact', 'preference', 'belief', 'relation', 'world',
])
export type MemoryKind = (typeof MEMORY_KINDS)[number]

/** Storage domain name (regex-constrained: lowercase, digits, underscore). */
export const PALACE_DOMAIN_NAME = 'mem_palace'

/** Table names, in one place because three readers spell them. */
export const PALACE_TABLES = /** @type {const} */ ({
  profiles: 'profiles',
  commitments: 'commitments',
  interactions: 'interactions',
})

/**
 * How the boss likes to be spoken to.
 *
 * Coarse on purpose: a finer grid would imply an accuracy the palace cannot justify
 * from a handful of visits.
 */
export const MANNERS = /** @type {const} */ (['direct', 'explanatory', 'unknown'])

/** One thing the boss keeps coming back to, as a tag and a weight. */
export const interestSchema = z.object({
  topic: z.string().min(1).max(60),
  weight: z.number().min(0).max(100),
  lastAt: z.number(),
})

/** The profile row: one per `tenantId:userHandle`. */
export const profileSchema = z.object({
  tenantId: z.string().min(1),
  userHandle: z.string().min(1),
  /** What to call him. Written only by him (see the red line at the top). */
  address: z.string().min(1).max(24).optional(),
  manner: z.enum(MANNERS).default('unknown'),
  visits: z.number().min(0).default(0),
  firstSeenAt: z.number(),
  lastSeenAt: z.number(),
  interests: z.array(interestSchema).max(12).default([]),
  /** Corrections he typed, kept so a memory can be explained later. */
  corrections: z.array(z.string().max(120)).max(8).default([]),
})

/** One follow-up the shopkeeper owes. */
export const commitmentSchema = z.object({
  id: z.string().min(1),
  tenantId: z.string().min(1),
  userHandle: z.string().min(1),
  /** `REMINDER` is "watch this for you"; `HANDOFF` is "someone is working on it". */
  type: z.enum(['REMINDER', 'HANDOFF']),
  /** Tag-level description. Never the content of the work. */
  what: z.string().min(1).max(120),
  status: z.enum(['pending', 'done', 'dropped']).default('pending'),
  createdAt: z.number(),
  updatedAt: z.number(),
  /** When it stops being worth mentioning; a passed deadline makes it stale. */
  deadline: z.number().optional(),
  /**
   * Every status change, oldest first.
   *
   * Kept so the counter can answer "why has this not happened yet" instead of
   * pretending the thread was never opened.
   */
  history: z.array(z.object({
    at: z.number(),
    from: z.enum(['pending', 'done', 'dropped']),
    to: z.enum(['pending', 'done', 'dropped']),
  })).max(32).default([]),
  /** Set when the thread reached `done` or `dropped`; absent while pending. */
  closedAt: z.number().optional(),
})

/** One visit or one handoff: a pointer, not a transcript. */
export const interactionSchema = z.object({
  id: z.string().min(1),
  tenantId: z.string().min(1),
  userHandle: z.string().min(1),
  at: z.number(),
  /** `visit` | `expert` | `team` | `room`. */
  kind: z.enum(['visit', 'expert', 'team', 'room']),
  /** Expert id, team id, or room name. Never free text. */
  ref: z.string().min(1).max(60),
  outcome: z.enum(['done', 'handed-off', 'abandoned']).default('done'),
})

/** The domain declaration. Version 1: nothing to migrate yet. */
export const palaceDomain = defineDomain({
  name: PALACE_DOMAIN_NAME,
  // v2 adds `deadline` / `history` / `closedAt` to commitments. v1 rows still decode
  // (schema defaults), which is the harness's documented upgrade path — never a
  // stricter schema, never a delete.
  version: 2,
  compatibleVersions: [1],
  tables: {
    [PALACE_TABLES.profiles]: domainTable(profileSchema),
    [PALACE_TABLES.commitments]: domainTable(commitmentSchema),
    [PALACE_TABLES.interactions]: domainTable(interactionSchema),
  },
})

/** Row for one person. */
export type ProfileRow = z.infer<typeof profileSchema>
export type CommitmentRow = z.infer<typeof commitmentSchema>
export type InteractionRow = z.infer<typeof interactionSchema>

/** The key the palace is addressed by. */
export type UserKey = string

/**
 * Build the palace key.
 *
 * `tenantId` first so one tenant's rows sort together; `userHandle` second because
 * that is the only identity DSH has (there is no account system — see the design
 * note in §36).
 * @param tenantId - owning tenant.
 * @param userHandle - local handle (self-reported name or a device id).
 * @returns the composite key.
 */
export function userKey(tenantId: string, userHandle: string): UserKey {
  return `${tenantId}:${userHandle}`
}

/** One deposit, as the model hands it over each turn. */
export interface Deposit {
  /** Only honoured when `source === 'user'`. */
  readonly address?: { readonly value: string; readonly source: 'user' | 'model' }
  readonly manner?: 'direct' | 'explanatory'
  /** Topics the conversation touched. Tags only. */
  readonly interests?: readonly string[]
  readonly commitments?: readonly {
    readonly type: 'REMINDER' | 'HANDOFF'
    readonly what: string
  }[]
  /** Pointers: expert/team/room the boss went to. */
  readonly interactions?: readonly {
    readonly kind: 'expert' | 'team' | 'room'
    readonly ref: string
  }[]
}

/** What one deposit did, for tests and for the log line. */
export interface DepositResult {
  readonly accepted: {
    readonly address?: string
    readonly manner?: string
    readonly interests: readonly string[]
    readonly commitments: readonly string[]
    readonly interactions: readonly string[]
  }
  /** Rejected pieces, each with the rule that rejected it. */
  readonly rejected: readonly { readonly what: string; readonly rule: string }[]
}

/**
 * Reasons a piece of memory is refused outright.
 *
 * The palace records *people*, not *payloads*. Anything that looks like business
 * content is dropped before it reaches a table — because a preference store that can
 * hold a stack trace is a stack-trace store that nobody audited.
 */
const FORBIDDEN = [
  { rule: 'looks-like-code', test: (value: string) => /[{};]\s*$|\n\s*\w+\s*[:(=]/.test(value) },
  { rule: 'looks-like-money', test: (value: string) => /\d{3,}/.test(value) },
  { rule: 'looks-like-path', test: (value: string) => value.includes('/') || value.includes('\\') },
  { rule: 'looks-like-secret', test: (value: string) => /(token|secret|password|api[-_]?key)=/i.test(value) },
]

/**
 * Clean one free-text tag before it becomes memory.
 * @param value - candidate tag.
 * @returns the trimmed tag, or the rule that refused it.
 */
export function sanitizeTag(value: string): { ok: true; value: string } | { ok: false; rule: string } {
  const trimmed = value.trim()
  if (trimmed === '') return { ok: false, rule: 'empty' }
  if (trimmed.length > 60) return { ok: false, rule: 'too-long' }
  for (const forbidden of FORBIDDEN) {
    if (forbidden.test(trimmed)) return { ok: false, rule: forbidden.rule }
  }
  return { ok: true, value: trimmed }
}

/**
 * Decide what one deposit is allowed to write.
 *
 * Pure: no storage, no clock. The caller applies the result, which keeps the rules
 * testable and keeps "what the model asked for" separate from "what the palace kept".
 * @param deposit - what the turn offered.
 * @returns accepted pieces and the rejected ones with reasons.
 */
export function sanitizeDeposit(deposit: Deposit): DepositResult {
  const rejected: { what: string; rule: string }[] = []
  const accepted: {
    address?: string
    manner?: string
    interests: string[]
    commitments: string[]
    interactions: string[]
  } = { interests: [], commitments: [], interactions: [] }

  if (deposit.address !== undefined) {
    if (deposit.address.source !== 'user') {
      // The red line: a model may *ask* for a name, never write one.
      rejected.push({ what: `address:${deposit.address.value}`, rule: 'address-not-from-user' })
    } else {
      const cleaned = sanitizeTag(deposit.address.value)
      if (cleaned.ok) accepted.address = cleaned.value
      else rejected.push({ what: `address:${deposit.address.value}`, rule: cleaned.rule })
    }
  }

  if (deposit.manner !== undefined) accepted.manner = deposit.manner

  for (const topic of deposit.interests ?? []) {
    const cleaned = sanitizeTag(topic)
    if (cleaned.ok) accepted.interests.push(cleaned.value)
    else rejected.push({ what: `interest:${topic}`, rule: cleaned.rule })
  }

  for (const commitment of deposit.commitments ?? []) {
    const cleaned = sanitizeTag(commitment.what)
    if (cleaned.ok) accepted.commitments.push(cleaned.value)
    else rejected.push({ what: `commitment:${commitment.what}`, rule: cleaned.rule })
  }

  for (const interaction of deposit.interactions ?? []) {
    const cleaned = sanitizeTag(interaction.ref)
    if (cleaned.ok) accepted.interactions.push(`${interaction.kind}:${cleaned.value}`)
    else rejected.push({ what: `interaction:${interaction.ref}`, rule: cleaned.rule })
  }

  return { accepted, rejected }
}

/**
 * Fold one accepted deposit into a profile row.
 *
 * Interest weights go up by one per mention and are capped; the profile keeps at most
 * twelve topics, weakest first out. Pure, so the decay policy lives in one place and
 * can be read without a database.
 * @param existing - the row before this deposit, when there was one.
 * @param accepted - output of {@link sanitizeDeposit}.
 * @param now - current epoch ms.
 * @returns the row to write.
 */
export function foldProfile(
  existing: ProfileRow | undefined,
  accepted: DepositResult['accepted'],
  now: number,
  base: { readonly tenantId: string; readonly userHandle: string },
): ProfileRow {
  const interests = new Map<string, { weight: number; lastAt: number }>()
  for (const interest of existing?.interests ?? []) {
    interests.set(interest.topic, { weight: interest.weight, lastAt: interest.lastAt })
  }
  for (const topic of accepted.interests) {
    const current = interests.get(topic)
    interests.set(topic, { weight: Math.min(100, (current?.weight ?? 0) + 1), lastAt: now })
  }
  // Keep the eight strongest: a palace that remembers everything remembers nothing.
  const kept = [...interests.entries()]
    .sort((left, right) => right[1].weight - left[1].weight || right[1].lastAt - left[1].lastAt)
    .slice(0, 8)
    .map(([topic, value]) => ({ topic, weight: value.weight, lastAt: value.lastAt }))

  return {
    tenantId: base.tenantId,
    userHandle: base.userHandle,
    // A correction always wins over what was stored before.
    ...(accepted.address === undefined
      ? existing?.address === undefined ? {} : { address: existing.address }
      : { address: accepted.address }),
    manner: (accepted.manner ?? existing?.manner ?? 'unknown') as ProfileRow['manner'],
    visits: existing?.visits ?? 0,
    firstSeenAt: existing?.firstSeenAt ?? now,
    lastSeenAt: now,
    interests: kept,
    corrections: existing?.corrections ?? [],
  }
}

/**
 * The three things the counter needs on arrival, and nothing else.
 *
 * Deliberately small: the greeting is built on the client from these facts, which is
 * why the server never sends a sentence.
 */
export interface ShopfrontFacts {
  readonly address?: string
  readonly manner: ProfileRow['manner']
  readonly visits: number
  readonly pendingThreads: readonly { readonly what: string; readonly at: number }[]
  readonly staff: { readonly experts: number; readonly teams: number }
}
