/**
 * Role → posture reconciliation: which session events are appended, when, and
 * why a second call appends nothing.
 */

import assert from 'node:assert/strict'
import { test } from 'node:test'

import { createProfileSync } from '../lib/profile.js'
import { parseRulesDocument } from '../lib/rules.js'

/** A session stand-in that records appended events. */
function fakeSession(id = 'ses_1') {
  const events = []
  return {
    id,
    events,
    append(type, data) {
      events.push({ type, data })
    },
  }
}

/** Rules with one profiled role plus one role that has no profile. */
const rules = parseRulesDocument({
  defaultDecision: 'deny',
  roles: {
    viewer: [{ tool: 'read', decision: 'allow' }],
    admin: [{ tool: '*', decision: 'allow' }],
    bare: [{ tool: 'read', decision: 'allow' }],
  },
  sessions: { '*': 'viewer' },
  roleProfiles: {
    viewer: { sandbox: 'read-only', approval: 'never' },
    admin: { sandbox: 'danger-full-access', approval: 'ask' },
  },
})

/** Build a reconciler over fixed rules; `live` supplies the fold reader. */
function sync({ live = () => undefined, applied = [] } = {}) {
  return createProfileSync({
    profiles: () => rules.roleProfiles,
    overrideOf: live,
    onApply: application => applied.push(application),
  })
}

test('moves a viewer session to read-only with approval disabled', () => {
  const session = fakeSession()
  sync()(session, 'viewer')

  assert.deepEqual(session.events, [
    { type: 'sandbox/mode', data: { mode: 'read-only' } },
    { type: 'approval/policy', data: { policy: 'never' } },
  ])
})

test('the second call appends nothing', () => {
  const session = fakeSession()
  const apply = sync()
  apply(session, 'viewer')
  const afterFirst = session.events.length
  apply(session, 'viewer')
  assert.equal(session.events.length, afterFirst, 'an unchanged posture is a no-op')
})

test('a role change rewrites both knobs', () => {
  const session = fakeSession()
  const applied = []
  const apply = sync({ applied })
  apply(session, 'viewer')
  apply(session, 'admin')

  assert.deepEqual(session.events.map(event => event.data), [
    { mode: 'read-only' },
    { policy: 'never' },
    { mode: 'danger-full-access' },
    { policy: 'ask' },
  ])
  assert.equal(applied.length, 2)
  assert.equal(applied[1].role, 'admin')
  assert.equal(applied[1].sandboxChanged, true)
})

test('skips the sandbox write when the live fold already matches', () => {
  const session = fakeSession()
  // Another plugin already put this session in read-only.
  sync({ live: () => 'read-only' })(session, 'viewer')

  assert.deepEqual(
    session.events,
    [{ type: 'approval/policy', data: { policy: 'never' } }],
    'no redundant sandbox/mode event',
  )
})

test('writes the sandbox mode when the live fold disagrees', () => {
  const session = fakeSession()
  sync({ live: () => 'danger-full-access' })(session, 'viewer')
  assert.deepEqual(session.events[0], { type: 'sandbox/mode', data: { mode: 'read-only' } })
})

test('a role without a profile leaves the session untouched', () => {
  const session = fakeSession()
  sync()(session, 'bare')
  assert.deepEqual(session.events, [])
})

test('no role means no posture change', () => {
  const session = fakeSession()
  sync()(session, undefined)
  assert.deepEqual(session.events, [])
})

test('sessions are reconciled independently', () => {
  const first = fakeSession('ses_a')
  const second = fakeSession('ses_b')
  const apply = sync()
  apply(first, 'viewer')
  apply(second, 'admin')

  assert.equal(first.events[0].data.mode, 'read-only')
  assert.equal(second.events[0].data.mode, 'danger-full-access')
})

test('the reported application names what changed', () => {
  const session = fakeSession('ses_x')
  const applied = []
  sync({ applied })(session, 'viewer')

  assert.deepEqual(applied[0], {
    role: 'viewer',
    sessionId: 'ses_x',
    sandbox: 'read-only',
    approval: 'never',
    sandboxChanged: true,
    approvalChanged: true,
  })
})
