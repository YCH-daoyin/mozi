/**
 * 存储连接可以从 profile config 下发（2026-12-16）。
 *
 * 踩过的坑：chroma / neo4j / pg 的地址与凭据原来只认 `~/.dsh/ui-copilot/*.env`
 * （路径按 homedir() 写死）和环境变量 —— host 与数据库不在同一台机器就断。
 * 这一组钉三件事：
 *  1. 没配、没有 env 文件 → 不该假装连上了（graphReady() false）；
 *  2. 从 config 注入了 → 认（graphReady() true / openGraph().ready true）；
 *  3. 空串 = 没配，不覆盖老读法（向后兼容）。
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { configureGraphStores, graphReady, chromaReady } from '../lib/companion-graph.js'
import { configureWritingStores, openGraph } from '../lib/writing-store.js'

/** 把 HOME 指到一个空目录：没有 ~/.dsh/ui-copilot/*.env。 */
function withEmptyHome(fn) {
  const oldHome = process.env.HOME
  const oldHttp = process.env.NEO4J_HTTP
  const oldPw = process.env.NEO4J_PASSWORD
  delete process.env.NEO4J_HTTP
  delete process.env.NEO4J_PASSWORD
  process.env.HOME = mkdtempSync(join(tmpdir(), 'mozi-home-'))
  try { fn() } finally {
    if (oldHome === undefined) delete process.env.HOME; else process.env.HOME = oldHome
    if (oldHttp === undefined) delete process.env.NEO4J_HTTP; else process.env.NEO4J_HTTP = oldHttp
    if (oldPw === undefined) delete process.env.NEO4J_PASSWORD; else process.env.NEO4J_PASSWORD = oldPw
    configureGraphStores({})
    configureWritingStores({})
  }
}

test('S1 没配置、没有 env 文件 → 不算连上', () => {
  withEmptyHome(() => {
    configureGraphStores({})
    assert.equal(graphReady(), false)
  })
})

test('S2 profile config 注入 neo4j 连接 → graphReady 认它（不用 env 文件）', () => {
  withEmptyHome(() => {
    configureGraphStores({ http: 'http://graph.example:7474', password: 'pw' })
    assert.equal(graphReady(), true)
    configureGraphStores({})
    assert.equal(graphReady(), false, '空 = 不覆盖，应回到"没配"')
  })
})

test('S3 chroma 可以只靠 config 关掉（不必改环境变量）', () => {
  configureGraphStores({})
  assert.equal(chromaReady(), true)
  configureGraphStores({ chromaDisabled: true })
  assert.equal(chromaReady(), false)
  configureGraphStores({})
})

test('S4 writing-store 的图通道也读 config（不再只认 neo4j.env）', () => {
  withEmptyHome(() => {
    configureWritingStores({})
    assert.equal(openGraph().ready, false)
    configureWritingStores({ neo4j: { NEO4J_HTTP: 'http://graph.example:7474', NEO4J_PASSWORD: 'pw' } })
    assert.equal(openGraph().ready, true)
  })
})
