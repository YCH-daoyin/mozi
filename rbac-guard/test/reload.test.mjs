/**
 * Hot-reload slot tests: swapping on success, and — the part that matters for a
 * guard — keeping the last accepted policy when a save is half-written.
 */

import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

import { loadRulesFile } from '../lib/load.js'
import { createRuleStore, watchRulesFile } from '../lib/reload.js'
import { parseRulesDocument } from '../lib/rules.js'

/** Wait for filesystem events and the debounce window. */
const settle = () => new Promise(resolve => setTimeout(resolve, 350))

/** One accepted document with a single distinctive rule. */
function document(tool) {
  return {
    rules: parseRulesDocument({ defaultDecision: 'deny', roles: { r: [{ tool, decision: 'allow' }] } }),
    path: '/tmp/policy.yaml',
  }
}

test('reload swaps in the new document and reuses the bound path', () => {
  let loads = 0
  const store = createRuleStore(document('read'), (path) => {
    loads += 1
    assert.equal(path, '/tmp/policy.yaml', 'reload reads the path it was bound to')
    return document('write')
  }, () => {})

  assert.equal(store.reload(), true)
  assert.equal(loads, 1)
  assert.equal(store.current().roles.r[0].tool, 'write')
  assert.equal(store.path(), '/tmp/policy.yaml')
})

test('a failing reload keeps the previous accepted document', () => {
  const errors = []
  const store = createRuleStore(document('read'), () => {
    throw new Error('YAML parse failed mid-save')
  }, error => errors.push(error))

  assert.equal(store.reload(), false)
  assert.equal(store.current().roles.r[0].tool, 'read', 'access never widens on a broken file')
  assert.equal(errors.length, 1)
  assert.match(String(errors[0]), /YAML parse failed/)
})

test('a store serves the initial document before any reload', () => {
  const store = createRuleStore(document('read'), () => document('write'), () => {})
  assert.equal(store.current().roles.r[0].tool, 'read')
  assert.equal(store.path(), '/tmp/policy.yaml')
})


test('watching the directory reloads on save and keeps the last good policy on a broken save', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'rbac-guard-watch-'))
  const file = join(dir, 'policy.yaml')
  const write = (body) => writeFileSync(file, body, 'utf8')
  const body = (tool) => `defaultDecision: deny
roles:
  r:
    - tool: ${tool}
      decision: allow
`

  write(body('read'))
  const store = createRuleStore(loadRulesFile(file), loadRulesFile, () => {})
  const reloaded = []
  const errors = []
  const failing = createRuleStore(loadRulesFile(file), loadRulesFile, error => errors.push(error))

  // A fake context.tools/effect pair: the watcher only needs `effect` to own
  // its disposer.
  let dispose
  const ctx = {
    effect(callback) {
      dispose = callback()
      return () => dispose()
    },
  }
  watchRulesFile(ctx, failing, path => reloaded.push(path), 30)

  try {
    write(body('write'))
    await settle()
    assert.equal(failing.current().roles.r[0].tool, 'write', 'a valid save is picked up')
    assert.equal(reloaded.length, 1, 'the reload callback fires once per save')
    assert.equal(store.current().roles.r[0].tool, 'read', 'a separate store is unaffected')

    write('roles: [unclosed\n')
    await settle()
    assert.equal(failing.current().roles.r[0].tool, 'write', 'a broken save keeps the last good policy')
    assert.ok(errors.length >= 1, 'the failure is reported')
    assert.equal(reloaded.length, 1, 'a failed reload does not notify as success')
  } finally {
    dispose?.()
    await rm(dir, { recursive: true, force: true })
  }
})
