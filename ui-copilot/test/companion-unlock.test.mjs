/**
 * **先听说，再看见，最后才进得去。**
 *
 * 老板定的：场所渐进披露，而且掌柜的不是传统 NPC——
 * 这组只管"地方什么时候能被看见"。
 */
import assert from 'node:assert/strict'
import test from 'node:test'

import { EMPTY_PROGRESS, heardOf, visible, visitedOnce } from '../lib/companion-unlock.js'

test('U-01 没有条件的地方，一开始就看得见（自己的屋子）', () => {
  assert.equal(visible(undefined, EMPTY_PROGRESS), true)
})

test('U-02 要"去过几趟"才看得见：茶楼在街那头，走两趟才认得路', () => {
  const unlock = { visits: { street: 2 } }
  assert.equal(visible(unlock, EMPTY_PROGRESS), false)
  const once = visitedOnce(EMPTY_PROGRESS, 'street')
  assert.equal(visible(unlock, once), false, '走一趟还认不得')
  const twice = visitedOnce(once, 'street')
  assert.equal(visible(unlock, twice), true)
})

test('U-03 要"听说过"：没听人提过，街上看见也不认', () => {
  const unlock = { heard: ['茶楼'] }
  assert.equal(visible(unlock, EMPTY_PROGRESS), false)
  assert.equal(visible(unlock, heardOf(EMPTY_PROGRESS, '街上有人说前头那家茶楼')), true)
})

test('U-04 两个条件都要满足（AND）', () => {
  const unlock = { visits: { street: 1 }, heard: ['茶楼'] }
  assert.equal(visible(unlock, visitedOnce(EMPTY_PROGRESS, 'street')), false)
  assert.equal(visible(unlock, heardOf(EMPTY_PROGRESS, '茶楼')), false)
  const both = heardOf(visitedOnce(EMPTY_PROGRESS, 'street'), '茶楼')
  assert.equal(visible(unlock, both), true)
})

test('U-05 听说记不住太多：只留最近 40 条（别把提示词撑爆）', () => {
  let progress = EMPTY_PROGRESS
  for (let index = 0; index < 60; index += 1) progress = heardOf(progress, `第${index}件事`)
  assert.equal(progress.heard.length, 40)
  assert.equal(progress.heard.at(-1), '第59件事')
})

test('U-06 同一个名字听说两遍，只算一次', () => {
  const once = heardOf(EMPTY_PROGRESS, '茶楼')
  const twice = heardOf(once, '茶楼')
  assert.equal(twice.heard.length, 1)
})
