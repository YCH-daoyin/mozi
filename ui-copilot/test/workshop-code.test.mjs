/** 2026-12-15 16:40：鲁班源码施工手（patch 备份唯一匹配、run 白名单）。 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { runAllowed } from '../lib/workshop-code.js'

test('workshop_run：白名单外拒绝；bench 通过', () => {
  assert.throws(() => runAllowed('rm'), /只允许/)
  const bench = runAllowed('bench')
  assert.equal(bench.ok, true, bench.out)
  assert.match(bench.out, /12\/12 通过/)
})
