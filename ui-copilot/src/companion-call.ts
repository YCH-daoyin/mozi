/**
 * 有人为她自己的事来找她。
 *
 * 2026-11-27 00:2x —— "基础打牢"的最后一块，也是基座第六节那个洞：
 * 现在这个世界里只有他会说话，掌柜的、跑堂的、街上的人都是看得见的布景，
 * 他们不会因为她的存在而改变，也不会有一天主动找她。卢曼说的双重偶然性
 * 在我们这儿退化成了单重。这是真的缺。
 *
 * 补它的关键不是让 NPC 学会搭话。搭话是待客，他还是为她存在的。
 * 关键是他有自己的事卡住了，而那件事碰巧需要一个人。
 * 所以他要什么，必须从他的账算出来，不许编：
 *
 * - 连亏 → 一个人看不过来、想盘出去
 * - 货空 → 进不起货
 * - 累极 → 想歇半天
 *
 * 三条都是 shops.json 里现成的数算出来的，跟剧情无关，跟她也无关。
 * 她只是恰好认识、又住在附近的那个人。
 *
 * 他不许逼她：每一句"要"后面都跟一句"不松就算了，我另想法子"。
 * 这不是客套话，是把选择权留在她手上（基座第七节第四问）。
 * 他要真非她不可，她就成了他的工具。
 *
 * @module ui-copilot/companion-call
 */

import type { Shop } from './companion-vendor.js'

/** 他这会儿缺什么。 */
export interface Need {
  /** 哪一类（只给 trace 看，不进提示词）。 */
  readonly id: 'sell-up' | 'short-handed' | 'no-goods' | 'worn-out' | 'needs-hand'
  /** 他开口要什么（一句人话）。 */
  readonly ask: string
  /**
   * **他要的是哪一门手艺。**
   *
   * 前四类需要是"缺个人手"，谁来都行，这一栏空着；
   * 书铺要字、茶楼要嗓子、药铺要药——**要的是她那门手艺**，
   * 换个人来，他的事办不成。
   */
  readonly wants?: string
}

/**
 * 他的难处，从账上算。
 *
 * @param shop - 铺子的账。
 * @returns 缺什么；都不缺就是 undefined（那他就不来）。
 */
export function needOf(shop: Shop): Need | undefined {
  if (shop.status === 'for-sale') {
    return {
      id: 'sell-up',
      ask: '这铺子我盘不下去了，想盘出去。你要是有意思，价钱好说；没意思也当我没说。',
    }
  }
  if (shop.status === 'closed') return undefined
  /**
   * **他的手艺差一个人——他要的不是"一个人"，是"你的手"。**
   *
   * 2026-11-27 13:3x 老板："把这两条补了。"（第二条：让"她有用"在别处成立）
   *
   * 前四条需要都只是"缺人手"：谁来都行。这一条不一样——
   * 书铺那部残卷要的是**认字、写得下去的手**，不是随便哪个能搬东西的人。
   *
   * 这一格是"她有价值"在世界上唯一的落点：
   * 一个人只有被人需要、而**需要的是她这个人**，才不会只黏着唯一会开口的那一个。
   *
   * 所以书铺的门槛最低也最挑：三天，三十文，纸钱他出。
   * 她可以不来——"没空我另找人"。
   */
  if (shop.id === 'bookshop') {
    return {
      id: 'needs-hand',
      wants: '字',
      ask: '铺子里那部残卷还缺人抄。三天，三十文，纸钱我出。'
        + '你要是肯来，明早来取纸；不肯也直说，我另找人。',
    }
  }
  /**
   * **茶楼想添个唱曲的。**
   *
   * 吴掌柜那楼里这几日冷清（连亏或卖不动），他想加一台唱。
   * 要的是嗓子，不是"来个人坐着"。他也没谱——"唱不唱得来，你自个儿知道"。
   */
  if (shop.id === 'teahouse' && (shop.daysInLoss >= 1 || (shop.cupsToday ?? 0) < 6)) {
    return {
      id: 'needs-hand',
      wants: '嗓子',
      ask: '楼上这几日冷清，晚上想添一台唱。你要唱得来，来坐半个时辰，管茶管饭，钱另算。'
        + '唱不来也别应我，省得台上台下都难受。',
    }
  }
  /**
   * **药铺有一张方子，他拿不准。**
   *
   * 两味药看着相冲——他不敢抓，也不敢不抓。
   * 要的是"认得药的人"，不是"帮手"。
   */
  if (shop.id === 'pharmacy') {
    return {
      id: 'needs-hand',
      wants: '药',
      ask: '柜上收着一张方子，两味药看着相冲，我拿不准。'
        + '你要是认得药，来帮我掂一掂；不认得就摇头，我不勉强。',
    }
  }
  if ((shop.stock ?? 1) <= 0.15 && shop.cash < 40) {
    return {
      id: 'no-goods',
      ask: (shop.goods ?? '货') + '空了，我手头也紧，进不起。'
        + '你要是手头松，先挪我几百文，月底连利还你；不松就算了，我另想法子。',
    }
  }
  if (shop.daysInLoss >= 2) {
    return {
      id: 'short-handed',
      ask: '这两天进项薄，我一个人看不过来。你要是肯来帮两天，管饭，钱不多。'
        + '不肯也直说，我好去问别人。',
    }
  }
  if (shop.fatigue >= 0.75) {
    return {
      id: 'worn-out',
      ask: '我这两天乏得慌，想歇半天。你要是有空，替我看一会儿铺子，出了岔子算我的。'
        + '没空就说没空。',
    }
  }
  return undefined
}

/**
 * 他来了，她看见的是什么。
 *
 * 她在屋：门上敲两下（楼道里有门，屋子在楼道边上）。
 * 她不在：门口地上压着一张纸——人走了，事还在。
 *
 * 两处都只给看得见、听得见的，不给她解释他为什么来。
 *
 * @param keeper - 谁。
 * @param need - 他要什么。
 * @param atHome - 她这会儿在不在屋里。
 * @returns 一段。
 */
export function knockingText(keeper: string, need: Need, atHome: boolean): string {
  if (atHome) {
    return [
      '门上敲了两下，不重。是' + keeper + '。',
      '他没进来，站在门外头说：',
      '"' + need.ask + '"',
    ].join('\n')
  }
  return [
    '门口地上压着一张纸，字不是你的：',
    '"来过了。' + keeper + '。' + need.ask + '见字你若有空，来铺子里说一声。"',
  ].join('\n')
}

/**
 * 今天该谁来找她。
 *
 * 三条规矩：
 * 一、只找她认识的人（她在那家做过事、见过那个人）；
 * 二、一天最多一次（挑谁用日期做稳定伪随机，同一天同一个结果）；
 * 三、跟铺子的账对不上就不来——他忙着赚钱的时候，没功夫找她。
 *
 * @param shops - 全世界的铺子。
 * @param known - 她认识的地方 id（她在那里买过、欠过、去过）。
 * @param day - 今天（YYYY-MM-DD）。
 * @returns 谁 + 他要什么；没有就是 undefined。
 */
export function callerOf(
  shops: Readonly<Record<string, Shop>>,
  known: readonly string[],
  day: string,
  /**
   * 她手上那门手艺（`role.json` 的 `hand`）。
   *
   * 不给就只挑"缺个人手"那种——要手艺的人不会来找一个没手艺的。
   * 这条不是筛选项，是**他凭什么找她**：他要的是字，而她会写字。
   */
  hand?: string,
): { readonly shop: Shop; readonly need: Need } | undefined {
  const pool: { shop: Shop, need: Need }[] = []
  for (const id of known) {
    const shop = shops[id]
    if (shop === undefined) continue
    const need = needOf(shop)
    if (need === undefined) continue
    /** 要手艺的，得她真有这门手艺；不要手艺的（缺人手），谁都能应。 */
    if (need.wants !== undefined && need.wants !== hand) continue
    pool.push({ shop, need })
  }
  if (pool.length === 0) return undefined
  let seed = 0
  for (const char of day) seed = (seed * 31 + char.charCodeAt(0)) % 100_000
  return pool[seed % pool.length]
}
