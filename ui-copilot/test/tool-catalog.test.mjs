/** 2026-12-15 17:48：渐进式工具披露目录（搜得到、空目录不炸）。 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { catalogAdd, catalogSearch, catalogNames } from '../lib/tool-catalog.js'

test('catalog：按词搜命中，空 query 限量返回', () => {
  catalogAdd({ name: 'workshop_read', description: '读项目文档或源码的一段' })
  catalogAdd({ name: 'workshop_run', description: '跑 build / test / bench' })
  const hits = catalogSearch('读 源码')
  assert.ok(hits.some(h => h.name === 'workshop_read'))
  assert.ok(catalogNames().includes('workshop_run'))
  assert.ok(catalogSearch('', 2).length <= 2)
  assert.equal(catalogSearch('不存在的词xyz').length, 0)
})

test('catalog：中文不分词也能搜到（两字滑窗），口语词也认', () => {
  catalogAdd({ name: 'workshop_run', description: '只跑白名单命令——test（单测）/ bench' })
  assert.ok(catalogSearch('读源码').some(h => h.name === 'workshop_read'))
  assert.ok(catalogSearch('跑测试').some(h => h.name === 'workshop_run'))
  assert.equal(catalogSearch('完全不相干的水词').length, 0)
})
