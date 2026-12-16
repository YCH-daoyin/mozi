import assert from 'node:assert/strict'
import { test } from 'node:test'

import { sweepMemoryDecay } from '../lib/memory-decay.js'

/**
 * R4：契约的第三个动词 `decay()` 真的有人调（以前全仓无生产调用）。
 */

test('没挂 hub：什么都不做，返回 []', async () => {
  assert.deepEqual(await sweepMemoryDecay(undefined), [])
})

test('只调有 decay 的 provider；没实现的跳过；now 原样传过去', async () => {
  const calls = []
  const hub = {
    list: () => [{ name: 'mem-sqlite' }, { name: 'mem-graph' }, { name: 'no-decay' }],
    get: name => ({
      'mem-sqlite': { decay: async now => { calls.push(['mem-sqlite', now]); return { pruned: 3 } } },
      'mem-graph': { decay: async now => { calls.push(['mem-graph', now]); return { pruned: 0 } } },
      'no-decay': { remember: async () => {} },
    })[name],
  }
  const reports = await sweepMemoryDecay(hub, 1700000000000)
  assert.deepEqual(reports, [
    { provider: 'mem-sqlite', pruned: 3 },
    { provider: 'mem-graph', pruned: 0 },
  ])
  assert.deepEqual(calls, [['mem-sqlite', 1700000000000], ['mem-graph', 1700000000000]])
})

test('一个 provider 抛了：记下 failed，不带走后面的', async () => {
  const hub = {
    list: () => [{ name: 'bad' }, { name: 'good' }],
    get: name => (name === 'bad'
      ? { decay: async () => { throw new Error('boom') } }
      : { decay: async () => ({ pruned: 1 }) }),
  }
  const reports = await sweepMemoryDecay(hub, 1)
  assert.equal(reports.length, 2)
  assert.equal(reports[0].provider, 'bad')
  assert.match(reports[0].failed ?? '', /boom/)
  assert.deepEqual(reports[1], { provider: 'good', pruned: 1 })
})
