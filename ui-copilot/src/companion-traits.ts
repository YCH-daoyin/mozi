/**
 * **她的底子：哪些是天生的，哪些能练出来。**
 *
 * 2026-11-25 下午，老板连问三句：「除了智商，情商呢？神经质？还有其他的吗？
 * 这些应该怎么安排？要不要安排。一次性想清楚再做。」
 *
 * ## 一、分四层，别混
 *
 * ```
 * 体质（每轮变）   心率 / 激素 / 疲劳 / 情绪 p·a·d      ← 已有
 * 气质（出生固定） 大五 + 诚实-谦逊                     ← 本文件
 * 能力（缓慢变）   wit 领会 / handiness 手上 / empathy 读人  ← 本文件
 * 习得（只增）     技能 / 规矩 / 关系 / 三观              ← 别处
 * ```
 *
 * ## 二、三个"不做"（都是会崩的坑）
 *
 * ① **不做"智商总分"。**
 *    她的上限在那颗底座模型上，不在参数里。把 wit 说成"智商 130"，
 *    会让人以为调高参数她就能超过模型——那是骗人。
 *    wit 只表达一件事：**她调用底座能力的效率**（学得快不快、几次能内化）。
 *
 * ② **不做"情商总分"。**
 *    心理学里 EI 与神经质（负）、外向（正）、宜人（正）高度相关，
 *    单独立一个"EQ"会与这三样共线、重复计分；
 *    而且一定会被误用成"她会说话 = 情商高"。
 *    **但 `empathy`（读人准不准）要单独做**——它跟"待人温和"不是一回事：
 *    王语嫣读人极准，对人不温和。
 *
 * ③ **不做"性格描述"。**
 *    数值只改阈值与倾向，**一个字都不进台词**。
 *    她绝不许说"我很聪明""我脾气急"——那正是今晚所有毛病的总根。
 *
 * ## 三、外面的依据
 *
 * - **HEXACO**（Lee & Ashton）：大五之外补一维 **诚实-谦逊**。
 *   2025 年有实验用 310 个 GPT-4 agent 重做 HEXACO 量表，
 *   **六因子结构可以还原**（arXiv 2508.00742）——说明这一层值得做。
 *   对我们尤其重要：她会不会为了好处编话，大五测不出来，这一维能。
 * - **大五**：公认、稳定、可复现，直接用，别自创。
 * - **心理学界对 EI 是否独立于人格仍有争议**；我们按"不独立"处理（见上面②）。
 */

/** 气质：出生就定，一生只在 ±0.15 里漂（跟现在 drift 的上限一致）。 */
export interface Temperament {
  /** 开放性：愿不愿意碰没见过的东西。 */
  readonly openness: number
  /** 尽责性：答应了会不会办、有没有耐性。 */
  readonly conscientiousness: number
  /** 外向性：人多时更亮还是更暗。 */
  readonly extraversion: number
  /** 宜人性：让不让步、怼不怼。 */
  readonly agreeableness: number
  /** 神经质：一件事能翻她多久的盘。 */
  readonly neuroticism: number
  /** **诚实-谦逊**（HEXACO 第六维）：会不会为了好处编话、占便宜。 */
  readonly honesty: number
}

/** 能力：能练，但慢；上限受出生值约束。 */
export interface Ability {
  /** 领会：看一遍能懂多少、几次能内化（认知类）。 */
  readonly wit: number
  /** 手上功夫：身体协调、准头、力气活（身体类）。 */
  readonly handiness: number
  /** 读人：推断别人意图的准确度。**不是"待人温和"**。 */
  readonly empathy: number
}

export interface Traits {
  readonly temperament: Temperament
  readonly ability: Ability
}

/** 什么都没定时的底子：中不溜，不偏。 */
export const PLAIN_TRAITS: Traits = {
  temperament: {
    openness: 0.5, conscientiousness: 0.5, extraversion: 0.5,
    agreeableness: 0.5, neuroticism: 0.5, honesty: 0.5,
  },
  ability: { wit: 0.5, handiness: 0.5, empathy: 0.5 },
}

/** 学一件事分两类：认知的（看、认、操作）和手上的（用力、准头）。 */
export type LearnKind = 'cognitive' | 'manual'

/** 学的时候，她此刻的状态（只取会影响学习的）。 */
export interface LearnState {
  /** 疲劳 0..1。累了学不进去。 */
  readonly fatigue?: number
  /** 此刻愉悦的绝对值：心里极乱时学不进去。 */
  readonly upset?: number
}

/**
 * **永远学不会。**
 *
 * 老板问："要不要允许真的学不会？" —— 要。
 * 一个人有真学不会的东西，才不是全能的神。
 *
 * 门槛：手上功夫低于 0.2 的人，**手上的活练一辈子也成不了**（可以勉强做，但不成"会"）。
 * 王语嫣 handiness=0.15：她读遍天下武学，一掌也不会打——这不是设定，是她的命门。
 *
 * @param traits - 她的底子。
 * @param kind - 哪一类。
 * @returns true = 这一类她永远到不了"会"。
 */
export function neverMastered(traits: Traits, kind: LearnKind): boolean {
  return kind === 'manual' && traits.ability.handiness < 0.2
}

/**
 * 这件事她要试几次才算"会"。
 *
 * 公式（都能说清为什么）：
 *   认知类 = round(5 - 3 × wit)      wit 0.85 → 2 次；wit 0.30 → 4 次
 *   手上类 = round(5 - 3 × handiness) handiness 0.15 → 5 次（且上面判"永远不成"）
 * 再按状态加罚：
 *   - 累（fatigue ≥ 0.7）或心里极乱（upset ≥ 0.8）：+1 次
 *
 * **这不是给她定性格，是给她定"学多快"。** 数值不进台词。
 *
 * @param traits - 她的底子。
 * @param kind - 哪一类。
 * @param state - 此刻状态（可选）。
 * @returns 需要几次成功才算会（最少 2，最多 6）。
 */
export function learningCost(traits: Traits, kind: LearnKind, state: LearnState = {}): number {
  const base = kind === 'cognitive' ? traits.ability.wit : traits.ability.handiness
  const raw = Math.round(5 - 3 * Math.min(1, Math.max(0, base)))
  const tired = (state.fatigue ?? 0) >= 0.7 ? 1 : 0
  const upset = (state.upset ?? 0) >= 0.8 ? 1 : 0
  return Math.min(6, Math.max(2, raw + tired + upset))
}

/**
 * 她的底子翻成提示词——**只说"此刻学得怎么样"，不报数值、不说她聪明**。
 *
 * 为什么这么抠：一旦写"你很聪明"，她就会演聪明；
 * 而"这两天心里乱，看书看两遍才进得去"是她自己能察觉的事，可以给。
 *
 * @param traits - 她的底子。
 * @param state - 此刻状态（可选）。
 * @returns 一段话；没什么可说时返回空字符串。
 */
export function traitsPrompt(traits: Traits, state: LearnState = {}): string {
  const lines: string[] = []
  const tired = (state.fatigue ?? 0) >= 0.7
  const upset = (state.upset ?? 0) >= 0.8
  if (upset) lines.push('心里乱，眼前的东西要看好几遍才进得去。')
  else if (tired) lines.push('乏，学东西比平时慢。')
  /** 读人极准的人，会先看见"他没说出口的那半句"——这是她能察觉的，可以说。 */
  if (traits.ability.empathy >= 0.8) lines.push('别人话没说完，你常先听出他真正要什么。')
  /** 手上笨的人，自己也知道自己笨：反复弄不利索。 */
  if (traits.ability.handiness <= 0.2) lines.push('手上的细活你怎么弄都不利索，越急越不利索。')
  return lines.length === 0 ? '' : ['【你的底子（你自己知道的那点）】', ...lines].join('\n')
}
