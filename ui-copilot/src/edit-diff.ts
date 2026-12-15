/**
 * Reading a raw YAML edit back as **one structured change**.
 *
 * The manual gear shows the document and lets someone type in it, but it must not
 * grow a second write path: authorization, concurrency re-check, backup, atomic
 * replace, reload verification and rollback all live in `apply.ts` and only speak
 * {@link PatchOp}. So the editor's text is translated here — and when the edit is
 * not expressible as one op, it is **refused**, not approximated.
 *
 * Why one op: the whole system is built on "one change, one card, one audit
 * record". A patch that quietly bundled four edits would make the impact table, the
 * undo button, and the audit trail each tell a different story about the same
 * keystroke.
 *
 * Every candidate is verified the same way: apply it to the original text with the
 * real editor (`editPolicyText`), then compare the parsed result with what the user
 * typed. A candidate that does not reproduce the edit exactly is not a candidate.
 *
 * @module dsh-plugin-ui-copilot/edit-diff
 */

import { parse } from 'yaml'

import { editPolicyText, projectDocument } from './policy-file.js'
import type { PatchOp, RuleFace } from './plan.js'

/** Why an edit could not be read as one change. */
export type DiffCode =
  | 'no-change'
  | 'not-parseable'
  | 'multiple-changes'
  | 'shape-changed'
  | 'unsupported-change'

/** Either the single change, or the reason the edit is refused. */
export type DiffOutcome =
  | { readonly ok: true; readonly patch: PatchOp }
  | { readonly ok: false; readonly code: DiffCode; readonly detail?: string }

/** Stable comparison of two parsed documents, key order included. */
function sameJson(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b)
}

/** The first index at which two lists differ. */
function firstDiff<T>(a: readonly T[], b: readonly T[]): number {
  const limit = Math.min(a.length, b.length)
  for (let index = 0; index < limit; index += 1) if (JSON.stringify(a[index]) !== JSON.stringify(b[index])) return index
  return limit
}

/** Whether two rule lists are identical apart from one decision word at one index. */
function decisionOnlyChange(before: readonly RuleFace[], after: readonly RuleFace[]): number | undefined {
  if (before.length !== after.length) return undefined
  const index = firstDiff(before, after)
  if (index >= before.length) return undefined
  const left = before[index]
  const right = after[index]
  if (left === undefined || right === undefined) return undefined
  if (left.decision === right.decision) return undefined
  const rest = (rule: RuleFace): string => JSON.stringify({ ...rule, decision: undefined })
  if (rest(left) !== rest(right)) return undefined
  // Exactly one index may differ; a second edit would be two changes.
  if (firstDiff(before.slice(index + 1), after.slice(index + 1)) + index + 1 !== before.length) return undefined
  return index
}

/** The index at which `after` inserted one rule relative to `before`. */
function insertionIndex(before: readonly RuleFace[], after: readonly RuleFace[]): number | undefined {
  if (after.length !== before.length + 1) return undefined
  const prefix = firstDiff(before, after)
  const suffix = firstDiff([...before].reverse(), [...after].reverse())
  // The inserted rule must account for the whole difference.
  return prefix + suffix >= before.length ? prefix : undefined
}

/** The index at which `after` removed one rule relative to `before`. */
function removalIndex(before: readonly RuleFace[], after: readonly RuleFace[]): number | undefined {
  if (after.length !== before.length - 1) return undefined
  const prefix = firstDiff(before, after)
  const suffix = firstDiff([...before].reverse(), [...after].reverse())
  return prefix + suffix >= after.length ? prefix : undefined
}

/**
 * Try one candidate patch against the original text.
 * @param beforeText - the text the user edited from.
 * @param afterJson - the parsed document the user typed.
 * @param patch - the candidate.
 * @returns whether it reproduces the edit exactly.
 */
function reproduces(beforeText: string, afterJson: unknown, patch: PatchOp): boolean {
  // The same mode the writer will use for a hand edit: any index the rule can fire
  // from. Verifying with a stricter rule than the write would refuse edits the write
  // would accept.
  const edited = editPolicyText(beforeText, patch, { insert: 'anywhere' })
  if (!edited.ok) return false
  try {
    return sameJson(parse(edited.text), afterJson)
  } catch {
    return false
  }
}

/**
 * Read an edited document as one structured change.
 * @param beforeText - the document the editor loaded.
 * @param afterText - the document the user wants to write.
 * @returns the single change, or why there is not one.
 */
export function diffToPatch(beforeText: string, afterText: string): DiffOutcome {
  if (beforeText === afterText) return { ok: false, code: 'no-change' }

  let beforeJson: unknown
  let afterJson: unknown
  try {
    beforeJson = parse(beforeText)
    afterJson = parse(afterText)
  } catch (error) {
    return { ok: false, code: 'not-parseable', detail: String(error).slice(0, 200) }
  }
  if (sameJson(beforeJson, afterJson)) {
    // Parses the same but differs in whitespace or comments: real difference, but
    // none of it is a rule, and this channel only carries rule changes.
    return { ok: false, code: 'unsupported-change', detail: 'only formatting or comments changed' }
  }

  const before = projectDocument(beforeJson)
  const after = projectDocument(afterJson)
  const beforeRoles = Object.keys(before.roles)
  const afterRoles = Object.keys(after.roles)
  const added = afterRoles.filter(role => before.roles[role] === undefined)
  const removed = beforeRoles.filter(role => after.roles[role] === undefined)
  const shared = beforeRoles.filter(role => after.roles[role] !== undefined)

  const changed = shared.filter(role => JSON.stringify(before.roles[role]) !== JSON.stringify(after.roles[role]))
  const defaultChanged = before.defaultDecision !== after.defaultDecision

  /** Finish a candidate, or explain why nothing fits. */
  const finish = (candidates: readonly PatchOp[]): DiffOutcome => {
    for (const patch of candidates) if (reproduces(beforeText, afterJson, patch)) return { ok: true, patch }
    return { ok: false, code: 'unsupported-change', detail: 'no single change reproduces this edit exactly' }
  }

  if (added.length === 1 && removed.length === 0 && changed.length === 0 && !defaultChanged) {
    const role = added[0] as string
    return finish([{ op: 'add-role', role, rules: after.roles[role] ?? [] }])
  }
  if (removed.length === 1 && added.length === 0 && changed.length === 0 && !defaultChanged) {
    const role = removed[0] as string
    return finish([{ op: 'remove-role', role, ruleCount: (before.roles[role] ?? []).length }])
  }
  if (added.length > 0 || removed.length > 0) {
    return { ok: false, code: 'shape-changed', detail: 'roles were added and removed in the same edit' }
  }

  if (defaultChanged) {
    if (changed.length > 0) return { ok: false, code: 'multiple-changes', detail: 'the default and a role both changed' }
    const target = after.defaultDecision
    if (target !== 'allow' && target !== 'ask' && target !== 'deny') {
      return { ok: false, code: 'unsupported-change', detail: `unknown default decision ${String(target)}` }
    }
    return finish([{ op: 'set-default', before: before.defaultDecision, after: target }])
  }

  if (changed.length === 0) {
    // The documents differ, yet no role and no default does: comments, ordering, or
    // a key this channel does not own.
    return { ok: false, code: 'unsupported-change', detail: 'nothing changed that this channel can write' }
  }
  if (changed.length > 1) {
    return { ok: false, code: 'multiple-changes', detail: `${changed.length} roles changed` }
  }

  const role = changed[0] as string
  const left = before.roles[role] ?? []
  const right = after.roles[role] ?? []

  const replaced = decisionOnlyChange(left, right)
  if (replaced !== undefined) {
    const beforeRule = left[replaced] as RuleFace
    const afterRule = right[replaced] as RuleFace
    return finish([{ op: 'replace', role, index: replaced, before: beforeRule, after: afterRule }])
  }

  const insertedAt = insertionIndex(left, right)
  if (insertedAt !== undefined) {
    const rule = right[insertedAt] as RuleFace
    return finish([{ op: 'insert', role, index: insertedAt, rule }])
  }

  const removedAt = removalIndex(left, right)
  if (removedAt !== undefined) {
    const rule = left[removedAt] as RuleFace
    return finish([{ op: 'remove', role, index: removedAt, rule }])
  }

  return {
    ok: false,
    code: 'unsupported-change',
    detail: `roles.${role}: the edit is not one insert, remove, or decision change`,
  }
}
