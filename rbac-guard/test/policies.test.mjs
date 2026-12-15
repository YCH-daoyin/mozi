/**
 * CI guard for the policy repository: every shipped YAML under `policies/` and
 * `rbac-guard/examples/` must parse and validate with the same engine the
 * running guard uses.
 *
 * Wired into `npm test`, so a broken template fails CI instead of failing at a
 * customer deployment. Standalone CI can call the same check with
 * `node --test test/policies.test.mjs`.
 */

import assert from 'node:assert/strict'
import { readdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'

import { loadRulesFile } from '../lib/load.js'
import { assertEscalationProfiles } from '../lib/rules.js'

/** Directories whose YAML files are part of the shipped contract. */
const POLICY_DIRECTORIES = [
  new URL('../../policies/', import.meta.url),
  new URL('../examples/', import.meta.url),
]

/** Every `*.yaml` file in the policy directories, as absolute paths. */
function policyFiles() {
  const files = []
  for (const directory of POLICY_DIRECTORIES) {
    const path = fileURLToPath(directory)
    for (const name of readdirSync(path)) {
      if (name.endsWith('.yaml') || name.endsWith('.yml')) files.push(fileURLToPath(new URL(name, directory)))
    }
  }
  return files.sort()
}

test('every shipped policy document validates', () => {
  const files = policyFiles()
  assert.ok(files.length >= 2, `expected the template and the demo policy, found: ${files.join(', ')}`)

  for (const file of files) {
    const { rules } = loadRulesFile(file)
    assert.ok(['allow', 'ask', 'deny'].includes(rules.defaultDecision), `${file}: unsupported defaultDecision`)
    assert.ok(Object.keys(rules.roles).length > 0, `${file}: must define at least one role`)
    assert.ok(rules.sessions['*'] !== undefined, `${file}: must define the sessions[*] fallback`)
  }
})

test('the production template is a whitelist and grants nothing implicitly', () => {
  const template = fileURLToPath(new URL('../../policies/rbac.policy.yaml', import.meta.url))
  const { rules } = loadRulesFile(template)

  assert.equal(rules.defaultDecision, 'deny', 'the shipped template must not default to allow')
  for (const [role, list] of Object.entries(rules.roles)) {
    assert.ok(list.length > 0, `role ${role} has no rules`)
  }
})

test('the template postures are valid under the default escalation list', () => {
  const template = fileURLToPath(new URL('../../policies/rbac.policy.yaml', import.meta.url))
  const { rules } = loadRulesFile(template)

  assert.deepEqual(rules.roleProfiles.viewer, { sandbox: 'read-only', approval: 'never' })
  assert.equal(rules.roleProfiles.admin.sandbox, 'danger-full-access')
  assert.doesNotThrow(
    () => assertEscalationProfiles(rules, ['admin']),
    'the shipped template must load with the default dangerFullAccessRoles',
  )
})

test('the demo policy stays explicitly permissive', () => {
  const demo = fileURLToPath(new URL('../examples/rbac.loose.yaml', import.meta.url))
  const { rules } = loadRulesFile(demo)

  assert.equal(rules.defaultDecision, 'allow', 'the demo file is the documented exception')
  assert.ok(
    Object.keys(rules.roles).some(role => rules.roles[role].some(rule => rule.decision === 'ask')),
    'the demo must still exercise the ask path',
  )
})
