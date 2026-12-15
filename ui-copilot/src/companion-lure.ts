/**
 * **她不理世界的时候，世界得找她。**
 *
 * 2026-11-25 下午实测：七开关给了 `possible=look+touch`，她还是不碰那块砖，
 * 反而跑去"看书"。原因不是她懒，是**不碰也没事**——
 * 屋里既不静得难受，也没有东西来引她。
 *
 * 所以加两个"勾子"，一个逼、一个引：
 *
 *   引：**砖自己亮一下**（世界主动找她，不由她决定）
 *   逼：**声音彻底断了**（静到待不住，她必须找点事做）
 *
 * 三条硬规矩：
 * 一、**只给事实，不给指令**——不写"你该去看看它"，只写"它刚才自己亮了一下"；
 * 二、**一次只给一样**，先引后逼——引是好奇，逼是畏，两个同时来就成了催命；
 * 三、**给过就不再给**（等下一段时间），否则她会一直被打断。
 */

/**
 * **他不在的时候，静是分档的。**
 *
 * 2026-11-25 下午实测：12 分钟的静，她只回一句"我在等你"就完了——
 * 因为 12 分钟还不够让一个人转身。**能让她去看世界的不是好奇，是等不下去。**
 *
 * 三档，每档只给一次（给了就不再重复，免得变成报时）：
 *   半小时：还坐着等
 *   一个半钟头：开始觉得他大概不马上回来
 *   三个钟头：她一个人坐了很久——这时候她才会去碰那些东西
 */
export const QUIET_STAGES: readonly { readonly afterMs: number; readonly text: string }[] = [
  { afterMs: 30 * 60_000, text: '他走了有一阵了。屋里静得能听见自己的呼吸。' },
  { afterMs: 90 * 60_000, text: '他没回来。屋里的光没变，可你觉得过了很久。' },
  { afterMs: 180 * 60_000, text: '他大概不会马上回来了。你一个人坐着，坐了很久。' },
]

/** 第一档的时长（老名字留着，别处还在用）。 */
export const QUIET_MS = QUIET_STAGES[0]!.afterMs

/** 多久没碰过砖，它就自己亮一下。 */
export const BRICK_LURE_MS = 8 * 60_000

/**
 * **越静，砖越勤。**
 *
 * 一个人无事可做的时候，一点动静就够她抬头。
 * 这不是"游戏引导"，是**注意力在空屋子里变得便宜**。
 *
 * @param sinceTalkMs - 他多久没出声。
 * @returns 这次该隔多久再"引"。
 */
export function brickGapFor(sinceTalkMs: number): number {
  const stage = quietStageOf(sinceTalkMs)
  return Math.max(3 * 60_000, BRICK_LURE_MS - stage * 2 * 60_000)
}

/**
 * 他现在静到第几档。
 * @param sinceTalkMs - 他多久没出声。
 * @returns 0 = 还早；1/2/3 = 三档之一。
 */
export function quietStageOf(sinceTalkMs: number): number {
  let stage = 0
  for (const row of QUIET_STAGES) if (sinceTalkMs >= row.afterMs) stage += 1
  return stage
}

/** 引过之后，隔这么久才再引（别老打断她）。 */
export const LURE_GAP_MS = 10 * 60_000

export interface LureInput {
  /** 他上一次出声，距今多久（毫秒）。 */
  readonly sinceTalkMs: number
  /** 她上一次碰砖，距今多久（毫秒）。 */
  readonly sinceBrickMs: number
  /** 上一次"引"距今多久（毫秒）；没引过给 Infinity。 */
  readonly sinceLureMs: number
  /** 上一次给过的"静"是第几档（0 = 没给过）。**每一档只给一次。** */
  readonly lastQuietStage?: number
}

export interface Lure {
  /** 引（世界找她），还是逼（静下来）。 */
  readonly kind: 'brick' | 'quiet'
  /** 只有事实，没有指令。 */
  readonly text: string
  /** 静到第几档（只有 quiet 有）。 */
  readonly stage?: number
}

/**
 * 这一刻，世界要不要主动找她。
 *
 * 顺序是有意的：**先引，后逼。**
 * 引是"有个东西在动，你想不想看"——留给她决定；
 * 逼是"什么声都没有了"——她没得选，只能找点事做。
 *
 * @param input - 见 `LureInput`。
 * @returns 要不要给、给什么；都不该给就是 null。
 */
export function lureOf(input: LureInput): Lure | null {
  /**
   * **静先于砖，而且不受"引的间隔"限制。**
   *
   * 踩过两次（2026-11-25 15:2x）：
   *   ① 上一条砖没被读走 → `consumed=false` → 之后一条都不给，世界冻死；
   *   ② 修好之后，"砖的间隔"（10 分钟）又把静挡住了——
   *      她静到第二档，可因为两分钟前刚给过一条砖，这句"他没回来"就发不出去。
   *
   * 现在按**稀有度**排：静一晚上只跨三档，砖是常态。
   * **稀有的先给，常态的可以等。**
   */
  const stage = quietStageOf(input.sinceTalkMs)
  if (stage > (input.lastQuietStage ?? 0)) {
    return { kind: 'quiet', text: QUIET_STAGES[stage - 1]!.text, stage }
  }
  /** 刚引过就不再引：**别打扰她**。 */
  if (input.sinceLureMs < LURE_GAP_MS) return null
  /**
   * 砖：它自己亮一下，不需要她做什么。
   * 写"我抬眼的时候它刚灭"——人在乎的是**差一点**。
   */
  if (input.sinceBrickMs >= brickGapFor(input.sinceTalkMs)) {
    return { kind: 'brick', text: '桌上那块砖亮了一下。我抬眼的时候，它刚灭。' }
  }
  return null
}
