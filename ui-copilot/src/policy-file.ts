/**
 * Editing `rbac.yaml` as **text**, not as a re-serialized object.
 *
 * The policy file is reviewable code: it has comments, it has an order, and
 * sometimes it explains itself next to a rule. Round-tripping it through
 * `load()` → `dump()` would silently drop all of that, so every edit here goes
 * through the `yaml` document API: mutate the one node the patch names, leave
 * every other byte's meaning alone.
 *
 * Two questions this module answers, in this order:
 *
 * 1. **Is the change still true of the file?** A card is a snapshot. By the time
 *    someone clicks 写入, the file may have moved — another admin, an editor, a
 *    `git checkout`. Every op therefore re-checks the state it was built from and
 *    refuses with a named conflict instead of writing onto a different document.
 * 2. **What would undo it?** The inverse is derived from what the file *actually*
 *    contained, not from the card, so a role that carried a `description` or a
 *    `roleProfiles` entry gets both back.
 *
 * @module dsh-plugin-ui-copilot/policy-file
 */

import { isMap, isSeq, parseDocument } from 'yaml'
import type { Document, YAMLMap, YAMLSeq } from 'yaml'

import { covers, insertionPoint } from './plan.js'
import type { PatchOp, RbacRulesFace, RuleFace } from './plan.js'

/** Why a patch no longer applies to the file on disk. */
export type ConflictCode =
  | 'yaml-invalid'
  | 'roles-missing'
  | 'role-missing'
  | 'role-exists'
  | 'role-in-use'
  | 'role-shape'
  | 'rule-not-found'
  | 'rule-mismatch'
  | 'insert-point-moved'
  | 'insert-shadowed'
  | 'default-mismatch'
  /** The session maps to something other than what the card read. */
  | 'session-mapping-mismatch'
  /** A batch that was promised to change nothing would, in fact, change a verdict. */
  | 'would-change-behavior'

/** Either the edited text (plus its inverse) or the reason it was refused. */
export type EditOutcome =
  | {
    readonly ok: true
    readonly text: string
    readonly undo: PatchOp
    /** Document paths this op removed as a side effect (a dropped profile, say). */
    readonly alsoRemoved: readonly string[]
  }
  | { readonly ok: false; readonly code: ConflictCode; readonly detail?: string }

/** The document as the guard would read it, minus everything a patch never touches. */
export interface ProjectedDocument {
  readonly defaultDecision: 'allow' | 'ask' | 'deny'
  readonly roles: Readonly<Record<string, readonly RuleFace[]>>
}

/** Untyped Node#toJSON: the yaml types carry it, but the call site stays plain. */
function jsonOf(node: unknown): unknown {
  if (typeof node !== 'object' || node === null) return node
  const toJSON = (node as { toJSON?: unknown }).toJSON
  return typeof toJSON === 'function' ? (toJSON as () => unknown).call(node) : node
}

/** Narrow one untrusted rule mapping to the shape the planner promised. */
export function ruleFaceOf(raw: unknown): RuleFace | undefined {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return undefined
  const record = raw as Record<string, unknown>
  const tool = record.tool
  const decision = record.decision
  if (typeof tool !== 'string' || tool === '') return undefined
  if (decision !== 'allow' && decision !== 'ask' && decision !== 'deny') return undefined

  const paths = Array.isArray(record.paths)
    ? record.paths.filter((item): item is string => typeof item === 'string')
    : undefined
  return {
    tool,
    decision,
    ...typeof record.command === 'string' ? { command: record.command } : {},
    ...paths === undefined || paths.length === 0 ? {} : { paths },
    ...typeof record.reason === 'string' ? { reason: record.reason } : {},
  }
}

/**
 * A comparable signature for one rule.
 *
 * Only the five fields a patch speaks about take part: a rule that also carries
 * `displayReason` must still equal the same rule as the planner saw it, or every
 * edit to that rule would look like a conflict.
 * @param rule - a rule face.
 * @returns a stable string.
 */
export function ruleSignature(rule: RuleFace): string {
  return JSON.stringify([
    rule.tool,
    rule.decision,
    rule.command ?? null,
    rule.paths === undefined || rule.paths.length === 0 ? null : [...rule.paths],
    rule.reason ?? null,
  ])
}

/** The role's rules and where they live, as document paths. */
function rulesAt(doc: Document, role: string): { seq: YAMLSeq; path: Array<string | number> } | ConflictCode {
  const roles = doc.get('roles')
  if (!isMap(roles)) return 'roles-missing'
  const entry = roles.get(role, true)
  if (entry === undefined) return 'role-missing'
  if (isSeq(entry)) return { seq: entry, path: ['roles', role] }
  if (isMap(entry)) {
    const rules = entry.get('rules', true)
    // A role written as a mapping must still declare `rules`; the guard's own
    // loader rejects the file otherwise, so this is not a shape we may write into.
    return isSeq(rules) ? { seq: rules, path: ['roles', role, 'rules'] } : 'role-shape'
  }
  return 'role-shape'
}

/** The rule list of one role, as faces, in evaluation order. */
function facesOf(seq: YAMLSeq): RuleFace[] {
  const faces: RuleFace[] = []
  for (const item of seq.items) {
    const face = ruleFaceOf(jsonOf(item))
    if (face !== undefined) faces.push(face)
  }
  return faces
}

/** Whether the document writes roles as `{ description, rules }` maps. */
function roleStyleOf(doc: Document): 'list' | 'mapping' {
  const roles = doc.get('roles')
  if (!isMap(roles)) return 'list'
  for (const pair of roles.items) {
    if (isMap(pair.value)) return 'mapping'
  }
  return 'list'
}

/** Sessions mapped to one role, spelled as document paths. */
function sessionRefs(doc: Document, role: string): string[] {
  const sessions = doc.get('sessions')
  if (!isMap(sessions)) return []
  const refs: string[] = []
  for (const pair of sessions.items) {
    if (jsonOf(pair.value) === role) refs.push(`sessions.${String(jsonOf(pair.key))}`)
  }
  return refs
}

/** Read one rule node at an index, as a face. */
function faceAt(seq: YAMLSeq, index: number): RuleFace | undefined {
  return ruleFaceOf(jsonOf(seq.items[index]))
}

/**
 * Project a document (parsed YAML or the guard's active rules) onto the facts a
 * patch can change.
 *
 * Used as the equality test for "has the reload landed": both sides become plain
 * arrays of the five rule fields, so a difference in how the two loaders spell
 * absent keys cannot produce a false mismatch.
 * @param value - parsed YAML, or `rbac-guard`'s active document.
 * @returns the projection.
 */
export function projectDocument(value: unknown): ProjectedDocument {
  const record = typeof value === 'object' && value !== null ? value as RbacRulesFace & Record<string, unknown> : {}
  const decision = record.defaultDecision
  const defaultDecision = decision === 'allow' || decision === 'ask' || decision === 'deny' ? decision : 'deny'

  const roles: Record<string, RuleFace[]> = {}
  const source = record.roles
  if (typeof source === 'object' && source !== null && !Array.isArray(source)) {
    for (const [role, entry] of Object.entries(source as Record<string, unknown>)) {
      // Both accepted shapes: a bare rule list, or `{ description, rules }`. The
      // guard flattens the second before anyone sees it, so this projection has to
      // flatten it too — otherwise the file and the active document could never
      // compare equal, and every write would look like the reload never landed.
      const list = Array.isArray(entry)
        ? entry
        : typeof entry === 'object' && entry !== null && Array.isArray((entry as { rules?: unknown }).rules)
          ? (entry as { rules: unknown[] }).rules
          : undefined
      if (list === undefined) continue
      roles[role] = list
        .map(item => ruleFaceOf(item))
        .filter((item): item is RuleFace => item !== undefined)
    }
  }
  return { defaultDecision, roles }
}

/**
 * Compare two projections for equality.
 * @param a - one projection.
 * @param b - the other.
 * @returns whether they describe the same policy.
 */
export function sameProjection(a: ProjectedDocument, b: ProjectedDocument): boolean {
  const canon = (document: ProjectedDocument): string => JSON.stringify([
    document.defaultDecision,
    Object.keys(document.roles).sort().map(role => [
      role,
      (document.roles[role] ?? []).map(ruleSignature),
    ]),
  ])
  return canon(a) === canon(b)
}

/** Build the inverse of a patch that was applied to a known document. */
function invert(patch: PatchOp, extra: {
  readonly rules?: readonly RuleFace[]
  readonly description?: string
  readonly profile?: { readonly sandbox: string; readonly approval: string }
}): PatchOp {
  switch (patch.op) {
    case 'insert':
      return { op: 'remove', role: patch.role, index: patch.index, rule: patch.rule }
    case 'replace':
      return { op: 'replace', role: patch.role, index: patch.index, before: patch.after, after: patch.before }
    case 'remove':
      return { op: 'insert', role: patch.role, index: patch.index, rule: patch.rule }
    case 'set-default':
      return { op: 'set-default', before: patch.after, after: patch.before }
    case 'add-role':
      return { op: 'remove-role', role: patch.role, ruleCount: patch.rules.length }
    case 'bind-session':
      // Undo restores the previous mapping — or removes the key when the session used
      // to fall through to `sessions['*']`. "Back to the fallback" is a state, not an
      // absence of one, so it is spelled explicitly.
      return patch.before === undefined
        ? { op: 'bind-session', sessionId: patch.sessionId, role: '', before: patch.role }
        : { op: 'bind-session', sessionId: patch.sessionId, role: patch.before, before: patch.role }
    case 'remove-role':
      return {
        op: 'add-role',
        role: patch.role,
        rules: extra.rules ?? [],
        ...extra.description === undefined ? {} : { description: extra.description },
        ...extra.profile === undefined ? {} : { profile: extra.profile },
      }
  }
}

/** Where a new rule may land. */
export interface EditOptions {
  /**
   * How to read an `insert` index.
   *
   * - `planned` (default): the index must be exactly where the planner would have
   *   put it. For a card that is the point — a different index means the document
   *   moved under the card.
   * - `anywhere`: any index where the rule can still fire. The manual editor's user
   *   picked the line, so only the invariant that matters (not shadowed by an
   *   earlier rule) is enforced.
   */
  /**
   * - `restore` is for undo: put the rule back where it was, without re-deciding
   *   whether that position is a good one. History is not a planning problem, and a
   *   rule that was dead when it was removed must come back dead.
   */
  readonly insert?: 'planned' | 'anywhere' | 'restore'
  /**
   * Assert that the whole batch changes no verdict.
   *
   * Used by the dead-rule cleanup: its entire justification is "removing these
   * changes nothing". If the engine disagrees, the file moved or my reading was
   * wrong — either way the write must not proceed.
   */
  readonly expectNoEffect?: boolean
}

/**
 * Apply one patch to the policy text.
 *
 * Refuses (never writes) when the document no longer matches what the patch was
 * planned against.
 * @param text - the file's current contents.
 * @param patch - the structured change a card was built from.
 * @param options - how strictly to read an insert index.
 * @returns the edited text plus the patch that would undo it, or a conflict.
 */
function applyOne(doc: Document, text: string, patch: PatchOp, options: EditOptions, alsoRemoved: string[]): { ok: true; undo: PatchOp } | { ok: false; code: ConflictCode; detail?: string } {
  // The one thing that cannot be read back after the fact: a removed role.
  let removed: ReturnType<typeof roleBeforeRemoval> | undefined

  const fail = (code: ConflictCode, detail?: string): { ok: false; code: ConflictCode; detail?: string } =>
    detail === undefined ? { ok: false, code } : { ok: false, code, detail }

  switch (patch.op) {
    case 'insert': {
      const located = rulesAt(doc, patch.role)
      if (typeof located === 'string') return fail(located)
      const faces = facesOf(located.seq)
      if (patch.index < 0 || patch.index > located.seq.items.length) {
        return fail('rule-not-found', `index ${patch.index} of ${located.seq.items.length}`)
      }
      const here = faceAt(located.seq, patch.index)
      if (here !== undefined && ruleSignature(here) === ruleSignature(patch.rule)) {
        // The file already looks like the edit landed: another writer got here first.
        return fail('rule-mismatch', 'the rule at this index is already the planned one')
      }
      if (options.insert === 'restore') {
        // Nothing to re-decide: the index is where the rule came from.
      } else if (options.insert === 'anywhere') {
        // The user chose the line; the only thing that must hold is that the rule can
        // still fire — a rule behind a covering one never runs, and writing it would
        // be a lie told in YAML.
        const shadow = faces.slice(0, patch.index).findIndex(earlier =>
          covers(earlier.tool, patch.rule.tool) && (earlier.paths === undefined || earlier.paths.length === 0))
        if (shadow !== -1) {
          return fail('insert-shadowed', `rule at index ${shadow} covers ${patch.rule.tool}`)
        }
      } else {
        const expected = insertionPoint(faces, patch.rule)
        if (expected !== patch.index) {
          return fail('insert-point-moved', `expected ${expected}, card says ${patch.index}`)
        }
      }
      located.seq.items.splice(patch.index, 0, doc.createNode({
        tool: patch.rule.tool,
        decision: patch.rule.decision,
        ...patch.rule.command === undefined ? {} : { command: patch.rule.command },
        ...patch.rule.paths === undefined ? {} : { paths: [...patch.rule.paths] },
        ...patch.rule.reason === undefined ? {} : { reason: patch.rule.reason },
      }))
      break
    }

    case 'replace': {
      const located = rulesAt(doc, patch.role)
      if (typeof located === 'string') return fail(located)
      const here = faceAt(located.seq, patch.index)
      if (here === undefined) return fail('rule-not-found', `index ${patch.index}`)
      if (ruleSignature(here) !== ruleSignature(patch.before)) {
        return fail('rule-mismatch', `index ${patch.index} no longer reads as planned`)
      }
      const node = located.seq.items[patch.index]
      if (!isMap(node)) return fail('role-shape', `index ${patch.index} is not a mapping`)
      ;(node as YAMLMap).set('decision', patch.after.decision)
      break
    }

    case 'remove': {
      const located = rulesAt(doc, patch.role)
      if (typeof located === 'string') return fail(located)
      const here = faceAt(located.seq, patch.index)
      if (here === undefined) return fail('rule-not-found', `index ${patch.index}`)
      if (ruleSignature(here) !== ruleSignature(patch.rule)) {
        return fail('rule-mismatch', `index ${patch.index} no longer reads as planned`)
      }
      doc.deleteIn([...located.path, patch.index])
      break
    }

    case 'set-default': {
      const current = doc.get('defaultDecision')
      const existing = current === 'allow' || current === 'ask' || current === 'deny' ? current : 'deny'
      if (existing !== patch.before) return fail('default-mismatch', `file says ${existing}`)
      doc.setIn(['defaultDecision'], patch.after)
      break
    }

    case 'add-role': {
      const roles = doc.get('roles')
      if (roles !== undefined && isMap(roles) && roles.has(patch.role)) return fail('role-exists')
      const rules = patch.rules.map(rule => ({
        tool: rule.tool,
        decision: rule.decision,
        ...rule.command === undefined ? {} : { command: rule.command },
        ...rule.paths === undefined ? {} : { paths: [...rule.paths] },
        ...rule.reason === undefined ? {} : { reason: rule.reason },
      }))
      // Keep the document's own shape: a file that names roles in mappings gets a
      // mapping, so the new entry does not look like it came from another file.
      const value = roleStyleOf(doc) === 'mapping' || patch.description !== undefined
        ? { ...patch.description === undefined ? {} : { description: patch.description }, rules }
        : rules
      doc.setIn(['roles', patch.role], doc.createNode(value))
      if (patch.profile !== undefined) {
        doc.setIn(['roleProfiles', patch.role], doc.createNode({
          sandbox: patch.profile.sandbox,
          approval: patch.profile.approval,
        }))
      }
      break
    }

    case 'bind-session': {
      // Bind, or unbind when the undo says "back to the fallback" (`role === ''`).
      const sessions = doc.get('sessions')
      const current = isMap(sessions) && sessions.has(patch.sessionId)
        ? String(doc.getIn(['sessions', patch.sessionId]))
        : undefined
      if (current !== patch.before) return fail('session-mapping-mismatch')
      if (patch.role === '') {
        if (isMap(sessions) && sessions.has(patch.sessionId)) doc.deleteIn(['sessions', patch.sessionId])
        break
      }
      const roles = doc.get('roles')
      if (!isMap(roles) || !roles.has(patch.role)) return fail('role-missing')
      if (!isMap(sessions)) doc.set('sessions', doc.createNode({}))
      doc.setIn(['sessions', patch.sessionId], patch.role)
      break
    }

    case 'remove-role': {
      const roles = doc.get('roles')
      if (!isMap(roles) || !roles.has(patch.role)) return fail('role-missing')
      const refs = sessionRefs(doc, patch.role)
      if (refs.length > 0) return fail('role-in-use', refs.join(', '))
      removed = roleBeforeRemoval(text, patch.role)
      doc.deleteIn(['roles', patch.role])
      if (doc.hasIn(['roleProfiles', patch.role])) {
        doc.deleteIn(['roleProfiles', patch.role])
        alsoRemoved.push(`roleProfiles.${patch.role}`)
        // An empty `roleProfiles: {}` left behind is noise the next reader has to
        // ignore; drop the key with its last entry.
        const profiles = doc.get('roleProfiles')
        if (isMap(profiles) && (profiles as YAMLMap).items.length === 0) doc.delete('roleProfiles')
      }
      break
    }
  }

  return { ok: true, undo: invert(patch, removed ?? {}) }
}

/** One or more changes, as the writer wants them: text in, text plus inverses out. */
export type EditManyOutcome =
  | { readonly ok: true; readonly text: string; readonly undo: readonly PatchOp[]; readonly alsoRemoved: readonly string[] }
  | { readonly ok: false; readonly code: ConflictCode; readonly detail?: string }

/**
 * Apply a **batch** of changes to the policy text, all or nothing.
 *
 * The order is the caller's, and it matters: removals inside one role must go
 * highest-index-first, or the indices of the ones still to come have shifted by the
 * time they are applied. `plan.ts` builds them that way; the undo list is the reverse
 * (lowest first), which is what puts a batch of removals back.
 *
 * Nothing is written unless every op validates — a batch half-applied to a policy
 * file is not a state anyone can reason about.
 * @param text - the file's current contents.
 * @param patches - the changes, in write order.
 * @param options - how strictly to read an insert index. Applying the returned
 *   `undo` needs `{ insert: 'restore' }`: those are historical positions, not planned
 *   ones.
 * @returns the edited text plus one inverse per change, or the first conflict.
 */
export function editPolicyTextMany(text: string, patches: readonly PatchOp[], options: EditOptions = {}): EditManyOutcome {
  const doc = parseDocument(text)
  if (doc.errors.length > 0) {
    return { ok: false, code: 'yaml-invalid', ...doc.errors[0]?.message === undefined ? {} : { detail: doc.errors[0].message } }
  }

  const alsoRemoved: string[] = []
  const undo: PatchOp[] = []
  for (const patch of patches) {
    const result = applyOne(doc, text, patch, options, alsoRemoved)
    if (!result.ok) return result
    undo.push(result.undo)
  }

  const rendered = doc.toString()
  // Self-check: an edit that produces an unreadable document must never reach the
  // file, whatever the ops.
  if (parseDocument(rendered).errors.length > 0) return { ok: false, code: 'yaml-invalid', detail: 'edited text does not parse' }

  // Undo runs backwards: the last change is the first thing to take back.
  return { ok: true, text: rendered, undo: undo.reverse(), alsoRemoved }
}

/**
 * Apply one change — the single-op form, kept because most cards are one change.
 * @param text - the file's current contents.
 * @param patch - the change.
 * @param options - how strictly to read an insert index.
 * @returns the edited text plus the patch that would undo it, or a conflict.
 */
export function editPolicyText(text: string, patch: PatchOp, options: EditOptions = {}): EditOutcome {
  const result = editPolicyTextMany(text, [patch], options)
  if (!result.ok) return result
  return { ok: true, text: result.text, undo: result.undo[0] as PatchOp, alsoRemoved: result.alsoRemoved }
}

/**
 * The inverse of `remove-role` needs the role **before** it was deleted, so the
 * caller reads it first and hands it back here.
 *
 * Kept as a separate step rather than a second traversal: deletion is the one op
 * whose inverse cannot be derived from the result.
 * @param text - the file's current contents.
 * @param role - the role about to be removed.
 * @returns the rules, description, and profile an undo would restore.
 */
export function roleBeforeRemoval(text: string, role: string): {
  readonly rules: readonly RuleFace[]
  readonly description?: string
  readonly profile?: { readonly sandbox: string; readonly approval: string }
} {
  const doc = parseDocument(text)
  const rules = rulesAt(doc, role)
  const faces = typeof rules === 'string' ? [] : facesOf(rules.seq)

  const roles = doc.get('roles')
  const entry = isMap(roles) ? roles.get(role, true) : undefined
  const description = isMap(entry) ? jsonOf(entry.get('description')) : undefined

  const profile = jsonOf(doc.getIn(['roleProfiles', role]))
  const record = typeof profile === 'object' && profile !== null ? profile as Record<string, unknown> : undefined
  const sandbox = record?.sandbox
  const approval = record?.approval

  return {
    rules: faces,
    ...typeof description === 'string' ? { description } : {},
    ...typeof sandbox === 'string' && typeof approval === 'string' ? { profile: { sandbox, approval } } : {},
  }
}
