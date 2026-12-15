import { blockOf } from './context-blocks.js'
/**
 * **她翻到过的那几页字。**
 *
 * 2026-11-27 17:49 老板一句话戳到底：
 *
 *   "可是我问她红楼梦，她说读过，这就是悖论啊，本质上她还是在演。实际上她啥都知道。"
 *
 * 他说得对，而且这不是一处 bug，是她"知道"这件事的根就是空的。
 *
 * ## 病
 *
 * 她的"读过"有三个来处，只有一个是她自己的：
 *
 * | 来处 | 是什么 | 付过代价吗 |
 * |---|---|---|
 * | 模型的语料 | 全知，要什么有什么 | **没有** |
 * | 人格卡的"见识" | 设定她有见识（`metaphor: 诗书典故`） | **没有** |
 * | 世界里撞见的 | 说书第几回、书铺抄什么、墙根贴什么 | 有 |
 *
 * 前两个一开口，第三个是空的——于是她说"读过《红楼梦》"，
 * 而那本书在她这儿**没有任何一页**。
 *
 * 按基座第一节：她不是现成在手的东西。同理，**她的知识也不能是现成在手的属性表**。
 * 知识是曾在（Schon-sein-in）的沉淀：翻过哪一页、在哪儿、什么时候、认不全的是哪几个字。
 * 没有这些，"我知道"就是空的。**空的东西只能演。**
 *
 * ## 第二刀：书是有限的，会读光
 *
 * 2026-11-27 18:19 老板接着问："知识的天花板在哪里？"
 *
 * 上一版是**循环池**——翻到第 7 天又回到第 1 页。
 * **永远翻得完，就等于永远翻不完，等于没有边界。** 那是假的。
 *
 * 现在：一册书就是那几页，**按次往前翻**，翻到末页就翻完了。
 * 从此她说"这本我翻完了"是一句有分量的话；她想知道更多，**得去书铺**——
 * 那就接上了意蕴链（基座 §2.1：为了作 → 何所用 → 何所在）。
 *
 * 街上那一处例外：告示天天换，这不是书，是**这个世界在往外贴东西**。
 *
 * ## 三档（对应"曾在"与"常人"）
 *
 * - **听说**：只知道有这么个名儿（街谈、说书人的回目）
 * - **碰过**：记得一页上的半句，其余接不上 ← 这里给的
 * - **用得上**：手熟到能靠它做事（那是各人的 `hand` 与"已经会的"，不在这里）
 *
 * ## 不做什么
 *
 * **不给她"读过某本书"的设定。** 设定也是演——只是演得更像。
 * 那本"读过"的书，在她这儿永远只能是一页残的。
 */

import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

/** 三个地方有字纸可翻：屋里、书铺、街上。 */
export type LeafWhere = 'home' | 'library' | 'street'

/** 三处的名单（测试和"空格审计"都要数它）。 */
export const LEAF_WHERE: readonly LeafWhere[] = ['home', 'library', 'street']

/** 一册书：**有限，会读光。** */
export interface Book {
  readonly where: LeafWhere
  readonly name: string
  /** 这本就这么多页。翻完就是翻完，不会又长出新的。 */
  readonly pages: readonly string[]
}

/**
 * **纸上的字是残的。**
 *
 * 为什么全要写成残的：真读过的人记得的从来不是"全书要点"，
 * 是一个场面、半句话、一处认不出的字。**记得完整的那个人是说书人。**
 *
 * 这也是判据：她要是能把一本书讲得头头是道，那就不是她。
 */
export const BOOKS: Readonly<Record<LeafWhere, readonly Book[]>> = {
  home: [
    {
      where: 'home',
      /**
       * 屋里这本是**她自己抄的杂抄**（`look.json` 里那点墨痕就来自抄书）。
       * 抄的人抄得不好，所以页少、残、有批注——**读得完**。
       */
      name: '案上那本杂抄',
      pages: [
        '一页上只抄了半页，后头空着，空处画了个碗。',
        '抄到「性静情逸，心动神疲」，底下我自己批了两个字：不像。',
        '记着：醋三文一两，盐两文一撮。写完又添一句：别忘。',
        '抄错一处，划掉重写，改了三遍，越改越不像原来的字。',
        '不知哪页夹了根头发，不是我的。',
        '纸边起毛了，手指一蹭就掉渣。',
      ],
    },
  ],
  library: [
    {
      where: 'library',
      name: '长案上摊着的那本旧抄本',
      /** 书铺的旧抄本：虫蛀、缺页、有别人的批——**也读得完**。 */
      pages: [
        '一行被虫吃掉了三四个字，剩下「……不可……」，前后都接不上。',
        '讲的是河工：某年某段堤决了口，用的是柞木桩子。',
        '页脚有别人写的批，字很稳，只有两个字：可恨。',
        '同一句话抄了两遍，第二遍改了一个字，意思就全变了。',
        '末尾缺了一页，故事断在半句上。',
      ],
    },
  ],
  /**
   * **街上不是书，是告示。**
   *
   * 告示天天换，所以这里按天取——**不是循环，是这世界每天在往外贴新的**。
   * 认不全是因为糊了、撕了、字生（基座：上手崩坏才让人经验到"我不会"）。
   */
  street: [
    {
      where: 'street',
      name: '墙根的纸',
      pages: [
        '墙根贴着一张告示，认得出的有「严禁」「私贩」四个字，其余糊了。',
        '代写书信的摊上压着一张纸，起头是「母亲大人膝下」。',
        '一张招贴被人撕了一半，剩下「……三日」「……三十文」。',
        '一张纸贴在墙根，只认得出一个「赏」字，底下让人撕去了。',
        '有人用炭在墙上写了一行，被雨冲得只剩一半。',
      ],
    },
  ],
}

/** 一页纸（世界里真实存在的一页）。 */
export interface Leaf {
  readonly id: string
  readonly where: LeafWhere
  /** 哪一册。 */
  readonly book: string
  /** 第几页（街上的纸不是书，记 0）。 */
  readonly page: number
  /** 共几页。 */
  readonly total: number
  /** 那一页上**真有**的那一句。短、残、不完整——这是关键。 */
  readonly line: string
}

/** 她翻到过的一页（落盘的）。 */
export interface ReadLeaf {
  readonly id: string
  readonly where: LeafWhere
  readonly line: string
  /** 什么时候翻到的。 */
  readonly at: number
  /** 哪一册（老账里没有）。 */
  readonly book?: string
  /** 第几页（老账里没有）。 */
  readonly page?: number
}

/** 提示词里怎么称呼这些地方。 */
export const WHERE_LABEL: Readonly<Record<LeafWhere, string>> = {
  home: '屋里案上那本',
  library: '书铺长案上那本',
  street: '墙根贴的纸',
}

/** 同一个确定性的散列（跟 `companion-place` 里同一个算法）。 */
function dayHash(seed: string): number {
  let hash = 5381
  for (let index = 0; index < seed.length; index += 1) {
    hash = ((hash << 5) + hash + seed.charCodeAt(index)) >>> 0
  }
  return hash
}

/** 本地日期键（YYYY-MM-DD）。 */
function localDayOf(now: number): string {
  const at = new Date(now)
  const month = String(at.getMonth() + 1).padStart(2, '0')
  const day = String(at.getDate()).padStart(2, '0')
  return `${at.getFullYear()}-${month}-${day}`
}

/**
 * 这一处第 `seen` 页是什么。
 *
 * **按"翻过几页"往前推，不按日期。** 书是顺着读的：
 * 第一次翻是第一页，第二次第二页……翻到末页就没了。
 *
 * @param where - 哪儿的纸。
 * @param seen - 这一处她**已经翻过**几页。
 * @param day - 今天（只有街上的告示用得上）。
 * @returns 那一页；翻完了就是 `undefined`——**这是真的翻完了，不是出错**。
 */
export function leafAt(where: LeafWhere, seen: number, day: string): Leaf | undefined {
  const book = BOOKS[where][0]
  if (book === undefined) return undefined
  /** 告示天天换：不是循环，是这世界每天在往外贴新的。 */
  if (where === 'street') {
    const index = dayHash(`${day}|street`) % book.pages.length
    return {
      id: `street:${day}`,
      where,
      book: book.name,
      page: 0,
      total: 0,
      line: book.pages[index] ?? book.pages[0]!,
    }
  }
  if (seen >= book.pages.length) return undefined
  return {
    id: `${where}:${seen}`,
    where,
    book: book.name,
    page: seen + 1,
    total: book.pages.length,
    line: book.pages[seen]!,
  }
}

/** 存哪儿：每个实体一份，跟 creed / life 同级。 */
export function textsPath(root: string, entityId: string): string {
  return join(root, entityId, 'texts.json')
}

const MAX_KEPT = 12

/**
 * 她翻到过的那几页。
 *
 * 读不出来就当没翻过——**不补，不猜，不替她记。**
 *
 * @param root - 她的生活根目录。
 * @param entityId - 谁。
 * @returns 最近翻到的几页（新的在前）。
 */
export async function readTexts(root: string, entityId: string): Promise<readonly ReadLeaf[]> {
  try {
    const raw = await readFile(textsPath(root, entityId), 'utf8')
    const rows = JSON.parse(raw) as unknown
    if (!Array.isArray(rows)) return []
    return rows.filter((row): row is ReadLeaf => {
      if (typeof row !== 'object' || row === null) return false
      const item = row as Record<string, unknown>
      return typeof item.id === 'string' && typeof item.line === 'string'
        && typeof item.where === 'string' && typeof item.at === 'number'
    })
  } catch {
    return []
  }
}

/**
 * 这一处她翻到第几页了。
 *
 * 街上的告示**不算进度**：天天换的纸，翻过多少张都不是"读过一本书"。
 *
 * @param kept - 她的账。
 * @param where - 哪一处。
 * @returns 已经翻过几页。
 */
export function seenIn(kept: readonly ReadLeaf[], where: LeafWhere): number {
  if (where === 'street') return 0
  return kept.filter(row => row.where === where).length
}

/** 落盘。 */
export async function writeTexts(root: string, entityId: string, list: readonly ReadLeaf[]): Promise<void> {
  await mkdir(join(root, entityId), { recursive: true })
  await writeFile(textsPath(root, entityId), `${JSON.stringify(list, null, 2)}\n`, 'utf8')
}

/**
 * 记下今天翻到的这一页。
 *
 * **同一页不记两条**：她来回翻同一页，那是同一页。
 * 记的是"她碰过这一页"，不是"她翻了几次"。
 *
 * @param list - 原来的。
 * @param leaf - 这次翻到的。
 * @param now - 此刻。
 * @returns 新的（最多 `MAX_KEPT` 条，新的在前）。
 */
export function rememberLeaf(
  list: readonly ReadLeaf[],
  leaf: Leaf,
  now: number,
): readonly ReadLeaf[] {
  const rest = list.filter(row => !(row.where === leaf.where && row.id === leaf.id))
  const row: ReadLeaf = {
    id: leaf.id,
    where: leaf.where,
    line: leaf.line,
    at: now,
    book: leaf.book,
    page: leaf.page,
  }
  return [row, ...rest].slice(0, MAX_KEPT)
}

/**
 * **翻这一页要说的那句话。**
 *
 * 读完了也有话说——**"翻完了"是这世界给她的一个结局**，不是一次失败。
 *
 * @param root - 生活根。
 * @param entityId - 谁。
 * @param now - 此刻。
 * @param where - 翻哪一处（默认屋里）。
 * @returns 她看到的那句话 + 那一页（翻完了就没有页）+ 现在的账。
 */
export async function turnPage(
  root: string,
  entityId: string,
  now: number,
  where: LeafWhere = 'home',
): Promise<{ readonly line: string; readonly leaf: Leaf | undefined; readonly kept: readonly ReadLeaf[] }> {
  const kept = await readTexts(root, entityId).catch(() => [])
  const leaf = leafAt(where, seenIn(kept, where), localDayOf(now))
  if (leaf === undefined) {
    const name = BOOKS[where][0]?.name ?? '这本'
    return { line: `翻到末页了，后头是空的。${name}翻完了。`, leaf: undefined, kept }
  }
  const line = leaf.page === 0
    ? `上头写着：「${leaf.line}」`
    : `翻到第${leaf.page}页，上头写着：「${leaf.line}」`
  return { line, leaf, kept }
}

/** 落一次账（翻到了才记）。 */
export async function commitPage(
  root: string,
  entityId: string,
  kept: readonly ReadLeaf[],
  leaf: Leaf,
  now: number,
): Promise<void> {
  await writeTexts(root, entityId, rememberLeaf(kept, leaf, now)).catch(() => undefined)
}

/** 几天前翻的，说人话。 */
function whenWord(at: number, now: number): string {
  const day = 86_400_000
  const gap = Math.floor((now - at) / day)
  if (gap <= 0) return '今天'
  if (gap === 1) return '昨天'
  if (gap === 2) return '前天'
  return `${gap} 天前`
}

/**
 * 她翻到过的那几页（进提示词的形态）。
 *
 * 空着就不注入——宁可这一轮一句都没有，也不要平台替她编一页。
 *
 * @param list - 落盘的那几页。
 * @param now - 此刻（算"今天/昨天"）。
 * @returns 一段；没翻过任何字就是空字符串。
 */
export function textsPrompt(list: readonly ReadLeaf[], now: number): string {
  if (list.length === 0) return ''
  const rows = list
    .map(row => {
      const at = row.page === undefined || row.page === 0 ? '' : `第${row.page}页，`
      return `- ${whenWord(row.at, now)}，${WHERE_LABEL[row.where]}：${at}${row.line}`
    })
    .join('\n')
  return ['【你翻到过的那几页 · 只有这些】', rows].join('\n')
}

/**
 * **"我知道"这件事的规矩。**
 *
 * 这一段跟她翻没翻过无关，**每轮都在**。因为最容易犯的错不是"记岔了"，
 * 是"我什么都知道"——那是模型的本来面目，不是她的。
 *
 * 三条硬规矩：
 *
 * 一、**引的话得说得出在哪儿翻到的**。说不出来，就只能说"没碰过"。
 * 二、**只知道名儿不等于知道内容**。听过"有这么本书"和"读过"是两回事。
 * 三、**不许把一本书讲完整**。讲完整的是说书人，不是她。
 *
 * 这不是限制她的脑子，是给她一个**有限的曾在**——有限，才是真的。
 */
/**
 * 「我知道」的边界。
 *
 * **文本已搬到数据**（2026-12-13 15:50）：`context-blocks.json` 的 `past.knowsRule`。
 * 判据没变：**背得一字不差，说明书还在手上——而书不在了。**
 */
export const KNOWS_RULE = blockOf('past.knowsRule')
