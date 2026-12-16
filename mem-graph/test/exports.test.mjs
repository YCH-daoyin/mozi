import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

/**
 * 连接层搬到这里的第一件事：**没配好就说没配好**（降级为 false，不假装连上）。
 *
 * 用空的 HOME，免得读到本机 `~/.dsh/ui-copilot/*.env`。
 */
process.env.HOME = mkdtempSync(join(tmpdir(), 'mem-graph-home-'))
delete process.env.NEO4J_HTTP
delete process.env.NEO4J_PASSWORD
delete process.env.NEO4J_USER
delete process.env.NEO4J_NS
delete process.env.CHROMA_URL
delete process.env.OLLAMA_EMBED_URL

const graph = await import('../lib/index.js')

test('图记忆的四种样态（原话/信念/关系/见闻）的入口都在 mem-graph 包里', () => {
  for (const fn of ['noteUtterance', 'noteBelief', 'noteWorld', 'noteRelationEvent',
    'beliefAbout', 'beliefHistory', 'relationHistory', 'worldOf', 'entitiesOf',
    'recentWords', 'semanticRecall', 'reconcileChroma', 'mentionsIn', 'isSameQuestion']) {
    assert.equal(typeof graph[fn], 'function', `缺 ${fn}`)
  }
  assert.equal(typeof graph.configureGraphStores, 'function')
  assert.equal(typeof graph.configureWritingStores, 'function')
  assert.equal(typeof graph.openPg, 'function')
  assert.equal(typeof graph.openGraph, 'function')
})

test('没有配置时：图库 / PG 老实说"没就绪"；Chroma 只有显式关掉才说 false', async () => {
  assert.equal(graph.graphReady(), false)
  assert.equal((await graph.openPg()).ready, false)
  assert.equal(graph.openGraph().ready, false)
  graph.configureGraphStores({ chromaDisabled: true })
  assert.equal(graph.chromaReady(), false)
  graph.configureGraphStores({})
})

test('写不进去不拦人：四个入口都返回 false，不抛异常', async () => {
  const at = Date.now()
  assert.equal(await graph.noteUtterance('a', 'user', '今晚的月亮很亮，风也不冷，我们慢慢走回去。', at), false)
  assert.equal(await graph.noteBelief('a', 'boss', '他说过会回来', 0.7, at), false)
  assert.equal(await graph.noteWorld('a', '茶馆过午就散', 'rule', at), false)
  assert.equal(await graph.noteRelationEvent('a', 'boss', '陌生', '熟络', '一起吃过饭', at), false)
})

test('纯规则不依赖连接：mentionsIn / isSameQuestion', () => {
  assert.deepEqual(graph.mentionsIn('老赵和黄蓉去了茶馆', ['老赵', '黄蓉', '茶馆']), ['老赵', '黄蓉', '茶馆'])
  assert.equal(graph.isSameQuestion('今天天气怎么样', '今天天气怎么样？'), true)
})
