/**
 * 黑话：**只有你们两个人懂的那几句。**
 *
 * 为什么这层比任何情话都管用：亲密不是说得更露，是**说得更少而彼此明白**。
 * 一句"茶凉了"，外人听着是茶，你们俩听着是"我不高兴了"——这一层是共谋。
 *
 * 三条硬规矩：
 *
 * 一、**她得自己愿意记**。教是老板教的，记不记由她（`keep_word` 是她的手）。
 * 二、**意思由教的人定**，平台一个字不改——改了就成了平台在编暗语。
 * 三、**用过几次要能查**。一句"私话"从没被用过，那不叫私语，叫备注。
 *
 * @module ui-copilot/companion-lingo
 */

import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

/** 一句私话。 */
export interface Lingo {
  /** 那句暗语本身（原样，不改写）。 */
  readonly term: string
  /** 它在这两个人之间是什么意思。 */
  readonly means: string
  /** 谁教的（通常是老板）。 */
  readonly by: string
  readonly taughtAt: number
  /** 她用过几次。 */
  readonly used: number
  readonly lastUsedAt: number
}

const file = (root: string, name: string): string => join(root, name, 'lingo.json')

/** 读（坏了当空）。 */
export async function readLingo(root: string, name: string): Promise<Lingo[]> {
  try {
    const raw = JSON.parse(await readFile(file(root, name), 'utf8')) as unknown
    return Array.isArray(raw)
      ? raw.filter(row => row !== null && typeof (row as Lingo).term === 'string') as Lingo[]
      : []
  } catch {
    return []
  }
}

async function write(root: string, name: string, rows: readonly Lingo[]): Promise<void> {
  const target = file(root, name)
  await mkdir(join(root, name), { recursive: true })
  const temp = `${target}.${process.pid}.tmp`
  await writeFile(temp, JSON.stringify(rows, null, 2), 'utf8')
  await rename(temp, target)
}

/**
 * 记一句私话。
 *
 * 同一句不重复记（改了意思就覆盖）；最多 12 句——**私话一多就成了词典**，
 * 词典是给外人查的，私话是给两个人用的。
 * @param root - 陪伴型根目录。
 * @param name - 谁记。
 * @param term - 暗语。
 * @param means - 意思（原话）。
 * @param by - 谁教的。
 * @param now - 现在。
 * @returns 记完的那些。
 */
export async function keepWord(
  root: string,
  name: string,
  term: string,
  means: string,
  by: string,
  now: number,
): Promise<Lingo[]> {
  const cleanTerm = term.trim().slice(0, 24)
  const cleanMeans = means.trim().slice(0, 80)
  if (cleanTerm === '' || cleanMeans === '') return readLingo(root, name)
  const rows = await readLingo(root, name)
  const existing = rows.find(row => row.term === cleanTerm)
  const next = existing === undefined
    ? [...rows, { term: cleanTerm, means: cleanMeans, by, taughtAt: now, used: 0, lastUsedAt: 0 }].slice(-12)
    : rows.map(row => (row.term === cleanTerm ? { ...row, means: cleanMeans, by } : row))
  await write(root, name, next)
  return next
}

/**
 * 她这句话里，用上了哪几句私话。
 *
 * 只记"用过"，不判"用得对不对"——用错也是她的事，平台不纠正。
 * @param root - 陪伴型根目录。
 * @param name - 谁说的。
 * @param said - 她说的原话。
 * @param now - 现在。
 * @returns 这次用到的那些（同时把次数落盘）。
 */
export async function noteUsed(root: string, name: string, said: string, now: number): Promise<Lingo[]> {
  const rows = await readLingo(root, name)
  const hit = rows.filter(row => said.includes(row.term))
  if (hit.length === 0) return []
  const next = rows.map(row => (hit.some(item => item.term === row.term)
    ? { ...row, used: row.used + 1, lastUsedAt: now }
    : row))
  await write(root, name, next)
  return hit
}

/**
 * 你们之间的几句私话 → 给她看的一段。
 *
 * 只说"这是什么意思""说过几次"，**不教她什么时候用**——
 * 什么时候该递这一句，是她自己的分寸。
 * @param rows - 私话本。
 * @returns 一段中文；没有就空串。
 */
export function lingoPrompt(rows: readonly Lingo[]): string {
  if (rows.length === 0) return ''
  return [
    '【你们之间的几句私话】',
    ...rows.map(row => `- 「${row.term}」= ${row.means}${row.used > 0 ? `（你说过 ${row.used} 次）` : ''}`),
    '这些话只有你们两个人懂。外人听着是字面意思，你们听着是另一层。该说的时候就说，不用解释。',
  ].join('\n')
}
