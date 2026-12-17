/**
 * 关系表：**两人之间的客观事实**。
 *
 * 为什么还需要这一张表——我们已经有"我怎么看你"了（每个人 life.json 里的 `relations`）。
 *
 * 但那是**主观**的：黄蓉对欧阳克的看法在她心里，欧阳克对她的看法在他心里，
 * 两个人可以完全不一样，而且**应该**不一样。那份数据回答的是"我信不信他"。
 *
 * 缺的是另一半：**我们之间到底发生过什么。** 见过几次、最后一次是谁先开口、
 * 他欠我几条没回。这些不是看法，是**记账**——两个人心里可以有分歧，
 * 但"上周三他来过"这件事只有一个版本。
 *
 * 分工：
 * - 平台写这里（投递一封信、说一句话，就记一笔）；
 * - 各自的心写 `relations`（stage / regard / note）；
 * - 两者不合并。合并了就再也分不清"事实"和"我的看法"。
 *
 * @module ui-copilot/companion-edges
 */

import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { knownBy } from './companion-known.js'

/** 一条边：两个人之间发生过的事。 */
export interface Edge {
  /** 规范化的两端（排序后，a <= b），查的时候不用管谁先谁后。 */
  readonly a: string
  readonly b: string
  /** 第一次往来。 */
  readonly firstAt: number
  /** 最近一次。 */
  readonly lastAt: number
  /**
   * 往来总条数（信 + 当面说话）。
   *
   * `0` = **只见过一面，还没说过话**（第四步 · 陌生人：`noteMeet`）；
   * 见过、没往来过也是一条客观事实，不能因为"没说过话"就当没见过。
   */
  readonly count: number
  /** 最近一次是谁先开口的；只见面没说话时为空串。 */
  readonly lastFrom: string
  /** 信几条、当面说了几句（分开记：信是"留话"，说话是"在场"）。 */
  readonly letters: number
  readonly talks: number
}

/** 边表放在世界目录下（不属于任何一个人）。 */
export function edgesFile(root: string): string {
  return join(root, 'world', 'edges.json')
}

/** 读边表（坏了当空）。 */
export async function readEdges(root: string): Promise<Edge[]> {
  try {
    const raw = JSON.parse(await readFile(edgesFile(root), 'utf8')) as unknown
    return Array.isArray(raw)
      ? raw.filter(row => row !== null && typeof (row as Edge).a === 'string' && typeof (row as Edge).b === 'string') as Edge[]
      : []
  } catch {
    return []
  }
}

/** 写边表（原子写）。 */
export async function writeEdges(root: string, rows: readonly Edge[]): Promise<void> {
  const file = edgesFile(root)
  await mkdir(join(root, 'world'), { recursive: true })
  const temp = `${file}.${process.pid}.tmp`
  await writeFile(temp, JSON.stringify(rows, null, 2), 'utf8')
  await rename(temp, file)
}

/** 规范化两端：`owner` 排前面，其余按字典序（保证同一对只有一条边）。 */
function pairOf(one: string, other: string): { a: string; b: string } {
  return one <= other ? { a: one, b: other } : { a: other, b: one }
}

/**
 * 记一笔"他们之间又发生了一次"。
 *
 * 只增不改：第一次的时间不动，其余往上叠。**这是账，不是看法**。
 * @param root - 世界根目录。
 * @param from - 谁先开口。
 * @param to - 对谁。
 * @param kind - `letter` 留话（信箱）/ `talk` 当面说话（对话）。
 * @param now - 现在。
 * @returns 更新后的这条边（给调用方记日志用）。
 */
export async function noteEdge(
  root: string,
  from: string,
  to: string,
  kind: 'letter' | 'talk',
  now: number,
): Promise<Edge> {
  if (from === to) throw new Error('自己跟自己不成一条边')
  const rows = await readEdges(root)
  const pair = pairOf(from, to)
  const index = rows.findIndex(row => row.a === pair.a && row.b === pair.b)
  const base = index < 0 ? undefined : rows[index]!
  const next: Edge = {
    a: pair.a,
    b: pair.b,
    firstAt: base?.firstAt ?? now,
    lastAt: now,
    count: (base?.count ?? 0) + 1,
    lastFrom: from,
    letters: (base?.letters ?? 0) + (kind === 'letter' ? 1 : 0),
    talks: (base?.talks ?? 0) + (kind === 'talk' ? 1 : 0),
  }
  const out = [...rows]
  if (index < 0) out.push(next)
  else out[index] = next
  await writeEdges(root, out)
  return next
}

/**
 * **记一笔"头一回见面"**——照过面了，还没说过话（第四步 · 陌生人）。
 *
 * 为什么单独一条而不是等到说话：见到一个人和跟他说过话是两件事。
 * 只有说完话才记，就等于**街上擦肩而过的人永远不存在**；
 * 记了它，`life.relations` 才有"还生"那一档可落（初识变成一段关系），
 * 之后第一句话才是在这段关系上往上叠，而不是凭空冒出来。
 *
 * 只建不改：已经有的边原样返回（fresh=false），不重置 firstAt、不动计数。
 *
 * @param root - 世界根目录。
 * @param one - 一端（谁）。
 * @param other - 另一端（谁）。
 * @param now - 什么时候照的面。
 * @returns 那条边 + 是不是头一回见。
 */
export async function noteMeet(
  root: string,
  one: string,
  other: string,
  now: number,
): Promise<{ readonly edge: Edge; readonly fresh: boolean }> {
  if (one === other) throw new Error('自己跟自己不成一条边')
  const rows = await readEdges(root)
  const pair = pairOf(one, other)
  const existing = rows.find(row => row.a === pair.a && row.b === pair.b)
  if (existing !== undefined) return { edge: existing, fresh: false }
  const next: Edge = {
    a: pair.a,
    b: pair.b,
    firstAt: now,
    lastAt: now,
    count: 0,
    lastFrom: '',
    letters: 0,
    talks: 0,
  }
  await writeEdges(root, [...rows, next])
  return { edge: next, fresh: true }
}

/** 某个人跟谁有过来往（按最近一次排序）。 */
export function edgesOf(rows: readonly Edge[], who: string): Edge[] {
  return rows
    /** 信息视野闸门（§44.3 P1）：边一头是她，她才看得见这条边。 */
    .filter(row => knownBy({ kind: 'edge', edge: row }, who))
    .sort((left, right) => right.lastAt - left.lastAt)
}

/** 另一端是谁。 */
export function otherEnd(row: Edge, who: string): string {
  return row.a === who ? row.b : row.a
}

/** 一条边写成一句人话（只陈述事实）。 */
export function edgeLine(row: Edge, now: number): string {
  const other = (side: string): string => (side === 'owner' ? '他' : side)
  const whenOf = (at: number): string => {
    const hours = Math.max(0, Math.round((now - at) / 3_600_000))
    return hours < 1 ? '刚才' : hours < 24 ? `${hours} 小时前` : `${Math.round(hours / 24)} 天前`
  }
  /** 只见面没说话：不许写出"来往 0 次 / 先开的口"这种自相矛盾的话。 */
  if (row.count === 0 && row.talks === 0 && row.letters === 0) {
    return `${other(row.a)} ↔ ${other(row.b)}：见过一面，还没说过话（${whenOf(row.firstAt)}）`
  }
  return `${other(row.a)} ↔ ${other(row.b)}：来往 ${row.count} 次（信 ${row.letters} / 当面 ${row.talks}），最近一次 ${whenOf(row.lastAt)}，${other(row.lastFrom)}先开的口`
}
