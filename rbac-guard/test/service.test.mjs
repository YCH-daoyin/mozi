import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

import { Context } from '@deepseek-ai/cordis'

import { apply, inject, name } from '../lib/index.js'

/** Services are reached through `get` outside an injecting fiber. */
const guardOf = ctx => ctx.get('rbacGuard')

const POLICY = `
defaultDecision: deny
sessions:
  session-admin: admin
  session-ops: ops
roles:
  admin:
    - tool: '*'
      decision: allow
  ops:
    - tool: read
      decision: allow
`

async function mount(config = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'svc-'))
  const rulesFile = join(dir, 'rbac.yaml')
  writeFileSync(rulesFile, POLICY)
  const ctx = new Context()
  // `guard` returns a disposer; the plugin registers one at mount.
  ctx.provide('tools', { guard: () => () => {} })
  const fork = await ctx.plugin({ name, inject, apply }, {
    enabled: true,
    rulesFile,
    onConfigError: 'deny-all',
    presetBinding: false,
    watchRulesFile: false,
    approvalTimeoutMs: 5000,
    enforceRoleProfiles: false,
    dangerFullAccessRoles: ['admin'],
    metricsEvery: 0,
    prefix: '[rbac-guard]',
    ...config,
  })
  return { ctx, fork, rulesFile, cleanup: () => rm(dir, { recursive: true, force: true }) }
}

test('the guard exposes the role bound to a session', async () => {
  const { ctx, fork, cleanup } = await mount()
  try {
    assert.equal(guardOf(ctx).roleOfSession('session-admin'), 'admin')
    assert.equal(guardOf(ctx).roleOfSession('session-ops'), 'ops')
    assert.equal(guardOf(ctx).roleOfSession('session-unknown'), undefined)
  } finally {
    // `ctx.dispose()` does not exist on a Cordis Context; the fork returned by
    // `ctx.plugin()` is the disposable unit.
    await fork.dispose()
    assert.equal(ctx.get('rbacGuard'), undefined, 'the service went with the mount')
    await cleanup()
  }
})

test('the exposed rules are the active document, not the file', async () => {
  const { ctx, fork, rulesFile, cleanup } = await mount()
  try {
    assert.equal(guardOf(ctx).rulesPath(), rulesFile)
    assert.equal(guardOf(ctx).rules().defaultDecision, 'deny')
    writeFileSync(rulesFile, POLICY.replace('defaultDecision: deny', 'defaultDecision: allow'))
    // watchRulesFile is off here: the in-memory document must not change.
    assert.equal(guardOf(ctx).rules().defaultDecision, 'deny')
  } finally {
    // `ctx.dispose()` does not exist on a Cordis Context; the fork returned by
    // `ctx.plugin()` is the disposable unit.
    await fork.dispose()
    assert.equal(ctx.get('rbacGuard'), undefined, 'the service went with the mount')
    await cleanup()
  }
})

test('a preset wins over the session mapping when presetBinding is on', async () => {
  const { ctx, fork, cleanup } = await mount({ presetBinding: true })
  try {
    ctx.provide('agentPresets', { presetForSession: () => 'ops' })
    ctx.provide('sessions', { get: () => ({ header: {} }) })
    // The preset adapter is read fresh on every call, so re-registering it is
    // visible without remounting the guard.
    assert.equal(guardOf(ctx).roleOfSession('session-admin'), 'ops')
  } finally {
    // `ctx.dispose()` does not exist on a Cordis Context; the fork returned by
    // `ctx.plugin()` is the disposable unit.
    await fork.dispose()
    assert.equal(ctx.get('rbacGuard'), undefined, 'the service went with the mount')
    await cleanup()
  }
})

test('evaluate() answers for a candidate document without touching the active one', async () => {
  const { ctx, fork, cleanup } = await mount()
  try {
    const guard = guardOf(ctx)
    const active = guard.rules()
    const candidate = { ...active, roles: { ...active.roles, ops: [{ tool: 'bash', decision: 'deny' }] } }
    const proposed = { role: 'ops', toolName: 'bash', args: {} }
    const existing = { role: 'ops', toolName: 'read', args: {} }

    assert.equal(guard.evaluate(candidate, proposed).kind, 'deny', 'the candidate is what was asked about')
    assert.equal(guard.evaluate(undefined, proposed).kind, 'deny', 'the active document still denies bash')
    assert.equal(guard.evaluate(undefined, existing).kind, 'allow', 'undefined means the active document')
    assert.equal(guard.rules(), active, 'the active document is untouched')
  } finally {
    // `ctx.dispose()` does not exist on a Cordis Context; the fork returned by
    // `ctx.plugin()` is the disposable unit.
    await fork.dispose()
    assert.equal(ctx.get('rbacGuard'), undefined, 'the service went with the mount')
    await cleanup()
  }
})
