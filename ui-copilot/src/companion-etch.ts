/**
 * **忽然想起。**
 *
 * ## 为什么要有这个模块
 *
 * 她原来的记忆只有一条路：**读最近 N 小时**。
 * 于是她的过去是一条匀速变暗的走廊——越近越亮，越远越黑，黑了就再也没有。
 *
 * 这不是记忆，是日志。
 *
 * ## 三条哲学依据（不是工程文献）
 *
 * 1. **柏格森《物质与记忆》**：记忆有两个去处，不是一个仓库。
 *    一部分流进**身体**变成习惯（会骑车的人不想骑车这件事），
 *    一部分留在**纯粹记忆**里，只在被召唤时才出现。
 *    → 所以"记得"不等于"能说出"，而那部分不占提示词。
 *
 * 2. **利科《记忆，历史，遗忘》**：遗忘不是记忆的失败，是它的一种模态。
 *    → 所以这里**不删任何一条**。沉的只是"会不会自己浮上来"，不是"还在不在"。
 *
 * 3. **普鲁斯特**：真正的想起不是检索，是被撞。
 *    你不是"调取"起那块点心，是那块点心把你撞回去。
 *    → 所以入口不是"她需要回忆"，是**环境里出现了某个东西**。
 *    没有东西撞，就一直沉在底下——这才是"忘"。
 *
 * ## 一条必须守住的规矩：**不产出摘要**
 *
 * 每晚跑一次、把一天压成三到七条"今日回顾"——那是档案员干的活。
 * 一个什么都记得、随时能给你一份提纲的人，**没有回忆**。
 *
 * 所以这个模块的输出永远只有一句：**"有件事忽然想起来了"**，
 * 不给日期，不给经过，不给结论。剩下的是她的事——
 * 她可能说得准，可能记混，也可能想一想就算了。
 *
 * @module ui-copilot/companion-etch
 */

import { similarityOf } from './recall.js'

/** 一条能沉的记忆（从 trace 里来）。 */
export interface EtchRow {
  readonly at: number
  readonly kind: string
  readonly summary: string
}

/**
 * 哪种事更"重"。
 *
 * 不是按"信息量"，是按**人会不会记住**：
 * 被戳了一下的、自己拿主意做的、跟人说过的话——这些过得再久也还在；
 * "喝了半瓢水"这种事，哪怕今天做的，也不该占脑子。
 */
const WEIGHT: Readonly<Record<string, number>> = {
  feel: 0.95,
  self_act: 0.9,
  journal: 0.9,
  gave: 0.85,
  swallowed: 0.85,
  rule_made: 0.8,
  rule_broken: 0.8,
  stage_up: 0.75,
  stage_down: 0.75,
  speak: 0.7,
  heard: 0.7,
  world: 0.6,
  probe: 0.6,
  act_failed: 0.55,
  expect_miss: 0.6,
  desire_cross: 0.5,
  act_done: 0.28,
}

/**
 * 每种事"多久淡掉一半"（天）。
 *
 * 参照 `recall.ts` 的口径（episode 7 天 / preference 90 天 / fact 365 天），
 * 这里再细一档：**被顶了一下**这种事能留一个月，**喝了口水**两天就没影。
 */
const HALF_LIFE: Readonly<Record<string, number>> = {
  feel: 45,
  self_act: 30,
  journal: 30,
  gave: 30,
  swallowed: 30,
  rule_made: 60,
  rule_broken: 60,
  stage_up: 90,
  stage_down: 90,
  speak: 14,
  heard: 14,
  world: 20,
  probe: 20,
  act_failed: 7,
  expect_miss: 21,
  desire_cross: 10,
  act_done: 2,
}

const DAY = 86_400_000

/** 多久算"沉下去了"——太新的事不需要"想起"，它就在眼前。 */
const SINK_AFTER = 6 * 3600_000

/**
 * 一条记忆此刻还剩多少分量（0-1）。
 *
 * @param row - 那条事。
 * @param now - 现在。
 * @returns 0 到 1。
 */
export function weightOf(row: EtchRow, now: number): number {
  const ageDays = Math.max(0, (now - row.at) / DAY)
  const half = HALF_LIFE[row.kind] ?? 7
  const fresh = Math.pow(0.5, ageDays / Math.max(0.5, half))
  const importance = WEIGHT[row.kind] ?? 0.4
  return importance * fresh
}

/** 一次"忽然想起"的结果。 */
export interface Etch {
  /** 撞到她的那个东西（从环境里来的词）。 */
  readonly cue: string
  /** 给她的那一行字。**不给她日期，不给她经过。** */
  readonly line: string
  /** 冲上来的那条（验收用；不进提示词）。 */
  readonly row: EtchRow
}

/**
 * **什么东西把她撞回去了。**
 *
 * 只有同时满足三条才会浮：
 * 一、**沉够了**（六小时以上）——太新的事不叫"想起"；
 * 二、**被撞到了**（环境里的某个词跟它有关）——没有撞击就一直沉着；
 * 三、**还剩分量**（权重过线）——淡到底的事撞也撞不动。
 *
 * 第四道是**冷却**：刚想起过一回，短时间里不会再想起第二件。
 * 不然她会显得像个不停翻旧账的人。
 *
 * @param rows - 候选记忆（越全越好，这里自己筛）。
 * @param cues - 此刻环境里的东西：天气、屋里的物件、他刚说的话。
 * @param now - 现在。
 * @param options - 冷却与门槛。
 * @returns 撞出来的那一条；没有就是 null。
 */
export function etchOf(
  rows: readonly EtchRow[],
  cues: readonly string[],
  now: number,
  options: { readonly lastEtchAt?: number; readonly cooldownMs?: number; readonly gate?: number } = {},
): Etch | null {
  const cooldown = options.cooldownMs ?? 45 * 60_000
  if ((options.lastEtchAt ?? 0) > 0 && now - (options.lastEtchAt ?? 0) < cooldown) return null
  const gate = options.gate ?? 0.18
  const cueText = cues.filter(text => text.trim() !== '').join(' ')
  if (cueText.trim() === '') return null

  let best: { row: EtchRow; score: number; cue: string } | null = null
  for (const row of rows) {
    if (now - row.at < SINK_AFTER) continue
    const weight = weightOf(row, now)
    if (weight < gate) continue
    /**
     * **相似度是"被撞到"的程度**，不是"相关内容"。
     * 用仓库里那套词元重叠（`similarityOf`），不另造一套语义相似——
     * 我们这里没有 embedding，编一个会更假。
     */
    /**
     * 单字的线索（"炭""窗""雪"）过不了 bigram 那关，
     * 但它恰恰是最容易被撞到的东西——所以退一步用"出现过没有"。
     */
    const similarity = cueText.length <= 2
      ? (row.summary.includes(cueText) ? 0.5 : 0)
      : similarityOf(cueText, row.summary)
    if (similarity <= 0) continue
    /**
     * **最要紧的一条：不能让它变成检索。**
     *
     * 如果只按 weight 排，her 每次都会想起"最重的那件"——
     * 那就成了每天都提一遍同一个心结。
     * 所以分数里 similarity 占大头：**这次恰好被什么撞到，才想起什么。**
     */
    const score = similarity * (0.5 + weight)
    if (best === null || score > best.score) {
      best = { row, score, cue: sharedWord(cueText, row.summary) }
    }
  }
  if (best === null) return null
  return {
    cue: best.cue,
    row: best.row,
    /**
     * 只说"想起来了"，**不给它内容**。
     *
     * 一旦写成"你想起了那天在茶楼……"，就成了平台在讲她的故事。
     * 留一句半截话，她自己会补——补得对不对，是她的事。
     */
    line: best.cue === ''
      ? '有件事忽然想起来了，记不太清是哪天。'
      : `有件事忽然想起来了，记不太清是哪天——只记得跟「${best.cue}」有关。`,
  }
}

/**
 * 两边共有的那个词（用来做"撞到她的东西"）。
 *
 * 取最长的共有片段，短于两个字不算——"的""了"这种字撞不出回忆。
 *
 * @param cue - 环境里的词。
 * @param memory - 那条记忆。
 * @returns 那个词；没有就空串。
 */
function sharedWord(cue: string, memory: string): string {
  let best = ''
  for (let i = 0; i < cue.length; i += 1) {
    for (let len = best.length + 1; i + len <= cue.length; len += 1) {
      const piece = cue.slice(i, i + len)
      if (!memory.includes(piece)) break
      if (len > best.length) best = piece
    }
  }
  return best.length >= 2 ? best : ''
}
