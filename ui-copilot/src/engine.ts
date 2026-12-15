/**
 * The intent pipeline as a pure decision function.
 *
 * HTTP handling lives in `index.ts`; this module owns **what each failure means**
 * so every path can be tested without a socket. The contract is deliberately
 * boring: one status code per situation, and a stable `code` the UI can map to
 * wording without parsing prose.
 *
 * | Situation | Status | code | UI behaviour |
 * |---|---|---|---|
 * | empty/oversized utterance | 400 | `utterance-required` | keep the input, show a hint |
 * | model exceeded the budget | 504 | `model-timeout` | "超时了，重试？" button |
 * | client disconnected | 499 | `client-cancelled` | nothing (socket is gone) |
 * | model returned nothing | 422 | `empty-reply` | "助手没给出结果，重试" |
 * | reply is not JSON | 422 | `intent-invalid` | show raw reply in a details toggle |
 * | JSON valid, action not allowed | 422 | `action-not-allowed` | "我只会改权限" |
 * | provider/network failure | 502 | `model-unavailable` | "助手暂不可用" |
 *
 * @module dsh-plugin-ui-copilot/engine
 */

import { INTENT_ACTIONS, parseIntent } from './intent.js'
import type { Intent } from './intent.js'

/** What the model call needs from the caller. */
export interface CompleteInput {
  readonly utterance: string
  readonly panelId?: string | undefined
  /**
   * Facts about the deployment the model needs to name things correctly: the
   * existing role ids with their business names, and the tools in use.
   *
   * Without it the model invents identifiers from the user's wording (「运维」
   * instead of `operator`) and every plan is refused as an unknown role.
   */
  readonly context?: string | undefined
}

/** Everything the pipeline needs besides the utterance. */
export interface EngineDeps {
  /** Call the model; must honour `signal`. */
  readonly complete: (input: CompleteInput, signal: AbortSignal) => Promise<string>
  /** Budget for one call. */
  readonly timeoutMs: number
  /** Environment facts passed through to the model call. */
  readonly context?: string | undefined
  /** Cancellation from the caller (request closed / user pressed stop). */
  readonly signal?: AbortSignal | undefined
}

/** One HTTP-shaped outcome. */
export interface EngineResult {
  readonly status: number
  readonly body: Record<string, unknown>
}

/** Longest utterance accepted; longer ones are a paste accident, not an intent. */
const MAX_UTTERANCE = 500

/** Rejection helper. */
function failure(status: number, code: string, detail?: string, raw?: string): EngineResult {
  return {
    status,
    body: {
      ok: false,
      error: code,
      ...detail === undefined ? {} : { detail },
      ...raw === undefined ? {} : { raw: raw.slice(0, 500) },
    },
  }
}

/**
 * Tell "the action is unknown" apart from "the JSON is broken": the first is a
 * policy answer the UI can explain, the second is a model failure.
 * @param raw - the model's reply.
 * @returns true when the reply is JSON with a disallowed action.
 */
function hasDisallowedAction(raw: string): boolean {
  try {
    const start = raw.indexOf('{')
    const end = raw.lastIndexOf('}')
    if (start === -1 || end <= start) return false
    const value = JSON.parse(raw.slice(start, end + 1)) as { action?: unknown }
    return typeof value.action === 'string'
      && !(INTENT_ACTIONS as readonly string[]).includes(value.action)
  } catch {
    return false
  }
}

/** Timeout wrapper that also honours an external abort. */
async function withDeadline<T>(
  run: (signal: AbortSignal) => Promise<T>,
  timeoutMs: number,
  outside: AbortSignal | undefined,
): Promise<{ kind: 'ok'; value: T } | { kind: 'timeout' } | { kind: 'cancelled' }> {
  if (outside !== undefined && outside.aborted) return { kind: 'cancelled' }
  const controller = new AbortController()
  let timedOut = false
  const timer = setTimeout(() => { timedOut = true; controller.abort() }, timeoutMs)
  const onOutside = (): void => controller.abort()
  outside?.addEventListener('abort', onOutside, { once: true })
  try {
    const value = await run(controller.signal)
    return { kind: 'ok', value }
  } catch (error) {
    if (outside !== undefined && outside.aborted) return { kind: 'cancelled' }
    if (timedOut) return { kind: 'timeout' }
    throw error
  } finally {
    clearTimeout(timer)
    outside?.removeEventListener('abort', onOutside)
  }
}

/**
 * Run one utterance through the pipeline.
 * @param utterance - raw user text.
 * @param deps - model call, budget, cancellation.
 * @param panelId - current UI panel, passed to the model as context.
 * @returns the HTTP-shaped result; never throws.
 */
export async function runIntent(
  utterance: string,
  deps: EngineDeps,
  panelId?: string,
): Promise<EngineResult> {
  const text = utterance.trim()
  if (text === '' || text.length > MAX_UTTERANCE) {
    return failure(400, 'utterance-required', `1..${MAX_UTTERANCE} characters`)
  }

  let raw: string
  try {
    const outcome = await withDeadline(
      signal => deps.complete({ utterance: text, panelId, context: deps.context }, signal),
      deps.timeoutMs,
      deps.signal,
    )
    if (outcome.kind === 'cancelled') return failure(499, 'client-cancelled')
    if (outcome.kind === 'timeout') return failure(504, 'model-timeout', `${deps.timeoutMs} ms`)
    // An aborted stream usually ends with an empty reply rather than an error:
    // the provider closes the frame cleanly. Check cancellation **before** the
    // empty-reply branch, or a user pressing stop looks like a model failure.
    if (deps.signal !== undefined && deps.signal.aborted) return failure(499, 'client-cancelled')
    raw = outcome.value
  } catch (error) {
    return failure(502, 'model-unavailable', String(error).slice(0, 200))
  }

  if (raw.trim() === '') return failure(422, 'empty-reply')

  const parsed = parseIntent(raw)
  if (!parsed.ok) {
    const code = hasDisallowedAction(raw) ? 'action-not-allowed' : 'intent-invalid'
    return failure(422, code, parsed.reason, raw)
  }

  const intent: Intent = parsed.intent
  return { status: 200, body: { ok: true, intent } }
}
