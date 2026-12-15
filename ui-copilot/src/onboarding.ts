/**
 * The welcome screen's **facts**: everything the client needs, and no sentence.
 *
 * M3 moved the boundary. The host answers "what is true right now"; the client
 * decides what to say about it. So this module never returns prose — no greeting,
 * no card titles, no verdict sentences — only enums, counts, and the raw reasons
 * behind a verdict (`{ tone, reasons: [{ code: 'default-allow' }] }`).
 *
 * Two rules survive from M2 unchanged:
 *
 * 1. **Nothing here blocks the first paint.** There is no greeting to wait for any
 *    more; the client renders one from constants while these facts are in flight.
 * 2. **A card degrades alone.** Each source has its own state, its own deadline,
 *    and its own failure reason, so one slow ledger cannot blank the screen.
 *
 * @module dsh-plugin-ui-copilot/onboarding
 */

import { deadRules } from './analysis.js'
import type { Finding } from './analysis.js'
import type { RbacRulesFace, RuleFace } from './plan.js'

/** Why the posture is not clean. Codes only: the wording lives in the client. */
export type HealthReason =
  | { readonly code: 'default-allow' }
  | {
    readonly code: 'wildcard-role'
    /** Role identifiers; `description` is data from the rules document, not copy. */
    readonly roles: readonly { readonly name: string; readonly description?: string }[]
  }
  | {
    /**
     * Rules that look like policy and are not: covered by an earlier rule, or an
     * exact copy of one. The facts carry where, so the screen can point at them.
     */
    readonly code: 'never-fires'
    readonly count: number
    readonly items: readonly Finding[]
  }

/** One recent activity row, as facts. */
export interface AuditFact {
  readonly at: number
  readonly type: string
  readonly tool?: string
  readonly outcome: 'blocked' | 'asked' | 'failed' | 'ran' | 'policy'
  /** Role name, or an anonymous session handle. Never a raw session id. */
  readonly actor: string
}

/** The whole first screen, as data. */
export interface WelcomeFacts {
  readonly lang: 'zh'
  readonly policy:
    | {
      readonly state: 'ready'
      readonly roles: number
      readonly rules: number
      /** Where the document came from, and its text — data, not copy. */
      readonly source?: { readonly path?: string; readonly text: string }
    }
    | { readonly state: 'unavailable' }
  readonly health:
    | {
      readonly state: 'ready'
      readonly tone: 'ok' | 'warn' | 'alert'
      readonly reasons: readonly HealthReason[]
    }
    | { readonly state: 'unavailable' }
  readonly budget:
    | {
      readonly state: 'ready'
      readonly limit: number
      readonly used: number
      readonly reserved: number
      readonly available: number
      /**
       * Oldest record the ledger still knows about, or `null` when it has none.
       *
       * A forecast is only honest if it names its window; the client says
       * "since this ledger started", never "the last seven days".
       */
      readonly observedSince: number | null
    }
    | { readonly state: 'timeout' }
    | { readonly state: 'unavailable' }
  readonly audit:
    | {
      readonly state: 'ready'
      readonly total: number
      readonly blocked: number
      readonly items: readonly AuditFact[]
    }
    | { readonly state: 'empty' }
    | {
      readonly state: 'unavailable'
      /** `channel-off`: no bridge; `tenant-unknown`: cannot filter; `read-failed`: source threw. */
      readonly reason: 'channel-off' | 'tenant-unknown' | 'read-failed'
    }
  readonly deployment: { readonly singleNode: boolean }
}

/** What the screen reads from the host. All optional: absence is a state. */
export interface OnboardingDeps {
  /** The active rules document, if `rbac-guard` is mounted. */
  readonly rules?: (() => RbacRulesFace) | undefined
  /** The budget face, if `tenant-budget` is mounted. */
  readonly budget?: { snapshot(): Promise<BudgetSnapshotFace | undefined> } | undefined
  /**
   * Recent activity, newest first. Absent means the audit channel is not mounted
   * at all — a different fact from "mounted and empty".
   */
  readonly audit?: ((limit: number) => readonly ActivityEntryFace[] | undefined) | undefined
  /**
   * The tenant this request belongs to; `undefined` means the feed cannot be
   * filtered and must not be shown.
   */
  readonly tenantOf?: ((sessionId: string | undefined) => string | undefined) | undefined
  /**
   * The rules document's text and path, for the "看底层配置" disclosure.
   *
   * Reads a file, so the caller is expected to cache it; failures are a state.
   */
  readonly policySource?: (() => { readonly path?: string; readonly text: string } | undefined) | undefined
  readonly now: () => number
}

/** Structural face of one activity entry (from the audit bridge's ring). */
export interface ActivityEntryFace {
  readonly at: number
  readonly type: string
  readonly tool?: string
  readonly outcome: 'blocked' | 'asked' | 'failed' | 'ran' | 'policy'
  /** Already a name a person recognises: business name, role id, or a handle. */
  readonly actor: string
  /** Policy documents only: `plan` or `manual`, so the card can say which gear. */
  readonly source?: 'plan' | 'manual'
  readonly tenantId?: string
}

/** The subset of the budget snapshot these facts carry. */
export interface BudgetSnapshotFace {
  readonly tenantId: string
  readonly limit: number
  readonly used: number
  readonly available: number
  readonly reserved: number
  readonly observedSince?: number | null
}

/** Cache and deadline settings. */
export interface OnboardingSettings {
  /** Budget reading lifetime; the blueprint fixes this at 30 s. */
  readonly budgetTtlMs: number
  /** Per-card deadline; a slow card degrades instead of blocking the screen. */
  readonly cardTimeoutMs: number
}

/** How many entries the card reads from the ring, and how many facts it returns. */
const AUDIT_READ_LIMIT = 20
const AUDIT_FACT_ROWS = 5

/** Does this role allow everything, with no narrowing rule in front of it? */
function allowsEverything(list: readonly RuleFace[]): boolean {
  return list.some(rule => rule.tool === '*' && rule.decision === 'allow')
}

/**
 * The *reasons* behind a posture, not a sentence about it.
 *
 * `tone` is a presentation hint the client may ignore; the codes are the contract.
 * @param rules - the active document, or undefined when unavailable.
 * @returns tone plus reason codes, or undefined when the document could not be read.
 */
export function healthReasons(rules: RbacRulesFace | undefined): {
  readonly tone: 'ok' | 'warn' | 'alert'
  readonly reasons: readonly HealthReason[]
} | undefined {
  if (rules === undefined) return undefined

  const reasons: HealthReason[] = []
  let tone: 'ok' | 'warn' | 'alert' = 'ok'

  // The posture first: a hole outranks a decoration.
  if ((rules.defaultDecision ?? 'deny') === 'allow') {
    tone = 'alert'
    reasons.push({ code: 'default-allow' })
  } else {
    const wide = Object.entries(rules.roles ?? {}).filter(([, list]) => allowsEverything(list))
    if (wide.length > 0) {
      tone = 'warn'
      reasons.push({
        code: 'wildcard-role',
        roles: wide.map(([name]) => {
          const description = rules.roleDescriptions?.[name]
          return description === undefined ? { name } : { name, description }
        }),
      })
    }
  }

  // Then the quiet one: rules that cannot fire. Reported *alongside* a posture
  // problem rather than instead of it — they are different answers to "what is wrong
  // with this document", and both are worth one line.
  const dead = deadRules(rules)
  if (dead.length > 0) {
    if (tone === 'ok') tone = 'warn'
    reasons.push({ code: 'never-fires', count: dead.length, items: dead })
  }

  return { tone, reasons }
}

/** Reject after `ms`, so one slow card cannot hold the screen. */
function withDeadline<T>(work: Promise<T>, ms: number): Promise<T | 'timeout'> {
  return new Promise<T | 'timeout'>((resolve, reject) => {
    let settled = false
    // Deliberately **not** unref'd: this timer is the deadline itself. An unref'd
    // deadline lets the process drain before it fires, which turns a slow ledger
    // into "the request never answered" instead of "this card timed out".
    const timer = setTimeout(() => {
      if (settled) return
      settled = true
      resolve('timeout')
    }, ms)
    void work.then(
      value => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        resolve(value)
      },
      (error: unknown) => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        reject(error)
      },
    )
  })
}

/** One cached reading, tagged with the tenant it belongs to. */
interface BudgetCache {
  readonly tenantId: string
  readonly value: BudgetSnapshotFace | undefined
  readonly at: number
}

/**
 * Build the facts reader.
 * @param deps - host access; every source is optional.
 * @param settings - cache lifetime and per-card deadline.
 * @returns a reader plus an invalidator for writers to call.
 */
export function createWelcome(deps: OnboardingDeps, settings: OnboardingSettings): {
  facts(sessionId?: string): Promise<WelcomeFacts>
  invalidate(): void
} {
  let cache: BudgetCache | undefined
  let inflight: Promise<BudgetSnapshotFace | undefined> | undefined
  /**
   * Last tenant the ledger reported.
   *
   * A single-tenant process has exactly one ledger, so its id is a legitimate
   * fallback when the request carries no session (a fresh tab has none yet).
   * It is only ever used to *filter*, never to widen what is shown: if neither
   * this nor the session resolves a tenant, the feed is withheld.
   */
  let ledgerTenant: string | undefined

  /** Read the ledger, honouring the TTL and a single in-flight call. */
  const budgetReading = async (): Promise<BudgetSnapshotFace | undefined> => {
    const fresh = cache !== undefined && deps.now() - cache.at < settings.budgetTtlMs ? cache : undefined
    if (fresh !== undefined) return fresh.value
    if (inflight !== undefined) return inflight

    const source = deps.budget
    if (source === undefined) return undefined

    inflight = (async () => {
      try {
        const value = await source.snapshot()
        // Tag with the tenant that produced it: a cache without a tenant key is
        // how one tenant's numbers reach another tenant's screen.
        if (value !== undefined) {
          cache = { tenantId: value.tenantId, value, at: deps.now() }
          ledgerTenant = value.tenantId
        }
        return value
      } finally {
        inflight = undefined
      }
    })()
    return inflight
  }

  /**
   * Read the rules document, treating a missing service as a state.
   *
   * The accessor throws when `rbac-guard` is not mounted (that is how the route
   * signals absence). A `throw` escaping here would turn one missing optional
   * plugin into a 503 for the whole screen, which is the opposite of "each card
   * degrades alone".
   */
  const readRules = (): RbacRulesFace | undefined => {
    try {
      return deps.rules?.()
    } catch {
      return undefined
    }
  }

  const policyFacts = (): WelcomeFacts['policy'] => {
    const rules = readRules()
    if (rules === undefined) return { state: 'unavailable' }
    const roles = Object.keys(rules.roles ?? {}).length
    const count = Object.values(rules.roles ?? {}).reduce((sum, list) => sum + list.length, 0)

    let source: { path?: string; text: string } | undefined
    try {
      source = deps.policySource?.()
    } catch {
      source = undefined
    }

    return {
      state: 'ready',
      roles,
      rules: count,
      ...source === undefined ? {} : { source },
    }
  }

  const healthFacts = (): WelcomeFacts['health'] => {
    const verdict = healthReasons(readRules())
    return verdict === undefined
      ? { state: 'unavailable' }
      : { state: 'ready', tone: verdict.tone, reasons: verdict.reasons }
  }

  const budgetFacts = async (): Promise<WelcomeFacts['budget']> => {
    if (deps.budget === undefined) return { state: 'unavailable' }

    let reading: BudgetSnapshotFace | undefined | 'timeout'
    try {
      reading = await withDeadline(budgetReading(), settings.cardTimeoutMs)
    } catch {
      reading = undefined
    }
    if (reading === 'timeout') return { state: 'timeout' }
    if (reading === undefined) return { state: 'unavailable' }
    return {
      state: 'ready',
      limit: reading.limit,
      used: reading.used,
      reserved: reading.reserved,
      available: reading.available,
      observedSince: reading.observedSince ?? null,
    }
  }

  const auditFacts = (sessionId: string | undefined): WelcomeFacts['audit'] => {
    if (deps.audit === undefined) return { state: 'unavailable', reason: 'channel-off' }

    // Session first, ledger second: the ledger fallback keeps the card useful on a
    // fresh tab, which has no session id to resolve yet.
    const tenantId = deps.tenantOf?.(sessionId) ?? ledgerTenant
    if (tenantId === undefined) return { state: 'unavailable', reason: 'tenant-unknown' }

    let all: readonly ActivityEntryFace[] | undefined
    try {
      all = deps.audit(AUDIT_READ_LIMIT)
    } catch {
      return { state: 'unavailable', reason: 'read-failed' }
    }
    if (all === undefined) return { state: 'unavailable', reason: 'read-failed' }

    // The ring is not partitioned; this filter is the only thing keeping another
    // tenant's activity off this screen.
    const mine = all.filter(entry => entry.tenantId === tenantId)
    if (mine.length === 0) return { state: 'empty' }

    return {
      state: 'ready',
      total: mine.length,
      blocked: mine.filter(entry => entry.outcome === 'blocked').length,
      items: mine.slice(0, AUDIT_FACT_ROWS).map(entry => ({
        at: entry.at,
        type: entry.type,
        ...entry.tool === undefined ? {} : { tool: entry.tool },
        outcome: entry.outcome,
        actor: entry.actor,
        ...entry.source === undefined ? {} : { source: entry.source },
      })),
    }
  }

  return {
    invalidate(): void {
      cache = undefined
    },

    async facts(sessionId?: string): Promise<WelcomeFacts> {
      return {
        lang: 'zh',
        policy: policyFacts(),
        health: healthFacts(),
        budget: await budgetFacts(),
        audit: auditFacts(sessionId),
        // Single-node is a fact about the deployment, not a promise about a button.
        deployment: { singleNode: true },
      }
    },
  }
}

/** Whether this release serves the given language at all. */
export function servesLanguage(lang: string | undefined): boolean {
  if (lang === undefined || lang === '') return true
  return lang.toLowerCase().startsWith('zh')
}
