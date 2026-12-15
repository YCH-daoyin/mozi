/**
 * Dead rules, located in the file a person is reading.
 *
 * A marker in the wrong place is worse than no marker: it teaches people to ignore
 * markers. So the assertions here are about *line numbers*, and about the two shapes
 * a role can take in this document.
 */

import assert from 'node:assert/strict'
import { test } from 'node:test'

import { deadMarksOf } from '../lib/index.js'

/** Line numbers, 1-based, of the `- tool:` lines in the fixture below. */
const LIST_SHAPE = `defaultDecision: deny
roles:
  viewer:
    rules:
      - tool: read
        decision: allow
      - tool: read
        decision: allow
  operator:
    rules:
      - tool: read
        decision: allow
      - tool: bash
        decision: ask
      - tool: read
        decision: deny
`

test('a duplicate and a shadowed rule are marked on their own lines', () => {
  const marks = deadMarksOf(LIST_SHAPE)
  assert.deepEqual(marks.map(mark => ({ line: mark.line, code: mark.code, role: mark.role })), [
    { line: 7, code: 'duplicate-rule', role: 'viewer' },
    { line: 15, code: 'shadowed-rule', role: 'operator' },
  ])
  assert.ok(marks.every(mark => LIST_SHAPE.split('\n')[mark.line - 1].includes('tool: read')))
})

test('a role written as a bare list is located just as well', () => {
  const text = `defaultDecision: deny
roles:
  ops:
    - tool: '*'
      decision: deny
    - tool: bash
      decision: ask
`
  const marks = deadMarksOf(text)
  assert.deepEqual(marks.map(mark => mark.line), [6], 'the second rule starts on line 6')
  assert.equal(text.split('\n')[5].trim(), '- tool: bash')
})

test('nothing dead, nothing marked — and unreadable text is not marked either', () => {
  assert.deepEqual(deadMarksOf('defaultDecision: deny\nroles:\n  ops:\n    - tool: read\n      decision: allow\n'), [])
  assert.deepEqual(deadMarksOf('roles: [unclosed\n'), [], 'a broken document must not produce guessed lines')
})
