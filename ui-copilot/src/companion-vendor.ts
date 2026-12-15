/**
 * **营生：掌柜的不是 NPC，是一个要把铺子撑下去的人。**
 *
 * 2026-11-25 下午，老板一句话把这件事说透了：
 *
 * > "不要把掌柜的当传统 NPC，他必须也是个有生命、有想法的，
 * > 不然将来的**店铺转让、不干了、破产**了，这些何以发生。"
 *
 * 对。**如果他只是个会应答的功能，他就永远不会不干。**
 *
 * 所以这个模块只做一件事：**让一间铺子有一本账。**
 *
 * 账上有：
 *   手里的钱、每天房租、每杯茶的成本与卖价、今天卖了几杯、
 *   他累不累、连亏了几天、现在是什么状态。
 *
 * 每天关门时结一次账。结出来的东西会自己变成事：
 *   连亏三天 → 贴出"出兑"
 *   钱见底   → 关门
 *   累到极处 → 明天不开门
 *
 * **这些不是剧情，是算出来的。** 我们不需要写"吴掌柜破产了"，
 * 只需要每天算一次账——然后世界自己会说话。
 */

/** 铺子现在的状态。 */
export type ShopStatus = 'open' | 'shut-today' | 'for-sale' | 'closed'

export interface Shop {
  readonly id: string
  /** 看铺子的人。 */
  readonly keeper: string
  /** 手里的钱（元，整数足够）。 */
  readonly cash: number
  /** 每天房租（不开门也要付）。 */
  readonly rentPerDay: number
  /** 一杯茶的成本。 */
  readonly costPerCup: number
  /** 一杯茶卖多少钱。 */
  readonly pricePerCup: number
  /** 今天卖了几杯。 */
  readonly cupsToday: number
  /** 今天开没开门。 */
  readonly openToday: boolean
  /** 他累到什么程度（0..1）。 */
  readonly fatigue: number
  /** 连亏了几天。 */
  readonly daysInLoss: number
  readonly status: ShopStatus
  /** 最后一次结账的日子（YYYY-MM-DD）。 */
  readonly lastSettled: string
  /**
   * **今日还剩多少货**（0..1）。
   *
   * 2026-11-26 20:05 —— 世界模型：**份量是数值，不是状态。**
   * 不给"有货/没货"建两个状态（那要判阈值），就存一个数。
   * 1 = 满，0 = 卖完。没有"货"这个概念的铺子（当铺）不写这一格。
   */
  readonly stock?: number
  /** 卖的是什么（"一担米""两筐菜"）。 */
  readonly goods?: string
  /** 一份多少钱（文）。 */
  readonly price?: number
  /**
   * **一仓能装几份她这样的人份。**
   *
   * 2026-11-27 00:5x —— 世界模型第②层：`stock` 是"份量"没错，可它得能被**减**。
   * 没有"一仓几份"这个数，`stock -= 1` 就无从谈起（1 是满仓，不是一份）。
   * 默认 6：够她连着买几次，也够她在一天里看见"卖完了"。
   */
  readonly pack?: number
  /**
   * **最后一次进货的日子**。
   *
   * 经济闭合的第一条：**货会少，也会补；但补货得花钱**。
   * 跟 `lastSettled` 同一个道理——同一天只进一次，走到铺子前才结算（惰性）。
   */
  readonly lastStocked?: string
  /**
   * **她在这家铺子的信誉**（key 是她，值是扣分，0 起）。
   *
   * 爽约一次 −1。这是"别人记得"的第一处落点：
   * 掌柜的不记在脑子里，记在账上——再见到她，脸色不一样。
   */
  readonly regard?: Readonly<Record<string, number>>
}

/** 连亏多少天，就要贴"出兑"。 */
export const FOR_SALE_AFTER_DAYS = 3

/** 累到这个数，明天不开门。 */
export const SHUT_WHEN_TIRED = 0.8

/**
 * **十三家铺子的底子。**
 *
 * 2026-11-26 20:05 —— 世界模型第②层：**没有状态的世界，加什么机制都是空转。**
 * 查下来 `shops.json` 只有茶楼一家，其余十三家连记录都没有：
 * 掌柜的没有钱、没有货、不会累、也不记得任何人。
 *
 * 每条只给**世界要用的那几个数**：钱、房租、卖什么、一份多少钱、今天还剩多少。
 * 不写性格、不写台词（那是 `places.json` 的 `talk`）。
 */
export const SEED_SHOPS: Readonly<Record<string, Shop>> = {
  teahouse: {
    id: 'teahouse', keeper: '吴掌柜', cash: 420, rentPerDay: 18,
    costPerCup: 0.4, pricePerCup: 3, cupsToday: 0, openToday: true,
    fatigue: 0.15, daysInLoss: 0, status: 'open', lastSettled: '',
    goods: '一壶茶', price: 4, stock: 1,
  },
  grain: {
    id: 'grain', keeper: '米铺老陈', cash: 320, rentPerDay: 12,
    costPerCup: 0, pricePerCup: 0, cupsToday: 0, openToday: true,
    fatigue: 0.15, daysInLoss: 0, status: 'open', lastSettled: '',
    goods: '一担米', price: 40, stock: 1,
  },
  market: {
    id: 'market', keeper: '周七', cash: 210, rentPerDay: 8,
    costPerCup: 0, pricePerCup: 0, cupsToday: 0, openToday: true,
    fatigue: 0.2, daysInLoss: 0, status: 'open', lastSettled: '',
    goods: '两筐菜', price: 6, stock: 1,
  },
  bookshop: {
    id: 'bookshop', keeper: '书铺老板', cash: 180, rentPerDay: 10,
    costPerCup: 0, pricePerCup: 0, cupsToday: 0, openToday: true,
    fatigue: 0.1, daysInLoss: 0, status: 'open', lastSettled: '',
    goods: '一叠纸', price: 8, stock: 1,
  },
  cloth: {
    id: 'cloth', keeper: '布庄裁缝', cash: 260, rentPerDay: 10,
    costPerCup: 0, pricePerCup: 0, cupsToday: 0, openToday: true,
    fatigue: 0.25, daysInLoss: 0, status: 'open', lastSettled: '',
    goods: '几匹粗布', price: 120, stock: 0.6,
  },
  pharmacy: {
    id: 'pharmacy', keeper: '药铺先生', cash: 300, rentPerDay: 10,
    costPerCup: 0, pricePerCup: 0, cupsToday: 0, openToday: true,
    fatigue: 0.15, daysInLoss: 0, status: 'open', lastSettled: '',
    goods: '几味常用药', price: 15, stock: 1,
  },
  clinic: {
    id: 'clinic', keeper: '医馆老大夫', cash: 240, rentPerDay: 9,
    costPerCup: 0, pricePerCup: 0, cupsToday: 0, openToday: true,
    fatigue: 0.3, daysInLoss: 0, status: 'open', lastSettled: '',
    goods: '半日看诊', price: 25, stock: 0.8,
  },
  pawnshop: {
    id: 'pawnshop', keeper: '当铺朝奉', cash: 900, rentPerDay: 14,
    costPerCup: 0, pricePerCup: 0, cupsToday: 0, openToday: true,
    fatigue: 0.1, daysInLoss: 0, status: 'open', lastSettled: '',
  },
  goldsmith: {
    id: 'goldsmith', keeper: '金银铺掌柜', cash: 4000, rentPerDay: 20,
    costPerCup: 0, pricePerCup: 0, cupsToday: 0, openToday: true,
    fatigue: 0.1, daysInLoss: 0, status: 'open', lastSettled: '',
    goods: '几串铜钱', price: 0, stock: 1,
  },
  post: {
    id: 'post', keeper: '邮局办事的', cash: 120, rentPerDay: 6,
    costPerCup: 0, pricePerCup: 0, cupsToday: 0, openToday: true,
    fatigue: 0.1, daysInLoss: 0, status: 'open', lastSettled: '',
    goods: '一叠信纸', price: 2, stock: 1,
  },
  temple: {
    id: 'temple', keeper: '扫地的老僧', cash: 60, rentPerDay: 0,
    costPerCup: 0, pricePerCup: 0, cupsToday: 0, openToday: true,
    fatigue: 0.05, daysInLoss: 0, status: 'open', lastSettled: '',
    goods: '一炷香', price: 1, stock: 1,
  },
  theatre: {
    id: 'theatre', keeper: '看门的', cash: 150, rentPerDay: 12,
    costPerCup: 0, pricePerCup: 0, cupsToday: 0, openToday: true,
    fatigue: 0.1, daysInLoss: 0, status: 'open', lastSettled: '',
    goods: '一场戏', price: 10, stock: 0.5,
  },
  bathhouse: {
    id: 'bathhouse', keeper: '澡堂孙嫂', cash: 200, rentPerDay: 9,
    costPerCup: 0, pricePerCup: 0, cupsToday: 0, openToday: true,
    fatigue: 0.2, daysInLoss: 0, status: 'open', lastSettled: '',
    goods: '一池热水', price: 5, stock: 1,
  },
  /**
   * **卖现成吃食的摊子——原来没有。**
   *
   * 2026-11-26 20:24 查出来的：她 20:12 在街上饿得慌，说"包子铺在哪边"。
   * 街上十四块招牌里，**没有一家卖现成能吃的**：
   * 米铺卖生米、菜市卖生菜、茶楼点心过午就没了。
   * 那间包子铺是她自己补的——**世界缺了这一类，她只能编。**
   */
  foodstall: {
    id: 'foodstall', keeper: '卖炊饼的老汉', cash: 90, rentPerDay: 3,
    costPerCup: 0, pricePerCup: 0, cupsToday: 0, openToday: true,
    fatigue: 0.15, daysInLoss: 0, status: 'open', lastSettled: '',
    goods: '一笼炊饼', price: 3, stock: 1, pack: 8,
  },
}

/** 一间茶楼的底子：一天三四十杯的生意，房租压着。 */
export const TEAHOUSE: Shop = {
  id: 'teahouse',
  keeper: '吴掌柜',
  cash: 420,
  rentPerDay: 18,
  costPerCup: 0.4,
  pricePerCup: 3,
  cupsToday: 0,
  openToday: true,
  fatigue: 0.15,
  daysInLoss: 0,
  status: 'open',
  lastSettled: '',
}

/**
 * 卖出一杯（或几杯）。
 *
 * @param shop - 原样。
 * @param cups - 几杯。
 * @returns 新的铺子 + 这一笔收了多少、成本多少。
 */
export function sellCup(shop: Shop, cups = 1): { shop: Shop; revenue: number; cost: number } {
  const count = Math.max(0, Math.round(cups))
  const revenue = Number((count * shop.pricePerCup).toFixed(2))
  const cost = Number((count * shop.costPerCup).toFixed(2))
  return {
    shop: { ...shop, cash: Number((shop.cash + revenue).toFixed(2)), cupsToday: shop.cupsToday + count },
    revenue,
    cost,
  }
}

export interface Settlement {
  readonly shop: Shop
  /** 这一天的净利（收入 − 成本 − 房租）。 */
  readonly profit: number
  /** 有没有发生"事"（贴出兑 / 关门 / 明天不开）。 */
  readonly event?: string
}

/**
 * 关一次门，结一次账。
 *
 * 三条规矩（都能说清为什么）：
 * 一、**不开门也要付房租**——所以"歇一天"是有代价的；
 * 二、**连亏三天就贴出兑**——不是我们安排的，是账算出来的；
 * 三、**钱见底就关门**——他真的撑不下去。
 *
 * @param shop - 这一天的账。
 * @param today - 今天（YYYY-MM-DD），同一天只结一次。
 * @param cups - 今天卖了几杯（没记账时由调用方给）。
 * @returns 结完的铺子 + 这一天的净利 + 有没有出事。
 */
export function settleDay(shop: Shop, today: string, cups = shop.cupsToday): Settlement {
  /** 同一天只结一次：不然每次 tick 都扣一遍房租。 */
  if (shop.lastSettled === today) return { shop, profit: 0 }

  const sold = shop.openToday ? Math.max(0, Math.round(cups)) : 0
  /**
   * **不是每家铺子都按"一杯茶"卖。**
   *
   * 2026-11-27 00:5x：这里原来只有 `pricePerCup`，可米铺、布庄、食摊的
   * `pricePerCup` 都是 0——它们卖出十份也是零收入、只付房租，
   * 于是十三家从开天起就在往破产走。**那不是"生意难做"，是账算错了。**
   *
   * 现在：有 `price`（一份多少钱）就按份结，没有才退回"一杯茶"。
   */
  const unit = (shop.price ?? 0) > 0 ? priceNow(shop) : shop.pricePerCup
  const perUnitCost = (shop.costPerCup ?? 0) > 0
    ? shop.costPerCup
    : Number(((shop.price ?? 0) * 0.6).toFixed(2))
  const revenue = Number((sold * unit).toFixed(2))
  const cost = Number((sold * perUnitCost + shop.rentPerDay).toFixed(2))
  const profit = Number((revenue - cost).toFixed(2))
  const cash = Number((shop.cash + profit).toFixed(2))
  const daysInLoss = profit < 0 ? shop.daysInLoss + 1 : 0

  let status: ShopStatus = shop.status
  let event: string | undefined
  if (cash <= 0) {
    status = 'closed'
    event = `${shop.keeper}把门板上了。铺子关了。`
  } else if (status !== 'closed' && daysInLoss >= FOR_SALE_AFTER_DAYS) {
    status = 'for-sale'
    event = `${shop.keeper}在门框上贴了一张纸：出兑。`
  }

  /** 累得撑不住：明天不开门（但房租照付）。 */
  const tired = shop.fatigue >= SHUT_WHEN_TIRED
  const nextOpen = status === 'open' && !tired
  if (tired && event === undefined) event = `${shop.keeper}说明天不开了，歇一天。`

  return {
    shop: {
      ...shop,
      cash,
      cupsToday: 0,
      openToday: nextOpen,
      daysInLoss,
      status,
      lastSettled: today,
      fatigue: Math.max(0, Math.min(1, shop.fatigue - 0.2)),
    },
    profit,
    ...event === undefined ? {} : { event },
  }
}

// ────────────────────────── 买卖：钱与货，闭合成一个环 ──────────────────────────

/**
 * **货会少，也会补；价会动；钱不会凭空消失。**
 *
 * 2026-11-27 00:5x —— 干之前的基座 review 抓到四条，全在这一格：
 *
 * 一、`stock` 只被读，从没被写过。`shopLine` 里那句"卖完了"因此**永远是假的**——
 *    她买十个炊饼，炉里还是满的。
 * 二、`price` 是常量。没有涨价，就没有"稀缺"这件事，她的选择也就没有重量。
 * 三、**她付的钱蒸发了**：`spec.cost` 只在赊账那一支用过，买东西一分不扣。
 *    钱不守恒，掌柜的那本账就是道具。
 * 四、没有进货。货少了不会回来，铺子不会因为缺货而着急，也就不会有"他的难处"。
 *
 * 四条合起来是同一句话：**这不是经济，是布景。**
 * 世界模型第②层要求状态有唯一权威且会被改变——现在改了。
 *
 * 规矩（纯函数，好测）：
 * - 一份 = `1 / pack` 仓（默认一仓六份）；
 * - 卖出去：`cash += 价 × 份`，`stock -= 份`；
 * - 价随存量动：仓越空越贵（最多涨五成），**不讲价、不促销**；
 * - 进货：同一天只进一回，补回满仓，钱从铺子的 cash 里出（进价按卖价的六折）。
 */

/** 一仓几份（没写就六份）。 */
export function packOf(shop: Shop): number {
  const pack = shop.pack ?? 6
  return pack > 1 ? Math.round(pack) : 6
}

/** 一份占多少仓。 */
export function shareOf(shop: Shop): number {
  return 1 / packOf(shop)
}

/**
 * **这会儿卖多少钱一份。**
 *
 * 仓空则贵：满仓原价，卖光时贵五成。四舍五入到整文——街上不用小数报价。
 * 没有价（当铺这类不按份卖）就返回 0，调用方据此跳过。
 *
 * @param shop - 铺子。
 * @returns 这会儿的价（文）。
 */
export function priceNow(shop: Shop): number {
  const base = shop.price ?? 0
  if (base <= 0) return 0
  const stock = Math.max(0, Math.min(1, shop.stock ?? 1))
  const lifted = base * (1 + 0.5 * (1 - stock))
  /** 至少不跌回原价以下：涨价不降价，跌价是另一件事（还没到那一步）。 */
  return Math.max(base, Math.round(lifted))
}

/**
 * 卖出去一份（或几份）。
 *
 * @param shop - 原样。
 * @param portions - 几份（默认一份）。
 * @returns 新的铺子 + 这一笔收了多少 + 卖完没有。
 */
export function sellGoods(shop: Shop, portions = 1): { shop: Shop; revenue: number; soldOut: boolean } {
  const count = Math.max(0, Math.round(portions))
  if (count === 0) return { shop, revenue: 0, soldOut: (shop.stock ?? 1) <= 0.05 }
  const unit = priceNow(shop)
  const revenue = unit * count
  const left = Math.max(0, (shop.stock ?? 1) - shareOf(shop) * count)
  return {
    shop: {
      ...shop,
      cash: Number((shop.cash + revenue).toFixed(2)),
      stock: Number(left.toFixed(4)),
    },
    revenue,
    soldOut: left <= 0.05,
  }
}

export interface Restock {
  readonly shop: Shop
  /** 这一趟进了多少钱的货（0 = 什么都没进）。 */
  readonly paid: number
}

/**
 * **他今天进过货没有。**
 *
 * 惰性：谁被走到，谁就结算——不定时器（世界模型：截止时间 + 惰性结算）。
 * 关门的、出兑的不进货：他的心不在铺子上了。
 *
 * @param shop - 铺子。
 * @param today - 今天（YYYY-MM-DD）。
 * @returns 进完货的铺子 + 花了多少。
 */
export function restockIfStale(shop: Shop, today: string): Restock {
  if (shop.status !== 'open' || !shop.openToday) return { shop, paid: 0 }
  if (shop.lastStocked === today) return { shop, paid: 0 }
  const stock = Math.max(0, Math.min(1, shop.stock ?? 1))
  if (stock >= 0.999) return { shop: { ...shop, lastStocked: today }, paid: 0 }

  const missing = 1 - stock
  const cost = (shop.price ?? 0) * 0.6 * missing * packOf(shop)
  const paid = Math.max(0, Math.round(cost))
  return {
    shop: {
      ...shop,
      cash: Number((shop.cash - paid).toFixed(2)),
      stock: 1,
      lastStocked: today,
    },
    paid,
  }
}

/**
 * 他这会儿的处境，用一句人话说出来——**不说数字**。
 *
 * 给谁看：给元 LLM（判"他现在是什么劲"），也给玩家（看铺子活不活）。
 *
 * @param shop - 铺子。
 * @returns 一句话。
 */
export function shopLine(shop: Shop, hour?: number): string {
  if (shop.status === 'closed') return '门板上了，铺子关了。'
  if (shop.status === 'for-sale') return '门框上贴着一张纸：出兑。人还在，心不在了。'
  if (shop.status === 'shut-today' || !shop.openToday) return '今天没开门。'
  /**
   * **午后的点心没有了。**
   *
   * 2026-11-26 19:47 —— "东西会没"的第一条。
   *
   * 她 15:03 出门的理由就是"看看有没有点心垫垫肚子"，跑了二十里，
   * 到那儿只能干坐着——因为**这条街上没有"卖完了"这回事**，
   * 铺子只要开着，就什么都有。
   *
   * 现在：巳时（9 点）以后热的才出炉，未时（14 点）一过就没了。
   * 她来晚了，就是来晚了。
   */
  if (hour !== undefined) {
    if (hour >= 14 && hour < 21) return '茶炉还热着，点心早卖完了，案板上只剩一层干面。'
    if (hour < 9) return '还没起火，灶是凉的。'
  }
  /**
   * **货卖完了，就是卖完了。**
   *
   * 2026-11-26 20:05 —— "东西会没"落在铺子自己身上：
   * 以前铺子开着就什么都有，现在会卖光。
   * 只说她看见的：货架空了什么样子，不说"明天再来"。
   */
  if (shop.stock !== undefined && shop.stock <= 0.05) {
    return `${shop.goods ?? '货'}卖完了，${shop.keeper}正在收摊。`
  }
  if (shop.stock !== undefined && shop.stock < 0.3) {
    /**
     * **货少了，价就抬。**
     *
     * 2026-11-27 01:0x —— 稀缺要有它的声音。不然"剩一点"只是句风景，
     * 她买的时候一点感觉都没有。他抬价不解释，就一句话。
     */
    const now = priceNow(shop)
    const base = shop.price ?? 0
    const dear = now > base && base > 0 ? `他报的价成了 ${now} 文，比寻常贵。` : ''
    return `还剩一点${shop.goods ?? '货'}，${shop.keeper}说留不到明天。${dear}`
  }
  if (shop.daysInLoss >= 2) return '这两天进项薄，算账的时候眉头没松开过。'
  if (shop.cupsToday >= 20) return '客人不断，手里的抹布没干过。'
  return '照常开着，茶炉上冒着气。'
}

// ────────────────────────── 存与读 ──────────────────────────

import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

/**
 * **把缺的铺子补上。**
 *
 * 2026-11-26 20:05 —— 世界模型第②层的第一块砖：
 * `shops.json` 原来只有茶楼一家，其余十三家连记录都没有。
 *
 * 补齐的规矩跟 `places` 一样：**已有的一个字段都不动，只补缺的**。
 * 这样她做过的事（在茶楼喝过茶、米铺欠过账）不会被重启冲掉。
 *
 * @param worldRoot - 世界那一侧的根。
 * @returns 补好之后的全部铺子。
 */
export async function seedShopsIfEmpty(worldRoot: string): Promise<Record<string, Shop>> {
  const rows = await readShops(worldRoot).catch(() => ({} as Record<string, Shop>))
  let changed = false
  const next: Record<string, Shop> = { ...rows }
  for (const [id, seed] of Object.entries(SEED_SHOPS)) {
    if (next[id] === undefined) {
      next[id] = seed
      changed = true
      continue
    }
    /** 老盘里没有的新字段，补上；有的一律不动。 */
    const merged = { ...next[id] } as Record<string, unknown>
    for (const key of ['stock', 'goods', 'price', 'pack', 'lastStocked', 'regard'] as const) {
      if (merged[key] === undefined && (seed as unknown as Record<string, unknown>)[key] !== undefined) {
        merged[key] = (seed as unknown as Record<string, unknown>)[key]
        changed = true
      }
    }
    next[id] = merged as unknown as Shop
  }
  if (changed) await writeShops(worldRoot, next).catch(() => undefined)
  return next
}

/** 铺子的账存在世界那一侧（不是某一个 agent 的私产）。 */
export function shopPath(worldRoot: string): string {
  return join(worldRoot, 'shops.json')
}

/**
 * 读铺子。**读不到就给一间刚开张的**——世界不该因为少一个文件就没有茶楼。
 *
 * @param worldRoot - `companions/world`。
 * @returns 铺子（可能有多间）。
 */
export async function readShops(worldRoot: string): Promise<Record<string, Shop>> {
  try {
    const raw = JSON.parse(await readFile(shopPath(worldRoot), 'utf8')) as unknown
    if (raw !== null && typeof raw === 'object') return raw as Record<string, Shop>
  } catch { /* 没开过张 */ }
  return { [TEAHOUSE.id]: TEAHOUSE }
}

/** 落盘。 */
export async function writeShops(worldRoot: string, shops: Record<string, Shop>): Promise<void> {
  await mkdir(worldRoot, { recursive: true })
  await writeFile(shopPath(worldRoot), JSON.stringify(shops, null, 2), 'utf8')
}

/**
 * **今天还有多少"别人"来买（不含她）。**
 *
 * 为什么要有：铺子的生死不该只系在她一个人身上。她不来，街上照样有人买饼；
 * 她来了，多卖一份而已。没有这一条，十四家铺子全是"她的专属包厢"——
 * 她不来就零进项，一来就全靠她养。
 *
 * 跟 `walkInCups` 同一个手法：用日期做稳定伪随机，同一天同一个数，不刷。
 *
 * @param shop - 铺子（用它自己的 pack 决定量级）。
 * @param today - 日期（YYYY-MM-DD）。
 * @returns 今天自然卖出几份。
 */
export function walkInSold(shop: Shop, today: string): number {
  if (!shop.openToday || shop.status !== 'open') return 0
  let seed = 0
  const key = `${shop.id}:${today}`
  for (const char of key) seed = (seed * 31 + char.charCodeAt(0)) % 100_000
  const full = packOf(shop)
  const base = Math.round(full * (0.35 + (seed % 50) / 100))
  /** 他累得招呼不过来，客人就少。 */
  return Math.max(1, Math.round(base * (1 - (shop.fatigue ?? 0) * 0.5)))
}

/**
 * 今天有多少"别人"来喝（不是她带来的那些）。
 *
 * 为什么要有：**茶楼的生死不该只系在她一个人身上。**
 * 她不来，铺子照样有人来；她来了，多卖几杯而已。
 * 这一条不这么写，茶楼就成了"她的专属包厢"。
 *
 * @param day - 日期（YYYY-MM-DD）。
 * @param fatigue - 他累不累（累了招呼不过来，客人少）。
 * @returns 今天自然卖出的杯数。
 */
export function walkInCups(day: string, fatigue: number): number {
  /** 用日期做个稳定的伪随机：同一天同一个数，不刷。 */
  let seed = 0
  for (const char of day) seed = (seed * 31 + char.charCodeAt(0)) % 100_000
  const base = 8 + (seed % 13)
  return Math.max(2, Math.round(base * (1 - fatigue * 0.5)))
}
