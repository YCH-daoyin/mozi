/**
 * The audit record of a policy write.
 *
 * Changing the rules is the highest-consequence thing this plugin can do, so it
 * must not be silent. One event per successful write (and per successful undo),
 * emitted on `ctx.auditBus` — the same bus `rbac-guard` and `token-billing` use, so
 * one sink receives the whole story.
 *
 * The shape is declared **structurally** here, exactly like `rbac-guard` does: this
 * plugin does not depend on the bridge package, and any mounted service with an
 * `emit` method works. The authoritative schema lives in
 * `kafka-audit-bridge/src/records.ts` (`PolicyWriteEvent`).
 *
 * Two rules govern what goes in:
 *
 * - **What an investigation needs, and nothing more.** The user's own words, the
 *   role, the document path, and the rule on each side. Not the whole document, not
 *   the diff text, not any tool payload.
 * - **Never a guess.** `tenantId` is passed only when `trace-context` actually knows
 *   the Session; an empty field is honest, a fabricated tenant is not. (The bus only
 *   fills what the producer leaves empty, so an explicit value always wins.)
 *
 * @module dsh-plugin-ui-copilot/audit
 */

import { patchPath } from './plan.js'
import type { PatchOp } from './plan.js'

/** Structural face of the audit bus; no dependency on the bridge package. */
export interface AuditBusFace {
  emit(event: unknown): void
}

/** Everything one write contributes to its own audit record. */
export interface PolicyWriteFacts {
  /** True when the write was an undo of a previous one. */
  readonly undo: boolean
  /** Session that issued the write; already proven to be a write role. */
  readonly sessionId: string
  /** Role that authorized it. */
  readonly role: string
  /**
   * The role's business name, when the document declares one.
   *
   * Carried as a fact so a consumer that never reads the policy file can still show
   * 管理员 instead of `admin` — and so the row keeps the name it had when the change
   * was made, even if the role is renamed later.
   */
  readonly roleDescription?: string | undefined
  /** Where the change came from: the guide, or the manual editor. */
  readonly source: 'plan' | 'manual'
  /** The user's words, when there were any. Absent for a hand-edited document. */
  readonly utterance?: string | undefined
  /** Absolute path of the policy document. */
  readonly file: string
  /** The change that was applied (for an undo, the inverse). */
  readonly patch: PatchOp
  /** Backup the write can be reverted from. */
  readonly backup: string
  /** Bytes written. */
  readonly bytes: number
  /** Milliseconds from the rename to the observed reload. */
  readonly reloadMs: number
  /** Tenant, when `trace-context` knows this Session. */
  readonly tenantId?: string | undefined
}

/** The rule (or document value) on one side of a change, as a flat string. */
function sideOf(value: unknown): string | undefined {
  return value === undefined ? undefined : JSON.stringify(value)
}

/**
 * Render one applied patch as the `before` / `after` pair an auditor reads.
 *
 * A decision change is a word; a rule is its JSON. Keeping both as strings is what
 * lets the record stay flat for a columnar sink.
 * @param patch - the change that was written.
 * @returns the two sides, each absent when the change has no such side.
 */
export function sidesOfPatch(patch: PatchOp): { before?: string | undefined; after?: string | undefined } {
  switch (patch.op) {
    case 'insert':
      return { after: sideOf(patch.rule) }
    case 'remove':
      return { before: sideOf(patch.rule) }
    case 'replace':
      return { before: sideOf(patch.before), after: sideOf(patch.after) }
    case 'set-default':
      return { before: patch.before, after: patch.after }
    case 'add-role':
      return { after: sideOf({ role: patch.role, rules: patch.rules, ...patch.description === undefined ? {} : { description: patch.description } }) }
    case 'remove-role':
      return { before: sideOf({ role: patch.role, ruleCount: patch.ruleCount }) }
    case 'bind-session':
      return {
        ...patch.before === undefined ? {} : { before: `sessions.${patch.sessionId}=${patch.before}` },
        ...patch.role === '' ? {} : { after: `sessions.${patch.sessionId}=${patch.role}` },
      }
  }
}

/**
 * Build the audit event for one write.
 * @param facts - what the writer just did.
 * @param now - current epoch ms.
 * @returns a flat record ready for `auditBus.emit`.
 */
export function policyWriteEvent(facts: PolicyWriteFacts, now: number): Record<string, unknown> {
  const sides = sidesOfPatch(facts.patch)
  return {
    schema: 1,
    time: now,
    type: facts.undo ? 'policy/undo' : 'policy/applied',
    sessionId: facts.sessionId,
    role: facts.role,
    ...facts.roleDescription === undefined ? {} : { roleDescription: facts.roleDescription },
    op: facts.patch.op,
    file: facts.file,
    path: patchPath(facts.patch),
    ...sides.before === undefined ? {} : { before: sides.before },
    ...sides.after === undefined ? {} : { after: sides.after },
    ...facts.utterance === undefined || facts.utterance === '' ? {} : { utterance: facts.utterance },
    source: facts.source,
    backup: facts.backup,
    bytes: facts.bytes,
    reloadMs: facts.reloadMs,
    ...facts.tenantId === undefined ? {} : { tenantId: facts.tenantId },
  }
}

/** Everything one budget write contributes to its own audit record. */
export interface BudgetWriteFacts {
  /** Session that issued the write; already proven to be a write role. */
  readonly sessionId: string
  /** Role that authorized it. */
  readonly role: string
  /** The role's business name, when the document declares one. */
  readonly roleDescription?: string | undefined
  /** True when this was the undo button sending a previous total back. */
  readonly undo: boolean
  /** The total before the write, when the writer knew it. */
  readonly before?: number | undefined
  /** The total that was written. */
  readonly after: number
  /** True when the reloaded instance was observed reporting `after`. */
  readonly verified: boolean
  /** Where the change came from: the guide, or the manual editor. */
  readonly source: 'plan' | 'manual'
  /** The profile patch the number lives in. */
  readonly file: string
  /** Time from "patch written" to "reload observed". */
  readonly reloadMs?: number | undefined
  readonly tenantId?: string | undefined
}

/**
 * Build the audit event for one budget write.
 *
 * Deliberately **not** a `policy/applied`: rules say what may run, this says how much
 * running there is money for, and an audit trail that folded them would hide "who
 * raised the cap" inside a list of rule edits.
 * @param facts - what the writer just did.
 * @param now - current epoch ms.
 * @returns a flat record ready for `auditBus.emit`.
 */
export function budgetWriteEvent(facts: BudgetWriteFacts, now: number): Record<string, unknown> {
  return {
    schema: 1,
    time: now,
    type: facts.undo ? 'budget/undo' : 'budget/applied',
    sessionId: facts.sessionId,
    role: facts.role,
    ...facts.roleDescription === undefined ? {} : { roleDescription: facts.roleDescription },
    op: facts.undo ? 'undo-total' : 'set-total',
    file: facts.file,
    path: 'totalLimit',
    ...facts.before === undefined ? {} : { before: facts.before },
    after: facts.after,
    verified: facts.verified,
    source: facts.source,
    ...facts.reloadMs === undefined ? {} : { reloadMs: facts.reloadMs },
    ...facts.tenantId === undefined ? {} : { tenantId: facts.tenantId },
  }
}

/**
 * Emit one budget write record, swallowing a broken bus.
 *
 * Same posture as a policy write: the money already moved, so the sink must not be
 * able to turn a success into a failure — but the gap is reported on stderr.
 * @param bus - the audit bus, when mounted.
 * @param facts - what the writer just did.
 * @param now - current epoch ms.
 * @param onError - reporter; defaults to stderr.
 * @returns whether the event reached the bus.
 */
export function emitBudgetWrite(
  bus: AuditBusFace | undefined,
  facts: BudgetWriteFacts,
  now: number,
  onError: (message: string) => void = message => console.error(message),
): boolean {
  if (bus === undefined) return false
  try {
    bus.emit(budgetWriteEvent(facts, now))
    return true
  } catch (error) {
    onError(`[ui-copilot] audit bus rejected a budget write record: ${String(error)}`)
    return false
  }
}

/**
 * Emit one write record, swallowing a broken bus.
 *
 * A policy write that already succeeded must not be reported as failed because the
 * audit sink was unhappy — but the failure is loud on stderr, because a silent audit
 * gap is worse than a noisy one.
 * @param bus - the audit bus, when mounted.
 * @param facts - what the writer just did.
 * @param now - current epoch ms.
 * @param onError - reporter; defaults to stderr.
 * @returns whether the event reached the bus.
 */
export function emitPolicyWrite(
  bus: AuditBusFace | undefined,
  facts: PolicyWriteFacts,
  now: number,
  onError: (message: string) => void = message => console.error(message),
): boolean {
  if (bus === undefined) return false
  try {
    bus.emit(policyWriteEvent(facts, now))
    return true
  } catch (error) {
    onError(`[ui-copilot] audit bus rejected a policy write record: ${String(error)}`)
    return false
  }
}
