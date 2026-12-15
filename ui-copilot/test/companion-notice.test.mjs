/**
 * 留意：**什么会跳出来。**
 *
 * 老板 20:29："那种要求几次才能看到店铺开门是很傻的设定。
 * 她留意什么哪些就应该自动在场，这才是对的。不饿了的时候看到饭店也视而不见。"
 *
 * 这组测试守两层区别：
 * - **在不在**：由空间决定（街上永远有米铺）
 * - **跳不跳出来**：由她当下缺什么决定
 */
import assert from 'node:assert/strict'
import test from 'node:test'

import { noticedLine, noticedOf } from '../lib/companion-notice.js'

const places = [
  { id: 'grain', name: '米铺' },
  { id: 'teahouse', name: '茶楼' },
  { id: 'cloth', name: '布庄' },
  { id: 'goldsmith', name: '金银铺' },
  { id: 'bathhouse', name: '澡堂' },
]
const thresholds = { hunger: 0.7, thirst: 0.7, cleanliness: 0.8, comfort: 0.5, belonging: 0.6, curiosity: 0.5 }
const stock = { rice: 8, firewood: 8, charcoal: 3, oil: 3, coat: 2 }
const purse = { silver: 0, coins: 50 }
const quiet = { hunger: 0.1, thirst: 0.1, cleanliness: 0.1, comfort: 0.1, belonging: 0.2, curiosity: 0.2 }

const run = (over = {}) => noticedOf({
  places, here: 'street', desires: quiet, stock, purse, thresholds, ...over,
})

test('不饿不渴、家里什么都有 → 一个都不跳（饭店在眼前也视而不见）', () => {
  assert.deepEqual(run(), [])
})

test('饿到六成 → 米铺跳出来', () => {
  const found = run({ desires: { ...quiet, hunger: 0.65 } })
  assert.ok(found.some(row => row.id === 'grain'))
})

test('渴了 → 茶楼跳出来，米铺不跳', () => {
  const found = run({ desires: { ...quiet, thirst: 0.65 } })
  assert.ok(found.some(row => row.id === 'teahouse'))
  assert.equal(found.some(row => row.id === 'grain'), false)
})

test('米快没了 → 米铺跳出来（哪怕不饿）', () => {
  const found = run({ stock: { ...stock, rice: 1 } })
  assert.ok(found.some(row => row.id === 'grain'))
})

test('手里有整银、却没零钱 → 金银铺才亮起来', () => {
  const found = run({ purse: { silver: 2, coins: 0 } })
  assert.ok(found.some(row => row.id === 'goldsmith'))
  /** 有零钱的时候它不亮。 */
  const has = run({ purse: { silver: 2, coins: 80 } })
  assert.equal(has.some(row => row.id === 'goldsmith'), false)
})

test('天冷没厚衣 → 布庄跳出来', () => {
  const found = run({ stock: { ...stock, coat: 0 } })
  assert.ok(found.some(row => row.id === 'cloth'))
})

test('最多四个（多了就成了清单，不是留意）', () => {
  const found = run({
    desires: { hunger: 0.9, thirst: 0.9, cleanliness: 0.9, comfort: 0.9, belonging: 0.9, curiosity: 0.9 },
    stock: { rice: 0, firewood: 0, charcoal: 0, oil: 0, coat: 0 },
    purse: { silver: 2, coins: 0 },
  })
  assert.ok(found.length <= 4, `实际 ${found.length}`)
})

test('只报名字，不报"能买米"（那是替她打算盘）', () => {
  const line = noticedLine([{ name: '米铺' }, { name: '金银铺' }])
  assert.match(line, /米铺/)
  assert.doesNotMatch(line, /能买|可以去|建议|该去/)
})
