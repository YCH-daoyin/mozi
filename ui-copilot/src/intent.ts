/**
 * What the model is allowed to say.
 *
 * The model never emits YAML. It emits one of a small, closed set of intents; a
 * deterministic compiler turns that into a policy patch. A hallucination can
 * therefore produce a rejected intent, never an ACL.
 *
 * @module dsh-plugin-ui-copilot/intent
 */

import { z } from 'zod'

/**
 * Intent actions this version understands.
 *
 * Anything outside this list is answered with "I can only change permissions in
 * this version" — the exact wording matters, because a model that is told "you
 * cannot do X" tends to invent a workaround.
 */
export const INTENT_ACTIONS = [
  'rbac.add-deny-rule',
  'rbac.add-ask-rule',
  // Changing an existing rule is a different edit from adding one: the plan needs
  // `from` to prove it is rewriting what the user meant, and several rules can
  // match, which is what produces a pick-one list.
  'rbac.set-rule-decision',
  'rbac.remove-rule',
  'rbac.set-default-decision',
  'rbac.add-role',
  'rbac.remove-role',
  'unsupported',
] as const

/**
 * Empty string / null → undefined, applied **before** validation.
 *
 * Real replies used both encodings for "not applicable": `null` for
 * `defaultDecision`, `""` for `role`. A transform runs after the inner schema, so
 * `""` failed `min(1)` before it could be normalised — `preprocess` is the fix.
 */
const absent = <T extends z.ZodTypeAny>(inner: T) =>
  z.preprocess(value => (value === '' || value === null ? undefined : value), inner.optional())

/** Optional list: `null` / `""` mean "no tools". */
const toolList = z.preprocess(
  value => (value === '' || value === null ? undefined : value),
  z.array(z.string().min(1).max(64)).max(16).default([]),
)

/** Optional text: `null` / `""` mean "no reason given". */
const optionalText = z.preprocess(
  value => (value === '' || value === null ? undefined : value),
  z.string().max(200).default(''),
)

/** Optional confidence: `null` / `""` fall back to the neutral 0.5. */
const optionalConfidence = z.preprocess(
  value => (value === '' || value === null ? undefined : value),
  z.number().min(0).max(1).default(0.5),
)

/**
 * One parsed intent.
 *
 * The action allowlist stays strict; only "absent" encodings are normalised.
 */
export const intentSchema = z.object({
  action: z.enum(INTENT_ACTIONS),
  /** Target role name; required unless the action is global or unsupported. */
  role: absent(z.string().min(1).max(64)),
  /** Tool names the rule applies to. */
  tools: toolList,
  /** For `rbac.set-default-decision`. */
  defaultDecision: absent(z.enum(['allow', 'deny'])),
  /** For `rbac.set-rule-decision`: what the rule says now, and what it should say. */
  from: absent(z.enum(['allow', 'ask', 'deny'])),
  to: absent(z.enum(['allow', 'ask', 'deny'])),
  /** Why the model thinks this is what the user wants; shown to the user. */
  reason: optionalText,
  /** 0–1; below 0.7 the UI must ask for confirmation rather than assume. */
  confidence: optionalConfidence,
})

/** A parsed intent. */
export type Intent = z.infer<typeof intentSchema>

/** Outcome of reading a model reply. */
export type ParseOutcome =
  | { readonly ok: true; readonly intent: Intent; readonly raw: string }
  | { readonly ok: false; readonly reason: string; readonly raw: string }

/**
 * Extract the first JSON object from a model reply.
 *
 * Models wrap JSON in fences or prose even when told not to; we take the widest
 * balanced `{…}` span and let zod decide whether it is usable.
 * @param text - raw model output.
 * @returns the candidate JSON text, or undefined.
 */
function extractJson(text: string): string | undefined {
  const start = text.indexOf('{')
  if (start === -1) return undefined
  let depth = 0
  let inString = false
  let escaped = false
  for (let index = start; index < text.length; index += 1) {
    const char = text[index]
    if (inString) {
      if (escaped) escaped = false
      else if (char === '\\') escaped = true
      else if (char === '"') inString = false
      continue
    }
    if (char === '"') { inString = true; continue }
    if (char === '{') depth += 1
    else if (char === '}') {
      depth -= 1
      if (depth === 0) return text.slice(start, index + 1)
    }
  }
  return undefined
}

/**
 * Parse and validate a model reply.
 * @param text - raw model output.
 * @returns the intent, or the reason it is unusable (never throws).
 */
export function parseIntent(text: string): ParseOutcome {
  const candidate = extractJson(text)
  if (candidate === undefined) {
    return { ok: false, reason: 'no JSON object in reply', raw: text }
  }
  let value: unknown
  try {
    value = JSON.parse(candidate)
  } catch (error) {
    return { ok: false, reason: `invalid JSON: ${String(error).slice(0, 120)}`, raw: text }
  }
  const parsed = intentSchema.safeParse(value)
  if (!parsed.success) {
    const issue = parsed.error.issues[0]
    return {
      ok: false,
      reason: `schema: ${issue?.path.join('.') ?? '?'} — ${issue?.message ?? 'invalid'}`,
      raw: text,
    }
  }
  return { ok: true, intent: parsed.data, raw: text }
}

/** The system prompt. Kept next to the schema so the two cannot drift. */
export const SYSTEM_PROMPT = [
  '你是 DSH 安全管控套件的配置助手。用户会用中文或英文描述想要的权限变更。',
  '你只能输出一个 JSON 对象，不要输出任何解释、Markdown 或代码围栏。',
  'JSON 字段：',
  '  action: 只能是 "rbac.add-deny-rule" | "rbac.add-ask-rule" | "rbac.set-rule-decision" | "rbac.remove-rule" | "rbac.set-default-decision" | "rbac.add-role" | "rbac.remove-role" | "unsupported"',
  '  role: 角色名（add-role 时为要新建的角色名）',
  '  tools: 工具名数组，如 ["bash","shell"]；非工具类动作为 []',
  '  defaultDecision: 仅 set-default-decision 使用，取值 "allow" 或 "deny"',
  '  from / to: 仅 set-rule-decision 使用。from 是这条规矩现在的结论（allow/ask/deny），to 是你要改成什么',
  '  （当用户说"把某条改成…"并且该工具已有规矩时，用 set-rule-decision，不要用 add-*-rule 硬加一条）',
  '  reason: 一句话说明你的理解（≤200 字）',
  '  confidence: 0 到 1 的数字；不确定就低于 0.7',
  '规则：',
  '1) 用户意图超出上述能力时，action 用 "unsupported"，reason 说明你能做什么。',
  '2) 不要编造角色名或工具名；用户没说的就不要加。',
  '3) 不需要考虑 YAML 语法——那是宿主的事。',
].join('\n')
