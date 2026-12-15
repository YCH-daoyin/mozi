/**
 * Filesystem side of rbac-guard: read the repository-managed rules document
 * (`.dsh/rbac.yaml`) and hand its parsed content to the pure engine.
 *
 * Kept apart from `rules.ts` so the policy logic stays testable without a
 * filesystem, and apart from `index.ts` so the plugin owns only wiring.
 *
 * @module dsh-plugin-rbac-guard/load
 */

import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { load as parseYaml } from 'js-yaml'

import { parseRulesDocument, RbacConfigError } from './rules.js'
import type { RbacRules } from './rules.js'

/** A rules document together with the absolute path it came from. */
export interface LoadedRules {
  readonly rules: RbacRules
  /** Absolute path, reported at mount so an operator can confirm what loaded. */
  readonly path: string
}

/**
 * Read and validate one rules file.
 *
 * Every failure mode is a {@link RbacConfigError} — missing file, unreadable
 * file, malformed YAML, or a document the schema rejects — because a guard that
 * boots with no policy is worse than one that refuses to start.
 *
 * @param filePath - path to the YAML document; relative paths resolve against `process.cwd()`.
 * @returns validated rules plus their absolute path.
 */
export function loadRulesFile(filePath: string): LoadedRules {
  const absolute = resolve(filePath)

  let text: string
  try {
    text = readFileSync(absolute, 'utf8')
  } catch (error) {
    throw new RbacConfigError(`cannot read rules file ${absolute}: ${String(error)}`, { cause: error })
  }

  let parsed: unknown
  try {
    parsed = parseYaml(text)
  } catch (error) {
    throw new RbacConfigError(`invalid YAML in ${absolute}: ${String(error)}`, { cause: error })
  }

  return { rules: parseRulesDocument(parsed), path: absolute }
}
