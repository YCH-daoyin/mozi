/**
 * Changing a tenant's budget from one sentence — with the reload verified.
 *
 * The hard part is not writing the number. It is that DSH stores a plugin's
 * budget in its profile patch, so a change is only real after Loader recomposes
 * the entry and the new `tenant-budget` instance reports the new cap. Two things
 * follow, and both are wired below rather than promised in a comment:
 *
 * 1. **`ok` means observed, not written.** After the patch is written we poll
 *    for a *different* service instance (`fresh !== before`, which is what proves
 *    the reload happened) whose `snapshot().limit` equals the expected share. A
 *    write we cannot observe is reported as `reload-timeout` — "已写入但未确认" —
 *    never as success.
 * 2. **`willRejectAll` is computed after the reload.** Consumption keeps moving
 *    while Loader recomposes, so a verdict taken before the write can be stale in
 *    the direction that matters (a cap that rejects everyone, reported as safe).
 *    The preview is still returned so a card can warn *before* the write, but the
 *    field that decides the copy is recomputed from the post-reload snapshot.
 *
 * @module dsh-plugin-ui-copilot/budget
 */

/** This shard's books, as `tenant-budget` reports them. */
export interface BudgetSnapshot {
  readonly limit: number
  readonly totalLimit: number
  readonly shardLimit: number
  readonly used: number
  readonly reserved: number
  readonly available: number
  readonly shardCount: number
  readonly shardIndex: number
}

/** What a proposed total would do, computed against the proposed cap. */
export interface BudgetPreview {
  readonly previousTotal: number
  readonly previousShardLimit: number
  readonly totalLimit: number
  readonly shardLimit: number
  readonly used: number
  readonly reserved: number
  readonly available: number
}

/**
 * The subset of `ctx.tenantBudget` this module needs.
 *
 * Structural on purpose: the copilot must not pin a version of the budget
 * plugin, and a face it can read without importing is a face it can also run
 * against a stub in tests.
 */
export interface TenantBudgetFace {
  readonly active: boolean
  readonly singleNode: boolean
  readonly reservePerCall: number
  snapshot(): Promise<BudgetSnapshot | undefined>
  previewTotal(total: number): Promise<BudgetPreview | undefined>
  setTotal(total: number, options?: { readonly source?: string }): Promise<unknown>
}

/** One editable profile row, as `config-editor` exposes it. */
export interface ProfileEntryFace {
  readonly options: { readonly id?: string }
}

/**
 * The subset of `ctx.configEditor` this module needs.
 *
 * `edit` receives the row rather than an id because Loader identity is the
 * concurrency token: a stale row makes the editor refuse instead of writing over
 * someone else's change.
 */
export interface ConfigEditorFace {
  entries(): readonly ProfileEntryFace[]
  edit(
    entry: ProfileEntryFace,
    change: (current: Record<string, unknown>, inherited: Record<string, unknown>) => Record<string, unknown>,
  ): Promise<void>
}

/**
 * Recording provenance inside the profile patch.
 *
 * `config-editor` can write the value but cannot attach a comment to it, so the
 * note is a second, narrow step. Both halves are optional: without them the
 * change still applies, it just leaves no trace in the file.
 */
export interface LimitProvenance {
  /** The expression the line held **before** the write, if any. */
  read(): Promise<string | undefined>
  /**
   * Add `# was: <expression>, env at override: <value>` to that one line.
   * @returns `attached` when the file changed, `skipped` when it did not.
   */
  annotate(note: {
    readonly total: number
    readonly original: string
    readonly envValue: string | undefined
  }): Promise<'attached' | 'skipped'>
}

/** Everything this module borrows from the host. */
export interface BudgetDeps {
  /**
   * Resolve the **current** service. Called once per poll: the instance is
   * replaced by the reload we are waiting for, so a cached reference would never
   * observe the change and the timeout would fire on a healthy system.
   */
  readonly tenantBudget: () => TenantBudgetFace | undefined
  readonly configEditor: () => ConfigEditorFace | undefined
  /** Profile entry id that owns the budget configuration. */
  readonly entryId: string
  /** How long the reload may take before the answer becomes "unverified". */
  readonly reloadTimeoutMs: number
  /** Poll interval while waiting for the reload. */
  readonly pollMs: number
  /** Who asked, for the audit trail (`copilot`). */
  readonly source: string
  readonly now: () => number
  readonly sleep: (ms: number) => Promise<void>
  /** Optional: keep the replaced expression as a comment on the line. */
  readonly provenance?: LimitProvenance
  /** Optional: the env value to record alongside it. */
  readonly env?: () => string | undefined
}

/** The cap was written, the reload was observed, and the numbers agree. */
export interface BudgetApplied {
  readonly kind: 'applied'
  readonly ok: true
  readonly status: 200
  readonly total: number
  /** The shard share the new total implies. */
  readonly expectedShardLimit: number
  /** The share the reloaded instance actually reports. */
  readonly observedShardLimit: number
  /** Left after the reload — the basis of `willRejectAll`. */
  readonly availableAfter: number
  /** Recomputed **after** the reload, never from the pre-write preview. */
  readonly willRejectAll: boolean
  readonly reservePerCall: number
  /** Time from "patch written" to "reload observed". */
  readonly reloadedInMs: number
  /** True when the reloaded instance disagreed and `setTotal` had to repair it. */
  readonly repaired: boolean
  /** Pre-write preview, for the card's before/after row. */
  readonly preview: BudgetPreview
  /** Whether the replaced expression was recorded on the line. */
  readonly annotation: 'attached' | 'skipped' | 'unavailable'
}

/** The patch is on disk, but the running cap was not (or not verifiably) changed. */
export interface BudgetUnverified {
  readonly kind: 'unverified'
  readonly ok: false
  readonly status: 202
  readonly code: 'reload-timeout' | 'repair-failed' | 'deployment-changed'
  readonly detail: string
  readonly total: number
  readonly expectedShardLimit: number
  readonly observedShardLimit?: number
  readonly elapsedMs: number
}

/** Refused before anything was written. */
export interface BudgetRejected {
  readonly kind: 'rejected'
  readonly ok: false
  readonly status: number
  readonly code: string
  readonly detail: string
}

/** One attempt's outcome. */
export type BudgetOutcome = BudgetApplied | BudgetUnverified | BudgetRejected

/** Build a refusal. */
function rejected(status: number, code: string, detail: string): BudgetRejected {
  return { kind: 'rejected', ok: false, status, code, detail }
}

/**
 * Poll until the service instance changes, i.e. until the entry was recomposed.
 * @param before - the instance we wrote the patch against.
 * @param deps - host access and timing.
 * @param deadline - absolute time to give up at.
 * @returns the new instance, or undefined when the deadline passed first.
 */
async function waitForReload(
  before: TenantBudgetFace,
  deps: BudgetDeps,
  deadline: number,
): Promise<TenantBudgetFace | undefined> {
  for (;;) {
    const fresh = deps.tenantBudget()
    if (fresh !== undefined && fresh !== before) return fresh
    if (deps.now() >= deadline) return undefined
    await deps.sleep(deps.pollMs)
  }
}

/**
 * Poll until the live instance reports the expected cap.
 * @param deps - host access and timing.
 * @param expected - the shard share the written total implies.
 * @param deadline - absolute time to give up at.
 * @returns the matching snapshot, or undefined when the deadline passed first.
 */
async function waitForLimit(
  deps: BudgetDeps,
  expected: number,
  deadline: number,
): Promise<BudgetSnapshot | undefined> {
  for (;;) {
    const instance = deps.tenantBudget()
    const snapshot = await instance?.snapshot()
    if (snapshot !== undefined && snapshot.limit === expected) return snapshot
    if (deps.now() >= deadline) return undefined
    await deps.sleep(deps.pollMs)
  }
}

/**
 * Write a new tenant total into the profile, then prove it took effect.
 *
 * Order matters and is deliberate: the patch is written **first**, so the poll
 * afterwards observes something only a real reload could have produced. A
 * `setTotal` before the write would make `snapshot().limit` match immediately
 * and turn the verification into a no-op.
 * @param total - the tenant's whole budget, a non-negative integer.
 * @param deps - host access and timing.
 * @returns the observed outcome; never throws.
 */
export async function applyTenantTotal(total: number, deps: BudgetDeps): Promise<BudgetOutcome> {
  if (!Number.isSafeInteger(total) || total < 0) {
    return rejected(400, 'total-invalid', `total must be a non-negative integer, got ${String(total)}`)
  }

  const service = deps.tenantBudget()
  if (service === undefined) {
    return rejected(503, 'budget-unavailable', 'tenant-budget is not mounted on this host')
  }
  if (!service.active) {
    // The ledger is opened at mount only when `totalLimit > 0`, so a node with
    // no budget has nothing to re-cap. Saying so beats writing a number that
    // guards nothing.
    return rejected(
      422,
      'budget-inactive',
      'this node was started with totalLimit=0, so no ledger exists to re-cap; '
      + 'the first budget must be set in the deployment configuration',
    )
  }
  if (!service.singleNode) {
    // One call moves one shard. On a sharded deployment that breaks Σ s_i ≤ B,
    // and "looks global, changed one node" is worse than a refusal.
    return rejected(
      422,
      'budget-sharded-unsupported',
      'this deployment shards the tenant budget; changing it here would move one '
      + 'node\'s share only, so the copilot refuses instead of pretending',
    )
  }

  const editor = deps.configEditor()
  if (editor === undefined) {
    // Without the profile we could only change the running cap, which the next
    // start silently reverts. That is the "looks applied, was not" outcome this
    // whole path exists to avoid.
    return rejected(
      503,
      'config-editor-unavailable',
      'config-editor is not mounted; a runtime-only change would revert on the next '
      + 'start, so nothing was written',
    )
  }

  const preview = await service.previewTotal(total)
  if (preview === undefined) {
    return rejected(503, 'budget-unavailable', 'the ledger is not open on this node')
  }
  const expected = preview.shardLimit

  const entry = editor.entries().find(row => row.options.id === deps.entryId)
  if (entry === undefined) {
    return rejected(409, 'entry-missing', `no unique profile entry "${deps.entryId}" is addressable`)
  }

  // Read the expression before the write: afterwards the line holds a literal
  // and the provenance is gone.
  const original = await deps.provenance?.read().catch(() => undefined)

  try {
    await editor.edit(entry, current => ({ ...current, totalLimit: total }))
  } catch (error) {
    return rejected(500, 'config-write-failed', String(error).slice(0, 300))
  }

  const written = deps.now()
  const reloaded = await waitForReload(service, deps, written + deps.reloadTimeoutMs)
  if (reloaded === undefined) {
    return {
      kind: 'unverified',
      ok: false,
      status: 202,
      code: 'reload-timeout',
      detail: `配置已写入（totalLimit=${total}），但 ${deps.reloadTimeoutMs} ms 内没有观察到重载，请手动确认`,
      total,
      expectedShardLimit: expected,
      elapsedMs: deps.now() - written,
    }
  }

  let snapshot = await reloaded.snapshot()
  let repaired = false
  if (snapshot === undefined || snapshot.limit !== expected) {
    // The reload happened but the running cap disagrees with the file. Repair it
    // with a second write instead of reporting a number nothing enforces.
    try {
      await reloaded.setTotal(total, { source: deps.source })
      repaired = true
    } catch (error) {
      return {
        kind: 'unverified',
        ok: false,
        status: 202,
        code: 'repair-failed',
        detail: `配置已写入，但重载后的上限修正失败：${String(error).slice(0, 200)}`,
        total,
        expectedShardLimit: expected,
        ...snapshot === undefined ? {} : { observedShardLimit: snapshot.limit },
        elapsedMs: deps.now() - written,
      }
    }
    snapshot = await waitForLimit(deps, expected, deps.now() + deps.reloadTimeoutMs)
    if (snapshot === undefined) {
      return {
        kind: 'unverified',
        ok: false,
        status: 202,
        code: 'reload-timeout',
        detail: `配置已写入并尝试修正，但 ${deps.reloadTimeoutMs} ms 内上限未变成 ${expected}，请手动确认`,
        total,
        expectedShardLimit: expected,
        elapsedMs: deps.now() - written,
      }
    }
  }

  if (snapshot.shardCount > 1) {
    // Someone changed the deployment shape underneath us; the single-node
    // guarantee this call relied on no longer holds.
    return {
      kind: 'unverified',
      ok: false,
      status: 202,
      code: 'deployment-changed',
      detail: `已写入，但重载后的实例报告 ${snapshot.shardCount} 个分片；单节点保证不再成立，请人工确认`,
      total,
      expectedShardLimit: expected,
      observedShardLimit: snapshot.limit,
      elapsedMs: deps.now() - written,
    }
  }

  // The note is added only after the value is live, so the file never claims a
  // provenance for a number the running instance refused to adopt.
  let annotation: BudgetApplied['annotation'] = 'unavailable'
  if (deps.provenance !== undefined) {
    annotation = original === undefined || original === ''
      ? 'skipped'
      : await deps.provenance
        .annotate({ total, original, envValue: deps.env?.() })
        .catch(() => 'skipped')
  }

  return {
    kind: 'applied',
    ok: true,
    status: 200,
    total,
    expectedShardLimit: expected,
    observedShardLimit: snapshot.limit,
    availableAfter: snapshot.available,
    // Post-reload basis, by construction: this line runs after the poll above.
    willRejectAll: snapshot.available < reloaded.reservePerCall,
    reservePerCall: reloaded.reservePerCall,
    reloadedInMs: deps.now() - written,
    repaired,
    preview,
    annotation,
  }
}
