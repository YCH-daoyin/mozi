/**
 * **留意：什么会跳出来。**
 *
 * 2026-11-25 20:29 老板："那种要求几次才能看到店铺开门是很傻的设定。
 * 她留意什么哪些就应该自动在场，这才是对的。不饿了的时候看到饭店也视而不见。"
 *
 * 这句话否掉了 `unlock` 的整个思路。我原来把"看得见"当成一道门，
 * 用"去过几次"来开——那等于说：**走过这条街两趟，你才看得见米铺。**
 * 荒唐。街上的铺子一直在那儿，招牌一直挂着。
 *
 * 但老板后半句才是要害：**不饿的时候，饭店在眼前也视而不见。**
 *
 * ## 所以是两层，不是一个门槛
 *
 * | 层 | 由什么决定 | 例子 |
 * |---|---|---|
 * | **在不在** | 空间（她站在哪儿、走到过哪儿） | 街上永远有米铺 |
 * | **跳不跳出来** | **她当下缺什么** | 饿了，米铺的招牌才"亮" |
 *
 * 这就是吉布森的 affordance：可供性不是环境的属性，是**动物与环境的关系**。
 * 也是海德格尔的"上手"：顺手时不经验到那把锤子，只"钉进去"。
 *
 * ## 一条规矩：只报名字，不报"能解决什么"
 *
 * 写"米铺（能买米）"就是在教她——她当然知道米铺卖米。
 * 所以只让那个名字在她正缺东西的时候出现在眼前，别的不说。
 *
 * @module ui-copilot/companion-notice
 */

import type { DesireKey } from './companion-life.js'

/** 一个地方能应付什么。 */
interface Serves {
  /** 能满足哪几种需要。 */
  readonly desire?: readonly DesireKey[]
  /** 能补哪种东西（屋里的）。 */
  readonly supply?: readonly ('rice' | 'firewood' | 'charcoal' | 'oil' | 'coat')[]
  /** 手里有整银、却没零钱时，这个地方才有意义。 */
  readonly changesMoney?: boolean
}

/**
 * 地方 → 它应付什么。
 *
 * **这一层本该写进 `places.json`**（地方自己知道自己是干什么的），
 * 现在集中放这儿，是因为 19 条数据改动面大；下次动 places 时并进去。
 */
const SERVES: Readonly<Record<string, Serves>> = {
  grain: { desire: ['hunger'], supply: ['rice', 'firewood', 'oil'] },
  market: { desire: ['hunger'], supply: ['firewood'] },
  teahouse: { desire: ['thirst', 'comfort', 'belonging'] },
  bathhouse: { desire: ['cleanliness'] },
  cloth: { supply: ['coat'] },
  goldsmith: { changesMoney: true },
  pawnshop: { changesMoney: true },
  pharmacy: { desire: ['comfort'] },
  clinic: { desire: ['comfort'] },
  temple: { desire: ['comfort'] },
  theatre: { desire: ['curiosity'] },
  bookshop: { desire: ['curiosity'] },
  post: { desire: ['belonging'] },
  ferry: { desire: ['curiosity'] },
}

/** 屋里的东西少到这个份上，就该留意能补它的地方。 */
const SUPPLY_FLOOR: Readonly<Record<'rice' | 'firewood' | 'charcoal' | 'oil' | 'coat', number>> = {
  rice: 3, firewood: 3, charcoal: 1, oil: 1, coat: 1,
}

/** 她此刻的样子（只取判断需要的那几样）。 */
export interface NoticeInput {
  /**
   * 能看见的地方（已经在空间上可及的）。
   *
   * `serves` 由地方自己带（`places.json`）；老盘没有就退回下面那张表。
   */
  readonly places: readonly {
    readonly id: string
    readonly name: string
    readonly serves?: {
      readonly desire?: readonly DesireKey[]
      readonly supply?: readonly ('rice' | 'firewood' | 'charcoal' | 'oil' | 'coat')[]
      readonly changesMoney?: boolean
    }
  }[]
  /** 现在在哪儿（自家屋子的 id 传 'room'）。 */
  readonly here: string
  /** 欲望（饿渴累……）。 */
  readonly desires: Readonly<Partial<Record<DesireKey, number>>>
  /** 屋里的东西。 */
  readonly stock: Readonly<Record<'rice' | 'firewood' | 'charcoal' | 'oil', number>> & {
    readonly coat?: number
  }
  /** 身上的钱。 */
  readonly purse: { readonly silver: number; readonly coins: number }
  /** 每种欲望的阈值（`DESIRES[k].threshold`）。 */
  readonly thresholds: Readonly<Partial<Record<DesireKey, number>>>
}

/**
 * **这一会儿会跳出来的是哪几个地方。**
 *
 * 判断只有一条：**她缺什么，就去留意能补它的地方。**
 * 不缺的时候，一个都不报——饭店在眼前也视而不见。
 *
 * @param input - 她的样子与周围的地方。
 * @returns 会跳出来的地方（最多四个，按"缺得凶"排序）。
 */
export function noticedOf(input: NoticeInput): { id: string; name: string }[] {
  const scored: { id: string; name: string; score: number }[] = []

  for (const place of input.places) {
    if (place.id === input.here || place.id === 'room') continue
    /**
     * **先问地方自己，再退到老表。**
     *
     * 老表留着只为兼容：`places.json` 里没有 `serves` 的老盘（比如测试夹具）
     * 仍能跑。新盘一律以地方自带的为准——**一个事实只有一个主人。**
     */
    const serves = place.serves ?? SERVES[place.id]
    if (serves === undefined) continue
    let score = 0

    /** 一、某一头欲望过线（用八五成，别等到"忍不住"才跳出来）。 */
    for (const key of serves.desire ?? []) {
      const value = input.desires[key] ?? 0
      const threshold = input.thresholds[key] ?? 0.7
      if (value >= threshold * 0.85) score = Math.max(score, value / Math.max(0.01, threshold))
    }

    /** 二、屋里某样快没了，而这个地方能补。 */
    for (const key of serves.supply ?? []) {
      const have = key === 'coat' ? (input.stock.coat ?? 0) : (input.stock[key] ?? 0)
      if (have < (SUPPLY_FLOOR[key] ?? 1)) score = Math.max(score, 1.1)
    }

    /** 三、手里有整银、却没有零钱——这时候金银铺才"亮"起来。 */
    if (serves.changesMoney === true && input.purse.silver > 0 && input.purse.coins < 20) {
      score = Math.max(score, 1.2)
    }

    if (score > 0) scored.push({ id: place.id, name: place.name, score })
  }

  return scored
    .sort((left, right) => right.score - left.score)
    .slice(0, 4)
    .map(row => ({ id: row.id, name: row.name }))
}

/**
 * 把留意到的地方说成一句。
 *
 * **只报名字，不报"能买米"。** 那个她当然知道。
 * 说清了就成了指路，而指路是平台在替她打算盘。
 *
 * @param noticed - 会跳出来的地方。
 * @returns 一句话；一个都没有就空串（这时候她眼前什么都不跳，是正常的）。
 */
export function noticedLine(noticed: readonly { readonly name: string }[]): string {
  if (noticed.length === 0) return ''
  return `【这会儿你留意的】${noticed.map(row => row.name).join('、')}。`
}
