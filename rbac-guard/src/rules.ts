/**
 * Pure rule engine for rbac-guard: no Cordis context, no filesystem, no I/O,
 * no logging. Everything here is a total function over plain values so the
 * policy can be unit-tested without a harness and reasoned about during review.
 *
 * The engine answers one question — "for this role, tool, and arguments, what
 * should happen?" — and returns {@link Decision}. Mounting, approval, and audit
 * are the plugin's job (`index.ts`), not the engine's.
 *
 * @module dsh-plugin-rbac-guard/rules
 */

/** Structured error code reported when a role rule denies the call. */
export const RBAC_DENIED = 'RBAC_DENIED'

/** Structured error code when no approval channel can answer (no service, no answerer). */
export const RBAC_APPROVAL_UNAVAILABLE = 'RBAC_APPROVAL_UNAVAILABLE'

/** Structured error code when the human rejected the call. */
export const RBAC_APPROVAL_DENIED = 'RBAC_APPROVAL_DENIED'

/** Structured error code when the approval prompt expired unanswered. */
export const RBAC_APPROVAL_TIMEOUT = 'RBAC_APPROVAL_TIMEOUT'

/** Structured error code when the approval prompt was withdrawn (caller cancelled). */
export const RBAC_APPROVAL_CANCELLED = 'RBAC_APPROVAL_CANCELLED'

/** Structured error code reported when a Session maps to a role the document does not define. */
export const RBAC_UNKNOWN_ROLE = 'RBAC_UNKNOWN_ROLE'

/** Structured error code for an unusable rules document. */
export const RBAC_CONFIG_INVALID = 'RBAC_CONFIG_INVALID'

/** The three policy answers a rule (or the document default) can produce. */
export type DecisionKind = 'allow' | 'ask' | 'deny'

/**
 * One evaluation result.
 *
 * `code`, `reason`, and `rule` are present only where they carry meaning:
 * a plain allow from the default decision has no reason, and only a deny has a
 * structured `code`.
 */
export interface Decision {
  readonly kind: DecisionKind
  /** Role the decision was evaluated for; absent when the Session has no role. */
  readonly role?: string
  /** Human-readable justification, present for `ask` and `deny`. */
  readonly reason?: string
  /** Structured error code, present for `deny`. */
  readonly code?: string
  /** Zero-based index of the matching rule inside the role's list. */
  readonly rule?: number
  /** Localized prompt text carried by an `ask` rule, when it declared one. */
  readonly displayReason?: LocalizedText
}

/** One rule of one role, already validated. */
export interface Rule {
  /** Tool-name glob: `*` spans everything, `?` one character, everything else is literal. */
  readonly tool: string
  readonly decision: DecisionKind
  /** Regex source tested against a string `args.command`, case-insensitive. */
  readonly command?: string
  /** Path globs; at least one extracted path must match when present. `**` spans separators. */
  readonly paths?: readonly string[]
  /** Justification surfaced to the human and to the audit log (raw, audit-only). */
  readonly reason?: string
  /**
   * Localized prompt text for the approval dialog. `en` is mandatory (it is the
   * fallback locale); every other locale overrides it where present. Omitted
   * means the plugin's configured template is used.
   */
  readonly displayReason?: LocalizedText
}

/** Localized presentation text; `en` is the required fallback. */
export type LocalizedText = { readonly en: string; readonly [locale: string]: string }

/**
 * Sandbox modes this document may request. Mirrors
 * `SANDBOX_MODES` in `@deepseek-ai/dsh-sandbox-policy`; kept local so the
 * engine has no import of its own (the values are a wire contract, not code).
 */
export const SANDBOX_MODES = ['read-only', 'workspace-write', 'danger-full-access'] as const
export type SandboxMode = typeof SANDBOX_MODES[number]

/** Approval policies this document may request; mirrors `APPROVAL_POLICIES`. */
export const APPROVAL_POLICIES = ['ask', 'never'] as const
export type ApprovalPolicy = typeof APPROVAL_POLICIES[number]

/**
 * Execution posture of one role: which sandbox mode its sessions run under and
 * how the approval seam behaves there.
 *
 * Both fields are required when a profile is declared: a half-specified profile
 * would silently inherit whatever was last written, which is exactly the kind
 * of implicit state a guard must not have.
 */
export interface RoleProfile {
  readonly sandbox: SandboxMode
  readonly approval: ApprovalPolicy
}

/**
 * A validated rules document.
 *
 * `defaultDecision` defaults to `deny`: this is a whitelist component, so
 * "nobody wrote a rule for this" must never mean "allowed". Deployments that
 * want a permissive baseline opt in explicitly with `defaultDecision: allow`.
 */
export interface RbacRules {
  /** Applied when no rule of the role matches; absent in the document means `deny`. */
  readonly defaultDecision: DecisionKind
  /** Role name to its ordered rule list; first match wins. */
  readonly roles: Readonly<Record<string, readonly Rule[]>>
  /** Session id to role name; the `*` key is the fallback for unmapped Sessions. */
  readonly sessions: Readonly<Record<string, string>>
  /**
   * Role to execution posture. Roles without a profile leave the session's
   * sandbox mode and approval policy untouched.
   */
  readonly roleProfiles: Readonly<Record<string, RoleProfile>>
  /**
   * Human name for a role, when the document declares one next to its rules.
   *
   * Absent for roles declared as a bare list, which is why every consumer must
   * fall back to the raw name rather than inventing a label: a wrong label in
   * an approval prompt is worse than a technical one.
   */
  readonly roleDescriptions?: Readonly<Record<string, string>>
}

/** Inputs of one evaluation. */
export interface DecideInput {
  /** Role resolved for the calling Session, or undefined when none is assigned. */
  readonly role: string | undefined
  readonly toolName: string
  /** Parsed tool arguments (lossless JSON). */
  readonly args: unknown
}

/** Raised when a rules document cannot be used; always carries {@link RBAC_CONFIG_INVALID}. */
export class RbacConfigError extends Error {
  readonly code = RBAC_CONFIG_INVALID

  constructor(message: string, options?: ErrorOptions) {
    super(message, options)
    this.name = 'RbacConfigError'
  }
}

/** Top-level keys a document may carry; anything else is a typo worth failing on. */
const DOCUMENT_KEYS = ['defaultDecision', 'roles', 'sessions', 'roleProfiles'] as const

/** Keys accepted inside a role written as a mapping. */
const ROLE_KEYS = ['description', 'rules'] as const

/** Argument keys treated as paths by `paths` rules. */
const PATH_ARG_KEYS = ['path', 'file_path', 'filePath', 'target', 'dest', 'cwd'] as const

/** Compiled-pattern cache; bounded by the size of one rules document. */
const patternCache = new Map<string, RegExp>()

/** Report a configuration problem in one place so every message names its location. */
function fail(path: string, message: string): never {
  throw new RbacConfigError(`${path}: ${message}`)
}

/** Whether a value is a plain mapping (not an array, not null). */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** Require a non-empty string. */
function requireString(value: unknown, path: string): string {
  if (typeof value !== 'string' || value.trim() === '') fail(path, 'expected a non-empty string')
  return value
}

/** Read one of the three decision words. */
function readDecision(value: unknown, path: string): DecisionKind {
  if (value === 'allow' || value === 'ask' || value === 'deny') return value
  return fail(path, `expected "allow", "ask", or "deny"; got ${JSON.stringify(value) ?? 'undefined'}`)
}

/**
 * Compile a glob once. Tool globs match identifiers (`*` spans everything);
 * path globs keep `/` meaningful, so `*` never crosses a separator and `**` does.
 * @param glob - the pattern from the document.
 * @param pathMode - whether `/` is a separator for this pattern.
 * @returns an anchored regular expression.
 */
function globOf(glob: string, pathMode: boolean): RegExp {
  const cacheKey = `${pathMode ? 'path' : 'tool'}\u0000${glob}`
  const cached = patternCache.get(cacheKey)
  if (cached !== undefined) return cached

  const chars = [...glob]
  let source = ''
  for (let index = 0; index < chars.length; index += 1) {
    const char = chars[index]
    if (char === undefined) continue
    if (char === '*') {
      if (pathMode && chars[index + 1] === '*') {
        source += '.*'
        index += 1
      } else {
        source += pathMode ? '[^/]*' : '.*'
      }
    } else if (char === '?') {
      source += pathMode ? '[^/]' : '.'
    } else {
      source += char.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    }
  }

  const compiled = new RegExp(`^${source}$`)
  patternCache.set(cacheKey, compiled)
  return compiled
}

/** Match a tool name against its glob. Case-sensitive: tool names are identifiers. */
function matchTool(glob: string, toolName: string): boolean {
  return globOf(glob, false).test(toolName)
}

/** Match one path argument against a path glob. Case-sensitive, POSIX-style separators. */
function matchPath(glob: string, candidate: string): boolean {
  return globOf(glob, true).test(candidate)
}

/**
 * Compile a `command` regex. Compiled case-insensitive on purpose: blocking
 * must not be bypassable by `RM -RF` when the rule says `rm`.
 */
function commandPattern(source: string): RegExp {
  const cacheKey = `command\u0000${source}`
  const cached = patternCache.get(cacheKey)
  if (cached !== undefined) return cached
  const compiled = new RegExp(source, 'i')
  patternCache.set(cacheKey, compiled)
  return compiled
}

/**
 * Collect the path-looking argument values a `paths` rule can inspect.
 * @param args - parsed tool arguments.
 * @returns every absolute-or-relative path string found at the known keys.
 */
export function extractPaths(args: unknown): string[] {
  if (!isRecord(args)) return []
  const found: string[] = []
  for (const key of PATH_ARG_KEYS) {
    const value = args[key]
    if (typeof value === 'string' && value !== '') found.push(value)
  }
  const list = args.paths
  if (Array.isArray(list)) {
    for (const item of list) {
      if (typeof item === 'string' && item !== '') found.push(item)
    }
  }
  return found
}

/**
 * Read one rule from an untrusted value.
 * @param raw - the rule as parsed from YAML.
 * @param path - location used in error messages.
 * @returns the validated rule.
 */
function readRule(raw: unknown, path: string): Rule {
  if (!isRecord(raw)) return fail(path, 'expected a rule mapping with "tool" and "decision"')
  const tool = requireString(raw.tool, `${path}.tool`)
  const decision = readDecision(raw.decision, `${path}.decision`)
  const reason = raw.reason === undefined ? undefined : requireString(raw.reason, `${path}.reason`)

  let command: string | undefined
  if (raw.command !== undefined) {
    command = requireString(raw.command, `${path}.command`)
    try {
      new RegExp(command, 'i')
    } catch (error) {
      fail(`${path}.command`, `invalid regular expression: ${String(error)}`)
    }
  }

  let displayReason: LocalizedText | undefined
  if (raw.displayReason !== undefined) {
    if (!isRecord(raw.displayReason)) {
      fail(`${path}.displayReason`, 'expected a mapping of locale to text (at least "en")')
    }
    const entries: Record<string, string> = {}
    for (const [locale, text] of Object.entries(raw.displayReason)) {
      entries[locale] = requireString(text, `${path}.displayReason.${locale}`)
    }
    if (entries.en === undefined) fail(`${path}.displayReason`, 'must define the "en" fallback text')
    displayReason = entries as LocalizedText
  }

  let paths: string[] | undefined
  if (raw.paths !== undefined) {
    if (!Array.isArray(raw.paths) || raw.paths.length === 0) {
      fail(`${path}.paths`, 'expected a non-empty list of path globs')
    }
    paths = raw.paths.map((pattern, index) => requireString(pattern, `${path}.paths[${index}]`))
  }

  return {
    tool,
    decision,
    ...command === undefined ? {} : { command },
    ...paths === undefined ? {} : { paths },
    ...reason === undefined ? {} : { reason },
    ...displayReason === undefined ? {} : { displayReason },
  }
}

/** Read one sandbox mode. */
function readSandbox(value: unknown, path: string): SandboxMode {
  if (typeof value === 'string' && (SANDBOX_MODES as readonly string[]).includes(value)) return value as SandboxMode
  return fail(path, `expected one of ${SANDBOX_MODES.join(', ')}; got ${JSON.stringify(value) ?? 'undefined'}`)
}

/** Read one approval policy. */
function readApproval(value: unknown, path: string): ApprovalPolicy {
  if (typeof value === 'string' && (APPROVAL_POLICIES as readonly string[]).includes(value)) return value as ApprovalPolicy
  return fail(path, `expected one of ${APPROVAL_POLICIES.join(', ')}; got ${JSON.stringify(value) ?? 'undefined'}`)
}

/** Profile keys a document may carry. */
const PROFILE_KEYS = ['sandbox', 'approval'] as const

/**
 * Validate an untrusted rules document (typically `yaml.load` output).
 *
 * Loud by design: an unknown top-level key, a misspelled decision, or an
 * uncompilable regex throws {@link RbacConfigError} naming its location,
 * because a security policy that silently ignores a rule is worse than one
 * that refuses to boot.
 *
 * @param raw - parsed YAML (or any untrusted value).
 * @returns the validated document.
 */
export function parseRulesDocument(raw: unknown): RbacRules {
  if (raw === null || raw === undefined) {
    return { defaultDecision: 'deny', roles: {}, sessions: {}, roleProfiles: {} }
  }
  if (!isRecord(raw)) return fail('(root)', 'expected a mapping with roles / sessions / defaultDecision')

  for (const key of Object.keys(raw)) {
    if (!(DOCUMENT_KEYS as readonly string[]).includes(key)) {
      fail(`(root).${key}`, `unknown key; expected one of ${DOCUMENT_KEYS.join(', ')}`)
    }
  }

  const defaultDecision = raw.defaultDecision === undefined
    ? 'deny'
    : readDecision(raw.defaultDecision, 'defaultDecision')

  const roles: Record<string, Rule[]> = {}
  const roleDescriptions: Record<string, string> = {}
  if (raw.roles !== undefined) {
    if (!isRecord(raw.roles)) fail('roles', 'expected a mapping of role name to a rule list')
    for (const [name, entry] of Object.entries(raw.roles)) {
      // Two accepted shapes, both backward compatible:
      //   viewer: [ {tool, decision}, ... ]
      //   operator: { description: 运维人员, rules: [ ... ] }
      // The second exists so a UI can name a role without a second config file.
      if (Array.isArray(entry)) {
        roles[name] = entry.map((rule, index) => readRule(rule, `roles.${name}[${index}]`))
        continue
      }
      if (!isRecord(entry)) fail(`roles.${name}`, 'expected a list of rules or { description, rules }')
      for (const key of Object.keys(entry)) {
        if (!(ROLE_KEYS as readonly string[]).includes(key)) {
          fail(`roles.${name}.${key}`, `unknown key; expected one of ${ROLE_KEYS.join(', ')}`)
        }
      }
      if (entry.rules === undefined) fail(`roles.${name}.rules`, 'is required when a role is written as a mapping')
      if (!Array.isArray(entry.rules)) fail(`roles.${name}.rules`, 'expected a list of rules')
      roles[name] = entry.rules.map((rule, index) => readRule(rule, `roles.${name}.rules[${index}]`))
      if (entry.description !== undefined) {
        roleDescriptions[name] = requireString(entry.description, `roles.${name}.description`)
      }
    }
  }

  const sessions: Record<string, string> = {}
  if (raw.sessions !== undefined) {
    if (!isRecord(raw.sessions)) fail('sessions', 'expected a mapping of Session id to role name')
    for (const [sessionId, role] of Object.entries(raw.sessions)) {
      sessions[sessionId] = requireString(role, `sessions.${sessionId}`)
    }
  }

  const roleProfiles: Record<string, RoleProfile> = {}
  if (raw.roleProfiles !== undefined) {
    if (!isRecord(raw.roleProfiles)) fail('roleProfiles', 'expected a mapping of role name to { sandbox, approval }')
    for (const [role, value] of Object.entries(raw.roleProfiles)) {
      if (roles[role] === undefined) {
        fail(`roleProfiles.${role}`, 'role is not defined under roles; declare the role before its profile')
      }
      if (!isRecord(value)) fail(`roleProfiles.${role}`, 'expected a mapping with sandbox and approval')
      for (const key of Object.keys(value)) {
        if (!(PROFILE_KEYS as readonly string[]).includes(key)) {
          fail(`roleProfiles.${role}.${key}`, `unknown key; expected one of ${PROFILE_KEYS.join(', ')}`)
        }
      }
      if (value.sandbox === undefined) fail(`roleProfiles.${role}.sandbox`, 'is required')
      if (value.approval === undefined) fail(`roleProfiles.${role}.approval`, 'is required')
      roleProfiles[role] = {
        sandbox: readSandbox(value.sandbox, `roleProfiles.${role}.sandbox`),
        approval: readApproval(value.approval, `roleProfiles.${role}.approval`),
      }
    }
  }

  return {
    defaultDecision,
    roles,
    sessions,
    roleProfiles,
    ...Object.keys(roleDescriptions).length === 0 ? {} : { roleDescriptions },
  }
}

/**
 * Enforce the escalation invariant: `danger-full-access` may only be granted to
 * an explicitly allow-listed role.
 *
 * Checking this at load (rather than at call time) means an over-broad profile
 * is a configuration error the operator sees immediately, not a silent
 * privilege escalation the first time somebody triggers that role.
 *
 * @param rules - validated document.
 * @param allowedRoles - roles permitted to run unconfined.
 * @throws RbacConfigError naming the offending role and field.
 */
export function assertEscalationProfiles(rules: RbacRules, allowedRoles: readonly string[]): void {
  const allowed = new Set(allowedRoles)
  for (const [role, profile] of Object.entries(rules.roleProfiles)) {
    if (profile.sandbox !== 'danger-full-access') continue
    if (allowed.has(role)) continue
    throw new RbacConfigError(
      `roleProfiles.${role}.sandbox: "danger-full-access" is only allowed for ${
        [...allowed].join(', ') || '(no role: dangerFullAccessRoles is empty)'
      }`,
    )
  }
}

/**
 * Resolve the role of one Session: an exact id mapping first, then the `*`
 * fallback.
 * @param rules - validated document.
 * @param sessionId - the calling Agent's Session id, absent for agentless calls.
 * @returns the role name, or undefined when the document assigns none.
 */
export function resolveRole(rules: RbacRules, sessionId: string | undefined): string | undefined {
  if (sessionId !== undefined) {
    const exact = rules.sessions[sessionId]
    if (exact !== undefined) return exact
  }
  return rules.sessions['*']
}

/** Whether one rule applies to this call. All declared conditions must hold. */
function ruleMatches(rule: Rule, toolName: string, args: unknown): boolean {
  if (!matchTool(rule.tool, toolName)) return false

  if (rule.command !== undefined) {
    const command = isRecord(args) ? args.command : undefined
    // A command rule that has no command to inspect abstains instead of guessing.
    if (typeof command !== 'string') return false
    if (!commandPattern(rule.command).test(command)) return false
  }

  if (rule.paths !== undefined) {
    const candidates = extractPaths(args)
    if (candidates.length === 0) return false
    const hit = rule.paths.some(glob => candidates.some(candidate => matchPath(glob, candidate)))
    if (!hit) return false
  }

  return true
}

/** Build a decision without accidentally materializing `undefined` optional fields. */
function decisionOf(kind: DecisionKind, fields: {
  role?: string
  reason?: string
  code?: string
  rule?: number
  displayReason?: LocalizedText
} = {}): Decision {
  return {
    kind,
    ...fields.role === undefined ? {} : { role: fields.role },
    ...fields.reason === undefined ? {} : { reason: fields.reason },
    ...fields.code === undefined ? {} : { code: fields.code },
    ...fields.rule === undefined ? {} : { rule: fields.rule },
    ...fields.displayReason === undefined ? {} : { displayReason: fields.displayReason },
  }
}

/**
 * Evaluate one call against the rules.
 *
 * Precedence is deliberately simple and auditable: the role's rules are tried
 * in document order and the **first match wins**; nothing merges `deny` over
 * `ask` over `allow`. With no match the role falls back to `defaultDecision`.
 *
 * Fail-closed exceptions to that simplicity:
 * - a Session mapped to a role that the document does not define is denied
 *   (`RBAC_UNKNOWN_ROLE`), because the mapping is a broken configuration;
 * - a Session with no role at all follows `defaultDecision` (the documented
 *   way to run a permissive deployment).
 *
 * @param rules - validated document.
 * @param input - role, tool name, and parsed arguments.
 * @returns the decision; never throws.
 */
export function decide(rules: RbacRules, input: DecideInput): Decision {
  const { role, toolName, args } = input

  if (role === undefined) {
    return rules.defaultDecision === 'allow'
      ? decisionOf('allow')
      : decisionOf(rules.defaultDecision, {
        reason: `no role assigned to this Session; defaultDecision=${rules.defaultDecision}`,
        ...rules.defaultDecision === 'deny' ? { code: RBAC_DENIED } : {},
      })
  }

  const rulesOfRole = rules.roles[role]
  if (rulesOfRole === undefined) {
    return decisionOf('deny', {
      role,
      code: RBAC_UNKNOWN_ROLE,
      reason: `role "${role}" is not defined in the rules document`,
    })
  }

  for (let index = 0; index < rulesOfRole.length; index += 1) {
    const rule = rulesOfRole[index]
    if (rule === undefined) continue
    if (!ruleMatches(rule, toolName, args)) continue

    if (rule.decision === 'allow') {
      return decisionOf('allow', { role, rule: index, ...rule.reason === undefined ? {} : { reason: rule.reason } })
    }
    if (rule.decision === 'ask') {
      return decisionOf('ask', {
        role,
        rule: index,
        reason: rule.reason ?? `rbac-guard rule #${index} requires human approval for ${toolName}`,
        ...rule.displayReason === undefined ? {} : { displayReason: rule.displayReason },
      })
    }
    return decisionOf('deny', {
      role,
      rule: index,
      code: RBAC_DENIED,
      reason: rule.reason ?? `rbac-guard rule #${index} denies ${toolName}`,
    })
  }

  return rules.defaultDecision === 'allow'
    ? decisionOf('allow', { role })
    : decisionOf(rules.defaultDecision, {
      role,
      reason: `no rule of role "${role}" matched ${toolName}; defaultDecision=${rules.defaultDecision}`,
      ...rules.defaultDecision === 'deny' ? { code: RBAC_DENIED } : {},
    })
}
