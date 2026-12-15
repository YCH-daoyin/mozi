/**
 * 身体模型：**不是一排表盘。**
 *
 * 老板 19:07："这个数学建模就得按照正经的建模的方式来，不能再当个乐高积木游戏了。"
 *
 * 这组测试守的就是"乐高"和"模型"的分界：
 *
 * 一、**两种公式不是一种**。积累型线性（饿一直往上走）、
 *    回归型指数（心跳往静息回）。用同一个公式就是乐高。
 * 二、**变量之间有耦合**。饿过七成，力气掉得比平时快——这是身体。
 * 三、**动作是脉冲，不是速率**。做饭那一下掉力气，之后照回归慢慢回；
 *    写成持续八小时掉，人会一直虚着。
 * 四、**奖励内生**：往设定点靠近就是正，不需要谁打分。
 */
import assert from 'node:assert/strict'
import test from 'node:test'

import { HOMEOSTASIS, driveChange, evolve, pulse, step } from '../lib/companion-body-model.js'

const base = (over = {}) => ({
  hunger: 0, thirst: 0, fatigue: 0, bladder: 0, cleanliness: 0,
  strength: 1, hr: 66, tempSkin: 36.5, cortisol: 0.3, ...over,
})

test('积累型是线性的：饿六小时涨三分之一（18 小时饿透）', () => {
  const after = evolve(base(), 6)
  assert.ok(Math.abs(after.hunger - 6 / 18) < 1e-9, `实际 ${after.hunger}`)
  assert.ok(Math.abs(after.thirst - 6 / 10) < 1e-9)
})

test('回归型是指数的：心跳从 120 过半小时回到约 86（不是线性掉）', () => {
  const after = evolve(base({ hr: 120 }), 0.5)
  const expected = 66 + (120 - 66) * Math.exp(-1)
  assert.ok(Math.abs(after.hr - expected) < 1e-6, `实际 ${after.hr}，应 ${expected}`)
  /** 线性掉的会是 120 − 54×(0.5/0.5) = 66，差得很远——这就证明了不是乐高。 */
  assert.ok(after.hr > 80)
})

test('同一个 dt，两种公式的形状不同（这是模型和表盘的分界）', () => {
  const one = evolve(base({ hr: 120 }), 1)
  const two = evolve(one, 1)
  /** 回归型：每步走剩下的 63%，不是等量。 */
  assert.ok(Math.abs(one.hr - 66) > Math.abs(two.hr - 66))
  /** 积累型：等量。 */
  assert.ok(Math.abs(two.hunger - 2 * one.hunger) < 1e-9)
})

/**
 * **力气只有一个主人。**
 *
 * 踩过（20:38）：自查报"饿到 0.88 而力气还是满的"。
 * 根子是两处都在管力气——耦合每小时削一点，身体那层按秒往满力拉，快的赢。
 * 现在力气归 `integrate` 的目标值（饿、累、唤起三头削），耦合表里不再有它。
 */
test('耦合表不再管力气（它归身体那层的目标值）', async () => {
  const { HOMEOSTASIS } = await import('../lib/companion-body-model.js')
  assert.equal(HOMEOSTASIS.coupling.some(row => row.to === 'strength'), false)
})

test('耦合：人一冷，皮质醇往上走（脱水、受冻都是压力）', () => {
  const cold = evolve(base({ tempSkin: 34 }), 1)
  const warm = evolve(base({ tempSkin: 36.5 }), 1)
  assert.ok(cold.cortisol > warm.cortisol + 0.01, `冷 ${cold.cortisol} 暖 ${warm.cortisol}`)
})

test('动作是脉冲：做饭那一下掉力气，之后照回归慢慢回', () => {
  const before = base()
  const justCooked = pulse(before, { strength: -0.2 })
  assert.ok(Math.abs(justCooked.strength - 0.8) < 1e-9)
  /** 之后不回再掉：脉冲已经结束。 */
  const later = evolve(justCooked, 1)
  assert.ok(later.strength > justCooked.strength)
})

test('先演化再落动作（顺序不能反）', () => {
  const b = base({ hunger: 0.5 })
  const a = step(b, 2, { strength: -0.1 })
  /** 两小时饿涨 2/18，然后是力气那一跳。 */
  assert.ok(Math.abs(a.hunger - (0.5 + 2 / 18)) < 1e-9)
  assert.ok(Math.abs(a.strength - 0.9) < 1e-9)
})

test('奖励内生：吃了一顿是正的，饿了一夜是负的', () => {
  const hungry = base({ hunger: 0.9, thirst: 0.8 })
  const afterMeal = { ...hungry, hunger: 0.1, thirst: 0.8 }
  assert.ok(driveChange(hungry, afterMeal) > 0, '吃饱了该是正奖励')

  const rested = base({ hunger: 0.1 })
  const afterNight = { ...rested, hunger: 0.9 }
  assert.ok(driveChange(rested, afterNight) < 0, '饿一夜该是负的')
})

test('奖励不需要外部打分：同样的状态转移，谁看都是同一个数', () => {
  const a = base({ hunger: 0.6 })
  const b = { ...a, hunger: 0.2 }
  assert.equal(driveChange(a, b), driveChange(a, b))
  /** 没有"谁更喜欢"这种参数——参数只来自设定点。 */
  assert.ok(HOMEOSTASIS.relax.cortisol.set > 0)
})

test('边界收得住：饿不会超过 1、心跳不会跌破 40', () => {
  const starved = evolve(base({ hunger: 0.99, hr: 45 }), 5)
  assert.ok(starved.hunger <= 1)
  assert.ok(starved.hr >= 40)
})

test('参数不是拍的：每条都能倒推回一句常识', () => {
  /** 18 小时饿透 = 一天两顿。 */
  assert.ok(Math.abs(1 / HOMEOSTASIS.rate.hunger - 18) < 1e-9)
  /** 16 小时累垮 = 醒着十六小时。 */
  assert.ok(Math.abs(1 / HOMEOSTASIS.rate.fatigue - 16) < 1e-9)
  /** 半天回到六成三的力气。 */
  assert.equal(HOMEOSTASIS.relax.strength.tau, 4)
})

/**
 * **状态转移账：没有它，训练是空话。**
 *
 * 一条记录必须能回答四个问题：什么时候、过了多久、做了什么、前后各是什么样。
 * 少任何一样，这条数据就废。
 */
test('一条转移记录带齐四样：两个时刻、时长、动作、前后向量', async () => {
  const { appendTransition, vectorOf, tzOffset } = await import('../lib/companion-body-log.js')
  const { mkdtemp, readFile, rm } = await import('node:fs/promises')
  const { tmpdir } = await import('node:os')
  const { join } = await import('node:path')

  const root = await mkdtemp(join(tmpdir(), 'trans-'))
  try {
    const life = { desires: { hunger: 0.8, thirst: 0.3, fatigue: 0.2, bladder: 0.1, cleanliness: 0.1 } }
    const body = {
      physiology: { strength: 0.7, hr: 80, tempSkin: 36.4, sweat: 0.1, flush: 0.1, tremor: 0 },
      hormones: { cortisol: 0.4 },
    }
    const before = vectorOf(life, body)
    assert.equal(before.hunger, 0.8)
    assert.equal(before.strength, 0.7)
    assert.equal(before.cortisol, 0.4)

    const t0 = Date.parse('2026-11-25T18:00:00+08:00')
    const t1 = Date.parse('2026-11-25T18:30:00+08:00')
    await appendTransition(root, '王语嫣', {
      t0, t1, dtHours: 0.5, action: 'cook',
      before, after: { ...before, hunger: 0.1 }, drive: 0.3,
    })
    const raw = await readFile(join(root, '王语嫣', 'transitions.jsonl'), 'utf8')
    const row = JSON.parse(raw.trim())
    assert.equal(row.t0, t0)
    assert.equal(row.t1, t1)
    assert.equal(row.dtHours, 0.5)
    assert.equal(row.action, 'cook')
    assert.equal(row.before.hunger, 0.8)
    assert.equal(row.after.hunger, 0.1)
    /** 时区必须带上，不然跨时区的数据没法和别的对齐。 */
    assert.match(row.tz, /^[+-]\d{2}:\d{2}$/)
    assert.equal(tzOffset(t1), row.tz)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

/**
 * **耦合并进身体那层：只叠耦合，不重复衰减。**
 *
 * 两边都按小时衰减一遍，激素会被抹平——人变成一个永远平静的东西。
 * 所以 `applyCoupling` 只管"越线的拖"，衰减归 `integrate`。
 */

test('冷这一条看屋里多少度，不看皮温（皮温 33 是正常的）', async () => {
  const { applyCoupling } = await import('../lib/companion-body-model.js')
  const quiet = { hunger: 0.2, fatigue: 0.2, thirst: 0.2 }
  /** 屋里二十度：不冷，皮质醇不动。 */
  const warm = applyCoupling({ ...base(), tempSkin: 33.3 }, 1, quiet, 20)
  /** 屋里五度：冷，皮质醇往上。 */
  const cold = applyCoupling({ ...base(), tempSkin: 33.3 }, 1, quiet, 5)
  assert.ok(Math.abs(warm.cortisol - base().cortisol) < 1e-9)
  assert.ok(cold.cortisol > warm.cortisol + 0.005, `冷 ${cold.cortisol} 暖 ${warm.cortisol}`)
})

test('只叠耦合：不调用它的时候，激素一个数都不动', async () => {
  const { applyCoupling } = await import('../lib/companion-body-model.js')
  const nothing = { hunger: 0.1, fatigue: 0.1, thirst: 0.1 }
  const same = applyCoupling(base(), 2, nothing, 20)
  assert.equal(same.cortisol, base().cortisol)
  assert.equal(same.strength, base().strength)
})

/**
 * **一个量只有一个主人。**
 *
 * 踩过（19:26）：`integrate` 自带一套激素半衰期，模型又写了一套设定点，
 * 于是皮质醇被身体拽到 0.031、模型以为该是 0.3——两边各拉一个方向。
 */
test('激素回到静息值，不是回到零（活人总有一点基线）', async () => {
  const { HOMEOSTASIS, settle } = await import('../lib/companion-body-model.js')
  const spec = HOMEOSTASIS.hormone.cortisol
  /**
   * 从高处往下：会停在设定点附近，不会归零。
   * 皮质醇半衰期八十分钟——**退得慢是对的**，六七个钟头才回到九成七。
   */
  let value = 0.9
  for (let i = 0; i < 40; i += 1) value = settle(value, spec, 600)
  assert.ok(Math.abs(value - spec.set) < 0.05, `实际 ${value}，应接近 ${spec.set}`)
})

test('被安抚时退得快：一句软话让人松下来是几十秒的事', async () => {
  const { HOMEOSTASIS, settle } = await import('../lib/companion-body-model.js')
  const spec = HOMEOSTASIS.hormone.cortisol
  const slow = settle(0.9, spec, 60, false)
  const fast = settle(0.9, spec, 60, true)
  assert.ok(fast < slow - 0.1, `安抚 ${fast} 该明显低于 ${slow}`)
})

test('静息值都不是零——零是一个死人', async () => {
  const { HOMEOSTASIS } = await import('../lib/companion-body-model.js')
  for (const [name, spec] of Object.entries(HOMEOSTASIS.hormone)) {
    assert.ok(spec.set > 0, `${name} 的静息值不该是 0`)
    assert.ok(spec.set < 0.5, `${name} 的静息值不该那么高`)
  }
})

/**
 * **屋子乱，心里毛躁——这条她自己能解决。**
 *
 * 跟其它耦合不同：那些是身体内部的连锁（饿→没力气），
 * 这一条是环境压在人身上，而且**她有解**（收拾，就下去）。
 */
test('屋子脏：皮质醇往上走（坐不住，又说不出哪儿不对）', async () => {
  const { applyCoupling } = await import('../lib/companion-body-model.js')
  const quiet = { hunger: 0.1, fatigue: 0.1, thirst: 0.1 }
  const messy = applyCoupling(base(), 8, { ...quiet, tidiness: 0.1 }, 20)
  const clean = applyCoupling(base(), 8, { ...quiet, tidiness: 0.9 }, 20)
  assert.ok(messy.cortisol > clean.cortisol + 0.05, `脏 ${messy.cortisol} 净 ${clean.cortisol}`)
})

test('收拾干净：烦就下去（有解）', async () => {
  const { applyCoupling } = await import('../lib/companion-body-model.js')
  const quiet = { hunger: 0.1, fatigue: 0.1, thirst: 0.1 }
  const before = applyCoupling(base({ cortisol: 0.3 }), 8, { ...quiet, tidiness: 0.05 }, 20)
  const after = applyCoupling(base({ cortisol: 0.3 }), 8, { ...quiet, tidiness: 0.9 }, 20)
  assert.ok(after.cortisol < before.cortisol, '干净了不该还烦着')
})

test('不给整洁度就不算这一条（别凭空替她烦）', async () => {
  const { applyCoupling } = await import('../lib/companion-body-model.js')
  const quiet = { hunger: 0.1, fatigue: 0.1, thirst: 0.1 }
  const withOut = applyCoupling(base(), 8, quiet, 20)
  const same = applyCoupling(base(), 8, { ...quiet, tidiness: 1 }, 20)
  assert.equal(withOut.cortisol, same.cortisol)
})
