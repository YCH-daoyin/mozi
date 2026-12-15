/**
 * **反思里的"人"要对得上号。**
 *
 * 2026-12-14 19:3x 翻数据翻出来的三件事，全是同一个根——
 * 她写下的东西，回不到该回的地方：
 *
 * 一、提示词让她写 `[person:他]`，落盘就是 target="他"，而读的时候问 `'老板'` → 对不上；
 * 二、同一个人被写成"赵"/"赵甲"/"他"，各开一条关系，把"她怎么看老板"拆成三份；
 * 三、"我自己那点没办成的"这种半句话也被当成一个人，开了一条关系；
 * 四、反思表 `ORDER BY at ASC LIMIT 300`——攒到 386 条时，**最近 86 条从她眼前消失**。
 */
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { aboutPerson, parseReflections, resolvePerson } from '../lib/companion-reflect.js'
import { insertReflection, selectReflections, stateDb } from '../lib/companion-store.js'

const NOW = new Date('2026-12-14T19:40:00+08:00').getTime()
const ALIASES = {
  owner: ['老板', '他', 'owner', '赵甲', '赵'],
  known: ['黄蓉', '李师师', '吴掌柜'],
}

test('老板的几种写法归一成同一个人', () => {
  for (const raw of ['他', '老板', '赵甲', '赵']) {
    assert.deepEqual(resolvePerson(raw, ALIASES), { who: 'owner', ok: true }, raw)
  }
  assert.deepEqual(resolvePerson('黄蓉', ALIASES), { who: '黄蓉', ok: true })
  /** 引号、括号顺手褪掉（她有时会写「黄蓉」）。 */
  assert.deepEqual(resolvePerson('「黄蓉」', ALIASES), { who: '黄蓉', ok: true })
})

test('不是人的名字：认不出来就不署名，但话还留着', () => {
  assert.equal(resolvePerson('我自己那点没办成的', ALIASES).ok, false)
  assert.equal(resolvePerson('路人甲', ALIASES).ok, false)
  assert.equal(resolvePerson('', ALIASES).ok, false)

  const rows = parseReflections(
    'x',
    0,
    NOW,
    ALIASES,
  )
  assert.equal(rows.length, 0)

  const parsed = parseReflections([
    '[person:我自己那点没办成的] 我自己转了一下午，没一件算事。 [1] <!--regard:0-->',
    '[person:赵甲] 他听得出我留了半句。 [1] <!--regard:+0.3-->',
  ].join('\n'), 1, NOW, ALIASES)
  const unknown = parsed.find(row => row.text.includes('转了一下午'))
  assert.ok(unknown !== undefined)
  assert.equal(unknown.kind, 'person')
  assert.equal(unknown.target, undefined, '认不出来的不署名')
  assert.equal(unknown.targetRaw, '我自己那点没办成的', '原样留着，好查')

  const known = parsed.find(row => row.text.includes('留了半句'))
  /**
   * 归一到**用户的固定 id**（`USER_ID`，现在的字面值是 "owner"），不是"老板"两个字。
   */
  assert.equal(known.target, 'owner', '赵甲 → 用户 id')
})

test('不给名册时照旧（老调用不被改坏）', () => {
  const parsed = parseReflections('[person:赵甲] 他听得出。 [1]', 1, NOW)
  assert.equal(parsed[0].target, '赵甲')
})

test('读的时候按名单认：他 / 老板 / 赵甲 都算数', () => {
  const rows = [
    { at: 1, kind: 'person', text: '一句关于他的。', cited: [1], target: '他' },
    { at: 2, kind: 'person', text: '一句用姓的。', cited: [1], target: '赵' },
    { at: 3, kind: 'person', text: '一句关于黄蓉的。', cited: [1], target: '黄蓉' },
  ]
  const got = aboutPerson(rows, ['老板', '他', '赵甲', '赵'])
  assert.match(got, /一句关于他的/)
  assert.match(got, /一句用姓的/)
  assert.doesNotMatch(got, /黄蓉/)
})

test('反思表取最近的 300 条，不是最早的 300 条', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'reflect-limit-'))
  try {
    const db = stateDb(join(dir, 'state.db'))
    for (let i = 1; i <= 310; i += 1) {
      insertReflection(db, '某人', { at: i, kind: 'self', body: `第 ${i} 条`, cited: [1] })
    }
    const rows = selectReflections(db, '某人')
    assert.equal(rows.length, 300)
    assert.ok(rows.some(row => row.body === '第 310 条'), '最新的一条必须在')
    assert.ok(!rows.some(row => row.body === '第 1 条'), '最早的可以被挤掉')
    /** 仍旧按时间正序给（调用方靠这个）。 */
    assert.equal(rows[0].body, '第 11 条')
    assert.equal(rows[rows.length - 1].body, '第 310 条')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('trace 同样取窗口里最新的，不是最早的', async () => {
  const { selectTrace } = await import('../lib/companion-store.js')
  const dir = await mkdtemp(join(tmpdir(), 'trace-limit-'))
  try {
    const db = stateDb(join(dir, 'state.db'))
    for (let i = 1; i <= 20; i += 1) {
      db.prepare('INSERT INTO trace (entity, at, kind, summary) VALUES (?, ?, ?, ?)').run('某人', i, 'speak', `第 ${i} 条`)
    }
    const rows = selectTrace(db, '某人', 0, 100, 5)
    assert.equal(rows.length, 5)
    assert.equal(rows[0].summary, '第 16 条')
    assert.equal(rows[rows.length - 1].summary, '第 20 条')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
