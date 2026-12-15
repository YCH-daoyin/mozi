/**
 * **经济要闭成一个环，不是布景。**
 *
 * 2026-11-27 00:5x —— 干之前拿基座 review，这一格抓到四条：
 *
 * 一、`stock` 只被读、从没被写过——`shopLine` 里那句"卖完了"因此永远是假的；
 * 二、`price` 是常量——没有涨价就没有稀缺，她的选择没有重量；
 * 三、**她付的钱蒸发了**：`purse` 一分没动，ledger 却记了一笔；
 * 四、没有进货——货少了不会回来，铺子不会因为缺货着急。
 *
 * 一句话：**这不是经济，是布景。** 世界模型第②层要求状态有唯一权威且会被改变。
 *
 * 这一组守四条：
 * - 卖出去：柜上收到钱、货架上少一份、仓越空价越贵；
 * - 进回来：隔日补满、钱从柜上出、关门的不进货；
 * - 钱守恒：她手上少的，等于柜上多的；
 * - 有人买：她不来，街上也有人在买（否则十四家全是她的专属包厢）。
 */
import assert from 'node:assert/strict'
import test from 'node:test'

import {
  FOR_SALE_AFTER_DAYS,
  packOf,
  priceNow,
  restockIfStale,
  sellGoods,
  settleDay,
  shareOf,
  shopLine,
  walkInSold,
} from '../lib/companion-vendor.js'

const STALL = {
  id: 'foodstall', keeper: '卖炊饼的老汉', cash: 90, rentPerDay: 2,
  costPerCup: 0, pricePerCup: 0, cupsToday: 0, openToday: true,
  fatigue: 0.1, daysInLoss: 0, status: 'open', lastSettled: '',
  goods: '一笼炊饼', price: 3, stock: 1, pack: 8,
}

test('E-01 卖一份：柜上多三文，货架上少八分之一', () => {
  const sold = sellGoods(STALL, 1)
  assert.equal(sold.revenue, 3)
  assert.equal(sold.shop.cash, 93)
  assert.equal(sold.shop.stock, Number((1 - shareOf(STALL)).toFixed(4)))
  assert.equal(sold.soldOut, false)
})

test('E-02 卖到空：说卖完了，而且价早就抬上去了', () => {
  let shop = STALL
  for (let i = 0; i < packOf(STALL); i += 1) shop = sellGoods(shop, 1).shop
  assert.ok(shop.stock <= 0.05, `卖完八份该空了，实际 ${shop.stock}`)
  assert.match(shopLine(shop), /卖完了/)
})

test('E-03 仓越空越贵，最多贵五成，而且不跌回原价以下', () => {
  assert.equal(priceNow({ ...STALL, stock: 1 }), 3, '满仓是原价')
  assert.ok(priceNow({ ...STALL, stock: 0.5 }) > 3)
  assert.equal(priceNow({ ...STALL, stock: 0 }), 5, '空仓三文抬到五文（四舍五入后不超过五成）')
  assert.ok(priceNow({ ...STALL, stock: 0 }) <= 3 * 1.5 + 0.5)
  /** 没价的铺子（当铺这类不按份卖）返回 0，调用方据此跳过。 */
  assert.equal(priceNow({ ...STALL, price: 0 }), 0)
})

test('E-04 钱守恒：她手上少的，就是柜上多的', () => {
  const before = STALL.cash
  const sold = sellGoods(STALL, 1)
  assert.equal(sold.shop.cash - before, sold.revenue, '柜上多的必须正好是她付的')
  assert.equal(sold.revenue, priceNow(STALL))
})

test('E-05 进货：隔日补满，钱从柜上出；同一天不重复进', () => {
  const empty = { ...STALL, stock: 0.2, lastStocked: '2026-11-26' }
  const once = restockIfStale(empty, '2026-11-27')
  assert.equal(once.shop.stock, 1, '补满')
  assert.ok(once.paid > 0, '进货要花钱')
  assert.equal(once.shop.cash, STALL.cash - once.paid)
  const twice = restockIfStale(once.shop, '2026-11-27')
  assert.equal(twice.paid, 0, '同一天只进一回')
  assert.equal(twice.shop.cash, once.shop.cash)
})

test('E-06 关门的不进货：他的心不在铺子上了', () => {
  const shut = { ...STALL, stock: 0, status: 'closed', lastStocked: '2026-11-26' }
  const got = restockIfStale(shut, '2026-11-27')
  assert.equal(got.paid, 0)
  assert.equal(got.shop.stock, 0, '关了门就不会自己进货')
})

test('E-07 结算按"份"算，不是只认茶楼的"杯"', () => {
  /** 食摊：卖出四份，收 12 文，成本 4×1.8=7.2，房租 2 → 赚 2.8。 */
  const settled = settleDay({ ...STALL, lastSettled: '2026-11-26' }, '2026-11-27', 4)
  assert.ok(settled.profit > 0, `卖得动就该赚钱，实际 ${settled.profit}`)
  /** 米铺：原来 pricePerCup=0，卖十份也零收入——那笔账算错了。 */
  const grain = {
    ...STALL, id: 'grain', keeper: '米铺老陈', price: 40, pack: 6, rentPerDay: 12, lastSettled: '2026-11-26',
  }
  const g = settleDay(grain, '2026-11-27', 2)
  assert.ok(g.profit > 0, `米铺卖两担该赚，实际 ${g.profit}`)
})

test('E-08 一直不开张：连亏三天贴出兑（账算出来的，不是安排的）', () => {
  let shop = { ...STALL, cash: 20, stock: 1, lastSettled: '2026-11-26' }
  let event = ''
  for (let day = 1; day <= FOR_SALE_AFTER_DAYS; day += 1) {
    const settled = settleDay(shop, `2026-12-0${day}`, 0)
    shop = settled.shop
    event = settled.event ?? event
  }
  assert.match(event, /出兑/)
})

test('E-09 她不来，街上也有人在买：不是她的专属包厢', () => {
  const sold = walkInSold(STALL, '2026-11-27')
  assert.ok(sold >= 1 && sold <= packOf(STALL), `自然客流该在有货区间里，实际 ${sold}`)
  /** 同一天同一个数，不刷。 */
  assert.equal(walkInSold(STALL, '2026-11-27'), sold)
  /** 关了门就没有客人。 */
  assert.equal(walkInSold({ ...STALL, openToday: false }, '2026-11-27'), 0)
})

test('E-10 剩一点的时候，他报的价比寻常贵——稀缺有声音', () => {
  const line = shopLine({ ...STALL, stock: 0.2 })
  assert.match(line, /还剩一点/)
  assert.match(line, /比寻常贵/, '价抬了却不说，稀缺就只是句风景')
})
