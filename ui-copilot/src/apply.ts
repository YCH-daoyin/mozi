/**
 * Writing a planned change to `rbac.yaml`, with the parts that make it reversible.
 *
 * A policy write is not "save the file". Four things happen, in this order, and
 * each one can stop the whole thing:
 *
 * 1. **The file is re-read and the patch re-checked against it.** The card is a
 *    snapshot; between drawing it and clicking 写入 the document may have moved.
 *    A patch that no longer describes the file is refused, never adapted.
 * 2. **A backup is taken, then the new text replaces the file atomically** (temp
 *    file in the same directory, `fsync`, `rename`). A reader never sees half a
 *    document, and a power cut leaves either the old file or the new one.
 * 3. **The reload is awaited, and its result is checked.** `rbac-guard` keeps the
 *    last accepted document when a reload fails, so "the bytes are on disk" is not
 *    "the policy changed". The active document must answer exactly like the file
 *    does over the whole probe matrix — that is the same evaluator enforcement
 *    uses, so a disagreement here is a real disagreement at call time.
 * 4. **Failure rolls back.** Timeout or mismatch restores the backup and waits for
 *    the old policy to be active again before reporting.
 *
 * Everything here takes its filesystem, clock, and evaluator as ports: the
 * ordering above is what the tests exercise, not the FUSE driver.
 *
 * @module dsh-plugin-ui-copilot/apply
 */

import { parse as parseYaml } from 'yaml'

import { verdictFingerprint } from './plan.js'
import type { DecisionFace, PatchOp, RbacRulesFace, RuleFace } from './plan.js'
import { editPolicyTextMany, projectDocument, sameProjection, ruleFaceOf } from './policy-file.js'
import type { ConflictCode, EditOptions, ProjectedDocument } from './policy-file.js'

/** Why a rollback happened. */
export type RollbackCause = 'write-failed' | 'reload-timeout' | 'verify-mismatch'

/** What one apply ended as. `status` is the HTTP status the route should send. */
export type ApplyOutcome =
  | {
    readonly kind: 'applied'
    readonly status: 200
    readonly path: string
    readonly backup: string
    readonly bytes: number
    readonly reloadMs: number
    readonly probes: number
    /** One inverse per applied change, in the order that puts them back. */
    readonly undo: readonly PatchOp[]
    readonly alsoRemoved: readonly string[]
  }
  | { readonly kind: 'conflict'; readonly status: 409; readonly code: ConflictCode; readonly detail?: string }
  | {
    readonly kind: 'rolled-back'
    readonly status: 500
    readonly cause: RollbackCause | 'write-error'
    readonly detail: string
    readonly path: string
    /** Backup the rollback restored from; absent when nothing was written yet. */
    readonly backup?: string
    /** Whether the old policy was observed active again. */
    readonly restored: boolean
  }

/** Everything the write needs from the outside world. */
export interface ApplyDeps {
  /** Absolute path of the policy file, for reporting. */
  readonly path: string
  /** Read the file's current contents. */
  read(): Promise<string>
  /** Copy the current contents aside; returns the backup path. */
  backup(text: string): Promise<string>
  /** Replace the file atomically; returns the number of bytes written. */
  write(text: string): Promise<number>
  /** Put a backup back, atomically. */
  restore(backupPath: string): Promise<void>
  /** `rbac-guard`'s active document. */
  rules(): RbacRulesFace
  /** `rbac-guard`'s evaluator; `undefined` probes the active document. */
  evaluate(document: RbacRulesFace | undefined, input: {
    readonly role: string | undefined
    readonly toolName: string
    readonly args: unknown
  }): DecisionFace
  /** How long a reload may take before the answer is "roll back". */
  readonly reloadTimeoutMs: number
  /** Poll interval while waiting for it. */
  readonly pollMs: number
  sleep(ms: number): Promise<void>
  now(): number
  /**
   * Test-only fault injection, set from the host's environment at mount.
   *
   * Exists because the failure path is otherwise unreachable in a working
   * deployment, and an unreachable rollback is an unproven rollback. Never set
   * from a request, never persisted.
   */
  readonly fault?: 'reload-timeout' | 'verify-mismatch' | undefined
}

/** Tools every probe matrix includes, mirrored from the planner. */
function toolsOf(document: ProjectedDocument | RbacRulesFace | undefined): string[] {
  const found: string[] = []
  for (const list of Object.values(document?.roles ?? {})) {
    for (const rule of list as readonly RuleFace[]) {
      if (!rule.tool.includes('*') && !rule.tool.includes('?')) found.push(rule.tool)
    }
  }
  return found
}

/**
 * Read the client's patch as a patch.
 *
 * The browser sends back a structure the server gave it, but it is still
 * untrusted input crossing a trust boundary: every field is re-derived here, and
 * an unrecognized shape is refused rather than passed to the writer.
 * @param raw - the request body's `patch`.
 * @returns the validated patch, or undefined.
 */
export function parsePatch(raw: unknown): PatchOp | undefined {
  if (typeof raw !== 'object' || raw === null) return undefined
  const value = raw as Record<string, unknown>
  const role = typeof value.role === 'string' && value.role !== '' ? value.role : undefined
  const index = typeof value.index === 'number' && Number.isInteger(value.index) && value.index >= 0
    ? value.index
    : undefined

  const decision = (input: unknown): 'allow' | 'ask' | 'deny' | undefined =>
    input === 'allow' || input === 'ask' || input === 'deny' ? input : undefined

  switch (value.op) {
    case 'insert': {
      const rule = ruleFaceOf(value.rule)
      if (role === undefined || index === undefined || rule === undefined) return undefined
      return { op: 'insert', role, index, rule }
    }
    case 'remove': {
      const rule = ruleFaceOf(value.rule)
      if (role === undefined || index === undefined || rule === undefined) return undefined
      return { op: 'remove', role, index, rule }
    }
    case 'replace': {
      const before = ruleFaceOf(value.before)
      const after = ruleFaceOf(value.after)
      if (role === undefined || index === undefined || before === undefined || after === undefined) return undefined
      return { op: 'replace', role, index, before, after }
    }
    case 'set-default': {
      const before = decision(value.before)
      const after = decision(value.after)
      if (before === undefined || after === undefined) return undefined
      return { op: 'set-default', before, after }
    }
    case 'add-role': {
      if (role === undefined || !Array.isArray(value.rules)) return undefined
      const rules = value.rules.map(item => ruleFaceOf(item))
      if (rules.some(item => item === undefined)) return undefined
      const description = typeof value.description === 'string' && value.description !== '' ? value.description : undefined
      const profileRaw = value.profile
      const profile = typeof profileRaw === 'object' && profileRaw !== null
        ? (() => {
          const record = profileRaw as Record<string, unknown>
          return typeof record.sandbox === 'string' && typeof record.approval === 'string'
            ? { sandbox: record.sandbox, approval: record.approval }
            : undefined
        })()
        : undefined
      return {
        op: 'add-role',
        role,
        rules: rules as RuleFace[],
        ...typeof value.copiedFrom === 'string' ? { copiedFrom: value.copiedFrom } : {},
        ...description === undefined ? {} : { description },
        ...profile === undefined ? {} : { profile },
      }
    }
    case 'remove-role': {
      if (role === undefined) return undefined
      const count = typeof value.ruleCount === 'number' && Number.isInteger(value.ruleCount) ? value.ruleCount : 0
      return { op: 'remove-role', role, ruleCount: count }
    }
    default:
      return undefined
  }
}

/** Parse a policy text into the projection the guard would produce. */
function projectionOf(text: string): ProjectedDocument | undefined {
  try {
    return projectDocument(parseYaml(text))
  } catch {
    return undefined
  }
}

/**
 * Apply one patch, all four steps.
 * @param patch - the validated change.
 * @param deps - filesystem, clock, and guard ports.
 * @returns the outcome the route sends, including the inverse patch on success.
 */
export async function applyPatchToFile(
  patch: PatchOp,
  deps: ApplyDeps,
  options: EditOptions = {},
): Promise<ApplyOutcome> {
  return applyPatchesToFile([patch], deps, options)
}

/**
 * Apply a batch of changes, all four steps, as one write.
 * @param patches - the changes, in write order (removals highest-index-first).
 * @param deps - filesystem, clock, and guard ports.
 * @param options - insert strictness, and "this batch must change no verdict".
 * @returns the outcome the route sends, including the inverse patches on success.
 */
export async function applyPatchesToFile(
  patches: readonly PatchOp[],
  deps: ApplyDeps,
  options: EditOptions = {},
): Promise<ApplyOutcome> {
  let before: string
  try {
    before = await deps.read()
  } catch (error) {
    return { kind: 'rolled-back', status: 500, cause: 'write-error', detail: `cannot read ${deps.path}: ${String(error)}`, path: deps.path, restored: false }
  }

  const beforeDoc = projectionOf(before)
  if (beforeDoc === undefined) {
    return { kind: 'conflict', status: 409, code: 'yaml-invalid', detail: 'the policy file does not parse' }
  }

  // Step 1: does every change still describe this file?
  const edit = editPolicyTextMany(before, patches, options)
  if (!edit.ok) return { kind: 'conflict', status: 409, code: edit.code, ...edit.detail === undefined ? {} : { detail: edit.detail } }

  const expected = projectionOf(edit.text)
  if (expected === undefined) {
    return { kind: 'conflict', status: 409, code: 'yaml-invalid', detail: 'the edited document does not parse' }
  }

  /**
   * "This changes nothing" is a claim, and claims get checked by the engine.
   *
   * The cleanup card exists because a rule never fired; if removing it *would* change
   * a verdict, either the document moved under the card or my reading of the globs was
   * wrong. Both mean: do not write.
   */
  if (options.expectNoEffect === true) {
    const tools = [...new Set([...toolsOf(beforeDoc), ...toolsOf(expected)])]
    const unchanged = verdictFingerprint((document, input) => deps.evaluate(document, input), beforeDoc, tools)
      === verdictFingerprint((document, input) => deps.evaluate(document, input), expected, tools)
    if (!unchanged) {
      return {
        kind: 'conflict',
        status: 409,
        code: 'would-change-behavior',
        detail: 'removing these would change at least one verdict; nothing was written',
      }
    }
  }

  // Step 2: backup, then atomic replace.
  let backup: string
  try {
    backup = await deps.backup(before)
  } catch (error) {
    return { kind: 'rolled-back', status: 500, cause: 'write-error', detail: `backup failed: ${String(error)}`, path: deps.path, restored: false }
  }

  let bytes: number
  try {
    bytes = await deps.write(edit.text)
  } catch (error) {
    // `rename` is the only step that changes the file, so a failure here means the
    // old document is still the one on disk.
    return { kind: 'rolled-back', status: 500, cause: 'write-error', detail: `write failed: ${String(error)}`, path: deps.path, backup, restored: true }
  }

  const rollback = async (cause: RollbackCause, detail: string): Promise<ApplyOutcome> => {
    let restored = false
    try {
      await deps.restore(backup)
      restored = await seen(deps, () => sameProjection(projectDocument(deps.rules()), beforeDoc), deps.reloadTimeoutMs)
    } catch (error) {
      console.error(`[ui-copilot] rollback failed: ${String(error)}`)
    }
    return { kind: 'rolled-back', status: 500, cause, detail, path: deps.path, backup, restored }
  }

  // The write is only "done" once the bytes on disk are the bytes we wrote.
  const readBack = await deps.read().catch(() => undefined)
  if (readBack !== edit.text) return rollback('write-failed', 'the file on disk is not the text we wrote')

  // Step 3a: wait until the guard's active document *is* the file.
  const started = deps.now()
  const landed = deps.fault === 'reload-timeout'
    ? false
    : await seen(deps, () => sameProjection(projectDocument(deps.rules()), expected), deps.reloadTimeoutMs)
  if (!landed) return rollback('reload-timeout', `no reload observed within ${deps.reloadTimeoutMs}ms`)
  const reloadMs = deps.now() - started

  // Step 3b: and until it *answers* like the file, over the whole matrix.
  // The active document is read once more rather than passed as `undefined`:
  // "undefined means the live one" is a guard convention this layer should not
  // have to know, and reading it makes the comparison explicit.
  const tools = [...new Set([...toolsOf(beforeDoc), ...toolsOf(expected)])]
  const want = verdictFingerprint((document, input) => deps.evaluate(document, input), expected, tools)
  const live = projectDocument(deps.rules())
  const got = deps.fault === 'verify-mismatch'
    ? `${want}\n# injected mismatch`
    : verdictFingerprint((document, input) => deps.evaluate(document, input), live, tools)
  if (want !== got) return rollback('verify-mismatch', 'the active policy does not answer like the file')

  return {
    kind: 'applied',
    status: 200,
    path: deps.path,
    backup,
    bytes,
    reloadMs,
    probes: want.split('\n').length,
    undo: edit.undo,
    alsoRemoved: edit.alsoRemoved,
  }
}

/**
 * Poll until `probe` holds, or the deadline passes.
 * @param deps - clock and sleep ports.
 * @param probe - the condition.
 * @param timeoutMs - deadline.
 * @returns whether it held before the deadline.
 */
async function seen(deps: ApplyDeps, probe: () => boolean, timeoutMs: number): Promise<boolean> {
  const deadline = deps.now() + timeoutMs
  for (;;) {
    if (probe()) return true
    if (deps.now() >= deadline) return false
    await deps.sleep(deps.pollMs)
  }
}
