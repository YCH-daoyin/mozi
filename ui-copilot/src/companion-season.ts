/**
 * 天冷这件事。
 *
 * 为什么现在要做：世界用的是**真实时间**（对过表了）。而今天是十一月下旬。
 * 一个只穿单衣的人站在这间有窗的屋里，**她的处境自己会变坏**——
 * 不需要谁给她派任务，日历就是那个推手。
 *
 * 这一层刻意做得很薄，只回答三个问题：
 *
 * 一、**外面冷到几分**（只跟日期有关，跟她无关）；
 * 二、**她身上有多暖**（衣 + 有没有烧炭 + 屋子挡一点）；
 * 三、**差多少**——差得越多，她越坐不住。
 *
 * 三条硬规矩：
 *
 * 1. **冷不扣血。** 这是"状态"，不是"血条"。
 *    出去看的结论很一致：惩罚一旦即时、可见、致命，读者就只剩"喂饭"这一个动作了。
 *    冷的代价是**她做着别的事时不舒服**，不是她快死了。
 * 2. **天气只给一句事实，不给建议。**"窗纸透进来的风是硬的"——
 *    至于添炭还是缝衣还是忍着，那是她的事。
 * 3. **不替她算账。** 炭还剩几筐可以报（那是手边数得清的东西），
 *    但"再冷三天你就扛不住了"这种话不许出现——那是平台在替她害怕。
 *
 * @module ui-copilot/companion-season
 */

/** 一个节气，和它对应的寒意（0 = 不冷，1 = 冻得受不了）。 */
interface Term {
  readonly month: number
  readonly day: number
  readonly name: string
  readonly chill: number
}

/**
 * 二十四节气里她认得的那些，加上对应的寒意。
 *
 * 寒意不是平均分出来的：**北方的冷是"立冬之后一天一个样"**，
 * 十一月下旬只是早晚凉，真正难熬是十二月下旬到一月（冬至、小寒、大寒）。
 * 所以这条曲线在冬三月里是斜的，不是平的。
 */
const TERMS: readonly Term[] = [
  { month: 1, day: 6, name: '小寒', chill: 1.0 },
  { month: 1, day: 20, name: '大寒', chill: 1.0 },
  { month: 2, day: 4, name: '立春', chill: 0.82 },
  { month: 2, day: 19, name: '雨水', chill: 0.65 },
  { month: 3, day: 6, name: '惊蛰', chill: 0.42 },
  { month: 3, day: 21, name: '春分', chill: 0.25 },
  { month: 4, day: 5, name: '清明', chill: 0.12 },
  { month: 4, day: 20, name: '谷雨', chill: 0.05 },
  { month: 5, day: 6, name: '立夏', chill: 0.0 },
  { month: 6, day: 21, name: '夏至', chill: 0.0 },
  { month: 7, day: 23, name: '大暑', chill: 0.0 },
  { month: 8, day: 8, name: '立秋', chill: 0.08 },
  { month: 8, day: 23, name: '处暑', chill: 0.12 },
  { month: 9, day: 8, name: '白露', chill: 0.18 },
  { month: 10, day: 8, name: '寒露', chill: 0.26 },
  { month: 10, day: 23, name: '霜降', chill: 0.32 },
  { month: 11, day: 7, name: '立冬', chill: 0.4 },
  { month: 11, day: 22, name: '小雪', chill: 0.45 },
  { month: 12, day: 7, name: '大雪', chill: 0.72 },
  { month: 12, day: 22, name: '冬至', chill: 0.88 },
]

/** 此刻的天。 */
export interface Sky {
  /** 节气名（她认得的说法，不是"第 47 周"）。 */
  readonly term: string
  /** 外面冷到几分（0-1）。 */
  readonly chill: number
}

/**
 * 今天是哪个节气、外面多冷。
 *
 * 只按公历月日推，不看年份——她要过的是"冬天"，不是"2026 年的冬天"。
 *
 * @param at - 现在。
 * @returns 节气与寒意。
 */
export function skyOf(at: number): Sky {
  const date = new Date(at)
  const month = date.getMonth() + 1
  const day = date.getDate()
  const key = month * 100 + day
  /** 找最后一个"已经过了"的节气；年初还没到小寒就沿用去年的大寒。 */
  let current: Term = TERMS[TERMS.length - 1] ?? { month: 1, day: 1, name: '大寒', chill: 1 }
  for (const term of TERMS) {
    if (term.month * 100 + term.day <= key) current = term
  }
  if (key < 106) current = { month: 1, day: 1, name: '冬至后', chill: 1 }
  return { term: current.name, chill: current.chill }
}

/** 她身上穿的和屋里烧的。 */
export interface Wear {
  /** 最厚的那件：0 = 单衣，1 = 夹衣，2 = 棉袄。 */
  readonly coat: 0 | 1 | 2
  /** 屋里这会儿有没有炭火。 */
  readonly burning: boolean
}

/**
 * 她身上有多暖（0-1）。
 *
 * 分三块，各管一截：
 * - **衣**是底子（单衣 0.15 / 夹衣 0.35 / 棉袄 0.6）；
 * - **炭**是短时的（+0.25，烧一天）；
 * - **屋子**自己挡一点（+0.1）——有墙有窗，总比街上强。
 */
export function warmthOf(wear: Wear): number {
  const coat = wear.coat === 2 ? 0.6 : wear.coat === 1 ? 0.35 : 0.15
  return Math.min(1, coat + (wear.burning ? 0.25 : 0) + 0.1)
}

/**
 * 还差多少暖。
 * @param chill - 外面多冷。
 * @param warmth - 她身上多暖。
 * @returns 0（够了）到 1（冻得受不了）。
 */
export function coldOf(chill: number, warmth: number): number {
  return Math.max(0, Math.min(1, chill - warmth))
}

/**
 * 冷，用她身上能觉出来的话说。
 *
 * 不写"寒冷值 0.45"，也不写"建议添衣"。
 * 只写**这一刻身体上具体发生的事**：脚先凉、手指僵、坐不住。
 *
 * @param cold - 还差多少暖。
 * @returns 一句话；不冷就是空串。
 */
export function coldLine(cold: number): string {
  if (cold < 0.08) return ''
  if (cold < 0.22) return '窗纸透进来的风是硬的。坐久了脚先凉。'
  if (cold < 0.4) return '手指僵，写字得先呵一口气才握得住笔。'
  if (cold < 0.58) return '冷得坐不住，得站起来走两步，走到哪儿都还是这股凉。'
  return '这屋里待不住人了。哈出来的气是白的。'
}

/**
 * 天气 → 给她的一段事实。
 *
 * **天气永远只有一句。**它不是主角，是这个世界的底噪——
 * 一个每天都要念三遍天气的世界，跟她没关系，只跟播报有关。
 *
 * @param sky - 此刻的天。
 * @param cold - 还差多少暖。
 * @returns 一段话；春夏不冷的时候只给节气名。
 */
export function skyPrompt(sky: Sky, cold: number): string {
  const line = coldLine(cold)
  if (line === '') return sky.chill < 0.06 ? '' : `${sky.term}了。`
  return [`${sky.term}了。`, line].join('')
}

/**
 * **屋里此刻多少度。**
 *
 * 这一条是身体模型缺的那块：皮温原先只有一个写死的设定点，
 * 所以天冷了、火生上了、棉袄穿上了，身上一点变化都没有——
 * 冷了只是嘴上说冷。
 *
 * 三层叠加：
 * · **外面**：节气寒意换算成温度（chill 1.0 约 −10℃，chill 0 约 25℃）；
 * · **进到屋里**：有墙有窗，挡掉一部分（+8℃）；
 * · **人身上**：一盆炭 +6℃，夹衣 +2℃，棉袄 +4℃。
 *
 * 这不是气象学，是"屋里暖不暖"的算术。够用，而且每项都能说清。
 *
 * @param sky - 此刻的天。
 * @param burning - 炭盆烧着没有。
 * @param coat - 最厚的那件（0 单 / 1 夹 / 2 棉）。
 * @returns 屋里的大致温度（℃）。
 */
export function ambientOf(sky: Sky, burning: boolean, coat: 0 | 1 | 2, windowPaper = 1): number {
  const outdoor = 25 - 35 * sky.chill
  const room = outdoor + 8
  const fire = burning ? 6 : 0
  const cloth = coat === 2 ? 4 : coat === 1 ? 2 : 0
  /**
   * **窗纸破了，屋里就漏风。**
   *
   * 这一条让"她糊窗"变成一件有后果的事：窗纸 1.0 时挡住的这 8℃ 里，
   * 有 3℃ 是它挡的；破到 0，屋里直接少三度。
   *
   * 冬天这三度就是"坐得住"和"坐不住"的差别。
   */
  const draft = -3 * (1 - Math.min(1, Math.max(0, windowPaper)))
  return room + fire + cloth + draft
}

/**
 * 环境温度 → 体表温度会稳定在多少。
 *
 * 平静时皮温 33.3℃（身体那层自己的设定），环境每低一度，皮表再低一点。
 * **这不是体温**——核心是 36.7℃，看生死看那个。皮温说的是手脚凉不凉。
 *
 * @param ambient - 屋里多少度。
 * @returns 皮温的平衡值（℃），收在 28–36.5 之间。
 */
export function skinSetFor(ambient: number): number {
  return Math.min(36.5, Math.max(28, 33.3 + 0.12 * (ambient - 20)))
}

/* ------------------------------------------------------------------ *
 * 共同时刻：今天城里发生了什么（全城共享的一条事实）
 * ------------------------------------------------------------------ */

const pad2 = (value: number): string => String(value).padStart(2, '0')

/** 本地日期键：YYYY-MM-DD。 */
export function dayKeyOf(at: number): string {
  const date = new Date(at)
  return `${String(date.getFullYear())}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`
}

/** 日期键（YYYY-MM-DD）那天正好交节就给出节气名；不是交节给空串。 */
export function termOnDay(day: string): string {
  const match = /^\d{4}-(\d{2})-(\d{2})$/.exec(day)
  if (match === null) return ''
  const key = Number(match[1]) * 100 + Number(match[2])
  return TERMS.find(term => term.month * 100 + term.day === key)?.name ?? ''
}

/** 今天正好交节就给出节气名；不是交节的日子给空串。 */
export function termToday(at: number): string {
  return termOnDay(dayKeyOf(at))
}

/**
 * **逢五设市**：每月 5、10、15、20、25、30 号。**全项目只有这一处判据**——
 * `commonDayOf`、地方提示词、`HAPPENINGS` 都调它，不许再各写一份。
 *
 * @param dayOrAt - 日期键（YYYY-MM-DD）或时间戳。
 * @returns 是不是市日。
 */
export function isMarketDay(dayOrAt: string | number): boolean {
  const day = typeof dayOrAt === 'number' ? dayKeyOf(dayOrAt) : dayOrAt
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return false
  const monthNumber = Number(day.slice(5, 7))
  const dayNumber = Number(day.slice(8, 10))
  return monthNumber >= 1 && monthNumber <= 12 && dayNumber >= 1 && dayNumber <= 31 && dayNumber % 5 === 0
}

/**
 * **交节那天的风俗/吃食**（只配确认无误的，宁少不编）。
 * key 与 `TERMS` 的 name 一致；没配的节气只报节气名，不硬编。
 */
const FESTIVAL_CUSTOMS: Readonly<Record<string, string>> = {
  立春: '巷里有人家咬春，吃的是春饼。',
  清明: '城郊有人踏青，巷里有人家做了青团。',
  夏至: '巷里有人家吃夏至面。',
  冬至: '巷里有人家包饺子，也有人家搓汤圆。',
}

/** 交节这天的风俗句；没配的节气或不是交节就给空串。 */
export function festivalCustomOf(term: string): string {
  return FESTIVAL_CUSTOMS[term] ?? ''
}

/** 今天什么天。 */
export type Weather = '晴' | '阴' | '雨' | '雪'

/**
 * 今天的天——**只看日期，不调模型、不用随机数**。
 *
 * 与 `skyOf` 的寒意对齐：大雪之后才落雪，热天不会下雪。
 * 同一天里问多少遍都是同一个答案（哈希用 `Math.imul`，跨进程也不变）。
 *
 * @param at - 现在。
 * @returns 天气。
 */
export function weatherOf(at: number): Weather {
  const date = new Date(at)
  const key = date.getFullYear() * 10000 + (date.getMonth() + 1) * 100 + date.getDate()
  let hash = Math.imul(key, 2654435761) >>> 0
  hash = (hash ^ (hash >>> 15)) >>> 0
  const roll = hash % 100
  const chill = skyOf(at).chill
  if (chill >= 0.7) {
    if (roll < 20) return '雪'
    if (roll < 45) return '阴'
    return '晴'
  }
  if (chill >= 0.35) {
    if (roll < 16) return '雪'
    if (roll < 40) return '雨'
    if (roll < 62) return '阴'
    return '晴'
  }
  if (roll < 28) return '雨'
  if (roll < 55) return '阴'
  return '晴'
}

/** 全城共享的那一天：按日期算出来，不靠谁猜。 */
export interface CommonDay {
  /** 本地日期键（YYYY-MM-DD），也是幂等键。 */
  readonly day: string
  /** 这一天零点（本地）。 */
  readonly at: number
  /** 当前节气名。 */
  readonly term: string
  /** 今天什么天。 */
  readonly weather: Weather
  /** 逢五设市（每月初五、初十、十五、二十、廿五、三十）。 */
  readonly market: boolean
  /** 今天正好交节时的节气名；否则空串。 */
  readonly festival: string
  /** 交节那天的风俗/吃食句；没配的节气或不是交节就是空串。 */
  readonly festivalText: string
  /** 一句人话事实（不写建议）。 */
  readonly text: string
}

/**
 * 今天城里发生了什么。
 *
 * 三条：今天是什么节气、天什么样、逢不逢集。**同一日期永远同一句**——
 * 谁问、在哪儿问、什么时候问，答案都一样；这是"共同时刻"能成立的根。
 *
 * @param at - 现在（只看它的本地日期）。
 * @returns 那一天的事实。
 */
export function commonDayOf(at: number): CommonDay {
  const date = new Date(at)
  const sky = skyOf(at)
  const weather = weatherOf(at)
  const day = dayKeyOf(at)
  const market = isMarketDay(day)
  const festival = termToday(at)
  const festivalText = festival === '' ? '' : festivalCustomOf(festival)
  const weatherWords: Record<Weather, string> = {
    晴: '天晴',
    阴: '天阴着',
    雨: '下着雨',
    雪: '下着雪',
  }
  const text = `今天是${sky.term}。${weatherWords[weather]}。${festivalText}`
    + (market ? '城东逢五设市，市集一早就摆开了。' : '今天不设市。')
  return {
    day,
    at: new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime(),
    term: sky.term,
    weather,
    market,
    festival,
    festivalText,
    text,
  }
}

/**
 * 给她看的共享一段：只摆今天城里的事实，不给建议。
 * @param common - 今天那条共同事实。
 * @returns 一段（带标题）。
 */
export function commonPrompt(common: CommonDay): string {
  return ['【今天城里】', common.text].join('\n')
}
