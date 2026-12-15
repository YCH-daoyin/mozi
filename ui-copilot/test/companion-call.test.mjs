/**
 * 有人为她自己的事来找她。
 *
 * 基座第六节自己写着：这个世界里只有他会说话，其余都是"看得见的布景"，
 * 他们不会因为她而改变，也不会有一天主动找她。
 *
 * 补它的关键不是让 NPC 学会搭话（搭话是待客，他还是为她存在的），
 * 而是他有自己的事卡住了，而那件事碰巧需要一个人。
 * 所以这一组守三件事：
 * - 他要什么，只能从他的账算出来（连亏/货空/累极），生意好的时候不许来；
 * - 他从不逼她：每句"要"后面都留着退路；
 * - 只找她认识的人，而且一天最多一次。
 */
import assert from 'node:assert/strict'
import test from 'node:test'

import { callerOf, knockingText, needOf } from '../lib/companion-call.js'

const BASE = {
  id: 'grain', keeper: '米铺老陈', cash: 300, rentPerDay: 12,
  costPerCup: 0, pricePerCup: 0, cupsToday: 0, openToday: true,
  fatigue: 0.2, daysInLoss: 0, status: 'open', lastSettled: '',
  goods: '一担米', price: 40, stock: 1, pack: 6,
}

test('N-01 连亏两天：他一个人看不过来，来请人帮两天', () => {
  const need = needOf({ ...BASE, daysInLoss: 2 })
  assert.equal(need?.id, 'short-handed')
  assert.match(need.ask, /帮两天/)
})

test('N-02 货空了又没钱进货：他开口挪钱，但说了"不松就算了"', () => {
  const need = needOf({ ...BASE, stock: 0, cash: 20 })
  assert.equal(need?.id, 'no-goods')
  assert.match(need.ask, /进不起/)
  assert.match(need.ask, /不松就算了/)
})

test('N-03 累到撑不住：想歇半天，托她看铺子', () => {
  const need = needOf({ ...BASE, fatigue: 0.8 })
  assert.equal(need?.id, 'worn-out')
  assert.match(need.ask, /歇半天/)
})

test('N-04 贴了出兑：他要脱手铺子，先问她一句', () => {
  const need = needOf({ ...BASE, status: 'for-sale' })
  assert.equal(need?.id, 'sell-up')
  assert.match(need.ask, /盘出去/)
})

test('N-05 **生意好的时候他不来**——不许为了给她热闹而编一个人出来', () => {
  assert.equal(needOf({ ...BASE, cash: 500, daysInLoss: 0, fatigue: 0.2, stock: 1 }), undefined)
  assert.equal(needOf({ ...BASE, stock: 0.05, cash: 500 }), undefined, '有货有钱，忙得过来')
  assert.equal(needOf({ ...BASE, status: 'closed' }), undefined, '关了门的铺子没人来敲她的门')
})

test('N-06 每一句"要"后面都留着退路：她可以不做', () => {
  for (const shop of [
    { ...BASE, daysInLoss: 2 },
    { ...BASE, stock: 0, cash: 10 },
    { ...BASE, fatigue: 0.9 },
    { ...BASE, status: 'for-sale' },
  ]) {
    const need = needOf(shop)
    assert.ok(need !== undefined)
    assert.match(need.ask, /不提|没意思|不松|不肯|没空|另想法子/, `这句把人逼死了：${need.ask}`)
  }
})

test('N-07 她在屋是敲门；她不在，是门口压着一张纸（人走了，事还在）', () => {
  const need = needOf({ ...BASE, daysInLoss: 2 })
  assert.ok(need !== undefined)
  const home = knockingText('米铺老陈', need, true)
  assert.match(home, /门上敲了两下/)
  assert.match(home, /米铺老陈/)
  const away = knockingText('米铺老陈', need, false)
  assert.match(away, /门口地上压着一张纸/)
  assert.match(away, /来过了/)
  assert.ok(!away.includes('敲'), '她不在，别写敲门——没人听见')
})

test('N-08 只找她认识的人；不认识的人不会来', () => {
  const shops = { grain: { ...BASE, daysInLoss: 2 }, teahouse: { ...BASE, id: 'teahouse', keeper: '吴掌柜' } }
  assert.equal(callerOf(shops, [], '2026-11-27'), undefined, '一个都不认识，就没人来')
  const got = callerOf(shops, ['teahouse'], '2026-11-27')
  assert.equal(got, undefined, '茶楼生意好，他不来')
  const one = callerOf(shops, ['grain'], '2026-11-27')
  assert.equal(one?.shop.keeper, '米铺老陈')
})

test('N-09 一天只挑一个，而且同一天同一个结果（不刷）', () => {
  const shops = {
    grain: { ...BASE, daysInLoss: 2 },
    market: { ...BASE, id: 'market', keeper: '周七', fatigue: 0.8 },
  }
  const first = callerOf(shops, ['grain', 'market'], '2026-11-27')
  const again = callerOf(shops, ['grain', 'market'], '2026-11-27')
  assert.equal(first?.shop.keeper, again?.shop.keeper)
})

test('N-10 书铺要的是"你的手"，不是"随便哪个人"', () => {
  const bookshop = { ...BASE, id: 'bookshop', keeper: '书铺老板', goods: '一叠纸', price: 8 }
  const need = needOf(bookshop)
  assert.equal(need?.id, 'needs-hand')
  assert.match(need.ask, /抄/)
  assert.match(need.ask, /不肯也直说|我另找人/, '她可以不来')
})

test('N-11 要手艺的事，只找有那门手艺的人', () => {
  const shops = {
    bookshop: { ...BASE, id: 'bookshop', keeper: '书铺老板', goods: '一叠纸', price: 8 },
    pharmacy: { ...BASE, id: 'pharmacy', keeper: '药铺掌柜', goods: '几包药', price: 12 },
  }
  const known = ['bookshop', 'pharmacy']
  /** 会写字的人：书铺该来找她，药铺不该。 */
  const writer = callerOf(shops, known, '2026-11-27', '字')
  assert.equal(writer?.shop.id, 'bookshop')
  /** 懂药的人：药铺该来找她。 */
  const herb = callerOf(shops, known, '2026-11-27', '药')
  assert.equal(herb?.shop.id, 'pharmacy')
  /** 没手艺的人：这两家都不该来求她。 */
  assert.equal(callerOf(shops, known, '2026-11-27', undefined), undefined)
})

test('N-12 茶楼冷清才请人唱；嗓子的人才会被请', () => {
  const quiet = {
    ...BASE, id: 'teahouse', keeper: '吴掌柜', price: 4, goods: '一壶茶',
    daysInLoss: 1, cupsToday: 3,
  }
  const busy = { ...quiet, daysInLoss: 0, cupsToday: 20 }
  assert.equal(needOf(quiet)?.wants, '嗓子')
  assert.equal(needOf(busy)?.wants, undefined, '客人不断的时候他不缺唱曲的')
  const got = callerOf({ teahouse: quiet }, ['teahouse'], '2026-11-27', '嗓子')
  assert.equal(got?.need.wants, '嗓子')
})
