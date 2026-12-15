/**
 * 工作记忆：七个槽，按显著度抢位，不刷新就掉出去。
 *
 * 这一层以前完全没有——她只记得住窗口里还没被裁掉的几句，
 * 所以每轮都像换了个脑子。
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { compete, decaySlots, mindPrompt, salienceOf, MIND_SLOTS, MIND_FLOOR } from '../lib/companion-mind.js'

const NOW = 1.8e12
const slot = (i, content, salience, source = 'heard', at = NOW) => ({ slot: i, content, salience, source, at })

test('七个槽：第八件抢不过就进不来', () => {
  let slots = []
  for (let i = 0; i < 7; i += 1) slots = compete(slots, { content: `事${i}`, source: 'heard', salience: 0.5 }, NOW)
  assert.equal(slots.length, 7)
  const before = slots.map(s => s.content)
  slots = compete(slots, { content: '很轻的一件事', source: 'heard', salience: 0.2 }, NOW)
  assert.deepEqual(slots.map(s => s.content).sort(), before.sort(), '轻的进不来')
  slots = compete(slots, { content: '被踩到底线', source: 'feel', salience: 0.95 }, NOW)
  assert.equal(slots.length, 7, '重的能挤掉一个')
  assert.ok(slots.some(s => s.content === '被踩到底线'))
})

test('同一件事再次出现是刷新，不是再占一槽', () => {
  let slots = [slot(0, '他说他会来', 0.5)]
  slots = compete(slots, { content: '他说他会来', source: 'heard', salience: 0.5 }, NOW + 60_000)
  assert.equal(slots.length, 1)
  assert.ok(slots[0].salience > 0.5, '刷新要涨')
})

test('不刷新就会掉出去（熵增）', () => {
  let slots = [slot(0, '一件小事', 0.3)]
  for (let i = 0; i < 20; i += 1) slots = decaySlots(slots)
  assert.equal(slots.length, 0, '二十轮没想起，就该忘了')
})

test('分数最高那条排在第一位（她最挂心的）', () => {
  let slots = [slot(0, '闲话', 0.3), slot(1, '被踩到底线', 0.9)]
  slots = compete(slots, { content: '他问了一句', source: 'heard', salience: 0.5 }, NOW)
  assert.equal(slots[0].content, '被踩到底线')
  assert.equal(slots[0].slot, 0)
})

test('没在想事的时候，不硬塞一句"你正在想事"', () => {
  assert.equal(mindPrompt([], NOW), '')
  assert.equal(mindPrompt([slot(0, 'x', 0.05)], NOW), '')
})

test('挂着的要能读出来，且不说该不该挂', () => {
  const text = mindPrompt([slot(0, '我说了两回手', 0.8, 'feel', NOW - 5 * 60_000)], NOW)
  assert.ok(text.includes('我说了两回手'))
  assert.ok(text.includes('5 分钟前'))
  assert.ok(!/应该|不该|必须/.test(text), '不能替她判断')
})

test('显著度按事实给：被踩比闲聊重', () => {
  assert.ok(salienceOf('feel', 0.8) > salienceOf('heard', 0))
  assert.ok(salienceOf('her-self') > salienceOf('memory'))
})
