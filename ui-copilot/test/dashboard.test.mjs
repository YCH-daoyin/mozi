/**
 * The board's arithmetic.
 *
 * The page is a rendering job; everything that could be wrong about "what happened
 * today" is decided here. Two claims matter most: the window is the local day, and a
 * missing service is "unavailable" rather than a zero.
 */

import assert from 'node:assert/strict'
import { test } from 'node:test'

import { dashboardFacts, startOfDay } from '../lib/index.js'

const NOON = new Date(2026, 10, 16, 12, 0, 0).getTime()
const at = (hour, minute = 0) => new Date(2026, 10, 16, hour, minute, 0).getTime()
const row = (overrides) => ({ at: at(9), type: 'tool/result', outcome: 'ran', actor: '运维人员', ...overrides })

test('the window starts at local midnight, and yesterday is outside it', () => {
  assert.equal(startOfDay(NOON), new Date(2026, 10, 16, 0, 0, 0).getTime())

  const facts = dashboardFacts([
    row({ at: at(11), outcome: 'blocked', tool: 'bash' }),
    row({ at: new Date(2026, 10, 15, 23, 59, 0).getTime(), outcome: 'blocked', tool: 'write' }),
  ], undefined, NOON)

  assert.equal(facts.scanned, 2, 'both rows were read')
  assert.equal(facts.inWindow, 1, 'only the one after midnight counts')
  assert.deepEqual(facts.blockedByTool, [{ tool: 'bash', count: 1 }])
})

test('blocked calls are ranked by tool, and the tally adds up to the strip', () => {
  const facts = dashboardFacts([
    row({ at: at(9), outcome: 'blocked', tool: 'bash' }),
    row({ at: at(9, 5), outcome: 'blocked', tool: 'bash' }),
    row({ at: at(10), outcome: 'blocked', tool: 'write' }),
    row({ at: at(10, 5), outcome: 'asked', tool: 'bash' }),
    row({ at: at(11), outcome: 'ran', tool: 'read' }),
    row({ at: at(11, 5), outcome: 'failed', tool: 'bash' }),
  ], undefined, NOON)

  assert.deepEqual(facts.blockedByTool, [{ tool: 'bash', count: 2 }, { tool: 'write', count: 1 }])
  assert.deepEqual(facts.outcomes, { blocked: 3, asked: 1, failed: 1, ran: 1, policy: 0, budget: 0 })
})

test('actors are ranked by volume, with their own blocked count', () => {
  const facts = dashboardFacts([
    row({ at: at(9), actor: '运维人员', outcome: 'blocked', tool: 'bash' }),
    row({ at: at(9, 1), actor: '运维人员', outcome: 'ran', tool: 'read' }),
    row({ at: at(9, 2), actor: '只读访客', outcome: 'ran', tool: 'read' }),
  ], undefined, NOON)

  assert.deepEqual(facts.actors, [
    { actor: '运维人员', total: 2, blocked: 1 },
    { actor: '只读访客', total: 1, blocked: 0 },
  ])
})

test('rule changes land on a timeline, newest first, with the roles they touched', () => {
  const facts = dashboardFacts([
    row({ at: at(9), type: 'policy/applied', outcome: 'policy', actor: '管理员', source: 'plan', tool: 'rbac.yaml', path: 'roles.operator[2]' }),
    row({ at: at(10), type: 'policy/undo', outcome: 'policy', actor: '管理员', source: 'manual', tool: 'rbac.yaml', path: 'roles.operator[2]' }),
    row({ at: at(11), type: 'tool/result', outcome: 'ran', tool: 'read' }),
  ], undefined, NOON)

  assert.equal(facts.timeline.length, 2, 'a minute apart is two decisions')
  assert.deepEqual(facts.timeline.map(event => ({ actions: event.actions, roles: event.roles, sources: event.sources })), [
    { actions: ['undo'], roles: ['operator'], sources: ['manual'] },
    { actions: ['applied'], roles: ['operator'], sources: ['plan'] },
  ])
})

test('changes inside one second become one row, because they were one decision', () => {
  const facts = dashboardFacts([
    row({ at: at(10, 0), type: 'policy/applied', outcome: 'policy', actor: '管理员', source: 'plan', tool: 'rbac.yaml', path: 'roles.viewer[1]' }),
    row({ at: at(10, 0) + 200, type: 'policy/applied', outcome: 'policy', actor: '管理员', source: 'plan', tool: 'rbac.yaml', path: 'roles.operator[4]' }),
    row({ at: at(10, 0) + 400, type: 'policy/undo', outcome: 'policy', actor: '管理员', source: 'plan', tool: 'rbac.yaml', path: 'roles.operator[4]' }),
    row({ at: at(10, 0) + 5000, type: 'policy/applied', outcome: 'policy', actor: '管理员', source: 'manual', tool: 'rbac.yaml', path: 'roles.admin[0]' }),
  ], undefined, NOON)

  assert.equal(facts.timeline.length, 2, 'three of them were one batch')
  // Newest first, so the single manual change sits above the batch it followed.
  const [later, batch] = facts.timeline
  assert.equal(later.count, 1)
  assert.equal(batch.count, 3)
  assert.deepEqual(batch.actions, ['applied', 'undo'], 'the sentence narrates oldest-first')
  assert.deepEqual(batch.roles, ['viewer', 'operator'])
  assert.deepEqual(batch.sources, ['plan'])
})

test('an unnamed session is one bucket, never a handle', () => {
  const facts = dashboardFacts([
    row({ at: at(9), actor: '会话 …3c2e4a', anonymous: true, tool: 'read' }),
    row({ at: at(9, 1), actor: '会话 …856ee7', anonymous: true, tool: 'read' }),
    row({ at: at(9, 2), actor: '运维人员', tool: 'bash' }),
  ], undefined, NOON)

  assert.deepEqual(facts.actors, [
    { anonymous: true, total: 2, blocked: 0 },
    { actor: '运维人员', total: 1, blocked: 0 },
  ])
  assert.equal(JSON.stringify(facts).includes('3c2e4a'), false, 'no hashes leave the aggregate')
})

test('a missing ledger is "unavailable", never a zero line', () => {
  assert.deepEqual(dashboardFacts([], undefined, NOON).water, { state: 'unavailable' })

  const water = dashboardFacts([], { limit: 50_000, used: 38_734, reserved: 0, available: 11_266, observedSince: at(8) }, NOON).water
  assert.equal(water.state, 'ready')
  assert.equal(water.ratio, 0.77468)
  assert.equal(water.observedSince, at(8))
})

test('the scan size is reported, so the page can say it is a screen buffer', () => {
  const rows = Array.from({ length: 7 }, () => row({ at: at(9) }))
  const facts = dashboardFacts(rows, undefined, NOON)
  assert.equal(facts.scanned, 7)
  assert.equal(facts.inWindow, 7)
})

test('the timeline carries money as money: its own kind, its own amounts, never merged', () => {
  const facts = dashboardFacts([
    row({ at: at(10), type: 'policy/applied', outcome: 'policy', actor: '管理员', path: 'roles.viewer[0]', tool: 'rbac.yaml', source: 'plan' }),
    row({ at: at(11), type: 'budget/applied', outcome: 'budget', actor: '管理员', before: 50_000, after: 90_000, tool: 'cordis.patch.yml', source: 'plan' }),
    row({ at: at(11, 1), type: 'budget/undo', outcome: 'budget', actor: '管理员', before: 90_000, after: 50_000, tool: 'cordis.patch.yml', source: 'manual' }),
  ], undefined, NOON)

  assert.equal(facts.outcomes.budget, 2, 'money changes are their own tally')
  assert.equal(facts.timeline.length, 3, 'two money changes a minute apart stay two rows')

  const [undo, applied, policy] = facts.timeline
  assert.equal(undo.kind, 'budget')
  assert.deepEqual(undo.actions, ['undo'])
  assert.equal(undo.before, 90_000)
  assert.equal(undo.after, 50_000)
  assert.equal(applied.kind, 'budget')
  assert.equal(applied.before, 50_000)
  assert.equal(applied.after, 90_000)
  assert.equal(policy.kind, 'policy', 'a rule edit keeps its own kind')
  assert.deepEqual(policy.roles, ['viewer'])
})
