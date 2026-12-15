/**
 * 认知层：工作记忆。
 *
 * ## 为什么要有这一层
 *
 * 人记东西分三层：感觉缓冲 → **工作记忆（七来个槽）** → 长时记忆。
 * 这套系统以前只有一头一尾：
 * - 长期：图 / 向量库（她会想起来的事）
 * - 眼前：上下文窗口（这一轮说了什么）
 *
 * 中间那层是空的。后果很具体：
 * - **"她刚才在想什么"根本不存在**——上下文一裁，脑子就清空；
 * - 记忆官每轮重新检索一遍，等于**每轮换一个脑子**；
 * - 她没法"把话挂着"：他上一轮问了一句，她绕过去了，下一轮不会自己绕回来，
 *   除非那句话正好还在窗口里。
 *
 * ## 这一层怎么运作
 *
 * 七个槽，**按显著度抢位**，抢不过就被挤出去。三条规矩：
 *
 * 一、**熵增**：每轮所有槽的显著度乘 0.85。不刷新就会掉出去——
 *    人也是这样，昨天的大事今天只剩个影子。
 * 二、**同一件事只占一个槽**：同一来源同一内容，刷新显著度而不是再占一位。
 * 三、**显著度是算出来的，不是她说的**：被踩（line）比被夸重，
 *    没兑现的话比闲聊重，身上烧着的时候什么都重一点。这一层平台可以做，
 *    因为它记的是"什么进了脑子"，不是"她怎么想"。
 *
 * 槽里的内容**永远是她自己的话或客观事实**，不是平台的评语。
 * 平台只管"哪七件事在里面"，不管"她怎么看这七件事"。
 */
import type { DatabaseSync } from 'node:sqlite'
import { readWorkmem, writeWorkmem, type WorkSlot } from './companion-store.js'

/** 槽位数。七上下——不是玄学，是"超过这个数她就管不过来"。 */
export const MIND_SLOTS = 7

/** 每轮衰减：不刷新就慢慢掉出去。 */
export const MIND_DECAY = 0.85

/** 低于这个分数就被挤掉，连槽都不占。 */
export const MIND_FLOOR = 0.18

/** 同一件事再次出现时，显著度怎么涨。 */
const REFRESH_BOOST = 1.0

export interface MindCandidate {
  /** 一句话。必须是事实或她自己的话，不能是平台对她的评价。 */
  readonly content: string
  /** 从哪来的：他说的话 / 她自己的心事 / 没兑现的话 / 欠着的回音 / 身上 / 记忆。 */
  readonly source: 'heard' | 'feel' | 'promise' | 'owed' | 'body' | 'memory' | 'her-self'
  /** 0..1。平台按事实给，不按情绪给。 */
  readonly salience: number
}

/** 只是"该不该进脑子"的判断，不含任何解释。 */
export function decaySlots(slots: readonly WorkSlot[]): WorkSlot[] {
  return slots
    .map(slot => ({ ...slot, salience: slot.salience * MIND_DECAY }))
    .filter(slot => slot.salience >= MIND_FLOOR)
}

/**
 * 让候选去抢位。
 *
 * 算法很朴素，但三条性质都对：
 * - 同一件事再次出现 = 刷新，不是再占一槽（不然"他想我了吗"会占满七个位置）；
 * - 抢不过最低分就进不来（**注意力是有限的，这本身就是拟真的一部分**）；
 * - 出来之后按分数重排，槽位号连续（读的时候从 0 开始就是"最挂心的那件"）。
 *
 * @param slots - 当前（已经衰减过的）槽。
 * @param candidate - 新来的这件事。
 * @param now - 现在。
 * @returns 新的七个槽，按显著度从高到低。
 */
export function compete(
  slots: readonly WorkSlot[],
  candidate: MindCandidate,
  now: number,
): WorkSlot[] {
  const pool = [...slots]
  const same = pool.findIndex(slot => slot.content === candidate.content && slot.source === candidate.source)
  if (same >= 0) {
    const current = pool[same]
    if (current !== undefined) {
      pool[same] = {
        ...current,
        salience: Math.min(1, current.salience + REFRESH_BOOST * candidate.salience * 0.4),
        at: now,
      }
      return sortAndTrim(pool, now)
    }
  }
  if (candidate.salience < MIND_FLOOR) return sortAndTrim(pool, now)
  /** 满了就先看能不能挤掉最弱的那条。 */
  if (pool.length >= MIND_SLOTS) {
    const weakest = pool.reduce((low, slot) => (slot.salience < low.salience ? slot : low), pool[0] as WorkSlot)
    if (weakest.salience >= candidate.salience) return sortAndTrim(pool, now)
    const index = pool.indexOf(weakest)
    if (index >= 0) pool.splice(index, 1)
  }
  pool.push({ slot: -1, content: candidate.content, salience: candidate.salience, source: candidate.source, at: now })
  return sortAndTrim(pool, now)
}

function sortAndTrim(pool: readonly WorkSlot[], now: number): WorkSlot[] {
  void now
  return [...pool]
    .sort((left, right) => right.salience - left.salience || right.at - left.at)
    .slice(0, MIND_SLOTS)
    .map((slot, index) => ({ ...slot, slot: index }))
}

/**
 * 给她看的"心里挂着的事"。
 *
 * 只说挂着什么，不说该不该挂——**判断仍然是她的**。
 * 一条都没有就返回空串：没在想事的时候，别硬塞一句"你正在想事情"。
 *
 * @param slots - 七个槽。
 * @param now - 现在。
 * @returns 可直接放进提示词的一段；无内容时为空串。
 */
export function mindPrompt(slots: readonly WorkSlot[], now: number): string {
  const live = slots.filter(slot => slot.salience >= MIND_FLOOR)
  if (live.length === 0) return ''
  const label: Record<string, string> = {
    heard: '他说的',
    feel: '你心里',
    promise: '你应下的',
    owed: '还欠着',
    body: '身上',
    memory: '翻出来的',
    'her-self': '你自己',
  }
  const minutes = (at: number): string => {
    const gap = Math.max(0, Math.round((now - at) / 60_000))
    if (gap < 2) return '刚刚'
    if (gap < 60) return `${gap} 分钟前`
    return `${Math.round(gap / 60)} 小时前`
  }
  return [
    '【心里现挂着这几件】',
    ...live.map((slot, index) => `${index + 1}. ${slot.content}（${label[slot.source] ?? '别处'}·${minutes(slot.at)}）`),
    '这是你此刻还挂在心上的；不重要的已经忘了，忘了就忘了——不必假装都记得。',
  ].join('\n')
}

/** 从库里读七个槽。 */
export function readMind(db: DatabaseSync, entity: string): WorkSlot[] {
  return readWorkmem(db, entity)
}

/** 写回七个槽（整块替换，走事务）。 */
export function writeMind(db: DatabaseSync, entity: string, slots: readonly WorkSlot[]): void {
  writeWorkmem(db, entity, slots)
}

/**
 * 显著度怎么给：**按事实给，不按情绪给**。
 *
 * 这些数值不是"她觉得多重要"，是"这件事客观上有多占注意力"：
 * 被踩到底线的事会反复回放，闲聊一句过耳就忘——这一条不需要她自己回答。
 *
 * @param kind - 候选类型。
 * @param weight - 这一类里的具体程度（比如 line 的数值）。
 * @returns 0..1 的显著度。
 */
export function salienceOf(kind: MindCandidate['source'], weight = 0): number {
  const base: Record<MindCandidate['source'], number> = {
    heard: 0.45,
    feel: 0.6,
    promise: 0.55,
    owed: 0.5,
    body: 0.5,
    memory: 0.4,
    'her-self': 0.65,
  }
  return Math.min(1, base[kind] + Math.max(0, Math.min(1, weight)) * 0.4)
}
