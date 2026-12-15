/**
 * 处境：一条通路，三个出口。
 *
 * 这一组锁的是 2026-11-22 下午查出来的一件事：
 * 妲己那天 hunger/thirst/fatigue 全是 1.00，连着四轮一句饿都没提，
 * 而她的 reasoning 里写着"累"——因为欲望只接到了"提示词一句"，没接到注意力和能力。
 */
import assert from 'node:assert/strict'
import test from 'node:test'

import { EMPTY_LIFE } from '../lib/companion-life.js'
import { attentionOf, capacityOf, pressurePrompt, pressuresOf } from '../lib/companion-pressure.js'

const NOW = 1_800_000_000_000

const lifeWith = (patch = {}) => {
  const base = EMPTY_LIFE('daji', NOW)
  return { ...base, ...patch, desires: { ...base.desires, ...(patch.desires ?? {}) } }
}

const bodyWith = (patch = {}) => ({
  physiology: { arousal: 0.1, strength: 1, ...(patch.p ?? {}) },
  hormones: { cortisol: 0.2, prolactin: 0.1, dopamine: 0.2, oxytocin: 0.2, norepinephrine: 0.2, ...(patch.h ?? {}) },
})

test('饿到 1.00 是一件压力，而且是最重的那条', () => {
  const set = pressuresOf(lifeWith({ desires: { hunger: 1 } }), bodyWith(), NOW)
  assert.ok(set.rows.some(row => row.key === 'desire:hunger'))
  assert.equal(set.dominant?.key, 'desire:hunger')
  assert.ok(set.chronic >= 0.99)
})

test('没过阈值的不算（有点饿不是压力）', () => {
  const set = pressuresOf(lifeWith({ desires: { hunger: 0.4 } }), bodyWith(), NOW)
  assert.equal(set.rows.length, 0, '阈值以下不该进集合')
  assert.equal(set.dominant, null)
})

test('慢的压力压"愿不愿意开口"，快的压"说不说得长"', () => {
  const chronic = capacityOf(pressuresOf(lifeWith({ desires: { hunger: 1, thirst: 1, fatigue: 1 } }), bodyWith(), NOW))
  const acute = capacityOf(pressuresOf(lifeWith(), bodyWith({ h: { cortisol: 0.95 } }), NOW))
  assert.ok(chronic.scale < 1 && chronic.scale >= 0.28, `慢的要压，但不该压死：${chronic.scale}`)
  assert.ok(acute.scale < chronic.scale, `急性要比慢性压得更狠：${acute.scale} vs ${chronic.scale}`)
  assert.ok(acute.tempDelta < 0, '绷着的时候话说得更硬（温度降）')
})

test('满格的处境也不会把 tokens 压到零（她还得说得出话）', () => {
  const worst = capacityOf(pressuresOf(
    lifeWith({ desires: { hunger: 1, thirst: 1, fatigue: 1, comfort: 1 } }),
    bodyWith({ p: { strength: 0.1 }, h: { cortisol: 1, prolactin: 1, norepinephrine: 1 } }),
    NOW,
  ))
  assert.ok(worst.scale >= 0.28, `下界 0.28，实际 ${worst.scale}`)
})

test('注意力只取最重的一两条（八条欲望不该占满七个槽）', () => {
  const set = pressuresOf(lifeWith({ desires: { hunger: 1, thirst: 1, fatigue: 1, comfort: 0.9, curiosity: 0.9 } }), bodyWith(), NOW)
  const attention = attentionOf(set)
  assert.ok(attention.length <= 2, `最多两条，实际 ${attention.length}`)
  assert.ok(attention[0].salience <= 0.85, '它不该压过"他刚做的那件事"')
})

test('单条饿不单独说（selfStateText 已经说过了，别复读）', () => {
  const text = pressurePrompt(pressuresOf(lifeWith({ desires: { hunger: 1 } }), bodyWith(), NOW))
  assert.equal(text, '', '只有一条压力时不该重复')
})

test('多股压力搅在一起时，值得单独说；但仍不指定她该怎么办', () => {
  const set = pressuresOf(
    lifeWith({ desires: { hunger: 1, fatigue: 0.9, curiosity: 0.8 }, unpaid: [{ key: 'comfort', at: NOW - 3 * 3_600_000, value: 0.8 }] }),
    bodyWith(),
    NOW,
  )
  const text = pressurePrompt(set)
  assert.ok(text.includes('身上最清楚的'))
  assert.ok(!/应该|必须|最好|赶紧|往后排/.test(text), `不能替她排序或决定：${text}`)
})


test('不够重的时候一个字都不写', () => {
  assert.equal(pressurePrompt(pressuresOf(lifeWith(), bodyWith(), NOW)), '')
})

test('欠账过了半小时才变成压力（刚放下不催）', () => {
  const fresh = pressuresOf(lifeWith({ unpaid: [{ key: 'fatigue', at: NOW - 10 * 60_000, value: 0.8 }] }), bodyWith(), NOW)
  assert.equal(fresh.rows.filter(row => row.kind === 'debt').length, 0)
  const old = pressuresOf(lifeWith({ unpaid: [{ key: 'fatigue', at: NOW - 3 * 3_600_000, value: 0.8 }] }), bodyWith(), NOW)
  assert.equal(old.rows.filter(row => row.kind === 'debt').length, 1)
})

test('纠结本身也占脑子', () => {
  const set = pressuresOf(lifeWith(), bodyWith(), NOW, { clash: true })
  assert.ok(set.rows.some(row => row.key === 'clash'))
})

test('欲望顶格时压迫仍然够高（防"被自己的饱嗝卡住"）', () => {
  /** 踩过：触发条件写成"刚越过阈值"，欲望一到 1.00 就再也不会越过，
   *  三个人分别 31 / 29 / 20 小时没动过一次。改成读 load 就没这个问题。 */
  const set = pressuresOf(lifeWith({ desires: { hunger: 1, thirst: 1, fatigue: 1 } }), bodyWith(), NOW)
  assert.ok(set.load >= 0.5, `顶格时 load 该够触发，实际 ${set.load}`)
})
