/**
 * **他能送她一样东西。**
 *
 * 老板 2026-11-27 21:07："我点的包子送不到你手里啊。"
 *
 * 这三条是底线（`docs/经济模型.md` 第五节）：
 * 一、**只给物品，不给钱**——她的钱袋一文不动；
 * 二、**东西真到她家**——米进袋、热的进灶上那锅；
 * 三、**账要平**——他付的钱进铺子柜上。
 */
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { GOODS, goodsNamed } from '../lib/companion-goods.js'
import { giftTo } from '../lib/companion-gift.js'
import { readHome } from '../lib/companion-home.js'
import { readPurse, writePurse } from '../lib/companion-money.js'
import { readLedger } from '../lib/companion-ledger.js'

const NOW = new Date('2026-11-27T21:30:00+08:00').getTime()

test('G-1 单子上只有物，没有钱', () => {
  assert.ok(GOODS.length >= 5)
  for (const row of GOODS) {
    assert.ok(!/钱|银|铜/.test(row.name), `${row.name} 不该是钱`)
    assert.ok(row.price > 0, '每样东西都得有价（世界里的价）')
    assert.ok(row.bearer !== '', '每样东西都得有人送来')
  }
})

test('G-2 送一袋米：米进袋，钱袋一文不动', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-gift-'))
  try {
    await writePurse(root, '王语嫣', { coins: 100, silver: 0, owes: [] })
    const before = await readPurse(root, '王语嫣', NOW)
    const result = await giftTo(root, '王语嫣', 'rice', NOW)
    assert.equal(result.ok, true)
    assert.match(result.line, /米铺老陈/)
    assert.match(result.line, /托他带的/)
    const home = await readHome(root, '王语嫣', NOW)
    assert.ok((home.rice ?? 0) >= 6, '六碗米得真进袋')
    const after = await readPurse(root, '王语嫣', NOW)
    assert.equal(after.coins, before.coins, '只给物品不给钱：她钱袋一文不动')
  } finally { await rm(root, { recursive: true, force: true }) }
})

test('G-3 送热的：进灶上那锅，两小时内还是热的', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-gift-'))
  try {
    const result = await giftTo(root, '王语嫣', 'cake', NOW)
    assert.equal(result.ok, true)
    const home = await readHome(root, '王语嫣', NOW)
    assert.match(String(home.cookedWhat), /一笼炊饼/)
    assert.equal(home.cookedUntil, NOW + 2 * 3600_000)
  } finally { await rm(root, { recursive: true, force: true }) }
})

test('G-4 这世上没有的东西，送不过去', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-gift-'))
  try {
    const result = await giftTo(root, '王语嫣', '手机', NOW)
    assert.equal(result.ok, false)
    assert.match(result.line, /没有这样东西/)
    assert.equal(goodsNamed('手机'), undefined)
  } finally { await rm(root, { recursive: true, force: true }) }
})

test('G-5 账要平：他付的钱进铺子柜上，不出现在她名下', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-gift-'))
  try {
    await giftTo(root, '王语嫣', 'rice', NOW)
    const ledger = await readLedger(root)
    const entry = (ledger.entries ?? []).find(row => row.kind === 'gift')
    assert.ok(entry !== undefined, '礼物也要记账')
    assert.equal(entry.from, 'outside')
    assert.equal(entry.to, 'shop:grain')
    assert.equal(entry.amount, 18)
  } finally { await rm(root, { recursive: true, force: true }) }
})

/**
 * **"有人来过"要是件事，不是环境的一行。**
 *
 * 老板 21:1x："送了两次东西，感觉她都没感觉。"
 * 物进了家，但她答"桌上没多出一碗汤"——她读到的是环境，不是发生的事。
 */
test('G-6 送过就留一条账：谁、几点、送了什么、谁跑的腿', async () => {
  const { readGifts, giftPrompt } = await import('../lib/companion-gift.js')
  const root = await mkdtemp(join(tmpdir(), 'dsh-gift-'))
  try {
    await giftTo(root, '王语嫣', 'cake', NOW)
    const rows = await readGifts(root, '王语嫣')
    assert.equal(rows.length, 1)
    assert.equal(rows[0].goods, '一笼炊饼')
    assert.equal(rows[0].bearer, '街口卖炊饼的老汉')
    const text = giftPrompt(rows, NOW + 60_000)
    assert.match(text, /【有人给你送过东西】/)
    assert.match(text, /送货|送来|炊饼/)
    assert.match(text, /还热着/)
    assert.match(text, /已经发生的事/, '要让她知道这不是他嘴里的话')
  } finally { await rm(root, { recursive: true, force: true }) }
})

test('G-7 隔了一天就不必再提——陈年旧事天天摆着会变成记账', async () => {
  const { giftPrompt } = await import('../lib/companion-gift.js')
  const rows = [{ at: NOW - 30 * 3600_000, goods: '一笼炊饼', from: '赵', bearer: '老汉', line: '' }]
  assert.equal(giftPrompt(rows, NOW), '')
})
