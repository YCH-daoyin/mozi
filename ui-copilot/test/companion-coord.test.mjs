/**
 * 坐标层：他是谁。
 *
 * 2026-11-26 那天他问"我是谁"，她翻回四条"聊过名字的话"，
 * 唯独没有"我姓赵"——因为向量库按词义远近排，那句话孤零零的，排不过闲聊。
 *
 * 这一组钉住四件事：
 * 一、**他说的才抽**：问句、假设句、"我是说"都不算；
 * 二、**后来的覆盖前面的**，但覆盖要看得见；
 * 三、**空着不编**：没听过就一个字不给；
 * 四、**这一层不衰减**：没有半衰期、没有相似度，写了就在。
 */
import assert from 'node:assert/strict'
import test from 'node:test'

import { coordPrompt, harvestCoord, mergeCoord } from '../lib/companion-coord.js'

const NOW = 1_800_000_000_000
const empty = { facts: [], updatedAt: 0 }

test('「我姓赵」抽得出来——这就是那天丢掉的那句', () => {
  assert.deepEqual(harvestCoord('我姓赵'), [{ key: 'surname', value: '赵' }])
})

test('问句不是宣告：他问"我是谁"，不该被当成他说了自己是谁', () => {
  assert.deepEqual(harvestCoord('我是谁？'), [])
  assert.deepEqual(harvestCoord('我叫什么来着？'), [])
})

test('「我是说」「我不是那个意思」不是身份', () => {
  assert.deepEqual(harvestCoord('我是说，你先别急'), [])
  assert.deepEqual(harvestCoord('我不是那个意思'), [])
})

test('全名和岁数', () => {
  assert.deepEqual(harvestCoord('我叫赵春华'), [{ key: 'fullname', value: '赵春华' }])
  assert.deepEqual(harvestCoord('我今年三十五岁'), [{ key: 'age', value: '三十五' }])
})

test('在哪儿：只认明确说法，不认"我在想"', () => {
  assert.deepEqual(harvestCoord('我在深圳'), [{ key: 'where', value: '深圳' }])
  assert.deepEqual(harvestCoord('我在想你说的话'), [])
})

test('后来的覆盖前面的，旧的留在 before 里', () => {
  const first = mergeCoord(empty, [{ key: 'surname', value: '赵' }], NOW, '我姓赵')
  assert.equal(first.coord.facts.length, 1)
  const second = mergeCoord(first.coord, [{ key: 'surname', value: '李' }], NOW + 1000, '我姓李')
  assert.equal(second.coord.facts.length, 1, '同一个键只留一条')
  assert.equal(second.coord.facts[0]?.value, '李')
  assert.equal(second.changed[0]?.before, '赵', '改口要看得见')
})

test('不同键互不覆盖', () => {
  const a = mergeCoord(empty, [{ key: 'surname', value: '赵' }], NOW, '我姓赵')
  const b = mergeCoord(a.coord, [{ key: 'where', value: '深圳' }], NOW + 1, '我在深圳')
  assert.equal(b.coord.facts.length, 2)
})

test('一模一样的话再说一遍，不算变', () => {
  const a = mergeCoord(empty, [{ key: 'surname', value: '赵' }], NOW, '我姓赵')
  const b = mergeCoord(a.coord, [{ key: 'surname', value: '赵' }], NOW + 1, '我姓赵')
  assert.equal(b.changed.length, 0)
})

test('提示词里是他的事，不是字段名', () => {
  const coord = { facts: [{ key: 'surname', value: '赵', said: '我姓赵', at: NOW }], updatedAt: NOW }
  const text = coordPrompt(coord)
  assert.match(text, /他的姓：赵/)
  assert.doesNotMatch(text, /surname/)
})

test('什么都没有就一个字都不给（宁可空着，不替她编）', () => {
  assert.equal(coordPrompt(empty), '')
})
