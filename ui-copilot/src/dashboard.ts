/**
 * The board for the person standing in front of the projector.
 *
 * The panel answers "what is going on with *this* session". A dashboard answers a
 * different question: what has the deployment been doing today, and who changed the
 * rules. Same facts, different granularity — and deliberately **aggregated here**, on
 * the server, so the page is a rendering job and cannot become a second interpretation
 * of the audit trail.
 *
 * Two limits this module is honest about, because a dashboard that forgets them lies:
 *
 * - **The window is the ring, not the day.** The screen feed keeps the last N events;
 *   `scanned` says how many were looked at. "Today" is a filter applied to those, not a
 *   claim that the whole day is in memory (the durable copy is in the sink).
 * - **Unknown is not zero.** A missing budget service is `state: 'unavailable'`, not a
 *   zero line; a tool with no blocks simply does not appear.
 *
 * @module dsh-plugin-ui-copilot/dashboard
 */

/** One activity row, as the audit bridge hands it over. */
export interface ActivityRow {
  readonly at: number
  readonly type: string
  readonly tool?: string
  readonly outcome: 'blocked' | 'asked' | 'failed' | 'ran' | 'policy'
  readonly actor: string
  /** Policy writes only: the document path of the change. */
  readonly path?: string
  /** Writes only: `plan` (a sentence, or a screen) or `manual` (a hand edit). */
  readonly source?: 'plan' | 'manual'
  /** Budget writes only: the totals on each side of the change. */
  readonly before?: number
  readonly after?: number
  /** True when the actor is a session handle: group it, never print it. */
  readonly anonymous?: true
}

/** The budget face the board reads. */
export interface WaterFacts {
  readonly state: 'ready'
  readonly limit: number
  readonly used: number
  readonly reserved: number
  readonly available: number
  readonly ratio: number
  readonly observedSince: number | null
}

/** Everything the board renders, as data. */
export interface DashboardFacts {
  readonly now: number
  /** Start of the window (local midnight), epoch ms. */
  readonly since: number
  /** How many ring entries were scanned, and how many of them fell inside the window. */
  readonly scanned: number
  readonly inWindow: number
  readonly outcomes: {
    readonly blocked: number
    readonly asked: number
    readonly failed: number
    readonly ran: number
    readonly policy: number
    /** Budget writes: a money change is its own tally, not a kind of rule change. */
    readonly budget: number
  }
  /** Blocked calls, by tool, most blocked first. */
  readonly blockedByTool: readonly { readonly tool: string; readonly count: number }[]
  /**
   * Who called anything, most active first.
   *
   * `anonymous` rows are folded into one bucket with no name: a projector must never
   * show `会话 …3c2e4a`, and the page is where the bucket gets its words.
   */
  readonly actors: readonly {
    readonly actor?: string
    readonly anonymous?: true
    readonly total: number
    readonly blocked: number
  }[]
  readonly water: WaterFacts | { readonly state: 'unavailable' }
  /**
   * Rule changes, newest first, **merged** when they happened together.
   *
   * Two clicks inside one second are one decision seen twice; a board that prints four
   * rows for it makes a routine cleanup look like a storm.
   */
  readonly timeline: readonly {
    readonly at: number
    readonly actor?: string
    readonly anonymous?: true
    /** `policy` = the rules moved; `budget` = the ceiling moved. */
    readonly kind: 'policy' | 'budget'
    /** Budget rows only: the totals on each side, in the order they were written. */
    readonly before?: number
    readonly after?: number
    readonly count: number
    /** Deduplicated, in first-seen order: `applied` / `undo`. */
    readonly actions: readonly ('applied' | 'undo')[]
    /** Role names parsed out of `roles.<name>[i]`, deduplicated. */
    readonly roles: readonly string[]
    readonly files: readonly string[]
    readonly sources: readonly ('plan' | 'manual')[]
  }[]
}

/**
 * Count occurrences into a descending list.
 *
 * 并列的按键按码点排，**不用 `localeCompare`**：它会跟着机器的语言环境变，
 * 同一份数据在不同机器上排出来的顺序不一样（测试与榜都会飘）。
 */
function rank(map: Map<string, number>): { key: string; count: number }[] {
  return [...map.entries()]
    .map(([key, count]) => ({ key, count }))
    .sort((a, b) => b.count - a.count || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))
}

/**
 * Start of the local day containing `now`.
 * @param now - epoch ms.
 * @returns that day's 00:00, epoch ms.
 */
export function startOfDay(now: number): number {
  const date = new Date(now)
  date.setHours(0, 0, 0, 0)
  return date.getTime()
}

/**
 * Fold the audit ring into the board's numbers.
 *
 * @param rows - the ring, newest first or not; order does not matter here.
 * @param budget - the current budget reading, or undefined when that service is absent.
 * @param now - current epoch ms.
 * @returns the facts the page renders, with the window and the scan size named.
 */
export function dashboardFacts(
  rows: readonly ActivityRow[],
  budget: { limit: number; used: number; reserved: number; available: number; observedSince?: number | null } | undefined,
  now: number,
): DashboardFacts {
  const since = startOfDay(now)
  const today = rows.filter(row => row.at >= since)

  const outcomes = { blocked: 0, asked: 0, failed: 0, ran: 0, policy: 0, budget: 0 }
  const blockedTools = new Map<string, number>()
  const byActor = new Map<string, { total: number; blocked: number; anonymous: boolean }>()
  const changes: ChangeRecord[] = []

  for (const row of today) {
    outcomes[row.outcome] += 1

    if (row.outcome === 'blocked') {
      const tool = row.tool ?? 'unknown'
      blockedTools.set(tool, (blockedTools.get(tool) ?? 0) + 1)
    }

    // One bucket for every unnamed session: the board groups, it never prints hashes.
    const actorKey = row.anonymous === true ? '\u0000anonymous' : row.actor
    const actor = byActor.get(actorKey) ?? { total: 0, blocked: 0, anonymous: row.anonymous === true }
    actor.total += 1
    if (row.outcome === 'blocked') actor.blocked += 1
    byActor.set(actorKey, actor)

    const isPolicy = row.type === 'policy/applied' || row.type === 'policy/undo'
    const isBudget = row.type === 'budget/applied' || row.type === 'budget/undo'
    if (isPolicy || isBudget) {
      changes.push({
        at: row.at,
        ...row.anonymous === true ? { anonymous: true as const } : { actor: row.actor },
        type: row.type,
        kind: isBudget ? 'budget' : 'policy',
        source: row.source ?? 'plan',
        ...row.tool === undefined ? {} : { file: row.tool },
        ...row.path === undefined ? {} : { role: roleOfPath(row.path) },
        ...isBudget && row.before !== undefined ? { before: row.before } : {},
        ...isBudget && row.after !== undefined ? { after: row.after } : {},
      })
    }
  }

  const water: DashboardFacts['water'] = budget === undefined || budget.limit <= 0
    ? { state: 'unavailable' }
    : {
      state: 'ready',
      limit: budget.limit,
      used: budget.used,
      reserved: budget.reserved,
      available: budget.available,
      ratio: Math.min(1, Math.max(0, budget.used / budget.limit)),
      observedSince: budget.observedSince ?? null,
    }

  return {
    now,
    since,
    scanned: rows.length,
    inWindow: today.length,
    outcomes,
    blockedByTool: rank(blockedTools).map(item => ({ tool: item.key, count: item.count })),
    actors: rank(new Map([...byActor].map(([key, counts]) => [key, counts.total])))
      .slice(0, 8)
      .map(item => {
        const counts = byActor.get(item.key)
        return {
          ...counts?.anonymous === true ? { anonymous: true as const } : { actor: item.key },
          total: item.count,
          blocked: counts?.blocked ?? 0,
        }
      }),
    water,
    timeline: mergeChanges(changes),
  }
}

/** One policy change, before merging. Optional fields allow `undefined` on purpose. */
interface ChangeRecord {
  readonly at: number
  readonly actor?: string | undefined
  readonly anonymous?: true | undefined
  readonly type: 'policy/applied' | 'policy/undo' | 'budget/applied' | 'budget/undo'
  readonly kind: 'policy' | 'budget'
  readonly source: 'plan' | 'manual'
  readonly file?: string | undefined
  readonly role?: string | undefined
  readonly before?: number | undefined
  readonly after?: number | undefined
}

/** `roles.operator[2]` → `operator`; anything else has no role to name. */
function roleOfPath(path: string | undefined): string | undefined {
  if (path === undefined) return undefined
  const match = /^roles\.([^.[\]]+)/.exec(path)
  return match?.[1]
}

/**
 * Fold changes that happened together into one row.
 *
 * "Together" is one second and the same actor: a plan write and its undo arrive as two
 * events within milliseconds, and they are one story about one document.
 * @param changes - policy events, in any order.
 * @returns batches, newest first, at most 20.
 */
function mergeChanges(changes: readonly ChangeRecord[]): DashboardFacts['timeline'] {
  const sorted = [...changes].sort((a, b) => b.at - a.at)
  const batches: Array<{
    at: number
    actor?: string | undefined
    anonymous?: true | undefined
    kind: 'policy' | 'budget'
    count: number
    actions: ('applied' | 'undo')[]
    roles: string[]
    files: string[]
    sources: ('plan' | 'manual')[]
    before?: number | undefined
    after?: number | undefined
  }> = []

  for (const change of sorted) {
    const last = batches[batches.length - 1]
    const sameActor = last !== undefined && last.actor === change.actor && last.anonymous === change.anonymous
    /**
     * Money never merges.
     *
     * Two rule edits a second apart are one decision seen twice. Two money changes a
     * second apart are two amounts, and folding them would leave a single number that
     * never existed. Only policy writes batch.
     */
    const mergeable = change.kind === 'policy'
    if (mergeable && last !== undefined && sameActor && last.kind === 'policy' && Math.abs(last.at - change.at) <= 1_000) {
      last.count += 1
      // The sentence narrates what happened, so a batch reads oldest-first even though
      // the list itself is newest-first.
      const action = change.type === 'policy/applied' ? 'applied' : 'undo'
      if (!last.actions.includes(action)) last.actions.unshift(action)
      if (change.role !== undefined && !last.roles.includes(change.role)) last.roles.unshift(change.role)
      if (change.file !== undefined && !last.files.includes(change.file)) last.files.push(change.file)
      if (!last.sources.includes(change.source)) last.sources.push(change.source)
      continue
    }

    batches.push({
      at: change.at,
      ...change.anonymous === true ? { anonymous: true as const } : { actor: change.actor },
      kind: change.kind,
      count: 1,
      actions: [change.type === 'policy/applied' || change.type === 'budget/applied' ? 'applied' : 'undo'],
      roles: change.role === undefined ? [] : [change.role],
      files: change.file === undefined ? [] : [change.file],
      sources: [change.source],
      ...change.before === undefined ? {} : { before: change.before },
      ...change.after === undefined ? {} : { after: change.after },
    })
  }

  return batches.slice(0, 20).map(batch => ({
    at: batch.at,
    ...batch.anonymous === true ? { anonymous: true as const } : batch.actor === undefined ? {} : { actor: batch.actor },
    kind: batch.kind,
    ...batch.before === undefined ? {} : { before: batch.before },
    ...batch.after === undefined ? {} : { after: batch.after },
    count: batch.count,
    actions: batch.actions,
    roles: batch.roles,
    files: batch.files,
    sources: batch.sources,
  }))
}
