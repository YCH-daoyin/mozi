import assert from 'node:assert/strict'
import { test } from 'node:test'

import { parse } from 'yaml'

import { applyPatchToFile, projectDocument } from '../lib/index.js'

/**
 * The four steps of a write, one test each.
 *
 * The ports are in memory so the *order* is what gets asserted: nothing is
 * written before the patch is checked against the file, nothing is reported as
 * applied before the reload is observed, and every failure after the write ends
 * with the file back where it started.
 *
 * The evaluator is a two-line stand-in — first rule whose tool matches, else the
 * default. It is deliberately the *same* function for both sides, so a mismatch
 * can only come from the documents differing, never from the evaluator.
 */

const TEXT = `defaultDecision: deny
roles:
  operator:
    rules:
      - tool: read
        decision: allow
      - tool: bash
        decision: ask
`

/** First matching rule wins; no globs needed here. */
function evaluate(document, input) {
  const rules = document?.roles?.[input.role ?? ''] ?? []
  const hit = rules.find(rule => rule.tool === input.toolName)
  if (hit !== undefined) return { kind: hit.decision }
  const fallback = document?.defaultDecision ?? 'deny'
  return { kind: fallback }
}

/**
 * Build the dependency set.
 * @param options.live - how the guard's active document answers; `text` means
 *   "reloads truthfully", `frozen` means "never notices the file changed".
 */
function harness({ text = TEXT, live = 'text', writeFails = false, writesElsewhere = false, backupFails = false, fault, timeoutMs = 200 } = {}) {
  const journal = []
  const state = { text, backups: [] }

  const deps = {
    path: '/tmp/policy.yaml',
    async read() {
      return state.text
    },
    async backup(current) {
      if (backupFails) throw new Error('EROFS')
      state.backups.push(current)
      return '/tmp/policy.yaml.bak'
    },
    async write(next) {
      if (writeFails) throw new Error('ENOSPC')
      journal.push('write')
      // `writesElsewhere` models a rename that lands somewhere other than the file
      // we are about to read back (a bind mount, a second path, a racing writer).
      state.text = writesElsewhere ? `${next}\n# someone else\n` : next
      return Buffer.byteLength(next)
    },
    async restore() {
      journal.push('restore')
      state.text = state.backups.at(-1)
    },
    rules() {
      const source = live === 'frozen' ? TEXT : state.text
      return projectDocument(parse(source))
    },
    evaluate: (document, input) => evaluate(document, input),
    reloadTimeoutMs: timeoutMs,
    pollMs: 1,
    async sleep() {},
    now: () => Date.now(),
    ...fault === undefined ? {} : { fault },
  }
  return { deps, state, journal }
}

const REPLACE = {
  op: 'replace',
  role: 'operator',
  index: 1,
  before: { tool: 'bash', decision: 'ask' },
  after: { tool: 'bash', decision: 'deny' },
}

test('a good write changes the file and returns the patch that undoes it', async () => {
  const { deps, state, journal } = harness()
  const outcome = await applyPatchToFile(REPLACE, deps)

  assert.equal(outcome.kind, 'applied')
  assert.equal(outcome.status, 200)
  assert.match(state.text, /- tool: bash\n {8}decision: deny/)
  assert.equal(outcome.undo[0].op, 'replace')
  assert.deepEqual(outcome.undo[0].after, { tool: 'bash', decision: 'ask' })
  assert.ok(outcome.probes > 0, 'the write reports how many calls it compared')
  assert.deepEqual(journal, ['write'])
  assert.equal(state.backups.length, 1, 'a backup was taken before the write')
})

test('a stale patch is refused before anything is written', async () => {
  const { deps, state, journal } = harness()
  const outcome = await applyPatchToFile({ ...REPLACE, before: { tool: 'bash', decision: 'allow' } }, deps)

  assert.equal(outcome.kind, 'conflict')
  assert.equal(outcome.status, 409)
  assert.equal(outcome.code, 'rule-mismatch')
  assert.deepEqual(journal, [], 'nothing touched the file')
  assert.equal(state.text, TEXT)
})

test('a reload that never lands rolls the file back and says so', async () => {
  const { deps, state, journal } = harness({ live: 'frozen', timeoutMs: 50 })
  const outcome = await applyPatchToFile(REPLACE, deps)

  assert.equal(outcome.kind, 'rolled-back')
  assert.equal(outcome.cause, 'reload-timeout')
  assert.deepEqual(journal, ['write', 'restore'])
  assert.equal(state.text, TEXT, 'the backup went back')
  assert.equal(outcome.restored, true)
})

test('a policy that answers differently than the file is rolled back', async () => {
  const { deps, journal } = harness({ fault: 'verify-mismatch' })
  const outcome = await applyPatchToFile(REPLACE, deps)

  assert.equal(outcome.kind, 'rolled-back')
  assert.equal(outcome.cause, 'verify-mismatch')
  assert.deepEqual(journal, ['write', 'restore'])
})

test('a write that fails leaves the old document in place', async () => {
  const { deps, state, journal } = harness({ writeFails: true })
  const outcome = await applyPatchToFile(REPLACE, deps)

  assert.equal(outcome.kind, 'rolled-back')
  assert.equal(outcome.cause, 'write-error')
  assert.equal(state.text, TEXT)
  assert.deepEqual(journal, [], 'rename is the only step that changes the file')
  assert.equal(outcome.restored, true, 'nothing to undo: the file never moved')
})

test('a backup that cannot be taken stops the write', async () => {
  const { deps, state, journal } = harness({ backupFails: true })
  const outcome = await applyPatchToFile(REPLACE, deps)

  assert.equal(outcome.kind, 'rolled-back')
  assert.equal(outcome.cause, 'write-error')
  assert.match(outcome.detail, /backup failed/)
  assert.deepEqual(journal, [])
  assert.equal(state.text, TEXT)
})

test('a file that does not read back as written is rolled back', async () => {
  const { deps, state, journal } = harness({ writesElsewhere: true })
  const outcome = await applyPatchToFile(REPLACE, deps)

  assert.equal(outcome.kind, 'rolled-back')
  assert.equal(outcome.cause, 'write-failed')
  assert.deepEqual(journal, ['write', 'restore'])
  assert.equal(state.text, TEXT, 'the backup went back over the stray write')
})
