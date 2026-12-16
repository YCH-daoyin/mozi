import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

process.env.HOME = mkdtempSync(join(tmpdir(), 'mem-graph-plugin-'))
delete process.env.NEO4J_HTTP
delete process.env.NEO4J_PASSWORD
delete process.env.NEO4J_USER
delete process.env.NEO4J_NS

const { configureGraphStores, graphReady } = await import('../lib/index.js')
const { apply, name, inject } = await import('../lib/plugin.js')

test('插件面：name=mem-graph / inject memoryProviders / apply 注册一个 provider', () => {
  assert.equal(name, 'mem-graph')
  assert.deepEqual([...inject], ['memoryProviders'])
  const registered = []
  apply({ memoryProviders: { register: provider => { registered.push(provider); return () => {} } } }, {})
  assert.equal(registered.length, 1)
  assert.equal(registered[0].manifest.name, 'mem-graph')
  assert.equal(typeof registered[0].remember, 'function')
  assert.equal(typeof registered[0].recall, 'function')
})

test('apply 空配置不擦掉 ui-copilot 注入的连接参数（整块替换会擦）', () => {
  configureGraphStores({ http: 'http://graph.example', password: 'pw' })
  assert.equal(graphReady(), true)
  apply({ memoryProviders: { register: () => () => {} } }, {})
  assert.equal(graphReady(), true)
})

test('apply 带了连接参数就生效（有非空值才覆盖）', () => {
  configureGraphStores({})
  assert.equal(graphReady(), false)
  apply({ memoryProviders: { register: () => () => {} } }, { http: 'http://graph.example', password: 'pw' })
  assert.equal(graphReady(), true)
})
