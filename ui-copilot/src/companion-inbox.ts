/**
 * 信箱：实体之间怎么说话。
 *
 * 为什么不是"直接调用对方的 agent"：那会立刻变成自动循环——A 说一句触发 B 一轮，
 * B 回一句又触发 A 一轮，两人能聊到天亮，账单也聊到天亮。
 *
 * 所以这里只做一件事：**把话放下，不叫醒人。**
 * 收到消息的实体下一次自己醒着时（tick 或跟人说话），才会看到信箱里有东西，
 * 然后由**她自己**决定回不回。人不回消息是常态，agent 也应该会。
 *
 * 三道闸都在这一个文件里，因为它们是同一件事的三个尺度：
 * - 一对人一天最多几条（防缠）；
 * - 一对人半小时内最多几轮（防一口气聊到底）；
 * - 全平台每分钟最多几条（防组合爆炸）。
 *
 * @module ui-copilot/companion-inbox
 */

import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

/** 一条留言。`intent` 由发信人自报——平台不猜这句话是问、是答、还是收场。 */
export interface Letter {
  readonly id: number
  readonly from: string
  readonly to: string
  readonly at: number
  readonly text: string
  /** ask / answer / request / refuse / smalltalk / close。 */
  readonly intent: string
  /** 她读没读（读 = 那一轮她被叫醒过）。 */
  readonly readAt: number
  /** 她回没回（回 = 对方信箱里出现了她的话）。 */
  readonly repliedAt: number
  /**
   * **什么时候才送到手上**（2026-12-14 18:1x）。
   *
   * 老板问"agent 之间能不能隔空对话"，追问下去发现一件事：
   * 说话要走六分钟的路才到得了井台，**信却是瞬移的**——写完即达。
   * 一个世界里，"递一句话"比"走一趟"还便宜，那没人会走路。
   *
   * 现在一封信托一趟路的工夫（`MAIL_MS`）；到点之前它在路上，
   * 收信的人看不见（`isDelivered`）。旧数据没有这个字段，按 `at` 算——照旧即达。
   */
  readonly deliverAt?: number
  /**
   * **这一串话的会话**（回合靠它串起来）。
   *
   * 没有它，两封信只是两次投递：她读到"你上回说的那家书铺"，
   * 平台却说不出这是回哪一封；写的人也不知道对方是不是在答她。
   */
  readonly thread?: string
  /** 这封是在回哪一封（对方信箱里那条的 `id`）。 */
  readonly replyTo?: number
  /**
   * `letter` = 一句人话；`receipt` = **回条**（"信被取走了"）。
   *
   * 回条不是她的话，是邮差的戳：她读了、写的人迟早知道（也是走一趟路）。
   * 所以回条不进"有人给你留了话"，也不触发新的回条。
   */
  readonly kind?: 'letter' | 'receipt'
}

/**
 * **一封信在路上要走多久。**
 *
 * 跟走路同一个量纲：世界里从一处到另一处是六分钟（`travelMs`）。
 * 信不能比人快——否则"写信"就成了免费的瞬移。
 */
export const MAIL_MS = (() => {
  /**
   * 验收时用 `DSH_MAIL_MS=60000` 压短——不然一封信要等六分钟才看得到，
   * 谁也没法连着验三回。产品默认还是六分钟（一趟路）。
   */
  const value = Number(process.env['DSH_MAIL_MS'] ?? '')
  return Number.isFinite(value) && value > 0 ? Math.floor(value) : 6 * 60_000
})()

/** 送到了没有（旧数据没这个字段 = 即达）。 */
export function isDelivered(row: Letter, now: number): boolean {
  return (row.deliverAt ?? row.at) <= now
}

/** 只看已经送到手上的（路上那些不摆到她眼前）。 */
export function deliveredOnly(rows: readonly Letter[], now: number): Letter[] {
  return rows.filter(row => isDelivered(row, now))
}

/** 这封信属于哪一串（老数据没有 thread，就按"谁写给谁、从哪一刻起"临时拼一个）。 */
export function threadOf(row: Letter): string {
  return row.thread ?? `th-${row.from}-${row.to}-${row.at}`
}

/** 闸门的三个尺度。都能用环境变量压短，方便验收。 */
export interface GateLimits {
  /** 一对人一天最多几条。 */
  readonly perPairPerDay: number
  /** 一对人半小时内最多几轮。 */
  readonly perPairPerHalfHour: number
  /** 全平台每分钟最多几条。 */
  readonly globalPerMinute: number
}

export const DEFAULT_GATES: GateLimits = {
  perPairPerDay: 20,
  perPairPerHalfHour: 6,
  globalPerMinute: 10,
}

/** 从环境变量读闸门（测试时压小，产品默认走 DEFAULT_GATES）。 */
export function gatesFromEnv(env: NodeJS.ProcessEnv = process.env): GateLimits {
  const pick = (key: string, fallback: number): number => {
    const value = Number(env[key] ?? '')
    return Number.isFinite(value) && value > 0 ? Math.floor(value) : fallback
  }
  return {
    perPairPerDay: pick('DSH_INBOX_PER_DAY', DEFAULT_GATES.perPairPerDay),
    perPairPerHalfHour: pick('DSH_INBOX_PER_HALF_HOUR', DEFAULT_GATES.perPairPerHalfHour),
    globalPerMinute: pick('DSH_INBOX_PER_MINUTE', DEFAULT_GATES.globalPerMinute),
  }
}

/** 信箱文件：一人一个。 */
export function inboxFile(root: string, name: string): string {
  return join(root, name, 'inbox.json')
}

/** 读信箱（坏了当空）。 */
export async function readInbox(root: string, name: string): Promise<Letter[]> {
  try {
    const raw = JSON.parse(await readFile(inboxFile(root, name), 'utf8')) as unknown
    return Array.isArray(raw)
      ? raw.filter(row => row !== null && typeof (row as Letter).text === 'string') as Letter[]
      : []
  } catch {
    return []
  }
}

/** 写信箱（原子写；最多留 100 条，旧的挤掉）。 */
export async function writeInbox(root: string, name: string, rows: readonly Letter[]): Promise<void> {
  const dir = join(root, name)
  await mkdir(dir, { recursive: true })
  const file = inboxFile(root, name)
  const temp = `${file}.${process.pid}.tmp`
  await writeFile(temp, JSON.stringify(rows.slice(-100), null, 2), 'utf8')
  await rename(temp, file)
}

/** 本地日期（用于"一天最多几条"）。 */
function dayOf(at: number): string {
  const date = new Date(at)
  return `${date.getFullYear()}-${date.getMonth() + 1}-${date.getDate()}`
}

/** 平台级的最近发送时刻（进程内）——全局熔断用。 */
const globalSends: number[] = []

/**
 * 现在能不能发。
 *
 * 三道闸依次判，任一条不过就拒，且拒绝理由要能说清是哪道闸：
 * 不然对面只会觉得"她不理我"，而其实是平台根本没让这条出去。
 * @param input - 谁发给谁、对方信箱现状、现在几点。
 * @returns 能不能发；不能发就带理由。
 */
export function canSend(input: {
  readonly from: string
  readonly to: string
  readonly targetInbox: readonly Letter[]
  readonly now: number
  readonly limits?: GateLimits
}): { readonly ok: boolean; readonly reason: string } {
  const limits = input.limits ?? gatesFromEnv()
  const { from, to, targetInbox, now } = input
  if (from === to) return { ok: false, reason: '自己给自己写信没意思' }

  const today = dayOf(now)
  const pairToday = targetInbox.filter(row => row.from === from && dayOf(row.at) === today).length
  if (pairToday >= limits.perPairPerDay) {
    return { ok: false, reason: `今天给他说过 ${pairToday} 句了，够多了` }
  }

  const halfHourAgo = now - 30 * 60 * 1000
  const pairRecent = targetInbox.filter(row => row.from === from && row.at >= halfHourAgo).length
  if (pairRecent >= limits.perPairPerHalfHour) {
    return { ok: false, reason: '这半小时里话太密了，先歇一歇' }
  }

  /** 全局熔断：最近一分钟里全平台发出去几条。 */
  while (globalSends.length > 0 && now - globalSends[0]! > 60_000) globalSends.shift()
  if (globalSends.length >= limits.globalPerMinute) {
    return { ok: false, reason: '这会儿全平台话太密，等一分钟' }
  }
  return { ok: true, reason: '' }
}

/** 记一次"真的发出去了"（全局熔断的计数就靠它）。 */
export function noteSent(now: number): void {
  globalSends.push(now)
}

/** 还没读的那些，从新到旧（只算送到了的）。 */
export function unread(rows: readonly Letter[], now = Date.now()): Letter[] {
  return deliveredOnly(rows, now).filter(row => row.readAt === 0).slice().reverse()
}

/** 一条留言写成一句"谁什么时候说了什么"（给自我状态用，只陈述事实）。 */
export function letterLine(row: Letter, now: number): string {
  const minutes = Math.max(1, Math.round((now - row.at) / 60_000))
  const when = minutes < 60 ? `${minutes} 分钟前` : `${Math.round(minutes / 60)} 小时前`
  return `- ${row.from}（${when}）：「${row.text}」`
}

/**
 * 信箱 → 一段给模型的"有人给你留了话"。
 *
 * 只说"有留言"，**不说该不该回**。回不回是她的判断，平台只负责把话递到眼前。
 * @param rows - 这个人的信箱。
 * @param now - 现在。
 * @returns 一段可放进系统提示的话；没有未读就空串。
 */
export function inboxPrompt(rows: readonly Letter[], now: number): string {
  /** 路上的不摆出来（`deliverAt` 还没到）；回条也不算"有话说"。 */
  const arrived = deliveredOnly(rows, now).filter(row => (row.kind ?? 'letter') === 'letter')
  const fresh = unread(arrived, now).slice(0, 5)
  /**
   * 读过但没回的也要算——这是踩出来的。
   *
   * 只看未读，她读过一次之后下一轮就"没人找过我"了，明明十分钟前还说过那个人。
   * 人和人之间的账不是"读没读"，是"回没回"。所以已读未回、24 小时内的，还摆着。
   */
  const unanswered = arrived
    .filter(row => row.readAt !== 0 && row.repliedAt === 0 && now - row.at <= 24 * 3_600_000)
    .slice(-3)
  const lines: string[] = []
  if (fresh.length > 0) {
    lines.push('【有人给你留了话】', ...fresh.map(row => letterLine(row, now)))
  }
  if (unanswered.length > 0) {
    lines.push('', '【你读过、还没回的】', ...unanswered.map(row => letterLine(row, now)))
  }
  if (lines.length === 0) return ''
  lines.push('回不回、怎么回，你自己定。要回就调 send_to，不想理就不理——不理也是你的权利。')
  return lines.join('\n')
}

/**
 * **回条：她读过的那封信，写的人迟早会知道——也是走一趟路。**
 *
 * 为什么要有：原来"她读没读"只有她自己那一侧（`readAt`），写的人永远不知道。
 * 于是"等回音"这件事在她身上根本不存在——不会因为"她还没回我"而不安，
 * 也不会因为"她回了我"而高兴。
 *
 * 三条规矩：
 * - 回条**不是她的话**，是邮差的戳（`kind: 'receipt'`），不许进"有人给你留了话"；
 * - **一串话只给一张**（按 `thread` 去重），不然她每读一封就飞一张回去；
 * - 发给老板的不发回条（他那边是面板，不需要邮差）。
 *
 * @param root - 陪伴型根目录。
 * @param reader - 谁读了。
 * @param row - 她读的那封信。
 * @param now - 现在。
 * @returns 写没写出去（已有一张、或不该发，就是 false）。
 */
export async function queueReceipt(
  root: string,
  reader: string,
  row: Letter,
  now: number,
): Promise<boolean> {
  if ((row.kind ?? 'letter') !== 'letter') return false
  if (row.from === '' || row.from === 'owner' || row.from === reader) return false
  const thread = threadOf(row)
  const theirs = await readInbox(root, row.from).catch(() => [] as Letter[])
  if (theirs.some(item => item.kind === 'receipt' && item.from === reader && threadOf(item) === thread)) return false
  const id = theirs.reduce((max, item) => Math.max(max, item.id), 0) + 1
  await writeInbox(root, row.from, [...theirs, {
    id, from: reader, to: row.from, at: now, text: '', intent: 'answer',
    readAt: 0, repliedAt: 0, deliverAt: now + MAIL_MS, thread, kind: 'receipt',
  }])
  return true
}
