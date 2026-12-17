/**
 * 自我进化前后对比卷子（2026-12-17）：题面齐全、判分是纯函数（不靠人、不靠模型打分）。
 */
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'

import { judgeSelfBenchCase } from '../lib/self-bench.js'

const here = dirname(fileURLToPath(import.meta.url))

test('自我卷子：8 道题、id 不重复、每题有题面和判分条件', async () => {
  const bench = JSON.parse(await readFile(join(here, '..', 'benchmarks', 'self-bench.json'), 'utf8'))
  assert.ok(Array.isArray(bench.cases))
  assert.ok(bench.cases.length >= 10 && bench.cases.length <= 30, `题目数（现在 ${bench.cases.length}）`)
  const ids = bench.cases.map(c => c.id)
  assert.equal(new Set(ids).size, ids.length, 'id 不许重复')
  for (const c of bench.cases) {
    assert.ok(typeof c.prompt === 'string' && c.prompt.trim() !== '', c.id + ' 缺 prompt')
    assert.ok(c.check !== null && typeof c.check === 'object', c.id + ' 缺 check')
    assert.ok(['equals', 'regex', 'max-chars', 'number'].includes(c.check.kind), c.id + ' check.kind 不认识')
  }
})

test('自我卷子：判分四种 kind 都对（不靠人）', () => {
  assert.equal(judgeSelfBenchCase({ kind: 'equals', value: '{"ready":true}' }, '{"ready":true}\n'), true)
  assert.equal(judgeSelfBenchCase({ kind: 'equals', value: '{"ready":true}' }, '```json\n{"ready":true}\n```'), true, '围栏剥掉算过')
  assert.equal(judgeSelfBenchCase({ kind: 'equals', value: '甲乙丙丁戊' }, '甲乙丙丁戊啊'), false)
  assert.equal(judgeSelfBenchCase({ kind: 'regex', pattern: '[?？]' }, '你要弄哪一件？'), true)
  assert.equal(judgeSelfBenchCase({ kind: 'max-chars', value: 12 }, '我是鲁班'), true)
  assert.equal(judgeSelfBenchCase({ kind: 'max-chars', value: 5 }, '我是墨子作坊的鲁班师傅'), false)
  assert.equal(judgeSelfBenchCase({ kind: 'number', value: 221 }, '221'), true)
  assert.equal(judgeSelfBenchCase({ kind: 'number', value: 221 }, '答案是 221。'), true)
  assert.equal(judgeSelfBenchCase({ kind: 'number', value: 221 }, '220'), false)
})
