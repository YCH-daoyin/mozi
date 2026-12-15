import assert from 'node:assert/strict'
import { test } from 'node:test'

import { Context } from '@deepseek-ai/cordis'

import { apply, inject, name } from '../lib/index.js'

/**
 * The assembly line's guard, at the route.
 *
 * The UI renders a refusal; this is where the refusal is *decided*. If this test
 * passes and the screenshot shows red, the red is real.
 */

const provider = (name, capabilities, records = []) => ({
  manifest: { name, version: '0.1.0', capabilities },
  remember: async () => {},
  recall: async () => [],
  decay: async () => ({ pruned: 0 }),
  forget: async () => 0,
  stats: async () => ({ records: records.length }),
  snapshot: async () => records,
})

const EXACT = { associative: false, graph: false, vector: false, durable: true }
const ASSOCIATIVE = { associative: true, graph: false, vector: true, durable: false }

async function mount(providers) {
  const ctx = new Context()
  const routes = new Map()
  ctx.provide('webServer', {
    register: ({ path, handler }) => {
      routes.set(path, handler)
      return () => routes.delete(path)
    },
  })
  ctx.provide('connection', { authorizeIndex: () => true })
  ctx.provide('llm', {})
  ctx.provide('memoryProviders', {
    list: () => providers.map(item => item.manifest),
    get: name => providers.find(item => item.manifest.name === name),
  })
  await ctx.plugin({ name, inject, apply }, {
    enabled: true, provider: 'deepseek-ai', model: 'deepseek-chat', timeoutMs: 5_000,
    logEveryCall: false, prefix: '[t]', budgetEntryId: 'tenant-budget', writeRoles: ['admin'],
    reloadTimeoutMs: 1_000, reloadPollMs: 10,
    recall: { episodeHalfLifeDays: 7, preferenceHalfLifeDays: 90, factHalfLifeDays: 365, similarityGate: 0.55, importanceBoost: 0.5, limit: 5 },
    initiative: { threshold: 0.55, cooldownHours: 24, threadCap: 3, absenceFullDays: 7, staleDays: 14, dismissCooldownHours: 72, dismissPenalty: 0.4, dismissWindowDays: 30 },
  })
  return routes
}

const fakeRes = () => ({
  status: 0,
  body: '',
  statusCode: 0,
  headers: {},
  writeHead(code, headers) { this.statusCode = code; this.headers = headers ?? {} },
  setHeader(name, value) { this.headers[name] = value },
  end(value) { this.body = value },
  writableEnded: false,
  on() {},
})

const fakeReq = payload => ({
  method: 'POST',
  async *[Symbol.asyncIterator]() {
    yield Buffer.from(JSON.stringify(payload))
  },
})

const post = async (routes, payload) => {
  const res = fakeRes()
  await routes.get('/copilot/factory/attach')(fakeReq(payload), res)
  return { status: res.statusCode, body: JSON.parse(res.body) }
}

test('the route lists what is mounted, and refuses an exact job an associative engine', async () => {
  const routes = await mount([provider('mem-sqlite', EXACT), provider('mem-neural', ASSOCIATIVE)])

  const res = fakeRes()
  await routes.get('/copilot/factory/providers')({ method: 'GET', url: '/copilot/factory/providers', headers: {} }, res)
  const list = JSON.parse(res.body)
  assert.deepEqual(list.providers.map(item => item.name).sort(), ['mem-neural', 'mem-sqlite'])
  /**
   * 岗位已删：精度要求跟着"干什么的"走（工作的要精确，陪人的可以联想）。
   * 这里验的是"干活的被拒、陪人的放行"，不再验"某个岗位要求精确"。
   */
  assert.equal(list.roles, undefined)

  const refused = await post(routes, { purpose: 'work', provider: 'mem-neural' })
  assert.equal(refused.status, 409)
  assert.equal(refused.body.code, 'requires-exact-memory')
  assert.match(refused.body.detail, /绝对精确/)

  const allowed = await post(routes, { purpose: 'companion', provider: 'mem-neural' })
  assert.equal(allowed.status, 200)
  assert.equal(allowed.body.ok, true)
})

test('a swap with memories in the old engine comes back with what it costs', async () => {
  const records = [
    { id: 'a', tenantId: 't', userHandle: 'u', kind: 'episode', text: '化工产线数据', at: 1, importance: 0.5 },
    { id: 'b', tenantId: 't', userHandle: 'u', kind: 'episode', text: '那段代码', at: 2, importance: 0.5 },
    { id: 'c', tenantId: 't', userHandle: 'u', kind: 'episode', text: '今天有点累', at: 3, importance: 0.8 },
  ]
  const routes = await mount([
    provider('mem-sqlite', EXACT),
    provider('mem-neural', ASSOCIATIVE, records),
  ])
  const answer = await post(routes, { roleId: 'companion', provider: 'mem-sqlite', previous: 'mem-neural' })
  assert.equal(answer.status, 200)
  assert.equal(answer.body.migration.total, 3)
  assert.equal(answer.body.migration.lossy, true)
  assert.deepEqual(answer.body.migration.loss, ['lose-association'])
})
