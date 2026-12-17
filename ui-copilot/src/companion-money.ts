/**
 * 她的钱，和"有钱使不出去"这件事。
 *
 * 为什么这一层非有不可：
 *
 * 一个从北宋掉进这间屋子的人，身上带的是**整锭银子**。
 * 银子在她那个世道不是钱——那是"大钱"，日常买卖用的是铜钱。
 * 一锭银子拿去米铺买一碗米，掌柜的不会高兴，只会摇头：
 * **他找不开。**
 *
 * 所以她的第一件窘事不是"没钱"，是"有钱花不出去"。
 * 这件事比"给她 100 块让她买东西"真实一百倍：
 * 她得先找到当铺，看人铰银子、称重、扣火耗、被压价，
 * 然后手上才有几串铜钱——**这几串钱才是她能过日子的东西**。
 *
 * 三条硬规矩：
 *
 * 一、**整银和铜钱不通兑。** 谁也不能拿一锭银子买一碗茶。
 * 二、**兑换要吃一次亏。** 官价一千，市面七百，第一次见他看她不懂行，只给六百。
 *    她要是先打听过行情，就少挨这一刀——**知情是用脚换来的**。
 * 三、**赊账要留名。** 米铺的规矩写着"赊账要记账"。
 *    赊出去的不是钱，是"欠着这个人"的分量。
 *
 * @module ui-copilot/companion-money
 */

import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { readTrace } from './companion-life.js'

/** 一笔欠账。 */
export interface Debt {
  /** 欠谁的（铺子名/人名，用她听来的叫法）。 */
  readonly who: string
  /** 欠多少文。 */
  readonly amount: number
  readonly at: number
}

/**
 * 她身上的钱。
 *
 * 三个口袋分开记，因为它们在世上真的不能互通：
 * - `silver`：整锭，能看不能花。
 * - `bits`：剪碎的银角子，大铺子收，小摊还是找不开。
 * - `coins`：铜钱，只有这个能买一碗茶。
 */
export interface Purse {
  readonly silver: number
  readonly bits: number
  readonly coins: number
  readonly debt: readonly Debt[]
  readonly updatedAt: number
}

/**
 * 一两银子在市面上换多少文。
 *
 * 出处（2026-11-25 外部调研，不是拍的）：
 * - 北宋前期 **1 两银 ≈ 700–800 文**（彭信威《中国货币史》，转引自中新网 2022-07-08）；
 * - 宋代**短陌**：官陌 77 文算一陌，街市 75 文（《东京梦华录》）——
 *   也就是说"一贯"实际只给 770 文上下。**这是宋代人天天在吃的亏，不是我们编的。**
 *
 * 所以：官价 800，短陌之后约 770，市面给 700（成色、剪下的角、你急他不急），
 * 看你不懂行就压到 600。
 *
 * 我们原先写"官价一千"——那是**明清**的比价（银贵钱贱之后才到 1:1000 上下）。
 * 北宋写一千，等于把她放进了一个晚四百年的市价里。
 */
export const SILVER_RATE = { official: 800, shortMao: 770, market: 700, taken: 600 } as const

/**
 * 价目。**每一条都对着一份史料或者一个自洽的换算**，不是拍脑袋。
 *
 * - 米：3 文一碗。宋代一斗 ≈ 12.5 斤，大中祥符二年（1009）开封粟价 **30 文/斗**；
 *   她的一碗米 ≈ 一宋升 ≈ 一斗的十分之一 —— **正好 3 文**。这条对得上，写死了。
 * - 柴：2 文一把。史料一**束**柴宋初 8 文、后来 20–30 文；
 *   一束 = 十来把，所以一把两文是自洽的（一把只够烧一顿）。
 * - 茶：4 文一碗。北宋茶价约 60–70 文一斤，一碗茶用不了几钱茶叶，
 *   贵的其实是柴火和人工——四文合理。
 * - 一件粗布衫 40 文：仁宗朝"弊衣"值数百文，40 文只是最粗的那种。
 *
 * **不许为了让她"有压力"而抬价。**调研里那句最要紧：
 * 想让人盘算，靠的是周期性大额支出（房钱、换季衣），不是把每顿饭卖贵。
 */
export const PRICE = {
  /** 一宋升米（够做一顿）。 */
  riceBowl: 3,
  /** 一把柴（够烧一顿）。 */
  firewood: 2,
  /** 一碗茶。 */
  tea: 4,
  /** 澡堂洗一次（史料没有明码，按市井价估）。 */
  bath: 5,
  /** 一件粗布衫（最粗的那种）。 */
  shirt: 40,
  /**
   * 一筐炭（烧一天）。
   *
   * 史料没给到炭的明码，按"一束柴 8-30 文"往外推：
   * 炭比柴贵得多（要烧一窑），一筐十五文是个能过日子、又不能敞着烧的价。
   */
  coal: 15,
  /** 一件夹衣（旧货，能挡风）。 */
  jacket: 50,
  /** 一件棉袄（新棉，冬天靠它）。 */
  quilt: 120,
  /**
   * 一壶灯油（点五晚）。
   *
   * 史料没有菜油的明码，按米价推：宋代油料比粮贵，
   * 一斤菜油大致抵五六升米（约 15–20 文）。取 20 文。
   */
  oil: 20,
} as const

/** 铺子里一次买多少（跟她拎得动的一致，跟 home 的 HOME_BUY 对齐）。 */
export const BULK = { rice: 18, firewood: 12 } as const

/** 一壶油能点几晚。 */
export const OIL_NIGHTS = 5

/**
 * 她刚来那天身上有多少。
 *
 * 二两银、一文铜钱都没有。
 *
 * **这不是"两锭整银"**——宋代最小的标准银锭是 12.5 两（胡三省：大锭五十，中锭半之，
 * 小锭又半之），约 466 克。二两在宋人眼里就是**一块剪下来的银子**，边上不齐，
 * 得称过才算数。而她屋里没有戥子（小秤）。
 *
 * 所以她迈不过去的不是"钱不够"，是"**称不出来**"——这才是她必须走进金银铺的理由。
 * 顺带一说：北宋日常根本不用银，市面走铜钱；白银是贮藏、赏赐、发饷用的。
 * 《夷坚志》里秦楚材拿一锭银去酒店，得先去金银铺换钱，还因银"有些异常"被拒兑。
 * 我们编的窘境，史书上真有人撞过。
 */
export function seedPurse(now: number): Purse {
  return { silver: 2, bits: 0, coins: 0, debt: [], updatedAt: now }
}

const purseFile = (root: string, entityId: string): string => join(root, entityId, 'purse.json')

/**
 * 读钱袋；没记过就是刚来那天。
 * @param root - 陪伴型根目录。
 * @param entityId - 谁。
 * @param now - 现在。
 * @returns 钱袋。
 */
export async function readPurse(root: string, entityId: string, now: number): Promise<Purse> {
  try {
    const raw = JSON.parse(await readFile(purseFile(root, entityId), 'utf8')) as Partial<Purse>
    const num = (value: unknown, fallback: number): number =>
      (typeof value === 'number' && Number.isFinite(value) ? value : fallback)
    return {
      silver: Math.max(0, num(raw.silver, 2)),
      bits: Math.max(0, num(raw.bits, 0)),
      coins: Math.max(0, Math.round(num(raw.coins, 0))),
      debt: Array.isArray(raw.debt)
        ? raw.debt.filter((row): row is Debt =>
          row !== null && typeof row === 'object'
          && typeof (row as Debt).who === 'string' && typeof (row as Debt).amount === 'number')
        : [],
      updatedAt: num(raw.updatedAt, now),
    }
  } catch {
    return seedPurse(now)
  }
}

/**
 * 落盘。
 * @param root - 陪伴型根目录。
 * @param entityId - 谁。
 * @param purse - 写成什么样。
 */
export async function writePurse(root: string, entityId: string, purse: Purse): Promise<void> {
  await mkdir(join(root, entityId), { recursive: true })
  await writeFile(purseFile(root, entityId), JSON.stringify(purse, null, 2), 'utf8')
}

/** 换钱的结果。 */
export interface ChangeResult {
  readonly ok: boolean
  readonly purse: Purse
  /** 换到多少文（没换成为 0）。 */
  readonly coins: number
  /** 掌柜的那几句话。 */
  readonly line: string
}

/**
 * 在当铺把整银换成铜钱。
 *
 * 验成色、称重、铰开、扣火耗、压价——每一道都是真的在扣她的钱。
 * 这不叫"手续费"，这叫**一个外地人第一次进当铺**。
 *
 * @param purse - 现在身上的钱。
 * @param liang - 要换几两（她带来的都是整锭，只能按两换）。
 * @param at - 现在。
 * @param knowsRate - 她事先打听过行情没有（问过价、听人说过一两换多少）。
 * @returns 换完之后、换到多少、掌柜说了什么。
 */
export function changeSilver(
  purse: Purse,
  liang: number,
  at: number,
  knowsRate: boolean,
): ChangeResult {
  if (!(liang > 0)) {
    return { ok: false, purse, coins: 0, line: '铰银子也得有个整块。', }
  }
  if (liang > purse.silver) {
    const lack = (liang - purse.silver).toFixed(1)
    return {
      ok: false, purse, coins: 0,
      line: `身上整银只有 ${purse.silver} 两。差着 ${lack} 两，铰不出来。`,
    }
  }
  const rate = knowsRate ? SILVER_RATE.market : SILVER_RATE.taken
  const coins = Math.round(liang * rate)
  const next: Purse = {
    ...purse,
    silver: Math.max(0, purse.silver - liang),
    coins: purse.coins + coins,
    updatedAt: at,
  }
  /**
   * 掌柜的话分两版：她做过功课，他就正经报数；
   * 没做过，他先叹一句"这个成色"，再报一个低得让人心里一沉的价。
   */
  /**
   * 掌柜的话分两版。
   *
   * 做过功课的，他按短陌明说，铰下的那点角还要折回来；
   * 没做过功课的，他先掂、再铰、再划一道，慢条斯理地把"生面孔"三个字说出口。
   * **"火耗"两个字不许出现**——那是明清的税目，宋人说的是成色、短陌、折色。
   */
  const line = knowsRate
    ? `掌柜的把银子搁在戥子上，报了个数；又铰下一角，在试金石上划了一道，眯眼看：`
      + `「成色还成。短陌算下来，一贯只给七百七；你这二两，再扣掉剪口，给你 ${coins} 文。」`
    : `掌柜的接过银子，先掂了掂，铰下一角，在石头上划了一道：`
      + `「这个成色……生面孔罢？六百一两，${coins} 文。要换就换。」`
  return { ok: true, purse: next, coins, line }
}

/** 身上够不够付。 */
export function canPay(purse: Purse, cost: number): boolean {
  return purse.coins >= cost
}

/**
 * 付钱。不够就不付，**不许透支**。
 * @param purse - 钱袋。
 * @param cost - 多少文。
 * @param at - 现在。
 * @returns 付完的钱袋 + 成没成。
 */
export function pay(purse: Purse, cost: number, at: number): { ok: boolean; purse: Purse } {
  if (cost > purse.coins) return { ok: false, purse }
  return { ok: true, purse: { ...purse, coins: purse.coins - cost, updatedAt: at } }
}

/**
 * 她拿整银在小买卖上付钱的后果。
 *
 * **不是"支付失败"，是"找不开"**——这两句话在生活里差得远：
 * 前一句是系统，后一句是掌柜的摇头。
 *
 * @param purse - 钱袋。
 * @returns 该说给她听的那句话。
 */
export function cannotMakeChange(purse: Purse): string {
  if (purse.silver > 0 && purse.coins === 0) {
    return '你把那锭银子搁在柜上。掌柜的拿起来看了看，又放回来：「这个我找不开。你去当铺铰开再来。」'
  }
  if (purse.coins > 0) {
    return '钱不够。差着的那几文，掌柜的不会替你垫。'
  }
  return '你身上一文钱也没有。'
}

/**
 * 赊一笔。
 * @param purse - 钱袋。
 * @param who - 赊给谁。
 * @param amount - 多少文。
 * @param at - 现在。
 * @returns 记上账的钱袋。
 */
export function owe(purse: Purse, who: string, amount: number, at: number): Purse {
  const merged: Debt[] = [...purse.debt]
  const index = merged.findIndex(row => row.who === who)
  const existing = index >= 0 ? merged[index] : undefined
  if (existing !== undefined) merged[index] = { ...existing, amount: existing.amount + amount }
  else merged.push({ who, amount, at })
  return { ...purse, debt: merged, updatedAt: at }
}

/**
 * 还一笔。
 * @param purse - 钱袋。
 * @param who - 还给谁。
 * @param at - 现在。
 * @returns 还完的钱袋 + 还不还得上。
 */
export function repay(purse: Purse, who: string, at: number): { ok: boolean; purse: Purse; amount: number } {
  const row = purse.debt.find(item => item.who === who)
  if (row === undefined) return { ok: true, purse, amount: 0 }
  if (purse.coins < row.amount) return { ok: false, purse, amount: row.amount }
  return {
    ok: true,
    amount: row.amount,
    purse: {
      ...purse,
      coins: purse.coins - row.amount,
      debt: purse.debt.filter(item => item.who !== who),
      updatedAt: at,
    },
  }
}

/**
 * 钱袋 → 给她看的一句话。
 *
 * **钱可以报数。**跟米缸不一样：米缸在灶边盖着，人不惦记；
 * 兜里有几个钱，是天天要数的——她当然清楚。
 *
 * @param purse - 钱袋。
 * @returns 一段话；新来的那天也会说清"整银花不出去"。
 */
export function pursePrompt(purse: Purse): string {
  const parts: string[] = []
  if (purse.silver > 0) {
    /**
     * **不写"整锭"。**宋代最小的标准银锭是 12.5 两，她这两只是剪下来的一块。
     * 要紧的不是它是"整"还是"碎"，是**她没有戥子，称不出准数**——
     * 所以她拿着银子也做不成买卖，只能去金银铺让人称。
     */
    parts.push(`银 ${purse.silver} 两（一块剪下来的，边上不齐；家里没有戥子，称不出准数）`)
  }
  if (purse.bits > 0) parts.push(`碎银 ${purse.bits} 两`)
  parts.push(purse.coins > 0 ? `铜钱 ${purse.coins} 文` : '铜钱一文没有')
  /**
   * 标题不能用「身上」——那是身体的段（饿、渴、乏、憋）。
   * 钱在兜里，身子在皮下，两件事分开放，读起来才不会串。
   */
  const lines = [`【兜里】${parts.join('；')}。`]
  if (purse.debt.length > 0) {
    lines.push('欠着的：')
    for (const row of purse.debt) lines.push(`· ${row.who} ${row.amount} 文`)
  }
  return lines.join('\n')
}

/**
 * 她打听过银价没有。
 *
 * 判据只有一条：trace 里有没有那笔"问过价"。
 * **不许用"她应该知道"来替代**——她没问过，就是不知道，就该挨那一刀。
 *
 * 原来只在 `companion-tools` 里有一份；自动那条链（缺柴缺钱 → 金银铺换钱）
 * 也要按这个判据算，不能两处各写一份（一个事实两个主人）。
 */
export async function knowsRate(root: string, entityId: string, now: number): Promise<boolean> {
  const rows = await readTrace(root, entityId, 60, now).catch(() => [])
  return rows.some(row => (row.payload as { knows?: string } | undefined)?.knows === 'silver-rate')
}

/**
 * **在金银铺把一两整银铰成铜钱，落盘。**（2026-12-17 补）
 *
 * 自动那条链（缺柴又没铜钱）走到金银铺时用它——`performSelfAct` 只认
 * `doAction`，换钱那件事的账不在 `doAction` 里，另写一份又会有两个主人。
 *
 * @param root - 陪伴型根目录。
 * @param entityId - 谁。
 * @param now - 现在。
 * @param liang - 换几两（默认一两）。
 * @returns 成没成、掌柜说了什么。
 */
export async function changeAtShop(
  root: string,
  entityId: string,
  now: number,
  liang = 1,
): Promise<{ readonly ok: boolean; readonly line: string }> {
  const purse = await readPurse(root, entityId, now)
  const knows = await knowsRate(root, entityId, now)
  const result = changeSilver(purse, liang, now, knows)
  if (!result.ok) return { ok: false, line: result.line }
  await writePurse(root, entityId, result.purse)
  return { ok: true, line: result.line }
}
