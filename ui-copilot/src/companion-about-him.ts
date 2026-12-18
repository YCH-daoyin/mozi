/**
 * **§49 缺口账：她想知道他什么、问过了什么。**
 *
 * 2026-12-18，红队派活（设计文档 §49「好奇与关心」）。
 *
 * 她要主动开口，原来只有两个由头：他说完没回（沉默追问），和她今天做过的事。
 * 两条都由"她做了什么"驱动——没有一条由"关于他的空白"驱动。
 * 这一本账就是那块空白：**她自己**写进"想问清他的一件事"（`wonderAbout`），
 * 他答过了就销账（`settleGap`），并把他提过、还没完的事记成一条线头。
 *
 * 四条界线（照设计）：
 *   一、**平台不代写**。缺口只能她自己用动作写；这里只负责读写与判闸。
 *   二、**不碰 `promises` / `aims`**。这是她对一个人的好奇，不是任务。
 *   三、**不接外部数据**。关于他的一切只能来自他自己说过的。
 *   四、**不造定时器**。什么时候能开口，由 tick 里那阵的处境判。
 *
 * 文件：`companions/<名>/about-him.json`
 *   `{ gaps: [{id, what, at, lastAskedAt?, ignored?, countedAt?}],
 *      done: [{id, what, at}],
 *      threads: [{id, what, at, quote?}],
 *      lastTryAt? }`
 * `gaps ≤3`、`threads ≤3`、`done ≤20`；写新顶旧。
 *
 * @module ui-copilot/companion-about-him
 */

import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { localDay } from './companion-life.js'
import { hourOf } from './companion-clock.js'

/** 想问清的事最多记 3 条。 */
export const GAP_MAX = 3
/** 线头最多记 3 条。 */
export const THREAD_MAX = 3
/** 销掉的账留最近 20 条（以后回看用）。 */
export const DONE_MAX = 20
/** 一条缺口最多多少字。 */
export const GAP_WHAT_MAX = 60
/** 他的原话最多留多少字（照原话摘，不改写）。 */
export const THREAD_QUOTE_MAX = 120
/** 同一个缺口 7 天内不重问。 */
export const GAP_REASK_MS = 7 * 24 * 60 * 60 * 1000
/** 问过之后 24 小时没回音，算被晾一回。 */
export const GAP_IGNORE_AFTER_MS = 24 * 60 * 60 * 1000
/** 被晾 2 回，这条就不再主动开口。 */
export const GAP_IGNORED_LIMIT = 2
/** 他 60 分钟内说过话 = 刚聊过。 */
export const GAP_TALK_MS = 60 * 60 * 1000
/** 23:00–07:00 不开口。 */
export const GAP_QUIET_FROM = 23
export const GAP_QUIET_TO = 7
/** 看法低到这条线以下，她不主动问。 */
export const GAP_REGARD_FLOOR = -0.3
/** 心里那股劲（好奇/归属/亲密里最高的那个）要过这条线，才会想开口问（2026-12-18 补）。 */
export const GAP_PULL_FLOOR = 0.55
/** 线头的 quote 要和近 7 天他说的原话字面对得上。 */
export const THREAD_QUOTE_DAYS = 7

/** 一条想问清他的事。 */
export interface AboutGap {
  readonly id: string
  /** 想问清什么（≤60 字）。 */
  readonly what: string
  /** 什么时候记下的。 */
  readonly at: number
  /** 上一次真的问出口的时候（没问过就是没这个字段）。 */
  readonly lastAskedAt?: number
  /** 问过以后被晾了几回。 */
  readonly ignored?: number
  /** 已经记过被晾的那次 lastAskedAt（防同一个 24 小时反复计数）。 */
  readonly countedAt?: number
}

/** 一条销掉的账。 */
export interface AboutDone {
  readonly id: string
  readonly what: string
  readonly at: number
}

/** 一条线头：他提过、还没完的事。 */
export interface AboutThread {
  readonly id: string
  /** 那件没结的事（用她的话说）。 */
  readonly what: string
  readonly at: number
  /** 他的原话（照原话摘，不改写）；对不上原话的线头不会出现在提示词里。 */
  readonly quote?: string
}

/** 整本账。 */
export interface AboutHim {
  readonly gaps: readonly AboutGap[]
  readonly done: readonly AboutDone[]
  readonly threads: readonly AboutThread[]
  /** 上一次"给过开口机会"的时候（每天 ≤1 次按它算）。 */
  readonly lastTryAt?: number
}

/** 空账（只读常量，别改它）。 */
export const EMPTY_ABOUT_HIM: AboutHim = { gaps: [], done: [], threads: [] }

/** 这本人账在哪儿。 */
export const aboutHimPath = (root: string, entityId: string): string =>
  join(root, entityId, 'about-him.json')

const textOf = (value: unknown): string =>
  typeof value === 'string' ? value.replace(/\s+/gu, ' ').trim() : ''

const shortText = (value: unknown, max: number): string => {
  const text = textOf(value)
  return text.length <= max ? text : text.slice(0, max)
}

const numOf = (value: unknown): number =>
  typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0

const rowsOf = (value: unknown): readonly Record<string, unknown>[] =>
  Array.isArray(value)
    ? value.filter((row): row is Record<string, unknown> => typeof row === 'object' && row !== null)
    : []

/**
 * 读这本账。坏文件/没有都当空账——**一本账读不到，不许拦住她开口**。
 *
 * 读出时顺手规整：坏的丢掉、多出来的截掉（≤3 / ≤20 / ≤3）。
 */
export async function readAboutHim(root: string, entityId: string): Promise<AboutHim> {
  let raw: Record<string, unknown>
  try {
    raw = JSON.parse(await readFile(aboutHimPath(root, entityId), 'utf8')) as Record<string, unknown>
  } catch {
    return EMPTY_ABOUT_HIM
  }
  if (typeof raw !== 'object' || raw === null) return EMPTY_ABOUT_HIM

  const gaps: AboutGap[] = []
  for (const row of rowsOf(raw.gaps)) {
    const what = shortText(row.what, GAP_WHAT_MAX)
    if (what === '') continue
    const at = numOf(row.at)
    const lastAskedAt = numOf(row.lastAskedAt)
    const ignoredRaw = typeof row.ignored === 'number' && Number.isFinite(row.ignored) ? Math.floor(row.ignored) : 0
    const ignored = ignoredRaw > 0 ? ignoredRaw : 0
    const countedAt = numOf(row.countedAt)
    gaps.push({
      id: textOf(row.id) || `g-${at}`,
      what,
      at,
      ...(lastAskedAt > 0 ? { lastAskedAt } : {}),
      ...(ignored > 0 ? { ignored } : {}),
      ...(countedAt > 0 ? { countedAt } : {}),
    })
  }

  const done: AboutDone[] = []
  for (const row of rowsOf(raw.done)) {
    const what = shortText(row.what, GAP_WHAT_MAX)
    if (what === '') continue
    const at = numOf(row.at)
    done.push({ id: textOf(row.id) || `d-${at}`, what, at })
  }

  const threads: AboutThread[] = []
  for (const row of rowsOf(raw.threads)) {
    const what = shortText(row.what, GAP_WHAT_MAX)
    const quote = shortText(row.quote, THREAD_QUOTE_MAX)
    if (what === '' && quote === '') continue
    const at = numOf(row.at)
    threads.push({
      id: textOf(row.id) || `t-${at}`,
      what: what === '' ? quote : what,
      at,
      ...(quote === '' ? {} : { quote }),
    })
  }

  const lastTryAt = numOf(raw.lastTryAt)
  return {
    gaps: gaps.slice(-GAP_MAX),
    done: done.slice(-DONE_MAX),
    threads: threads.slice(-THREAD_MAX),
    ...(lastTryAt > 0 ? { lastTryAt } : {}),
  }
}

/** 把账写回去（顺手规整长度）。 */
export async function writeAboutHim(root: string, entityId: string, book: AboutHim): Promise<void> {
  await mkdir(join(root, entityId), { recursive: true })
  const raw = {
    gaps: book.gaps.slice(-GAP_MAX),
    done: book.done.slice(-DONE_MAX),
    threads: book.threads.slice(-THREAD_MAX),
    ...(book.lastTryAt !== undefined && book.lastTryAt > 0 ? { lastTryAt: book.lastTryAt } : {}),
  }
  await writeFile(aboutHimPath(root, entityId), JSON.stringify(raw, null, 2), 'utf8')
}

/**
 * 她记下"想问清他一件事"（纯函数，便于单测）。
 *
 * 写新顶旧：同一条重写就换新的；超过 3 条，最早的掉出去。
 *
 * @returns 新账 + 记下的那条（没写内容就没记）。
 */
export function wonderIn(book: AboutHim, what: string, now: number): { readonly book: AboutHim; readonly gap?: AboutGap; readonly why: string } {
  const text = shortText(what, GAP_WHAT_MAX)
  if (text === '') return { book, why: '没写想问清他什么——空着记不下来。' }
  const gap: AboutGap = { id: `g-${now.toString(36)}-${book.gaps.length + 1}`, what: text, at: now }
  const gaps = [...book.gaps.filter(row => row.what !== text), gap].slice(-GAP_MAX)
  return { book: { ...book, gaps }, gap, why: '' }
}

/** 她记下"想问清他一件事"（读→改→写）。 */
export async function wonderAbout(root: string, entityId: string, what: string, now: number): Promise<{ readonly book: AboutHim; readonly gap?: AboutGap; readonly why: string }> {
  const book = await readAboutHim(root, entityId)
  const next = wonderIn(book, what, now)
  if (next.gap === undefined) return { book, why: next.why }
  await writeAboutHim(root, entityId, next.book)
  return next
}

/**
 * 她记下"这件事他答过了"（纯函数）。
 *
 * 把那条从 gaps 移进 done；有他的原话就记一条线头（quote 照原话摘，不改写）。
 * `hint` 是她在说哪一条（可以写原文或 id）；只有一条缺口时，不写也对得上。
 *
 * @returns 新账 + 销掉的缺口 + 记的线头（没对上就不改账）。
 */
export function settleIn(book: AboutHim, hint: string, quote: string, now: number): {
  readonly book: AboutHim
  readonly gap?: AboutGap
  readonly thread?: AboutThread
  readonly why: string
} {
  const q = shortText(quote, THREAD_QUOTE_MAX)
  if (q === '') return { book, why: '他没说过原话——没原话就记不成（别替他说）。' }
  const h = textOf(hint)
  let index = -1
  if (h !== '') {
    index = book.gaps.findIndex(row => row.id === h || row.what === h)
    if (index < 0) index = book.gaps.findIndex(row => h.includes(row.what) || row.what.includes(h))
    if (index < 0) index = book.gaps.findIndex(row => h.includes(row.id))
  }
  if (index < 0 && book.gaps.length === 1) index = 0
  if (index < 0) {
    return { book, why: '没对上哪一条——把你记着想问他的那句话带上一句；对不上就不销账。' }
  }
  const gap = book.gaps[index]!
  const gaps = book.gaps.filter((_, at) => at !== index)
  const done = [...book.done, { id: gap.id, what: gap.what, at: now }].slice(-DONE_MAX)
  const thread: AboutThread = { id: `t-${now.toString(36)}-${book.threads.length + 1}`, what: gap.what, at: now, quote: q }
  const threads = [...book.threads.filter(row => row.quote !== q), thread].slice(-THREAD_MAX)
  return { book: { ...book, gaps, done, threads }, gap, thread, why: '' }
}

/** 她记下"这件事他答过了"（读→改→写）。 */
export async function settleGap(root: string, entityId: string, hint: string, quote: string, now: number): Promise<{
  readonly book: AboutHim
  readonly gap?: AboutGap
  readonly thread?: AboutThread
  readonly why: string
}> {
  const book = await readAboutHim(root, entityId)
  const next = settleIn(book, hint, quote, now)
  if (next.gap === undefined) return { book, why: next.why }
  await writeAboutHim(root, entityId, next.book)
  return next
}

/** 记下"这次问她问出口了"（给同一条记 lastAskedAt）。 */
export function markAskedIn(book: AboutHim, gapId: string, now: number): AboutHim {
  let touched = false
  const gaps = book.gaps.map(row => {
    if (row.id !== gapId) return row
    touched = true
    return { ...row, lastAskedAt: now }
  })
  return touched ? { ...book, gaps } : book
}

/** 记下"这次给她开了一次口"（每天 ≤1 次按它算）。 */
export function recordTryIn(book: AboutHim, now: number): AboutHim {
  return { ...book, lastTryAt: now }
}

/**
 * 过了 24 小时还没回音 → 那条 gap 的 ignored +1（纯函数）。
 *
 * "没回"的口径：问过之后 **没有 settleGap（那条还在 gaps）**、且 **他没再说新话**
 * （近期 `heard` 里最晚的一条不比问出口的时间晚）。同一问只记一次。
 * 这里**不碰 `life.ignored`**（那是沉默追问那条的账，串了会互相卡）。
 */
export function ageGapIgnoresIn(book: AboutHim, now: number, lastHeardAt: number): AboutHim {
  let changed = false
  const gaps = book.gaps.map(row => {
    const askedAt = row.lastAskedAt ?? 0
    if (askedAt <= 0) return row
    if (row.countedAt === askedAt) return row
    if (now - askedAt < GAP_IGNORE_AFTER_MS) return row
    /** 他说了新话（哪怕没算"答了"）——不算被晾。 */
    if (lastHeardAt > askedAt) return row
    changed = true
    return { ...row, ignored: (row.ignored ?? 0) + 1, countedAt: askedAt }
  })
  return changed ? { ...book, gaps } : book
}

/** 读账 → 把到期的"被晾"记上 → 有变化才写回。 */
export async function ageGapIgnores(root: string, entityId: string, now: number, lastHeardAt: number): Promise<AboutHim> {
  const book = await readAboutHim(root, entityId)
  const next = ageGapIgnoresIn(book, now, lastHeardAt)
  if (next !== book) await writeAboutHim(root, entityId, next)
  return next
}

/** 读账 → 记一次"开口机会" → 写回。 */
export async function recordGapTry(root: string, entityId: string, now: number): Promise<AboutHim> {
  const book = await readAboutHim(root, entityId)
  const next = recordTryIn(book, now)
  await writeAboutHim(root, entityId, next)
  return next
}

/** 读账 → 记下这条真的问出口了 → 写回。 */
export async function markGapAsked(root: string, entityId: string, gapId: string, now: number): Promise<AboutHim> {
  const book = await readAboutHim(root, entityId)
  const next = markAskedIn(book, gapId, now)
  if (next !== book) await writeAboutHim(root, entityId, next)
  return next
}

/** 判"这会儿能不能给一次开口机会"时要的处境。 */
export interface GapGateContext {
  readonly now: number
  /** 他上一次出声（`relationOf(life, OWNER).lastTalkAt`）。 */
  readonly lastTalkAt: number
  /** 她对他现在的看法（`relationOf(life, OWNER).regard`）。 */
  readonly regard: number
  /** 她倒在地上。 */
  readonly fallen?: boolean
  /**
   * **心里那股劲**（2026-12-18 补）：`max(好奇, 归属, 亲密)`——那会儿心里想不想要人、想不想知道点事。
   * 不能只看“有账、他刚聊过”就到点开口：想问得是她此刻心里的事，不是本子上的。
   */
  readonly pull: number
}

/** 判闸结果。 */
export interface GapGate {
  readonly ask: boolean
  /** 这一次该问哪条缺口。 */
  readonly gap?: AboutGap
  /** 人话原因（进日志）。 */
  readonly why: string
}

/**
 * 这会儿能不能就某条缺口问他一句。
 *
 * 硬闸（全部可数）：
 *   - 没有缺口 → 不问；
 *   - 23:00–07:00 → 不问；
 *   - 她倒地 → 不问；
 *   - 看法 ≤ -0.3 → 不问；
 *   - 今天已经开过一次口 → 不问；
 *   - 他既没在 60 分钟内说过话、也不在她这间屋 → 不问；
 *   - 同一条 7 天内问过 / 已被晾 2 回 → 换下一条；
 *   - 都轮不上 → 不问。
 */
export function pickGapToAsk(book: AboutHim, context: GapGateContext): GapGate {
  const now = context.now
  if (book.gaps.length === 0) return { ask: false, why: '没记着想问他的事' }
  const hour = hourOf(now)
  if (hour >= GAP_QUIET_FROM || hour < GAP_QUIET_TO) return { ask: false, why: '夜深了，不挑这会儿问' }
  if (context.fallen === true) return { ask: false, why: '人倒在地上了，先站起来再说' }
  if (context.regard <= GAP_REGARD_FLOOR) return { ask: false, why: '对他还没什么好看法，不想先开口' }
  if (book.lastTryAt !== undefined && book.lastTryAt > 0 && localDay(book.lastTryAt) === localDay(now)) {
    return { ask: false, why: '今天已经开过一次口了' }
  }
  const near = context.lastTalkAt > 0 && now - context.lastTalkAt <= GAP_TALK_MS
  /** 由头只能是他刚说过的话——凭“人在屋里”凭空发一句问就是打卡（2026-12-18 改）。 */
  if (!near) return { ask: false, why: '他没刚说过话（没由头，不凭空问）' }
  /** 心里得真有那股劲（好奇/归属/亲密里最高的那个过线）——不是本子上有账就得到点问。 */
  if (context.pull < GAP_PULL_FLOOR) return { ask: false, why: '心里这会儿没有那股想问的劲' }
  for (const gap of [...book.gaps].reverse()) {
    if ((gap.ignored ?? 0) >= GAP_IGNORED_LIMIT) continue
    if (gap.lastAskedAt !== undefined && gap.lastAskedAt > 0 && now - gap.lastAskedAt < GAP_REASK_MS) continue
    return { ask: true, gap, why: `想问他：${gap.what}` }
  }
  return { ask: false, why: '想问的都刚问过或被晾过了，今天不问' }
}

/** 他说话留下的痕迹（trace 里 `heard` 的那些）。 */
export interface HeardRow {
  readonly at?: number
  readonly kind?: string
  readonly summary?: string
}

/**
 * 能拿出来回扣的线头：quote 要和近 7 天 `heard` 里的原话**字面**对得上。
 *
 * 对不上就整条不提（宁可不提，别记岔）。
 */
export function liveThreads(book: AboutHim | undefined, trace: readonly HeardRow[], now: number): readonly AboutThread[] {
  if (book === undefined) return []
  const window = THREAD_QUOTE_DAYS * 24 * 60 * 60 * 1000
  return book.threads.filter(thread => {
    const quote = textOf(thread.quote)
    if (quote === '') return false
    return trace.some(row => row.kind === 'heard'
      && typeof row.at === 'number'
      && now - row.at <= window
      && typeof row.summary === 'string'
      && row.summary.includes(quote))
  })
}

/** 能回扣的线头 → 给提示词看的短句。 */
export function threadTexts(book: AboutHim | undefined, trace: readonly HeardRow[], now: number): readonly string[] {
  return liveThreads(book, trace, now)
    .map(thread => `${thread.what}（他说过：「${textOf(thread.quote)}」）`)
}

/**
 * 提示词里那一段：**`【关于他，你还不知道的】`**。
 *
 * 只有她自己写了才有；空账就是空串（整段不出）。
 * 线头只在 quote 对得上近 7 天他的原话时才列（见 `liveThreads`）。
 */
export function aboutHimPrompt(
  book: AboutHim | undefined,
  trace: readonly HeardRow[],
  now: number,
  /** 跟他说话/一个人的时候，空账给一行“入口”——不然她不知道有这本账（2026-12-18 补）。 */
  hint = false,
): string {
  const gaps = book === undefined ? [] : book.gaps.slice(-GAP_MAX)
  const threads = liveThreads(book, trace, now)
  if (gaps.length === 0 && threads.length === 0) {
    if (!hint) return ''
    /** 只有入口，没有内容：**空账不出“缺口清单”，但得告诉她这里能记一条**。 */
    return [
      '【关于他，你还不知道的】',
      '（还没记下什么。心里要是挂着件想弄明白他的事，可以用 act 的「想问清他一件事」把它记下来——记下只是记下，不是欠条，不想记、不想问都随你。）',
    ].join('\n')
  }
  const lines = ['【关于他，你还不知道的】']
  for (const gap of gaps) lines.push(`· 你还想问清：${gap.what}`)
  for (const thread of threads) {
    lines.push(`· 他提过、还没完：${thread.what}（他说过：「${textOf(thread.quote)}」）`)
  }
  return lines.join('\n')
}
