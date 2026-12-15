/**
 * 钱：整银花不出去，这一点是这组测试守的核心。
 *
 * 三件在生活里会要命的事：
 *
 * 一、**找不开不是失败。**"这个我找不开"是掌柜的摇头；"支付失败"是系统报错。
 *    同一个结果，两句话，一个人的处境完全不同。
 * 二、**兑换要吃一次亏，而且知情能少挨一刀。**问过价的人七百，没问的六百。
 *    这不是随机的，是她有没有走那一趟换来的。
 * 三、**不许透支。**钱不够就是不够，不许变成负数——
 *    否则"没钱"这件事在整个世界里就再也不会发生了。
 */
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import {
  PRICE,
  SILVER_RATE,
  cannotMakeChange,
  canPay,
  changeSilver,
  owe,
  pay,
  pursePrompt,
  readPurse,
  repay,
  seedPurse,
  writePurse,
} from '../lib/companion-money.js'

const NOW = new Date('2026-11-25T16:00:00+08:00').getTime()

test('刚来那天：二两整银，一文铜钱也没有', () => {
  const purse = seedPurse(NOW)
  assert.equal(purse.silver, 2)
  assert.equal(purse.coins, 0)
  assert.equal(purse.bits, 0)
  assert.equal(purse.debt.length, 0)
})

test('不知情的时候铰一两给六百；问过价就是七百', () => {
  const base = seedPurse(NOW)
  const blind = changeSilver(base, 1, NOW, false)
  const knowing = changeSilver(base, 1, NOW, true)
  assert.equal(blind.ok, true)
  assert.equal(blind.coins, SILVER_RATE.taken)
  assert.equal(knowing.coins, SILVER_RATE.market)
  assert.ok(knowing.coins > blind.coins)
  assert.equal(blind.purse.silver, 1)
  assert.equal(blind.purse.coins, 600)
})

test('铰得比身上多：换不成，钱一文不动', () => {
  const base = seedPurse(NOW)
  const result = changeSilver(base, 5, NOW, true)
  assert.equal(result.ok, false)
  assert.equal(result.coins, 0)
  assert.equal(result.purse.silver, base.silver)
  assert.equal(result.purse.coins, base.coins)
})

test('付钱不透支：只有三文，买不了四文的茶', () => {
  const purse = { ...seedPurse(NOW), coins: PRICE.tea - 1 }
  assert.equal(canPay(purse, PRICE.tea), false)
  const result = pay(purse, PRICE.tea, NOW)
  assert.equal(result.ok, false)
  assert.equal(result.purse.coins, PRICE.tea - 1)
})

test('拿整银买小东西：说的是"找不开"，不是"支付失败"', () => {
  const line = cannotMakeChange(seedPurse(NOW))
  assert.match(line, /找不开/)
  assert.match(line, /当铺/)
  assert.doesNotMatch(line, /失败|错误|余额/)
})

test('同一家赊两回，记的是一笔账（不是两行）', () => {
  let purse = seedPurse(NOW)
  purse = owe(purse, '米铺老陈', 18, NOW)
  purse = owe(purse, '米铺老陈', 18, NOW + 1000)
  assert.equal(purse.debt.length, 1)
  assert.equal(purse.debt[0].amount, 36)
  assert.equal(purse.debt[0].who, '米铺老陈')
})

test('还账要够数，不够就一分不还、账照旧', () => {
  const purse = owe(seedPurse(NOW), '米铺老陈', 36, NOW)
  const short = repay({ ...purse, coins: 10 }, '米铺老陈', NOW)
  assert.equal(short.ok, false)
  assert.equal(short.purse.debt.length, 1)
  assert.equal(short.purse.coins, 10)
  const clear = repay({ ...purse, coins: 40 }, '米铺老陈', NOW)
  assert.equal(clear.ok, true)
  assert.equal(clear.amount, 36)
  assert.equal(clear.purse.coins, 4)
  assert.equal(clear.purse.debt.length, 0)
})

test('没欠过就不算还（不许凭空清账）', () => {
  const result = repay(seedPurse(NOW), '米铺老陈', NOW)
  assert.equal(result.amount, 0)
  assert.equal(result.ok, true)
  assert.equal(result.purse.debt.length, 0)
})

test('钱袋的提示词报数（兜里几个钱是天天数的）', () => {
  const text = pursePrompt({ ...seedPurse(NOW), coins: 42, debt: [{ who: '米铺老陈', amount: 18, at: NOW }] })
  assert.match(text, /【兜里】/)
  assert.match(text, /银 2 两/)
  assert.match(text, /铜钱 42 文/)
  assert.match(text, /米铺老陈 18 文/)
})

test('钱袋落盘再读回来，数一个也不许变', async () => {
  const root = await mkdtemp(join(tmpdir(), 'purse-'))
  try {
    const purse = { ...seedPurse(NOW), silver: 1, coins: 683, debt: [{ who: '米铺老陈', amount: 36, at: NOW }] }
    await writePurse(root, '王语嫣', purse)
    const back = await readPurse(root, '王语嫣', NOW)
    assert.equal(back.silver, 1)
    assert.equal(back.coins, 683)
    assert.equal(back.debt[0].amount, 36)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

/**
 * **朝代不许写错。**
 *
 * 踩过（2026-11-25 第一版）：话术里写"官价一千""扣火耗"。
 * 一千是明清银贵钱贱之后的比价；火耗是明清的税目。
 * 一个北宋人开口说这两个词，等于把她放进她死后四百年的市价里。
 */
test('兑换话术里不许出现明清的词（火耗），也不许用一千的官价', () => {
  const blind = changeSilver(seedPurse(NOW), 1, NOW, false)
  const knowing = changeSilver(seedPurse(NOW), 1, NOW, true)
  for (const line of [blind.line, knowing.line]) {
    assert.doesNotMatch(line, /火耗/)
    assert.doesNotMatch(line, /一千/)
  }
  assert.equal(SILVER_RATE.official, 800)
})

test('知情的报价里要说"短陌"（宋人天天在吃的那个亏）', () => {
  const knowing = changeSilver(seedPurse(NOW), 1, NOW, true)
  assert.match(knowing.line, /短陌/)
})

test('钱袋不说"整锭"：她没有戥子，称不出准数', () => {
  const text = pursePrompt(seedPurse(NOW))
  assert.doesNotMatch(text, /整锭/)
  assert.match(text, /戥子/)
})
