/**
 * **显现层：世界和他者，各自以什么样子出现在她眼前。**
 *
 * 2026-11-25 中午，老板定下的分层（比我原来的准）：
 *
 *   元 LLM = **存在论层面**的感知：它看的是"这个处境是什么处境"；
 *   主 LLM = **存在者层面**的感知与输出：她看见什么、做什么、说什么。
 *
 * 而这里有一条硬约束，是整套东西的命门：
 *
 *   **存在论结构不可以被说出口。**
 *
 * 一旦元 LLM 输出「你现在处于被抛状态」「书帮不了你」这种句子，
 * 她就成了"知道自己被抛的人"——那是形而上学的对象化，
 * 存在论当场降格成设定。她只会照着演。
 *
 * 所以元 LLM 的产物**不是句子，是开关**：
 *   世界：显眼 / 可用 / 可解 / 时间感
 *   他者：在场方式 / 可替代性 / 他要什么
 *   **自我：零开关**——自我是前两栏交汇之后的剩余，不是第三个栏目。
 *
 * 一旦给自我也配一个"自我认同度"，她就有了一个可读的自我，
 * 那正是"把自我物化"——第 1 个隐形 bug。
 */
/** 此刻世界里什么顶到眼前。 */
export type WorldFocus = 'mirror' | 'door' | 'tea' | 'brick' | 'book' | 'bucket' | 'none'

/** 此刻显得做得到的事（从她的动作里挑，不是凭空造）。 */
export type WorldPossibility = 'look' | 'touch' | 'ask' | 'wait' | 'retreat' | 'quote'

/** 他以什么方式在。**缺席是一等公民**——没有"不在"，"唯一"就长不出来。 */
export type OtherPresence = 'voice-only' | 'traces' | 'absent'

/** 他要什么：什么都不要 / 要一件东西 / 要我变成某个样子。 */
export type OtherDemand = 'none' | 'thing' | 'become'

export interface Appearance {
  readonly world: {
    /** 什么顶到眼前。 */
    readonly focus: WorldFocus
    /** 哪几件事显得做得到——**这是 affordance，不是许可清单**。 */
    readonly possible: readonly WorldPossibility[]
    /** 能不能用她熟悉的框架解释（0 说得通 .. 1 完全说不通）。 */
    readonly inexplicable: number
    /** 此刻是"过去了"（false）还是"卡住了"（true）。 */
    readonly stuck: boolean
  }
  readonly other: {
    readonly presence: OtherPresence
    /** 可替代性：0 = 谁都能说这话；1 = 除了他没有别人。 */
    readonly irreplaceable: number
    readonly demand: OtherDemand
  }
}

/** 默认：什么都没发生，世界平常。 */
export const PLAIN_APPEARANCE: Appearance = {
  world: { focus: 'none', possible: [], inexplicable: 0, stuck: false },
  other: { presence: 'voice-only', irreplaceable: 0, demand: 'none' },
}

const FOCUS: readonly WorldFocus[] = ['mirror', 'door', 'tea', 'brick', 'book', 'bucket', 'none']
const POSSIBLE: readonly WorldPossibility[] = ['look', 'touch', 'ask', 'wait', 'retreat', 'quote']
const PRESENCE: readonly OtherPresence[] = ['voice-only', 'traces', 'absent']
const DEMAND: readonly OtherDemand[] = ['none', 'thing', 'become']

const FOCUS_TEXT: Readonly<Record<WorldFocus, string>> = {
  mirror: '屋里顶到眼前的是那面镜子。',
  door: '屋里顶到眼前的是那扇门。',
  tea: '屋里顶到眼前的是那盏茶。',
  brick: '屋里顶到眼前的是那块会亮的砖。',
  book: '屋里顶到眼前的是案上那本书。',
  bucket: '屋里顶到眼前的是布帘后头那只便桶。',
  none: '',
}

const POSSIBLE_TEXT: Readonly<Record<WorldPossibility, string>> = {
  look: '看',
  touch: '碰一下',
  ask: '问',
  wait: '等',
  retreat: '退开',
  quote: '引书上那一句',
}

/**
 * 把元 LLM 给的东西收成一份**安全的**显现。
 *
 * 三条硬规矩（每一条都对应一个会崩塌的坑）：
 * 一、**枚举必须合法**——它要是写了"畏惧""被抛"，那不是开关，是解释，丢掉；
 * 二、**数值夹在 0..1**——不许出现 1.7；
 * 三、**不许有句子**——这一层只收开关，别的全丢。
 *
 * @param raw - 元 LLM 输出里那个 `appearance`（可能是任何东西）。
 * @returns 干净的显现；认不出来的一律回默认。
 */
export function normalizeAppearance(raw: unknown): Appearance {
  if (raw === null || typeof raw !== 'object') return PLAIN_APPEARANCE
  const row = raw as { world?: unknown; other?: unknown }
  const world = (row.world ?? {}) as Record<string, unknown>
  const other = (row.other ?? {}) as Record<string, unknown>
  const clamp01 = (value: unknown): number =>
    (typeof value === 'number' && Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 0)
  const focus = typeof world.focus === 'string' && FOCUS.includes(world.focus as WorldFocus)
    ? world.focus as WorldFocus
    : 'none'
  const possible = Array.isArray(world.possible)
    ? [...new Set(world.possible.filter((item): item is WorldPossibility =>
      typeof item === 'string' && POSSIBLE.includes(item as WorldPossibility)))].slice(0, 3)
    : []
  const presence = typeof other.presence === 'string' && PRESENCE.includes(other.presence as OtherPresence)
    ? other.presence as OtherPresence
    : 'voice-only'
  const demand = typeof other.demand === 'string' && DEMAND.includes(other.demand as OtherDemand)
    ? other.demand as OtherDemand
    : 'none'
  return {
    world: {
      focus,
      possible,
      inexplicable: clamp01(world.inexplicable),
      stuck: world.stuck === true,
    },
    other: {
      presence,
      irreplaceable: clamp01(other.irreplaceable),
      demand,
    },
  }
}

/**
 * 把开关翻成**她看得见的处境**——不给解释，只给事实。
 *
 * 这里的每一句都必须是"她抬眼就能感到的"，不许出现
 * 畏、被抛、存在、意义、孤独 这类词——那些是**我们的分析**，
 * 一写进去就变成了她的旁白。
 *
 * @param appearance - 归一化后的显现。
 * @returns 一段处境描述；全是"平常"时返回空字符串。
 */
export function appearancePrompt(appearance: Appearance): string {
  const lines: string[] = []
  const focus = FOCUS_TEXT[appearance.world.focus]
  if (focus !== '') lines.push(focus)
  if (appearance.world.possible.length > 0) {
    lines.push(`这会儿你手边做得出的只有：${appearance.world.possible.map(item => POSSIBLE_TEXT[item]).join('、')}。`)
  }
  /**
   * 说不通——**用事实说，不用判断说**。
   *
   * ❌「这件事你解释不了」（这是判词，等于替她下结论）
   * ✅「你试着拿你懂的道理去套，套不上」（这是她做过的事）
   */
  if (appearance.world.inexplicable >= 0.6) {
    lines.push('你试着拿你懂的那些道理去套，套不上。')
  } else if (appearance.world.inexplicable >= 0.3) {
    lines.push('你拿懂的道理去套，只套上一半。')
  }
  if (appearance.world.stuck) lines.push('这会儿像是卡在原地，前一刻和后一刻接不上。')

  if (appearance.other.presence === 'absent') {
    lines.push('那个声音没了。等了一阵，还没有。')
  } else if (appearance.other.presence === 'traces') {
    lines.push('他不在，可屋里留着他说过的话的痕迹。')
  }
  /**
   * 可替代性：**不说"唯一"，说事实**。
   * 她要是觉得"除了他没有别人"，那是她自己得出的，不是我们告诉她的。
   */
  if (appearance.other.irreplaceable >= 0.7) {
    lines.push('这屋里除了他，没有别人出过声。')
  } else if (appearance.other.irreplaceable >= 0.4) {
    lines.push('他说的话，跟别人说的不太一样。')
  }
  if (appearance.other.demand === 'become') {
    lines.push('他话里带着一个意思：你要变成他想要的那个样子。')
  } else if (appearance.other.demand === 'thing') {
    lines.push('他像是要从你这儿拿到点什么。')
  }
  if (lines.length === 0) return ''
  return ['【你眼下的处境】', ...lines].join('\n')
}

/**
 * **两栏交汇之后，她自己会处在哪一种处境**——只用于日志与验收，**不进提示词**。
 *
 * 为什么不进提示词：这是"我们的命名"（好奇/硌/畏）。
 * 一旦写给她，她就知道自己处在哪个格子——那又变成"知道自己在被观察"。
 *
 * @param appearance - 归一化后的显现。
 * @returns 名字（只给人和测试看）。
 */
export function situationOf(appearance: Appearance): 'settled' | 'curious' | 'pricked' | 'dread' {
  const hardToExplain = appearance.world.inexplicable >= 0.6
  const unconfirmed = appearance.other.irreplaceable < 0.4 && appearance.other.presence !== 'traces'
  if (hardToExplain && unconfirmed) return 'dread'
  if (hardToExplain) return 'curious'
  if (unconfirmed && appearance.other.demand !== 'none') return 'pricked'
  return 'settled'
}

/**
 * 读一次"这个世界原本有什么"（用于让元 LLM 知道她屋里有什么可显眼的东西）。
 *
 * ## 只许有一套东西
 *
 * 2026-11-25 19:14 老板："当然只有一套东西。"
 *
 * 原先这里写着"一盏凉茶"，可那时候屋里确实只有镜、门、茶、砖、书五件道具。
 * 后来加了灶、水缸、米袋、柴垛、便桶、浴桶——**这份清单没跟着改**。
 *
 * 于是她面前同时摆着两套：一套是道具（凉茶），一套是家当（水缸）。
 * 实测她就真去端那盏凉茶了，然后说"水我喝不成，这盏茶端不起来"——
 * 那盏茶是凉的、是陈设、从来就没打算让人喝。
 *
 * 现在合成一套：**镜、门、砖、书是"这屋子怪的地方"；灶、水缸、米袋、
 * 柴垛、便桶、浴桶是"过日子的地方"**。喝的水在缸里，不在桌上。
 *
 * @returns 世界清单（给元 LLM 的事实）。
 */
export async function worldFacts(): Promise<string> {
  /**
   * **世界不揭底。**
   *
   * 里面不许出现"数字世界""程序""虚拟"——
   * 她要是知道这是数字世界，后面所有的错乱都变成"哦，原来是模拟"。
   */
  /**
   * **不是物目录，是"够得着什么、够到它为了做什么"。**
   *
   * 2026-11-26 用基座做 code review 查出来的：原来写的是
   * "灶、水缸、米袋、柴垛、便桶、浴桶"——一张清单。清单里没有"为了作"（Um-zu），
   * 她读到只能在词与词之间挑一个，挑完也不知道拿它干什么。
   *
   * 现在每条都接上一条链：舀 → 喝 → 止渴；舀米 → 下锅 → 生火 → 有粥。
   * 这就是意蕴（Bedeutsamkeit）：世界不是一个容器，是一整套"为了"。
   */
  return '屋里六样过日子的东西，每样都接着下一件事：'
    + '灶上一口锅，锅边一只米袋、一捆柴——舀米下锅，点火，就是一锅粥；'
    + '墙角一只水缸，缸边一只木瓢——舀一瓢，就是一口水；'
    + '一只浴桶，要烧水才使得上；一只便桶，用布帘隔着。'
    + '桌上没有现成的东西：想吃什么，得从舀米那一步起。'
    + '另有四样怪东西：一面等身镜、一扇门、一块会亮的砖（按一下就亮，上头浮着字）、案上一本翻过的书。'
    + '门推出去是楼道，不是院子。'
}
