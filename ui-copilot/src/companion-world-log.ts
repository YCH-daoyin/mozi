/**
 * **世界事件日志。**
 *
 * 2026-11-26 20:11 —— 《世界模型》第④层：叙事。
 *
 * 判据一句话：**没人记得，等于没发生。**
 *
 * 现在的病：她买了一斗米、交了一回稿、欠了一笔账——
 * 这些只在她自己的 trace 里（`state.db`），而**世界那一侧什么都不记**。
 * 于是掌柜的下次见她，跟第一次见一样。
 *
 * 三样东西的归属（世界模型第一节）：
 * - 档位：状态机（铺子开/关）
 * - 份量：数值（钱、货、信誉）
 * - **经过：事件日志**（这里）
 *
 * 这份日志只记"发生过什么"，不记"该怎么想"。
 * 谁读它、读出来怎么用，是别人的事（她自己的 recall、掌柜的嘴、街上的传闻）。
 *
 * @module ui-copilot/companion-world-log
 */

import { appendFile, mkdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { commonDayOf } from './companion-season.js'
import type { CommonDay } from './companion-season.js'

/** 一条世界事件。 */
export interface WorldEvent {
  /** 什么时候。 */
  readonly at: number
  /** 在哪（铺子 id；屋里、街上也认）。 */
  readonly place: string
  /** 谁做的。 */
  readonly who: string
  /** 一句话：她当时做了什么（"买了半斗米""交了一回抄稿"）。 */
  readonly what: string
  /**
   * 哪一类。
   *
   * 只分了四种——**分类多了就等于没分类**：
   * - `visit` 来过
   * - `deal` 做成一笔
   * - `miss` 该来没来、该交没交
   * - `soldout` 货卖完了
   */
  readonly kind: 'visit' | 'deal' | 'miss' | 'soldout' | 'gift' | 'common'
  /** 公共事件（`kind === 'common'`）：全城共享的那一句。 */
  readonly text?: string
  /** 公共事件是哪一天（YYYY-MM-DD；也是幂等键）。 */
  readonly day?: string
}

const logFile = (root: string): string => join(root, 'world', 'events.jsonl')

/**
 * 记一条。
 *
 * **追加写，不改旧的**：事件是发生过的事，不归任何人改。
 * 写失败就算了——日志不该拦住她过日子。
 *
 * @param root - 陪伴型根目录（`world/` 在它下面）。
 * @param event - 那一条。
 */
export async function appendWorldEvent(root: string, event: WorldEvent): Promise<boolean> {
  try {
    await mkdir(join(root, 'world'), { recursive: true })
    await appendFile(logFile(root), `${JSON.stringify(event)}\n`, 'utf8')
    return true
  } catch {
    /* 日志写不进去，她照样过日子 */
    return false
  }
}

/** 同一进程里同一天只做一次（并发心跳不会写出两条一样的）。 */
const commonEnsured = new Map<string, Promise<boolean>>()

/**
 * **把今天城里的事写进世界事件日志**（同一天只写一条）。
 *
 * schema（一行一条 JSON）：
 * `{ at, kind: 'common', day: 'YYYY-MM-DD', text, place: 'city', who: '所有人', what }`
 * ——`what` 留给现成的 `readWorldEvents` 读（`text` 是同一句）。
 *
 * @param root - 陪伴型根目录（`world/` 在它下面）。
 * @param now - 现在（只看本地日期）。
 * @returns 今天那条共同事实。
 */
export async function ensureCommonEvent(root: string, now: number): Promise<CommonDay> {
  const common = commonDayOf(now)
  const key = `${root}\u0000${common.day}`
  let task = commonEnsured.get(key)
  if (task === undefined) {
    task = (async (): Promise<boolean> => {
      const rows = await readWorldEvents(root).catch(() => [])
      if (rows.some(row => row.kind === 'common' && row.day === common.day)) return true
      return appendWorldEvent(root, {
        at: common.at,
        place: 'city',
        who: '所有人',
        what: common.text,
        kind: 'common',
        text: common.text,
        day: common.day,
      })
    })()
    commonEnsured.set(key, task)
  }
  const ok = await task
  if (!ok) commonEnsured.delete(key)
  return common
}

/**
 * 读回来。
 *
 * @param root - 同上。
 * @param query - 只读哪些：按地方、按人、要几条。
 * @returns 最新的在前。
 */
export async function readWorldEvents(
  root: string,
  query: { readonly place?: string; readonly who?: string; readonly limit?: number } = {},
): Promise<WorldEvent[]> {
  let raw = ''
  try {
    raw = await readFile(logFile(root), 'utf8')
  } catch {
    return []
  }
  const out: WorldEvent[] = []
  for (const line of raw.split('\n')) {
    const trimmed = line.trim()
    if (trimmed === '') continue
    try {
      const row = JSON.parse(trimmed) as WorldEvent
      if (typeof row.at !== 'number' || typeof row.what !== 'string') continue
      if (query.place !== undefined && row.place !== query.place) continue
      if (query.who !== undefined && row.who !== query.who) continue
      out.push(row)
    } catch { /* 坏行跳过 */ }
  }
  /** 最新的在前：她问"上次来是什么时候"，要的是最近那一条。 */
  out.sort((left, right) => right.at - left.at)
  return query.limit === undefined ? out : out.slice(0, query.limit)
}

/**
 * **这家铺子记得她什么。**
 *
 * 只说事实：上次来是几天前、做过几笔、欠过没有。
 * **不替掌柜的定态度**——他高兴还是烦，他自己那张嘴说。
 *
 * @param events - 已经按地方筛好的事件（最新的在前）。
 * @param now - 现在。
 * @returns 一句；从来没有过就是空串。
 */
export function rememberLine(events: readonly WorldEvent[], now: number): string {
  if (events.length === 0) return ''
  const last = events[0]!
  const days = Math.floor((now - last.at) / 86_400_000)
  const when = days <= 0 ? '今天' : days === 1 ? '昨天' : `${days} 天前`
  const deals = events.filter(row => row.kind === 'deal').length
  const misses = events.filter(row => row.kind === 'miss').length
  const tail = [
    deals > 0 ? `做过 ${deals} 笔` : '',
    misses > 0 ? `欠过 ${misses} 回` : '',
  ].filter(part => part !== '').join('，')
  return `上次见你是${when}${tail === '' ? '' : `——${tail}`}。`
}

/**
 * **她自己记得在这儿做过什么。**
 *
 * 2026-11-26 23:1x —— 老板"基础打牢"那一条里的第 D 块：
 * `events.jsonl` 已经有三个写点（买成、卖完、欠过），可**读的只有掌柜那一份**
 * （`rememberLine`：上次见你是几天前、做过几笔）。
 * 于是她读不到"我前天在书铺买过纸"——她只能靠 chroma 按相似度撞，
 * 撞不回来就当没发生。
 *
 * 这是"世界给她的事实"，不是"平台替她回忆"：
 * 事件是发生过的事，她做过就记在案上；走到那个地方，才想得起来
 * （不在那儿想不起来——人不会随时想起三天前在米铺买过米）。
 *
 * **只说她做过的，不带评价，不带"你该记得"。**
 *
 * @param events - 这地方跟她有关的事件（最新的在前）。
 * @param who - 她是谁（只挑她自己那条）。
 * @param now - 现在。
 * @returns 一句；没做过就是空串。
 */
export function myDoingsLine(events: readonly WorldEvent[], who: string, now: number): string {
  const mine = events.filter(row => row.who === who).slice(0, 3)
  if (mine.length === 0) return ''
  const parts = mine.map(row => {
    const days = Math.floor((now - row.at) / 86_400_000)
    const when = days <= 0 ? '今天' : days === 1 ? '昨天' : days === 2 ? '前天' : `${days} 天前`
    return `${when}${row.what}`
  })
  return `站到这儿，你自己想得起：${parts.join('；')}。`
}

/**
 * **她在这家铺子还剩几分脸面。**
 *
 * 2026-11-26 20:18 —— 信誉不另存一个数，**就是 `miss` 事件的条数取负**。
 *
 * 为什么不存：存了就有两个主人（事件日志里记一笔、字段里记一分），
 * 迟早对不上。数出来就行——反正事件只追加，不会自己改口。
 *
 * @param events - 这家铺子跟她有关的事件（随便什么顺序）。
 * @returns 0 或负分：欠一回 −1。
 */
export function regardOf(events: readonly WorldEvent[]): number {
  const misses = events.filter(row => row.kind === 'miss').length
  /**
   * `-0 !== 0`（严格相等）：JS 里 `-0` 是个独立的值，
   * 欠 0 回必须老老实实返回 `0`，不然比较、序列化都会出怪事。
   */
  return misses === 0 ? 0 : -misses
}

/**
 * 脸面几分，用他的样子说一句。
 *
 * 只说她看得见的：他的手停了一下、他的话短了。
 * **不说"他对你失望"**——那是替他定情绪。
 *
 * @param regard - 上面算出来的数。
 * @returns 一句；不欠就不说。
 */
export function regardLine(regard: number): string {
  if (regard <= -2) return '他没接你的话，手在柜台上敲了两下。'
  if (regard <= -1) return '他看了一眼，比上回淡。'
  return ''
}
