import assert from 'node:assert/strict'
import { test } from 'node:test'

import { runIntent } from '../lib/engine.js'
import { authorizeWriter } from '../lib/authz.js'

const GOOD = '{"action":"rbac.add-deny-rule","role":"ops","tools":["bash"],"confidence":0.9}'

/** A complete() that returns a fixed reply. */
const reply = text => async () => text

test('happy path returns 200 and the intent', async () => {
  const result = await runIntent('限制 ops 用 bash', { complete: reply(GOOD), timeoutMs: 1000 })
  assert.equal(result.status, 200)
  assert.equal(result.body.ok, true)
  assert.equal(result.body.intent.action, 'rbac.add-deny-rule')
})

test('model timeout → 504 model-timeout, and the call is aborted', async () => {
  let aborted = false
  const complete = (_input, signal) => new Promise((_, reject) => {
    signal.addEventListener('abort', () => { aborted = true; reject(new Error('aborted')) })
  })
  const started = Date.now()
  const result = await runIntent('限制 ops', { complete, timeoutMs: 50 })
  assert.equal(result.status, 504)
  assert.equal(result.body.error, 'model-timeout')
  assert.equal(aborted, true, 'the provider call must be cancelled, not left running')
  assert.ok(Date.now() - started < 1000, 'must not wait for the provider')
})

test('empty reply → 422 empty-reply (distinct from invalid JSON)', async () => {
  const result = await runIntent('限制 ops', { complete: reply('   \n'), timeoutMs: 1000 })
  assert.equal(result.status, 422)
  assert.equal(result.body.error, 'empty-reply')
})

test('prose instead of JSON → 422 intent-invalid with the raw reply for support', async () => {
  const result = await runIntent('限制 ops', { complete: reply('我只做权限配置。'), timeoutMs: 1000 })
  assert.equal(result.status, 422)
  assert.equal(result.body.error, 'intent-invalid')
  assert.match(result.body.detail, /no JSON/)
  assert.equal(result.body.raw, '我只做权限配置。')
})

test('valid JSON but a disallowed action → 422 action-not-allowed (not intent-invalid)', async () => {
  const result = await runIntent('删库', {
    complete: reply('{"action":"rbac.drop-everything","role":"ops"}'),
    timeoutMs: 1000,
  })
  assert.equal(result.status, 422)
  assert.equal(result.body.error, 'action-not-allowed')
})

test('user cancels mid-flight → 499 client-cancelled, no provider wait', async () => {
  const controller = new AbortController()
  const complete = (_input, signal) => new Promise((_, reject) => {
    signal.addEventListener('abort', () => reject(new Error('aborted')))
  })
  const pending = runIntent('限制 ops', { complete, timeoutMs: 5000, signal: controller.signal })
  setTimeout(() => controller.abort(), 20)
  const result = await pending
  assert.equal(result.status, 499)
  assert.equal(result.body.error, 'client-cancelled')
})

test('an already-cancelled request never calls the provider', async () => {
  const controller = new AbortController()
  controller.abort()
  let called = false
  const result = await runIntent('限制 ops', {
    complete: async () => { called = true; return GOOD },
    timeoutMs: 1000,
    signal: controller.signal,
  })
  assert.equal(result.status, 499)
  assert.equal(called, false)
})

test('provider failure → 502 model-unavailable', async () => {
  const result = await runIntent('限制 ops', {
    complete: async () => { throw new Error('ECONNRESET') },
    timeoutMs: 1000,
  })
  assert.equal(result.status, 502)
  assert.equal(result.body.error, 'model-unavailable')
})

test('empty or oversized utterance → 400 without calling the provider', async () => {
  let calls = 0
  const complete = async () => { calls += 1; return GOOD }
  assert.equal((await runIntent('   ', { complete, timeoutMs: 1000 })).status, 400)
  assert.equal((await runIntent('x'.repeat(501), { complete, timeoutMs: 1000 })).status, 400)
  assert.equal(calls, 0)
})

// ── write authorization ────────────────────────────────────────────────────

const adminLookup = { roleOfSession: id => (id === 's-admin' ? 'admin' : id === 's-ops' ? 'ops' : undefined) }

test('an admin session may write', () => {
  const auth = authorizeWriter(adminLookup, { writeRoles: ['admin'] }, 's-admin')
  assert.equal(auth.ok, true)
  assert.equal(auth.role, 'admin')
})

test('a non-admin role is refused with 403 role-forbidden', () => {
  const auth = authorizeWriter(adminLookup, { writeRoles: ['admin'] }, 's-ops')
  assert.equal(auth.ok, false)
  assert.equal(auth.status, 403)
  assert.equal(auth.code, 'role-forbidden')
})

test('an unbound session is refused with 403 role-unknown — never a default role', () => {
  const auth = authorizeWriter(adminLookup, { writeRoles: ['admin'] }, 's-anonymous')
  assert.equal(auth.ok, false)
  assert.equal(auth.code, 'role-unknown')
})

test('a missing session id is refused with 403 session-required', () => {
  assert.equal(authorizeWriter(adminLookup, { writeRoles: ['admin'] }, undefined).code, 'session-required')
  assert.equal(authorizeWriter(adminLookup, { writeRoles: ['admin'] }, '').code, 'session-required')
})

test('without rbac-guard the answer is 503 role-unavailable', () => {
  const auth = authorizeWriter(undefined, { writeRoles: ['admin'] }, 's-admin')
  assert.equal(auth.ok, false)
  assert.equal(auth.status, 503)
  assert.equal(auth.code, 'role-unavailable')
})

test('an abort that ends the stream with an empty reply still counts as cancelled', async () => {
  const controller = new AbortController()
  const complete = async (_input, signal) => {
    controller.abort()
    assert.equal(signal.aborted, true)
    return ''   // provider closed the frame cleanly, no text
  }
  const result = await runIntent('限制 ops', { complete, timeoutMs: 5000, signal: controller.signal })
  assert.equal(result.status, 499, 'must not be reported as empty-reply')
  assert.equal(result.body.error, 'client-cancelled')
})
