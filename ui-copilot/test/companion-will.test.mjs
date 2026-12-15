/**
 * **她自己起的头，得真的有"出去"这一项。**
 *
 * 2026-11-28 17:03 老板："你不是怕寂寞吗？守在屋子里觉得空，
 * 觉得空也不出去交际，这怎么行。"
 *
 * 查出来的实情：这张表原来五个选项全在屋里——做饭、舀水、糊窗、洗脸、收拾屋。
 * 她自己那段注释写得很清楚："那些要真的出门……不是屋里三分钟能办完的一件。"
 *
 * 于是她想说话的时候，能做的只有洗脸和收拾屋。
 * **不是她不想出去，是表里没有"出去"这一项。**
 */
import assert from 'node:assert/strict'
import test from 'node:test'

import { willChoicesOf } from '../lib/companion-will.js'

const base = { rice: 4, water: 10, firewood: 3, windowPaper: 1, coins: 100 }

test('屋里空得慌（归属过线）→ 有"出去"的选项', () => {
  const rows = willChoicesOf({ ...base, belonging: 0.7 })
  const ids = rows.map(row => row.id)
  assert.ok(ids.includes('drinkTea'), '茶楼有人坐着')
  assert.ok(ids.includes('draw'), '井台有人守着摊子')
  assert.ok(ids.includes('askAround'), '街上能搭一句话')
})

test('不空的时候不劝她出门（想一个人待着也是正当的）', () => {
  const rows = willChoicesOf({ ...base, belonging: 0.2 })
  const ids = rows.map(row => row.id)
  assert.ok(!ids.includes('drinkTea'))
  assert.ok(!ids.includes('askAround'))
})

test('兜里没钱就不提喝茶（别让她走到茶楼才发现付不出）', () => {
  const rows = willChoicesOf({ ...base, coins: 0, belonging: 0.7 })
  const ids = rows.map(row => row.id)
  assert.ok(!ids.includes('drinkTea'), `四文都拿不出来，别提喝茶（实得 ${ids.join(',')}）`)
  assert.ok(ids.includes('draw'), '井台不要钱，照样能去')
})

test('饿和渴排在"出去"前面（身体的事先办）', () => {
  const rows = willChoicesOf({ ...base, hunger: 0.9, belonging: 0.9 })
  assert.ok(['cook'].includes(rows[0].id), `饿着的时候第一件该是做饭，实得 ${rows[0].id}`)
})

test('一样口子都没有才洗脸收拾屋（那是兜底，不是首选）', () => {
  const rows = willChoicesOf({ rice: 0, water: 0, firewood: 0, windowPaper: 1, coins: 0 })
  const ids = rows.map(row => row.id)
  assert.ok(ids.includes('washFace') || ids.includes('tidy'))
})
