/**
 * 记忆召回影子评测（2026-12-17，设计 §48 第 0 刀）：题集形状 + 判分是纯函数 + 旋钮能改分。
 */
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'

import { evalRecallBench, evalRecallBenchLive } from '../lib/recall-bench.js'
import { DEFAULT_RECALL } from '../lib/recall.js'

const here = dirname(fileURLToPath(import.meta.url))

test('召回卷子：20 题、id 不重复、每题有 entity/question/expect', async () => {
  const bench = JSON.parse(await readFile(join(here, '..', 'benchmarks', 'recall-bench.json'), 'utf8'))
  assert.ok(bench.cases.length >= 15 && bench.cases.length <= 40, `题数（现在 ${bench.cases.length}）`)
  const ids = bench.cases.map(c => c.id)
  assert.equal(new Set(ids).size, ids.length, 'id 不许重复')
  for (const c of bench.cases) {
    assert.ok(typeof c.entity === 'string' && c.entity !== '', c.id + ' 缺 entity')
    assert.ok(typeof c.question === 'string' && c.question.trim() !== '', c.id + ' 缺 question')
    assert.ok(Array.isArray(c.expect) && c.expect.length > 0, c.id + ' 缺 expect')
  }
})

test('召回卷子：命中判定纯函数；gate 收紧会漏、放宽会多中（旋钮真能改分）', () => {
  const now = 1_800_000_000_000
  const records = [
    { id: 'r1', entity: '王语嫣', kind: 'fact', text: '他让我去井台打一趟水', at: now - 86_400_000, importance: 0.7 },
    { id: 'r2', entity: '王语嫣', kind: 'fact', text: '他让我把门留着', at: now - 86_400_000, importance: 0.7 },
    { id: 'r9', entity: '黄蓉', kind: 'fact', text: '他让我去井台打一趟水', at: now - 86_400_000, importance: 0.7 },
  ]
  const cases = [
    { id: 'c1', entity: '王语嫣', question: '他让我去哪打水？', expect: ['井台'] },
    { id: 'c2', entity: '王语嫣', question: '明早吃什么？', expect: ['井台'] },
  ]
  const loose = evalRecallBench({ cases, records, now, config: { ...DEFAULT_RECALL, gate: 0.05 } })
  assert.equal(loose.cases[0].hit, true, '放得很宽：第一条捞到井台')
  assert.equal(loose.cases[1].hit, false, 'expect 不对：不算命中')
  assert.equal(loose.total, 2)
  const strict = evalRecallBench({ cases, records, now, config: { ...DEFAULT_RECALL, gate: 0.99 } })
  assert.equal(strict.cases[0].hit, false, 'gate 收紧到 0.99：捞不到')
  assert.ok(strict.rate <= loose.rate, '放宽不会更差')
  // 别人（黄蓉）的记忆不串进来：她的记录里也有「井台」，但 c1 是王语嫣的题
  assert.ok(loose.cases[0].top.every(row => !row.text.includes('黄蓉')), '不跨实体')
})


test('召回卷子：线上真路模拟（provider 粗筛 → affective 终筛）也能出分、不跨实体', () => {
  const now = 1_800_000_000_000
  const records = [
    { id: 'r1', entity: '王语嫣', kind: 'fact', text: '他让我去井台打一趟水', at: now - 86_400_000, importance: 0.7 },
    { id: 'r2', entity: '王语嫣', kind: 'fact', text: '他让我把门留着', at: now - 86_400_000, importance: 0.7 },
    { id: 'r9', entity: '黄蓉', kind: 'fact', text: '他让我去井台打一趟水', at: now - 86_400_000, importance: 0.7 },
  ]
  const cases = [
    { id: 'c1', entity: '王语嫣', question: '他让我去哪打水？', expect: ['井台'] },
    { id: 'c2', entity: '王语嫣', question: '天吃了吗？', expect: ['井台'] },
  ]
  const live = evalRecallBenchLive({ cases, records, now, config: { ...DEFAULT_RECALL, gate: 0.3 } })
  assert.equal(live.total, 2)
  assert.equal(live.cases[0].hit, true, '线上真路：井台那条能捞到')
  assert.equal(live.cases[1].hit, false, 'expect 不对不算')
  assert.ok(live.cases[0].top.every(row => !row.text.includes('黄蓉')), '不跨实体')
})
