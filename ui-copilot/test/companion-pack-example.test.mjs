/**
 * 文档里的最小角色包（docs/examples/companion-pack-minimal）必须真的能被加载。
 *
 * 为什么要有这一条：造角色教程里的示例如果自己都加载不了，教程就是抄死的。
 * 它同时是 loadPack 的"最小可用输入"样本：只填必需字段（name）+ 常规字段，
 * 证明**不加代码**也能立起一个新角色。
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { loadPack } from '../lib/companion-pack.js'

const HERE = fileURLToPath(new URL('.', import.meta.url))
const EXAMPLE = join(HERE, '..', '..', 'docs', 'examples', 'companion-pack-minimal')

test('docs 里的最小角色包能加载：role.json / backstory.md / examples.md 都在', async () => {
  const pack = await loadPack(EXAMPLE)
  assert.ok(pack !== undefined, '最小示例包加载失败（role.json 缺 name 或不可解析？）')
  assert.equal(pack.role.name, '阿梨')
  assert.equal(pack.role.identity?.gender, '女')
  assert.ok((pack.history ?? '').length > 200, 'backstory 该读到')
  assert.ok((pack.examples ?? '').length > 200, 'examples 该读到')
  assert.equal(typeof pack.role.traits?.temperament?.openness, 'number')
})
