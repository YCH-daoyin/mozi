/**
 * Human-facing prompt text for an `ask` decision.
 *
 * Two things are deliberately separate:
 *
 * - **`reason`** is the audit text: it goes into `approval/asked` and the tool
 *   audit log, verbatim, in whatever language the policy author wrote.
 * - **`displayReason`** is presentation only: localized, friendly, shown in the
 *   approval dialog, never persisted.
 *
 * A policy rule may supply its own localized text; otherwise the configured
 * template fills `{tool}` and `{operation}`. The operation is a short, concrete
 * excerpt (the shell command, the target path) so the human sees *what* would
 * run, not just which tool was called.
 *
 * @module dsh-plugin-rbac-guard/prompt
 */

import type { ToolExecution } from '@deepseek-ai/dsh-tools'

import type { LocalizedText } from './rules.js'

/** Maximum characters of a command or path shown in the dialog. */
const OPERATION_LIMIT = 160

/** Template text per locale; `en` is the fallback. */
export interface PromptTemplates {
  readonly en: string
  readonly zh: string
}

/** Default wording: names the concrete operation, then asks. */
export const DEFAULT_PROMPT: PromptTemplates = {
  en: 'High-risk operation detected: {operation} (tool: {tool}). Allow this execution?',
  zh: '检测到高危操作：{operation}（工具：{tool}），是否允许本次执行？',
}

/** Whether a value is a plain mapping (not an array, not null). */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** Shorten one value for the dialog, marking that it was cut. */
function clip(text: string): string {
  const single = text.replace(/\s+/g, ' ').trim()
  return single.length <= OPERATION_LIMIT ? single : `${single.slice(0, OPERATION_LIMIT)}…`
}

/**
 * Describe what the call would actually do, in one short phrase.
 *
 * Reads only the fields a human needs to judge the action — never the whole
 * argument object, which may hold secrets.
 *
 * @param exec - the pending call.
 * @returns the shell command, the target path(s), or the tool name as fallback.
 */
export function describeOperation(exec: Readonly<ToolExecution>): string {
  const args = exec.arguments
  if (isRecord(args)) {
    const command = args.command
    if (typeof command === 'string' && command.trim() !== '') return clip(command)

    const path = args.path ?? args.file_path ?? args.filePath
    if (typeof path === 'string' && path.trim() !== '') return clip(path)

    const paths = args.paths
    if (Array.isArray(paths) && paths.length > 0) {
      const listed = paths.filter((item): item is string => typeof item === 'string' && item.trim() !== '')
      if (listed.length > 0) return clip(listed.join(', '))
    }
  }
  return exec.name
}

/**
 * Fill a template without throwing on an unknown placeholder style.
 * @param template - text containing `{tool}` and/or `{operation}`.
 * @param tool - tool name.
 * @param operation - concrete operation description.
 * @returns the substituted text.
 */
function fill(template: string, tool: string, operation: string): string {
  return template
    .replaceAll('{tool}', tool)
    .replaceAll('{operation}', operation)
}

/**
 * Build the localized prompt for one `ask` decision.
 *
 * @param templates - configured wording; `en` and `zh` both required.
 * @param ruleText - rule-level override, used verbatim when present.
 * @param tool - tool name.
 * @param operation - {@link describeOperation} result.
 * @returns text for the approval dialog, with `en` always present.
 */
export function buildDisplayReason(
  templates: PromptTemplates,
  ruleText: LocalizedText | undefined,
  tool: string,
  operation: string,
): LocalizedText {
  if (ruleText !== undefined) return ruleText
  return {
    en: fill(templates.en, tool, operation),
    zh: fill(templates.zh, tool, operation),
  }
}
