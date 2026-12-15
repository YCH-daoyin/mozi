/**
 * **铺子会不会"不干了"，取决于掌柜有没有自己的账。**
 *
 * 老板原话：「不要把掌柜的当传统 NPC，他必须也是个有生命的，
 * 不然将来的店铺转让、不干了、破产了，这些何以发生。」
 *
 * 这一组守四条：
 *   一、**不开门也要付房租**（歇一天有代价）；
 *   二、**连亏三天 → 贴出兑**（不是安排的，是算出来的）；
 *   三、**钱见底 → 关门**；
 *   四、**同一天只结一次账**（不然每次 tick 都扣一遍房租）。
 */
import assert from 'node:assert/strict'
import test from 'node:test'

import { FOR_SALE_AFTER_DAYS, TEAHOUSE, sellCup, settleDay, shopLine } from '../lib/companion-vendor.js'

test('V-01 卖一杯：钱进账、杯数加一', () => {
  const { shop, revenue } = sellCup(TEAHOUSE, 2)
  assert.equal(revenue, TEAHOUSE.pricePerCup * 2)
  assert.equal(shop.cash, TEAHOUSE.cash + revenue)
  assert.equal(shop.cupsToday, 2)
})

test('V-02 一天卖得少就亏（房租压在头上），卖了钱就算回来', () => {
  const thin = settleDay(TEAHOUSE, '2026-11-25', 2)
  assert.ok(thin.profit < 0, '两杯茶抵不过一天房租')
  const good = settleDay(TEAHOUSE, '2026-11-25', 30)
  assert.ok(good.profit > 0, '三十杯就转正')
})

test('V-03 连亏三天 → 门上贴出兑（不是我们安排的）', () => {
  let shop = TEAHOUSE
  let event
  for (let day = 1; day <= FOR_SALE_AFTER_DAYS; day += 1) {
    const result = settleDay(shop, `2026-11-2${day}`, 1)
    shop = result.shop
    if (result.event !== undefined) event = result.event
  }
  assert.equal(shop.status, 'for-sale')
  assert.match(event ?? '', /出兑/)
})

test('V-04 钱见底 → 关门（他真的撑不下去）', () => {
  const broke = { ...TEAHOUSE, cash: 5 }
  const result = settleDay(broke, '2026-11-25', 0)
  assert.equal(result.shop.status, 'closed')
  assert.match(result.event ?? '', /门板/)
})

test('V-05 同一天只结一次账：不然每轮 tick 都扣一遍房租', () => {
  const first = settleDay(TEAHOUSE, '2026-11-25', 10)
  const again = settleDay(first.shop, '2026-11-25', 10)
  assert.equal(again.profit, 0)
  assert.equal(again.shop.cash, first.shop.cash)
})

test('V-06 累到撑不住：明天不开门，但房租照付', () => {
  const tired = { ...TEAHOUSE, fatigue: 0.9 }
  const result = settleDay(tired, '2026-11-25', 10)
  assert.equal(result.shop.openToday, false)
  assert.match(result.event ?? '', /明天不开了/)
  /** 不开门那天没有收入，只有房租。 */
  const next = settleDay(result.shop, '2026-11-26', 10)
  assert.ok(next.profit < 0)
})

test('V-07 给外面看的是人话，不是数字', () => {
  assert.match(shopLine(TEAHOUSE), /茶炉|抹布|眉头/)
  assert.match(shopLine({ ...TEAHOUSE, status: 'for-sale' }), /出兑/)
  for (const word of ['cash', 'profit', 'daysInLoss', '0.', '1.']) {
    assert.ok(!shopLine(TEAHOUSE).includes(word), `句子出现了数字或字段名「${word}」`)
  }
})
