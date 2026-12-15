/**
 * 记忆两套预设：**干活的和陪人的，行为必须真的不一样**。
 *
 * 这一组防的是"两个名字、一套行为"——那种预设等于没做。
 */
import assert from 'node:assert/strict'
import test from 'node:test'

import { KNOB_OPTIONS, arrange, orderOf, resolvePolicy } from '../lib/mem-profile.js'

test('陪伴型门槛更高：宁可少记，也别把每句都记成档案', () => {
  const work = resolvePolicy('work')
  const companion = resolvePolicy('companion')
  assert.ok(companion.writeFloor > work.writeFloor, '陪伴型的写入门槛该更高')
})

test('干活型先看事实，陪伴型先看"他讲过的事"', () => {
  const work = resolvePolicy('work')
  const companion = resolvePolicy('companion')
  assert.equal(orderOf('fact', work), 0)
  assert.equal(orderOf('episode', companion), 0)
  assert.ok(orderOf('episode', work) > orderOf('fact', work))
})

test('同一批记忆，两套预设排出来的顺序不同', () => {
  const rows = [{ kind: 'episode', text: '他讲过的事' }, { kind: 'fact', text: '事实' }]
  assert.deepEqual(arrange(rows, resolvePolicy('work')).map(r => r.kind), ['fact', 'episode'])
  assert.deepEqual(arrange(rows, resolvePolicy('companion')).map(r => r.kind), ['episode', 'fact'])
})

test('陪伴型可以主动提旧事，干活型默认不翻旧账', () => {
  assert.equal(resolvePolicy('work').mayRaiseOld, false)
  assert.equal(resolvePolicy('companion').mayRaiseOld, true)
  assert.equal(resolvePolicy('companion', { mentionOld: 'never' }).mayRaiseOld, false)
})

test('旋钮"尽量都记"会放宽门槛、也允许多看几条', () => {
  const little = resolvePolicy('work', { remember: 'little' })
  const most = resolvePolicy('work', { remember: 'most' })
  assert.ok(most.writeFloor < little.writeFloor)
  assert.ok(most.maxCards > little.maxCards)
})

test('给用户看的旋钮只说得出后果的三根，没有引擎、没有阈值', () => {
  assert.deepEqual(Object.keys(KNOB_OPTIONS).sort(), ['fade', 'mentionOld', 'remember'])
  const text = JSON.stringify(KNOB_OPTIONS)
  assert.doesNotMatch(text, /sqlite|向量|neo4j|阈值|gate/i)
})
