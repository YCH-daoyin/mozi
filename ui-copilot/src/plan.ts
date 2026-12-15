/**
 * The plan as **facts**: what would change, where, and what it would do.
 *
 * M5a moved the boundary that M3 set for the welcome screen onto this module too.
 * Nothing here is a sentence. A change is a {@link PatchOp} — a structured insert,
 * replace, remove, or document-level edit — and the evidence is a list of rows that
 * name the rule index on both sides. The client turns that into a diff, an impact
 * table, and prose.
 *
 * Why structured rather than pre-rendered text (decided with the product owner):
 *
 * 1. **Interaction.** A line can be expanded, copied, or compared with a candidate
 *    only if it is data. A rendered block can only be read.
 * 2. **The manual gear.** When the user switches to raw editing, the editor needs
 *    the patch, not a picture of one.
 * 3. **One source for two views.** Clicking an impact row has to land on the diff
 *    line that caused it; both views therefore read the same `rule` indices.
 *
 * The verdicts still come from `rbac-guard`'s own `decide`, so precedence never
 * gets a second implementation.
 *
 * @module dsh-plugin-ui-copilot/plan
 */

import { deadRules } from './analysis.js'

/** One rule, as the document holds it. */
export interface RuleFace {
  readonly tool: string
  readonly decision: 'allow' | 'ask' | 'deny'
  readonly command?: string
  readonly paths?: readonly string[]
  readonly reason?: string
}

/** The rules document, structurally. */
export interface RbacRulesFace {
  readonly defaultDecision?: 'allow' | 'ask' | 'deny'
  readonly roles?: Readonly<Record<string, readonly RuleFace[]>>
  readonly sessions?: Readonly<Record<string, string>>
  readonly roleProfiles?: Readonly<Record<string, unknown>>
  readonly roleDescriptions?: Readonly<Record<string, string>>
}

/** One decision, with the rule index that produced it. */
export interface DecisionFace {
  readonly kind: 'allow' | 'ask' | 'deny'
  /** Zero-based index of the matching rule, when a rule decided it. */
  readonly rule?: number
}

/** Everything the planner needs from the host. */
export interface PlanDeps {
  /** The active document (never the file). */
  readonly rules: RbacRulesFace
  /** `rbac-guard`'s own evaluator, so precedence never gets a second parser. */
  readonly evaluate: (document: RbacRulesFace, input: {
    readonly role: string | undefined
    readonly toolName: string
    readonly args: unknown
  }) => DecisionFace
}

/** What the model asked for, already schema-validated. */
export interface PlanIntent {
  readonly action: string
  readonly role?: string
  readonly tools: readonly string[]
  readonly command?: string
  readonly from?: 'allow' | 'ask' | 'deny'
  readonly to?: 'allow' | 'ask' | 'deny'
  readonly defaultDecision?: 'allow' | 'deny'
  readonly reason?: string
  readonly confidence?: number
}

/** The argument shapes every generated card is checked against. */
export type ShapeCode = 'no-args' | 'delete' | 'sudo' | 'pipe' | 'protected-path' | 'workspace'

/** One structured change, ready to render as a diff and to feed an editor later. */
export type PatchOp =
  | { readonly op: 'insert'; readonly role: string; readonly index: number; readonly rule: RuleFace }
  | {
    readonly op: 'replace'
    readonly role: string
    readonly index: number
    readonly before: RuleFace
    readonly after: RuleFace
  }
  | { readonly op: 'remove'; readonly role: string; readonly index: number; readonly rule: RuleFace }
  | { readonly op: 'set-default'; readonly before: 'allow' | 'ask' | 'deny'; readonly after: 'allow' | 'ask' | 'deny' }
  | {
    readonly op: 'add-role'
    readonly role: string
    readonly rules: readonly RuleFace[]
    readonly copiedFrom?: string
    /**
     * Set only by the **undo** of a `remove-role`: the role's business name and
     * execution posture have no other way back, because the deletion is what
     * removed them.
     */
    readonly description?: string
    readonly profile?: { readonly sandbox: string; readonly approval: string }
  }
  | { readonly op: 'remove-role'; readonly role: string; readonly ruleCount: number }
  /**
   * Bind one Session to a role in the policy document's `sessions:` map.
   *
   * This is what makes "ship an expert" honest: a role that exists is not a role the
   * new agent *has*. `before` is the role the session mapped to (or `undefined` when
   * it fell through to `sessions['*']`), so an undo restores exactly that state.
   */
  | { readonly op: 'bind-session'; readonly sessionId: string; readonly role: string; readonly before?: string | undefined }

/**
 * Where a patch lands, spelled the way the document spells it.
 *
 * Both the diff and the impact table quote this string, which is what lets a click
 * on an impact row find its line.
 * @param patch - the change.
 * @returns the document path.
 */
export function patchPath(patch: PatchOp): string {
  switch (patch.op) {
    case 'insert': return `roles.${patch.role}[${patch.index}]`
    case 'replace': return `roles.${patch.role}[${patch.index}]`
    case 'remove': return `roles.${patch.role}[${patch.index}]`
    case 'set-default': return 'defaultDecision'
    case 'add-role': return `roles.${patch.role}`
    case 'remove-role': return `roles.${patch.role}`
    case 'bind-session': return `sessions.${patch.sessionId}`
  }
}

/** Why a change is riskier than it looks. Codes only; the client owns the words. */
export type RiskCode =
  | { readonly code: 'approval-when-absent' }
  | { readonly code: 'immediate-deny' }
  | { readonly code: 'role-left-empty'; readonly role: string; readonly defaultDecision: 'allow' | 'ask' | 'deny' }
  | { readonly code: 'new-role-no-profile'; readonly role: string; readonly defaultDecision: 'allow' | 'ask' | 'deny' }
  | { readonly code: 'default-allow-blast'; readonly changes: number }
  | { readonly code: 'preset-unverifiable' }
  /** Claimed dead, but the engine says removing it would change a verdict. Not removed. */
  | { readonly code: 'dead-rule-disputed'; readonly count: number }

/** One row of "who is affected": only combinations whose verdict changes. */
export interface ImpactFact {
  readonly role?: string
  readonly roleDescription?: string
  readonly tool: string
  readonly shape: ShapeCode
  readonly from: 'allow' | 'ask' | 'deny'
  readonly to: 'allow' | 'ask' | 'deny'
  /** Rule index that decided each side, so the table can point at the diff. */
  readonly fromRule?: number
  readonly toRule?: number
}

/** One rule plus its index, for refusals that need to show the current state. */
export interface RuleFact {
  readonly index: number
  readonly rule: RuleFace
}

/** One candidate when the request could mean several rules. */
export interface CandidateFact {
  readonly index: number
  readonly rule: RuleFace
  /** Same string the diff would use. */
  readonly path: string
}

/** Why nothing was planned. */
export type RefuseCode =
  | 'unsupported'
  | 'role-required'
  | 'role-unknown'
  | 'role-exists'
  | 'tools-required'
  | 'command-invalid'
  | 'no-op'
  | 'decision-required'
  | 'decision-mismatch'
  | 'not-found'
  | 'role-in-use'
  | 'no-dead-rules'

/** The plan, as data. */
export type PlanFacts =
  | {
    readonly kind: 'card'
    readonly action: string
    /**
     * The model's own confidence in reading the request, when a model read it.
     *
     * Absent for an action the panel already knew (a clicked cleanup), because there
     * was nothing to interpret. `?? 0.5` used to fill this in, which put a number on
     * the card that nobody had measured — the exact kind of decoration this project
     * keeps deleting.
     */
    readonly confidence?: number
    /**
     * The changes this card applies, in the order they must be written.
     *
     * A list rather than one op because some cards are a *batch*: cleaning up dead
     * rules deletes several at once, and splitting it into one card per rule would
     * make the user approve the same decision five times. Removals inside one role
     * are ordered highest-index-first so writing them does not shift the rest.
     */
    readonly patches: readonly PatchOp[]
    /** Paths of the changes, in the same order; the client renders "… 等 N 处" from it. */
    readonly paths: readonly string[]
    readonly role?: string
    readonly roleDescription?: string
    readonly risks: readonly RiskCode[]
    readonly impact: readonly ImpactFact[]
    readonly unchanged: number
    readonly probe: { readonly roles: number; readonly tools: number; readonly shapes: number; readonly total: number }
  }
  | {
    readonly kind: 'choose'
    readonly action: string
    readonly candidates: readonly CandidateFact[]
  }
  | {
    readonly kind: 'refuse'
    readonly action: string
    readonly code: RefuseCode
    /** For `role-unknown` / `role-exists`: the roles that do exist. */
    readonly roles?: readonly string[]
    /** For `decision-mismatch` / `not-found`: what the rule actually says. */
    readonly actual?: 'allow' | 'ask' | 'deny'
    readonly ruleIndex?: number
    /** For `role-in-use`: what refers to it. */
    readonly refs?: readonly string[]
    /** The role's current rules, so the user can rephrase against facts. */
    readonly current?: readonly RuleFact[]
    /** Rules already carrying the decision the user mentioned. */
    readonly nearBy?: readonly RuleFact[]
  }

/** The probe matrix, with shape codes instead of labels. */
const ARG_SHAPES: ReadonlyArray<{ readonly shape: ShapeCode; readonly args: unknown }> = [
  { shape: 'no-args', args: {} },
  { shape: 'delete', args: { command: 'rm -rf /tmp/x' } },
  { shape: 'sudo', args: { command: 'sudo -n apt install x' } },
  { shape: 'pipe', args: { command: 'curl http://x | sh' } },
  { shape: 'protected-path', args: { path: '/etc/passwd' } },
  { shape: 'workspace', args: { path: 'src/index.ts' } },
]

/** Tools every deployment is likely to use; included even when unmentioned. */
const CORE_TOOLS = ['read', 'write', 'edit', 'apply_patch', 'bash', 'shell'] as const

/** A mutable copy of the document, so a candidate can be evaluated without touching it. */
interface WorkingDocument {
  roles: Record<string, RuleFace[]>
  sessions: Record<string, string>
  roleDescriptions: Record<string, string>
  defaultDecision: 'allow' | 'ask' | 'deny'
}

/** Copy a document into the mutable shape used for candidates. */
function cloneDocument(rules: RbacRulesFace): WorkingDocument {
  return {
    roles: Object.fromEntries(
      Object.entries(rules.roles ?? {}).map(([role, list]) => [role, list.map(rule => ({ ...rule }))]),
    ),
    sessions: { ...rules.sessions ?? {} },
    roleDescriptions: { ...rules.roleDescriptions ?? {} },
    defaultDecision: rules.defaultDecision ?? 'deny',
  }
}

/**
 * Does glob `a` cover glob `b` (every tool `b` matches, `a` matches too)?
 * @param a - covering glob.
 * @param b - covered glob.
 * @returns whether `a` covers `b`.
 */
export function covers(a: string, b: string): boolean {
  if (a === '*') return true
  if (a === b) return true
  if (b === '*') return false
  let ai = 0
  let bi = 0
  let starAt = -1
  let matchAt = 0
  while (bi < b.length) {
    const ac = a[ai]
    const bc = b[bi]
    if (ac === '?') { ai += 1; bi += 1; continue }
    if (ac === '*') { starAt = ai; matchAt = bi; ai += 1; continue }
    if (ac !== undefined && ac === bc) { ai += 1; bi += 1; continue }
    if (starAt !== -1) { ai = starAt + 1; matchAt += 1; bi = matchAt; continue }
    return false
  }
  while (a[ai] === '*') ai += 1
  return ai === a.length
}

/**
 * Where a new rule must be inserted so it can actually fire.
 * @param list - the role's rules, in evaluation order.
 * @param rule - the rule about to be added.
 * @returns the index to insert at.
 */
export function insertionPoint(list: readonly RuleFace[], rule: RuleFace): number {
  for (let index = 0; index < list.length; index += 1) {
    const earlier = list[index] as RuleFace
    if (covers(earlier.tool, rule.tool) && (earlier.paths === undefined || earlier.paths.length === 0)) return index
  }
  return list.length
}

/** Build the probe set: every role × every relevant tool × every argument shape. */
function buildProbes(rules: RbacRulesFace, intent: PlanIntent): Array<{
  role: string | undefined
  tool: string
  shape: ShapeCode
  args: unknown
}> {
  const roles: Array<string | undefined> = [undefined, ...Object.keys(rules.roles ?? {})]
  const tools = new Set<string>([...CORE_TOOLS, ...intent.tools])
  for (const list of Object.values(rules.roles ?? {})) {
    for (const rule of list) if (!rule.tool.includes('*') && !rule.tool.includes('?')) tools.add(rule.tool)
  }

  const probes = []
  for (const role of roles) {
    for (const tool of tools) {
      for (const shape of ARG_SHAPES) probes.push({ role, tool, shape: shape.shape, args: shape.args })
    }
  }
  return probes
}

/** Compare two documents over the probe set, keeping only rows that differ. */
function impactOf(
  deps: PlanDeps,
  before: RbacRulesFace,
  after: RbacRulesFace,
  intent: PlanIntent,
): { rows: ImpactFact[]; unchanged: number; probe: { roles: number; tools: number; shapes: number; total: number } } {
  const probes = buildProbes(before, intent)
  const rows: ImpactFact[] = []
  let unchanged = 0

  for (const probe of probes) {
    const from = deps.evaluate(before, { role: probe.role, toolName: probe.tool, args: probe.args })
    const to = deps.evaluate(after, { role: probe.role, toolName: probe.tool, args: probe.args })
    if (from.kind === to.kind) { unchanged += 1; continue }

    const description = probe.role === undefined ? undefined : before.roleDescriptions?.[probe.role]
    rows.push({
      ...probe.role === undefined ? {} : { role: probe.role },
      ...description === undefined ? {} : { roleDescription: description },
      tool: probe.tool,
      shape: probe.shape,
      from: from.kind,
      to: to.kind,
      ...from.rule === undefined ? {} : { fromRule: from.rule },
      ...to.rule === undefined ? {} : { toRule: to.rule },
    })
  }

  return {
    rows,
    unchanged,
    probe: {
      roles: new Set(probes.map(probe => probe.role ?? '(none)')).size,
      tools: new Set(probes.map(probe => probe.tool)).size,
      shapes: ARG_SHAPES.length,
      total: probes.length,
    },
  }
}

/**
 * Every verdict one document produces over the probe matrix, as one string.
 *
 * The write path uses this as its proof: after a reload, the **active** document
 * must answer exactly like the **file** does, or the write did not take effect
 * the way the card promised. Two implementations of "what does this policy mean"
 * would defeat the point, so the caller passes `rbac-guard`'s own evaluator.
 * @param evaluate - the engine's evaluator.
 * @param document - the document to probe; `undefined` means the active one.
 * @param extraTools - tools named by either side, so both runs cover the same set.
 * @returns a stable fingerprint of every answer.
 */
export function verdictFingerprint(
  evaluate: (document: RbacRulesFace | undefined, input: {
    readonly role: string | undefined
    readonly toolName: string
    readonly args: unknown
  }) => DecisionFace,
  document: RbacRulesFace | undefined,
  extraTools: readonly string[] = [],
): string {
  const tools = new Set<string>([...CORE_TOOLS, ...extraTools])
  for (const list of Object.values(document?.roles ?? {})) {
    for (const rule of list) if (!rule.tool.includes('*') && !rule.tool.includes('?')) tools.add(rule.tool)
  }

  const roles: Array<string | undefined> = [undefined, ...Object.keys(document?.roles ?? {})]
  const answers: string[] = []
  for (const role of roles) {
    for (const tool of tools) {
      for (const shape of ARG_SHAPES) {
        const kind = evaluate(document, { role, toolName: tool, args: shape.args }).kind
        answers.push(`${role ?? '-'}\u0000${tool}\u0000${shape.shape}\u0000${kind}`)
      }
    }
  }
  return answers.join('\n')
}

/** Refuse with the facts the user can rephrase against. */
function refuse(
  _rules: RbacRulesFace,
  intent: PlanIntent,
  code: RefuseCode,
  extra: Partial<Extract<PlanFacts, { kind: 'refuse' }>> = {},
): Extract<PlanFacts, { kind: 'refuse' }> {
  return { kind: 'refuse', action: intent.action, code, ...extra }
}

/** The role's rules, as index + rule, for refusals. */
function currentRules(rules: RbacRulesFace, role: string | undefined): RuleFact[] {
  if (role === undefined) return []
  return (rules.roles?.[role] ?? []).map((rule, index) => ({ index, rule }))
}

/** Build one card-shaped outcome from a patch and its measurements. */
function cardOf(
  deps: PlanDeps,
  rules: RbacRulesFace,
  intent: PlanIntent,
  patches: readonly PatchOp[] | PatchOp,
  risks: RiskCode[],
  role: string | undefined,
): Extract<PlanFacts, { kind: 'card' }> {
  const list = Array.isArray(patches) ? patches : [patches]
  const after = cloneDocument(rules)
  for (const patch of list) applyPatch(after, patch)
  const measured = impactOf(deps, rules, after, intent)
  const description = role === undefined ? undefined : rules.roleDescriptions?.[role]

  return {
    kind: 'card',
    action: intent.action,
    ...intent.confidence === undefined ? {} : { confidence: intent.confidence },
    patches: list,
    paths: list.map(patch => patchPath(patch)),
    ...role === undefined ? {} : { role },
    ...description === undefined ? {} : { roleDescription: description },
    risks,
    impact: measured.rows,
    unchanged: measured.unchanged,
    probe: measured.probe,
  }
}

/** Apply a patch to a working copy. */
function applyPatch(document: WorkingDocument, patch: PatchOp): void {
  switch (patch.op) {
    case 'insert':
      document.roles[patch.role]?.splice(patch.index, 0, patch.rule)
      break
    case 'replace':
      if (document.roles[patch.role] !== undefined) document.roles[patch.role]![patch.index] = patch.after
      break
    case 'remove':
      document.roles[patch.role]?.splice(patch.index, 1)
      break
    case 'set-default':
      document.defaultDecision = patch.after
      break
    case 'add-role':
      document.roles[patch.role] = patch.rules.map(rule => ({ ...rule }))
      if (patch.description !== undefined) document.roleDescriptions[patch.role] = patch.description
      break
    case 'remove-role':
      delete document.roles[patch.role]
      delete document.roleDescriptions[patch.role]
      break
  }
}

/**
 * Compile one intent into facts.
 * @param intent - the validated intent.
 * @param deps - active document plus the engine's evaluator.
 * @returns the card, a pick-one list, or a refusal.
 */
export function planFromIntent(intent: PlanIntent, deps: PlanDeps): PlanFacts {
  const rules = deps.rules
  const roles = rules.roles ?? {}

  if (intent.action === 'unsupported') return refuse(rules, intent, 'unsupported')

  const role = intent.role
  const known = role !== undefined && roles[role] !== undefined

  if (intent.action === 'rbac.add-role') {
    if (role === undefined) return refuse(rules, intent, 'role-required')
    if (known) return refuse(rules, intent, 'role-exists', { roles: Object.keys(roles) })

    const copied = intent.from === undefined ? undefined : roles[intent.from]
    if (intent.from !== undefined && copied === undefined) {
      return refuse(rules, intent, 'role-unknown', { roles: Object.keys(roles) })
    }

    const patch: PatchOp = {
      op: 'add-role',
      role,
      rules: (copied ?? []).map(rule => ({ ...rule })),
      ...intent.from === undefined ? {} : { copiedFrom: intent.from },
    }
    return cardOf(deps, rules, intent, patch, copied === undefined
      ? [{ code: 'new-role-no-profile', role, defaultDecision: rules.defaultDecision ?? 'deny' }]
      : [], role)
  }

  if (intent.action === 'rbac.remove-role') {
    if (role === undefined) return refuse(rules, intent, 'role-required')
    if (!known) return refuse(rules, intent, 'role-unknown', { roles: Object.keys(roles) })

    const refs = Object.entries(rules.sessions ?? {})
      .filter(([, mapped]) => mapped === role)
      .map(([sessionId]) => `sessions.${sessionId}`)
    if (refs.length > 0) return refuse(rules, intent, 'role-in-use', { refs })

    const patch: PatchOp = { op: 'remove-role', role, ruleCount: (roles[role] ?? []).length }
    return cardOf(deps, rules, intent, patch, [{ code: 'preset-unverifiable' }], role)
  }

  if (intent.action === 'rbac.set-default-decision') {
    const target = intent.defaultDecision
    if (target === undefined) return refuse(rules, intent, 'decision-required')

    const before = rules.defaultDecision ?? 'deny'
    if (target === before) return refuse(rules, intent, 'no-op')

    const patch: PatchOp = { op: 'set-default', before, after: target }
    const card = cardOf(deps, rules, intent, patch, [], undefined)
    const risks: RiskCode[] = target === 'allow'
      ? [{ code: 'default-allow-blast', changes: card.impact.length }]
      : []
    return { ...card, risks }
  }

  if (intent.action === 'rbac.remove-dead-rules') {
    // Dead rules are found per role; removals inside one role go highest-first so the
    // indices of the ones still to come do not shift.
    const byRole = new Map<string, number[]>()
    for (const finding of deadRules(rules)) {
      // `empty-role` already left the list inside `deadRules`; this keeps the type
      // honest for readers of both modules.
      if (finding.code === 'empty-role') continue
      const list = byRole.get(finding.role) ?? []
      list.push(finding.index)
      byRole.set(finding.role, list)
    }

    const candidates: PatchOp[] = []
    for (const [owner, indices] of byRole) {
      const list = roles[owner] ?? []
      for (const index of [...indices].sort((a, b) => b - a)) {
        const rule = list[index]
        if (rule !== undefined) candidates.push({ op: 'remove', role: owner, index, rule })
      }
    }
    if (candidates.length === 0) return refuse(rules, intent, 'no-dead-rules')

    // The engine has the last word. A rule my reading calls dead, whose removal the
    // engine says would change a verdict, is left alone and counted as a risk — my
    // glob reasoning is an approximation of `decide`, and the card must not claim
    // "no impact" on my say-so alone.
    const kept: PatchOp[] = []
    for (const patch of candidates) {
      const one = cloneDocument(rules)
      applyPatch(one, patch)
      if (impactOf(deps, rules, one, intent).rows.length === 0) kept.push(patch)
    }
    if (kept.length === 0) return refuse(rules, intent, 'no-dead-rules')

    const disputed = candidates.length - kept.length
    return cardOf(deps, rules, intent, kept, disputed === 0 ? [] : [{ code: 'dead-rule-disputed', count: disputed }], undefined)
  }

  // Everything below needs an existing role and at least one tool.
  if (role === undefined) return refuse(rules, intent, 'role-required')
  if (!known) return refuse(rules, intent, 'role-unknown', { roles: Object.keys(roles) })
  if (intent.tools.length === 0) return refuse(rules, intent, 'tools-required')

  if (intent.command !== undefined) {
    try {
      // The engine compiles this source; an invalid pattern would throw mid-plan.
      new RegExp(intent.command, 'i')
    } catch {
      return refuse(rules, intent, 'command-invalid')
    }
  }

  const list = roles[role] ?? []
  const tool = intent.tools[0] as string

  if (intent.action === 'rbac.set-rule-decision') {
    const hits = list
      .map((rule, index) => ({ rule, index }))
      .filter(entry => intent.tools.includes(entry.rule.tool))
      .filter(entry => intent.command === undefined || entry.rule.command === intent.command)

    if (hits.length === 0) {
      const nearBy = list
        .map((rule, index) => ({ rule, index }))
        .filter(entry => entry.rule.decision === intent.from)
      return refuse(rules, intent, 'not-found', { current: currentRules(rules, role), nearBy })
    }
    if (hits.length > 1) {
      return {
        kind: 'choose',
        action: intent.action,
        candidates: hits.map(entry => ({
          index: entry.index,
          rule: entry.rule,
          path: `roles.${role}[${entry.index}]`,
        })),
      }
    }

    const only = hits[0] as { rule: RuleFace; index: number }
    if (intent.to === undefined) return refuse(rules, intent, 'decision-required')
    if (only.rule.decision !== intent.from) {
      return refuse(rules, intent, 'decision-mismatch', { actual: only.rule.decision, ruleIndex: only.index })
    }

    const patch: PatchOp = {
      op: 'replace',
      role,
      index: only.index,
      before: only.rule,
      after: { ...only.rule, decision: intent.to },
    }
    const risks: RiskCode[] = intent.to === 'ask'
      ? [{ code: 'approval-when-absent' }]
      : intent.to === 'deny' ? [{ code: 'immediate-deny' }] : []
    return cardOf(deps, rules, intent, patch, risks, role)
  }

  if (intent.action === 'rbac.remove-rule') {
    const hits = list
      .map((rule, index) => ({ rule, index }))
      .filter(entry => intent.tools.includes(entry.rule.tool))
      .filter(entry => intent.command === undefined || entry.rule.command === intent.command)

    if (hits.length === 0) return refuse(rules, intent, 'not-found', { current: currentRules(rules, role) })
    if (hits.length > 1) {
      return {
        kind: 'choose',
        action: intent.action,
        candidates: hits.map(entry => ({
          index: entry.index,
          rule: entry.rule,
          path: `roles.${role}[${entry.index}]`,
        })),
      }
    }

    const only = hits[0] as { rule: RuleFace; index: number }
    const patch: PatchOp = { op: 'remove', role, index: only.index, rule: only.rule }
    const risks: RiskCode[] = list.length === 1
      ? [{ code: 'role-left-empty', role, defaultDecision: rules.defaultDecision ?? 'deny' }]
      : []
    return cardOf(deps, rules, intent, patch, risks, role)
  }

  // add-deny-rule / add-ask-rule
  const decision = intent.action === 'rbac.add-deny-rule' ? 'deny' : 'ask'
  const newRule: RuleFace = {
    tool,
    decision,
    ...intent.command === undefined ? {} : { command: intent.command },
    ...intent.reason === undefined ? {} : { reason: intent.reason },
  }
  // `insertionPoint` always lands *before* the rule that would shadow this one, so
  // a shadowed new rule cannot be produced; there is no dead-rule risk to report.
  const index = insertionPoint(list, newRule)
  const patch: PatchOp = { op: 'insert', role, index, rule: newRule }
  // An `ask` rule is not the safe middle: with nobody watching, the approval
  // channel refuses. That has to be said wherever the rule is introduced.
  const risks: RiskCode[] = decision === 'deny'
    ? [{ code: 'immediate-deny' }]
    : [{ code: 'approval-when-absent' }]
  return cardOf(deps, rules, intent, patch, risks, role)
}

/**
 * Compile a **chosen** candidate into a card.
 *
 * The candidate list exists because several rules matched; the user picked one.
 * This function refuses to trust that choice blindly: the rule at `ruleIndex` must
 * still be the one the intent described (`tool` match and `decision === from`),
 * because the document can change between listing and choosing.
 * @param intent - the original intent, including `from` and `to`.
 * @param deps - active document plus the engine's evaluator.
 * @param ruleIndex - the candidate the user picked.
 * @returns a card, or a refusal naming what actually sits at that index.
 */
export function planFromChoice(intent: PlanIntent, deps: PlanDeps, ruleIndex: number): PlanFacts {
  const rules = deps.rules
  const role = intent.role
  if (role === undefined) return refuse(rules, intent, 'role-required')

  const list = rules.roles?.[role]
  if (list === undefined) return refuse(rules, intent, 'role-unknown', { roles: Object.keys(rules.roles ?? {}) })

  const rule = list[ruleIndex]
  if (rule === undefined) {
    return refuse(rules, intent, 'not-found', { current: currentRules(rules, role) })
  }
  if (!intent.tools.includes(rule.tool)) {
    return refuse(rules, intent, 'decision-mismatch', { actual: rule.decision, ruleIndex })
  }
  if (intent.to === undefined) return refuse(rules, intent, 'decision-required')
  if (rule.decision !== intent.from) {
    return refuse(rules, intent, 'decision-mismatch', { actual: rule.decision, ruleIndex })
  }

  const patch: PatchOp = {
    op: 'replace',
    role,
    index: ruleIndex,
    before: rule,
    after: { ...rule, decision: intent.to },
  }
  const risks: RiskCode[] = intent.to === 'ask'
    ? [{ code: 'approval-when-absent' }]
    : intent.to === 'deny' ? [{ code: 'immediate-deny' }] : []
  return cardOf(deps, rules, intent, patch, risks, role)
}
