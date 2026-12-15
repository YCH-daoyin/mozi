/**
 * Rules-file tests: the YAML path, its error modes, and the firewall between
 * "file on disk" and "validated policy".
 */

import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'

import { RBAC_CONFIG_INVALID, RBAC_DENIED, RbacConfigError, decide } from '../lib/rules.js'
import { loadRulesFile } from '../lib/load.js'

/** Write one document into a fresh temp directory and return its path. */
function writeRules(body, name = 'rbac.yaml') {
  const dir = mkdtempSync(join(tmpdir(), 'rbac-guard-'))
  const file = join(dir, name)
  writeFileSync(file, body, 'utf8')
  return { dir, file }
}

const VALID = `defaultDecision: allow
roles:
  operator:
    - tool: bash
      command: '\\brm\\s+-[a-zA-Z]*[rf]'
      decision: ask
      reason: 破坏性删除需要人类确认
    - tool: '*'
      decision: allow
  viewer:
    - tool: bash
      decision: deny
sessions:
  ses_ops: operator
  '*': viewer
`

test('loads and validates a repository-style document', async () => {
  const { dir, file } = writeRules(VALID)
  try {
    const { rules, path } = loadRulesFile(file)
    assert.equal(path, file)
    assert.equal(rules.defaultDecision, 'allow')
    assert.equal(rules.roles.operator.length, 2)
    assert.equal(rules.roles.operator[0].decision, 'ask')
    assert.equal(rules.roles.operator[0].reason, '破坏性删除需要人类确认')
    assert.deepEqual(rules.sessions, { ses_ops: 'operator', '*': 'viewer' })
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('reports a missing file as an invalid configuration, not a silent empty policy', async () => {
  const missing = join(tmpdir(), 'rbac-guard-does-not-exist', 'rbac.yaml')
  assert.throws(
    () => loadRulesFile(missing),
    (error) => error instanceof RbacConfigError
      && error.code === RBAC_CONFIG_INVALID
      && /cannot read rules file/.test(error.message),
  )
})

test('reports malformed YAML with the file path', async () => {
  const { dir, file } = writeRules('roles: [unclosed\n')
  try {
    assert.throws(
      () => loadRulesFile(file),
      (error) => error instanceof RbacConfigError && /invalid YAML in/.test(error.message) && error.message.includes(file),
    )
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('rejects a schema-invalid document coming from YAML', async () => {
  const { dir, file } = writeRules('roles:\n  viewer: nope\n')
  try {
    assert.throws(
      () => loadRulesFile(file),
      (error) => error instanceof RbacConfigError && /roles\.viewer/.test(error.message),
    )
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('the shipped whitelist template loads and denies by default', async () => {
  const template = fileURLToPath(new URL('../../policies/rbac.policy.yaml', import.meta.url))
  const { rules } = loadRulesFile(template)

  assert.equal(rules.defaultDecision, 'deny', 'the template ships the whitelist baseline')
  assert.equal(rules.sessions['*'], 'viewer')

  // viewer: read yes, write no (and the deny carries a structured code)
  assert.equal(decide(rules, { role: 'viewer', toolName: 'read', args: { path: '/a' } }).kind, 'allow')
  const viewerWrite = decide(rules, { role: 'viewer', toolName: 'write', args: { path: '/tmp/a' } })
  assert.equal(viewerWrite.kind, 'deny')
  assert.equal(viewerWrite.code, RBAC_DENIED)

  // operator: protected paths are hard-denied before the ask rule
  assert.equal(decide(rules, { role: 'operator', toolName: 'write', args: { path: '/etc/hosts' } }).kind, 'deny')
  assert.equal(decide(rules, { role: 'operator', toolName: 'write', args: { path: '/tmp/a' } }).kind, 'ask')
  assert.equal(decide(rules, { role: 'operator', toolName: 'bash', args: { command: 'sudo -n ls' } }).kind, 'deny')
  assert.equal(decide(rules, { role: 'operator', toolName: 'bash', args: { command: 'ls' } }).kind, 'ask')

  // admin: broad access, credential files still refused
  assert.equal(decide(rules, { role: 'admin', toolName: 'bash', args: { command: 'ls' } }).kind, 'allow')
  assert.equal(decide(rules, { role: 'admin', toolName: 'write', args: { path: '/home/u/.ssh/id_rsa' } }).kind, 'deny')
})

test('the loose demo document raises exactly the documented ask', async () => {
  const loose = fileURLToPath(new URL('../examples/rbac.loose.yaml', import.meta.url))
  const { rules } = loadRulesFile(loose)

  assert.equal(rules.defaultDecision, 'allow', 'the demo baseline stays permissive on purpose')
  const ask = decide(rules, { role: 'demo', toolName: 'bash', args: { command: 'touch test.txt' } })
  assert.equal(ask.kind, 'ask')
  assert.equal(ask.reason, '演示：touch 被配置为需要人工审批')
  assert.equal(decide(rules, { role: 'demo', toolName: 'bash', args: { command: 'ls' } }).kind, 'allow')
  assert.equal(decide(rules, { role: 'demo', toolName: 'read', args: { path: '/a' } }).kind, 'allow')
})
