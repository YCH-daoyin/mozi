/**
 * 位置：**世界不等她，她也不等世界。**
 *
 * 在这之前，我们的世界是"围着她转的"：她要什么就有什么，她一开口就有人应。
 * 场所和位置要改的就是这件事——不是加一个好看的字段，是让"她在这儿"变成
 * **别人也读得到的同一个事实**。
 *
 * 三条硬规矩：
 *
 * 一、**同一时刻只有一个位置**。不能既在茶馆又在屋里，那是分身。
 * 二、**位置是共享的**。存在世界那一份里，别人问"她在哪"读到的是同一行字，
 *    不是一个各有各的想象。
 * 三、**时间是真的**。说去两小时，就真走两小时；压缩时间等于让她自己编经历。
 *
 * @module ui-copilot/companion-place
 */

import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import type { Progress } from './companion-unlock.js'
import { isMarketDay, termOnDay } from './companion-season.js'

/** 一个地方。 */
export interface Place {
  readonly id: string
  readonly name: string
  /** 一句话说清是什么样的地方（她要能想象自己在里面干什么）。 */
  readonly note: string
  /** 公共场所：别人也可能在这儿，因此**可能被遇上**。 */
  readonly public: boolean
  /**
   * 看地方的人：名字 + 一句脾气。
   *
   * 为什么要有人：没有掌柜的茶馆是空的，"公共场所"就成了一个坐标而已。
   * 一个守着地方的人，才让那里有规矩、有摩擦、有"她得掂量着说话"。
   */
  readonly keeper?: string
  /**
   * 这地方的两三条规矩。
   *
   * **"不能"比"能"更重要**：楼里不许出声，茶馆要先付钱，市集价钱靠嘴谈。
   * 有规矩她才需要选——安静看书的代价是没茶喝，喝茶的代价是没工夫翻书。
   */
  readonly rules?: readonly string[]
  /**
   * 在这儿能不能干活（带桌子、有光、能摊开东西）。
   *
   * 不是"能不能上网"的开关，是**身体在什么地方**：人在茶馆，手边没有那张书桌，
   * 查一句、记一行可以，坐一下午翻资料不行。
   */
  readonly hands?: 'full' | 'pocket'
  /**
   * 在这个地方，多久会想起来看一眼手机（分钟）。
   *
   * 不是"响应时间设置"，是**那个地方对她注意力的占用**：
   * 在藏书楼翻进去了就是半小时，在茶馆人声嘈杂反倒常摸出来看一眼。
   * `0` / 不设 = 不限（自己屋里）。
   */
  readonly glance?: number
  /**
   * 开门到关门的钟点（[开门, 关门)，24 小时制）。
   *
   * 为什么要有：**世界得会不配合人**。她想找个热锅现炒的地方坐一坐，
   * 可市集过午就散了——那才是真的。没有这一条，她几点去都热闹，
   * 那这世界就是围着她转的。
   */
  readonly hours?: readonly [number, number]
  /**
   * **这个世界是一层层长出来的。**
   *
   * 没有这一条时：茶楼、书铺、渡口一开始就全在，她一步跨到茶馆，
   * 世界就成了传送门。现在要"先听说、再看见、最后才进得去"。
   */
  readonly unlock?: { readonly visits?: Readonly<Record<string, number>>; readonly heard?: readonly string[] }
  /** 第几层（世界一层层展开，L0 = 自己的屋子）。 */
  readonly layer?: number
  /**
   * **在这儿能做什么。**
   *
   * 不是菜单，是"她在这儿能干的事"——做饭、解手、洗澡、买米、问诊。
   * 一个地方的价值不在名字，在**它能解决她身上的哪一样难受**。
   */
  readonly does?: readonly string[]
  /**
   * **这地方摆成什么样。**
   *
   * 2026-11-26 16:05 老板："到了一个地方，首先要通过她的眼睛发现这个地方的场景布局，
   * 是发现，所以这个场景布局是前提存在……包括几张桌子，如何布局，
   * 这些场景描述一定要跟游戏里的一样严谨。"
   *
   * 所以不是"一楼堂里热闹"这种概括，是**数得出来的东西**：
   * 八张方桌怎么摆、六级台阶、四间雅间、柜台在哪只手边。
   * 她抬眼就看得见，不需要谁告诉她——但得有人在数据里写下来。
   */
  readonly layout?: string
  /**
   * **这地方有谁。**
   *
   * 只写"看得见的"：谁、什么样子、正在做什么。不写性格，不写他会说什么——
   * 那是她自己去碰才知道的。
   */
  readonly folk?: ReadonlyArray<{
    readonly name: string
    readonly look?: string
    readonly doing?: string
    /**
     * **他自己的日子。**
     *
     * 2026-11-26 用基座做 code review 查出来的：这十六个人全是布景——
     * 判据是"有没有它自己为之操心的事"。吴掌柜只在她搭话时拨算盘，
     * 那就不是共此在（Mitdasein），是"开铺子的该怎么待客"这个常人的化身。
     *
     * `own` 是他的操心：赔过一家、儿子不回来、女儿要出嫁、咳疾没吃自己开的方子。
     * **有了这一条，他才不是为她而存在的。**
     */
    readonly own?: string
    /**
     * **他一天里什么时候在哪儿、在做什么。**
     *
     * 2026-11-26 22:14 —— "世界有人"的最小实现（外部实践：星露谷给每个 NPC 一张表，
     * RimWorld 是 24 小时日程网格）。**全规则、零模型调用。**
     *
     * 写法：`{ from, to, doing }`，按小时。没写就是一直在（`doing` 那句）。
     * 这么做的好处：她会反复回到同一家铺子，**静态的一句话第二次就穿帮**；
     * 而"他在动"本身会自动生出痕迹（半杯茶、空凳子、里间的灯）。
     */
    readonly schedule?: ReadonlyArray<{
      readonly from: number
      readonly to: number
      readonly doing: string
      /**
       * **他做完这段，留下什么。**
       *
       * 2026-11-26 22:18 —— "人可以不动，不能不留痕"（外部实践：
       * No Man's Sky / Starfield 被批"空"，共同点是世界没有状态；
       * Randy Smith, GDC 2016 说要"把环境状态做成系统，不是布景"）。
       *
       * 痕迹是**日程的副产品**：他 13 点打盹，柜台上就有一道胳膊肘的印子。
       * 她走进来，他不一定在，**但他在过**。
       */
      readonly leaves?: string
    }>
  }>
  /**
   * **她开口问，能问出来的一句实话。**
   *
   * 2026-11-26 16:05 老板："她出门之后遇到第一个人，难道没有好奇来问（这是哪里？都住着什么人）"
   *
   * 有：但那得有人答。这一段就是"答"——一句这地方的人会说、
   * 而且是真的的话（米价、池子几点没热水、换钱该去哪）。
   *
   * 不写成长段对白：她问什么由她自己定，对方只给一句。
   */
  readonly talk?: string
  /**
   * **这地方应付什么。**
   *
   * 2026-11-26：从 `companion-notice.ts` 的 `SERVES` 表搬过来的——
   * 那张表的注释自己就写着"这一层本该写进 places.json，现在集中放这儿，
   * 是因为改动面大"。结果是：改一个地方的作用要动代码，
   * 而她看见的地方和平台认定的作用可能悄悄不一致（又一个"两个主人"）。
   *
   * 现在地方自己带着：饿的时候什么会亮、缺什么补什么、能不能换钱。
   */
  readonly serves?: {
    readonly desire?: readonly string[]
    readonly supply?: readonly ('rice' | 'firewood' | 'charcoal' | 'oil' | 'coat')[]
    readonly changesMoney?: boolean
  }
}

/** 谁此刻在哪儿。 */
export interface Presence {
  /** 在哪个地方。 */
  readonly place: string
  /**
   * **几点才真的动身。**
   *
   * 有它、而且还没到点的那些分钟里，她仍然算在 `from`（也就是还在屋里）：
   * 说了"我出去一趟"，不等于人已经不在——中间有收拾东西、搭外衫的那几分钟。
   * 这段时间他还能拦她一句，她也有机会改主意（改主意走的是同一条 `go_out`）。
   */
  readonly departAt?: number
  /** 什么时候到的。 */
  readonly since: number
  /** 为什么去（她自己说的一句话，平台不改写）。 */
  readonly why: string
  /** 打算待到什么时候；0 = 没定，看着办。 */
  readonly until: number
  /** 从哪儿走的（回来时要用）。 */
  readonly from: string
  /**
   * **这会儿正在路上。**
   *
   * 老板 2026-12-13 23:44："所有 agent 出来干活的动作，最好能在 web 上体现出来，
   * 比如去打水的路上能被看到……路太简陋了，agent 在路上遇到的可能性后面要变成现实性。"
   *
   * 以前 `departAt`（几点动身）和 `since`（几点到）是同一个点——**出门是瞬移**。
   * 现在中间空出一段路：这段时间她既不在家、也不在目的地，
   * **在从 from 走到 place 的那条路上**。地图像按这个时间窗插值，就能看见她走。
   */
  readonly travelMs?: number
}

/** 她的屋子：不是公共场所，别人进不来。 */
export const HOME_PLACE = 'room'

/**
 * 动作表里 `where: ['home']` 说的是**她自己的屋子**；地点表里的 id 是 `HOME_PLACE`（'room'）。
 * 不换，`places.find(row => row.id === 'home')` 永远找不到 → 倒在外面的人"走回家吃"的分支直接报错。
 */
export const placeIdOf = (where: string): string => (where === 'home' ? HOME_PLACE : where)

/**
 * **一开始就有的那一整个世界。**
 *
 * 不是"三个能去的地方"：门外一级台阶、楼道、水房、门厅、街，
 * 再往前米铺、菜市、茶楼、澡堂、当铺、钱庄……一直到城外渡口。
 *
 * 为什么一次性全建出来：**世界本来就长在那儿，是因为她还没走到，所以看不见**
 * （`unlock` 管的就是这件事）。要是等"她该看到了"再一个一个变出来，
 * 那不是世界，那是布景。
 *
 * 她第一眼只看得到屋里——门外那片白会自己慢慢淡。
 */
/**
 * 八个人的私宅骨架。
 *
 * 为什么不写进 `seedPlaces()` 的字面量里：那一段本来就长，
 * 再加八条就看不见世界的主干（街、铺、场子）了。
 * 单独一块，改谁家有什么，一眼能找到。
 */
const HOME_PLACES: readonly Place[] = [
  { id: "home-huangrong",  name: "黄蓉的屋",       note: "靠窗一张榻，灶在门口。",   public: false, rules: ["这是黄蓉的屋，进门先问一声"], hands: "pocket", glance: 0, layer: 0, does: ["坐", "翻书", "照镜子", "做饭"] },
  { id: "home-ouyangke",   name: "欧阳克的屋",     note: "收拾得过分整齐。",         public: false, rules: ["这是欧阳克的屋，进门先问一声"], hands: "pocket", glance: 0, layer: 0, does: ["坐", "照镜子", "喝酒"] },
  { id: "home-lishishi",   name: "李师师的屋",     note: "香气总散不掉。",           public: false, rules: ["这是李师师的屋，进门先问一声"], hands: "pocket", glance: 0, layer: 0, does: ["坐", "梳头", "照镜子"] },
  { id: "home-daji",       name: "妲己的屋",       note: "几乎没什么东西。",         public: false, rules: ["这是妲己的屋，进门先问一声"], hands: "pocket", glance: 0, layer: 0, does: ["坐", "发呆", "照镜子"] },
  { id: "home-wangyuyan",  name: "王语嫣的屋",     note: "四面都是书。",             public: false, rules: ["这是王语嫣的屋，进门先问一声"], hands: "pocket", glance: 0, layer: 0, does: ["坐", "看书", "抄书"] },
  { id: "home-yangyuhuan", name: "杨玉环的屋",     note: "窗纸新糊过，光是软的。",   public: false, rules: ["这是杨玉环的屋，进门先问一声"], hands: "pocket", glance: 0, layer: 0, does: ["坐", "照镜子", "背戏"] },
  { id: "home-jinxiangyu", name: "金镶玉的屋",     note: "门帘一掀就是热水摊。",     public: false, rules: ["这是金镶玉的屋，进门先问一声"], hands: "pocket", glance: 0, layer: 0, does: ["坐", "算账", "烧水"] },
  { id: "home-aruo",       name: "阿箬的屋",       note: "药味散不掉。",             public: false, rules: ["这是阿箬的屋，进门先问一声"], hands: "pocket", glance: 0, layer: 0, does: ["坐", "碾药", "写方子"] },
]

/**
 * **哪间屋是谁的**（2026-11-29）。
 *
 * 为什么要这张表：她"在家"时 presence 记的是 `room`（家这个抽象位置），
 * 不记具体哪间屋。老板进了 `home-huangrong`，得知道这对应名册上的"黄蓉"。
 *
 * 为什么不把 presence 直接改成 `home-huangrong`：`HOME_PLACE === 'room'`
 * 这个判断散落在几十处（回家、算在家时长、睡觉、做饭的前置条件……），
 * 动它等于把整套"家"的语义推倒重来。**加一张表，比改一处语义安全得多。**
 */
export const HOME_OWNER: Readonly<Record<string, string>> = {
  'home-huangrong': '黄蓉',
  'home-ouyangke': '欧阳克',
  'home-lishishi': '李师师',
  'home-daji': '妲己',
  'home-wangyuyan': '王语嫣',
  'home-yangyuhuan': '杨玉环',
  'home-jinxiangyu': '金镶玉',
  'home-aruo': '阿箬',
}

/**
 * `HOME_OWNER` 的反查：谁 → 哪间屋。
 *
 * 为什么两份都留：写的时候按"屋 → 人"查（`HOME_OWNER[place]`），
 * 算"她在哪儿"的时候按"人 → 屋"查（`OWNER_HOME[who]`）。一份表两头查，读起来别扭。
 */
export const OWNER_HOME: Readonly<Record<string, string>> = Object.fromEntries(
  Object.entries(HOME_OWNER).map(([home, who]) => [who, home]),
)

export function seedPlaces(): Place[] {
  return [
    {
      id: HOME_PLACE,
      name: "自己的屋子",
      note: "一张床、一个灶、一只水缸、一个便桶、一只浴桶。米缸在灶边。",
      public: false,
      /**
       * **水要去井台打**（2026-11-27 19:0x）。
       *
       * 原来只写"水要自己去打"——她抬头看见这句话，只知道有那么一件事，
       * 不知道往哪儿走。她旧日记里还留着"水房"（楼道尽头），
       * 而现在井台在楼后院子里。**一个事实两个地方，她就会白跑一趟。**
       */
      rules: ["水要自己去井台打", "柴要自己买"],
      hands: "full",
      glance: 0,
      layer: 0,
      does: ["做饭", "喝水", "解手", "洗澡", "洗衣", "睡觉", "照镜子", "看那块砖", "翻书"],
    },
    /**
     * **八个人的私宅**（2026-11-29）。
     *
     * 病：`HOME_PLACE` 是所有人共用的一个 `room`——八个人 presence 全是 `place=room`，
     * 界面上却只有一间"自己的屋子"。老板点进去，分不清进的是谁的屋，
     * 也**没法验证"进屋说话"**（屋里八个人，谁该应？）。
     *
     * 所以给每人一间**有名字的屋**。屋里什么样写在 `packs/world-places.json`，
     * 这里只给骨架（叫什么、开不开、什么规矩）。
     *
     * **她们在家时 presence 仍然是 `room`**——`room` 是"家"这个抽象位置，
     * 不是"这间具体的屋"。映射在 `/copilot/world/room/say` 那边做：
     * 老板进了 `home-黄蓉` 的屋，而黄蓉在家 → 她听得见。
     * 不改 `HOME_PLACE` 的语义，因为"在家"这个判断散落在几十处地方。
     */
    ...HOME_PLACES,
    {
      id: "corridor",
      name: "楼道",
      /**
       * **推开门就是楼道，不是一片白。**
       *
       * 2026-11-25 20:34 老板："门外只有白这个当初的设定不 ok，该扔了。"
       *
       * 原先门外是一级台阶加一片白——那是个"虚拟世界"的隐喻，
       * 而且它把这个地方变成了**抽象的**：白里什么都没有，她只能退回来。
       *
       * 现在门外是老楼楼道：铁梯、撕剩的纸、摸上去凉的铁栏、硬得不像土的地。
       * **具体的陌生比抽象的白更吓人**——一个北宋女子认得出"院子"，认不出这个。
       *
       * **水房从这里分出去了（2026-11-27 19:0x）。**
       *
       * 原来打着"顺路"的算盘把水房并进楼道尽头：一个拎着空桶下楼的人，
       * 走到尽头就看见石槽。可楼道的规矩是"**楼道里没人应声**"——
       * 于是她打水永远是一个人，水一点社会关系都不产生。
       *
       * 井台是公共场所，在楼后院子里（见 `well`）。**打水这件事从此要见人。**
       */
      note: "推开门就是楼道。一道铁梯往下拐，墙上糊着撕剩的纸，印着你不认得的字；铁栏摸着凉，脚底是硬得不像土的东西。往下几级有块亮着的牌子，再往下一拐，通往楼后那片院子。",
      public: false,
      hands: "pocket",
      glance: 5,
      layer: 2,
      rules: ["楼道里没人应声"],
      does: ["洗手", "下楼", "站在门口看"],
    },
    {
      /**
       * **井台：这城里的水在这里，人也在这里。**
       *
       * 2026-11-27 19:0x 老板："需要设定一个非常爱跟人打交道的人……
       * 最稀缺的除了粮食就是水啊。"
       *
       * 三条为什么是它：
       *
       * 一、**水搬不动**。一桶六瓢、缸十二瓢，满缸要跑两趟——
       *    它是唯一一样"每天都得占掉她一段完整时间"的东西，比粮食狠。
       * 二、**井是公共的**。粮食买回家就归她；水得在同一个地方、跟别人一起打。
       *    Ostrom 那套公共池塘（监督、分级制裁、冲突解决）写的就是水和渔场——
       *    **井是这套理论的老家。**
       * 三、**它不用花钱、不用理由就能待着**（Oldenburg 的"第三场所"）：
       *    茶楼要钱、楼道没人、街上的人不看人。原来她们没有一处可以随便站着。
       *
       * 所以这一格不是"加一个打水点"，是**给她们一个每天都会碰上的地方**。
       */
      id: 'well',
      name: '井台',
      note: '楼后一小片院子，青石铺地，中间一口井。井沿被井绳磨出几道深槽，槽里积着黑泥。墙根一只石槽，水浑着，边上搁着两只没人认领的桶。日头好的时候，院里总有人。',
      public: true,
      /**
       * **规矩只有三条，而且都是能被违反的那一种。**
       *
       * 没有"谁坏了规矩"的余地，规矩就只是墙上的字。
       * 这三条里每一条都有人会犯：插队、洗衣裳把水弄浑、占着井绳不走。
       */
      rules: ['先来后到，桶排在后头', '井边不许洗衣裳——水会浑', '打满了就走，别占着井绳'],
      hands: 'full',
      glance: 5,
      hours: [5, 21],
      layer: 3,
      unlock: { visits: { corridor: 1 } },
      does: ['打水', '排队等水', '跟人搭话', '看井绳'],
    },
    {
      id: "lobby",
      name: "楼门厅",
      note: "一排信箱，一个伞架，墙上嵌着块铜牌。",
      public: true,
      hands: "pocket",
      glance: 5,
      layer: 3,
      unlock: { visits: { corridor: 1 } },
      does: ["看信箱", "看铜牌"],
    },
    {
      id: "street",
      name: "街",
      note: "对面有窗，有灯，有人影走过去，看不见脸。街两头各有一截路。",
      public: true,
      rules: ["街上的人不看人"],
      hands: "pocket",
      glance: 8,
      layer: 4,
      unlock: { visits: { lobby: 1 } },
      does: ["走一走", "看橱窗", "问路", "躲雨"],
    },
    {
      id: "grain",
      name: "米铺",
      note: "米袋子靠着墙，称在柜上，地上落着一层糠。",
      public: true,
      keeper: "米铺老陈",
      rules: ["赊账要记账"],
      hands: "pocket",
      glance: 6,
      hours: [7, 18],
      layer: 5,
      unlock: { visits: { street: 1 } },
      does: ["买米", "买面", "买油盐", "买柴（十二文六把）"],
    },
    {
      id: "market",
      name: "菜市",
      note: "清早最热闹，过午就收摊，地上剩菜叶和草绳。",
      public: true,
      keeper: "管事的叫周七，谁的摊子在哪、什么价、谁跟谁有旧账，他心里一本账；找他办事得先递话",
      rules: ["过午就散"],
      hands: "pocket",
      glance: 6,
      hours: [5, 12],
      layer: 5,
      unlock: { visits: { street: 1 } },
      does: ["买菜", "买肉", "听人吆喝", "买柴（十二文六把）"],
    },
    {
      id: "teahouse",
      name: "茶楼",
      note: "一楼堂里热闹，二楼雅间安静，柜台后有个掌柜。",
      public: true,
      keeper: "吴掌柜",
      rules: ["茶钱先付", "二楼说话轻"],
      hands: "pocket",
      glance: 10,
      hours: [9, 21],
      layer: 5,
      unlock: { visits: { street: 1 } },
      does: ["喝茶", "听书", "歇脚", "打听事"],
    },
    {
      id: "bathhouse",
      name: "澡堂",
      note: "门口挂着布帘，里头热气腾腾，有人搓背。",
      public: true,
      keeper: "澡堂孙嫂",
      rules: ["先付后洗", "男女分时"],
      hands: "pocket",
      glance: 10,
      hours: [10, 22],
      layer: 5,
      unlock: { visits: { street: 1 } },
      does: ["洗澡", "搓背", "剪指甲"],
    },
    {
      /**
       * **街口那个卖炊饼的摊子。**
       *
       * 2026-11-26 22:01 —— 她饿了一天要在 22 点去寻口热的，
       * 而摊子 21 点就收了。**这一趟她会扑空，那是世界该有的样子。**
       *
       * 但 `seedPlaces()` 里原来没有这一条，于是 `openAt` 找不到地方、
       * 一律当成"开着"——她会以为摊子还在。
       */
      id: "foodstall",
      name: "街边食摊",
      note: "街口支着个棚子，一口大锅冒着白气，蒸笼摞了三层。",
      public: true,
      keeper: "卖炊饼的老汉",
      rules: ["先付钱再拿饼"],
      hands: "pocket",
      glance: 4,
      hours: [6, 21],
      layer: 5,
      unlock: { visits: { street: 1 } },
      does: ["买个炊饼", "喝碗热汤", "坐下吃", "跟人搭话"],
    },
    {
      id: "bookshop",
      name: "书铺",
      note: "书堆到地上，老板常忘了收钱。",
      public: true,
      keeper: "书铺老板",
      rules: ["翻旧了要买"],
      hands: "pocket",
      glance: 15,
      hours: [10, 19],
      layer: 5,
      unlock: { visits: { street: 1 } },
      does: ["翻书", "买书", "抄一段"],
    },
    {
      id: "cloth",
      name: "布庄",
      note: "一匹匹布立在架上，裁缝在里间歇着。",
      public: true,
      keeper: "布庄裁缝",
      rules: ["量好了不退"],
      hands: "pocket",
      glance: 10,
      hours: [9, 18],
      layer: 5,
      unlock: { visits: { street: 1 } },
      does: ["买布", "改衣", "补衣"],
    },
    {
      id: "pharmacy",
      name: "药铺",
      note: "药味冲，柜台上砚台里泡着笔。",
      public: true,
      keeper: "药铺先生",
      rules: ["看方子要钱"],
      hands: "pocket",
      glance: 10,
      hours: [8, 18],
      layer: 5,
      unlock: { visits: { street: 1 } },
      does: ["抓药", "问症"],
    },
    {
      id: "clinic",
      name: "医馆",
      note: "白布帘子，一张脉枕，墙上挂着针袋。",
      public: true,
      keeper: "医馆老大夫",
      rules: ["先诊后付"],
      hands: "pocket",
      glance: 10,
      hours: [9, 17],
      layer: 5,
      unlock: { visits: { street: 1 } },
      does: ["看诊", "针灸"],
    },
    {
      id: "pawnshop",
      name: "当铺",
      note: "高柜台，朝奉往下看人。这儿收的是当物，不是银子——要换钱得去金银铺。",
      public: true,
      keeper: "当铺朝奉",
      rules: ["当价由他说", "来源要问清"],
      hands: "pocket",
      glance: 10,
      hours: [9, 17],
      layer: 5,
      unlock: { visits: { street: 1 } },
      does: ["当东西", "赎东西"],
    },
    {
      /**
       * **金银铺，不是钱庄。**
       *
       * 2026-11-25 出去看了一圈才知道：北宋市面走铜钱，白银不是流通货币，
       * 是贮藏、赏赐、发饷用的。拿银子买东西，得先去**金银铺**（金银交引铺）称过、铰开、换成钱。
       * 《夷坚志》里秦楚材拿一锭银去酒店，就是先跑金银铺，还因银"有些异常"被拒兑。
       *
       * 而"钱庄""汇通四方"是明清山西票号的样子，晚了四五百年——
       * 一个北宋人走进"钱庄"，等于走进她四百多年后的铺子。
       */
      id: "goldsmith",
      name: "金银铺",
      note: "柜台上一杆戥子、一块试金石。墙上钉着当日银钱比价的木牌，数字用墨改过又改。柜下压着一把铰银子的剪子。",
      public: true,
      keeper: "姓崔，四十上下，眼毒：看银子先看人，看人先看你手上有没有茧",
      rules: ["银子要称过才作数", "成色不好要折价", "短陌按街市算，不按官陌"],
      hands: "pocket",
      glance: 10,
      hours: [9, 17],
      layer: 5,
      unlock: { visits: { street: 1 } },
      does: ["铰银子", "换铜钱", "看价牌"],
    },
    {
      id: "post",
      name: "邮局",
      note: "绿漆柜台，一格一格的木格子，里头塞着信。",
      public: true,
      keeper: "邮局老周",
      rules: ["信要写清收信人"],
      hands: "pocket",
      glance: 10,
      hours: [8, 18],
      layer: 5,
      unlock: { visits: { street: 1 } },
      does: ["寄信", "取信", "买邮票"],
    },
    {
      id: "temple",
      name: "庙",
      note: "香灰很厚，殿里暗，有人跪在蒲团上不起来。",
      public: true,
      rules: ["殿里不许高声"],
      hands: "pocket",
      glance: 15,
      hours: [6, 20],
      layer: 5,
      unlock: { visits: { street: 1 } },
      does: ["上香", "坐着", "听钟"],
    },
    {
      id: "theatre",
      name: "戏园",
      note: "有戏的时候人挤到门口，没戏的时候空得能听见风。",
      public: true,
      rules: ["开场不等人"],
      hands: "pocket",
      glance: 20,
      hours: [18, 23],
      layer: 5,
      unlock: { visits: { street: 1 } },
      does: ["听戏", "看海报"],
    },
    {
      id: "ferry",
      name: "城外渡口",
      note: "河，船，白雾。船上有灯，岸上没有。",
      public: true,
      rules: ["船不等回头客"],
      hands: "pocket",
      glance: 20,
      layer: 6,
      unlock: { visits: { street: 3 }, heard: ["渡口"] },
      does: ["坐船", "等船", "看河", "拾柴（两把）"],
    },
  ]
}

const worldDir = (root: string): string => join(root, 'world')
export const placesFile = (root: string): string => join(worldDir(root), 'places.json')
export const presenceFile = (root: string): string => join(worldDir(root), 'presence.json')

const readJson = async <T>(file: string, fallback: T): Promise<T> => {
  try {
    return JSON.parse(await readFile(file, 'utf8')) as T
  } catch {
    return fallback
  }
}

const writeJson = async (file: string, value: unknown): Promise<void> => {
  await mkdir(dirname(file), { recursive: true })
  const temp = `${file}.${process.pid}.tmp`
  await writeFile(temp, JSON.stringify(value, null, 2), 'utf8')
  await rename(temp, file)
}

/** 读场所表（空就当没建过）。 */
export async function readPlaces(root: string): Promise<Place[]> {
  const rows = await readJson<Place[]>(placesFile(root), [])
  return Array.isArray(rows) ? rows.filter(row => row !== null && typeof row.id === 'string') : []
}

/**
 * 建一次场所表；已经有了就**只补缺，不覆盖**。
 *
 * 为什么要补：`keeper` / `rules` / `hands` 是后来才加的字段。
 * 老账本里没有它们，人进去就是一间空房子；但直接重写又会把她自己改过的地方抹掉。
 * 折中就是这一条：**已有的一个字不动，缺的按出厂补上**。
 * @param root - 陪伴型根目录。
 * @returns 补完之后的场所表。
 */
/**
 * 读"场景细节"：布局、在场的人、这儿能问出来的一句。
 *
 * 找不到就返回空表——**没有布局也能跑**，只是她会只拿到一句概括。
 * @returns id → { layout, folk, talk }。
 */
async function loadPlaceDetail(): Promise<Record<string, { layout?: string; folk?: Place['folk']; talk?: string; serves?: Place['serves'] }>> {
  const base = dirname(fileURLToPath(import.meta.url))
  const candidates = [
    join(base, '..', 'packs', 'world-places.json'),
    join(base, '..', '..', 'packs', 'world-places.json'),
  ]
  for (const file of candidates) {
    try {
      const raw = JSON.parse(await readFile(file, 'utf8')) as Record<string, { layout?: string; folk?: Place['folk']; talk?: string; serves?: Place['serves'] }>
      if (raw !== null && typeof raw === 'object') return raw
    } catch { continue }
  }
  return {}
}

export async function seedPlacesIfEmpty(root: string): Promise<Place[]> {
  const rows = await readPlaces(root)
  const detailFirst = await loadPlaceDetail()
  /**
   * **新世界第一次建的时候，也得吃"场景细节"。**
   *
   * 2026-11-26 22:14 踩的：`loadPlaceDetail()`（布局、在场的人、时段表、能问出来的话）
   * 只在"已有数据补字段"那条路上用；**第一次建世界时直接 `seedPlaces()`，
   * 一个字都没吃进来**。于是新世界里没有人、没有布局——
   * 而老世界是补上去的，两边长得不一样。
   */
  const withDetail = (rows0: readonly Place[]): Place[] => rows0.map(row => {
    const extra = detailFirst[row.id]
    if (extra === undefined) return row
    const merged = { ...row } as Record<string, unknown>
    for (const key of ['layout', 'folk', 'talk', 'serves'] as const) {
      if (merged[key] === undefined && extra[key] !== undefined) merged[key] = extra[key]
    }
    return merged as unknown as Place
  })
  if (rows.length === 0) {
    const seeded = withDetail(seedPlaces())
    await writeJson(placesFile(root), seeded)
    return seeded
  }
  const seeded = seedPlaces()
  /**
   * **场景细节单独一份**（`packs/world-places.json`）。
   *
   * 为什么不塞进 `seedPlaces()`：那段是"世界长什么样"的骨架（名称、开放时间、
   * 规矩），而布局和人是要**照着写出来的**（八张方桌怎么摆、六级台阶），
   * 两者的修改节奏不一样。放一份独立的，改场景不用动代码。
   */
  const detail = await loadPlaceDetail()
  let changed = false
  const next = rows.map(row => {
    const fresh = seeded.find(item => item.id === row.id)
    const extra = detail[row.id]
    const base = fresh ?? row
    const merged = { ...row } as Record<string, unknown>
    if (fresh !== undefined) {
      for (const key of ['keeper', 'rules', 'hands', 'glance', 'hours'] as const) {
        if (merged[key] === undefined && fresh[key] !== undefined) {
          merged[key] = fresh[key]
          changed = true
        }
      }
      /**
       * **地方上新添的那几样（`does`），老世界也要补上**（2026-12-17）。
       * 米铺/菜市加了"买柴"、渡口加了"拾柴"——已有 places.json 里那几条不会自己长出来。
       * 只往里加缺的，不删不改原有那几行。
       */
      if (Array.isArray(fresh.does)) {
        const have = Array.isArray(merged.does) ? merged.does as string[] : []
        const add = fresh.does.filter(one => !have.includes(one))
        if (add.length > 0) {
          merged.does = [...have, ...add]
          changed = true
        }
      }
    }
    if (extra !== undefined) {
      for (const key of ['layout', 'folk', 'talk'] as const) {
        if (merged[key] === undefined && extra[key] !== undefined) {
          merged[key] = extra[key]
          changed = true
        }
      }
    }
    void base
    return merged as unknown as Place
  })
  if (changed) await writeJson(placesFile(root), next)
  /**
   * **世界后来长出来的地方，要补进已经存在的那张表。**
   *
   * 2026-11-27 19:0x 加井台时踩到的：上面这一段只给"已有地方补字段"，
   * 不认**新地方**——真数据里 `places.json` 早就建好了，井台永远进不去，
   * 她会对着"缸空了"干坐着，因为世界里没有可以打水的地方。
   *
   * 为什么不覆盖整张表：她可能改过某些字段（世界是她住的地方，不是我的配置）。
   * 所以只**追加缺的那几处**，一个字不动已有的。
   */
  const known = new Set(next.map(row => row.id))
  const missing = withDetail(seedPlaces().filter(row => !known.has(row.id)))
  if (missing.length > 0) {
    const merged = [...next, ...missing]
    await writeJson(placesFile(root), merged)
    return merged
  }
  return next
}

/** 读所有人的位置（坏了当空）。 */
export async function readPresence(root: string): Promise<Record<string, Presence>> {
  const raw = await readJson<Record<string, Presence>>(presenceFile(root), {})
  if (raw === null || typeof raw !== 'object') return {}
  /**
   * **`home` 归一成 `room`**（2026-11-29）。
   *
   * 踩到：黄蓉 presence 里记的是 `place: 'home'`，而地点表里没有 `home` 这个 id
   * （只有 `HOME_PLACE = 'room'`）。于是她在哪儿都对不上——
   * 界面上"此刻没人在"，她自己也收不到"有人进屋"的那句话。
   *
   * 根源是两套叫法串了：动作系统里 `where: ['home']` 说的是"这动作在家能做"，
   * 有人把它当成地点 id 写了进去。**在读取处归一，比去追每一个写入点安全**——
   * 写入点散在好几条路上，读只有一个入口。
   */
  const out: Record<string, Presence> = {}
  for (const [who, row] of Object.entries(raw)) {
    if (row === undefined || typeof row !== 'object') continue
    const place = (row as { place?: unknown }).place
    out[who] = place === 'home' ? { ...row, place: HOME_PLACE } : row
  }
  return out
}

/** 某人此刻在哪儿；没记过就是屋里。 */
export function presenceOf(all: Record<string, Presence>, who: string, now = Date.now()): Presence {
  const row = all[who]
  if (row === undefined || typeof row.place !== 'string') {
    return { place: HOME_PLACE, since: now, why: '', until: 0, from: HOME_PLACE }
  }
  /**
   * **还没到动身那一点：人还在原来那个地方。**
   *
   * 这一条只影响"读"（她还在这儿），不改那行记录（她确实打算去哪、几点走）。
   * 反过来写会更省事：先落"在屋里"，到点再改一次。但那样有两个问题——
   * ① 到点得有人去改，没人跑 tick 就永远走不了；② 半路重启就丢了那趟出门。
   * 读的时候算，写入只有一次，重启也不丢。
   */
  if (typeof row.departAt === 'number' && row.departAt > now) {
    return { ...row, place: row.from ?? HOME_PLACE, since: row.since, until: 0 }
  }
  /**
   * **动身了、还没到——人在路上。**
   *
   * 2026-12-13 23:44 老板那份需求之前，这里只有"没动身"和"已经到了"两种：
   * 一过 `departAt`，人就凭空出现在目的地。**中间那段路不存在。**
   *
   * 现在读的时候把这段算出来：她既不在家（`place` 给目的地没有意义），
   * 也不在目的地（`since` 还没到）。**算在出发地，但带上"路上"这段的时间窗**，
   * 地图按它插值，就能看见她在走。
   */
  if (typeof row.departAt === 'number' && row.departAt <= now && now < row.since) {
    return { ...row, place: row.from ?? HOME_PLACE, since: row.since, until: 0 }
  }
  return row
}

/**
 * 她现在在不在自己屋里。
 * @param all - 所有人位置。
 * @param who - 谁。
 * @param now - 现在（时间一到，人自然就在回来的路上）。
 * @returns true = 在屋里。
 */
/**
 * 出门到点之后的宽限。
 *
 * 为什么要宽限而不是"到点即家"：她 act 出门时说的是"三十分钟就回"，
 * 回来的那一步（`come_back`）本身要花时间、还要写一行日记。
 * 到点立刻判她在家，等于**她还在外头坐着，系统已经当她回来了**。
 *
 * 这个数只有这一个主人：`isHome`（读）和 tick 里收位置（写）都用它。
 * 踩过（2026-11-26 15:42）：`isHome` 用 `now >= until`，tick 用 `now > until + 10 分钟`，
 * 于是她那半小时里有十分钟处于"判断在家、状态在外"——
 * 提示词于是同时给了她"屋里顶到眼前是那面镜子"和"街那头那间茶楼"，
 * 她说"我就在这半张桌边坐着"，指的是屋里那张桌。
 */
export const PRESENCE_GRACE_MS = 10 * 60_000

export function isHome(all: Record<string, Presence>, who: string, now = Date.now()): boolean {
  const row = presenceOf(all, who, now)
  const place = row.place
  /** 到点再加宽限，才算真的回来了——跟 tick 收位置的口径必须一致。 */
  const expired = row.until > 0 && now >= row.until + PRESENCE_GRACE_MS
  return place === HOME_PLACE || expired
}

/** 写一个人此刻在哪。 */
export function withPresence(
  all: Record<string, Presence>,
  who: string,
  next: Presence,
): Record<string, Presence> {
  return { ...all, [who]: next }
}

/** 落盘（原子写）。 */
export async function writePresence(root: string, all: Record<string, Presence>): Promise<void> {
  await writeJson(presenceFile(root), all)
}

/**
 * 今天这个地方正在发生什么。
 *
 * 为什么要这一层：她去了茶馆，能看见的只有"两张八仙桌、一个说书的位置"——
 * 问她说书讲了什么，她只能说"没听全"。那不算错，但连着三回就成话术了。
 * **外面得有东西可撞见**，回来才带得回东西。
 *
 * 三条硬规矩：
 * 一、**平台投放，她不能编**：这里只给事实，怎么讲是她的事。
 * 二、**一天之内不变**：同一天去两次看到的是同一件事（真实世界就是这样）；
 *    跨天才换，所以"今天讲的是第三回"对得上。
 * 三、**不是每次都有**：有的地方有的日子就是没事发生，空着也是事实。
 */
const HAPPENINGS: Record<string, readonly string[]> = {
  /**
   * **井台上每天都有事——因为水要排队，人就得说话。**
   *
   * 2026-11-27 19:0x —— 这一处是七个人**唯一不花钱、不用理由就能站着**的地方
   * （Oldenburg 的"第三场所"）。茶楼要钱，楼道没人，街上的人不看人。
   *
   * 所以这里的"事"不能写成风景：要写成**别人在做什么、做得对不对**。
   * 三条规矩（先来后到、不许洗衣、不许占井绳）每一条都得有人犯过，
   * 她才看得见"规矩"长什么样。
   */
  well: [
    '前头那人的桶只打了半下，还占着井绳，后头已经排了三只桶。',
    '有人在井台边上洗衣裳，水顺着石槽淌出去，浑了一片。',
    '两个妇人一边等水一边说话，说到一半看见你，声音低下去。',
    '井绳换了一根新的，粗，摸着拉手。',
    '井沿上搁着一只豁了口的碗，不知是谁的，一直搁在那儿。',
    '有个孩子扒着井沿往里看，被大人一把拽回去，骂了一句。',
  ],
  /**
   * **街上本来就该有动静——原来一条都没有。**
   *
   * 2026-11-26 19:52 查出来的：HAPPENINGS 只配了 library / teahouse / market，
   * `street` 是空的。她站在街上时，"今天这儿正发生的"一句话都没有。
   *
   * 后果很具体：书铺在招人抄书、三天三十文，**她站在街上也不会知道**——
   * 于是"书铺在哪条街？你不说清楚，我不去"，那件活永远落不到她手上。
   *
   * 加的第一条就是这消息本身：**消息得像话一样在人嘴里传。**
   */
  street: [
    '墙根下两个人在说：书铺老板在找人抄书，三天，三十文，抄坏了自个儿赔纸钱。',
    '卖糖人的挑子还在墙根，围着两个半大孩子，谁也没买。',
    '有人站在路口问路，问的是出城渡口怎么走，问了两个人都不认得。',
    '一辆车从头那头过来，轮子压在青石上，响了一路。',
    '一个妇人抱着孩子站在门檐下躲风，孩子睡着了，她一直没动。',
  ],
  library: [
    '沈先生在补一册虫蛀的旧抄本，糨糊味很重。',
    '靠里那架新收了一批旧抄本，纸都发脆，翻一页掉一点渣。',
    '有人把一本讲河工的志书借走了，那格空着，沈先生说三个月才还。',
    '靠窗第二张桌上摊着一份没写完的稿子，人走了半天还没回来。',
    '有人在抄书，抄到一半停下，把笔搁在耳后，趴着看窗外。',
  ],
  teahouse: [
    /**
     * **这一条按天推进，不写死。**
     *
     * 2026-11-26 19:44 —— "让错过成为可能，并且被记住"的第一步。
     *
     * 原来写死"说到第三回"：她今天去听、明天不去、后天再去，
     * 都是"第三回"。**一件事只要不往前走，就没有"错过"这回事。**
     *
     * 现在从开讲那天起一天一回：她哪天没去，那一段就真的错过了——
     * 下次去听到的是第 N 回，前面那回她没听过（她自己会发现接不上）。
     */
    '__STORY__',
    '说书的讲到一半停了，说下回再讲，台下有人拍桌子骂他吊人胃口。',
    '两位客人为一张凳子争起来，吴掌柜过来一句话就压下去了。',
    '有个卖字画的后生在这儿坐了一下午，一张也没卖出去，人还没走。',
    '说书人今天讲的是个笑话，讲到一半自个儿先笑了，台下一半人没明白。',
  ],
  market: [
    '有人在跟周七争一只铜炉的价，从三十文吵到五十文，还没散。',
    '卖鱼的今早到了两担，过了晌午就剩几条小的，价钱还不肯让。',
    '一个婆子在卖旧衣裳，说是前朝的，没人信，倒围了一圈人。',
    '字画摊子上挂了一幅假的，摊主自己说是假的，反倒卖得动。',
    '有个小孩把一篮青杏打翻了，蹲在地上一颗一颗捡，没人帮他。',
  ],
}

/**
 * **逢五赶集的菜市。**
 *
 * 2026-12-16 老板："'城东逢五设市'现在只是文案……要让市日和平日真的不一样。"
 * 判据只有 `isMarketDay`（`companion-season.ts`），这里不另算。
 * 只给看得见的事实：人多、摊子排到巷口、多了外乡担子；不写"你该去买菜"。
 */
const MARKET_DAY_HAPPENINGS: readonly string[] = [
  '赶集的人从街头挤到街尾，摊子一直排到巷口。',
  '平日不常见的外乡货郎也来了，担子上一头是山货，一头是针线。',
  '周七的摊子前围了两层人，秤杆都没放下来过。',
  '卖鱼的担子比平日多了两副，地上水渍被踩成一片泥。',
  '有个卖唱的外乡人坐在巷口石头上，唱一段停一段。',
  '卖针线、卖山货的摊子多了好几处，平日这条巷里没有。',
]

/**
 * **交节那天菜市多出来的摊子**（只配确认无误的节气；没配的节气不加）。
 * 例：冬至有人支摊卖饺子/汤圆——只摆事实，不写"你该买"。
 */
const FESTIVAL_MARKET_STALLS: Readonly<Record<string, string>> = {
  立春: '立春这天，市集上有人支摊卖春饼。',
  清明: '清明前后，市集上有人卖青团。',
  夏至: '夏至这天，市集上面摊前站的人比平日多。',
  冬至: '冬至这天，市集上有人支摊卖饺子，也有卖汤圆的。',
}

/**
 * 关了门的地方是什么样子。
 *
 * 不是随机事件，是**固定的实况**：摊收了、门板上了、桌椅摞起来了。
 * 她几点来看到的就是这个样子——世界的钟不为她调。
 */
const CLOSED_LOOKS: Record<string, readonly string[]> = {
  /** 井台天黑了就没人——但井还在，桶还在，第二天还得来。 */
  well: [
    '井台空了，井绳绕在辘轳上，石槽里的水凉着。',
    '院里没人，只有风把石槽边一片菜叶吹得打转。',
  ],
  market: [
    '摊子都收了，地上剩些菜叶和草绳，风一吹就打旋。',
    '只剩两家还在收棚子，竹竿磕在地上，一声一声。',
  ],
  library: [
    '门板上了，从缝里看得见里头黑着，一盏灯也没有。',
  ],
  /**
   * **食摊收了是这个样子。**
   *
   * 2026-11-26 22:01 —— 她饿了一天，说"我这就去寻口热的"，
   * 而那摊子 21 点就收了。这一趟她会扑空。
   *
   * **不是 bug，是世界的第一次咬人**：来晚了就是来晚了。
   * 但得让她看见具体的样子，别只回一句"门关着"。
   */
  foodstall: [
    '棚子收了，只剩两根撑杆立在墙根，地上洒着一摊水。锅凉了，蒸笼摞在一边盖着布。',
    '案板擦过了，扣在墙根。没人，连灯都收了。',
  ],
  teahouse: [
    '桌椅都摞起来了，灯灭了大半，掌柜的在门口扫地。',
  ],
}

/**
 * 这地方这个点开不开门。
 * @param place - 那个地方。
 * @param hour - 现在几点（0-23）。
 * @returns true = 开门。
 */
export function openAt(place: Place | undefined, hour: number): boolean {
  if (place === undefined) return true
  const hours = place.hours
  if (hours === undefined) return true
  return hour >= hours[0] && hour < hours[1]
}

/**
 * 关了门之后，她看见的是什么。
 * @param placeId - 地方。
 * @returns 一两条实况；没有专门写法的，给一句通用的。
 */
export function closedLookOf(placeId: string): readonly string[] {
  return CLOSED_LOOKS[placeId] ?? ['门关着，里头没动静。']
}

/** 一个小的确定性散列：同一天同一个地方，挑出来的永远是同一条。 */
function dayHash(seed: string): number {
  let hash = 5381
  for (let index = 0; index < seed.length; index += 1) {
    hash = ((hash << 5) + hash + seed.charCodeAt(index)) >>> 0
  }
  return hash
}

/**
 * 今天这个地方有什么可撞见的。
 * @param placeId - 地方。
 * @param day - 本地日期键（YYYY-MM-DD）。
 * @returns 零到两条；没有就是空数组（今天这儿没事）。
 */
export function happeningsOf(placeId: string, day: string, hour?: number): readonly string[] {
  /** 关了门就没有"正在发生"的事，只有关门的样子。 */
  if (hour !== undefined) {
    const place = seedPlaces().find(row => row.id === placeId)
    if (!openAt(place, hour)) return closedLookOf(placeId)
  }
  /** 市日（逢五）的菜市：换一套摊子，再保证至少有一条"赶集"的实情在场。 */
  const marketDay = placeId === 'market' && isMarketDay(day)
  const pool = marketDay ? MARKET_DAY_HAPPENINGS : (HAPPENINGS[placeId] ?? [])
  /**
   * **有些事不是"碰巧听见的"，是"就在那儿"。**
   *
   * 书铺招人抄书这件事——只要那活还开着，街上就有人说。
   * 不能让它掉进"六天里有一天什么都不发生"里：**她今天恰好听不到，那件活就永远落不到她手上。**
   */
  /**
   * **交节那天菜市多出来的摊子**（只配确认无误的节气；没配就没这一句）。
   * 与 `isMarketDay` 无关：不是市日也可能有，因为节令是当天的。
   */
  const festivalStall = placeId === 'market' ? (FESTIVAL_MARKET_STALLS[termOnDay(day)] ?? '') : ''
  const always = placeId === 'street'
    ? ['墙根下两个人在说：书铺老板在找人抄书，三天，三十文，抄坏了自个儿赔纸钱。']
    : [
      ...(marketDay ? ['今天是赶集的日子：摊子从巷里排到巷口，人比平日多，卖的东西也比平日多一两样。'] : []),
      ...(festivalStall === '' ? [] : [festivalStall]),
    ]
  if (pool.length === 0) return always
  const seed = dayHash(`${day}|${placeId}`)
  /** 六天里有一天什么都不发生——空着也是这个世界的一部分。 */
  if (seed % 6 === 0) return always
  const first = seed % pool.length
  /** 说书那种"按天推进"的条目，在这里换成今天这一回——没去听的那天就真的过去了。 */
  const fill = (raw: string): string => raw === '__STORY__' ? storyLine(day) : raw
  const out = [...always, fill(pool[first]!)]
  /** 偶尔不止一件事。 */
  if (pool.length > 2 && seed % 3 === 0) {
    const second = (first + 1 + (seed % (pool.length - 1))) % pool.length
    if (second !== first) out.push(pool[second]!)
  }
  return out
}

/**
 * 说书说到第几回——**按天算，不按人次算**。
 *
 * 这是"错过"的最小实现：同一件事每天往前一格，她不在，那一格就没了。
 * 她要是连着听，能接上；断了几天再去，会听见"前情"里没有的人。
 *
 * @param day - 今天（YYYY-MM-DD）。
 * @returns 一句；`《寒江旧案》` 从 2026-11-20 开讲，那天是第三回。
 */
export function storyLine(day: string): string {
  const start = Date.UTC(2026, 10, 20)
  const now = Date.UTC(
    Number(day.slice(0, 4)) || 2026,
    (Number(day.slice(5, 7)) || 11) - 1,
    Number(day.slice(8, 10)) || 20,
  )
  const round = Math.max(1, Math.round((now - start) / 86_400_000) + 3)
  /**
   * 回目到二十就换一本：说书人也得吃饭，不能一本书说半年。
   * 换本这天起算第一回——**她要是正好没在，就整本错过了。**
   */
  const book = round <= 20 ? '《寒江旧案》' : '《北楼夜话》'
  const n = round <= 20 ? round : round - 20
  return `说书人今天讲的是${book}，说到第${cnRound(n)}回。`
}

/** 回目的数字念法（十二回、二十四回，不写"12 回"）。 */
function cnRound(n: number): string {
  const digit = ['〇', '一', '二', '三', '四', '五', '六', '七', '八', '九']
  if (n < 10) return digit[n] ?? String(n)
  if (n === 10) return '十'
  if (n < 20) return `十${digit[n - 10] ?? ''}`
  const tens = Math.floor(n / 10)
  const ones = n % 10
  return `${digit[tens] ?? ''}十${ones === 0 ? '' : digit[ones] ?? ''}`
}

/** 找地方：按 id 或名字都认。 */
export function findPlace(rows: readonly Place[], want: string): Place | undefined {
  const key = want.trim()
  if (key === '') return undefined
  return rows.find(row => row.id === key || row.name === key)
}

/**
 * 她此刻在哪 → 一句事实（进提示词）。
 *
 * 只说她人在哪、为什么、什么时候回，**不说她该有什么感受**。
 * @param place - 那个地方。
 * @param row - 她的位置记录。
 * @param now - 现在。
 * @returns 一句中文。
 */
export function presenceLine(place: Place | undefined, row: Presence, now: number): string {
  /** 地方没登记时别把英文 id 漏进提示词——说"外头"就够，她本来也不需要读 id。 */
  const name = place?.name ?? (row.place === HOME_PLACE ? '自己的屋子' : '外头')
  if (row.place === HOME_PLACE && (row.until === 0 || now >= row.until)) {
    return `你在${name}里，手里没什么急事。`
  }
  const out = Math.round((row.until - now) / 60_000)
  const why = row.why === '' ? '' : `（${row.why}）`
  if (row.until === 0) return `你人在${name}${why}，没定什么时候回去。`
  if (out <= 0) return `你人在${name}${why}，本来想着这会儿回去。`
  return `你人在${name}${why}，打算再待 ${out} 分钟左右回去。`
}

/**
 * 这个地方有什么、守着谁、有什么规矩 → 给她看的那几行。
 *
 * 只陈述地方本身，不指挥她怎么做。她要是想插话、想赊账，那是她的事——
 * 但规矩得先摆在那儿，"不能"才有分量。
 * @param place - 那个地方。
 * @returns 几行中文；什么都没有就是空串。
 */
export function placePrompt(place: Place | undefined, open = true, hour?: number, day?: string): string {
  if (place === undefined) return ''
  const lines: string[] = []
  /**
   * **同一件事只说一遍。**
   *
   * 2026-11-27 12:2x 她的提示词里：
   *   街口支着个棚子，一口大锅冒着白气，蒸笼摞了三层。几张矮桌，四条长凳。   ← note
   *   棚子底下两口锅：一口蒸笼摞三层，冒着白气；……三张矮桌，桌面油亮，四条长凳。 ← layout
   * 两句说的是同一件事，她得自己判断哪个是真的。
   *
   * 规矩：`layout` 是具体的那一份（数得出来的锅、桌、凳），两者重合太多就只给 layout；
   * 不重合的（屋里那面镜子写在 note 里，layout 从没提过）照样两个都给。
   * 判据是字面的二元组重合率——粗糙，但只用来判"这两段是不是在讲同一处"。
   */
  const layoutText = place.layout ?? ''
  const noteText = place.note ?? ''
  const overlapOf = (left: string, right: string): number => {
    if (left.length < 6 || right.length < 6) return 0
    const grams = (text: string): Set<string> => {
      const out = new Set<string>()
      for (let i = 0; i + 1 < text.length; i += 1) out.add(text.slice(i, i + 2))
      return out
    }
    const a = grams(left)
    const b = grams(right)
    let hit = 0
    for (const gram of a) if (b.has(gram)) hit += 1
    return a.size === 0 ? 0 : hit / a.size
  }
  /**
   * 判据从"整段重不重"改成"**逐句去重**"。
   *
   * 只比整段时，街道那条漏了：
   *   note「对面有窗，有灯，有人影走过去，看不见脸。街两头各有一截路。」
   *   layout「……街两头各有一截路，一头通城门方向，一头拐进去是巷子。」
   * 整段重合不高，于是两句都留着，她读到两个"街两头各有一截路"。
   * 前半句（对面的窗、灯、人影）是 layout 没有的，不该跟着一起扔。
   *
   * 所以按句切，一句一句比：跟 layout 里某句重合过一半就丢，其余留着。
   */
  const keep: string[] = []
  for (const part of noteText.split(/(?<=[。；])/)) {
    const sentence = part.trim()
    if (sentence === '') continue
    const duplicated = layoutText !== ''
      && layoutText.split(/(?<=[。；])/).some(other => overlapOf(sentence, other.trim()) >= 0.5)
    if (!duplicated) keep.push(sentence)
  }
  if (keep.length > 0) lines.push(keep.join(''))
  /**
   * **先给她空间，再给她人。**
   *
   * 顺序不能反：人是在空间里的（"柜台后头那个掌柜"），
   * 先给布局，后面那句"这儿有谁"才有落脚的地方。
   */
  if (layoutText !== '') lines.push(layoutText)
  /**
   * **关了门，人就不在店里。**
   *
   * 2026-11-26 22:04 查出来的：`placePrompt` 不看营业时间，
   * 22 点她走进米铺，提示词里还写着"米铺老陈正在柜台后称米"。
   * 一家关了的铺子里站着一个正在称米的人——这就是"世界没人"的另一半：
   * **不是没人，是人在不该在的时候还在。**
   */
  if (!open) {
    lines.push('门板上了。')
    /**
     * **关了门也得有他今天在过的证据。**
     *
     * 2026-11-26 22:18 —— 查出来一个死角：日程覆盖了整个营业时间，
     * 所以"他不在"几乎只发生在关门之后；而关门的这条分支原来直接 return，
     * **痕迹永远显示不出来**。
     *
     * 现在：门板上着，可最后一段留下的东西还在。
     * "人可以不动，不能不留痕。"
     */
    const lastFolk = (place.folk ?? [])[0]
    const lastSlot = [...(lastFolk?.schedule ?? [])]
      .filter(slot => slot.leaves !== undefined && slot.leaves !== '')
      .slice(-1)[0]
    if (lastSlot?.leaves !== undefined) lines.push(`里头没人，可${lastSlot.leaves}。`)
    return lines.join('\n')
  }
  /**
   * **市日才有的一句赶集实情**（判据 `isMarketDay`，不另算）。
   * 过了晌午就散（hours 到 12 点），所以只说"一早摆开、过午就散"。
   */
  if (place.id === 'market' && day !== undefined && isMarketDay(day)) {
    lines.push('今天是赶集的日子：摊子从巷里排到巷口，人比平日多，卖的东西也比平日多一两样；过了晌午就散。')
  }
  /** 交节那天菜市多出来的摊子（只配确认无误的节气；没配就不加）。 */
  if (place.id === 'market' && day !== undefined) {
    const festivalStall = FESTIVAL_MARKET_STALLS[termOnDay(day)] ?? ''
    if (festivalStall !== '') lines.push(festivalStall)
  }
  if ((place.folk ?? []).length > 0) {
    /**
     * **这个点他在做什么。**
     *
     * 先看 `schedule`（一天几段），没有就退回那句固定的 `doing`。
     * 查不到时段（比如他这会儿本该在里间歇着）就说他在别处——
     * **不在柜台后，就不该出现在柜台后**。
     */
    type Slot = { readonly from: number; readonly to: number; readonly doing: string; readonly leaves?: string }
    /**
     * **这个点他在，还是他刚走。**
     *
     * 在 → 说他正在做什么。
     * 不在 → 说**他留下的痕迹**（不编他还在）。
     * 一段都查不到（比如他还没上工）→ 什么都不说。
     */
    const doingNow = (row: { readonly doing?: string; readonly schedule?: ReadonlyArray<Slot> }): string => {
      const table = row.schedule ?? []
      if (table.length === 0 || hour === undefined) return row.doing ?? ''
      const slot = table.find(item => hour >= item.from && hour < item.to)
      if (slot !== undefined) return slot.doing
      /** 他走了：看最近结束的那一段留下了什么。 */
      const prev = table.filter(item => item.to <= hour).slice(-1)[0]
      if (prev?.leaves !== undefined && prev.leaves !== '') {
        return `（不在这儿）——${prev.leaves}`
      }
      return ''
    }
    const who = (place.folk ?? []).map(row => {
      const look = row.look === undefined || row.look === '' ? '' : `，${row.look}`
      const what = doingNow(row)
      /** "正（不在这儿）"读起来别扭：不在的那一句不加"正"。 */
      const doing = what === '' ? '' : (what.startsWith('（') ? `，${what}` : `，正${what}`)
      return `${row.name}${look}${doing}`
    })
    lines.push(`这会儿在这儿的人：${who.join('；')}。`)
    /**
     * **他们各自有各自的事在心。**
     *
     * 单列一行、不并进上面那句：并进去就变成"这个人物的设定"，
     * 单列出来才像"你看见的这个人心里还压着一件事"。
     */
    const own = (place.folk ?? [])
      .filter(row => (row.own ?? '') !== '')
      .map(row => `${row.name}——${row.own}`)
    if (own.length > 0) lines.push(`各人有各人的事：${own.join('；')}`)
  } else if (place.keeper !== undefined && place.keeper !== '') {
    lines.push(`这儿有人看着：${place.keeper}。`)
  }
  for (const rule of place.rules ?? []) lines.push(`规矩：${rule}。`)
  /**
   * **这儿做得出的。**
   *
   * 缺这一行的后果（2026-11-26 15:26）：她在茶楼坐了半小时，
   * 只知道"有个掌柜"，不知道这儿能喝茶、能听书——于是干坐着，
   * 还转头找他要水喝。地点给了她场景，**没给她动作**。
   *
   * 只列她做得出的事，不写"你可以去"。做不做由她定。
   */
  if ((place.does ?? []).length > 0) lines.push(`这儿做得出的：${(place.does ?? []).join('、')}。`)
  return lines.join('\n')
}

/**
 * **她知道的地方。**
 *
 * 为什么需要这一句：2026-11-25 18:25 实测，她说"水我提得动，水房不远"，
 * 下一句却是"楼在哪儿呀？我这儿门外只有白，看不见楼梯"。
 *
 * 她不是不会找水——**她不知道楼道在哪里存在**。
 * 世界一层层展开是对的路子，但"展开"只决定了哪里看得见，
 * 没告诉她"你已经走过哪些"。一个住在这儿的人当然知道楼下有楼道。
 *
 * 所以这里只做一件事：把**她走过或看得见的**地方列出来。
 * 不是菜单（不写"你可以去"），是地图上她自己踩过的那几个点。
 *
 * @param places - 全部场所。
 * @param progress - 她走到哪儿了。
 * @returns 一句话；只有屋里的时候是空串。
 */
export function knownLine(places: readonly Place[], progress: Progress): string {
  /**
   * **走过的地方和看得见的地方，是两件事。**
   *
   * 踩过（20:25 看对话记录）：她走过街一次却不知道街上有铺子，
   * 因为解锁要求"走过这条街两次 + 听说过茶楼"。
   * 可一个站在街上的人抬头就看见招牌——**那不需要走两趟，也不需要谁告诉你**。
   *
   * 所以门槛统一成一条：**走到过这一层，就看得见这一层的东西**；
   * 去过几次、敢不敢进、进得起进不起，是另外三件事，不该混在"看不看得见"里。
   *
   * 而且分两段说：
   * - **走过的地方**：她脚下踩过的，随时都在；
   * - **这一带还有什么**：只有她人在这儿时才看得见（在屋里看不见街上的招牌）。
   */
  const visited = places
    .filter(place => place.id !== HOME_PLACE && (progress.visits[place.id] ?? 0) > 0)
    .map(place => place.name)
  const lines: string[] = []
  if (visited.length > 0) lines.push(`【你走过的地方】${visited.join('、')}。`)

  /**
   * **不再列"这一带还有"了。**
   *
   * 2026-11-25 20:29 老板："她留意什么哪些就应该自动在场……
   * 不饿了的时候看到饭店也视而不见。"
   *
   * 把整条街的铺子一口气列出来，等于把一份"地图"塞给她——
   * 那不是她看见的，那是目录。看见什么由 `companion-notice` 按她缺什么来定。
   */
  if (lines.length === 0) return ''
  return lines.join('\n')
}

/**
 * 她这次出门，几点才算真的走。
 *
 * 三条规矩（都能说清为什么）：
 * 一、**没有对话就不拖**：一个人待着的时候，想走就走，凭空加三分钟等待是假的；
 * 二、**正在说话就留一段空档**：她刚说完"我出去一趟"，他还没接；
 *    这几分钟里她还在屋里——他拦得住，她也还改得了主意；
 * 三、**已经定下的时间不再往后推**：他多说两句不能把她永远钉在屋里，
 *    否则"她说要走"就成了一句空话。
 *
 * @param input - 见参数说明。
 * @returns 要落盘的那行位置 + 有没有延后。
 */
export function planDeparture(input: {
  readonly now: number
  /** 打算待多久（分钟）。 */
  readonly minutes: number
  /** 去哪儿（地方 id）。 */
  readonly place: string
  /** 为什么去（她自己那句话，平台不改写）。 */
  readonly why: string
  /** 从哪儿走的。 */
  readonly from?: string
  /** 他刚说过话 / 她还没答完——正在一段对话里。 */
  readonly liveTalk: boolean
  /** 上一趟还没走成的那行（同一趟被重新计划时传进来）。 */
  readonly previous?: Presence
  /** 空档多长（毫秒）。默认三分钟：够他说一句，也不至于让她像在罚站。 */
  readonly lagMs?: number
  /** 路上要多久（毫秒）。默认六分钟；以后按村子里的实际距离算。 */
  readonly travelMs?: number
}): { readonly presence: Presence; readonly deferred: boolean } {
  const lag = input.liveTalk ? (input.lagMs ?? 3 * 60_000) : 0
  const from = input.from ?? HOME_PLACE
  /**
   * 同一趟出门被重新计划：沿用已经定下的动身时间。
   * 这是第二条的边界——**空档只开一次**，不能因为他又说了两句就一直延后。
   */
  const fixed = input.previous?.departAt !== undefined && input.previous.departAt >= input.now
    ? input.previous.departAt
    : undefined
  const departAt = fixed ?? input.now + lag
  const minutes = Math.min(240, Math.max(10, Math.round(input.minutes)))
  /**
   * **路上要花时间。**
   *
   * 老板："去打水的路上能被看到。"
   *
   * 现在按"一趟五百步"给一个固定值（6 分钟），**不假装知道远近**——
   * 真要按距离算，得把村子的坐标搬到后端来；在那之前，一个诚实的常数
   * 比一个编出来的"精确路程"好。
   */
  const travelMs = input.travelMs ?? 6 * 60_000
  return {
    presence: {
      place: input.place,
      since: departAt + travelMs,
      why: input.why,
      until: departAt + travelMs + minutes * 60_000,
      from,
      departAt,
      travelMs,
    },
    deferred: departAt > input.now,
  }
}
