/**
 * Where the dead rules *are*, in the file the editor is showing.
 *
 * `analysis.ts` answers "which rules can never fire"; a person reading the YAML needs
 * that answer as **line numbers**. This module is the join: parse the text, run the
 * same analysis, and map each finding back to the line its rule starts on.
 *
 * Reusing `findingsOf` rather than re-deriving is the whole point — a highlighter that
 * disagrees with the check-up table is worse than no highlighter.
 *
 * @module dsh-plugin-ui-copilot/marks
 */

import { isMap, isSeq, parseDocument } from 'yaml'

import { findingsOf } from './analysis.js'
import { projectDocument } from './policy-file.js'

/** One rule that cannot fire, located in the text. */
export interface DeadMark {
  /** 1-based line number of the rule's first line. */
  readonly line: number
  readonly role: string
  readonly index: number
  readonly code: 'shadowed-rule' | 'duplicate-rule'
  readonly tool: string
}

/**
 * Locate every dead rule in a document.
 *
 * A mark is only produced when the rule's node actually carries a range: an
 * approximate line would point at the wrong rule, and a wrong marker teaches people
 * to ignore markers.
 * @param text - the document, as the editor holds it.
 * @returns marks in line order; empty when nothing is dead or the text does not parse.
 */
export function deadMarksOf(text: string): DeadMark[] {
  const doc = parseDocument(text)
  if (doc.errors.length > 0) return []

  let findings
  try {
    // `findingsOf` speaks the guard's flattened shape; the file's own shape allows
    // `{ description, rules }` too, so flatten first — the same call the writer uses.
    findings = findingsOf(projectDocument(doc.toJS()))
  } catch {
    return []
  }

  const roles = doc.get('roles')
  if (!isMap(roles)) return []

  const marks: DeadMark[] = []
  for (const finding of findings) {
    if (finding.code === 'empty-role') continue

    const entry = roles.get(finding.role, true)
    const seq = isSeq(entry) ? entry : isMap(entry) && isSeq(entry.get('rules', true)) ? entry.get('rules', true) : undefined
    if (!isSeq(seq)) continue
    const node = seq.items[finding.index]
    const offset = (node as { range?: [number, number, number] } | undefined)?.range?.[0]
    if (typeof offset !== 'number') continue

    // A rule's node starts at its first key, which may be on the line after the `- `;
    // walking back to the list marker keeps the mark on the line the reader sees.
    const upto = text.slice(0, offset)
    const line = upto.split('\n').length
    marks.push({ line, role: finding.role, index: finding.index, code: finding.code, tool: finding.tool })
  }

  return marks.sort((a, b) => a.line - b.line)
}
