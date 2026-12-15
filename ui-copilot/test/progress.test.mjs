/**
 * The progress counter behind the proactive screens.
 *
 * Two properties matter: it counts **successful** writes only (a refusal is not
 * experience), and a broken or absent `localStorage` degrades to "first visit"
 * rather than throwing inside a render.
 */

import assert from 'node:assert/strict'
import { beforeEach, test } from 'node:test'

/** A `localStorage` stand-in; `broken` makes every call throw, like private mode. */
function installStorage({ broken = false } = {}) {
  const data = new Map()
  globalThis.window = {
    localStorage: {
      getItem(key) {
        if (broken) throw new Error('denied')
        return data.has(key) ? data.get(key) : null
      },
      setItem(key, value) {
        if (broken) throw new Error('denied')
        data.set(key, String(value))
      },
    },
  }
  return data
}

const { dismissRisk, dismissVeteran, readProgress, recordWrite, veteranHintDue, VETERAN_AFTER } =
  await import('../src/client/progress.js')

beforeEach(() => {
  installStorage()
})

test('a first visit reports zero writes and says the hint is not due', () => {
  const progress = readProgress()
  assert.equal(progress.writes, 0)
  assert.equal(veteranHintDue(progress), false)
})

test('each recorded write is remembered, and the hint arrives on the third', () => {
  assert.equal(recordWrite().writes, 1)
  assert.equal(recordWrite().writes, 2)
  assert.equal(veteranHintDue(readProgress()), false, 'two writes is not yet experienced')
  assert.equal(recordWrite().writes, 3)
  assert.equal(readProgress().writes, VETERAN_AFTER)
  assert.equal(veteranHintDue(readProgress()), true)
})

test('waving the hint off is remembered, and only the hint', () => {
  recordWrite()
  recordWrite()
  recordWrite()
  const after = dismissVeteran()
  assert.equal(veteranHintDue(after), false)
  assert.equal(after.writes, 3, 'dismissing does not reset the count')
})

test('a dismissed risk is remembered by identity, not by a boolean', () => {
  const after = dismissRisk('wildcard-role:admin')
  assert.equal(readProgress().dismissedRisk, 'wildcard-role:admin')
  assert.equal(after.writes, 0)
})

test('a hostile or corrupt store reads as a first visit instead of throwing', () => {
  const data = installStorage({ broken: true })
  assert.equal(readProgress().writes, 0)
  assert.equal(recordWrite().writes, 1, 'the returned state still advances in memory')
  assert.equal(data.size, 0, 'nothing was written')

  installStorage()
  globalThis.window.localStorage.setItem('ui-copilot.progress', '{not json')
  assert.equal(readProgress().writes, 0)
  assert.equal(readProgress().dismissedRisk, '')
})
