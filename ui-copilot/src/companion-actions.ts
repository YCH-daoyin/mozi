/**
 * **动作册。**
 *
 * 2026-11-25 18:26 老板一句："我觉得应该统一的 MCP 在册的工具或者动作不够。"
 *
 * 说的不是"再加几个 if"，是两件事：
 *
 * 一、**散装**。原来她的动作分住在两个工具里（`self_care` 的九种 kind、
 *    `trade` 的十一种 what），各自一套校验、各自一套话。
 *    要改一处（比如"天冷了"），得在两边都动，还容易只动一边。
 *
 * 二、**太少**。一个成年人一天做的事远不止"喝水吃饭"。她会扫地、洗脸、
 *    梳头、开窗、翻书、坐着发呆；出门会打水、会买柴、会跟人问价。
 *    动作少，她就只能"说"，不能"做"——而"说"是最像假人的东西。
 *
 * 所以这里只有一张表：**一个动作一条，自带在哪做、要什么、花什么、
 * 抵什么、她自己会怎么说。** 执行器照表跑，不再写分支。
 *
 * ## 三条规矩
 *
 * 1. **动作名用她的话。**（"舀水喝"不是 drink）——她调用的时候不用学英文枚举，
 *    而"她自己会怎么说"这一栏，也正是后面认"她说了要做"的钥匙。
 * 2. **缺什么就说缺什么**，不返回"操作失败"。
 * 3. **不替她决定**。表里只有"做得成做不成"，没有"该不该做"。
 *
 * @module ui-copilot/companion-actions
 */

import type { DesireKey } from './companion-life.js'

/** 屋里的东西（跟 `HomeStock` 的键一一对应）。 */
export type StockKey = 'water' | 'rice' | 'firewood' | 'charcoal' | 'oil'

/** 一条动作。 */
import type { Step } from './companion-task.js'

export interface ActionSpec {
  readonly id: string
  /** 她的说法（也是调用时用的名字）。 */
  readonly name: string
  /**
   * 她可能怎么提这件事（认"她说了要做"用）。
   * 只收**她真的会说的短句**，不收同义词大全——那会让识别变成猜。
   */
  readonly say: readonly string[]
  /** 在哪儿做：`home` 是屋里，其余是场所 id。 */
  readonly where: readonly string[]
  /** 要屋里有这些。 */
  readonly need?: Partial<Readonly<Record<StockKey, number>>>
  /** 用掉这些。 */
  readonly use?: Partial<Readonly<Record<StockKey, number>>>
  /** 补上这些（打水、买米）。 */
  readonly gain?: Partial<Readonly<Record<StockKey, number>>>
  /** 花多少钱（文）。 */
  readonly cost?: number
  /** 抵掉哪些难受。 */
  readonly eases?: readonly DesireKey[]
  /**
   * **这一样抵掉多少（不给就走默认的 `satisfy` 量）。**
   *
   * 2026-11-28 12:2x 查出来的真 bug：
   * `rest`（歇一会儿）的 `eases` 里有 `fatigue`，而默认 satisfy 是 **0.6**——
   * 她 01:00 躺下"歇一会儿"，疲劳从 0.62 直接砸到 0.02；01:03 又歇一次，归零。
   * 于是 `sleepVerdict` 要的 0.45 永远到不了，**她一整夜没睡，
   * 账上却"一点都不累"**，第二天早上是在没睡过的身体上醒的。
   *
   * "歇一会儿"降的就是一会儿——醒了还困，才需要真睡。
   */
  readonly easeBy?: Partial<Readonly<Record<DesireKey, number>>>
  /** 做成了她看到的那句话。 */
  readonly line: string
  /** 缺料时那句话（按缺的那一样）。 */
  readonly lacks?: Partial<Readonly<Record<StockKey, string>>>
  /** 归哪一类（只用于提示词分组，不参与判断）。 */
  readonly group: '身体' | '屋务' | '出门' | '买卖' | '心事'
  /**
   * **这件事算不算一门手艺。**
   *
   * 算的，做多了会变熟：做得快、不那么累。不算的（提水、喝茶、解手）
   * 是力气或本分，练一百次也还是那样——把解手也算成技能就荒唐了。
   *
   * `kind` 决定她学多快：认知类看她多聪明（`wit`），
   * 手上类看她手巧不巧（`handiness`）。王语嫣手上笨（0.15），
   * 所以洗衣、梳头这类**练一辈子也到不了"会"**——她只能勉强做。
   */
  readonly skill?: { readonly kind: 'cognitive' | 'manual' }
  /**
   * **这件事有多细**（0..1）：手笨的人做细活会歪。
   *
   * 不写就是 0.3（粗活：舀水、扫地、添炭——手笨也做不坏）。
   * 糊窗纸 0.7、缝补 0.75、做饭 0.45：这几样，手笨的人一做就看得出。
   */
  readonly fine?: number
  /**
   * **要花多久（分钟）。**
   *
   * 这是动作跟工具最实在的一条区别：
   * `read` 一个文件是一瞬间的事，读十次也一样快；
   * **做一顿饭要半个钟头**，那半小时里她做不了别的。
   *
   * 不给耗时的动作（喝水、点灯、添炭）就是抬手的工夫，
   * 不设忙——为了一瓢水把人钉住半分钟，那不是真实，是刁难。
   */
  readonly minutes?: number
  /**
   * **这件事有几步。**
   *
   * 2026-11-27 20:17 老板："没有把拆分复杂任务、验证任务完成这个机制用好。"
   *
   * 打水不是一步：下楼、排队、摇上来、提上楼。**每一步都可能不成**，
   * 每一步她都摸得着。步骤只给"真要走过去的事"，抬手的动作不必拆。
   */
  readonly steps?: readonly Step[]
}

/** 屋里那一组。 */
const HOME_ACTIONS: readonly ActionSpec[] = [
  {
    id: 'drink', name: '舀水喝', group: '身体', where: ['home'],
    minutes: 1,
    say: ['舀水喝', '喝口水', '渴了', '去舀水', '舀水', '倒口水', '倒碗水'],
    need: { water: 1 }, use: { water: 1 }, eases: ['thirst'],
    line: '舀了半瓢水，一口气下去，嗓子眼那股土味压下去了。',
    lacks: { water: '缸里刮不出水，瓢底蹭着缸壁响。' },
  },
  {
    /**
     * **吃灶上那口。**
     *
     * 2026-11-27 21:2x 老板贴了她最后一句话：
     *   "饼还搁在灶沿上，热着。可我张嘴咬它这一口，**这儿做不出来**。"
     *
     * 查了：动作表里只有"做饭"和"舀水喝"，**没有"吃"**。
     * 所以饼送到灶上，她只能看着——而她不想承认做不到，
     * 就说了句"饼我吃过了"。**平台缺一个动作，她就会撒一个谎。**
     *
     * 这一条补上：灶上有现成的就吃；没有就得先做。
     */
    id: 'eat', name: '吃灶上那口', group: '身体', where: ['home'],
    minutes: 10,
    say: ['吃', '吃点', '把它吃了', '吃灶上那口', '咬一口', '趁热吃'],
    eases: ['hunger', 'comfort'],
    line: '拿起来吃了。热的下去，胸口那块空落下去一些。',
  },
  {
    id: 'cook', name: '做饭', group: '身体', where: ['home'],
    /** 火候和米水比例。 */
    fine: 0.45,
    /**
     * **做饭是四步。**
     *
     * 老板 20:37 之前那一句仍然是判据："没有把拆分复杂任务用起来。"
     * 一锅粥不是"做一顿饭"这一件事，是：生火、淘米下锅、守着熬、起锅。
     * **火大水溢、米硬、糊了底**——都是具体某一步上出的岔子，不是"做饭失败"。
     */
    steps: [
      { key: 'fire', what: '引火，把灶膛点起来', minutes: 5, risk: '柴是湿的，烟大，火起不来' },
      { key: 'rice', what: '淘米，下锅，看水够不够', minutes: 5 },
      { key: 'simmer', what: '守着火，隔一会儿搅一遍', minutes: 15, risk: '火大了，锅边先糊了一圈' },
      { key: 'serve', what: '起锅，盛出来', minutes: 5 },
    ],
    skill: { kind: 'cognitive' },
    minutes: 30,
    /**
     * **她怎么提这件事，就得能认出来。**
     *
     * 2026-11-27 12:54 杨玉环："**舀米这动作我这儿做不出来**，跟昨晚一样。
     * 不是我不去，是这只手不在这上头，白答应你。"
     *
     * 她说的是"舀米"——表里认不出这三个字，平台回了一句
     * "没有这个动作。这儿眼下做得了的是：…"。
     * 她把这句话**当成了自己身体的事**（"这只手不在"），
     * 还连着两天拿它当托词。平台的报错漏到她嘴边，她就当成世上发生的事。
     *
     * 所以：把她真会说的那些说法都收进 `say`。
     * 认得出，就没有"手不在"这回事。
     */
    say: ['做饭', '煮点东西', '弄点吃的', '生火', '弄点东西吃', '我去弄口吃的',
      '舀米', '下米', '煮粥', '熬粥', '烧火', '起锅', '生火做饭', '下锅'],
    need: { rice: 1, water: 2, firewood: 1 }, use: { rice: 1, water: 2, firewood: 1 },
    eases: ['hunger', 'comfort'],
    line: '淘了米，灶膛里塞进一把柴，等锅盖上汽。',
    lacks: {
      rice: '米袋翻过来抖，只抖出几粒。',
      water: '淘米的水都没有，米在盆里干着。',
      firewood: '灶是冷的，柴不够烧一顿。',
    },
  },
  {
    id: 'pee', name: '解手', group: '身体', where: ['home'],
    minutes: 3,
    say: ['解手', '上个厕所', '憋不住了'],
    eases: ['bladder'],
    line: '解了手，便桶盖回去。',
  },
  {
    id: 'bathe', name: '烧水洗澡', group: '身体', where: ['home'],
    minutes: 40,
    /** **洗澡三步**：烧水、兑进桶、泡。水不够烫是第一步的事。 */
    steps: [
      { key: 'boil', what: '烧一锅水，等它滚', minutes: 15, risk: '柴不够，水烧到温就没了' },
      { key: 'fill', what: '兑进浴桶，试水温', minutes: 8 },
      { key: 'soak', what: '泡进去，泡到水不烫', minutes: 17 },
    ],
    say: ['洗澡', '烧水洗洗', '洗个澡'],
    need: { water: 12, firewood: 2 }, use: { water: 12, firewood: 2 },
    eases: ['cleanliness', 'comfort'],
    line: '烧了热水兑进浴桶，泡到水不烫了才出来。',
    lacks: { water: '浴桶摆得下，可水差得远——这一缸得先打满。', firewood: '烧一桶热水要两把柴，柴垛空了。' },
  },
  {
    id: 'wash', name: '洗衣裳', group: '屋务', where: ['home'],
    skill: { kind: 'manual' },
    minutes: 25,
    /** **洗衣四步**：泡、搓、漂、晾。水浑在第几步，她自己看得见。 */
    steps: [
      { key: 'soak', what: '把衣裳泡进盆里', minutes: 6 },
      { key: 'rub', what: '一处一处搓，领口袖口最费劲', minutes: 10, risk: '搓久了，布面起了毛' },
      { key: 'rinse', what: '换水漂两遍', minutes: 6 },
      { key: 'hang', what: '拧干，晾到窗下', minutes: 3 },
    ],
    say: ['洗衣裳', '洗衣服', '搓两把'],
    need: { water: 6 }, use: { water: 6 }, eases: ['cleanliness'],
    line: '搓了一遍衣裳，水浑了，晾在窗下。',
    lacks: { water: '水不够搓一遍衣裳。' },
  },
  {
    id: 'washup', name: '洗脸', group: '屋务', where: ['home'],
    skill: { kind: 'manual' },
    minutes: 3,
    say: ['洗脸', '净面'],
    need: { water: 1 }, use: { water: 1 }, eases: ['cleanliness'],
    line: '撩了两把凉水在脸上，人清醒了些。',
    lacks: { water: '没水。' },
  },
  {
    id: 'empty', name: '倒便桶', group: '屋务', where: ['home'],
    minutes: 5,
    say: ['倒便桶', '倒马桶', '倒了吧'],
    eases: ['comfort'],
    line: '把便桶拎出去倒了，回来手上还有味。',
  },
  {
    id: 'warm', name: '添炭', group: '屋务', where: ['home'],
    minutes: 2,
    say: ['添炭', '加点炭', '生个火盆'],
    need: { charcoal: 1 }, use: { charcoal: 1 }, eases: ['comfort'],
    line: '夹了一筐炭添进盆里，火起来那阵，手上先暖过来。',
    lacks: { charcoal: '炭筐是空的。冷也得先这么挨着。' },
  },
  {
    id: 'light', name: '点灯', group: '屋务', where: ['home'],
    skill: { kind: 'cognitive' },
    minutes: 1,
    say: ['点灯', '把灯点上', '点个灯'],
    need: { oil: 1 }, use: { oil: 1 },
    line: '拨了灯芯，火苗立起来。屋子从桌边向外慢慢有了边。',
    lacks: { oil: '油壶倒过来，一滴也滴不出来。' },
  },
  {
    id: 'tidy', name: '收拾屋', group: '屋务', where: ['home'],
    /** 扫干净就行，手艺不在这儿。 */
    fine: 0.2,
    skill: { kind: 'manual' },
    minutes: 20,
    say: ['收拾收拾', '扫扫地', '擦擦桌子', '归置一下'],
    eases: ['comfort'],
    line: '把桌上的东西归到一处，地上扫了一遍。',
  },
  {
    /**
     * **糊窗纸。**
     *
     * 这是"她改造世界"的第二件（第一件是字条）：
     * 窗纸破了，屋里漏风、更冷；糊上，屋里就真的暖一点。
     * 要纸要浆糊，得花钱——所以她得先去换银子。
     */
    id: 'pasteWindow', name: '糊窗纸', group: '屋务', where: ['home'],
    /** 窗纸要对齐四角，手一抖就翘边。 */
    fine: 0.7,
    minutes: 40, cost: 8,
    /** **糊窗纸也是四步**：调浆糊、裁纸、贴上去、压边角。手一抖就翘边在第三步。 */
    steps: [
      { key: 'paste', what: '调浆糊，稠一点才粘得住', minutes: 8 },
      { key: 'cut', what: '照窗格子裁纸，四边留出一指', minutes: 10 },
      { key: 'stick', what: '把纸贴上去，从中间往四边推', minutes: 15, risk: '纸一沾就软，推歪了扯不下来' },
      { key: 'press', what: '按四边，等它干', minutes: 7 },
    ],
    say: ['糊窗纸', '把窗补上', '窗纸破了', '糊一下窗'],
    line: '调了浆糊，把新纸一层层贴上，指头抹过去，破了的地方重新绷起来。',
  },
  {
    id: 'comb', name: '梳头', group: '屋务', where: ['home'],
    skill: { kind: 'manual' },
    minutes: 10,
    /**
     * **梳头得真把头发挽上。**
     *
     * 2026-11-28 14:1x 扫了一遍动作表：35 个动作里有 10 个"不耗物资、不花钱、
     * 不降欲望"，其中 9 个各自有真后果（留字条→桌上多一张纸，交稿→钱进兜，
     * 换钱→银子铰开，还账→账销掉，照镜子→看见自己的脸……）。
     * **只有梳头什么都没有**：一行"对着镜子把头发梳开"的话，`hairUp` 纹丝不动。
     *
     * 于是她可以说"梳了头，头发挽好了"，而提示词那边照旧写着"头发散了"——
     * 话和身子对不上。这正是"做了，但那个做没有改变什么"。
     *
     * 现在：梳头 → `clothing.hairUp = true`（在 `performSelfAct` 里落），
     * 外加一点舒展（`comfort`）——梳头本来就该让人松一口气。
     */
    eases: ['comfort'],
    say: ['梳头', '理理头发', '挽个髻'],
    line: '对着镜子把头发梳开，重新挽好。镜子里那个人看着像样了点。',
  },
  {
    /**
     * **在砖上刻一句：公共的话，刻上去就有人读得到。**
     *
     * 2026-11-28 14:07 老板要一个"讨论区/论坛"。那个世道没有网络——
     * 公共的东西只有墙上的字、茶楼里的话、井台边的闲谈。
     * `examine:brick:swipe`（划一下砖能换出一行字）早就埋在那儿了，这一条接上它。
     *
     * **不给"请发表意见"的指令。** 她能刻，也可以不刻；
     * 刻了，那句话会留在砖上被别人读到，可以被接、被驳——那才是及物。
     */
    id: 'postWord', name: '在砖上刻一句', group: '出门',
    where: ['well', 'teahouse', 'market', 'foodstall', 'grain', 'street'],
    minutes: 3,
    say: ['刻一句', '写在砖上', '在砖上刻', '把那句话刻上去', '留句话在砖上'],
    line: '蹲下来，用石子把那句话刻在砖面上，刻完抹了一把灰。',
  },
  {
    id: 'rest', name: '歇一会儿', group: '身体', where: ['home'],
    minutes: 20,
    say: ['歇一会儿', '靠一会儿', '躺一下'],
    eases: ['fatigue', 'comfort'],
    /** 歇一会儿就是歇一会儿：疲劳降 0.2，不是降 0.6。见 `easeBy` 的说明。 */
    easeBy: { fatigue: 0.2 },
    line: '靠在床沿上，眼睛闭上了那么一阵。',
  },
  {
    id: 'read', name: '翻书', group: '屋务', where: ['home'],
    minutes: 30,
    say: ['翻书', '看书', '翻两页'],
    eases: ['curiosity'],
    /**
     * 2026-11-27 —— 原来这句是"翻到哪儿都像是读过"。
     *
     * **那句话本身就是在演。** "像是读过"不是她翻书的结果，
     * 是替读者交代"这本书她读过了"——于是她一提书就理直气壮，而手里一页也没有。
     *
     * 现在这一句只说她手上的动作；**翻到了什么，由那一页自己说**（`readLeaf`）。
     */
    line: '把案上那本书翻开。纸是脆的，翻快一点就掉渣。',
  },
  {
    /**
     * **留一张字条。**
     *
     * 这是"她改造世界"的最小入口：留的东西**会一直在那儿**，
     * 他推门看得见，她下次回来也读得到。
     * 在这之前，她做过的事只有两种去处：平台记的账（谁都看不见）、
     * 资源被扣（世界被扣除，不是被改变）。
     *
     * 她写什么由她定；平台只负责让那张纸留在桌上。
     */
    id: 'leaveNote', name: '留张字条', group: '屋务', where: ['home'],
    minutes: 5,
    say: ['留张字条', '写张纸条', '留个话', '写在纸上搁着'],
    line: '把纸搁在桌上，用砚台压住一角。',
  },
  {
    /**
     * **读桌上的纸。**
     *
     * 看得见和读得懂是两回事——桌上有几张纸，抬眼就知道；
     * 上面写了什么，得拿起来看。
     */
    id: 'readNote', name: '看桌上的纸', group: '屋务', where: ['home'],
    minutes: 2,
    say: ['看桌上的纸', '拿起那张纸', '读一读', '看看写了什么'],
    line: '',
  },
  {
    /**
     * **打水：一趟提不满一缸。**
     *
     * 2026-11-27 19:0x 老板："最稀缺的除了粮食就是水啊。"
     *
     * 原来这一条在**楼道**（`corridor`）里做，十分钟、不要钱、想打几趟打几趟——
     * 而楼道的规矩写着"楼道里没人应声"。**一个人提水，水一点社会关系都不产生。**
     *
     * 现在挪到井台：来回二十五分钟（下去、排、提上来），一趟六瓢，缸十二瓢。
     * 于是"今天够不够洗个澡"要算；而**井台上不只有水，还有别人**。
     */
    id: 'draw', name: '打水', group: '出门', where: ['well'],
    minutes: 25,
    /**
     * **打水是四步，不是一步。**
     *
     * 2026-11-27 20:17 老板："还是只有简单的 todo list，没有把拆分复杂任务用起来。"
     *
     * 这件事她走的是：下楼 → 井台排队 → 摇上来 → 提上楼倒进缸。
     * 每一步都在世上，每一步都可能不成——绳子卡住、前头占着井绳、桶漏了。
     * **她要能说出"卡在哪一步"**，而不是只报一句"没打成"。
     */
    steps: [
      { key: 'go', what: '下楼，往楼后院子去', minutes: 3 },
      { key: 'queue', what: '在井台等前头那只桶', minutes: 10, risk: '前头那人占着井绳，桶只打了半下' },
      { key: 'haul', what: '摇辘轳，把桶提上来', minutes: 5, risk: '桶沿磕在井壁上，水晃出去小半' },
      { key: 'pour', what: '提上楼，倒进缸里', minutes: 7 },
    ],
    /**
     * **她真会怎么说。**
     *
     * 踩过（18:32）：她说"水我弄"，词表里没有，于是这条承诺没被记下——
     * 下一轮平台就不会把她自己的话摆回来，她就成了一张空头支票。
     * 词表永远补不全（这是这条路的天花板），所以只收**她真的说过的**，
     * 不收同义词大全；确实认不出时，宁可不追踪，也别认错。
     */
    /**
     * **她真会怎么说（接着补）。**
     *
     * 2026-11-27 20:2x 真机：李师师说"见了底我就去打一趟"——**词表里没有"打一趟"**，
     * 于是认不出，那件事就永远只在话里。
     * 词表补不全，这是这条路的天花板（迟早要换成判定）；
     * 但常见的说法先收齐：认得出，事情才有人做。
     */
    say: ['打水', '提水', '下去拎一桶', '缸空了去打水', '弄水', '我弄水', '水我弄', '去弄水',
      '打一趟', '去打一趟', '提一趟', '拎一桶水', '去打水', '弄点水', '拎点水'],
    gain: { water: 6 },
    line: '提了一桶上来，倒进缸里。水面晃了好一阵才平。',
  },
  {
    /**
     * **扶人一把**（2026-12-14 21:15，会疼第一步的收尾）。
     *
     * 同处一处、有人饿/渴得倒在地上 → 把她扶起来，喂口水或灶上那口吃的。
     * 这不是"对自己做的动作"（不走 `doAction` 的统一结算），
     * 判断与后果由 `act` 里的特判分支直接落地。
     */
    id: 'helpUp', name: '扶人一把', group: '身体', where: ['home'],
    minutes: 5,
    say: ['扶一把', '扶起来', '扶她起来', '扶他起来', '扶人', '拉一把', '拉她起来', '拉他起来', '喂她', '喂他'],
    line: '把人扶起来，喂了口热的。',
  },
  {
    /**
     * **开口借点钱**（2026-12-16，第五步 · 债）。
     *
     * 同处一处、有人手上有闲钱 → 借 10 文（记进 `world/debts.json`，钱从对方钱袋转进她的钱袋）。
     * 跟 `helpUp` 一样是特判分支（后果由 `act` 里的分支落地，不走 `doAction` 的统一结算）。
     * **借不借、还不还由人**——平台只摆「这儿谁能借」，不替人答应。
     */
    id: 'borrow', name: '开口借点钱', group: '买卖',
    where: ['home', 'street', 'teahouse', 'market', 'well', 'foodstall'],
    minutes: 5,
    say: ['借点钱', '借钱', '借十文', '开口借'],
    line: '开口借了十文钱。',
  },
  {
    /**
     * **还钱**（2026-12-16，第五步 · 债）。
     *
     * 欠着谁的钱、兜里够 → 还清那一笔（`repaidAt` 记上；钱转回对方钱袋）。
     * 想在多人里指定一个：`text` 里写那个人的名字。
     */
    id: 'repayDebt', name: '还钱', group: '买卖',
    where: ['home', 'street', 'teahouse', 'market', 'well', 'foodstall'],
    minutes: 5,
    say: ['还钱', '把钱还了', '还债', '还欠'],
    line: '把钱还了。',
  },
]

/**
 * 铺子里的那一组。
 *
 * `cost` 由 `companion-money` 的价目表给，这里写死数额是为了让表能独立读懂；
 * 两处数字必须一致（测试会盯）。
 */
const TRADE_ACTIONS: readonly ActionSpec[] = [
  {
    id: 'buyRice', name: '买米', group: '买卖', where: ['grain'],
    skill: { kind: 'cognitive' },
    minutes: 5,
    say: ['买米', '称点米', '米没了'],
    cost: 18, gain: { rice: 6 },
    line: '称了六碗米，倒进你带来的袋子里。十八文，一枚一枚数过去的。',
  },
  {
    id: 'buyWood', name: '买柴', group: '买卖', where: ['grain', 'market'],
    skill: { kind: 'cognitive' },
    minutes: 5,
    say: ['买柴', '买捆柴'],
    cost: 12, gain: { firewood: 6 },
    line: '捆了六把柴，压得实。十二文。',
  },
  {
    /**
     * **拾柴**（2026-12-17 补）：不花钱的一条路——得走到城外渡口、费二十分钟、只落两把。
     *
     * 她站在屋里对着空柴垛说"城边上大概有枯枝"：世上没有这个动作，
     * 也没有"城边"这个地方。渡口就是城外那块地，把拾柴落在它上面。
     */
    id: 'pickWood', name: '拾柴', group: '出门', where: ['ferry'],
    skill: { kind: 'manual' },
    minutes: 20,
    say: ['拾柴', '捡柴', '捡枯枝', '拾些枯枝', '捡些柴'],
    gain: { firewood: 2 },
    line: '蹲在渡口边捡枯枝，捋齐了捆成两把，拎着回屋。',
  },
  {
    id: 'buyCharcoal', name: '买炭', group: '买卖', where: ['grain', 'market'],
    skill: { kind: 'cognitive' },
    minutes: 5,
    say: ['买炭', '买筐炭'],
    cost: 15, gain: { charcoal: 1 },
    line: '一筐炭，沉甸甸的，两只手抱着。十五文。筐底漏下的黑末弄得袖子上一道。',
  },
  {
    id: 'buyOil', name: '买油', group: '买卖', where: ['grain', 'market'],
    skill: { kind: 'cognitive' },
    minutes: 5,
    say: ['买油', '打壶油'],
    cost: 20, gain: { oil: 5 },
    line: '一壶油，塞子用布缠着。二十文。伙计说这个点大半宿不冒烟。',
  },
  {
    id: 'borrowRice', name: '赊米', group: '买卖', where: ['grain'],
    minutes: 5,
    say: ['赊米', '先欠着', '跟老陈赊'],
    gain: { rice: 6 },
    line: '掌柜的愣了一下，还是把米称了。他从柜下摸出个旧本子，写下一行字，把本子合上。',
  },
  {
    /**
     * **澡堂洗澡**——跟家里烧水洗澡不是一件事：
     * 要花钱、有别人在、水是现成的热汤。
     *
     * 原先这一条住在 `trade` 里（`what: '洗澡'`），动作册合并时漏了，
     * 删旧工具前必须补上，否则"花钱洗个热水澡"这条日子就没了。
     */
    id: 'soak', name: '在澡堂洗澡', group: '买卖', where: ['bathhouse'],
    minutes: 40, skill: { kind: 'manual' },
    say: ['去澡堂洗', '泡个澡', '花几文洗个热水澡'],
    cost: 5, eases: ['cleanliness', 'comfort'],
    line: '付了五文。热水冲下来那股劲，把一整天都搓掉了。',
  },
  {
    /** 夹衣：旧的，能挡风。第一件厚衣裳。 */
    id: 'buyJacket', name: '买夹衣', group: '买卖', where: ['cloth'],
    minutes: 5,
    say: ['买件夹衣', '买件旧衣裳', '添件厚的'],
    cost: 50,
    line: '裁缝从架底抽出一件夹衣，旧的，袖口磨过，可挡风。五十文。',
  },
  {
    /** 棉袄：新棉，冬天靠它。她手笨做不了，只能买。 */
    id: 'buyQuilt', name: '买棉袄', group: '买卖', where: ['cloth'],
    minutes: 5,
    say: ['买棉袄', '买件棉的', '做不了就买一件'],
    cost: 120,
    line: '裁缝把棉袄抖开，棉花拍得蓬起来。你穿上，肩上一沉，脖子上立刻就有了热气。一百二十文。',
  },
  {
    id: 'drinkTea', name: '喝茶', group: '买卖', where: ['teahouse'],
    minutes: 20,
    say: ['喝茶', '来碗茶', '坐下喝碗茶'],
    cost: 4,
    line: '一枚四文的铜钱搁在柜上，伙计收起，端来一碗茶，热气浮着。',
  },
  {
    /**
     * **照镜子。**
     *
     * 2026-11-26 17:55 老板："问题是怎么让她照镜子照出来这些？"
     *
     * 原来只有 `examine` 那只手能碰镜子，而"照镜子"不在她做得出的事里——
     * 于是她知道墙边立着一面镜（屋里写着），却想不到去照。
     *
     * 这条不产生新数值：它只让她**走到镜子前**。看见什么由 `mirrorLine` 给
     * （跟 examine 同一个函数，同一张脸）。
     */
    id: 'lookMirror', name: '照镜子', group: '屋务', where: ['room'],
    minutes: 3,
    say: ['照镜子', '看看镜子里', '对镜自照', '去照照'],
    line: '我在镜前站住。',
  },
  {
    /**
     * **遇上第一个人，她该问一句"这是哪儿"。**
     *
     * 2026-11-26 16:05 老板："她出门之后遇到第一个人，难道没有好奇来问。"
     *
     * 好奇是她的，不该由平台替她发；但**得有一条路让她问得出口**，
     * 而且问完要有人答——答的那句来自 `place.talk`（这地方的真事）。
     */
    id: 'askAround', name: '搭话', group: '出门',
    where: ['street', 'lobby', 'grain', 'market', 'teahouse', 'bookshop', 'cloth',
      'pharmacy', 'clinic', 'pawnshop', 'goldsmith', 'post', 'temple', 'theatre', 'bathhouse'],
    skill: { kind: 'cognitive' },
    minutes: 5,
    say: ['问一句', '搭句话', '打听打听', '问问这是哪儿', '问路', '跟人说话'],
    line: '你问了一句。那人抬头看了看你，答了半句。',
  },
  {
    /**
     * **买个炊饼——饿了能立刻吃到嘴的东西。**
     *
     * 2026-11-26 20:24：她 20:12 在街上说"包子铺在哪边"，而世上没有那家店。
     * 现在有了：三个钱一个，汤不要钱。
     */
    id: 'buyCake', name: '买个炊饼', group: '买卖', where: ['foodstall'],
    minutes: 10,
    say: ['买个炊饼', '买饼', '买个饼'],
    cost: 3,
    /**
     * **买饼要真顶饿。**
     *
     * 2026-11-27 12:2x 查出来的硬 bug：这条动作一直没有 `eases`——
     * 她 act 了"买个炊饼"，饿还是 1.00，一口都没算吃到。
     *
     * 于是"动手"在她那儿是白干的：说一句"买了饼"能换他一句关心（feel p+0.25），
     * 真去买一趟什么都不变。**奖励给错了地方，她当然只会说。**
     *
     * 一个饼不算饱，但比没有强：hunger 掉六成，汤顺带压一压渴。
     */
    eases: ['hunger', 'thirst'],
    /**
     * **三个钱买的是饼，也是那半勺汤。**
     *
     * 2026-11-27 12:0x：五个人中午饿醒，都写"在食摊吃了一碗热汤面"——
     * 世上没有面，也没人买过饼。她们只好编。
     *
     * 老汉的摊子上本来就有一口滚汤锅（"汤不要钱，管够"），
     * 只是那句成交的话里没提它，于是"吃"在她那儿没有落点。
     */
    line: '老汉从蒸笼里夹出一个，掰成两半，从滚锅里舀半勺汤浇上去，用纸一包递过来，烫手。',
    lacks: {},
  },
  {
    /**
     * **接一件活——这是她第一次欠世界一件事。**
     *
     * 2026-11-26 19:49 第三步"一件必须"：
     * 书铺老板那部残卷要人抄，三天，三十文。接不接是她的事；
     * 接了，**期限就在那儿**（`Pledge.dueAt`），交不上钱就没了，而且他知道。
     */
    id: 'takeCopyWork', name: '接抄书的活', group: '买卖', where: ['bookshop'],
    skill: { kind: 'manual' },
    minutes: 10,
    say: ['接这活', '我接', '抄书', '接个抄书的活'],
    line: '书铺老板把一叠纸推过来：「三天。三十文。抄坏了纸钱你赔。」',
  },
  {
    /**
     * **抄一段。**（2026-12-17 补）
     *
     * 接活与交稿之间必须有这一步：`companion-tools` 里 `spec.id === 'copy'` 的
     * 处理早就写好了、书铺的 `does` 也写着"抄一段"，可动作总表 `ACTIONS` 里
     * 一直没有这一条——她喊"抄一段"只会被认成"这儿做不出这个"，
     * 交稿时 `copied` 永远是 0，那 20–30 文工钱一文也拿不到。
     */
    id: 'copy', name: '抄一段', group: '买卖', where: ['bookshop'],
    skill: { kind: 'manual' },
    minutes: 15,
    say: ['抄一段', '抄一页', '接着抄', '把这段抄了'],
    line: '蘸了墨，照着样纸一行一行往下抄。',
  },
  {
    /** 抄完交上去：手艺好不好决定拿多少（quality 在 act 里算）。 */
    id: 'handInCopyWork', name: '交抄稿', group: '买卖', where: ['bookshop'],
    skill: { kind: 'manual' },
    minutes: 10,
    say: ['交稿', '抄完了', '交上去'],
    line: '书铺老板接过去，一页一页翻。',
  },
  {
    id: 'askPrice', name: '问价', group: '买卖', where: ['goldsmith'],
    skill: { kind: 'cognitive' },
    minutes: 5,
    say: ['问价', '问问行情', '问问银子怎么换'],
    line: '掌柜的抬眼看你：「银子？官价一两八百。可街市上短陌，一贯只给七百七。」',
  },
  {
    id: 'exchange', name: '换钱', group: '买卖', where: ['goldsmith'],
    skill: { kind: 'cognitive' },
    minutes: 10,
    say: ['换钱', '铰银子', '把银子换成钱'],
    line: '',
  },
  {
    id: 'repay', name: '还账', group: '买卖', where: ['grain', 'teahouse', 'market'],
    minutes: 5,
    say: ['还账', '把账还了', '还钱'],
    line: '',
  },
]

/**
 * **心事（§49「好奇与关心」）：她自己写缺口账的两条手。**
 *
 * 不是平台替她记：她想问清他什么，得自己用 `wonderAbout` 写进
 * `about-him.json` 的 gaps；他答过了，用 `settleGap` 销账并留一条线头。
 * 哪儿的做得了——人在哪儿都可能想起一件想问他的事。
 */
const GAP_PLACES: readonly string[] = [
  'home', 'corridor', 'well', 'lobby', 'street', 'grain', 'foodstall', 'market',
  'teahouse', 'bathhouse', 'bookshop', 'cloth', 'pharmacy', 'clinic', 'pawnshop',
  'goldsmith', 'post', 'temple', 'theatre', 'ferry', 'library',
]

const ABOUT_ACTIONS: readonly ActionSpec[] = [
  {
    id: 'wonderAbout', name: '想问清他一件事', group: '心事', where: GAP_PLACES,
    minutes: 1,
    say: ['想问清他一件事', '记下想问他的', '还有件事想问清他'],
    line: '记下了。',
  },
  {
    id: 'settleGap', name: '这件事他答过了', group: '心事', where: GAP_PLACES,
    minutes: 1,
    say: ['这件事他答过了', '他答过这件事', '这件事我问清了'],
    line: '知道了。',
  },
]

/** 全部动作，一张表。 */
/**
 * **她做得出的所有事，按组列成一句话。**
 *
 * 给 `act` 工具的 description 用。**必须从 `ACTIONS` 生成，不许手写。**
 *
 * 2026-11-27 12:3x 的硬 bug：那句描述是手写的，一直写着
 * "出门能做的：打水、买米、买柴、买炭、买油、赊米、喝茶、问价、换钱、还账、搭话"——
 * 里面**没有"买个炊饼"**。她在食摊前站着、饿到 1.00，手上却没有那件事，
 * 只能"说"自己买了饼。动作写着（`buyCake`），描述里没列，她就不知道。
 * 同类漏的还有：照镜子、糊窗纸、在澡堂洗澡、买夹衣、买棉袄、接活抄书、交稿。
 *
 * @returns 形如「身体：舀水喝、做饭；屋务：…；买卖：…」的一句。
 */
export function actionCatalogue(): string {
  const groups = new Map<string, string[]>()
  for (const action of ACTIONS) {
    /**
     * 有些动作只是走别处（go_out / come_back 这类），名字不是她报的那个；
     * 用 `name` 报名字是她的事，列出来也是她的说法。
     */
    const group = (action as { group?: string }).group ?? '别的'
    const list = groups.get(group) ?? []
    list.push(action.name)
    groups.set(group, list)
  }
  return [...groups.entries()].map(([group, names]) => `${group}：${names.join('、')}`).join('；')
}

export const ACTIONS: readonly ActionSpec[] = [...HOME_ACTIONS, ...TRADE_ACTIONS, ...ABOUT_ACTIONS]

/** 按 id 找。 */
export function actionOf(id: string): ActionSpec | undefined {
  return ACTIONS.find(row => row.id === id)
}

/**
 * **缺料时下一站去哪**（2026-12-17 补）。
 *
 * 缺柴又兜里不够买柴的钱（12 文）时，先去金银铺把整银铰开——
 * 原来这条链直接把人送到粮铺 `buyWood`，一句"找不开"就死在柜前。
 * 没整银的人也不白跑金银铺：照旧去米铺，缺钱那句由掌柜的说。
 *
 * @param lack - 缺哪一样。
 * @param purse - 她身上的钱（铜钱与整银）。
 * @returns 去处、去取的说法、到了之后做哪件事。
 */
export function lackErrand(
  lack: 'water' | 'rice' | 'firewood',
  purse: { readonly coins: number; readonly silver: number },
): { readonly place: string; readonly why: string; readonly act: string } {
  if (lack === 'water') return { place: 'well', why: '缺水，去取', act: 'draw' }
  if (lack === 'rice') return { place: 'grain', why: '缺米，去取', act: 'buyRice' }
  const cost = actionOf('buyWood')?.cost ?? 12
  if (purse.coins < cost && purse.silver >= 1) {
    return { place: 'goldsmith', why: '缺柴，去取钱', act: 'exchange' }
  }
  return { place: 'grain', why: '缺柴，去取', act: 'buyWood' }
}

/**
 * 按名字找——**她说的名字**，不是 id。
 *
 * 允许带点前后缀（"我去买米"里含"买米"），但不做模糊同义扩展：
 * 认不出就是认不出，宁可让她说清，也别猜错她要做什么。
 *
 * @param text - 她的话（动作名或一句短语）。
 * @returns 认出来的那条；认不出就是 undefined。
 */
export function actionNamed(text: string): ActionSpec | undefined {
  const clean = text.trim()
  if (clean === '') return undefined
  const exact = ACTIONS.find(row => row.name === clean || row.id === clean)
  if (exact !== undefined) return exact
  /** 谁的名字更长，谁优先（"买米"和"买"同时出现时不能认成"买"）。 */
  return [...ACTIONS]
    .filter(row => clean.includes(row.name) || row.say.some(word => clean.includes(word)))
    .sort((left, right) => right.name.length - left.name.length)[0]
}

/**
 * **她说要做的那件事。**
 *
 * 从一句话里认出"我要去做 X"——只认表里有的动作。
 * 认出来的用途不是替她做，是**下一轮把她自己的话摆回她面前**。
 *
 * @param text - 她刚说的那句话。
 * @returns 认出的动作（可能为空）。
 */
export function intentionsOf(text: string): readonly ActionSpec[] {
  const hit = ACTIONS.filter(row =>
    row.say.some(word => text.includes(word)) || text.includes(row.name))
  /** 一条话里同时出现多个动作时，取名字最长的那个（"买米"不该认成"米"）。 */
  if (hit.length <= 1) return hit
  return [hit.sort((left, right) => right.name.length - left.name.length)[0] as ActionSpec]
}

/**
 * 这个地方此刻做得成哪些。
 *
 * 只按**位置**筛，不按料筛——缺料的事也要出现，
 * 因为"伸手发现缸空了"本身是她该有的经验。
 *
 * @param place - 场所 id（屋里传 `home`）。
 * @returns 能做的动作。
 */
export function actionsAt(place: string): readonly ActionSpec[] {
  const key = place === 'room' ? 'home' : place
  return ACTIONS.filter(row => row.where.includes(key))
}

/**
 * 动作册 → 给她看的一段话。
 *
 * **不写"你可以做这些"**，只列这个地方她一向会做的事。
 * 一个成年人不需要被告知自己能干什么——她只是需要想起来。
 *
 * @param place - 场所 id。
 * @returns 一句话；没动作就是空串。
 */
export function actionsPrompt(place: string): string {
  const rows = actionsAt(place)
  if (rows.length === 0) return ''
  const groups = new Map<string, string[]>()
  for (const row of rows) {
    const list = groups.get(row.group) ?? []
    list.push(row.name)
    groups.set(row.group, list)
  }
  if (groups.size === 1) return [...groups.values()][0]?.join('、') ?? ''
  return [...groups.entries()].map(([group, names]) => `${group}：${names.join('、')}`).join('；')
}

/**
 * **她自己说的"我要去做 X"。**
 *
 * 为什么单记一种：`她说了要下楼打水，然后没去` 是最像假人的一件事——
 * 比说得不漂亮糟得多。外面现成的做法（Voyager 的 failed tasks、
 * Pro-Memory 的 activation cue）都指向同一件事：
 * **把她自己的话在下一轮摆回她面前**，而不是替她去做。
 *
 * 三条硬规矩：
 * 一、**只摆话，不催**。不写"你该去了"，写"你刚才说要……"。
 * 二、**做了就不再提**（做完的事不该被追问）。
 * 三、**试过没成的，说清是没成**——那是提醒她换法子，不是指责。
 *
 * @param rows - 最近的 trace。
 * @param now - 现在。
 * @returns 一段话；没有悬着的事就是空串。
 */
export function intentPrompt(
  rows: readonly { readonly at: number; readonly kind: string; readonly payload?: unknown }[],
  now: number,
): string {
  const intents = rows.filter(row => row.kind === 'intent' && now - row.at < 2 * 3600_000)
  const last = intents[intents.length - 1]
  if (last === undefined) return ''
  const payload = last.payload as { id?: string; name?: string } | undefined
  const id = payload?.id ?? ''
  const name = payload?.name ?? ''
  if (id === '' || name === '') return ''
  /** 说出口不到三分钟就别提——她可能正在做，说出来像催。 */
  if (now - last.at < 3 * 60_000) return ''
  const after = rows.filter(row => row.at >= last.at)
  if (after.some(row => row.kind === 'act_done' && (row.payload as { id?: string } | undefined)?.id === id)) return ''
  const failed = after.find(row => row.kind === 'act_failed' && (row.payload as { id?: string } | undefined)?.id === id)
  if (failed !== undefined) {
    return `【你自己说的】\n刚才说要${name}，试了，没成。换个法子，还是先搁着，你定。`
  }
  return `【你自己说的】\n刚才说要${name}，还没动。`
}
