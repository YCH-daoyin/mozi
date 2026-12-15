/**
 * rbac-guard: role-based interception for DSH tool calls.
 *
 * One evaluation, two enforcement points on the documented tool pipeline:
 *
 * - `tools/pre-execute` returns `allow` / `deny` / `ask`. `ask` is the natural
 *   home for "high-risk command needs a human", because the pipeline routes it
 *   through `ctx.approval`, whose grants are one-shot and whose unavailable
 *   answerer fails closed. P0 reports `ask` as a denial with its own code
 *   (`RBAC_APPROVAL_UNAVAILABLE`); P2 replaces that with the real request.
 * - `ctx.tools.guard()` is the monotonic backstop: it runs after approval and
 *   cannot be re-allowed by any later listener, so a hard `deny` (secret
 *   directory, destructive command class) survives a future permissive rule.
 *
 * Rules come from a repository-managed YAML document, so policy changes go
 * through code review instead of a chat message.
 *
 * @module dsh-plugin-rbac-guard
 */

import type { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type { PreToolDecision, ToolExecution } from '@deepseek-ai/dsh-tools'
import Schema from '@deepseek-ai/schemastery'

import { loadRulesFile } from './load.js'
import { Service } from '@deepseek-ai/cordis'

import { createRuleStore, watchRulesFile } from './reload.js'
import { LatencyBuffer, describeLatency } from './metrics.js'
import { createProfileSync } from './profile.js'
import type { ProfileApplication } from './profile.js'
import { DEFAULT_PROMPT, buildDisplayReason, describeOperation } from './prompt.js'
import type { PromptTemplates } from './prompt.js'
import {
  RBAC_APPROVAL_CANCELLED,
  RBAC_APPROVAL_DENIED,
  RBAC_APPROVAL_TIMEOUT,
  RBAC_APPROVAL_UNAVAILABLE,
  RBAC_CONFIG_INVALID,
  RBAC_DENIED,
  assertEscalationProfiles,
  decide,
  resolveRole,
} from './rules.js'
import type { DecideInput, Decision, LocalizedText, RbacRules, SandboxMode } from './rules.js'

export {
  RBAC_APPROVAL_CANCELLED,
  RBAC_APPROVAL_DENIED,
  RBAC_APPROVAL_TIMEOUT,
  RBAC_APPROVAL_UNAVAILABLE,
  RBAC_CONFIG_INVALID,
  RBAC_DENIED,
  RBAC_UNKNOWN_ROLE,
  RbacConfigError,
  assertEscalationProfiles,
  decide,
  extractPaths,
  parseRulesDocument,
  resolveRole,
} from './rules.js'
export type {
  ApprovalPolicy,
  DecideInput,
  Decision,
  DecisionKind,
  LocalizedText,
  RbacRules,
  RoleProfile,
  Rule,
  SandboxMode,
} from './rules.js'
export { APPROVAL_POLICIES, SANDBOX_MODES } from './rules.js'
export { createProfileSync } from './profile.js'
export { LatencyBuffer, describeLatency, summarizeLatency } from './metrics.js'
export type { LatencySummary } from './metrics.js'
export type { ProfileApplication, ProfileSyncOptions } from './profile.js'
export { DEFAULT_PROMPT, buildDisplayReason, describeOperation } from './prompt.js'
export type { PromptTemplates } from './prompt.js'
export type { LoadedRules } from './load.js'
export { loadRulesFile } from './load.js'
export type { RuleStore } from './reload.js'
export { createRuleStore, watchRulesFile } from './reload.js'

/** Cordis plugin name used by loader diagnostics. */
export const name = 'rbac-guard'

/** The tool registry whose pipeline this plugin guards. */
export const inject = ['tools']

/** Plugin configuration; operational knobs only — policy lives in the rules file. */
export interface Config {
  /** Mount the guard. `false` leaves the plugin loaded and completely inert. */
  enabled: boolean
  /**
   * Path to the YAML rules document, resolved against `process.cwd()`.
   * Empty (the default) means "no policy": the plugin warns and restricts
   * nothing. A configured-but-unusable file never silently allows calls — see
   * {@link Config.onConfigError}.
   */
  rulesFile: string
  /**
   * What an unusable rules file does.
   *
   * - `deny-all` (default): stay mounted and deny **every** tool call with
   *   `RBAC_CONFIG_INVALID`. DSH only treats a fixed set of entry ids as
   *   required, so a third-party plugin cannot abort the boot; failing closed
   *   at the call level is the only way to make "policy broken" safe.
   * - `fail-mount`: throw during activation, leaving the row inactive and the
   *   harness running **unprotected** (DSH logs the failure and continues).
   *   Choose it only when an external supervisor turns that log into a stop.
   */
  onConfigError: 'deny-all' | 'fail-mount'
  /**
   * Bind roles through the Agent preset id (A+B fusion's B half).
   *
   * When on, `presetRoleSource` is consulted before the document's `sessions`
   * mapping: an Agent running preset `operator` gets the role `operator` even
   * if its Session id is unmapped. A preset id the document does not define
   * denies with `RBAC_UNKNOWN_ROLE`.
   */
  presetBinding: boolean
  /** Reload the policy file when it changes, keeping the last good document on failure. */
  watchRulesFile: boolean
  /**
   * How long an `ask` waits for a human before failing closed.
   *
   * A pending approval must never pin a turn: when the deadline passes, the
   * request is withdrawn, settles `cancelled`, and the call is denied with
   * `RBAC_APPROVAL_TIMEOUT`. Minimum 1000ms.
   */
  approvalTimeoutMs: number
  /**
   * Localized wording of the approval dialog. `{tool}` and `{operation}` are
   * replaced; a rule's own `displayReason` overrides this template entirely.
   * The audit log keeps the rule's raw `reason` regardless.
   */
  approvalPrompt: PromptTemplates
  /**
   * Write each role's execution posture (sandbox mode + approval policy) onto
   * the calling session the first time that role is observed.
   *
   * The write happens in `tools/pre-execute`, before dispatch, so the call that
   * triggered it already runs under the new posture. `false` leaves the knobs
   * entirely to the deployment.
   */
  enforceRoleProfiles: boolean
  /**
   * Roles allowed to declare `sandbox: danger-full-access` in `roleProfiles`.
   * A profile outside this list fails the load — an over-broad posture is a
   * configuration error, never a silent escalation.
   */
  dangerFullAccessRoles: string[]
  /**
   * Emit a P50/P95/P99 approval-latency line every N settled approvals; `0`
   * disables it. Percentiles describe the recent window (bounded ring), which is
   * what an operator needs: "how are approvals behaving now".
   */
  metricsEvery: number
}

export const Config: Schema<Config> = Schema.object({
  enabled: Schema.boolean().default(true),
  rulesFile: Schema.string().default(''),
  onConfigError: Schema.union(['deny-all', 'fail-mount'] as const).default('deny-all'),
  presetBinding: Schema.boolean().default(false),
  watchRulesFile: Schema.boolean().default(true),
  approvalTimeoutMs: Schema.number().min(1000).default(60000),
  approvalPrompt: Schema.object({
    en: Schema.string().default(DEFAULT_PROMPT.en),
    zh: Schema.string().default(DEFAULT_PROMPT.zh),
  }),
  enforceRoleProfiles: Schema.boolean().default(true),
  dangerFullAccessRoles: Schema.array(Schema.string()).default(['admin']),
  metricsEvery: Schema.number().min(0).default(20),
})

/**
 * One extra source of role bindings, consulted in order before the document's
 * `sessions` mapping.
 *
 * This is the reserved extension point for P1's Agent-preset binding: a
 * preset-backed source reads `agentPresets.presetForSession(agent.session)`
 * and returns it as the role name, leaving the engine and this plugin's wiring
 * untouched. Peer principals (P2+) plug in the same way.
 */
export type RoleSource = (exec: Readonly<ToolExecution>) => string | undefined

/** A rules document, or a getter for the currently active one (hot reload). */
export type RulesBinding = RbacRules | (() => RbacRules)

/**
 * Build the role lookup used for every call.
 *
 * Order: explicit sources, then an exact `sessions[<sessionId>]` entry, then
 * the document's `sessions['*']` fallback, then "no role".
 *
 * @param rules - validated document, or a getter read on every call so a
 *   reloaded document also updates its `sessions` mapping.
 * @param sources - optional extra bindings (preset adapter, peer principal, tests).
 * @returns the resolver handed to {@link decide}.
 */
export function bindRole(
  rules: RulesBinding,
  sources: readonly RoleSource[] = [],
): (exec: Readonly<ToolExecution>) => string | undefined {
  const current = (): RbacRules => (typeof rules === 'function' ? rules() : rules)
  return (exec) => {
    for (const source of sources) {
      const role = source(exec)
      if (role !== undefined) return role
    }
    return resolveRole(current(), exec.agent === undefined ? undefined : String(exec.agent.id))
  }
}

/**
 * Optional face of the Agent preset registry, same shape tool-audit reads.
 * Declared locally so this package needs no ambient augmentation for it.
 */
interface PresetNaming {
  presetForSession(session: Agent['session']): string | null
}

/**
 * Role source backed by the Agent's preset id (the A+B fusion's B half).
 *
 * A preset id is used verbatim as the role name, so a document that does not
 * define that role denies with `RBAC_UNKNOWN_ROLE` — a typo stays visible
 * instead of silently falling back to `sessions['*']`.
 *
 * @param presets - the mounted preset registry.
 * @returns a source returning the preset id, or undefined when unavailable.
 */
export function presetRoleSource(presets: PresetNaming): RoleSource {
  return (exec) => {
    const agent = exec.agent
    if (agent === undefined) return undefined
    try {
      return presets.presetForSession(agent.session) ?? undefined
    } catch {
      // A projection read must never change a call's outcome; fall through to
      // the session mapping instead.
      return undefined
    }
  }
}

/** Service key other components look up for role questions. */
export const RBAC_GUARD_SERVICE = 'rbacGuard'

/**
 * Read-only face of the guard.
 *
 * The copilot needs to answer "what role does this Session have?" before it may
 * write anything. That answer must come from **this** component: a second
 * implementation would drift from the one that actually decides tool calls, and
 * a drifted answer here means an authorization bypass.
 */
export class RbacGuardService extends Service {
  constructor(
    ctx: Context,
    private readonly read: {
      readonly rules: () => RbacRules
      readonly rulesPath: () => string
      readonly roleOfSession: (sessionId: string) => string | undefined
    },
  ) {
    super(ctx, RBAC_GUARD_SERVICE)
  }

  /** The role bound to one Session, or undefined when no binding applies. */
  roleOfSession(sessionId: string): string | undefined {
    return this.read.roleOfSession(sessionId)
  }

  /** The currently active document (never the file on disk). */
  rules(): RbacRules {
    return this.read.rules()
  }

  /**
   * Evaluate one call against a document — the active one, or a candidate.
   *
   * Exists so a planner can answer "who would be blocked after this change?"
   * without re-implementing the precedence rules. A second implementation of
   * `decide` is a second answer to the same question, and two answers that can
   * disagree are what this guard exists to prevent.
   * @param document - candidate document, or undefined for the active one.
   * @param input - role, tool, and parsed arguments.
   * @returns the decision that document would produce.
   */
  evaluate(document: RbacRules | undefined, input: DecideInput): Decision {
    return decide(document ?? this.read.rules(), input)
  }

  /** Path of the document this guard loaded. */
  rulesPath(): string {
    return this.read.rulesPath()
  }
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** Read-only role/rules face; present while rbac-guard is mounted. */
    rbacGuard: RbacGuardService
  }
}

/** Read an optional service by name; Cordis types `get` against the key map. */
function optionalService<T>(ctx: Context, key: string): T | undefined {
  return (ctx as unknown as { get(name: string): unknown }).get(key) as T | undefined
}

/** Report one posture change on stdout, in the same greppable style as the banner. */
function reportProfile(application: ProfileApplication): void {
  console.log(
    `[rbac-guard] profile: role=${application.role} sandbox=${application.sandbox} approval=${application.approval} `
    + `session=${application.sessionId} (sandbox=${application.sandboxChanged ? 'written' : 'unchanged'}, approval=${application.approvalChanged ? 'written' : 'unchanged'})`,
  )
}

/** Count the rules in a document, for the mount-time summary line. */
function countRules(rules: RbacRules): number {
  let total = 0
  for (const list of Object.values(rules.roles)) total += list.length
  return total
}

/** One-shot approval outcomes the service can return. */
type ApprovalOutcome = 'allowed-once' | 'rejected' | 'cancelled' | 'unavailable'

/** How an approval attempt ended, as recorded on the audit bus. */
export type PolicyOutcome =
  | 'allowed-once'
  | 'rejected'
  | 'cancelled'
  | 'timeout'
  | 'unavailable'
  | 'no-agent'
  | 'no-service'

/** Shared shape of the policy events this plugin publishes. */
interface PolicyEventBase {
  readonly schema: 1
  readonly time: number
  readonly sessionId: string
  readonly tool: string
  readonly callId: string
  readonly role?: string
  /**
   * The role's business name, when the document declares one next to its rules.
   *
   * A consumer that only knows the role id ends up showing `admin` to a person who
   * thinks of themselves as 管理员; the description is a fact of the document, and
   * this is the component that reads the document, so it travels with the event.
   */
  readonly roleDescription?: string
  readonly rule?: number
}

/** A rule denied the call outright. */
export interface PolicyDeniedEvent extends PolicyEventBase {
  readonly type: 'policy/denied'
  readonly code: string
  readonly reason?: string
}

/** The call was escalated to a human. */
export interface PolicyAskedEvent extends PolicyEventBase {
  readonly type: 'policy/asked'
  readonly reason?: string
  readonly displayReason?: LocalizedText
}

/** The approval question settled, whatever the answer. */
export interface PolicyApprovalEvent extends PolicyEventBase {
  readonly type: 'policy/approval'
  readonly outcome: PolicyOutcome
  readonly code?: string
  readonly durationMs: number
}

/** Everything this plugin publishes. */
export type PolicyEvent = PolicyDeniedEvent | PolicyAskedEvent | PolicyApprovalEvent

/**
 * The audit bus face, declared structurally so rbac-guard does not depend on the
 * bridge package — the same pattern `ctx.approval` uses.
 */
interface AuditBusFace {
  emit(event: PolicyEvent): void
}

/**
 * Publish one policy event when the audit bus is mounted.
 *
 * Best-effort: a policy decision must never fail because an audit sink is
 * missing or unhappy, so every failure is reported and swallowed.
 *
 * @param ctx - plugin context.
 * @param event - the event to publish.
 */
function emitPolicy(ctx: Context, event: PolicyEvent): void {
  const bus = optionalService<AuditBusFace>(ctx, 'auditBus')
  if (bus === undefined) return
  try {
    bus.emit(event)
  } catch (error) {
    console.error(`[rbac-guard] audit bus rejected a policy event: ${String(error)}`)
  }
}

/**
 * The `ctx.approval` face this plugin consumes. Declared structurally so this
 * package needs no dependency on the approval seam's package: any mounted
 * service with this method works, including a future CLI/TUI or ticket-system
 * answerer behind the same chain.
 */
interface ApprovalService {
  request(request: {
    agent: Agent
    toolName: string
    callId?: ToolExecution['callId']
    reason?: string
    displayReason?: LocalizedText
    signal?: AbortSignal
  }): Promise<ApprovalOutcome>
}

/** Everything one approval needs besides the call itself. */
interface ApprovalChannel {
  readonly service: ApprovalService
  readonly timeoutMs: number
  readonly prompt: PromptTemplates
}

/** Session id of the call, or a constant for agentless calls. */
function sessionOf(exec: Readonly<ToolExecution>): string {
  return exec.agent === undefined ? 'global' : String(exec.agent.id)
}

/** Build a model-facing denial carrying a structured code. */
function denied(name: string, code: string, reason: string): PreToolDecision {
  return { kind: 'deny', reason, info: { name, code, reason } }
}

/**
 * Put one `ask` decision to a human, under a hard deadline.
 *
 * The deadline is enforced twice on purpose: the controller aborts the request
 * (so a well-behaved answerer withdraws it and settles `cancelled`), and a
 * separate timer settles the race itself (so an answerer that ignores its abort
 * signal still cannot pin the turn past the budget). Either way the call is
 * denied — there is no path from "nobody answered" to "allowed".
 *
 * @param exec - the pending call.
 * @param decision - the `ask` decision produced by the engine.
 * @param channel - approval service, timeout, and prompt wording.
 * @returns `allow` after a one-shot grant, otherwise a coded denial.
 */
async function resolveAsk(
  exec: Readonly<ToolExecution>,
  decision: Decision,
  channel: ApprovalChannel,
  displayReason: LocalizedText,
): Promise<{ decision: PreToolDecision; outcome: PolicyOutcome }> {
  const agent = exec.agent
  const reason = decision.reason ?? `rbac-guard requires approval for ${exec.name}`
  if (agent === undefined) {
    return {
      decision: denied(
        'RbacApprovalUnavailableError',
        RBAC_APPROVAL_UNAVAILABLE,
        `${reason} — the call has no agent to route the question through; failing closed`,
      ),
      outcome: 'no-agent',
    }
  }
  const controller = new AbortController()
  let timedOut = false

  const abortTimer = setTimeout(() => {
    timedOut = true
    controller.abort()
  }, channel.timeoutMs)
  const onCallerAbort = (): void => controller.abort()
  if (exec.signal.aborted) controller.abort()
  else exec.signal.addEventListener('abort', onCallerAbort, { once: true })

  let deadlineTimer: NodeJS.Timeout | undefined
  const deadline = new Promise<ApprovalOutcome>((resolve) => {
    deadlineTimer = setTimeout(() => resolve('cancelled'), channel.timeoutMs + 100)
  })

  try {
    // A rejected/timed-out request must never surface as an unhandled rejection.
    const requested = channel.service
      .request({ agent, toolName: exec.name, callId: exec.callId, reason, displayReason, signal: controller.signal })
      .catch((): ApprovalOutcome => 'unavailable')

    const outcome = await Promise.race([requested, deadline])

    if (outcome === 'allowed-once') return { decision: { kind: 'allow' }, outcome: 'allowed-once' }
    if (outcome === 'rejected') {
      return {
        decision: denied('RbacApprovalRejectedError', RBAC_APPROVAL_DENIED, `${reason} — the user rejected this call`),
        outcome: 'rejected',
      }
    }
    if (outcome === 'unavailable') {
      return {
        decision: denied(
          'RbacApprovalUnavailableError',
          RBAC_APPROVAL_UNAVAILABLE,
          `${reason} — no approval answerer answered (is a Web UI or other answerer mounted?); failing closed`,
        ),
        outcome: 'unavailable',
      }
    }
    return timedOut
      ? {
        decision: denied(
          'RbacApprovalTimeoutError',
          RBAC_APPROVAL_TIMEOUT,
          `${reason} — nobody answered within ${channel.timeoutMs}ms; failing closed`,
        ),
        outcome: 'timeout',
      }
      : {
        decision: denied('RbacApprovalCancelledError', RBAC_APPROVAL_CANCELLED, `${reason} — approval was withdrawn; failing closed`),
        outcome: 'cancelled',
      }
  } finally {
    clearTimeout(abortTimer)
    if (deadlineTimer !== undefined) clearTimeout(deadlineTimer)
    exec.signal.removeEventListener('abort', onCallerAbort)
  }
}

/**
 * Fail closed when the configured policy cannot be used: every call is denied
 * with `RBAC_CONFIG_INVALID` until the file loads again.
 *
 * DSH does not let a third-party row abort the boot (`requiredStartupEntryIds`
 * in `@deepseek-ai/dsh-app-boot` is a fixed set), so denying at the call level
 * is the only honest way to keep "policy broken" from becoming "policy off".
 *
 * @param ctx - plugin context; both registrations belong to this fiber.
 * @param error - the load or validation failure, reported verbatim.
 */
function denyAll(ctx: Context, error: unknown): void {
  const detail = error instanceof Error ? error.message : String(error)
  console.error(`[rbac-guard] ${RBAC_CONFIG_INVALID}: ${detail}`)
  console.error('[rbac-guard] failing closed: every tool call will be denied until the rules file loads')

  const reason = `rbac-guard policy unavailable (${RBAC_CONFIG_INVALID}): ${detail}`
  ctx.on('tools/pre-execute', async (): Promise<PreToolDecision> => ({
    kind: 'deny',
    reason,
    info: { name: 'RbacConfigInvalidError', code: RBAC_CONFIG_INVALID, reason: detail },
  }))
  ctx.tools.guard(() => reason)
  console.log(`[rbac-guard] active but unconfigured: denying all tool calls (${RBAC_CONFIG_INVALID})`)
}

/**
 * Mount the guard.
 * @param ctx - plugin context; listeners and the guard are owned by this fiber.
 * @param config - validated configuration.
 */
export function apply(ctx: Context, config: Config): void {
  if (!config.enabled) return

  const rulesFile = config.rulesFile.trim()
  if (rulesFile === '') {
    ctx.logger.warn('rbac-guard: rulesFile is not configured — no rules loaded, every tool call is allowed')
    console.log('[rbac-guard] inactive: no rulesFile configured')
    return
  }

  // Every load — mount and reload — enforces the escalation allow-list, so a
  // hot-edited document cannot quietly hand out danger-full-access.
  const load = (path: string) => {
    const loaded = loadRulesFile(path)
    assertEscalationProfiles(loaded.rules, config.dangerFullAccessRoles)
    return loaded
  }

  let rules: RbacRules
  let loadedPath: string
  try {
    const loaded = load(rulesFile)
    rules = loaded.rules
    loadedPath = loaded.path
  } catch (error) {
    // A policy that cannot load must never mean "no policy": DSH only treats a
    // fixed set of ids as required, so this row cannot stop the boot. Denying
    // every call is the only fail-closed outcome available to a plugin.
    if (config.onConfigError === 'fail-mount') throw error
    denyAll(ctx, error)
    return
  }

  const store = createRuleStore({ rules, path: loadedPath }, load, (error) => {
    const detail = error instanceof Error ? error.message : String(error)
    console.error(`[rbac-guard] reload failed, keeping the previous policy: ${detail}`)
  })

  const sources: RoleSource[] = []
  if (config.presetBinding) {
    const presets = optionalService<PresetNaming>(ctx, 'agentPresets')
    if (presets === undefined) {
      ctx.logger.warn('rbac-guard: presetBinding is on but no agentPresets service is mounted; using the session mapping only')
    } else {
      sources.push(presetRoleSource(presets))
    }
  }

  const roleOf = bindRole(() => store.current(), sources)

  // Session-scoped role lookup for readers outside the tool pipeline (copilot's
  // write authorization). Same order as `bindRole`: preset first, then the
  // document's `sessions` mapping — one implementation, two entry points.
  /**
   * The business name a role declares, if any.
   *
   * Read from the **active** document on every event rather than captured at mount:
   * a hot reload can rename a role, and an audit record that quotes the old name is
   * a record that disagrees with the screen next to it.
   * @param role - the role the decision was made for.
   * @returns the declared description, or undefined when the role has none.
   */
  const describeRole = (role: string | undefined): string | undefined =>
    role === undefined ? undefined : store.current().roleDescriptions?.[role]

  const roleOfSession = (sessionId: string): string | undefined => {
    if (config.presetBinding) {
      // Both services are looked up per call: a composition may mount them after
      // this plugin, and a stale undefined would silently downgrade to the
      // session mapping — the exact drift this service exists to prevent.
      const presets = optionalService<PresetNaming>(ctx, 'agentPresets')
      const sessions = optionalService<{ get(id: string): { header?: unknown } | undefined }>(ctx, 'sessions')
      const session = sessions?.get(sessionId)
      if (presets !== undefined && session !== undefined) {
        try {
          const preset = presets.presetForSession(session as never)
          if (preset !== null && preset !== undefined) return preset
        } catch {
          // fall through to the document mapping
        }
      }
    }
    return resolveRole(store.current(), sessionId)
  }

  // Registering a Service requires a real Cordis context; unit tests mount this
  // plugin on a structural fake, so the service is skipped there rather than
  // making the mount throw.
  if (typeof (ctx as { provide?: unknown }).provide === 'function') {
    new RbacGuardService(ctx, {
      rules: () => store.current(),
      rulesPath: () => loadedPath,
      roleOfSession,
    })
  }
  const approvalLatency = new LatencyBuffer(512)

  // Posture writes go through the same session events permission-presets uses;
  // the policy service is read only to skip redundant writes.
  const sandboxPolicy = optionalService<{ overrideOf(session: Agent['session']): SandboxMode | undefined }>(ctx, 'sandboxPolicy')
  const syncProfile = config.enforceRoleProfiles
    ? createProfileSync({
      profiles: () => store.current().roleProfiles,
      overrideOf: (session) => sandboxPolicy?.overrideOf(session),
      onApply: reportProfile,
    })
    : undefined

  const decideFor = (exec: Readonly<ToolExecution>): Decision => decide(store.current(), {
    role: roleOf(exec),
    toolName: exec.name,
    args: exec.arguments,
  })

  ctx.on('tools/pre-execute', async (exec, next): Promise<PreToolDecision> => {
    // Posture first: the sandbox mode this very call runs under comes from the
    // role, and appending the event before dispatch means the call itself is
    // already confined. A failed write must not break the call.
    if (syncProfile !== undefined && exec.agent !== undefined) {
      try {
        syncProfile(exec.agent.session, roleOf(exec))
      } catch (error) {
        ctx.logger.warn(`rbac-guard: could not apply the role profile: ${String(error)}`)
      }
    }

    const decision = decideFor(exec)
    if (decision.kind === 'allow') return next()

    if (decision.kind === 'deny') {
      const code = decision.code ?? RBAC_DENIED
      const roleDescription = describeRole(decision.role)
      emitPolicy(ctx, {
        schema: 1,
        time: Date.now(),
        type: 'policy/denied',
        sessionId: sessionOf(exec),
        tool: exec.name,
        callId: String(exec.callId),
        ...decision.role === undefined ? {} : { role: decision.role },
        ...roleDescription === undefined ? {} : { roleDescription },
        ...decision.rule === undefined ? {} : { rule: decision.rule },
        code,
        ...decision.reason === undefined ? {} : { reason: decision.reason },
      })
      return {
        kind: 'deny',
        reason: decision.reason ?? `rbac-guard denied ${exec.name}`,
        info: {
          name: 'RbacDeniedError',
          code,
          ...decision.reason === undefined ? {} : { reason: decision.reason },
        },
      }
    }

    // `ask`: put the question to the answerer chain through `ctx.approval` and
    // decide by its outcome. The service is read per call so a late-mounted
    // answerer (Web UI, CLI, ticket bridge) is picked up without a remount.
    const roleDescription = describeRole(decision.role)
    const eventBase = {
      schema: 1 as const,
      time: Date.now(),
      sessionId: sessionOf(exec),
      tool: exec.name,
      callId: String(exec.callId),
      ...decision.role === undefined ? {} : { role: decision.role },
      ...roleDescription === undefined ? {} : { roleDescription },
      ...decision.rule === undefined ? {} : { rule: decision.rule },
    }
    const displayReason = buildDisplayReason(
      config.approvalPrompt,
      decision.displayReason,
      exec.name,
      describeOperation(exec),
    )

    const approval = optionalService<ApprovalService>(ctx, 'approval')
    if (approval === undefined) {
      // No channel at all: the terminal fact is still worth one audit record.
      emitPolicy(ctx, {
        ...eventBase,
        type: 'policy/approval',
        outcome: 'no-service',
        code: RBAC_APPROVAL_UNAVAILABLE,
        durationMs: 0,
      })
      return denied(
        'RbacApprovalUnavailableError',
        RBAC_APPROVAL_UNAVAILABLE,
        `${decision.reason ?? `rbac-guard requires approval for ${exec.name}`} — no approval service is mounted (no Web UI answerer); failing closed`,
      )
    }

    emitPolicy(ctx, {
      ...eventBase,
      type: 'policy/asked',
      ...decision.reason === undefined ? {} : { reason: decision.reason },
      displayReason,
    })

    const startedAt = Date.now()
    const resolution = await resolveAsk(exec, decision, {
      service: approval,
      timeoutMs: config.approvalTimeoutMs,
      prompt: config.approvalPrompt,
    }, displayReason)

    const durationMs = Date.now() - startedAt
    emitPolicy(ctx, {
      ...eventBase,
      type: 'policy/approval',
      outcome: resolution.outcome,
      ...resolution.decision.kind === 'deny' && resolution.decision.info !== undefined
        ? { code: resolution.decision.info.code }
        : {},
      durationMs,
    })

    approvalLatency.add(durationMs)
    const every = config.metricsEvery
    if (every > 0 && approvalLatency.values().length % every === 0) {
      const summary = approvalLatency.summary()
      if (summary !== undefined) {
        console.log(`[rbac-guard] approval-latency: ${describeLatency(summary)}`)
      }
    }
    return resolution.decision.kind === 'allow' ? next() : resolution.decision
  })

  // Monotonic backstop. `ask` is not denied here (P2's approval decides it);
  // a hard `deny` cannot be overturned by any later listener.
  ctx.tools.guard((exec) => {
    const decision = decideFor(exec)
    return decision.kind === 'deny' ? decision.reason ?? `rbac-guard denied ${exec.name}` : undefined
  })

  if (config.watchRulesFile) {
    watchRulesFile(ctx, store, (path) => {
      const active = store.current()
      console.log(`[rbac-guard] reloaded: ${countRules(active)} rule(s) from ${path} (defaultDecision=${active.defaultDecision})`)
    })
  }

  ctx.logger.info(`rbac-guard: loaded ${countRules(rules)} rule(s) from ${loadedPath}`)
  // stdout marker: DSH's info level is filtered from the console by default, and
  // "the guard is actually on" is something an operator must be able to confirm.
  console.log(
    `[rbac-guard] active: ${countRules(rules)} rule(s) from ${loadedPath} `
    + `(defaultDecision=${rules.defaultDecision}, presetBinding=${config.presetBinding ? 'on' : 'off'}, watch=${config.watchRulesFile ? 'on' : 'off'}, `
    + `profiles=${config.enforceRoleProfiles ? 'on' : 'off'}, dangerRoles=${config.dangerFullAccessRoles.join(',') || 'none'})`,
  )
}
