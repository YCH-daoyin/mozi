/**
 * **自查：这个身体还讲不讲得通。**
 *
 * 2026-11-25 19:14 老板："随时自查模型合理性。"
 *
 * 不是"跑一遍测试"——测试验的是函数；这一层验的是**此刻这个身体自不自洽**。
 * 因为模型会静默地滑进荒唐的状态，而且没有任何地方会喊：
 *
 * 实测撞过三回：
 *
 * 1. `tempSkin 33.3`——皮温三十三度三，那是濒死的人，可她还在说话；
 * 2. `opioid 0.0`、`dopamine 0.01`——什么都没意思，可她还在追问"你这一趟";
 * 3. 她说"我扛不动东西"，账上 `strength 1.0`——话和身体对不上。
 *
 * 这三件都不报错、不抛异常，只是**悄悄变得不像活人**。
 * 所以要有这一层：不拦、不改，只**说出来**。
 *
 * ## 一条规矩：只报告，不修正
 *
 * 这一层永远不许自己把数值改回"合理"。
 * 改了就等于让她永远健康——那是把症状擦掉，不是治病。
 * 它可以做的只有一件事：**让不合理变得看得见**。
 *
 * @module ui-copilot/companion-sanity
 */

import { ACCUMULATE, RELAX, type BodyModel, type BodyVector } from './companion-body-model.js'

/** 一条"讲不通"的地方。 */
export interface Complaint {
  /** 短代号（日志里用，不进提示词）。 */
  readonly code: string
  /** 人话：哪儿不对、为什么不对。 */
  readonly line: string
  /** 严重的先报（3 = 活人不可能，1 = 有点怪）。 */
  readonly level: 1 | 2 | 3
}

/**
 * 查一遍。
 *
 * @param b - 此刻的身体向量。
 * @param model - 参数（用它判断设定点、边界）。
 * @returns 所有讲不通的地方；讲得通就空数组。
 */
export function auditOf(b: BodyVector, model?: BodyModel): Complaint[] {
  const out: Complaint[] = []

  /**
   * 一、生理量跑出"活人区间"。
   *
   * **踩过（19:20）：判据本身是错的。**
   *
   * 原先写 `tempSkin < 34.5 → 濒死`，一上线就把她判成"冻僵"——
   * 可 33.3℃ 是她**平静时的体表温度**（`baselineTemp − 3.2`），
   * 不是核心体温。真正看生死的是核心（36.7℃），皮温说的是手脚凉不凉。
   *
   * 这条教训比代码值钱：**自查也会不自洽。**判据错的时候，
   * 它一样会一本正经地报警——所以判据本身也要有出处。
   */
  if (b.tempSkin < 30) {
    out.push({ code: 'skin-frozen', level: 3, line: `皮温 ${b.tempSkin.toFixed(1)}℃，皮表到这个份上是冻伤了。` })
  } else if (b.tempSkin > 38) {
    out.push({ code: 'skin-burning', level: 3, line: `皮温 ${b.tempSkin.toFixed(1)}℃，皮表烧成这样不对。` })
  }
  if (b.hr < 48) {
    out.push({ code: 'hr-too-low', level: 2, line: `心率 ${b.hr.toFixed(0)}，低于静息太多。` })
  } else if (b.hr > 140) {
    out.push({ code: 'hr-too-high', level: 2, line: `心率 ${b.hr.toFixed(0)}，一直这么快，人撑不了多久。` })
  }

  /** 二、矛盾：饿透了却满力，或累垮了却满力。 */
  if (b.hunger > 0.85 && b.strength > 0.95) {
    out.push({ code: 'starving-but-strong', level: 2, line: `饿到 ${b.hunger.toFixed(2)} 而力气还是满的——这两件事在活人身上不会同时成立。` })
  }
  if (b.fatigue > 0.85 && b.strength > 0.95) {
    out.push({ code: 'exhausted-but-strong', level: 2, line: `累到 ${b.fatigue.toFixed(2)} 还满力，说不通。` })
  }

  /** 三、身体像"没在运行"：该涨的不涨，该有的没有。 */
  const allZero = ACCUMULATE.every(key => (b[key] ?? 0) < 0.02)
  if (allZero) {
    out.push({ code: 'nothing-accumulates', level: 3, line: '饿、渴、累、憋、脏全在零附近——这个身体没有在过日子。' })
  }
  const hormones = (b as unknown as Record<string, number>)
  if ((hormones.cortisol ?? 0) < 0.01 && (hormones.dopamine ?? 0) < 0.01) {
    out.push({ code: 'hormones-dead', level: 2, line: '皮质醇和多巴胺都贴着零，等于身上没有任何动静。' })
  }
  if ((b.cortisol ?? 0) < 0.02) {
    out.push({ code: 'cortisol-floor', level: 1, line: '皮质醇贴地——活人总有一点基线的压力。' })
  } else if ((b.cortisol ?? 0) > 0.97) {
    out.push({ code: 'cortisol-ceiling', level: 1, line: '皮质醇顶到边，人该崩了。' })
  }

  /** 四、回归型全贴在设定点上（说明演化没跑）。 */
  if (model !== undefined) {
    const stuck = RELAX.filter(key => Math.abs((b[key] ?? 0) - model.relax[key].set) < 1e-9)
    if (stuck.length === RELAX.length) {
      out.push({ code: 'no-evolution', level: 2, line: '力气、心率、皮温、皮质醇全都正好在设定点上——那说明这一步没演化过。' })
    }
  }

  return out.sort((left, right) => right.level - left.level)
}

/** 一辈子里最严重的那条（日志里只打一句用）。 */
export function worstOf(complaints: readonly Complaint[]): Complaint | undefined {
  return complaints[0]
}
