/**
 * **水：这城里唯一一样搬不动的东西。**
 *
 * 2026-11-27 19:0x 老板："最稀缺的除了粮食就是水啊。"
 *
 * 这组测试守四件事，缺一条水就只是数字：
 *
 * 一、**一趟提不满一缸**（6 瓢 vs 12 瓢）——她得跑两趟，这就占掉了她一段时间。
 * 二、**缸就那么大**——今天打十趟，不能往后七天不愁；多了会溢出来。
 * 三、**打水在井台，不在楼道**。楼道的规矩是"没人应声"，
 *    一个人提水，水一点社会关系都不产生。
 * 四、**井台是公共场所**，有几条真能被违反的规矩，天黑人就散。
 */
import assert from 'node:assert/strict'
import test from 'node:test'

import { HOME_FULL, DRAW_WATER, applyActToHome, seedHome } from '../lib/companion-home.js'
import { actionNamed, actionsAt } from '../lib/companion-actions.js'
import { seedPlaces } from '../lib/companion-place.js'

const NOW = new Date('2026-11-27T10:00:00+08:00').getTime()

test('W-1 一趟提不满一缸：六瓢一趟，缸十二瓢——得跑两趟', () => {
  assert.equal(HOME_FULL.water, 12)
  assert.equal(DRAW_WATER, 6)
  assert.ok(DRAW_WATER < HOME_FULL.water, '一趟就能提满，那缸就不是缸了')
  assert.ok(HOME_FULL.water / DRAW_WATER >= 2, '满缸至少要两趟')
})

test('W-2 缸就那么大：打得再多，水面也只到缸沿', () => {
  const stock = { ...seedHome(NOW), water: 10 }
  const after = applyActToHome({ id: 'draw' }, stock, { stock: { water: 16 }, quality: 1 }, NOW)
  assert.equal(after.water, HOME_FULL.water, '倒满了就溢出来，不该越攒越多')
})

test('W-3 打水在井台，不在楼道——一个人提水不算过日子', () => {
  const well = actionsAt('well').map(row => row.id)
  assert.ok(well.includes('draw'), '井台能打水')
  /**
   * **"只能打水"改成"能打水"（2026-11-28 14:5x）。**
   *
   * 井台是这院里唯一的公共场所：能打水，也能蹲下来在砖上刻一句
   * （那是这院里的"讨论区"，见 `companion-board`）。
   * 原来断言 `deepEqual(well, ['draw'])`，等于规定"公共场所只能干一件事"——
   * 那正好把公共场所最要紧的那件事（说话）排除了。
   */
  assert.equal(actionsAt('corridor').includes('draw'), false)
  assert.equal(actionsAt('room').includes('draw'), false)
  assert.equal(actionNamed('打水')?.where?.[0], 'well')
})

test('W-4 一趟二十五分钟：下去、排队、提上来，人是要喘的', () => {
  const draw = actionNamed('打水')
  assert.ok(draw !== undefined)
  assert.ok((draw.minutes ?? 0) >= 20, `打水该占掉一段时间，实际 ${draw.minutes} 分钟`)
  assert.ok((draw.minutes ?? 0) > 10, '十分钟一桶、不要钱——那不是稀缺，是懒')
})

test('W-5 井台是公共场所：有规矩，而那几条规矩是能被违反的', () => {
  const well = seedPlaces().find(row => row.id === 'well')
  assert.ok(well !== undefined, '井台必须存在')
  assert.equal(well.public, true, '井台不是谁家的屋子')
  assert.deepEqual(well.hours, [5, 21], '天黑了井台就没人')
  const rules = well.rules ?? []
  assert.ok(rules.length >= 3, '规矩少了，就没有"谁坏了规矩"这回事')
  assert.ok(rules.some(row => /先来后到/.test(row)), '排队是井台的第一条规矩')
  assert.ok(rules.some(row => /洗衣/.test(row)), '洗衣把水弄浑——这是最容易犯的')
  assert.ok((well.does ?? []).includes('跟人搭话'), '井台上能站住说话，这才叫公共场所')
})
