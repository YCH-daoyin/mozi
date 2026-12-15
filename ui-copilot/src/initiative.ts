/**
 * Should the shopkeeper say something, and about what.
 *
 * The decision is a **number**, not a timer and not a switch. Borrowed structurally
 * from the soulmate project's initiative manager (`agent_core/initiative_manager.py:259–340`):
 * a base threshold, adjusted by state, gated by a cooldown. What is not borrowed is
 * its body: no hunger, no fatigue — the shopkeeper's "chromosomes" are his own recent
 * behaviour with this boss.
 *
 * Split of duties, and this is the whole point:
 *
 * - **this file decides whether** (pure, testable, no words);
 * - **`copy.js` decides what** (the client turns `reason` + `thread` into a sentence).
 *
 * A number that decides and a sentence that explains can be argued with. A timer
 * cannot: nobody can explain why 15:42 was the right minute.
 *
 * @module dsh-plugin-ui-copilot/initiative
 */

/** The tunables of "should I speak". All configurable. */
export interface InitiativeConfig {
  /** Urgency needed to open the mouth (0..1). Higher = quieter shopkeeper. */
  readonly threshold: number
  /** Minimum hours between two unsolicited openings. */
  readonly cooldownHours: number
  /** How many threads count as "fully busy" (urgency saturates here). */
  readonly threadCap: number
  /** Days of absence that saturate the absence term. */
  readonly absenceFullDays: number
  /** A thread untouched this long is stale: worth naming, not worth nagging. */
  readonly staleDays: number
  /** Weights of the three terms; they should sum to 1. */
  readonly weights: {
    readonly threads: number
    readonly absence: number
    readonly restraint: number
  }
  /** After being waved off, stay quiet this long. */
  readonly dismissCooldownHours: number
  /** Each dismissal in the window costs this much restraint. */
  readonly dismissPenalty: number
  /** How far back dismissals count. */
  readonly dismissWindowDays: number
}

/** Starting values. Threshold 0.55 is a deliberate middle: talks, but not often. */
export const DEFAULT_INITIATIVE: InitiativeConfig = {
  threshold: 0.55,
  cooldownHours: 24,
  threadCap: 3,
  absenceFullDays: 7,
  staleDays: 14,
  weights: { threads: 0.5, absence: 0.3, restraint: 0.2 },
  dismissCooldownHours: 72,
  dismissPenalty: 0.4,
  dismissWindowDays: 30,
}

/** One open thread, as the palace stores it. */
export interface OpenThread {
  readonly what: string
  /** When it was last touched. */
  readonly at: number
  readonly deadline?: number | undefined
}

/** Everything the decision reads. No session, no model, no clock of its own. */
export interface SpeakInput {
  readonly threads: readonly OpenThread[]
  /** Last time the boss came by, epoch ms. */
  readonly lastSeenAt?: number | undefined
  /** Last time the shopkeeper opened his mouth unprompted. */
  readonly lastSpokeAt?: number | undefined
  /** When the boss last waved him off, if ever. */
  readonly lastDismissedAt?: number | undefined
  /** How many times he was waved off inside the window. */
  readonly dismissalsInWindow: number
}

/** Why the decision came out the way it did — the client turns this into words. */
export type SpeakReason =
  | 'speak'
  | 'no-threads'
  | 'cooling-down'
  | 'dismissed-recently'
  | 'not-urgent'

export interface SpeakDecision {
  readonly speak: boolean
  readonly urgency: number
  readonly reason: SpeakReason
  /** The thread worth naming, when one is; stale beats imminent, imminent beats old. */
  readonly thread?: OpenThread | undefined
  /** True when the named thread is past `staleDays` or past its deadline. */
  readonly stale: boolean
}

/** Is this thread stale at `now`? */
export function isStale(thread: OpenThread, now: number, staleDays: number): boolean {
  if (thread.deadline !== undefined && now > thread.deadline) return true
  return now - thread.at > staleDays * 86_400_000
}

/**
 * Which thread to name, if any.
 *
 * Order: **stale first** (a thing that slipped is the one worth admitting), then the
 * nearest deadline, then the oldest. A shopkeeper who only ever mentions the newest
 * thread is a shopkeeper who forgets.
 * @param threads - open threads.
 * @param now - current epoch ms.
 * @param config - tunables.
 * @returns the thread to name, or undefined when there are none.
 */
export function pickThread(
  threads: readonly OpenThread[],
  now: number,
  config: InitiativeConfig,
): OpenThread | undefined {
  if (threads.length === 0) return undefined
  const ordered = [...threads].sort((left, right) => {
    const leftStale = isStale(left, now, config.staleDays) ? 0 : 1
    const rightStale = isStale(right, now, config.staleDays) ? 0 : 1
    if (leftStale !== rightStale) return leftStale - rightStale
    const leftDue = left.deadline ?? Number.POSITIVE_INFINITY
    const rightDue = right.deadline ?? Number.POSITIVE_INFINITY
    if (leftDue !== rightDue) return leftDue - rightDue
    return left.at - right.at
  })
  return ordered[0]
}

/**
 * Urgency in 0..1 — the number the threshold is compared against.
 *
 * Three terms, weighted:
 *
 * - **threads** — how much he actually owes (`threads/threadCap`, saturating);
 * - **absence** — how long since the boss came by (`days/absenceFullDays`, saturating);
 * - **restraint** — 1 minus what recent dismissals cost.
 *
 * @param input - the state.
 * @param now - current epoch ms.
 * @param config - tunables.
 * @returns urgency in 0..1.
 */
export function urgencyOf(input: SpeakInput, now: number, config: InitiativeConfig): number {
  const threads = Math.min(input.threads.length, config.threadCap) / config.threadCap
  const absentDays = input.lastSeenAt === undefined
    ? config.absenceFullDays
    : Math.max(0, (now - input.lastSeenAt) / 86_400_000)
  const absence = Math.min(absentDays, config.absenceFullDays) / config.absenceFullDays
  const restraint = Math.max(0, 1 - config.dismissPenalty * input.dismissalsInWindow)

  const { threads: wt, absence: wa, restraint: wr } = config.weights
  return Math.min(1, Math.max(0, wt * threads + wa * absence + wr * restraint))
}

/**
 * Decide whether to speak.
 *
 * Order of checks matters and is deliberate:
 *
 * 1. **no threads → silence.** Never invent a reason to talk; a shopkeeper who
 *    interrupts about nothing is worse than one who says nothing.
 * 2. **dismissal cooldown → silence.** Being waved off is information, and it is
 *    respected before any urgency arithmetic runs.
 * 3. **cooldown → silence.** At least `cooldownHours` between two unsolicited turns.
 * 4. **threshold** on urgency.
 *
 * @param input - the state.
 * @param options - clock and tunables.
 * @returns the decision, its urgency, and the reason.
 */
export function shouldSpeak(
  input: SpeakInput,
  options: { readonly now: number; readonly config?: InitiativeConfig | undefined },
): SpeakDecision {
  const config = options.config ?? DEFAULT_INITIATIVE
  const now = options.now
  const urgency = urgencyOf(input, now, config)
  const thread = pickThread(input.threads, now, config)
  const stale = thread === undefined ? false : isStale(thread, now, config.staleDays)

  if (input.threads.length === 0) {
    return { speak: false, urgency, reason: 'no-threads', stale: false }
  }
  if (input.lastDismissedAt !== undefined
    && now - input.lastDismissedAt < config.dismissCooldownHours * 3_600_000) {
    return { speak: false, urgency, reason: 'dismissed-recently', ...thread === undefined ? {} : { thread }, stale }
  }
  if (input.lastSpokeAt !== undefined
    && now - input.lastSpokeAt < config.cooldownHours * 3_600_000) {
    return { speak: false, urgency, reason: 'cooling-down', ...thread === undefined ? {} : { thread }, stale }
  }
  if (urgency < config.threshold) {
    return { speak: false, urgency, reason: 'not-urgent', ...thread === undefined ? {} : { thread }, stale }
  }
  return { speak: true, urgency, reason: 'speak', ...thread === undefined ? {} : { thread }, stale }
}
