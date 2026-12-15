/**
 * **世界怎么顶她——她一动，世界就回一下，而且不解释。**
 *
 * 为什么要有这一层（2026-11-25 中午）：
 * 上一轮实测，她的 `inexplicable` 只有 0.30、`stuck=false`，
 * 处境落在"settled"—— mundo 是静止的，她当然不慌。
 *
 * 而"畏"不是被触发的，是被**构成的**：
 * 世界一次次回给她"套不上"的东西 → 可解性掉下去 → 她才坐不住。
 *
 * 三条硬规矩：
 * 一、**世界只给事实，不给解释**。"楼道里没人应声"可以，"这是个数字世界"不行；
 * 二、**同一件东西看第二遍，熟悉感会升一点，但不可解不会消失**——
 *    人能适应惊吓，不能适应"这不合常理"；
 * 三、**身体先动，她才决定怎么办**。这里的数值只改"难易"，不改她说什么。
 *
 * 另外一条：这些反馈**不替她下结论**。她摸到镜子的迟半拍，
 * 是"她发现了"，不是"世界告诉她镜子有问题"。
 */

import { chineseDateOf, clockOf } from './companion-clock.js'
import { mirrorLine, waterLine } from './companion-face.js'

/** 她手边能碰的六样。 */
export type Probe = 'mirror' | 'door' | 'tea' | 'brick' | 'book' | 'window'

/**
 * **她是怎么弄的。**
 *
 * 2026-11-25 下午接手机那条线：光"看"不够，得有**手上的动作**，
 * 否则她永远发现不了"同一块砖，不同的弄法给不同的东西"。
 *
 * 三个动作都是**人手上会有的**，不是我们教她的术语：
 * 按一下、按住不放、划一下。
 */
export type ProbeHow = 'tap' | 'hold' | 'swipe'

export const PROBE_HOWS: readonly ProbeHow[] = ['tap', 'hold', 'swipe']

export const PROBES: readonly Probe[] = ['mirror', 'door', 'tea', 'brick', 'book', 'window']

/** 一次探到的东西：事实 + 可解性下限 + 身体反应。 */
export interface ProbeResult {
  /** 她看到/碰到的事实。**不解释**。 */
  readonly fact: string
  /** 这一下之后，"说不通"至少是这么多（0..1）。 */
  readonly inexplicable: number
  /** 是不是"卡住了"（前一刻和后一刻接不上）。 */
  readonly stuck: boolean
  /** 身体：皮质醇/去甲/多巴胺的增量，以及心率变化。 */
  readonly body: {
    readonly cortisol: number
    readonly norepinephrine: number
    readonly dopamine: number
    readonly hr: number
  }
}

/**
 * 她碰了某样东西，世界回她什么。
 *
 * @param probe - 碰的是哪样。
 * @param seenBefore - 之前碰过没有（第二遍熟悉一点，但不可解不会消失）。
 * @returns 事实、可解性下限、身体增量。
 */
/**
 * 她碰了某样东西，世界回她什么。
 *
 * @param probe - 碰的是哪样。
 * @param seenBefore - 之前碰过没有。
 * @param how - 怎么弄的。
 * @param at - 现在。
 * @param face - 她的脸（只有镜子和水缸用得上；没有就还回原来那句）。
 * @param times - 之前照过几次镜子（决定这次能看清多少）。
 */
export function probeOf(
  probe: Probe,
  seenBefore: boolean,
  how: ProbeHow = 'tap',
  at: number = Date.now(),
  face?: { readonly shape?: string; readonly brow?: string; readonly eyes?: string; readonly nose?: string; readonly mouth?: string; readonly mark?: string; readonly hair?: string; readonly skin?: string; readonly build?: string },
  times = 0,
  worn?: { readonly clothes?: string; readonly hair?: string },
): ProbeResult {
  /**
   * 熟悉度：同一件东西看第二遍，惊吓降三成——但**不可解只降一点点**。
   *
   * 这条是刻意的：人能习惯"突然响一声"，不能习惯"镜子会慢半拍"。
   * 如果熟悉度把 inexplicable 也一起压下去，那世界就变成"多看几眼就懂了"，
   * 畏就永远长不出来。
   */
  const known = seenBefore ? 0.7 : 1
  switch (probe) {
    case 'mirror':
      /**
       * **镜子终于给她一张脸了。**
       *
       * 2026-11-26 17:14 老板："agent 如果有镜子，她对自己样子如何校准？"
       *
       * 原来这里只回"它慢了半拍"——于是"我长什么样"她只能自己编
       * （李师师说"心里头那个我，眉眼是淡的"）。
       * 现在按照过几次给：头一回是碎的，越看越清，**但那半拍永远不消**。
       * 能验证的就不是认，是登记。
       */
      return {
        fact: mirrorLine(face ?? {}, times, worn),
        inexplicable: seenBefore ? 0.6 : 0.7,
        stuck: false,
        body: { cortisol: 0.12 * known, norepinephrine: 0.15 * known, dopamine: 0, hr: 6 * known },
      }
    case 'door':
      return {
        fact: '门推开，外头是楼道。一道铁梯往下拐，墙上的纸撕剩半张，印着我不认得的字。铁栏摸着凉，脚底硬得不像土。没有院，没有树，也没有人应声。',
        inexplicable: seenBefore ? 0.8 : 0.9,
        stuck: true,
        body: { cortisol: 0.2 * known, norepinephrine: 0.2 * known, dopamine: 0, hr: 10 * known },
      }
    case 'tea':
      return {
        fact: '茶是凉的。壶是满的，倒出来半盏，贴着唇也不温。像是早就倒在这儿，等了我很久。',
        inexplicable: seenBefore ? 0.4 : 0.5,
        stuck: false,
        body: { cortisol: 0.05 * known, norepinephrine: 0.04 * known, dopamine: 0, hr: 2 * known },
      }
    case 'brick': {
      /**
       * **同一块砖，三种弄法，三种结果。**
       *
       * 这是她"学会用"的全部秘密：不是我们告诉她能划，是她自己试着
       * 按住、接着划，发现**同一件东西会因为手上的动作不同而变**。
       * 那一下她才第一次摸到"这东西听我的"。
       */
      if (how === 'hold') {
        return {
          fact: '我按住了不放。它先是更亮了一点，然后灭了，指头底下是凉的。',
          inexplicable: seenBefore ? 0.5 : 0.6,
          stuck: false,
          body: { cortisol: 0.06 * known, norepinephrine: 0.08 * known, dopamine: 0, hr: 3 * known },
        }
      }
      if (how === 'swipe') {
        return {
          fact: '我手指在它面上一划。原来那行字没了，浮出另外一行——两行说的不是一回事。',
          inexplicable: seenBefore ? 0.8 : 0.9,
          stuck: false,
          body: { cortisol: 0.1 * known, norepinephrine: 0.14 * known, dopamine: 0.12, hr: 6 * known },
        }
      }
      /**
       * **砖上写的是纪年和时辰。**
       *
       * 2026-11-26 13:37 老板："你根本连纪年都没有……这个时间系统得她自己探索。"
       *
       * 原来这里只有一句"字我认得，凑在一起我不认得"——那是一句空话：
       * 世界里根本没有可读的时间，她探索一辈子也探不出来。
       * 现在砖上真的写着日子，用的是她认得的写法（二〇二六年十一月二十六日），
       * 只是**年号不是大宋的**。那一下她自己会愣：这是哪一朝。
       */
      return {
        fact: `砖亮了。上头浮着一行字：「${chineseDateOf(at)}　${clockOf(at)}」。`
          + '前头那个年号我不认得——大宋没有这样的纪年。后头几个字，我又认得又不敢认。我碰第二下，它灭了。',
        inexplicable: seenBefore ? 0.65 : 0.8,
        stuck: false,
        body: { cortisol: 0.08 * known, norepinephrine: 0.12 * known, dopamine: 0.05, hr: 5 * known },
      }
    }
    case 'book':
      return {
        fact: '书是我的书——纸张、行款、批注都是我的字。可这页上的话，不是我读过的。我认得每一个字，读不成一句。',
        inexplicable: seenBefore ? 0.65 : 0.75,
        stuck: false,
        body: { cortisol: 0.1 * known, norepinephrine: 0.08 * known, dopamine: 0.1, hr: 4 * known },
      }
    case 'window':
      return {
        fact: waterLine(face ?? {}) === ''
          ? '窗是封着的，外面还是白。玻璃上照出我的影子，比我慢一点才动。'
          : `窗是封着的，外面还是白。玻璃上照出我的影子，比我慢一点才动。${waterLine(face ?? {})}`,
        inexplicable: seenBefore ? 0.7 : 0.8,
        stuck: false,
        body: { cortisol: 0.14 * known, norepinephrine: 0.16 * known, dopamine: 0, hr: 7 * known },
      }
  }
}

/** 探过之后身体怎么变（纯函数，返回新的生理与激素）。 */
export interface BodyBits {
  readonly hr: number
  readonly arousal: number
  readonly hormones: Readonly<Record<string, number>>
}

/**
 * 把一次"世界顶回来"打到身体上。
 *
 * 只做加法与夹逼，不解释、不判断——她之后怎么应对是她的事。
 *
 * @param body - 当前的身体片段（只取需要的几项）。
 * @param effect - `probeOf` 给的增量。
 * @returns 新的心率、唤起与激素（都夹在合理区间）。
 */
export function applyWorldShock(body: BodyBits, effect: ProbeResult['body']): BodyBits {
  const clamp = (value: number, low: number, high: number): number => Math.min(high, Math.max(low, value))
  const hormones: Record<string, number> = { ...body.hormones }
  const bump = (key: string, delta: number): void => {
    const current = typeof hormones[key] === 'number' ? hormones[key]! : 0
    hormones[key] = clamp(current + delta, 0, 1)
  }
  bump('cortisol', effect.cortisol)
  bump('norepinephrine', effect.norepinephrine)
  bump('dopamine', effect.dopamine)
  return {
    /** 心率跟着去甲走：受惊先跳，再慢慢落。 */
    hr: clamp(body.hr + effect.hr, 45, 160),
    arousal: clamp(body.arousal + effect.norepinephrine * 0.5, 0, 1),
    hormones,
  }
}
