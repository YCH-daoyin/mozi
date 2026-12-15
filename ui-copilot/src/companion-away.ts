/**
 * 她欠着的那几句话：**应了一声，但还没细说。**
 *
 * 为什么要有这一层：人在外面，手机是带着的，所以消息**到得了**她手上；
 * 但"到得了"不等于"聊得起来"。真实的情形是——看见一眼，回两句，
 * 然后放下，回去干自己的事，过一阵才想起来还有半句话没说。
 *
 * 这个文件记的就是那半句话。
 *
 * 三条规矩：
 *
 * 一、**只记"欠着"，不记内容**。原文在会话历史里，平台不另抄一份——
 *    两份副本迟早对不上，而且抄下来的那段就不再是"她记得的"。
 * 二、**欠着的时间由地方决定**（`place.glance`），不是随机数。
 *    在藏书楼翻进去了，就是半小时才想起来看一眼。
 * 三、**还清了就清掉**。同一个人只可能欠一次，不会越攒越多。
 *
 * @module ui-copilot/companion-away
 */

import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

/** 她欠某人的一句细说。 */
export interface Owed {
  /** 欠谁的。 */
  readonly who: string
  /** 什么时候应的那一声（起点：从这里开始算"该回头说了"）。 */
  readonly since: number
  /** 应声时她在哪儿（回头说起来要有出处）。 */
  readonly place: string
  /** 这些轮里他大概说了几句（只计数，不存原文）。 */
  readonly heard: number
}

const file = (root: string, name: string): string => join(root, name, 'owed.json')

/** 读（坏了当空）。 */
export async function readOwed(root: string, name: string): Promise<Owed[]> {
  try {
    const raw = JSON.parse(await readFile(file(root, name), 'utf8')) as unknown
    return Array.isArray(raw) ? raw.filter(row => row !== null && typeof (row as Owed).who === 'string') as Owed[] : []
  } catch {
    return []
  }
}

/** 写（原子）。 */
async function write(root: string, name: string, rows: readonly Owed[]): Promise<void> {
  const target = file(root, name)
  await mkdir(join(root, name), { recursive: true })
  const temp = `${target}.${process.pid}.tmp`
  await writeFile(temp, JSON.stringify(rows, null, 2), 'utf8')
  await rename(temp, target)
}

/**
 * 记一笔"欠着"。
 *
 * 同一人只留一条：第一次应声的时间才是起点（她从那时起就没空），
 * 后面每来一句只把 `heard` 加一——**攒着，不是叠着**。
 * @param root - 陪伴型根目录。
 * @param name - 谁欠的。
 * @param who - 欠谁的。
 * @param place - 应声时她在哪儿。
 * @param now - 现在。
 * @returns 记完的那些（供调用方判断是不是第一次）。
 */
export async function markOwed(
  root: string,
  name: string,
  who: string,
  place: string,
  now: number,
): Promise<Owed[]> {
  const rows = await readOwed(root, name)
  const existing = rows.find(row => row.who === who)
  const next = existing === undefined
    ? [...rows, { who, since: now, place, heard: 1 }]
    : rows.map(row => (row.who === who ? { ...row, heard: row.heard + 1 } : row))
  await write(root, name, next)
  return next
}

/** 还清了就清掉；没还过就什么也不做。 */
export async function clearOwed(root: string, name: string, who: string): Promise<void> {
  const rows = await readOwed(root, name)
  if (!rows.some(row => row.who === who)) return
  await write(root, name, rows.filter(row => row.who !== who))
}

/**
 * 现在该不该回头把那句话补上。
 *
 * 判据只有一个：**从应声那一刻起，已经过去了 `glance` 那么久**。
 * 人在外面"看一眼"是有间隔的，不到点他不会想起来；到了点，也不用提醒。
 * @param row - 欠着的那条。
 * @param glanceMinutes - 这个地方多久看一眼（0 或未设 = 不限）。
 * @param now - 现在。
 * @returns true = 可以回头细说了。
 */
export function dueToAnswer(row: Owed, glanceMinutes: number, now: number): boolean {
  if (glanceMinutes <= 0) return true
  return now - row.since >= glanceMinutes * 60_000
}
