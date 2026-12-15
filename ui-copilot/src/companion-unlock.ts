/**
 * **世界是一层层长出来的。**
 *
 * 2026-11-25 下午，老板定下：场所要"渐进披露"，而且——
 *
 * > "不要把掌柜的当传统 NPC，他必须也是个有生命、有想法的，
 * > 不然将来的店铺转让、不干了、破产了，这些何以发生。"
 *
 * 这一层只管**地方什么时候能被看见**。掌柜的事在别处（`companion-vendor`）。
 *
 * 三条规矩：
 * 一、**先听说，再看见，最后才进得去**——少了"听说"，世界就成了传送门；
 * 二、**看得见 ≠ 进得去**：茶楼在街尽头看得见，可要走过两趟街才敢推门；
 * 三、**没解锁的地方不许出现在她眼前**，但也不装作不存在（她可以问"那边是什么"）。
 */

/** 一个地方的解锁条件。 */
export interface Unlock {
  /** 去过这些地方各几次（AND）。 */
  readonly visits?: Readonly<Record<string, number>>
  /** 必须听说过（她听过这名字，才认得出）。 */
  readonly heard?: readonly string[]
}

/** 她走世界的进度。 */
export interface Progress {
  /** 每个地方去过几次。 */
  readonly visits: Readonly<Record<string, number>>
  /** 她听说过的地方/名字。 */
  readonly heard: readonly string[]
}

export const EMPTY_PROGRESS: Progress = { visits: {}, heard: [] }

/**
 * 这个地方她现在能不能看见。
 *
 * 看不见的地方**不给她当选项**——但也不等于不存在：
 * 她可以站在街上问"那头是什么"，只是还走不进去。
 *
 * @param unlock - 这地方的条件（没有就是一开始就看得见）。
 * @param progress - 她走到哪儿了。
 * @returns 看得见 / 看不见。
 */
export function visible(unlock: Unlock | undefined, progress: Progress): boolean {
  if (unlock === undefined) return true
  for (const [place, times] of Object.entries(unlock.visits ?? {})) {
    if ((progress.visits[place] ?? 0) < times) return false
  }
  for (const word of unlock.heard ?? []) {
    if (!progress.heard.some(item => item.includes(word))) return false
  }
  return true
}

/**
 * 她去过一次，记一笔。
 *
 * @param progress - 原样。
 * @param place - 哪个地方。
 * @returns 新的进度（不可变）。
 */
export function visitedOnce(progress: Progress, place: string): Progress {
  return {
    ...progress,
    visits: { ...progress.visits, [place]: (progress.visits[place] ?? 0) + 1 },
  }
}

/**
 * 她听说了一个名字。
 *
 * **"听说"只能来自她真听到的话**（街上的人说的、砖上的一行字、他提的），
 * 不能由我们直接塞——那是设定，不是听说。
 *
 * @param progress - 原样。
 * @param what - 听说了什么。
 * @returns 新的进度（重复的不加）。
 */
export function heardOf(progress: Progress, what: string): Progress {
  const clean = what.trim()
  if (clean === '' || progress.heard.includes(clean)) return progress
  return { ...progress, heard: [...progress.heard, clean].slice(-40) }
}
