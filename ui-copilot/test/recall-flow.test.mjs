/**
 * 召回流程测试（路由层唯一那条链）。
 * 顺序错一步都是静默错误，所以每条规则单独钉。
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { readFile } from 'node:fs/promises'

import { runRecallFlow } from '../lib/recall-flow.js'

const DAY = 86_400_000
const NOW = 1_700_000_000_000
const warm = { pleasure: 0.95, arousal: 0.9, dominance: 0.5 }

/** 假 provider：只回放给定记录，记录收到的 query 以便断言。 */
const fakeProvider = hits => {
  const calls = []
  return {
    calls,
    async recall(query) {
      calls.push(query)
      return hits
    },
  }
}

const rec = over => ({
  id: 'h1', kind: 'fact', text: '化工产线数据', at: NOW - DAY, importance: 0.6,
  similarity: 1, ...over,
})

test('粗筛要 3 倍：路由传 limit=10，provider 必须收到 30', async () => {
  const provider = fakeProvider([])
  await runRecallFlow({ provider, query: { tenantId: 't', userHandle: 'u', text: '化工产线数据' }, pad: warm, now: NOW, limit: 10 })
  assert.equal(provider.calls[0].limit, 30)
})

test('旧记录先迁移：lastRevealedAt 缺失时按 at 补齐，不是 0', async () => {
  const provider = fakeProvider([rec({ id: 'legacy', at: NOW - 30 * DAY })])
  const out = await runRecallFlow({ provider, query: { tenantId: 't', userHandle: 'u', text: '化工产线数据' }, pad: warm, now: NOW, limit: 5 })
  assert.equal(out.hits[0].lastRevealedAt, NOW - 30 * DAY, '缺失应等于创建时间，否则新记忆被饿死')
})

test('每条 hit 都带 parts（缺了 finalizeHits 会抛）', async () => {
  const provider = fakeProvider([rec({ id: 'a' }), rec({ id: 'b', kind: 'affect', affect: { pad: warm, intensity: 0.9, label: 'sweet', pinned: true } })])
  const out = await runRecallFlow({ provider, query: { tenantId: 't', userHandle: 'u', text: '化工产线数据' }, pad: warm, now: NOW, limit: 5 })
  for (const hit of out.hits) {
    assert.ok(hit.parts !== undefined, `${hit.id} 缺 parts`)
    assert.equal(typeof hit.parts.affect, 'number')
  }
})

test('PAD 为 undefined：用基线、padSource=baseline、parts.affect=0', async () => {
  const provider = fakeProvider([rec({ id: 'x', kind: 'affect', affect: { pad: warm, intensity: 0.9, label: 'sweet', pinned: true } })])
  const out = await runRecallFlow({ provider, query: { tenantId: 't', userHandle: 'u', text: '化工产线数据' }, pad: undefined, now: NOW, limit: 5 })
  assert.equal(out.padSource, 'baseline')
  assert.equal(out.hits[0].parts.affect, 0, 'baseline 与任何情绪都无共鸣方向，必须为 0')
  assert.equal(provider.calls[0].currentPad, undefined, '没 PAD 就不要编一个传给 provider')
})

test('PAD 来自真实状态：padSource=persona 且传入 provider', async () => {
  const provider = fakeProvider([rec({ id: 'x', kind: 'affect', affect: { pad: warm, intensity: 0.9, label: 'sweet', pinned: true } })])
  const out = await runRecallFlow({ provider, query: { tenantId: 't', userHandle: 'u', text: '化工产线数据' }, pad: warm, now: NOW, limit: 5 })
  assert.equal(out.padSource, 'persona')
  assert.deepEqual(provider.calls[0].currentPad, warm)
  assert.ok(out.hits[0].parts.affect > 0)
})

test('流程源码里不许出现 stimulate —— 那是测试逻辑混进生产', async () => {
  const source = await readFile(new URL('../src/recall-flow.ts', import.meta.url), 'utf8')
  assert.equal(source.includes('stimulate('), false, 'recall-flow.ts 出现了 stimulate(，PAD 必须来自真实状态或基线')
  assert.equal(source.includes('PAD_BASELINE'), true, '必须显式使用基线兜底')
})

test('路由唯一性：/copilot/memory/recall 在 index.ts 里只能注册一次', async () => {
  // 上一次同一路径注册了两遍（新 flow 与旧 provider 直连），
  // 谁生效取决于 webServer 的覆盖行为——那等于"新流程可能根本没跑"。
  const source = await readFile(new URL('../src/index.ts', import.meta.url), 'utf8')
  const count = source.split("path: '/copilot/memory/recall'").length - 1
  assert.equal(count, 1, `该路径必须只注册一次，实际 ${count} 次`)
})

test('隐私：路由不许有默认用户（源码层面禁止 guest / zhang 兜底）', async () => {
  const source = await readFile(new URL('../src/index.ts', import.meta.url), 'utf8')
  assert.equal(source.includes("'user-required'"), true, '必须显式拒绝缺 userHandle 的请求')
  const routeStart = source.indexOf("path: '/copilot/memory/recall'")
  // 边界取"下一条注册"，否则会把隔壁路由（专家对话）的代码算进本次检查。
  const routeEnd = source.indexOf('ctx.webServer.register({', routeStart)
  const route = source.slice(routeStart, routeEnd)
  for (const name of ['zhang', 'guest']) {
    assert.equal(route.includes(`'${name}'`), false, `召回路由里不许出现默认用户 ${name}`)
  }
})

test('隐私：专家对话不再读硬编码用户（源码级）', async () => {
  const source = await readFile(new URL('../src/index.ts', import.meta.url), 'utf8')
  const start = source.indexOf("path: '/copilot/expert/say'")
  const end = source.indexOf('ctx.webServer.register({', start)
  const route = source.slice(start, end)
  assert.equal(route.includes("'zhang'"), false, '专家对话不许再读具体某人的档案')
  assert.equal(route.includes('callerHandle'), true, '必须由调用方给 userHandle 才读档案')
})

test('货架不许堆僵尸卡：同名只留最新一张（源码级）', async () => {
  const source = await readFile(new URL('../src/index.ts', import.meta.url), 'utf8')
  const writeStart = source.indexOf('await writeRegistry([')
  const writeBlock = source.slice(writeStart, writeStart + 600)
  assert.equal(
    writeBlock.includes('row.name !== name'),
    true,
    '出货写 registry 时必须按名字去重，否则测试几十次后货架全是同名僵尸卡',
  )
})
