/**
 * **经济的地基：一本双向账。**
 *
 * 2026-11-25 21:28 老板："你得把经济系统当个整体模型来建模，这根人体系统建模一样重要。"
 *
 * ## 为什么先做账，不先做"抄书赚钱"
 *
 * 我原来想的是"给她加一个收入来源"。那是头疼医头：
 * **钱从哪来、到哪去、总量守不守恒，一条都说不清。**
 *
 * 现在世界里的钱是散的：她钱袋一个数、铺子的账另一个数、房租又是第三处。
 * 三个地方各记各的，谁也说不清"这个世界一共多少钱"。
 * 那样一旦加进"工钱"，立刻就是凭空生钱——她赚的那笔，铺子的账上根本没少。
 *
 * 所以先建一本账：**每一笔钱都有出处和去处，两边同时改。**
 *
 * ## 四层，不是一堆数
 *
 * ```
 * 元层（真人）  真钱 → 平台币 → 礼物（物品，不是钱）
 *   │                                    ↓ 单向
 * 世界层        她 ↔ 铺子 ↔ 世界外（进货／外来的客人）
 * ```
 *
 * 三条禁令（跟"整银不通兑"是同一条原则）：
 * 1. **元层只能往下，且只能给物品**——能直接给钱，她就是个充值提款机，不是人。
 * 2. **世界层的钱不许换回真钱**——那是洗钱。
 * 3. **世界层内部总量守恒**——除了"进货付出去"和"外来的客人付进来"这两道边界。
 *
 * ## 一条最要紧的推论
 *
 * 世界里只有她一个顾客时，**她的支出就是铺子的收入，她的工钱就是铺子的支出**——
 * 零和。所以她永远赚不到净收入。这不是"难"，是结构性的断头路。
 *
 * 出路只有两条：
 * - **铺子有别的客人**（茶楼已经有了自然客流，别的铺子还没有）；
 * - **货物从世界外进来，钱流到世界外去**（进货）。
 *
 * 这两条不建成，加多少工钱都是空转。
 *
 * @module ui-copilot/companion-ledger
 */

/** 账上的一个主体。 */
export type AccountId =
  /** 她。 */
  | 'her'
  /** 铺子（按地方 id）。 */
  | `shop:${string}`
  /**
   * 世界之外。
   *
   * 进货付出去的钱、外来的客人付进来的钱，都记在这儿。
   * 它不是一个"人"，是**这个世界的边界**——有了它，才能算清内部守恒。
   */
  | 'outside'

/** 一笔钱的来去。 */
export interface LedgerEntry {
  readonly id: string
  readonly at: number
  readonly from: AccountId
  readonly to: AccountId
  /** 多少文。**全是整数**——铜钱没有小数。 */
  readonly amount: number
  /**
   * 这一笔是什么性质。
   * - `buy`：她买东西（她→铺子）
   * - `wage`：铺子付她工钱（铺子→她）
   * - `rent`：铺子付房租（铺子→outside，房东在世界外）
   * - `import`：铺子进货（铺子→outside）
   * - `walkin`：外来的客人付钱（outside→铺子）
   * - `gift`：元层的礼物折算（outside→她；**只算物品的价值，不真的进她的钱袋**）
   */
  readonly kind: 'buy' | 'wage' | 'rent' | 'import' | 'walkin' | 'gift'
  readonly memo: string
}

/** 一本账。 */
export interface Ledger {
  readonly accounts: Readonly<Record<string, number>>
  readonly entries: readonly LedgerEntry[]
}

import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'

/** 空账。 */
export const EMPTY_LEDGER: Ledger = { accounts: {}, entries: [] }

const ledgerFile = (root: string): string => join(root, 'world', 'ledger.json')

/**
 * 读这本账；没记过就是空的。
 * @param root - 陪伴型根目录。
 * @returns 账本。
 */
let cachedLedger: { root: string; ledger: Ledger } | null = null

export async function readLedger(root: string): Promise<Ledger> {
  /**
   * **同进程只读一次盘。**
   *
   * 账本被读得很频：她每花一笔钱要读、每轮提示词要读、日结要读。
   * 每次都 readFile，光是 IO 就够把跑批拖死（实测卡过一次，
   * 一个 90 秒的测试跑了十分钟不出结果）。写的时候更新缓存，读永远走内存。
   */
  if (cachedLedger !== null && cachedLedger.root === root) return cachedLedger.ledger
  try {
    const raw = JSON.parse(await readFile(ledgerFile(root), 'utf8')) as Partial<Ledger>
    const ledger: Ledger = {
      accounts: (raw.accounts ?? {}) as Record<string, number>,
      entries: Array.isArray(raw.entries) ? (raw.entries as LedgerEntry[]) : [],
    }
    cachedLedger = { root, ledger }
    return ledger
  } catch {
    cachedLedger = { root, ledger: EMPTY_LEDGER }
    return EMPTY_LEDGER
  }
}

/**
 * 落盘。
 * @param root - 陪伴型根目录。
 * @param ledger - 写成什么样。
 */
export async function writeLedger(root: string, ledger: Ledger): Promise<void> {
  const file = ledgerFile(root)
  await mkdir(dirname(file), { recursive: true })
  const temp = `${file}.${process.pid}.tmp`
  await writeFile(temp, JSON.stringify(ledger, null, 2), 'utf8')
  await rename(temp, file)
  cachedLedger = { root, ledger }
}

/**
 * 记一笔。
 *
 * **两边同时改**——这是这本书唯一的作用。
 * 从 A 出、进 B，一分钱都不许多出来。
 *
 * @param ledger - 原账。
 * @param input - 谁付给谁、多少、什么性质。
 * @returns 新账；如果余额不够，返回原账（记账失败不改账）。
 */
export function transfer(
  ledger: Ledger,
  input: {
    readonly from: AccountId
    readonly to: AccountId
    readonly amount: number
    readonly kind: LedgerEntry['kind']
    readonly memo: string
    readonly at: number
    readonly id?: string
  },
): { ok: boolean; ledger: Ledger; why?: string } {
  const amount = Math.round(input.amount)
  if (!(amount > 0)) return { ok: false, ledger, why: '金额得是正数' }
  const fromBalance = ledger.accounts[input.from] ?? 0
  /**
   * **不许透支。**
   *
   * 唯一例外是 `outside`——它是世界的边界，不是一个人，
   * 它可以"无限付"，因为那笔钱来自世界之外（客人、进货的另一头）。
   */
  if (input.from !== 'outside' && fromBalance < amount) {
    return { ok: false, ledger, why: `${input.from} 只有 ${fromBalance} 文，付不出 ${amount} 文` }
  }
  const accounts: Record<string, number> = { ...ledger.accounts }
  accounts[input.from] = fromBalance - amount
  accounts[input.to] = (accounts[input.to] ?? 0) + amount
  const entry: LedgerEntry = {
    id: input.id ?? `e-${input.at}-${Math.random().toString(36).slice(2, 7)}`,
    at: input.at,
    from: input.from,
    to: input.to,
    amount,
    kind: input.kind,
    memo: input.memo,
  }
  return { ok: true, ledger: { accounts, entries: [...ledger.entries, entry].slice(-2000) } }
}

/** 一条账上的不对劲。 */
export interface LedgerComplaint {
  readonly code: string
  readonly line: string
}

/**
 * 查这本账讲不讲得通。
 *
 * 跟身体的 `auditOf` 一个路子：**只报告，不修正**。
 * 账一旦被自动改平，"钱从哪来"就再也没人追问了。
 *
 * @param ledger - 这本账。
 * @param input - 初始余额与外部净流量（用来验守恒）。
 * @returns 讲不通的地方；讲得通就是空。
 */
export function auditLedger(
  ledger: Ledger,
  input: { readonly opening?: number; readonly outsideNet?: number } = {},
): LedgerComplaint[] {
  const out: LedgerComplaint[] = []

  /** 一、谁都不许欠着。 */
  for (const [id, balance] of Object.entries(ledger.accounts)) {
    if (id === 'outside') continue
    if (balance < 0) out.push({ code: 'negative', line: `${id} 的余额是 ${balance}——欠着钱。` })
  }

  /**
   * 二、**世界内部守恒。**
   *
   * 内部各账户加起来 = 初始 + 从外面净进来的。
   * 不平就说明有凭空生钱或者凭空烧钱。
   */
  const inside = Object.entries(ledger.accounts)
    .filter(([id]) => id !== 'outside')
    .reduce((sum, [, value]) => sum + value, 0)
  const expected = (input.opening ?? 0) + (input.outsideNet ?? 0)
  if (Math.abs(inside - expected) > 1) {
    out.push({
      code: 'not-conserved',
      line: `内部一共 ${inside} 文，可是应该是 ${expected} 文（初始 ${input.opening ?? 0} + 外来 ${input.outsideNet ?? 0}）——有 ${inside - expected} 文对不上。`,
    })
  }

  /** 三、铺子长期只出不进，就要倒。 */
  for (const id of Object.keys(ledger.accounts)) {
    if (!id.startsWith('shop:')) continue
    const rows = ledger.entries.filter(row => row.from === id || row.to === id)
    if (rows.length < 6) continue
    const last = rows.slice(-20)
    const income = last.filter(row => row.to === id).reduce((sum, row) => sum + row.amount, 0)
    const spend = last.filter(row => row.from === id).reduce((sum, row) => sum + row.amount, 0)
    if (income === 0 && spend > 0) {
      out.push({ code: 'shop-dying', line: `${id} 最近 ${last.length} 笔只出不进（出了 ${spend} 文），这家铺子在往里贴钱。` })
    }
  }

  return out
}

/**
 * **这一笔钱是从哪来的、到哪去了。**
 *
 * 给人看的一行——老板要问"她怎么突然有钱了"，能顺着这本账查到源头。
 *
 * @param ledger - 这本账。
 * @param account - 查谁。
 * @param limit - 最多几条。
 * @returns 几行字；没有就是空串。
 */
export function trailOf(ledger: Ledger, account: AccountId, limit = 6): string {
  const rows = ledger.entries.filter(row => row.from === account || row.to === account).slice(-limit)
  if (rows.length === 0) return ''
  return rows
    .map(row => {
      const clock = new Date(row.at)
      const stamp = `${String(clock.getHours()).padStart(2, '0')}:${String(clock.getMinutes()).padStart(2, '0')}`
      const arrow = row.to === account ? `进 ${row.amount}` : `出 ${row.amount}`
      const who = row.to === account ? row.from : row.to
      return `${stamp} ${arrow}（${row.kind}，对方 ${who}）${row.memo}`
    })
    .join('\n')
}

/* ------------------------------------------------------------------ *
 * 每天：世界跟外面的钱怎么走
 * ------------------------------------------------------------------ */

/**
 * 每个铺子每天从外面进多少货、来多少客人。
 *
 * 数字按"小本生意"推：一家米铺一天卖三十来文、进二十来文的货，
 * 房租十几文，净利几文到十几文——**薄利，但不至于天天倒**。
 *
 * 为什么必须有这两道流：
 * 没有进货，铺子只进不出，永远不会倒；没有外人来买，她的支出就是铺子的亏损，
 * **她赚的每一文都是别人赔的**。这两条不建，加多少工钱都是空转。
 */
const DAILY_FLOW: Readonly<Record<string, { readonly importCost: number; readonly walkin: number }>> = {
  grain: { importCost: 40, walkin: 55 },
  market: { importCost: 30, walkin: 45 },
  teahouse: { importCost: 30, walkin: 60 },
  bookshop: { importCost: 20, walkin: 30 },
  cloth: { importCost: 40, walkin: 50 },
  pharmacy: { importCost: 25, walkin: 35 },
  clinic: { importCost: 10, walkin: 40 },
  pawnshop: { importCost: 0, walkin: 25 },
  goldsmith: { importCost: 0, walkin: 30 },
  post: { importCost: 5, walkin: 15 },
  bathhouse: { importCost: 10, walkin: 35 },
  temple: { importCost: 5, walkin: 10 },
  theatre: { importCost: 20, walkin: 50 },
}

/** 每天房租（不开门也要付）。 */
const DAILY_RENT = 18

const economyFile = (root: string): string => join(root, 'world', 'economy.json')

/**
 * 进程内缓存：同一天只结一次（文件里那份是跨进程的兜底）。
 *
 * **必须带上 root**——踩过（21:40）：只记 `day`，第二个临时目录跑测试时
 * 直接命中缓存什么都不做，账本空着，测试报"每个铺子都该有底本"。
 * 缓存不区分是谁的账本，就是串味。
 */
let lastSettled: { root: string; day: string } | null = null

/**
 * **给全城结一次日账。**
 *
 * 三笔：进货（钱流出世界）、客人（钱流进世界）、房租（钱流出世界）。
 * 一天只结一次——重复跑会把账灌爆。
 *
 * @param root - 陪伴型根目录。
 * @param at - 现在。
 * @returns 结没结、结了几笔。
 */
export async function settleEconomy(
  root: string,
  at: number,
): Promise<{ settled: boolean; day: string; entries: number }> {
  const clock = new Date(at)
  const day = `${clock.getFullYear()}-${String(clock.getMonth() + 1).padStart(2, '0')}-${String(clock.getDate()).padStart(2, '0')}`
  /**
   * **同一进程、同一天，只认一次内存。**
   *
   * 这个函数挂在每轮 tick 上——一晚上几百次调用。
   * 每次都读一遍账本文件，光是磁盘 IO 就够把测试拖死（实测卡过一次）。
   * 文件里那份 `lastDay` 是跨进程的兜底，这一行是进程内的。
   */
  if (lastSettled !== null && lastSettled.root === root && lastSettled.day === day) {
    return { settled: false, day, entries: 0 }
  }
  try {
    const raw = JSON.parse(await readFile(economyFile(root), 'utf8')) as { lastDay?: string }
    if (raw.lastDay === day) { lastSettled = { root, day }; return { settled: false, day, entries: 0 } }
  } catch { /* 没结过 */ }

  let ledger = await readLedger(root)
  let entries = 0
  /**
   * **开店的底本从世界外来。**
   *
   * 第一次结算时铺子的钱箱是空的——那它连进货都付不出。
   * 但这笔"底本"不能凭空变，要记成 `outside → shop`，
   * 否则守恒立刻不平（凭空生钱正是这本账要防的第一件事）。
   */
  /**
   * 底本按铺子给：**钱铺压着的铜钱本来就多**。
   *
   * 金银铺要铰银子换铜钱——它钱箱里没几千文，这门生意做不成。
   * 一家米铺压八十文够周转，一家钱铺不行。
   */
  const SEED: Readonly<Record<string, number>> = { goldsmith: 4000, pawnshop: 1200 }
  for (const place of Object.keys(DAILY_FLOW)) {
    const shop = `shop:${place}` as const
    if ((ledger.accounts[shop] ?? 0) > 0) continue
    const seeded = transfer(ledger, {
      from: 'outside', to: shop, amount: SEED[place] ?? 80, kind: 'walkin',
      memo: '开店的底本', at,
    })
    if (seeded.ok) { ledger = seeded.ledger; entries += 1 }
  }

  for (const [place, flow] of Object.entries(DAILY_FLOW)) {
    const shop = `shop:${place}` as const
    /** 进货：钱流出世界。 */
    if (flow.importCost > 0) {
      const posted = transfer(ledger, {
        from: shop, to: 'outside', amount: flow.importCost, kind: 'import',
        memo: '今日进货', at,
      })
      /** 铺子现金不够就赊着（记不了账），跳过但留痕。 */
      if (posted.ok) { ledger = posted.ledger; entries += 1 }
    }
    /** 客人：钱从世界外流进来。 */
    const walkin = Math.round(flow.walkin * (0.8 + Math.random() * 0.4))
    const came = transfer(ledger, {
      from: 'outside', to: shop, amount: walkin, kind: 'walkin',
      memo: '今日客人的钱', at,
    })
    if (came.ok) { ledger = came.ledger; entries += 1 }
    /** 房租：钱流出世界（房东在城外）。 */
    const rent = transfer(ledger, {
      from: shop, to: 'outside', amount: DAILY_RENT, kind: 'rent',
      memo: '今日房租', at,
    })
    if (rent.ok) { ledger = rent.ledger; entries += 1 }
  }
  await writeLedger(root, ledger)
  await mkdir(dirname(economyFile(root)), { recursive: true })
  await writeFile(economyFile(root), JSON.stringify({ lastDay: day }, null, 2), 'utf8')
  lastSettled = { root, day }

  const complaints = auditLedger(ledger)
  for (const row of complaints) console.log(`[ui-copilot] ledger.audit ${row.code} :: ${row.line}`)
  return { settled: true, day, entries }
}
