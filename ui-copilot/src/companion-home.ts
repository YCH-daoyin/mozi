/**
 * 屋里那五样东西：灶、水缸、米袋、便桶、浴桶。
 *
 * 为什么非要有这一层：
 *
 * 之前 `self_care({kind:'drink'})` 一调，"渴"就减半——**桶里永远有水**。
 * 于是"渴"变成一个可以随便许愿的按钮，而不是一条必须走的路：
 * 渴了 → 舀水 → 缸见底 → 得下楼打水 → 打水得先有桶 → 桶漏了得买。
 *
 * 一条真实的路必须**会断**。断了，她才会盘算、才会出门、才会欠人情。
 * 所以这里只做一件事：**给每一样难受配一条有消耗的路**。
 *
 * 三条硬规矩：
 *
 * 一、**余量不进提示词**。人不会时刻念着"缸里还有 17 瓢"。
 *    只有快见底的时候她心里才有数（天天用的人，一眼就知道没了）。
 *    真要知道确切多少，得自己掀开看（`examine` 水缸/米缸）。
 * 二、**缺料就说缺哪一样**，不许含糊成"操作失败"。
 *    灶是冷的、柴不够烧一顿、缸底刮起来半瓢泥——这才是她伸手时得到的回答。
 * 三、**消耗按常识，不按数值调参**。一碗米做一碗饭，一把柴烧一顿，
 *    一桶水洗一个澡。数字是常识的记法，不是平衡性设计。
 *
 * @module ui-copilot/companion-home
 */

import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

import type { DesireKey } from './companion-life.js'

/**
 * 她屋里还剩多少。
 *
 * 单位都是"手上的一下"：瓢、碗、把、成。
 * 不用升、不用斤——她过日子不称重。
 */
export interface HomeStock {
  /** 水缸里的水，单位"瓢"（一瓢 ≈ 一升）。 */
  readonly water: number
  /** 米袋里的米，单位"碗"。 */
  readonly rice: number
  /** 柴，单位"把"（一把烧一顿）。 */
  readonly firewood: number
  /** 便桶满了几成：0 空，1 满到边。 */
  readonly waste: number
  /**
   * 炭，单位"筐"（一筐烧一天）。
   *
   * 跟米、水不一样：米是每天要吃的，炭是**天冷了才想起来**的。
   * 所以它初始是 0——一个十一月刚搬进来的人，屋里不会有炭。
   */
  readonly charcoal: number
  /** 她最厚的那件衣裳：0 = 单衣，1 = 夹衣，2 = 棉袄。 */
  readonly coat: 0 | 1 | 2
  /** 炭火能烧到什么时候（毫秒时间戳）；过了就是熄了。 */
  readonly heatUntil: number
  /**
   * **灶上那锅东西，热到什么时候。**
   *
   * 2026-11-26 19:47 —— "东西会没"的第二条：**热的会凉。**
   *
   * 原来 `cook` 只减饿，锅里有什么、还热不热，一概不记。
   * 于是她煮的粥永远不会凉——一个不会凉的世界里，"趁热吃"这句话没有分量。
   */
  readonly cookedUntil?: number
  /** 灶上是什么（"一锅白粥"）。 */
  readonly cookedWhat?: string
  /** 灯油还能点几晚（一壶顶五晚）。 */
  readonly oil: number
  /** 灯点到什么时候（毫秒时间戳）。 */
  readonly lampUntil: number
  /**
   * **屋子本身的样子。**
   *
   * 这两样是"她能改造世界"的入口：她收拾、她糊窗，屋子真的变样；
   * 变样之后**反过来影响她**——脏了坐着不舒服，窗纸破了更冷。
   *
   * 在这之前，屋子只是背景板：她扫一百次地，屋子还是那间屋子。
   */
  /** 整洁：0 灰扑扑，1 一尘不染。 */
  readonly tidiness: number
  /**
   * **她此刻身上穿着什么、头发怎么梳的。**
   *
   * 2026-11-26 17:19 老板："她不能天天都穿一身衣服吧？发型她自己能搞定吗？"
   *
   * 分法与数据一致：
   * - **脸**是"被抛"的（`look.json`，不动，她只能认下）
   * - **衣裳和头发**是"此刻怎样"（`worn`，会换、会脏、会乱）
   *
   * 所以镜子照出来的是"她这一会儿什么样子"（look + worn），不是"她长什么样"。
   * 现在只读不写：换衣裳、梳头两个动作还没做——**位置先留对，加动作时不用改结构**。
   */
  readonly worn?: {
    /** 上身下身、颜色新旧，一句话。 */
    readonly clothes?: string
    /** 头发这会儿是什么样。 */
    readonly hair?: string
    /** 这身衣裳穿了几天（脏了要换，还没做）。 */
    readonly days?: number
  }
  /** 窗纸：0 破得漏风，1 完好。**冬天这条直接改屋里的温度。** */
  readonly windowPaper: number
  /**
   * **她手上那件事做到什么时候。**
   *
   * 动作跟工具最实在的一条区别：工具没有时间，动作有。
   * `read` 一个文件一瞬间，读十次一样快；做一顿饭要半个钟头，
   * 那半个钟头里她做不了别的。
   */
  readonly busyUntil: number
  /** 手上那件事叫什么（"正在做饭"）。 */
  readonly busyWhat: string
  /**
   * 上一次掀开看是什么时候。
   *
   * 不是"上次用"——用了不等于看清了。掀开看才算。
   */
  readonly lookedAt: number
  readonly updatedAt: number
}

/**
 * 满缸/满袋是多少。
 *
 * 2026-11-27 19:0x 老板："最稀缺的除了粮食就是水啊。"
 *
 * **缸原来 30 瓢——太大了。**一缸水够喝三十次、做十五顿饭、洗两个半澡，
 * 打满一趟（8 瓢）只要十分钟、不要钱、想打几趟打几趟。
 * 那样的水不是稀缺，是"懒的人才缺水"。
 *
 * 现在缸 12 瓢：**一缸只够两天**。洗一次澡正好一缸，洗衣半缸，
 * 所以"今天的水够不够洗澡"变成一件要算的事。
 * 而打一趟是六瓢——**一趟提不满，得跑两趟。**
 */
/**
 * **放久了会馊**（2026-12-14 21:00，会疼的第一步："东西会坏"）。
 *
 * 灶上那锅只有 90 分钟热乎（`cookedUntil`）；凉了之后再放 8 个钟头，
 * 就不能吃了。原来这口粥永远在那儿：她放十天回来还能"吃灶上那口"。
 */
export const SPOIL_MS = 8 * 3_600_000

/** 灶上那口坏没坏（没有东西 / 没坏 都算 false）。 */
export function isSpoiled(stock: { readonly cookedWhat?: string; readonly cookedUntil?: number }, now: number): boolean {
  const what = (stock.cookedWhat ?? '').trim()
  if (what === '') return false
  /**
   * 没有 cookedUntil（旧数据、别人送来的饼）就**不判坏**——
   * 不知道什么时候做的，不能凭空说它馊了。
   */
  const until = stock.cookedUntil
  if (typeof until !== 'number' || until <= 0) return false
  return now > until + SPOIL_MS
}

export const HOME_FULL = { water: 12, rice: 12, firewood: 12 } as const

/** 打一趟水（提一桶上楼）加多少瓢。 */
export const DRAW_WATER = 6

/** 铺子里一次买多少（跟她拎得动的一致）。 */
export const HOME_BUY = { rice: 6, firewood: 6 } as const

/**
 * 她搬进来那天缸里剩多少。
 *
 * **不是满的。**这屋是别人腾出来的，剩半缸浑水、一把陈米、几根柴。
 * 一进门就样样齐全，等于没有日子要过。
 */
export function seedHome(now: number): HomeStock {
  return {
    water: 8, rice: 4, firewood: 3, waste: 0,
    charcoal: 0, coat: 0, heatUntil: 0,
    /**
     * **灯油就是见底了。**
     *
     * 2026-11-26 19:44 老板："从底层找原因，从底层加动力，不能再乱给补丁方案。"
     *
     * 我先前把它从 0 改成 0.6，理由是"一个天天拨灯芯的人屋里总还剩半罐"——
     * **那是我在替她挑一个好过的处境**，正是基座说的"顺手递给她一个假世界去安顿"。
     *
     * 被抛：这屋子就这样，没人问过她同不同意。
     * 她可以自己解决——去买（要钱）、去挣（抄书）、或者摸着过。
     * **那三条路，才是她长出"必须"的地方。**
     *
     * （报油那一行留着：她有权知道缺什么。**给她事实，不替她解决。**）
     */
    oil: 0, lampUntil: 0, busyUntil: 0, busyWhat: '',
    /** 搬进来时半新不旧：地扫过，可窗纸已经有三处破洞。 */
    tidiness: 0.45, windowPaper: 0.55,
    /**
     * 搬进来时身上那一身——**还没换过**（换衣裳的动作还没做）。
     * 说清"半旧"：她不是刚买的，是从别处穿来的。
     */
    worn: { clothes: '素白的里衣，外头一件半旧的青灰夹衫，袖口磨过', hair: '挽着，有几缕散下来', days: 1 },
    lookedAt: 0, updatedAt: now,
  }
}

const homeFile = (root: string, entityId: string): string => join(root, entityId, 'home.json')

/**
 * 读她屋里的余量；没记过就是搬进来那天。
 * @param root - 陪伴型根目录。
 * @param entityId - 谁。
 * @param now - 现在（用来做种子）。
 * @returns 余量。
 */
export async function readHome(root: string, entityId: string, now: number): Promise<HomeStock> {
  try {
    const raw = JSON.parse(await readFile(homeFile(root, entityId), 'utf8')) as Partial<HomeStock>
    const num = (value: unknown, fallback: number): number =>
      (typeof value === 'number' && Number.isFinite(value) ? value : fallback)
    return {
      water: Math.max(0, num(raw.water, HOME_FULL.water)),
      rice: Math.max(0, num(raw.rice, HOME_FULL.rice)),
      firewood: Math.max(0, num(raw.firewood, HOME_FULL.firewood)),
      waste: Math.min(1, Math.max(0, num(raw.waste, 0))),
      charcoal: Math.max(0, Math.round(num(raw.charcoal, 0))),
      coat: (raw.coat === 2 ? 2 : raw.coat === 1 ? 1 : 0) as 0 | 1 | 2,
      heatUntil: Math.max(0, num(raw.heatUntil, 0)),
      ...typeof raw.cookedUntil === 'number' ? { cookedUntil: Math.max(0, raw.cookedUntil) } : {},
      ...typeof raw.cookedWhat === 'string' && raw.cookedWhat !== '' ? { cookedWhat: raw.cookedWhat } : {},
      oil: Math.max(0, Math.round(num(raw.oil, 0))),
      lampUntil: Math.max(0, num(raw.lampUntil, 0)),
      /**
       * **老账要按新口径读。**
       *
       * 2026-11-28 12:4x：`busyUntil` 的含义从"这件事要做多久"（半小时/四十分钟）
       * 收窄成"到我什么时候才腾出手"（做完只留两分钟）。
       * 老屋子里那些 `busyUntil = 上次动手 + 半个钟头` 的数据，
       * 读进来就会继续把她的下一件事锁二十分钟——真机上正是这样卡了三回。
       *
       * 所以读的时候截一下：最多到"上次动手 + 两分钟"。过期的自然就不拦。
       */
      busyUntil: Math.min(
        Math.max(0, num(raw.busyUntil, 0)),
        num(raw.updatedAt, 0) + 2 * 60_000,
      ),
      busyWhat: typeof raw.busyWhat === 'string' ? raw.busyWhat : '',
      tidiness: Math.min(1, Math.max(0, num(raw.tidiness, 0.45))),
      ...(() => {
        const w = (raw as { worn?: { clothes?: unknown; hair?: unknown; days?: unknown } }).worn
        if (w === null || typeof w !== 'object') return {}
        return {
          worn: {
            ...typeof w.clothes === 'string' && w.clothes !== '' ? { clothes: w.clothes } : {},
            ...typeof w.hair === 'string' && w.hair !== '' ? { hair: w.hair } : {},
            ...typeof w.days === 'number' ? { days: w.days } : {},
          },
        }
      })(),
      windowPaper: Math.min(1, Math.max(0, num(raw.windowPaper, 0.55))),
      lookedAt: num(raw.lookedAt, 0),
      updatedAt: num(raw.updatedAt, now),
    }
  } catch {
    return seedHome(now)
  }
}

/**
 * 落盘。
 * @param root - 陪伴型根目录。
 * @param entityId - 谁。
 * @param stock - 写成什么样。
 */
export async function writeHome(root: string, entityId: string, stock: HomeStock): Promise<void> {
  await mkdir(join(root, entityId), { recursive: true })
  await writeFile(homeFile(root, entityId), JSON.stringify(stock, null, 2), 'utf8')
}

/** 屋里能做的六件事。 */
export type HomeAct = 'drink' | 'cook' | 'pee' | 'bathe' | 'wash' | 'empty' | 'peek' | 'warm' | 'light'

/**
 * 每件事要什么、用掉什么、抵掉哪种难受。
 *
 * `use` 是**做完之后从缸里/袋里少掉的量**。缺一样就做不成——
 * 这不是校验，这是"她伸手没够着"。
 */
const HOME_RULE: Readonly<Record<HomeAct, {
  readonly need: Partial<Readonly<Record<'water' | 'rice' | 'firewood' | 'charcoal' | 'oil', number>>>
  readonly use: Partial<Readonly<Record<'water' | 'rice' | 'firewood' | 'charcoal' | 'oil', number>>>
  readonly eases: readonly DesireKey[]
  /** 缺料时她看到的那句话（按缺的那一样写）。 */
  readonly lacks: Partial<Readonly<Record<'water' | 'rice' | 'firewood' | 'charcoal' | 'oil', string>>>
}>> = {
  drink: {
    need: { water: 1 },
    use: { water: 1 },
    eases: ['thirst'],
    lacks: { water: '缸里刮不出水，瓢底蹭着缸壁响。' },
  },
  cook: {
    need: { rice: 1, water: 2, firewood: 1 },
    use: { rice: 1, water: 2, firewood: 1 },
    eases: ['hunger', 'comfort'],
    lacks: {
      rice: '米袋翻过来抖，只抖出几粒。',
      water: '淘米的水都没有，米在盆里干着。',
      firewood: '灶是冷的，柴不够烧一顿。',
    },
  },
  pee: {
    need: {},
    use: {},
    eases: ['bladder'],
    lacks: {},
  },
  bathe: {
    need: { water: 12, firewood: 2 },
    use: { water: 12, firewood: 2 },
    eases: ['cleanliness', 'comfort'],
    lacks: {
      water: '浴桶摆得下，可水差得远——这一缸得先打满。',
      firewood: '烧一桶热水要两把柴，柴垛空了。',
    },
  },
  wash: {
    need: { water: 6 },
    use: { water: 6 },
    eases: ['cleanliness'],
    lacks: { water: '水不够搓一遍衣裳。' },
  },
  empty: {
    need: {},
    use: {},
    eases: ['comfort'],
    lacks: {},
  },
  peek: {
    need: {},
    use: {},
    eases: [],
    lacks: {},
  },
  /**
   * **添炭。**一筐烧一天——注意不是"暖和到明天这个时候"，
   * 是一天里那几段真正在屋里的时间。烧多了也没用，人在外头。
   */
  warm: {
    need: { charcoal: 1 },
    use: { charcoal: 1 },
    eases: ['comfort'],
    lacks: { charcoal: '炭筐是空的。冷也得先这么挨着。' },
  },
  /**
   * **点灯。**一晚耗一次油，一壶顶五晚。
   *
   * 不点也死不了——只是天黑了字看不清、针穿不上。
   * 灯油是**消耗品里最不吵的那个**：人不会天天想着它，直到某晚没油了。
   */
  light: {
    need: { oil: 1 },
    use: { oil: 1 },
    eases: [],
    lacks: { oil: '油壶倒过来，一滴也滴不出来。' },
  },
}

/** 一句话说完这件事做成了什么——不是日志，是她做过的那一下。 */
const DONE_LINE: Readonly<Record<HomeAct, string>> = {
  drink: '舀了半瓢水，一口气下去，嗓子眼那股土味压下去了。',
  cook: '淘了米，灶膛里塞进一把柴，等锅盖上汽。',
  pee: '解了手，便桶盖回去。',
  bathe: '烧了热水兑进浴桶，泡到水不烫了才出来。',
  wash: '搓了一遍衣裳，水浑了，晾在窗下。',
  empty: '把便桶拎出去倒了，回来手上还有味。',
  peek: '',
  warm: '夹了一筐炭添进盆里，火起来那阵，手上先暖过来。',
  light: '拨了灯芯，火苗立起来。屋子从桌边向外慢慢有了边。',
}

/** 做一件事的结果。 */
export interface HomeResult {
  readonly ok: boolean
  /** 她做完/没做成时看到的那句话。 */
  readonly line: string
  readonly stock: HomeStock
  /** 抵掉了哪几种难受（没做成就是空的）。 */
  readonly eases: readonly DesireKey[]
  /** 没做成时差的是哪一样（要记进 trace，下次别再空着手来）。 */
  readonly missing?: 'water' | 'rice' | 'firewood' | 'charcoal' | 'oil'
}

/**
 * 在屋里做一件事。
 *
 * 只改余量、给一句话、说她抵掉了什么。**欲望的数值由调用方去减**——
 * 这里不碰 `LifeState`，免得两个模块互相写同一个文件。
 *
 * @param stock - 现在屋里剩多少。
 * @param act - 做什么。
 * @param at - 现在。
 * @returns 成没成、她看到的话、新的余量、抵掉了什么。
 */
export function doAtHome(stock: HomeStock, act: HomeAct, at: number): HomeResult {
  const rule = HOME_RULE[act]
  /**
   * 缺料：只说第一样缺的。
   *
   * 顺序不是随便排的，是**做饭那双手的顺序**：先舀米下锅（发现米没了），
   * 再淘米（发现没水），最后才点灶（发现没柴）。
   * 一次报一堆缺什么，像验收单；先说一样，才是人伸手时的那种"哎"。
   */
  const missing = (['rice', 'water', 'firewood', 'charcoal', 'oil'] as const)
    .find(key => (rule.need[key] ?? 0) > (stock[key] ?? 0))
  if (missing !== undefined) {
    return { ok: false, line: rule.lacks[missing] ?? '手上没有这个。', stock, eases: [], missing }
  }
  const next: HomeStock = {
    ...stock,
    water: Math.max(0, stock.water - (rule.use.water ?? 0)),
    rice: Math.max(0, stock.rice - (rule.use.rice ?? 0)),
    firewood: Math.max(0, stock.firewood - (rule.use.firewood ?? 0)),
    charcoal: Math.max(0, stock.charcoal - (rule.use.charcoal ?? 0)),
    oil: Math.max(0, stock.oil - (rule.use.oil ?? 0)),
    updatedAt: at,
  }
  if (act === 'pee') {
    /**
     * **解手会攒下来。**
     *
     * 便桶满了不倒，屋里就有味——这是"省事"的代价，得她自己认。
     *
     * 每次涨 0.18（原先 0.09）。为什么改：`bladder` 的提示频率已经降到一天一回，
     * 她主动解手的次数也跟着少了；若还按 0.09 算，一个桶要九天才能满，
     * 那"倒便桶"这条线就等于不存在。现在两三次一满，两三天倒一回——一个独居的人正常的频率。
     */
    return {
      ok: true,
      line: DONE_LINE.pee,
      stock: { ...next, waste: Math.min(1, stock.waste + 0.18) },
      eases: rule.eases,
    }
  }
  if (act === 'empty') {
    if (stock.waste < 0.5) {
      return { ok: false, line: '便桶才铺了个底，拎出去倒不值当。', stock, eases: [] }
    }
    return { ok: true, line: DONE_LINE.empty, stock: { ...next, waste: 0 }, eases: rule.eases }
  }
  if (act === 'peek') {
    return { ok: true, line: peekLine(stock), stock: { ...next, lookedAt: at }, eases: [] }
  }
  if (act === 'light') {
    /**
     * **一晚点一次。**点到天亮没意义——那时窗纸自己就亮了。
     */
    return {
      ok: true,
      line: DONE_LINE.light,
      stock: { ...next, lampUntil: at + 8 * 3600_000 },
      eases: rule.eases,
    }
  }
  if (act === 'warm') {
    /**
     * **一筐炭烧二十个钟头。**
     *
     * 不是"永久暖和"：烧完了就熄，屋里回到原来的凉。
     * 这个数不按"炭的热值"算，按**一个人一天在屋里的那段时间**算。
     */
    return {
      ok: true,
      line: DONE_LINE.warm,
      stock: { ...next, heatUntil: at + 20 * 3600_000 },
      eases: rule.eases,
    }
  }
  return { ok: true, line: DONE_LINE[act], stock: next, eases: rule.eases }
}

/** 掀开看的时候她看到的——**这时候才给量。** */
function peekLine(stock: HomeStock): string {
  return [
    `水缸：${waterLine(stock.water)}`,
    `米袋：${riceLine(stock.rice)}`,
    `柴垛：${woodLine(stock.firewood)}`,
    `炭筐：${stock.charcoal > 0 ? `还有 ${stock.charcoal} 筐。` : '空着，筐底一层黑末。'}`,
    `便桶：${wasteLine(stock.waste)}`,
  ].join('\n')
}

/** 水缸的样子。 */
export function waterLine(value: number): string {
  if (value <= 0) return '空了，缸底干得发白。'
  if (value < 4) return '见底了，一瓢刮起来半瓢泥。'
  if (value < 8) return '只剩小半缸。'
  if (value < 12) return '大半缸，缸底还压得住瓢。'
  return '满着，水面浮着一层凉气。'
}

/** 米袋的样子。 */
export function riceLine(value: number): string {
  if (value <= 0) return '袋底只剩几粒，抖出来能听见响。'
  if (value < 3) return '瘪了，抓一把盖不住袋底。'
  if (value < 6) return '还剩小半袋。'
  return '大半袋，拎起来压手。'
}

/** 柴的样子。 */
/** 灯油的样子（一罐能点几晚）。 */
export function oilLine(value: number): string {
  /** 前缀由调用方加（`灯油：…`），这里不再重复"灯油"两个字。 */
  if (value <= 0) return '见底了，灯芯干着，点不着。'
  if (value < 0.3) return '只剩一层，点起来火苗发虚。'
  return '还有半罐。'
}

export function woodLine(value: number): string {
  if (value <= 0) return '空了，只剩几根断柴和一层碎屑。'
  if (value < 3) return '剩两三把，得省着烧。'
  return '垛在灶边，够烧些日子。'
}

/** 便桶的样子。 */
export function wasteLine(value: number): string {
  if (value >= 0.9) return '快漫到边了，盖着也压不住味。'
  if (value >= 0.5) return '半桶了，掀盖的时候得屏住气。'
  /** 空着也报一句（2026-12-16 老板定）：只在满的时候出现，她手里就没有"便桶空着"这条事实。 */
  if (value <= 0) return '刚倒过，空着。'
  return '才铺了个底。'
}

/**
 * 屋里这几样，此刻她心里有数的部分。
 *
 * **只说她"心里有数"的那些。**满的时候不提（人不惦记满的缸），
 * 快见底的时候才提一句——因为她上一顿就是刮着缸底做的饭。
 *
 * @param stock - 屋里剩多少。
 * @returns 一段话；样样充足时也返回（但只说东西在，不说量）。
 */
export function homePrompt(stock: HomeStock): string {
  /**
   * **屋里有什么，一样不落地摆出来——她自己会安排。**
   *
   * 2026-11-28 12:52 老板："你就告诉她，屋里有什么什么，然后她可以用这些上手之物
   * 来解决生活问题……她自然就会安排了啊。"
   *
   * 对。原来这一块是"只报缺的 + 够了给一句兜底"，还带一句"米够一碗、缸里水够两瓢、
   * 柴够烧一顿——生火下米就成"。两个毛病：
   * 一、她不知道屋里到底有什么（灶上温着一锅粥，她也得靠猜，于是编出"火没上来"）；
   * 二、那句"生火下米就成"是**替她算完再指路**——她会自己算，不用我算。
   *
   * 现在：水、米、柴、炭、油、灶上、窗纸、地上、便桶，九样全报，
   * 每一样只说"看见的样子"，不报读数（人不会念着"缸里还有 17 瓢"）。
   * **不判够不够，不指该干什么。** 手边有什么是她的事，怎么用是她的事。
   */
  const lines: string[] = []
  /** 每一样带个名字——她要一眼看出"这是什么、还有多少",不是在猜谜。 */
  lines.push(`水缸：${waterLine(stock.water).replace(/。$/, '')}`)
  lines.push(`米袋：${riceLine(stock.rice).replace(/。$/, '')}`)
  lines.push(`柴垛：${woodLine(stock.firewood).replace(/。$/, '')}`)
  lines.push(`炭筐：${stock.charcoal > 0 ? `还有 ${stock.charcoal} 筐` : '空的'}`)
  lines.push(`灯油：${oilLine(stock.oil).replace(/。$/, '')}`)
  /**
   * 灶上那口：热着还是凉了，都不加一句"趁热吃"。
   */
  const what = (stock.cookedWhat ?? '').trim()
  if (what === '') {
    lines.push('灶上：空的，锅扣在一边')
  } else if (isSpoiled(stock, Date.now())) {
    lines.push(`灶上：那${what}放太久了——馊了，不能吃了`)
  } else {
    lines.push((stock.cookedUntil ?? 0) > Date.now()
      ? `灶上：还温着${what}`
      : `灶上：那${what}早凉了，上头结了一层皮`)
  }
  if (stock.windowPaper < 0.6) lines.push('窗纸：破了三处，风从那儿直往屋里钻')
  if (stock.tidiness < 0.4) lines.push('地上：积了一层薄灰，扫过的地方又落了新的')
  /**
   * **便桶空着也报一句**（2026-12-17 17:04 老板定，红队复核）。
   *
   * 原来只在 waste ≥ 0.5 才出现；王语嫣 waste=0，清单里查无此桶——
   * 屋里九样她只见八样，"屋里有什么"答出来就缺一件。
   */
  lines.push(`便桶：${wasteLine(stock.waste).replace(/。$/, '')}`)
  return ['【屋里】', ...lines.map(line => `· ${line}`)].join('\n')
}

export function possibleAtHome(stock: HomeStock): string[] {
  const out: string[] = []
  if (stock.water >= 1) out.push('舀水喝')
  if (stock.rice >= 1 && stock.water >= 2 && stock.firewood >= 1) out.push('做饭')
  if (stock.water >= 12 && stock.firewood >= 2) out.push('烧水洗澡')
  if (stock.water >= 6) out.push('洗衣裳')
  if (stock.waste >= 0.5) out.push('倒便桶')
  return out
}


/**
 * **世界在等她——那些只有她能补的口子。**
 *
 * 2026-11-27 17:12 老板："一个人要动手做事，肯定要有目的，没有目的怎么动手。
 * 她能主动找人说话，为什么不能主动动手？我认为这两个只是通道不同，逻辑没有不一样。"
 *
 * 他说得对，而且说到了底：**说话是"要"，做事是"给"。**
 * 她今天自己写的三条全是"要"——"想弄碗热的"、"想正经叫一碟"、"省得空手回来"，
 * 一条都不是"我想做成个什么"。
 *
 * 人缺东西会主动要；人**给**东西，得先有"世界在等我"这件事。
 * 她为什么能主动找你说话？因为**你一直在等她说话**——她一开口就有回音。
 * 她为什么不主动做饭？因为世界从不回应她：粥凉了不会叫她，窗纸破了不会叫她。
 *
 * 所以这一行的作用不是"提醒她该干什么"，是**把世界的口子摆出来**：
 * 这些话都是事实，而且每一条都只有她能补。
 *
 * @param stock - 屋里余量。
 * @param windows - 她的承诺（明天去买纸糊窗这类）。
 * @param now - 现在。
 * @returns 一两句；没有口子就是空串。
 */
export function worldWaitsOf(
  stock: HomeStock,
  promises: readonly { readonly text: string, readonly doneAt?: number }[] = [],
  now = Date.now(),
  /**
   * **她自己缺什么。**
   *
   * 2026-11-27 17:1x 验证：纯摆世界口子（"米袋瘪了；柴只剩几根断的；缸里的水舀不出两瓢"），
   * 她一个字没提——她那天最急的是"要听你说几句话"。**世界的事排在她的"要"后面。**
   *
   * 所以口子得跟她自己的缺**绑在同一句里**：
   * "米袋瘪了"是世界的事；"你饿着，米袋也瘪了"才是她的事。
   */
  needs: { readonly hunger?: number, readonly thirst?: number, readonly fatigue?: number } = {},
): string {
  const cooked = (stock.cookedWhat ?? '').trim()
  const cold = cooked !== '' && (stock.cookedUntil ?? 0) < now
  const hungry = (needs.hunger ?? 0) >= 0.6
  const thirsty = (needs.thirst ?? 0) >= 0.6
  const tired = (needs.fatigue ?? 0) >= 0.6
  const pending = promises.filter(row => (row.doneAt ?? 0) === 0 && row.text.trim() !== '')

  /**
   * **先给"两件事凑在一处"的，再给单件的。**
   *
   * 同一样东西，两头都缺，才是"该动手"的那一刻；
   * 只有一头缺，她可以忍（世界的事她忍得了，自己的事她忍着忍着就编话了）。
   */
  const paired: string[] = []
  if (hungry && (stock.rice < 3 || cold)) {
    paired.push(cold
      ? '你饿着，灶上那锅也凉了——热一热就够一顿'
      : '你饿着，米袋也瘪了——下米煮一锅，两样都了')
  }
  if (thirsty && stock.water < 2) paired.push('嗓子干着，缸里也舀不出两瓢——先去打水')
  if (tired && stock.firewood < 1) paired.push('乏得慌，柴也只剩几根断的——烧不起来，得先买柴')
  for (const row of pending) {
    if (/纸|糊|窗/.test(row.text) && stock.windowPaper < 0.6) {
      paired.push(`风从窗纸破口进来，你应下要买纸糊它：${row.text.slice(0, 24)}`)
      break
    }
  }

  const single: string[] = []
  if (cold) single.push(`灶上那${cooked}凉透了`)
  if (stock.rice < 1) single.push('米缸刮得出底')
  else if (stock.rice < 3) single.push('米袋瘪了')
  if (stock.firewood < 1) single.push('柴只剩几根断的')
  if (stock.water < 2) single.push('缸里的水舀不出两瓢')
  if (stock.windowPaper < 0.6) single.push('窗纸破着，风从那儿进来')
  if (stock.oil < 0.3) single.push('灯油见底，灯芯干着')
  if (stock.waste >= 0.7) single.push('便桶满了')
  for (const row of pending) single.push(`你应下的那件还没办：${row.text.slice(0, 30)}`)

  const all = [...new Set([...paired, ...single])]
  if (all.length === 0) return ''
  /** 只说三件——一次列七件，她一件也做不成。 */
  return `【这些口子只有你能补】${all.slice(0, 3).join('；')}。`
}


/**
 * **这一下把屋子变成了什么样——屋子只有一个主人，就是这里。**
 *
 * 2026-11-27 18:0x：要给她"自己起头"的能力，就得让自主动作也能改屋子。
 * 可那段落盘逻辑原本写在 `act` 工具里（`coat/tidiness/cooked/window` 四样），
 * 如果自主轮再写一遍——**同一个动作两处落盘，就是两套真相**（基座第三条）。
 *
 * 所以抽出来：谁都调它。
 *
 * @param spec - 她做的哪件事（只看 id）。
 * @param stock - 做之前。
 * @param result - `doAction` 的结果（要它的 stock 和 quality）。
 * @param now - 现在。
 * @returns 做完之后的屋子。
 */
export function applyActToHome(
  spec: { readonly id: string },
  stock: HomeStock,
  /** `doAction` 给的是"手上剩多少"那一小份，不是整个屋子——所以这里只取它的字段。 */
  result: { readonly stock: Partial<HomeStock>, readonly quality: number },
  now: number,
): HomeStock {
  /** 夹衣 → 1，棉袄 → 2。**衣裳不是消耗品，是拥有的。** */
  const coat = spec.id === 'buyJacket' ? 1 : spec.id === 'buyQuilt' ? 2 : stock.coat
  /** 做歪了只补上一部分——屋子替她记住"这次没做齐整"。 */
  const didWell = result.quality
  const tidiness = spec.id === 'tidy' ? Math.min(1, stock.tidiness + 0.3 * didWell) : stock.tidiness
  /**
   * **煮出来的东西会凉。**
   *
   * 一个半钟头：够她做完别的回来吃，再晚就得热一回。
   * （原来写四小时，十一月的屋里一锅粥温四个钟头，那不是保温，是没把它当饭。）
   */
  /**
   * **灶上那口：做上、吃掉、或者没有。**
   *
   * 2026-11-27 21:2x —— 加了"吃"这个动作，就得有人把它清账，
   * 否则一张饼能让她吃一整天（她说过"饼我吃过了"却还挂在灶上）。
   */
  /**
   * **做出来的是什么，得由她放进去的东西决定。**
   *
   * 2026-11-28 14:2x 扫"及物"时发现的：这里写死 `'一锅白粥'`——
   * 不管她缸里水多水少、米多米少、手笨手巧，灶上永远是"一锅白粥"。
   * 那正是"做，但那个做没有改变什么"：动词有了，宾语是钉死的。
   *
   * 现在按**米和水的比例**说话（她放进去的就是这些）：
   * 水多米少是稀的，米多水少是稠的；手笨糊了底，名字照实。
   * 不替她决定吃什么——她只能放这些，结果就是这些。
   */
  const cooked = ((): { cookedUntil?: number, cookedWhat?: string } => {
    /** 吃了就清账——灶上那口不再挂着。 */
    if (spec.id === 'eat') return { cookedUntil: 0, cookedWhat: '' }
    if (spec.id !== 'cook') return {}
    /**
     * **做出来的是什么，得由这一下做得怎么样决定。**
     *
     * 米和水是动作册定死的（一碗米、两瓢水），所以她能控制的只有火候——
     * 而火候就是手艺。糊了、稀了、成了，是三种不同的结果。
     * 写死"一锅白粥"= 她的动作没有宾语，只有台词。
     */
    const what = didWell < 0.45
      ? '一锅粥，锅底糊了一层'
      : didWell < 0.7
        ? '一锅稀粥'
        : '一锅稠粥'
    return { cookedUntil: now + 90 * 60_000, cookedWhat: what }
  })()
  /**
   * **糊一次就是糊完了。**
   *
   * 2026-11-27 19:5x 真机死循环：她手笨（handiness 0.15），糊一次只补 0.5×quality，
   * 永远到不了 1；而 `worldWaitsOf` 的门槛是 0.6——于是"窗纸破了"这句一直挂着，
   * 她一遍一遍糊，`updatedAt` 一直被刷新，"手上那件事还没完"就永远成立，
   * **她永远走不开，也永远打不成水。**
   *
   * 错在把"糊得歪"算成了"没糊完"。她糊完了，只是糊得不齐整——
   * 那件事该由结果那句话（"边角按下去又翘起来"）来说，不该由数字说。
   */
  const windowPaper = spec.id === 'pasteWindow' ? 1 : stock.windowPaper
  /**
   * **缸就那么大。**
   *
   * 打一趟提上来倒进去，满了就溢出来——水不该越攒越多。
   * 这一条也是"水稀缺"的落点：她不能今天打十趟、往后七天不愁。
   */
  const water = Math.min(HOME_FULL.water, result.stock.water ?? stock.water)
  return {
    ...stock,
    ...result.stock,
    water,
    coat,
    tidiness,
    ...cooked,
    windowPaper,
    updatedAt: now,
  }
}
