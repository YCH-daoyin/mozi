/**
 * 投稿模板（docs/examples/companion-pack-template）必须真的能被加载。
 *
 * 跟 companion-pack-example.test.mjs 一个道理：教程/模板里的东西自己都加载不了，别人照着抄就是踩坑。
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { loadPack } from '../lib/companion-pack.js'

const HERE = fileURLToPath(new URL('.', import.meta.url))
const TEMPLATE = join(HERE, '..', '..', 'docs', 'examples', 'companion-pack-template')

test('docs 里的角色包投稿模板能加载：role.json / backstory.md / examples.md / look.json 都在', async () => {
  const pack = await loadPack(TEMPLATE)
  assert.ok(pack !== undefined, '模板加载失败（role.json 缺 name 或不可解析？）')
  assert.equal(pack.role.id, 'template')
  assert.equal(pack.role.name, '新角色')
  assert.ok((pack.history ?? '').length > 50, 'backstory 该读到')
  assert.ok((pack.examples ?? '').length > 50, 'examples 该读到')
  assert.equal(typeof pack.role.traits?.temperament?.openness, 'number')
})
