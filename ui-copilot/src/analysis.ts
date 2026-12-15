/**
 * Reading a policy document for the things it *says* but never does.
 *
 * M8 could tell you the document was dangerous (default allow, a role with a
 * master key). This module answers a different question: **which rules can never
 * fire?** A rule behind a rule that already matches everything is a decoration —
 * it reassures the person who wrote it and does nothing at all. That is exactly
 * the kind of "silent anomaly" a screen full of green checkmarks hides.
 *
 * The rules of the reading, kept deliberately conservative:
 *
 * 1. **First match wins** (`rbac-guard`'s own semantics), so a later rule is dead
 *    only when an earlier rule matches everything it could.
 * 2. **A rule with `paths` or `command` does not cover a later rule**, because it
 *    only matches some calls; the later rule still fires for the rest.
 * 3. **No guessing about tool names.** Whether `grep` exists is the registry's
 *    business, not this module's, so an unknown tool is not a finding.
 *
 * @module dsh-plugin-ui-copilot/analysis
 */

import { covers } from './plan.js'
import type { RbacRulesFace, RuleFace } from './plan.js'

/** One rule that can never fire, and why. */
export type Finding =
  | {
    /** An earlier rule matches every call this one would have matched. */
    readonly code: 'shadowed-rule'
    readonly role: string
    readonly index: number
    /** Index of the earlier rule that covers it. */
    readonly byIndex: number
    readonly tool: string
  }
  | {
    /** The same rule as an earlier one, byte for byte (by its five fields). */
    readonly code: 'duplicate-rule'
    readonly role: string
    readonly index: number
    /** Index of the earlier copy. */
    readonly ofIndex: number
    readonly tool: string
  }
  | {
    /** A role declared with no rules at all: everything it does comes from the default. */
    readonly code: 'empty-role'
    readonly role: string
  }

/** A rule only counts as a blanket when it narrows nothing. */
function isBlanket(rule: RuleFace): boolean {
  return (rule.paths === undefined || rule.paths.length === 0) && rule.command === undefined
}

/** Two rules that the engine cannot tell apart. */
function sameRule(a: RuleFace, b: RuleFace): boolean {
  return a.tool === b.tool
    && a.decision === b.decision
    && a.command === b.command
    && (a.paths ?? []).join('\u0000') === (b.paths ?? []).join('\u0000')
}

/**
 * Every rule in the document that cannot fire.
 *
 * @param rules - the active document.
 * @returns findings in document order; empty when everything can fire.
 */
export function findingsOf(rules: RbacRulesFace): Finding[] {
  const findings: Finding[] = []

  for (const [role, list] of Object.entries(rules.roles ?? {})) {
    if (list.length === 0) {
      findings.push({ code: 'empty-role', role })
      continue
    }

    for (let index = 0; index < list.length; index += 1) {
      const rule = list[index] as RuleFace

      // A copy of an earlier rule can never add anything, even a different decision.
      const twin = list.findIndex((earlier, at) => at < index && sameRule(earlier, rule))
      if (twin !== -1) {
        findings.push({ code: 'duplicate-rule', role, index, ofIndex: twin, tool: rule.tool })
        continue
      }

      // A blanket earlier rule swallows everything behind it.
      const cover = list.findIndex((earlier, at) => at < index && isBlanket(earlier) && covers(earlier.tool, rule.tool))
      if (cover !== -1) {
        findings.push({ code: 'shadowed-rule', role, index, byIndex: cover, tool: rule.tool })
      }
    }
  }

  return findings
}

/**
 * The findings that make a document *misleading* rather than dangerous.
 *
 * `empty-role` is left out on purpose: a role with no rules is unusual but honest —
 * it says "everything goes through the default", which is true and visible. A shadowed
 * rule is the opposite: it looks like a restriction and is not one.
 * @param rules - the active document.
 * @returns the dead-rule findings, in document order.
 */
export function deadRules(rules: RbacRulesFace): Finding[] {
  return findingsOf(rules).filter(finding => finding.code !== 'empty-role')
}
