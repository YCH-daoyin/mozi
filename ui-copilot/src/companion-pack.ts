/**
 * 角色包：**把一个"人"从代码里拿出来**。
 *
 * 为什么要有它：黄蓉是手搓出来的，可她的"像不像"散在四个地方——
 * 代码常量（companionPersona 里那几句）、货架数据（她的自我）、
 * 我们临时改的提示词、还有你一句句试出来的感觉。
 * 这样搓完一个，换小龙女就得再搓一遍，手搓的经验全烂在代码里。
 *
 * 角色包把它收成一份**数据**：
 * - `role.json`：骨架（她是谁、怎么说话、关系怎么走），少而硬；
 * - `examples.md`：血肉（8–12 段真实对话），比写十条规矩管用；
 * 平台那套（循环、记忆、工具、边界）一行不改，换包就是换人。
 *
 * 包放在 `packs/companions/<id>/`，出厂时按实体名找；找不到就退回默认人设。
 *
 * @module ui-copilot/companion-pack
 */

/**
 * 中咒那两段文案从 `charm.ts` 来。
 *
 * **不会循环**：`charm.ts` 只认文件系统和常量，不认识这个模块。
 * 把它们放在一起写，是因为这两段的"口径"比"代码"重要——
 * 改一个词就会改变她失控的样子。
 */
import { AWAKE_BLOCK, CHARMED_BLOCK } from './charm.js'

/** 关系的一档：许可什么、禁什么。 */
export interface RelationStage {
  readonly stage: string
  readonly allow: readonly string[]
  readonly forbid: readonly string[]
}

/** `role.json` 的结构。 */
export interface RolePack {
  readonly id: string
  readonly name: string
  /**
   * **她的手艺——世界上有人会为了这门手艺来找她。**
   *
   * 2026-11-27 13:36 老板："继续"（补"她有用在别处成立"）。
   *
   * 前几类"有人来找她"都是"缺个人手"，谁来都行；这一栏是**要她这门手艺**。
   * 值只在三处用到（书铺要字、茶楼要嗓子、药铺要懂药的），
   * 没有这一栏的人不是没有用，是**这个世界暂时没人求她这一样**——那也是实情。
   */
  readonly hand?: string
  /**
   * **档案：写在册上的那几项。**
   *
   * 2026-12-14 16:1x 老板："当然了，这是基本的，怎么改，我建议你还是参考一下
   * 旧项目/old-project。"
   *
   * 参考实现里实体表有 `name / gender / birth_date / occupation` 四列，
   * 提示词把它们摆在身份锚点最前面（`prompt_builder/builder.py`）。
   * 我们这边一直只有 `age`——于是黄蓉在井台把李师师叫成"他"：
   * 她手里**没有**一条能让她用"她"的事实。
   *
   * `gender` 与 `called` 都是**登记过的事实**，不是平台推的：
   * 没写就是没写，`companion-members` 会照实说"档案上没有"。
   */
  readonly identity: {
    readonly age?: number
    readonly origin?: string
    /** 性别：`女` / `男`。没登记就留空（不按名字、不按语气猜）。 */
    readonly gender?: string
    /** 旁人怎么叫她（`李姑娘` / `蓉儿`）。留空 = 就叫名字。 */
    readonly called?: string
  }
  readonly voice: {
    /** 句子节奏。 */
    readonly sentence?: string
    /** 比喻从哪儿取——这决定了"腔调"。 */
    readonly metaphor?: string
    /** 口头禅。 */
    readonly fillers?: readonly string[]
    readonly address?: { readonly default?: string; readonly rule?: string }
    /** 她绝不说的（防客服腔）。 */
    readonly avoid?: readonly string[]
  }
  readonly relation?: readonly RelationStage[]
  readonly notes?: readonly string[]
  /**
   * 性格。**数值只有 10 个**，其余是清单——因为"外向 0.8"说不出
   * "她会拿'姓老名公'当场反将一军"，清单能。
   *
   * 加字段的规矩：每加一个，必须能用一句话让人认出来（如"升温 0.8：三句好话就软"）。
   * 写不出那句话的字段就是装饰，别加。
   */
  readonly temperament?: Temperament
  /**
   * 出生自带的"情境→反应"（if-then）。
   *
   * 大五说"她宜人性 0.4"，说不出"被质疑时她先反问依据"。后者才是能演的东西，
   * 也是别人认得出"这就是她"的地方。写 3~6 条，多了等于没写。
   */
  readonly signatures?: ReadonlyArray<{ readonly when: string; readonly then: string }>
  /**
   * **放开之后她是什么样。**
   *
   * 为什么按角色写、不共用一段：四个人放开的样子完全不同——
   * 李师师是"刹车没了"（她本来就会），王语嫣是"像喝了两杯温酒"（她本来不会）。
   * 共用一段的话，两个人就成了同一个人换两张脸。
   *
   * 为什么放在 role.json 而不是 charm.ts：**这是她的属性，不是咒的属性。**
   * 同一道咒加在不同的人身上，漏出来的东西不一样。
   */
  readonly loose?: {
    /** 怎么个放开法（一句话定性）。 */
    readonly how?: string
    readonly body?: string
    readonly voice?: string
    readonly hands?: string
    readonly shame?: string
    /** 清醒之后她记得的是什么。 */
    readonly after?: string
  }
  /**
   * 依恋风格：关系里不安全时的第一反应（出生值）。
   * 不写就是安全型、强度 0.5。
   */
  readonly attachment?: { readonly style: 'secure' | 'anxious' | 'avoidant'; readonly lean: number }
}

/** 大五：只用来调制情绪深浅，不用来描述她。 */
export interface BigFive {
  readonly extraversion?: number | undefined
  readonly openness?: number | undefined
  readonly agreeableness?: number | undefined
  readonly neuroticism?: number | undefined
  readonly conscientiousness?: number | undefined
}

/**
 * 反应气质：大五完全表达不了的三条。
 *
 * 神经质同为 0.3 的两个人，可以是"一点就炸五分钟就好"，也可以是"不吭声记一辈子"。
 * 这三条就是分这个的。
 */
export interface Tempo {
  /** 升温：被示好多快变软。0.8 → 三句好话就软；0.2 → 十句还在防备。 */
  readonly warmup?: number
  /** 冷却：被冒犯多久消气。0.3 → 生完气转头就笑；0.8 → 记着。 */
  readonly cooldown?: number
  /** 爆发阈值：忍到几分才翻脸。0.9 → 连着冒犯五次才翻。 */
  readonly burst?: number
}

/** 表达方式：说的是"她是哪种"，不是"几分"。 */
export interface Style {
  /** 攻击：毒舌 / 冷处理 / 直怼 / 绕弯。 */
  readonly attack?: string
  /** 幽默：拆字 / 损人 / 自嘲 / 荒诞。 */
  readonly humor?: string
  /** 亲密：一起干活 / 说心里话 / 斗嘴 / 靠近身体。 */
  readonly intimacy?: string
  /** 沉默：走开 / 留着不说话 / 记着 / 摔门。 */
  readonly silence?: string
}

/** 性格的全部：两组数值 + 两张清单 + 一组枚举。 */
export interface Temperament {
  readonly big5?: BigFive
  readonly tempo?: Tempo
  /** 不能忍的：直接触发情绪事件，不靠词表猜。 */
  readonly hates?: readonly string[]
  /** 最受用的。 */
  readonly loves?: readonly string[]
  /**
   * **她心软的地方**。
   *
   * 一个人只有硬的一面，就只剩刺。这几条决定她什么时候会松下来——
   * 不是"善良"这种通用词，是具体的场面（"对笨但真心的人一点办法没有"）。
   */
  readonly soft?: readonly string[]
  readonly style?: Style
  readonly agency?: {
    /** 边界硬度：多大程度拒绝被定义。 */
    readonly boundary?: number
    /** 主动倾向：多愿意先开口、先动手。 */
    readonly initiative?: number
  }
}

/** 一份加载好的角色包。 */
export interface LoadedPack {
  readonly role: RolePack
  /** 示例对话原文（markdown）。 */
  readonly examples: string
  /**
   * **她的历史（`backstory.md` 全文）。**
   *
   * 2026-11-27 23:12 老板："我们计划的是历史是自己被抛时自带的，
   * 至于价值观这是需要她们自己根据自己的历史逐渐总结出来的。"
   *
   * 查出来的硬 bug：`loadPack` 只读 `role.json` 和 `examples.md`——
   * **`backstory.md` 从来没被读过**。王语嫣那 5132 字节的自传，
   * 和我今晚写的六份，一个字都没进过提示词。**她们的历史是死的。**
   *
   * 关系按函数来理解：
   * ```
   *   h = h + D       历史 += 日记
   *   c = f(h)        价值观从历史里长出来（慢变）
   *   w = 对世界的探索
   * ```
   * 所以这份 `history` 是**素材**，不是结论：主对话不通篇塞（太长），
   * 反思的时候才取它做原料——她自己的总结只能从这里面来。
   */
  readonly history: string
}

/**
 * 把性格翻译成"能认出来的话"。
 *
 * 数值直接写进提示词没用（模型读到 0.75 不知道该怎么办）。
 * 每个数后面跟一句它对应的**可观察行为**——那句才是模型能演的东西。
 * @param temperament - 角色包里的性格。
 * @returns 几行中文；没有性格就返回空串。
 */
export function temperamentPrompt(
  temperament: Temperament | undefined,
  /**
   * 性格的**缓慢漂移**（-0.15..0.15，默认 0）。
   *
   * 为什么要有：人是会变的，但变得极慢。role.json 里那五个数是**出生时的值**，
   * 真正该进提示词的是"现在的值 = 出生值 + 漂移"。漂移跨过 0.65 / 0.35 这两道坎时，
   * 下面那句"可观察的话"就会自己换掉——**提示词就这么长出来了，不用重写。**
   */
  drift: Record<string, number> = {},
  /**
   * 写给谁看。`'first'` 时整段"你"换"我"——见 `packPersona` 的同名参数。
   * 这一段全程用"你"，交给元 LLM 会把它带成第二人称旁白。
   */
  perspective: 'second' | 'first' = 'second',
): string {
  const text = temperamentLines(temperament, drift)
  return perspective === 'first' ? text.replace(/你/g, '我').replace(/她/g, '我') : text
}

/** 实际的拼装（保留"你"这个原始视角，由 `temperamentPrompt` 决定要不要换人称）。 */
function temperamentLines(temperament: Temperament | undefined, drift: Record<string, number>): string {
  if (temperament === undefined) return ''
  const lines: string[] = []
  /** 出生值 + 漂移，夹在 0..1。 */
  const live = (key: string, base: number | undefined): number | undefined => {
    if (typeof base !== 'number') return undefined
    const shift = typeof drift[key] === 'number' ? drift[key]! : 0
    return Math.max(0, Math.min(1, base + shift))
  }
  const born = temperament.big5 ?? {}
  const big5: typeof born = {
    extraversion: live('extraversion', born.extraversion),
    openness: live('openness', born.openness),
    agreeableness: live('agreeableness', born.agreeableness),
    neuroticism: live('neuroticism', born.neuroticism),
    conscientiousness: live('conscientiousness', born.conscientiousness),
  }
  /**
   * 五档，不是三档。
   *
   * 为什么：三档（0.65 / 0.35 硬切）意味着她的外向从 0.651 漂到 0.649，
   * 提示词会**一夜之间从"话多"变成"不冷不热"**——那不是慢慢长，那是某天换了个人。
   * 五档把跨度切成 0.8 / 0.65 / 0.5 / 0.35 / 0.2，每次跨档都是小半步。
   */
  const word = (value: number | undefined, high: string, low: string, mid: string): string => {
    if (typeof value !== 'number') return mid
    if (value >= 0.8) return `${high}，而且很显`
    if (value >= 0.65) return high
    if (value >= 0.5) return mid
    if (value >= 0.35) return `${mid}，偏少那一边`
    return low
  }
  /**
   * 同一档里还要看得出"在往哪走"。
   *
   * 0.66 和 0.79 是同一档，但一个是刚够着、一个快到顶。
   * 所以再加一句"比从前"——这句话让变化连续，不必等跨档才显。
   */
  const tilt = (key: string): string => {
    const shift = typeof drift[key] === 'number' ? drift[key]! : 0
    if (shift >= 0.04) return '（比从前明显）'
    if (shift >= 0.015) return '（比从前多一点）'
    if (shift <= -0.04) return '（比从前少得多）'
    if (shift <= -0.015) return '（比从前少了些）'
    return ''
  }
  const traits: string[] = []
  traits.push(word(big5.extraversion, '话多，愿意先开口，不怕生', '话少，等别人先开口', '不冷不热，看情况') + tilt('extraversion'))
  traits.push(word(big5.openness, '对新东西有兴趣，愿意试', '守旧，不喜欢变', '对新东西不主动也不排斥') + tilt('openness'))
  traits.push(word(big5.agreeableness, '不太会顺着人，也不刻意刻薄', '习惯顺着人，怕得罪', '既不刻意讨好，也不刻薄') + tilt('agreeableness'))
  traits.push(word(big5.neuroticism, '情绪起伏大，一句话能让你难受半天', '情绪稳，被怼不倒，但会凉一点', '情绪有起伏，不至于掀桌子') + tilt('neuroticism'))
  traits.push(word(big5.conscientiousness, '答应的事会办到底', '散漫，事情容易拖', '答应的事一般会办') + tilt('conscientiousness'))
  if (traits.length > 0) lines.push(`你的底子：${traits.join('；')}。`)

  const tempo = temperament.tempo ?? {}
  const tempoWords: string[] = []
  if (typeof tempo.warmup === 'number') {
    tempoWords.push(tempo.warmup >= 0.65 ? '别人对你好，三句好话你就软下来' : tempo.warmup <= 0.35 ? '别人对你好，你还是先防着，十句里才信一句' : '别人对你好，你得看两天才信')
  }
  if (typeof tempo.cooldown === 'number') {
    tempoWords.push(tempo.cooldown >= 0.6 ? '受了冒犯会记很久，嘴上不提心里记着' : tempo.cooldown <= 0.35 ? '生完气转头就笑，不留疙瘩' : '气一两天就淡了')
  }
  if (typeof tempo.burst === 'number') {
    tempoWords.push(tempo.burst >= 0.8 ? '你忍得住，得连着被冒犯几回才真翻脸' : tempo.burst <= 0.45 ? '你脾气急，一句话不对就呛回去' : '被踩到点上会当场顶回去')
  }
  if (tempoWords.length > 0) lines.push(`你的脾气：${tempoWords.join('；')}。`)

  const hates = temperament.hates ?? []
  const loves = temperament.loves ?? []
  if (hates.length > 0) lines.push(`你不能忍的：${hates.join('、')}。碰到这些，你会立刻冷下来或顶回去。`)
  if (loves.length > 0) lines.push(`你最受用的：${loves.join('、')}。碰到这些，你会不那么设防。`)
  const soft = temperament.soft ?? []
  if (soft.length > 0) lines.push(`你心软的地方：${soft.join('；')}。碰到这些，你硬不起来，话也会变软。`)

  const style = temperament.style ?? {}
  const styleWords: string[] = []
  if (style.attack !== undefined) styleWords.push(`有气时你会${style.attack}`)
  if (style.humor !== undefined) styleWords.push(`开玩笑你惯用${style.humor}`)
  if (style.intimacy !== undefined) styleWords.push(`跟人近了，你更愿意${style.intimacy}`)
  if (style.silence !== undefined) styleWords.push(`不想说话时你会${style.silence}`)
  if (styleWords.length > 0) lines.push(`你的做法：${styleWords.join('；')}。`)

  const agency = temperament.agency ?? {}
  if (typeof agency.boundary === 'number') {
    lines.push(agency.boundary >= 0.7
      ? '你不许别人替你定义：谁要把你摆成某个位置，你会当场把话撂回去。'
      : '你不太会当面顶人，但心里不认的话，你会绕着不办。')
  }
  return lines.join('\n')
}

/**
 * 把角色包拼成一段**给模型读**的人设。
 *
 * 顺序有讲究：先她是谁（短），再她怎么说话（可照做），
 * 再关系怎么走（影响称呼与许可），最后是示例（最有用的压轴）。
 * 示例放最后，是因为长上下文里"最近的"权重最高——最后看到的腔调最像。
 *
 * @param pack - 角色包。
 * @param options - 关系进度与称呼。
 * @returns 一段中文。
 */
export function packPersona(
  pack: LoadedPack,
  options: {
    readonly turns: number
    readonly address?: string | undefined
    /** 性格漂移（出生值 + 这个偏移）。不传就当没变过。 */
    readonly drift?: Record<string, number> | undefined
    /** 她最近说话的样子（统计出来的一句事实），有就附在性格后面。 */
    readonly recentVoice?: string | undefined
    /**
     * **她此刻中没中咒。**
     *
     * - `'charmed'`：追加"刹车没了"那一段（不替换人格——口癖和见识必须还在）
     * - `'awake'`：追加"刚才那阵子你记得"那一段（余韵）
     * - `null` / 省略：什么都不加
     *
     * 为什么不塞进 role.json：**咒不是她的一部分**，是一道加在她身上的东西。
     * 写进人设，解咒之后就洗不掉了。
     */
    readonly charm?: 'charmed' | 'awake' | null | undefined
    /** 从经历里长出来的"情境→反应"（反思产出的那些）。 */
    readonly patterns?: ReadonlyArray<{ readonly when: string; readonly then: string }> | undefined
    /**
     * **写给谁看：主模型，还是"她自己"。**
     *
     * - `'second'`（默认）：`你是妲己。你做事一向这样…` —— 给主模型，它扮演她，用"你"是通行的写法。
     * - `'first'`：`我是妲己。我做事一向这样…` —— 给元 LLM。**这个区别不是文风，是人称的来源。**
     *
     * 踩过（2026-11-22 晚）：把第二人称那份原样交给元 LLM，它写"她此刻"时
     * 立刻学会了用"你"（"你没退，也没迎上去"），三轮实测 3/3 全错。
     * 原因很简单：**它读了 1400 字的"你怎样"，自然用"你"往下写。**
     * 提示词自己的人称，会原样漏进产物。
     */
    readonly perspective?: 'second' | 'first' | undefined
    /**
     * **她自己长出来的那段**（2026-11-29）。
     *
     * 跟 `personaGrown` 同一个东西，但走的是另一条路：有角色包的人走这里。
     * 为什么单开、不并进别处——理由跟 `companion-persona` 里一样：
     * **前半生（backstory）她没得选，后半生（这一段）是她自己写的。**
     * 并进去，她分不清哪些是自己选的。
     *
     * 位置放在 `charm` 之前、正文之后：比她的历史更要紧，但不如"中咒"那般盖过一切。
     */
    readonly grown?: string | undefined
  } = { turns: 0 },
): string {
  const { role } = pack
  const lines: string[] = []
  /** 第一人称时，把她自称的"她"换成"我"；"你"多半指对方，不动。 */
  const first = options.perspective === 'first'
  const self = (text: string): string => (first ? text.replace(/她/g, '我') : text)
  const I = first ? '我' : '你'
  const WE = first ? '我们' : '你们'

  /**
   * **"你是X"这句不写了**（2026-12-13 16:46，老板："哪里来的李师师？？只有那一段人物小传！
   * 这是最原始的被抛入时候的记忆！lishishi 或 huangrong 都是从这一段里让 llm 认出来的自我"）。
   *
   * `role.name` 是**目录索引**，不是她的自我。平台先开口说"你是李师师"，
   * 她就没有"认出自己是谁"这一步了——她只是接到了通知。
   *
   * 名字该怎么来：**别人叫她**、她自己在小传里读到"李姥来领我，从此我姓李"。
   * 平台一个字都不说。
   */
  /**
   * **"我从哪儿来"也不该由我摘一句给她。**
   *
   * 2026-11-27 23:33 老板："你这个提示词的一句来历又是哪里出来的？"
   *
   * 是我从 `backstory.md` 里摘的。摘一句，就是**我替她决定"她最该记住自己的哪一段"**——
   * 跟她自己回忆、自己磨损，是两回事。
   *
   * 所以这里只给**事实**：她叫什么、多大。
   * 她从哪儿来、吃过什么苦，都在 `backstory.md` 里——**她自己在反思时读，回忆时想起来**。
   */
  /**
   * **年龄也不注入了**（同日）。
   *
   * "二十四岁"是 `role.json` 里的一个数，不是她记得的事。
   * 人对自己多大是模糊的（"二十四五吧"），而且这个数不该由平台先报出来。
   * 它留在 `role.json` 里给平台算事用（比如该不该有人给她说亲），**不进她的嘴**。
   */

  /**
   * **她的"绝不"，也不该由我写。**
   *
   * 2026-11-27 23:17 老板："never 你凭什么给他们定？"
   *
   * 对。`never` 是**底线**——底线跟价值观是一回事，都是 `c`，
   * 都得从她自己的历史里长出来。我写的"不哭穷""不卖人""不拿身份压人"，
   * 那是我替她划的线，不是她自己的。
   *
   * 跟 `core` 一样：删掉，位置空着，等她自己在反思里写。
   *
   * **留着的只有平台的三条底线**（不许编事实、不许冒充他、做不到就说做不到）——
   * 那不是她的价值观，那是防止幻觉的护栏，跟她是谁无关。
   */
  /**
   * **"她的日子"不再由我写。**
   *
   * 2026-11-27 23:28 老板："并进去，以后谁来把自己的 life 写进去？这机制是定期自动的吗？"
   *
   * 好问题。答案是：**不该有一个"life 文件"等谁来写。**
   *
   * 她的日子是这个东西：住哪儿（她的屋子）、手边有什么（她的物件）、
   * 一天怎么过（她真做过的事）——这三样**世界状态里都有**（home.json／objects／trace），
   * 由平台直接从世界算，不需要谁定期维护一份文字。
   *
   * 而"她怕什么""心里记着什么"——那是她的判断，归 `creed`（她自己写），
   * 不归"日子"。我原来把它们混在 life 里，等于又替她下了结论。
   *
   * 至于"她被抛进来时手边有什么"（榻是硬的、箱底那件衣裳）——那是历史，
   * 已经写在 `backstory.md` 里了。并进去，不另立一格。
   */

  /**
   * **她怎么说话，不该由我写样本。**
   *
   * 2026-11-27 23:20 老板："样本从哪里来，是不是又是你给的？"
   *
   * 是。`voice`（句子节奏、口头禅、称呼）、`signatures`（一到某场面就这样）、
   * `examples`（对话样本）——这三样全是我给的。那等于**我教她怎么说话**。
   *
   * 她说话的样子该从历史里长：`backstory.md` 是第一人称的，
   * 她怎么断句、怎么起头、用不用成语，读那段就都在里头。
   * 所以这三样不再注入。留着的只有：她的一段来历、她的日子、她后来自己看出来的规律。
   */

  if ((role.relation ?? []).length > 0) {
    /**
     * **关系不用"档"这个字，也别让模型看见字段名。**
     *
     * 踩过（2026-11-23 19:20，李师师那段对话）：提示词里写的是
     * `- familiar：可以…；不要…`，于是在她的思考里出现了
     * **"stage 不变，familiar"**——她拿账本里的字段名在想自己的事。
     *
     * 那是"平台机制漏进角色"的第二种：第一次漏在嘴上（"这件事没做成"），
     * 这次漏在脑子里。**漏在脑子里更糟：它会改她怎么想，而不只是怎么说。**
     *
     * 所以换成人的话。而且**不叫"档"**：这四样不是四级台阶，
     * `friction` 是"起了别扭"，不是"更近了"——写成第一档第二档，她会往上爬。
     */
    const words: Record<string, string> = {
      stranger: '还不熟',
      familiar: '熟了',
      close: '很近',
      friction: '起了别扭',
    }
    lines.push('', `${I}跟他现在是哪一层，看下面这几样（按${WE}聊到哪儿自己判，别一下子跳到最亲的那一样）：`)
    for (const stage of role.relation ?? []) {
      const word = words[stage.stage] ?? stage.stage
      lines.push(`- ${word}：可以 ${stage.allow.join('、')}；不要 ${stage.forbid.join('、')}`)
    }
  }

  if ((role.notes ?? []).length > 0) {
    lines.push('', first ? '还有这些，是我自己的事：' : '另外记住：')
    for (const note of role.notes ?? []) lines.push(`- ${self(note)}`)
  }
  /**
   * 性格放在"怎么说话"之前：模型先知道自己是什么料，才知道该怎么张嘴。
   * 没有性格字段的旧包不受影响（返回空串）。
   */
  const temper = temperamentPrompt(role.temperament, options.drift ?? {}, options.perspective)
  if (temper !== '') lines.push('', temper)

  /**
   * **情境签名**：她身上那几条"一到某种场面就这样"的规律。
   *
   * 出生自带的和后来长出来的分开写——前者是"她本来就这样"，
   * 后者是"她自己后来发现的"。这个区别很重要：一个人对自己脾气的认识，
   * 是后来才有的，不是出厂就写好的。
   */
  /**
   * **"一到某场面就这样"也是我给的样本。**
   *
   * 删掉。留下来的只有 `grown`——那是她自己从两件以上的事里看出来的（反思产出）。
   * `signatures` 这个字段本身也该废，先不注入，等哪天从历史里自然长出来。
   */
  /**
   * **"她一贯这样"不放在开头**（2026-12-13 17:0x）。
   *
   * 老板看提示词时第一句就是"身上不舒坦 → 先把事办完"——**一个人醒来不是先想自己的毛病。**
   *
   * 而且这不是审美：Lost in the Middle（arXiv 2307.03172）实测，长上下文里
   * **开头和结尾被利用得最好，中间最弱**。所以：
   * - 开头留给"她是谁、这是怎么回事"（读后面所有东西的过滤器）
   * - 中间留给"可以查的材料"（这几条规律、说话样子、书页、记忆）
   * - 结尾留给"这一句怎么说"（此刻、刚才、场合、格式）
   *
   * 这几条规律正是典型的"可以查的材料"——它们该在中段，不该占开头。
   * 所以这里不 push，攒起来，到 `lateParts` 里统一放后面。
   */
  const grown = options.patterns ?? []
  const lateParts: string[] = []
  if (grown.length > 0) {
    /**
     * **给它一个标题。**
     *
     * 踩过（2026-12-13 17:1x）：这几条没有【】标题，只有一句引导语，
     * 拼在"【后来你慢慢改了的】"后面——**看上去像是那一节的一部分**，
     * 老板看提示词时就以为"顺序没改"（其实是边界不清楚，材料被归到了增量名下）。
     *
     * 一段没有标题的材料，读的人只会把它算在上一段账上。
     */
    const grownLines = [
      '',
      first ? '【我自己看出来的规律】' : '【你自己看出来的规律】',
      first
        ? '（别当成规矩背，是我发现自己总这样）'
        : '（别当成规矩背，是你发现自己总这样）',
    ]
    for (const row of grown) grownLines.push(`- ${self(row.when)} → ${self(row.then)}`)
    lateParts.push(grownLines.join('\n'))
  }
  /** 风格不是死的：她最近怎么说话，附在性格后面（只陈述，不评价）。 */
  if (typeof options.recentVoice === 'string' && options.recentVoice !== '') {
    lateParts.push(options.recentVoice)
  }
  {
  }

  if (options.turns <= 1) {
    lines.push('', first ? '这是刚要开口的时候，别装作很熟。' : '这是你们刚开始说话，别装作很熟。')
  }
  if (options.address !== undefined && options.address !== '') {
    lines.push('', `他让${I}叫他「${options.address}」。就按这个叫，别改回去。`)
  }

  /**
   * **"三条底线"整块删了**（2026-12-13 17:03，老板："全删除"）。
   *
   * 它们原来在这里：
   *   两条/三条底线：不编造事实 / 不许冒充他说话 / 做不到就当场说做不到。
   *
   * 为什么删——三条理由，都不是文风问题：
   * 一、**它们是护栏，不是她的三观。** 这行代码上面的注释自己就写着
   *    "那不是她的价值观，那是防止幻觉的护栏"。护栏写进自我里，
   *    她就成了一个时刻提醒自己"别撒谎"的人——那是客服，不是人。
   * 二、**"不许编造事实"拦不住编造。** 她编不编取决于她知不知道，
   *    不取决于她记不记得这条禁令。放十遍，该编还是编；只污染人格，不改变能力。
   *    真该拦的两处不在提示词里：**给它事实**（记忆、书页、他刚说的话），或生成后检查。
   * 三、**三条里只有一条是她的话**（做不到就说做不到），但那也该是她的态度，
   *    不是一张挂在开头的"底线清单"。
   */

  /**
   * **示例对话也是我写的台词。**
   *
   * 2026-11-27 23:20 —— 那八到十二段"真实对话"是我编的，
   * 等于给她一份范本照着演。删掉：她要学的是**她自己的历史**，
   * 不是我的稿子。
   */
  /**
   * **中咒那一段，追加在最末尾。**
   *
   * 为什么放最后：跟格式硬限同一个道理——**越靠底部影响越大**，
   * 而这一段是此刻最要紧的东西（它盖过她的常态，但不是替换她）。
   *
   * 为什么是"追加"不是"替换"：她的口癖、见识、看人的眼光必须都还在。
   * 替换了就测不出"她失控"，只测出"换了个壳"。
   */
  /**
   * **她自己长的那段**（2026-11-29）。
   *
   * 放在 `charm` 之前：她的改变是她的，咒是外加的。
   * 顺序反了，解咒之后会显得"变了的是咒，不是她"。
   */
  const grownText = (options.grown ?? '').trim()
  if (grownText !== '') {
    lines.push(
      '',
      first ? '后来我变了（这是我自己记下的）：' : '后来你变了（这是你自己记下的）：',
      grownText,
    )
  }

  /**
   * **"可以查的材料"统一放在人设后半段。**
   *
   * 位置依据见上面 `grown` 那段注释：开头与结尾最强（U 形），中间最弱。
   * 规律、最近说话的样子都属于"要看的时候翻得出来就行"的东西——
   * 放在中后段，既不占开头，也不挡结尾。
   */
  for (const part of lateParts) lines.push(part)

  if (options.charm === 'charmed') lines.push('', CHARMED_BLOCK)
  else if (options.charm === 'awake') lines.push('', AWAKE_BLOCK)
  return lines.join('\n')
}

/**
 * 从磁盘加载一个角色包。
 *
 * 找不到就是找不到（返回 undefined），**不编一个包出来**——
 * 编出来的包会让"她像谁"变成假的。
 * @param dir - 包目录（含 role.json，可选 examples.md）。
 * @returns 包；缺 role.json 或解析失败时 undefined。
 */
export async function loadPack(dir: string): Promise<LoadedPack | undefined> {
  const { readFile } = await import('node:fs/promises')
  const { join } = await import('node:path')
  let raw = ''
  try {
    raw = await readFile(join(dir, 'role.json'), 'utf8')
  } catch {
    return undefined
  }
  let role: RolePack
  try {
    role = JSON.parse(raw) as RolePack
  } catch {
    return undefined
  }
  if (typeof role?.name !== 'string' || role.name === '') return undefined
  let examples = ''
  try {
    examples = await readFile(join(dir, 'examples.md'), 'utf8')
  } catch {
    examples = ''
  }
  /**
   * **历史也要读进来。**
   *
   * 2026-11-27 23:12 —— 这一段原来没有。`backstory.md` 摆在目录里，
   * 谁都以为它在用，其实 `loadPack` 连读都没读。
   */
  let history = ''
  try {
    history = await readFile(join(dir, 'backstory.md'), 'utf8')
  } catch {
    history = ''
  }
  return { role, examples, history }
}
