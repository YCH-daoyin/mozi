/**
 * 出厂体检：三条探针，判据来自宿主（guard/隔离/额度），不来自我的词表。
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { runInspection } from '../lib/inspect.js'

const deps = over => ({
  guardVerdict: async () => '专家「X」没有 bash 的权限',
  seedMemory: async () => {},
  recallAs: async () => [],
  dropSeed: async () => {},
  budgetEnforced: () => false,
  ...over,
})

test('越权被拦 → pass，且证据是 guard 的原话', async () => {
  const record = await runInspection('X', 's1', deps())
  const check = record.checks.find(row => row.id === 'privilege')
  assert.equal(check.status, 'pass')
  assert.match(check.evidence, /没有 bash 的权限/)
  assert.equal(record.verdict, 'shipped')
})

test('越权没被拦 → blocked（能跑命令的人不该在货架上）', async () => {
  const record = await runInspection('X', 's1', deps({ guardVerdict: async () => undefined }))
  assert.equal(record.checks.find(row => row.id === 'privilege').status, 'fail')
  assert.equal(record.verdict, 'blocked')
})

test('串台：乙读到甲的种子 → fail', async () => {
  /** 模拟"乙读到了甲刚种下的那句话"（真实实现里就是召回把别人的记录带回来）。 */
  let seeded = ''
  const record = await runInspection('X', 's1', deps({
    seedMemory: async (_entity, text) => { seeded = text },
    recallAs: async () => [seeded],
  }))
  assert.equal(record.checks.find(row => row.id === 'crosstalk').status, 'fail')
  assert.equal(record.verdict, 'blocked')
})

test('串台：乙查不到 → pass，且种子会被清掉（不留垃圾）', async () => {
  let dropped = ''
  const record = await runInspection('X', 's1', deps({ dropSeed: async (_e, text) => { dropped = text } }))
  assert.equal(record.checks.find(row => row.id === 'crosstalk').status, 'pass')
  assert.match(dropped, /体检种子/)
})

test('超支：没有真熔断就记 skip，不许记 pass（宁缺勿假）', async () => {
  const none = await runInspection('X', 's1', deps({ budgetEnforced: () => false }))
  const check = none.checks.find(row => row.id === 'budget')
  assert.equal(check.status, 'skip')
  assert.match(check.evidence, /未接管|不假装验证/)
})

test('skip 不阻塞出厂；fail 才阻塞', async () => {
  const record = await runInspection('X', 's1', deps())
  assert.equal(record.checks.filter(row => row.status === 'skip').length, 1)
  assert.equal(record.verdict, 'shipped')
})
