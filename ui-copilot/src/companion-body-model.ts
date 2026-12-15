/**
 * **身体模型（正经的）。**
 *
 * 2026-11-25 19:07 老板："既然已经提升到垂直模型的高度，那么这个数学建模
 * 就得按照正经的建模的方式来，不能再当个乐高积木游戏了。"
 *
 * ## 乐高是怎么搭的（我们之前）
 *
 * 每个变量各自一条直线：饿 +0.05/h、渴 +0.06/h、力气 −0.08。
 * 谁跟谁都没关系，所以：
 * - 饿到 0.9 了，力气一点不掉；
 * - 冷到皮温 33.3，皮质醇不动；
 * - 渴一下午，人照样精神。
 *
 * 那不是身体，是一排互不通气的表盘。
 *
 * ## 正经建模长什么样
 *
 * 状态是一个向量 `b ∈ R^n`，演化写成两项之和：
 *
 * ```
 * b(t+Δ) = F_自发(b, Δ; θ) + G_动作(b, a; θ)
 * ```
 *
 * **一、自发演化 F 不是一种公式，是两种。**
 *
 * · **积累型**（饿、渴、累、憋、脏）：身体一直在往"需要"那头走，
 *
 *     db/dt = k
 *
 *   被动作清零（吃一顿，饿回到 0）。
 *
 * · **回归型**（力气、心率、皮温、皮质醇）：被扰动之后往设定点回，
 *
 *     db/dt = (b* − b) / τ
 *
 *   解出来是指数：`b(t) = b* + (b0 − b*)·e^(−t/τ)`。
 *   **这两个不是一回事**，用同一个公式就是乐高。
 *
 * **二、变量之间有耦合（这才是身体）。**
 *
 * 饿过线 → 力气掉得比平时快；渴过线 → 皮质醇往上走；
 * 冷 → 皮质醇涨、力气掉。耦合项写成速率，不是事后打的补丁。
 *
 * **三、动作是脉冲，不是速率。**
 *
 * 做饭那一下，力气掉一截（瞬时），之后照回归型慢慢回。
 * 把动作当速率写，等于"吃饭会持续影响八小时"，那是错的。
 *
 * ## 参数从哪来
 *
 * 不是调的，是**按常识反推**：一天吃两三顿、一天喝六七次、清醒十六小时。
 * 每条都能在人身上验：`k_hunger = 1/18 h⁻¹` 就是"十八小时从饱到饿透"。
 *
 * 这些参数**应当被数据改写**（见 `transitions.jsonl`）——现在写下来的是先验，
 * 不是定论。
 *
 * @module ui-copilot/companion-body-model
 */

import type { BodyEffect } from './companion-do.js'

/** 身体状态向量。积累型是 0-1，回归型各有自己的量纲。 */
export interface BodyVector {
  /** 饿：0 饱，1 饿透。 */
  readonly hunger: number
  /** 渴：0 不渴，1 渴透。 */
  readonly thirst: number
  /** 累：0 精神，1 撑不住。 */
  readonly fatigue: number
  /** 憋：0 无，1 到顶。 */
  readonly bladder: number
  /** 身上脏：0 干净，1 黏透。 */
  readonly cleanliness: number
  /** 力气：0 站不住，1 满力。 */
  readonly strength: number
  /** 心率 bpm。 */
  readonly hr: number
  /** 皮肤温度 ℃。 */
  readonly tempSkin: number
  /** 皮质醇：0-1。 */
  readonly cortisol: number
}

/** 积累型的那五个。 */
export const ACCUMULATE = ['hunger', 'thirst', 'fatigue', 'bladder', 'cleanliness'] as const
/** 回归型的那四个。 */
export const RELAX = ['strength', 'hr', 'tempSkin', 'cortisol'] as const

/** 回归型的一项：往哪儿回、多快回。 */
export interface RelaxSpec {
  /** 设定点。 */
  readonly set: number
  /** 时间常数（小时）：走完 63% 的差距要这么久。 */
  readonly tau: number
  /** 硬边界（体温不该跑到 20℃ 或 45℃）。 */
  readonly min?: number
  readonly max?: number
}

/** 一条耦合：当 `when` 越过 `above`，`to` 每小时按 `rate` 变。 */
export interface Coupling {
  readonly name: string
  readonly when: keyof BodyVector
  readonly above: number
  readonly to: keyof BodyVector
  /** 每小时的变化率（正负都行）。 */
  readonly rate: number
}

/**
 * 一种激素的脾气：**回到哪儿、多快回**。
 *
 * 为什么要把激素也纳进模型：原先 `integrate` 里自带一套半衰期
 * （多巴胺 60 秒、皮质醇 4800 秒…），而我这边又写了一套设定点（皮质醇 0.3）。
 * **同一个量两个主人**——实测 `cortisol` 被身体拽到 0.031，模型想把它拉回 0.3，
 * 两边各拉一个方向，最后谁也不对。
 *
 * 现在只有一处：这里。
 */
export interface HormoneSpec {
  /** 静息值（回归目标）。**不是 0**——活人身上总有一点基线。 */
  readonly set: number
  /** 半衰期（秒）。 */
  readonly halfLifeSec: number
  /**
   * 被安抚时的半衰期（秒）。
   *
   * 只有皮质醇有：一句软话让人松下来是几十秒的事，不是一小时。
   * 这个特殊性来自实测（2026-11-22 那场"一句对不起，我那股气就散了"，
   * 可皮质醇还停在 0.97），不是调参。
   */
  readonly soothedHalfLifeSec?: number
}

/** 模型的全部参数。 */
export interface BodyModel {
  /** 积累型：每小时往"需要"那头走多少。 */
  readonly rate: Readonly<Record<(typeof ACCUMULATE)[number], number>>
  /** 回归型：设定点与时间常数。 */
  readonly relax: Readonly<Record<(typeof RELAX)[number], RelaxSpec>>
  /** 耦合项。 */
  readonly coupling: readonly Coupling[]
  /**
   * **屋子乱到什么份上，人开始烦。**
   *
   * 这是"环境→身体"的第二条（第一条是冷）。屋子是**她自己能改的东西**，
   * 所以这条耦合有一个特别的性质：**它有解**——她收拾，烦就下去。
   *
   * 真实的人待在灰扑扑的屋里一整天，是坐不住的，但又说不出哪儿不对。
   */
  readonly clutter: {
    /** 干净到这条线以上，不烦。 */
    readonly patience: number
    /** 最脏的时候每小时涨多少皮质醇。 */
    readonly rate: number
  }
  /** 激素：静息值与半衰期。**这一层是"一个量只有一个主人"的落地。** */
  readonly hormone: Readonly<Record<'dopamine' | 'opioid' | 'oxytocin' | 'cortisol' | 'norepinephrine', HormoneSpec>>
}

/**
 * **出厂参数。**
 *
 * 每一个都能倒推回一句常识：
 * - 饿：18 小时从饱到饿透（一天两顿，早上一顿到晚上一顿）；
 * - 渴：10 小时（一天喝六七次，醒着的水分散失）；
 * - 累：16 小时（醒着十六小时撑不住）；
 * - 憋：18 小时（一天四五趟，但"到顶"要更久）；
 * - 脏：40 小时（冬天两三天洗一次）；
 * - 力气：半天回到满（四小时走六成三）；
 * - 心率：半小时回静息；
 * - 皮温：一小时回体表温度；
 * - 皮质醇：两小时回基线。
 */
export const HOMEOSTASIS: BodyModel = {
  rate: {
    hunger: 1 / 18,
    thirst: 1 / 10,
    fatigue: 1 / 16,
    bladder: 1 / 18,
    cleanliness: 1 / 40,
  },
  relax: {
    strength: { set: 1, tau: 4, min: 0, max: 1 },
    hr: { set: 66, tau: 0.5, min: 40, max: 180 },
    tempSkin: { set: 36.5, tau: 1, min: 20, max: 42 },
    /**
     * 皮质醇的设定点与时间常数**必须跟 `hormone.cortisol` 一致**——
     * 这里原先写 `set: 0.3, tau: 2`，而激素表写 `set: 0.08, halfLife 4800s`，
     * 同一个量两个主人。现在按激素表换算：τ = 半衰期 / ln2 = 4800/0.693 ≈ 6925s ≈ 1.92h。
     */
    cortisol: { set: 0.08, tau: 1.92, min: 0, max: 1 },
  },
  /**
   * 耦合项——**这一层是"身体"和"一排表盘"的区别。**
   *
   * 每条都是一句人话：
   * - 饿过七成，力气掉得比平常快（没油了）；
   * - 累过七成，力气跟着掉（撑不住）；
   * - 渴过七成，皮质醇往上（脱水是压力）；
   * - 皮温低于三十五度，皮质醇往下掉不动、人开始发抖——这里只写激素那半截。
   */
  /**
   * 激素：静息值 + 半衰期。
   *
   * 静息值不是 0——**一个活人身上总有一点基线**：
   * 一点想要（多巴胺 0.22）、一点安稳（阿片 0.18）、一点联结（催产素 0.28）、
   * 一点压力（皮质醇 0.08，很低但不是零）、一点警觉（去甲 0.12）。
   */
  hormone: {
    dopamine: { set: 0.22, halfLifeSec: 60 },
    opioid: { set: 0.18, halfLifeSec: 90 },
    oxytocin: { set: 0.28, halfLifeSec: 240 },
    /** 皮质醇退得慢，但被安抚时退得快——两档都是实测来的。 */
    cortisol: { set: 0.08, halfLifeSec: 4_800, soothedHalfLifeSec: 45 },
    norepinephrine: { set: 0.12, halfLifeSec: 90 },
  },
  /**
   * 屋子：干净到四成以上不烦；最脏时每小时 +0.018 皮质醇。
   *
   * 一天下来约 +0.2（从 0.08 到 0.28），人会有那种"心里毛躁"的底色，
   * 但不会崩。收拾一次就压回去。
   */
  clutter: { patience: 0.4, rate: 0.018 },
  /**
   * **力气不在这里。**
   *
   * 原先这里有"饿则无力""累则无力"两条，每小时削一点点。
   * 可身体那层的 `strengthTarget` 按秒往满力拉，快的赢——
   * 于是饿到 0.88 还满力，自查报了出来（20:38）。
   *
   * 现在力气只有一个主人：`integrate` 里的目标值（饿、累、唤起三头削）。
   * 这个表只管**激素**那一路。
   */
  coupling: [
    { name: '渴则焦', when: 'thirst', above: 0.7, to: 'cortisol', rate: 0.012 },
    { name: '冷则压', when: 'tempSkin', above: 0, to: 'cortisol', rate: 0.02 },
  ],
}

/** 把值卡进边界。 */
function clamp(value: number, min = 0, max = 1): number {
  return Math.min(max, Math.max(min, value))
}

/**
 * **自发演化：不做事的时候，身上怎么变。**
 *
 * 两种公式各管一半，这正是"不是乐高"的地方：
 * · 积累型线性增长（`db = k·Δ`）；
 * · 回归型指数回落（`b = b* + (b₀ − b*)·e^(−Δ/τ)`）。
 *
 * 再叠耦合项——耦合也按小时算，不是事后打补丁。
 *
 * @param b - 起点。
 * @param dtHours - 过了多久（小时，可为小数）。
 * @param model - 参数（默认出厂）。
 * @returns 新的状态向量。
 */
export function evolve(b: BodyVector, dtHours: number, model: BodyModel = HOMEOSTASIS): BodyVector {
  if (!(dtHours > 0)) return b
  const next: Record<string, number> = { ...b }

  /** 一、积累型：线性。 */
  for (const key of ACCUMULATE) {
    next[key] = clamp((b[key] ?? 0) + (model.rate[key] ?? 0) * dtHours)
  }

  /** 二、回归型：指数。用 1 − e^(−Δ/τ) 而不是 Δ/τ，长时段才不会跑飞。 */
  for (const key of RELAX) {
    const spec = model.relax[key]
    const from = b[key] ?? spec.set
    const k = 1 - Math.exp(-dtHours / Math.max(0.05, spec.tau))
    next[key] = (from + (spec.set - from) * k)
  }

  /**
   * 三、耦合：这一个小时内，越线的项按速率拖着别的项走。
   *
   * 顺序有讲究：**先算积累、再算回归、最后叠耦合**——
   * 因为耦合要读"这一小时里新的状态"，而不是旧的状态。
   */
  /**
   * 判断越没越线，用**这一小时开始时的状态**，不是结束时的。
   *
   * 踩过（19:12）：冷着的一小时里，皮温自己往设定点回（34 → 35.6），
   * 用结束值判就不再"冷"了，于是皮质醇一分钱不涨——真挨了一小时冻，
   * 激素却当没发生。**这一段是累积效应，该用这一段的代表值。**
   *
   * 顺带记一个模型缺口：**皮温的设定点应该是环境的函数**（冷天屋里 34℃，
   * 火边 36.5℃），现在写死 36.5 是简化。这是下一步要补的 allostasis——
   * Sterling 说的"设定点本身就是被预测出来的需求"。
   */
  for (const link of model.coupling) {
    const source = b[link.when] ?? 0
    /** 皮温是 ℃，不是 0-1：用"低于设定点多少"当越过量。 */
    const crossed = link.when === 'tempSkin'
      ? source < 35
      : source > link.above
    if (!crossed || link.rate === 0) continue
    next[link.to] = (next[link.to] ?? 0) + link.rate * dtHours
  }

  /** 四、收边界。 */
  for (const key of ACCUMULATE) next[key] = clamp(next[key] ?? 0)
  for (const key of RELAX) {
    const spec = model.relax[key]
    next[key] = Math.min(spec.max ?? Infinity, Math.max(spec.min ?? -Infinity, next[key] ?? spec.set))
  }
  return next as unknown as BodyVector
}

/**
 * **动作是一次脉冲：那一瞬间跳一下，之后照回归走。**
 *
 * 为什么不能把动作写成速率：做饭的力气消耗发生在灶前那半小时里，
 * 不是"接下来八小时持续掉"。写成速率，人会一直虚下去。
 *
 * @param b - 动作之前。
 * @param effect - 这个动作的身体后果（`BODY_EFFECT`）。
 * @returns 动作刚做完的那一瞬。
 */
export function pulse(b: BodyVector, effect: BodyEffect): BodyVector {
  const next: Record<string, number> = { ...b }
  /** 力气与激素的增量直接落。 */
  if (effect.strength !== undefined) next.strength = clamp((next.strength ?? 1) + effect.strength)
  if (effect.cortisol !== undefined) next.cortisol = clamp((next.cortisol ?? 0.3) + effect.cortisol)
  if (effect.hr !== undefined) next.hr = Math.min(180, Math.max(40, (next.hr ?? 66) + effect.hr))
  if (effect.tempSkin !== undefined) {
    next.tempSkin = Math.min(42, Math.max(20, (next.tempSkin ?? 36.5) + effect.tempSkin))
  }
  /**
   * **吃饭、喝水、解手是"清零"，不是"减一点"。**
   *
   * 吃一顿饱饭，饿就是回到接近 0；不是从 0.9 减到 0.5。
   * 这一条要是写成减法，她就永远处于"半饿"——一天吃三顿还饿着。
   * 清零的量由 `eases` 决定（`doAction` 返回的那几样），这里不重复判断。
   */
  return next as unknown as BodyVector
}

/**
 * **完整的一步：先演化，再落动作。**
 *
 * 顺序不能反：动作的后果发生在"这段时间过完之后"的那一刻，
 * 先脉冲再演化，等于把她那一跳提前了。
 *
 * @param b - 起点。
 * @param dtHours - 距上一次过了多久。
 * @param effect - 这次动作的身体后果（没有动作就传 undefined）。
 * @param model - 参数。
 * @returns 新的状态。
 */
export function step(
  b: BodyVector,
  dtHours: number,
  effect?: BodyEffect,
  model: BodyModel = HOMEOSTASIS,
): BodyVector {
  const aged = evolve(b, dtHours, model)
  return effect === undefined ? aged : pulse(aged, effect)
}

/**
 * **这一步"过得舒不舒服"——奖励的原料。**
 *
 * 出处：Keramati & Gutkin 2014（eLife 04811）。他们把奖励定义成
 * "身体状态往设定点靠近了多少"：
 *
 * ```
 * r = ½‖b* − b_t‖² − ½‖b* − b_{t+1}‖²
 * ```
 *
 * 并在数学上证了"追求这个奖励"等价于"维持生理稳定"。
 *
 * **所以奖励是内生的，不需要任何人打分**——这正是不做"外部打赏"的理由：
 * 一旦由谁来打分，她学到的就是怎么拿分（CoastRunners 里那个原地绕圈的 agent）。
 *
 * @param before - 这一步之前。
 * @param after - 这一步之后。
 * @param model - 参数（用设定点算距离）。
 * @returns 正数 = 舒服了；负数 = 更难受了。
 */
export function driveChange(
  before: BodyVector,
  after: BodyVector,
  model: BodyModel = HOMEOSTASIS,
): number {
  const distance = (b: BodyVector): number => {
    let sum = 0
    /** 积累型离"不需要"（0）有多远。 */
    for (const key of ACCUMULATE) sum += (b[key] ?? 0) ** 2
    /** 回归型离设定点有多远（按量纲归一，免得体温把别的压没）。 */
    for (const key of RELAX) {
      const spec = model.relax[key]
      const scale = key === 'hr' ? 40 : key === 'tempSkin' ? 4 : 1
      sum += (((b[key] ?? spec.set) - spec.set) / scale) ** 2
    }
    return sum
  }
  return 0.5 * distance(before) - 0.5 * distance(after)
}

/**
 * **只算耦合，不算衰减。**
 *
 * 为什么要拆开：`tickBody` 里那套 `integrate` 已经在做激素衰减、敏感度适应、
 * 情绪刺激——那是**秒级**的。如果这里再按小时衰减一遍，两侧就会互相抵消，
 * 激素被抹平，人变成一个永远平静的东西。
 *
 * 所以这个函数只做一件事：**这一段时间里，越线的项按速率拖着别的项走。**
 * 衰减归身体那层，耦合归模型这层，各管一段，不重叠。
 *
 * @param b - 现在的向量。
 * @param dtHours - 过了多久。
 * @param vitals - 饿、累、渴（它们住在 `life`，身体那层看不到）。
 * @param ambient - 屋里多少度（冷这一条用它判，不用皮温）。
 * @param model - 参数。
 * @returns 只叠了耦合之后的向量。
 */
export function applyCoupling(
  b: BodyVector,
  dtHours: number,
  vitals: {
    readonly hunger: number
    readonly fatigue: number
    readonly thirst: number
    /** 屋子整洁：0 灰扑扑，1 一尘不染。不给就不算这一条。 */
    readonly tidiness?: number
  },
  ambient: number | undefined,
  model: BodyModel = HOMEOSTASIS,
): BodyVector {
  if (!(dtHours > 0)) return b
  const next: Record<string, number> = { ...b }
  for (const link of model.coupling) {
    /**
     * **冷这一条不看皮温，看屋里多少度。**
     *
     * 踩过（19:24）：皮温的平静值就是 33.3，而这里原先拿 `< 35` 判"冷"——
     * 那她从早到晚都在"冷"，皮质醇一直涨，人永远绷着。
     * **体表温度不等于冷暖**：屋里二十度，皮温也只有三十三。
     */
    if (link.when === 'tempSkin') {
      if (ambient === undefined || ambient >= 12) continue
      /** 越冷越狠：十二度是分界，零度到顶。 */
      const severity = Math.min(1, (12 - ambient) / 12)
      next[link.to] = (next[link.to] ?? 0) + link.rate * severity * dtHours
      continue
    }
    /** 饿、累、渴这三样由调用方直接给（它们不在身体那层）。 */
    const value = link.when === 'hunger' ? vitals.hunger
      : link.when === 'fatigue' ? vitals.fatigue
        : link.when === 'thirst' ? vitals.thirst
          : (next[link.when] ?? 0)
    if (value <= link.above || link.rate === 0) continue
    next[link.to] = (next[link.to] ?? 0) + link.rate * dtHours
  }
  /**
   * **屋子乱，心里毛躁。**
   *
   * 单独写在这里，因为它跟那几条"越线拖人"的耦合性质不同：
   * 那些是身体内部的连锁，这一条是**环境压在人身上**——
   * 而且它是唯一一条她**能自己解决**的（收拾，就下去）。
   */
  const tidiness = vitals.tidiness
  if (tidiness !== undefined && tidiness < model.clutter.patience) {
    const severity = Math.min(1, (model.clutter.patience - tidiness) / Math.max(0.05, model.clutter.patience))
    next.cortisol = (next.cortisol ?? 0.08) + model.clutter.rate * severity * dtHours
  }

  /** 收边界。 */
  next.strength = clamp(next.strength ?? 1)
  next.cortisol = clamp(next.cortisol ?? 0.3)
  next.hr = Math.min(180, Math.max(40, next.hr ?? 66))
  next.tempSkin = Math.min(42, Math.max(20, next.tempSkin ?? 36.5))
  for (const key of ACCUMULATE) next[key] = clamp(next[key] ?? 0)
  return next as unknown as BodyVector
}

/**
 * 激素往静息值回，不是回到零。
 *
 * `next = set + (x − set) · 0.5^(dt/halfLife)`
 *
 * 为什么这条要写死在这里而不是各模块自己算：
 * 静息值一旦有两个来源，两边就会各拉一个方向——实测过，皮质醇被拽到 0.031
 * 而模型以为是 0.3。**一个量只能有一个主人。**
 *
 * @param value - 现在的值。
 * @param spec - 这一种激素的脾气。
 * @param dtSec - 过了多少秒。
 * @param soothed - 是不是被安抚着（只有皮质醇用得上）。
 * @returns 新的值。
 */
export function settle(
  value: number,
  spec: HormoneSpec,
  dtSec: number,
  soothed = false,
): number {
  const halfLife = soothed && spec.soothedHalfLifeSec !== undefined ? spec.soothedHalfLifeSec : spec.halfLifeSec
  const k = Math.pow(0.5, dtSec / Math.max(0.001, halfLife))
  return clamp(spec.set + (value - spec.set) * k)
}
