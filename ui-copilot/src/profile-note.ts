/**
 * Recording *where a number came from*, inside the profile patch itself.
 *
 * `totalLimit` ships as `!!js Number(process.env.DSH_TENANT_TOKENS ?? 0)`. Once a
 * user changes it from the UI, the value has to become a literal — otherwise the
 * change reverts on the next start — but the expression it replaced is exactly
 * what an auditor needs to know. `config-editor` preserves comments *outside*
 * replaced values and cannot attach one *to* the value it writes, so the note is
 * added afterwards, by this module, under two rules:
 *
 * - **Only the one line is touched.** No YAML round-trip of the whole document,
 *   because a re-serialisation would drop comments the user wrote by hand.
 * - **The value is verified before and after.** If the line no longer holds the
 *   number we just wrote, nothing is changed and the caller reports "not
 *   annotated" rather than fabricating provenance for a value we do not own.
 *
 * @module dsh-plugin-ui-copilot/profile-note
 */

/** Where a value sits, and what it used to be. */
export interface LimitSource {
  /** Raw source after `totalLimit:` (e.g. `!!js Number(process.env.X ?? 0)`). */
  readonly source: string
  /** Indentation of the `totalLimit` line, reused so the note lines up. */
  readonly indent: string
}

/** Strip a trailing `# comment`, leaving the scalar source. */
function stripComment(value: string): string {
  const hash = value.indexOf(' #')
  return (hash === -1 ? value : value.slice(0, hash)).trim()
}

/**
 * Find the row for `entryId` and the line span of its `config` block.
 * @param lines - document lines.
 * @param entryId - profile entry id to locate.
 * @returns start/end line indexes (inclusive start, exclusive end) or undefined.
 */
function rowSpan(lines: readonly string[], entryId: string): { start: number; end: number } | undefined {
  const matches: number[] = []
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index] as string
    const row = /^(\s*)-\s+(.*)$/.exec(line)
    if (row === null) continue
    const head = row[2] as string
    const id = /(?:^|\s)id:\s*['"]?([^'"\s]+)['"]?/.exec(head)
    if (id === null || id[1] !== entryId) continue
    matches.push(index)
  }
  // Ambiguous (a nested `insert` row of the same id) → refuse instead of guessing.
  if (matches.length !== 1) return undefined
  const start = matches[0] as number
  const indent = /^(\s*)/.exec(lines[start] as string)?.[1]?.length ?? 0
  let end = start + 1
  while (end < lines.length) {
    const line = lines[end] as string
    if (line.trim() === '') { end += 1; continue }
    const lineIndent = /^(\s*)/.exec(line)?.[1]?.length ?? 0
    if (lineIndent <= indent) break
    end += 1
  }
  return { start, end }
}

/**
 * Read the expression a `totalLimit` line currently holds.
 * @param text - the profile patch as written.
 * @param entryId - entry whose row to inspect.
 * @returns the raw source and indent, or undefined when the value is already a
 * literal (nothing to record) or the row cannot be located unambiguously.
 */
export function findLimitSource(text: string, entryId: string): LimitSource | undefined {
  const lines = text.split(/\r?\n/)
  const span = rowSpan(lines, entryId)
  if (span === undefined) return undefined
  for (let index = span.start; index < span.end; index += 1) {
    const line = lines[index] as string
    const total = /^(\s*)totalLimit:\s*(.*)$/.exec(line)
    if (total === null) continue
    const source = stripComment(total[2] as string)
    // A literal means a previous override already replaced the expression; the
    // provenance worth keeping is the expression, not "25000".
    if (!source.startsWith('!!js')) return undefined
    return { source, indent: total[1] as string }
  }
  return undefined
}

/** Build the replacement line. */
function noteLine(indent: string, total: number, original: string, envValue: string | undefined): string {
  return `${indent}totalLimit: ${total}   # was: ${original}, env at override: ${envValue ?? '(unset)'}`
}

/**
 * Rewrite one `totalLimit` line so it keeps the expression it replaced.
 *
 * Only called after the value was written by config-editor, and only applies
 * when the line still holds exactly that number.
 * @param text - the profile patch as written.
 * @param entryId - entry whose row to annotate.
 * @param note - the new value, the expression it replaced, and the env at the time.
 * @returns the annotated document, or undefined when the file is not ours to touch.
 */
export function annotateLimit(
  text: string,
  entryId: string,
  note: { readonly total: number; readonly original: string; readonly envValue: string | undefined },
): string | undefined {
  const eol = text.includes('\r\n') ? '\r\n' : '\n'
  const lines = text.split(/\r?\n/)
  const span = rowSpan(lines, entryId)
  if (span === undefined) return undefined

  let hit = -1
  let indent = ''
  for (let index = span.start; index < span.end; index += 1) {
    const total = /^(\s*)totalLimit:\s*(.*)$/.exec(lines[index] as string)
    if (total === null) continue
    // More than one `totalLimit` in the same row is a document we do not model.
    if (hit !== -1) return undefined
    hit = index
    indent = total[1] as string
    const current = Number(stripComment(total[2] as string))
    if (!Number.isFinite(current) || current !== note.total) return undefined
  }
  if (hit === -1) return undefined

  const replacement = noteLine(indent, note.total, note.original, note.envValue)
  if ((lines[hit] as string) === replacement) return text
  lines[hit] = replacement
  return lines.join(eol)
}
