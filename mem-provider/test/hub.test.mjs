import assert from 'node:assert/strict'
import { test } from 'node:test'

import { ProviderHub, canAttach, planMigration } from '../lib/index.js'

/**
 * The factory's three decisions: what is mounted, what may be attached, and what a
 * swap costs. All pure, so all testable without a host.
 */

const manifest = (overrides) => ({
  name: 'mem-sqlite', version: '0.1.0',
  capabilities: { associative: false, graph: false, vector: false, durable: true },
  ...overrides,
})
const neural = manifest({ name: 'mem-neural', capabilities: { associative: true, graph: false, vector: true, durable: false } })

test('an exact job refuses an associative engine, with a sentence a user can act on', () => {
  const verdict = canAttach({ precision: 'exact' }, neural)
  assert.equal(verdict.ok, false)
  assert.equal(verdict.code, 'requires-exact-memory')
  assert.match(verdict.detail, /绝对精确/)
  assert.match(verdict.detail, /mem-neural/)
})

test('an exact job accepts an exact engine, and a companion job accepts either', () => {
  assert.equal(canAttach({ precision: 'exact' }, manifest()).ok, true)
  assert.equal(canAttach({ precision: 'associative-either' }, neural).ok, true)
  assert.equal(canAttach({ precision: 'associative-either' }, manifest()).ok, true)
})

test('an engine that is not mounted is refused by name, not silently ignored', () => {
  const verdict = canAttach({ precision: 'exact' }, undefined)
  assert.equal(verdict.code, 'not-registered')
})

test('the hub lists what is actually mounted, and forgets what was disposed', () => {
  const hub = new ProviderHub()
  const fake = { manifest: manifest(), remember: async () => {}, recall: async () => [], decay: async () => ({ pruned: 0 }), forget: async () => 0, stats: async () => ({ records: 0 }) }
  const dispose = hub.register(fake)
  assert.deepEqual(hub.list().map(item => item.name), ['mem-sqlite'])
  dispose()
  assert.deepEqual(hub.list(), [])
})

test('swapping engines says what is lost, and never pretends the records are', () => {
  const records = [{ id: 'a', tenantId: 't', userHandle: 'u', kind: 'episode', text: '化工产线数据', at: 1, importance: 0.5 }]

  const down = planMigration(neural, manifest(), records)
  assert.equal(down.total, 1)
  assert.equal(down.portable.length, 1, 'the text is always portable')
  assert.equal(down.lossy, true)
  assert.deepEqual(down.loss, ['lose-association'])

  const up = planMigration(manifest(), neural, records)
  assert.deepEqual(up.loss, ['warm-up-required'], 'moving up needs a warm-up, not a funeral')

  const same = planMigration(manifest(), manifest(), records)
  assert.equal(same.lossy, false)
  assert.deepEqual(same.loss, [])
})
