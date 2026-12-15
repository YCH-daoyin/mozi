/**
 * 两条路：被撞到（feel） vs 多给一点（gave）。
 *
 * 李师师 24 轮只攒下 1 件有分量的事——不是她不动情，是她的方式平台认不出来。
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { takeGave } from '../lib/companion-life.js'

test('她标了多给什么，才记账', () => {
  const r = takeGave('嗳，坐吧。\n<!--gave:把去年那支旧曲子头一回给人弹了-->')
  assert.equal(r.gave, '把去年那支旧曲子头一回给人弹了')
  assert.ok(!r.text.includes('<!--'))
})

test('没标就是没标（不是每句都要给）', () => {
  assert.equal(takeGave('嗳，茶还温着。').gave, '')
})

test('写坏的标记不会漏成正文', () => {
  const r = takeGave('嗳。\n<!--gave:多添了一次')
  assert.equal(r.gave, '', '没闭合的不认')
})
