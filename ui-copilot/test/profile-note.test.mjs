import assert from 'node:assert/strict'
import { test } from 'node:test'

import { annotateLimit, findLimitSource } from '../lib/profile-note.js'

const PATCH = `# 部署补丁（用户手写注释，必须保住）
- id: rbac-guard
  config:
    rulesFile: /etc/dsh/rbac.yaml

- id: tenant-budget
  config:
    mode: enforce
    # 上限来自环境变量
    totalLimit: !!js Number(process.env.DSH_TENANT_TOKENS ?? 0)
    reservePerCall: 20000
`

const EXPRESSION = '!!js Number(process.env.DSH_TENANT_TOKENS ?? 0)'

/**
 * What config-editor leaves behind: the same document with the expression
 * replaced by a literal. Annotation runs on this file, never on the expression.
 */
const written = (total = 25_000) => PATCH.replace(EXPRESSION, String(total))

test('the expression a line holds is readable before it is replaced', () => {
  const found = findLimitSource(PATCH, 'tenant-budget')
  assert.equal(found?.source, EXPRESSION)
  assert.equal(found?.indent, '    ')
})

test('a literal is not "provenance": nothing to record', () => {
  const text = PATCH.replace(EXPRESSION, '25000')
  assert.equal(findLimitSource(text, 'tenant-budget'), undefined)
})

test('annotation rewrites one line and keeps every other comment', () => {
  const out = annotateLimit(written(), 'tenant-budget', {
    total: 25_000,
    original: EXPRESSION,
    envValue: '10000',
  })

  assert.ok(out !== undefined)
  assert.match(
    out,
    /^ {4}totalLimit: 25000 {3}# was: !!js Number\(process\.env\.DSH_TENANT_TOKENS \?\? 0\), env at override: 10000$/m,
  )
  assert.match(out, /# 部署补丁（用户手写注释，必须保住）/, 'the document header survives')
  assert.match(out, /# 上限来自环境变量/, 'an unrelated comment in the same row survives')
  assert.match(out, /reservePerCall: 20000/, 'sibling keys survive')
  assert.match(out, /rulesFile: \/etc\/dsh\/rbac\.yaml/, 'other rows survive')
})

test('an env that was unset is recorded as such, not invented', () => {
  const out = annotateLimit(written(), 'tenant-budget', { total: 25_000, original: EXPRESSION, envValue: undefined })
  assert.match(out, /env at override: \(unset\)$/m)
})

test('annotating twice is idempotent', () => {
  const once = annotateLimit(written(), 'tenant-budget', { total: 25_000, original: EXPRESSION, envValue: '10000' })
  const twice = annotateLimit(once, 'tenant-budget', { total: 25_000, original: EXPRESSION, envValue: '10000' })
  assert.equal(twice, once)
})

test('a line that no longer holds the written number is left alone', () => {
  const out = annotateLimit(written(), 'tenant-budget', {
    total: 30_000,
    original: EXPRESSION,
    envValue: '10000',
  })
  assert.equal(out, undefined, 'refuses to claim provenance for a value it does not own')
})

test('an unknown entry, or an ambiguous one, is refused rather than guessed', () => {
  assert.equal(findLimitSource(PATCH, 'nope'), undefined)
  assert.equal(annotateLimit(PATCH, 'nope', { total: 1, original: EXPRESSION, envValue: undefined }), undefined)

  const duplicated = `${PATCH}\n- id: tenant-budget\n  config:\n    totalLimit: !!js Number(process.env.X ?? 0)\n`
  assert.equal(findLimitSource(duplicated, 'tenant-budget'), undefined, 'two rows → refuse')
})

test('CRLF documents keep their line endings', () => {
  const crlf = written().replace(/\n/g, '\r\n')
  const out = annotateLimit(crlf, 'tenant-budget', { total: 25_000, original: EXPRESSION, envValue: '1' })
  assert.ok(out !== undefined)
  assert.equal(out.includes('\r\n'), true)
  assert.equal(out.replace(/\r\n/g, '').includes('\n'), false, 'no stray bare newline')
})
