/**
 * **这世上有的东西。**
 *
 * 2026-11-27 21:07 老板：
 *
 *   "我之前跟你说过的，可以送礼物的事情你忘记了，我需要一个接口从对话框那里
 *    可以送礼物给她，而且这个礼物是这个世界里有的东西，必须一个商品体系。"
 *
 * 他说得对，而且 `docs/经济模型.md` 第五节早就写好了三条规矩：
 *
 * 1. **只给物品，不给钱。** 给了钱，物价和她的劳动一起废掉。
 * 2. **她不能把礼物卖成钱。** 否则就是"用户送粥、她卖粥"套现。
 * 3. **礼物解一时，劳动解长久。**
 *
 * 所以这里只有一张**物**的单子，没有一样是钱。
 *
 * ## 他只有声音，没有身子——东西怎么到得了她手上
 *
 * 这一条想清楚了才好做：他不是一个能拎着东西上楼的人。
 * 所以礼物走**铺子/跑腿的**这条现成的路：
 *
 *   "米铺老陈上楼来，把一袋米搁在门口，说是一位姓赵的托他带的。"
 *
 * 这句话本身就带着关系：**她收到的不是凭空出现的东西，是有人替谁跑了一趟。**
 */

/** 东西落在哪儿。 */
export type GoodsTarget =
  /** 米——直接进她的米袋。 */
  | 'rice'
  /** 柴。 */
  | 'firewood'
  /** 炭。 */
  | 'charcoal'
  /** 灯油。 */
  | 'oil'
  /** 吃的（热的）——进"灶上那锅"，两小时内还是热的。 */
  | 'hot'
  /** 暖——屋里热二十个钟头（跟添一筐炭一个数）。 */
  | 'heat'

/** 一样东西。 */
export interface Goods {
  readonly id: string
  /** 她看见的名字（'一袋米'／'一笼炊饼'）。 */
  readonly name: string
  readonly unit: string
  /** 这东西在世界里值多少文（**他的价不是她的价**，这里只记 World 的价值）。 */
  readonly price: number
  readonly target: GoodsTarget
  /** 进家的数量（`hot` 不用）。 */
  readonly amount?: number
  /** 送到时那句实况。 */
  readonly line: string
  /** 谁替他送来（铺子里的人）。 */
  readonly bearer: string
  /** 这笔钱进哪个铺子的柜上（礼物也要记账，账要守恒）。 */
  readonly shop: string
}

/**
 * **单子短，是因为这城本来就穷。**
 *
 * 加一样东西就要问一句："这城里哪儿买得到？谁送？"
 * 答不上来的，就是我在替世界编。
 */
export const GOODS: readonly Goods[] = [
  {
    id: 'rice',
    name: '一袋米',
    unit: '六碗',
    price: 18,
    target: 'rice',
    amount: 6,
    line: '六碗米倒进米袋，袋口重新扎上。',
    bearer: '米铺老陈',
    shop: 'grain',
  },
  {
    id: 'firewood',
    name: '一捆柴',
    unit: '六把',
    price: 12,
    target: 'firewood',
    amount: 6,
    line: '柴捆搁在灶边，干透了的，敲起来脆。',
    bearer: '米铺老陈',
    shop: 'grain',
  },
  {
    id: 'charcoal',
    name: '一筐炭',
    unit: '一筐',
    price: 15,
    target: 'charcoal',
    amount: 1,
    line: '一筐炭搁在墙角，筐底垫了草。',
    bearer: '米铺老陈',
    shop: 'grain',
  },
  {
    id: 'oil',
    name: '一壶灯油',
    unit: '一壶',
    price: 20,
    target: 'oil',
    amount: 1,
    line: '灯油壶搁在案上，壶嘴用布塞着。',
    bearer: '米铺老陈',
    shop: 'grain',
  },
  {
    id: 'cake',
    name: '一笼炊饼',
    unit: '一笼',
    price: 6,
    target: 'hot',
    line: '炊饼用油纸包着，还烫手，搁在灶沿上。',
    bearer: '街口卖炊饼的老汉',
    shop: 'foodstall',
  },
  {
    id: 'soup',
    name: '一碗热汤',
    unit: '一碗',
    price: 5,
    target: 'hot',
    line: '一碗汤端上来，浮着一层油花，热气直冒。',
    bearer: '街边食摊的老汉',
    shop: 'foodstall',
  },
  {
    id: 'tea',
    name: '一壶热茶',
    unit: '一壶',
    price: 4,
    target: 'hot',
    line: '一壶茶搁在桌上，壶身上还挂着水汽。',
    bearer: '茶楼吴掌柜',
    shop: 'teahouse',
  },
  {
    /**
     * **暖脚炉。**
     *
     * 2026-11-27 21:4x 老板："你给我弄一个暖脚炉的礼物，我要送给她。"
     *
     * 它不是吃的、不是炭——是**一只搁在脚边的铜炉子**。
     * 所以它落在"屋里暖到几时"上（跟添一筐炭同一个数，二十个钟头），
     * 但她看见的是一样东西，不是"温度上升了"。
     */
    id: 'footWarmer',
    name: '一只暖脚炉',
    unit: '一只',
    price: 24,
    target: 'heat',
    line: '铜炉子搁在脚边，盖子上钻着孔，底下的炭透着红光。脚一伸过去，热气就上来了。',
    bearer: '铜器铺的伙计',
    shop: 'goldsmith',
  },
]

/** 按 id 找。 */
export function goodsOf(id: string): Goods | undefined {
  return GOODS.find(row => row.id === id)
}

/** 按名字或 id 找（他自己也会说"送一袋米"）。 */
export function goodsNamed(want: string): Goods | undefined {
  const key = want.trim()
  if (key === '') return undefined
  return GOODS.find(row => row.id === key || row.name === key)
    ?? GOODS.find(row => key.includes(row.name) || row.name.includes(key))
}

/**
 * 单子（给对话框和提示词看的）。
 *
 * @returns 一行一样：`rice=一袋米（六碗，值 18 文）`。
 */
export function goodsCatalogue(): string {
  return GOODS.map(row => `${row.id}=${row.name}（${row.unit}，值 ${row.price} 文）`).join('；')
}
