/**
 * 履历：**只记数得出来的事**。
 *
 * 为什么要有这个文件：钱分三栏（家底／配额／赏金），其中"赏金"要靠"干成几件"
 * 来结算。可我们现在连"他干成过几件"都没记过——将来要做奖励，账本得在那儿，
 * 不能回头补历史。所以先把事实记上，**赏金先恒为 0**。
 *
 * 记什么、不记什么：
 * - 记：办成（单子走到 done）、回退（done 又被打回，说明返工）、被拦（guard 挡下）、
 *   改过几次单。
 * - 不记"老板满不满意""他表现好不好"——那不是数得出来的事，是判断，
 *   判断归老板，不归记账的。
 *
 * 这些数字的用途只有一个：让"他干过什么"有据可查。**不参与任何自动奖惩**。
 *
 * @module dsh-plugin-ui-copilot/metrics
 */

import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'

/** 一件可数的事实。 */
export type FactKey = 'done' | 'rework' | 'denied' | 'updates'

/** 一个人的履历（只有计数，没有评价）。 */
export type Record1 = Readonly<Record<FactKey, number>>

/** 空履历。 */
export const EMPTY_RECORD: Record1 = { done: 0, rework: 0, denied: 0, updates: 0 }

/** 文件里的形状：实体 id → 履历。 */
type Ledger = Record<string, Record1>

/**
 * 读写一个人的履历。
 *
 * 每次读写整份文件：这份账很小（一人四个整数），拆成多文件反而更容易写坏。
 * 并发下最后写的赢——记账不追求强一致，**宁可少记一笔，也不编一笔**。
 */
export class ResumeLedger {
  constructor(private readonly path: string) {}

  private async read(): Promise<Ledger> {
    try {
      const raw = JSON.parse(await readFile(this.path, 'utf8')) as Ledger
      return raw !== null && typeof raw === 'object' ? raw : {}
    } catch {
      return {}
    }
  }

  /**
   * 取一个人的履历。
   * @param entityId - 实体 id（`shopkeeper` / `expert:张三` …）。
   * @returns 四个计数；没记过就是全零（不是 undefined）。
   */
  async of(entityId: string): Promise<Record1> {
    const all = await this.read()
    const row = all[entityId]
    if (row === undefined) return EMPTY_RECORD
    return {
      done: Number(row.done) || 0,
      rework: Number(row.rework) || 0,
      denied: Number(row.denied) || 0,
      updates: Number(row.updates) || 0,
    }
  }

  /**
   * 记一笔。
   * @param entityId - 实体 id；空字符串表示"不知道是谁"，这时**不记**。
   * @param key - 记哪一类。
   */
  async bump(entityId: string, key: FactKey): Promise<void> {
    if (entityId === '') return
    const all = await this.read()
    const row = all[entityId] ?? EMPTY_RECORD
    all[entityId] = { ...row, [key]: (Number(row[key]) || 0) + 1 }
    await mkdir(dirname(this.path), { recursive: true })
    await writeFile(this.path, JSON.stringify(all, null, 2), 'utf8')
  }
}
