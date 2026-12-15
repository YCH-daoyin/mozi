/**
 * 世界里的东西：**只有一份，给了就没了。**
 *
 * 为什么要有这一层：他们已经有信箱、有日记、有各自的房间，但那些都"不稀缺"。
 * 没有稀缺就没有交换，没有交换就没有欠人情，没有欠人情就没有关系——
 * 剩下的只是两个搜索引擎在互相交换结果。
 *
 * 三条硬规矩，是这个模块存在的全部理由：
 *
 * 一、**数量是真的**。`qty` 减到 0 就是没了，不许因为谁开口就再生一件。
 * 二、**流转只增不改**。谁给谁、什么时候、说了什么，全记在 `history` 里，永不清。
 * 三、**实体不能凭空造物**。这里没有 `create`，只有 `give`——
 *    一件东西要么一开始就在世界上（平台或老板放的），要么是别人给的。
 *
 * @module ui-copilot/companion-world
 */

import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'

/** 一次转手。 */
export interface Handover {
  readonly at: number
  /** 从谁手里（`world` 表示无主）。 */
  readonly from: string
  /** 到谁手里。 */
  readonly to: string
  /** 转手时说的话（原话，不改写）。 */
  readonly note: string
}

/** 世界上的一件东西。 */
export interface Thing {
  readonly id: string
  readonly name: string
  /** 来历与样子：一句话，够别人认出它。 */
  readonly note: string
  /** 现在在谁手里；`world` = 无主，谁都能拿。 */
  readonly owner: string
  /** 还剩几份。1 = 只有一份，给了就没了。 */
  readonly qty: number
  /** 什么时候进的这个世界。 */
  readonly madeAt: number
  /** 流转记录：只增不改。 */
  readonly history: readonly Handover[]
}

/** 世界的账本：所有东西都在这一个文件里。 */
export function worldFile(root: string): string {
  return join(root, 'world', 'things.json')
}

/** 读世界（坏了当空）。 */
export async function readWorld(root: string): Promise<Thing[]> {
  try {
    const raw = JSON.parse(await readFile(worldFile(root), 'utf8')) as unknown
    return Array.isArray(raw)
      ? raw.filter(row => row !== null && typeof (row as Thing).name === 'string') as Thing[]
      : []
  } catch {
    return []
  }
}

/** 写世界（原子写）。 */
export async function writeWorld(root: string, rows: readonly Thing[]): Promise<void> {
  const file = worldFile(root)
  await mkdir(dirname(file), { recursive: true })
  const temp = `${file}.${process.pid}.tmp`
  await writeFile(temp, JSON.stringify(rows, null, 2), 'utf8')
  await rename(temp, file)
}

/** 世界里第一件东西（平台投放一次，之后靠流转）。 */
export function seedThings(now: number): Thing[] {
  return [
    {
      id: 'baihao',
      name: '一罐白毫',
      note: '锡罐，约四两。白驼山雪封半年时存的，罐底刻着一个「白」字。',
      owner: '欧阳克',
      qty: 1,
      madeAt: now,
      history: [{ at: now, from: 'world', to: '欧阳克', note: '自己带上来的' }],
    },
  ]
}

/** 某个人手上有什么。 */
export function heldBy(rows: readonly Thing[], who: string): Thing[] {
  return rows.filter(row => row.owner === who && row.qty > 0)
}

/** 无主的（谁都能拿）。 */
export function unowned(rows: readonly Thing[]): Thing[] {
  return rows.filter(row => row.owner === 'world' && row.qty > 0)
}

/**
 * 把一件东西给出去。
 *
 * **给了就少了**：`qty` 减一；减到 0 就整个转手，原主手里再没有它。
 * 这是这个模块唯一不可逆的操作，所以校验要严：
 * 东西得在、得是他的、数量得够、不能给自己、收的人得存在。
 * @param rows - 世界账本。
 * @param input - 谁给谁、哪件、说了什么、现在几点。
 * @returns 新的账本与被给出的那件的快照；给不成就是 undefined 加理由。
 */
export function handOver(
  rows: readonly Thing[],
  input: { readonly thingId: string; readonly from: string; readonly to: string; readonly note: string; readonly now: number },
): { readonly rows: Thing[]; readonly gave: Thing | null; readonly reason: string } {
  const { thingId, from, to, note, now } = input
  if (from === to) return { rows: [...rows], gave: null, reason: '给自己送东西没意思' }
  const index = rows.findIndex(row => row.id === thingId)
  if (index < 0) return { rows: [...rows], gave: null, reason: '世上没这件东西' }
  const thing = rows[index]!
  if (thing.qty <= 0) return { rows: [...rows], gave: null, reason: `${thing.name}已经没了` }
  if (thing.owner !== from) return { rows: [...rows], gave: null, reason: `${thing.name}不在你手上` }

  const handover: Handover = { at: now, from, to, note }
  const next: Thing = {
    ...thing,
    qty: thing.qty - 1,
    /** 只剩一份且给出去了：东西整个换主。 */
    owner: thing.qty - 1 <= 0 ? to : from,
    history: [...thing.history, handover],
  }
  const out = [...rows]
  out[index] = next
  return { rows: out, gave: next, reason: '' }
}

/**
 * 去量词：`一罐白毫` → `白毫`。
 *
 * 为什么需要：她说话时说的是"白毫"，账本上写的是"一罐白毫"——
 * 严格比字符串就永远匹配不上，于是她明明说过，世界却当她没听过。
 * 只去掉开头的数量词，**不动名字本身**。
 * @param name - 账本上的名字。
 * @returns 去掉数量词的名字（没量词就原样返回）。
 */
export function bareName(name: string): string {
  return name.replace(/^[一二三四五六七八九十几两\d]+[个只件把张条枚罐包盒袋瓶壶坛杯碗块根支管卷摞堆串匹克]/, '').trim() || name
}

/** 一件东西写成一句人话（给模型看，只陈述事实）。 */
export function thingLine(row: Thing): string {
  const holder = row.owner === 'world' ? '搁在那儿，谁都能拿' : `在${row.owner}手上`
  const left = row.qty > 1 ? `（还剩 ${row.qty} 份）` : ''
  return `- ${row.name}${left}：${row.note} ${holder}`
}

/**
 * 谁、知道哪些东西——**这一层决定的不是文笔，是这个社会真不真**。
 *
 * 踩过：白毫在欧阳克抽屉里，她从没听人说过，却张口就是"白毫倒是有一罐，
 * 在欧阳克手上"。数据是对的，可这不该是常识——真人不知道别人柜子里有什么。
 * 一句"我不开这个口"的分寸建在上帝视角上，那分寸就是假的。
 */
export interface Sightline {
  /** 谁在看。 */
  readonly who: string
  /**
   * 她**听说过**的物件 id：自己说过的、信里有人提过的。
   * 由调用方从她的信与发言里读出来——平台不猜她"应该知道"，只认她说出口的。
   */
  readonly knownIds?: readonly string[]
}

/**
 * 她此刻能看见的世界。
 *
 * 看得见只有四种情况，别的都不算：
 * 1. 在她手上（`owner` 是她）；
 * 2. 无主的，谁都能拿；
 * 3. 她经手过（流转记录里有到她那一笔）——给出去的东西当然记得在谁那儿；
 * 4. 她听说过（自己说过、或在信里读到过）。
 *
 * **"是熟人的"不算一条。** 熟不等于进过他家门。
 * @param rows - 世界账本。
 * @param view - 谁在看、她知道什么。
 * @returns 她看得见的那些（qty 为 0 的不算）。
 */
export function visibleTo(rows: readonly Thing[], view?: Sightline): Thing[] {
  const live = rows.filter(row => row.qty > 0)
  if (view === undefined) return live
  const known = new Set(view.knownIds ?? [])
  return live.filter(row =>
    row.owner === view.who
    || row.owner === 'world'
    || row.history.some(handover => handover.to === view.who || handover.from === view.who)
    || known.has(row.id),
  )
}

/**
 * 世界 → 一段"你知道这世上有什么"。
 *
 * 只说物与主，不说该不该要。要不要、开不开口，是他们的判断。
 * **不报总数**：知道"世上共几件"本身也是上帝视角。
 * @param rows - 世界账本。
 * @param view - 谁在看；不传就看全部（只给验收/面板用，不要用在人物提示词里）。
 * @returns 一段可放进系统提示的话；她看不见东西就空串。
 */
export function worldPrompt(rows: readonly Thing[], view?: Sightline): string {
  const live = visibleTo(rows, view)
  if (live.length === 0) return ''
  return [
    '【世上有什么】',
    ...live.slice(0, 8).map(thingLine),
    '你知道的就这些；别人的柜子里有什么，你不清楚。想要，得问人；给了就没。',
  ].join('\n')
}
