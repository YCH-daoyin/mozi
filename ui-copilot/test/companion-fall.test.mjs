/**
 * **会疼：饿/渴到极限会倒下；放久的东西会馊。**
 *
 * 2026-12-14 21:00 用户："现在你觉得这个社会还缺什么？"
 * 答：缺真的后果。第一步先让世界会疼——不是死，是站不起来。
 */
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import {
  COLLAPSE_HUNGER,
  EMPTY_LIFE,
  advance,
  allowedWhenFallen,
  satisfy,
} from '../lib/companion-life.js'
import { ACTIONS } from '../lib/companion-actions.js'
import { doAction } from '../lib/companion-do.js'
import { SPOIL_MS, isSpoiled } from '../lib/companion-home.js'
import { buildSelf, loadSelfData } from '../lib/companion-self.js'

const NOW = new Date('2026-12-14T21:00:00+08:00').getTime()
const spec = id => {
  const hit = ACTIONS.find(row => row.id === id)
  assert.ok(hit !== undefined, `没有 ${id}`)
  return hit
}
const bodyOf = () => ({
  strength: 0.8, hr: 72, tempSkin: 36.5, sweat: 0.1, flush: 0.1, tremor: 0,
  hormones: { cortisol: 0.3, dopamine: 0.3, opioid: 0.3, oxytocin: 0.3, norepinephrine: 0.3 },
})

test('饿到极限：倒下（不是死，是站不起来）', () => {
  const base = EMPTY_LIFE('测', NOW)
  const hungry = { ...base, desires: { ...base.desires, hunger: COLLAPSE_HUNGER - 0.01, thirst: 0 }, updatedAt: NOW - 3_600_000 }
  const out = advance(hungry, NOW)
  assert.ok(out.state.fall !== undefined, '饿到 0.96 就该倒下')
  assert.equal(out.state.fall.why, 'hunger')
  assert.equal(out.state.fall.since, NOW)
  /** 已经倒着，不反复改 since。 */
  const later = advance(out.state, NOW + 60_000)
  assert.equal(later.state.fall.since, NOW)
})

test('吃喝回去才起得来：两样都退到 0.55 以下', () => {
  const base = EMPTY_LIFE('测', NOW)
  const fallen = { ...base, desires: { ...base.desires, hunger: 0.8, thirst: 0.8 }, updatedAt: NOW, fall: { since: NOW, why: 'hunger' } }
  let s = satisfy(fallen, 'hunger', 0.35)
  s = satisfy(s, 'thirst', 0.35)
  const out = advance({ ...s, updatedAt: NOW }, NOW + 60_000)
  assert.equal(out.state.fall, undefined, '两样都降下来就该自己站起来')
})

test('倒下时只做得了吃、喝', () => {
  assert.equal(allowedWhenFallen('eat'), true)
  assert.equal(allowedWhenFallen('drink'), true)
  assert.equal(allowedWhenFallen('cook'), false)
  assert.equal(allowedWhenFallen('draw'), false)
})

test('放久了的饭会馊：吃不了', () => {
  const old = { cookedWhat: '一锅白粥', cookedUntil: NOW - 10 * 3_600_000 }
  assert.equal(isSpoiled(old, NOW), true)
  assert.equal(isSpoiled({ cookedWhat: '一锅白粥', cookedUntil: NOW }, NOW), false)
  assert.equal(isSpoiled({}, NOW), false)
  assert.ok(SPOIL_MS > 0)

  const stock = {
    water: 6, rice: 2, firewood: 2, charcoal: 0, oil: 0, waste: 0,
    heatUntil: 0, lampUntil: 0, busyUntil: 0, busyWhat: '',
    ...old,
  }
  const eaten = doAction({ spec: spec('eat'), now: NOW, stock, purse: { coins: 5, silver: 0 }, body: bodyOf() })
  assert.equal(eaten.ok, false)
  assert.match(eaten.line, /馊了/)
})

test('提示词里要有"倒下了"那一段', async () => {
  const root = await mkdtemp(join(tmpdir(), 'fall-'))
  try {
    const data = await loadSelfData(root, '李师师', NOW)
    data.life = { ...data.life, fall: { since: NOW, why: 'hunger' } }
    const parts = buildSelf({
      name: '李师师', now: NOW, mode: 'room',
      place: { id: 'home-lishishi', name: '自己的屋' }, present: [],
      heard: '在吗', coordText: '', officerBlock: '', nowBlock: '', atHome: true,
    }, data)
    const part = parts.find(row => row.id === 'now.fall')
    assert.ok(part !== undefined, '应该有 now.fall 段')
    assert.match(part.text, /倒下了/)
    assert.match(part.text, /起不来/)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('别人看得见她倒在地上（在场名单里写着）', async () => {
  const { membersOf, peoplePrompt } = await import('../lib/companion-members.js')
  const rows = await membersOf(['李师师'])
  const fallen = rows.map(m => ({ ...m, fallen: true }))
  const text = peoplePrompt(fallen)
  assert.match(text, /倒在地上，起不来/)
})

test('动作表里有"扶人一把"', () => {
  const hit = spec('helpUp')
  assert.equal(hit.name, '扶人一把')
  assert.ok(hit.say.includes('扶一把'))
})


test('吃一口就起得来（阈值 0.65）：1.0 吃 0.4 → 0.6 < 0.65', () => {
  const base = EMPTY_LIFE('测', NOW)
  const fallen = { ...base, desires: { ...base.desires, hunger: 1, thirst: 0.2 }, updatedAt: NOW, fall: { since: NOW, why: 'hunger' } }
  const s1 = satisfy(fallen, 'hunger', 0.4)
  assert.ok(Math.abs((s1.desires.hunger ?? 0) - 0.6) < 1e-9)
  const out = advance({ ...s1, updatedAt: NOW }, NOW + 60_000)
  assert.equal(out.state.fall, undefined, '吃了一口（降到 0.6）就该站起来')
})

test('没人扶的出口：躺够 8 小时自己缓过来（不是满血）', () => {
  const base = EMPTY_LIFE('测', NOW)
  /** updatedAt 要早于 now，不然 advance() 的 `hours <= 0` 直接原样返回。 */
  const fallen = { ...base, desires: { ...base.desires, hunger: 0.99, thirst: 0.99 }, updatedAt: NOW - 60_000, fall: { since: NOW - 9 * 3_600_000, why: 'hunger' } }
  const out = advance(fallen, NOW)
  assert.equal(out.state.fall, undefined, '躺够 8 小时该自己起来')
  assert.ok((out.state.desires.hunger ?? 1) <= 0.5 + 1e-9)
  assert.ok((out.state.desires.thirst ?? 1) <= 0.5 + 1e-9)
  /** 没到 8 小时：还倒着。 */
  const early = advance({ ...fallen, fall: { since: NOW - 1 * 3_600_000, why: 'hunger' } }, NOW)
  assert.ok(early.state.fall !== undefined)
})

test('`where: home` 要映射到地点表的 room（否则倒在外面的人走不回家）', async () => {
  const { placeIdOf } = await import('../lib/companion-place.js')
  assert.equal(placeIdOf('home'), 'room')
  assert.equal(placeIdOf('well'), 'well')
  assert.ok(spec('eat').where.includes('home'))
})
