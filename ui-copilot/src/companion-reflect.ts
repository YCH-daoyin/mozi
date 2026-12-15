/**
 * 反思：从"发生过什么"到"我认为我是个什么人"。
 *
 * 为什么它和日记必须分开，而不是合成一种东西：
 *
 * - **日记记事实**：今天喝了半块饼、跟谁说了什么。不可改，可核对。
 * - **反思记判断**：这件事让我怎么看自己、怎么看他。**可改、会自相矛盾、允许过时。**
 *
 * 合起来就坏了：事实一旦能改就不是事实，判断一旦不能改就不是判断（人会改主意）。
 *
 * 三条硬规矩，缺一条它就会变成"AI 编自己的传记"：
 *
 * 一、**每条反思都要挂出处**（引用哪几条素材）。取自 Generative Agents 的做法：
 *    结论节点显式保存 `pointers to the memory objects that were cited`。
 *    没有出处的结论，半年后无法解释"她为什么变冷淡"，也无法审计有没有被话术污染。
 * 二、**只能从给定素材里推**，不许引入素材之外的人和事。
 * 三、**允许被取代**：新结论不删旧的，而是标 `superseded` —— 她三个月前怎么想自己，要查得到。
 *
 * 去哪：`reflections.ndjson`（只增），再由它聚合出 `self.md`（当前的自我叙事）。
 *
 * @module ui-copilot/companion-reflect
 */


import { join } from 'node:path'

import { stateStoreFile } from './companion-life.js'
import {
  insertReflection,
  rewriteReflections as rewriteReflectionRows,
  selectReflections,
  stateDb,
  type ReflectionRow,
} from './companion-store.js'
import { USER_ID } from './companion-life.js'

/** 一条反思。 */
export interface Reflection {
  readonly at: number
  /**
   * self = 关于我；person = 关于某个人；world = 关于世上的事；
   * pattern = 我发现自己"一到某种场面就这样"（情境→反应，要两条以上的事撑着）。
   */
  readonly kind: 'self' | 'person' | 'world' | 'pattern' | 'aim' | 'creed'
  /** kind=creed 时：哪一格三观（world/value/life）+ 她写的那句。 */
  readonly creed?: { readonly key: 'world' | 'value' | 'life'; readonly text: string }
  /** 结论本身（她自己的话，平台不改写）。 */
  readonly text: string
  /** 引用了哪几条素材（编号对应那一轮给她的清单）。 */
  readonly cited: readonly number[]
  /** kind=person 时是谁（归一之后的名字；对不上名册就没有这一栏）。 */
  readonly target?: string
  /**
   * 她原来写的那个名字（只在对不上名册时留）。
   *
   * 2026-12-14：归一挡掉的东西要留痕——不然"她的结论怎么没进关系表"就成了无头案。
   */
  readonly targetRaw?: string
  /**
   * 这条结论的态度（-1..1）：正 = 认可，负 = 留一手。
   * **她自己给的**，不是平台从字里猜的——`<!--regard:-0.3-->` 这个标记。
   */
  readonly regard?: number
  /**
   * 我猜他怎么看我（-1..1），`<!--meta:+0.3-->`。
   * 只有 kind=person 才有：这是"我内化的他的眼光"，是 Me，不是 I。
   */
  readonly meta?: number | undefined
  /** kind=aim 时：她想做成什么（她自己的话）。 */
  readonly aim?: string | undefined
  /** 这条结论里，她自报的"信不信他"（-1..1）。 */
  readonly trust?: number | undefined
  /** 这条结论里，她自报的"防他什么"。 */
  readonly guard?: string | undefined
  /** 这条结论里，她自报的"欠他什么"。 */
  readonly debt?: string | undefined
  /** kind=pattern 时：什么情境。 */
  readonly when?: string
  /** kind=pattern 时：她通常怎么反应。 */
  readonly then?: string
  /** 被哪一条（时间戳）取代了；0/undefined = 仍然作数。 */
  readonly supersededBy?: number
}

/** 一轮反思用的素材：一条编号 + 一句事实。 */
export interface Material {
  readonly index: number
  readonly at: number
  readonly text: string
}

/** 反思本放在这个人目录下。 */
export function reflectionsFile(root: string, name: string): string {
  return join(root, name, 'reflections.ndjson')
}

/**
 * 读反思本。
 *
 * 进库之后这里变成一次 SELECT：按时间正序，坏的写不进来（表结构就是约束）。
 * 旧文件（`reflections.ndjson`）只在迁移时读一次，见 `migrateReflections`。
 */
export async function readReflections(root: string, name: string): Promise<Reflection[]> {
  const db = stateDb(stateStoreFile(root, name))
  return selectReflections(db, name).map(row => toReflection(row))
}

/** 库行 → 她那条心得（把 optional 摊平，别把 undefined 塞进去）。 */
function toReflection(row: ReflectionRow): Reflection {
  const extra = (row.extra ?? {}) as Record<string, unknown>
  return {
    at: row.at,
    kind: row.kind as Reflection['kind'],
    text: row.body,
    cited: row.cited,
    ...(typeof extra.target === 'string' ? { target: extra.target } : {}),
    ...(typeof extra.regard === 'number' ? { regard: extra.regard } : {}),
    ...(typeof extra.meta === 'number' ? { meta: extra.meta } : {}),
    ...(typeof extra.trust === 'number' ? { trust: extra.trust } : {}),
    ...(typeof extra.guard === 'string' ? { guard: extra.guard } : {}),
    ...(typeof extra.debt === 'string' ? { debt: extra.debt } : {}),
    ...(typeof extra.when === 'string' ? { when: extra.when } : {}),
    ...(typeof extra.then === 'string' ? { then: extra.then } : {}),
    ...(typeof extra.aim === 'string' ? { aim: extra.aim } : {}),
    ...(row.superseded === true ? { superseded: true } : {}),
  } as Reflection
}

/** 她那条心得 → 库行。 */
function toRow(row: Reflection): ReflectionRow {
  const { at, kind, text, cited, ...rest } = row as Reflection & Record<string, unknown>
  const extra: Record<string, unknown> = {}
  for (const key of ['target', 'regard', 'meta', 'trust', 'guard', 'debt', 'when', 'then', 'aim']) {
    if (rest[key] !== undefined) extra[key] = rest[key]
  }
  return {
    at, kind: String(kind), body: String(text), cited,
    ...(Object.keys(extra).length === 0 ? {} : { extra }),
    ...(rest.superseded === true ? { superseded: true } : {}),
  }
}

/**
 * 追加一条（只增不改；"改主意"是新增一条并把旧的标 superseded）。
 *
 * 进库后 `appendReflection` 就是一次 INSERT——不再有"读全量再覆盖"，
 * 也就不会因为进程被杀丢半本。
 */
export async function appendReflection(root: string, name: string, row: Reflection): Promise<void> {
  const db = stateDb(stateStoreFile(root, name))
  insertReflection(db, name, toRow(row))
}

/**
 * 整本重写（只在"标 superseded"时用）。
 *
 * 走事务：要么全成，要么一条不动——不会再出现"删了一半"。
 */
export async function rewriteReflections(root: string, name: string, rows: readonly Reflection[]): Promise<void> {
  const db = stateDb(stateStoreFile(root, name))
  rewriteReflectionRows(db, name, rows.map(row => toRow(row)))
}

/**
 * 给模型看的素材清单（带编号，供引用）。
 * @param rows - 素材。
 * @returns 一段可放进提示词的清单。
 */
export function materialPrompt(rows: readonly Material[]): string {
  if (rows.length === 0) return ''
  return [
    '【最近发生过的事（只能从这里取，别引入别的）】',
    ...rows.map(row => `[${row.index}] ${row.text}`),
  ].join('\n')
}

/**
 * 解析她给的反思。
 *
 * 格式（她自己写，平台只解析）：
 * ```
 * [self] 我不爱别人替我写结局。 [1][4]
 * [person:欧阳克] 他懂行，但每次开口都带着算盘。 [2][5] <!--regard:-0.2--><!--meta:+0.4-->
 * [pattern] 被质疑本事 → 先反问凭什么，不先自辩 [3][6]
 * [aim] 我想把那几个茶馆里听来的人写下来 [7][11]
 * ```
 * 引用编号必须落在素材范围内——**超出范围的一律丢掉**，那说明她在编。
 * @param text - 模型的原始输出。
 * @param range - 素材条数（编号 1..range）。
 * @param now - 现在。
 * @returns 解析出的反思；解析不出来就是空数组。
 */
export function parseReflections(
  text: string,
  range: number,
  now: number,
  /**
   * 人名归一（可选）。给了就只认名册上的人与老板的几个写法；
   * 没给（老测试/老调用）就照原样收——不改变已有行为。
   */
  aliases?: PeopleAliases,
): Reflection[] {
  const rows: Reflection[] = []
  for (const line of text.split('\n')) {
    const match = /^\s*\[(self|person:[^\]\s]+|world|pattern|aim|creed:(world|value|life))\]\s*(.+)$/.exec(line)
    if (match === null) continue
    const tag = match[1]!
    const body = match[3] ?? ''
    const cites = [...body.matchAll(/\[(\d+)\]/g)]
      .map(hit => Number(hit[1]))
      .filter(index => Number.isFinite(index) && index >= 1 && index <= range)
    /** 结论本身要把引用标记剔掉（那是给平台看的，不是她的话）。 */
    /** 她自己给的态度（没有就按 0 算——"还没看法"也是一种看法）。 */
    const regardHit = /<!--\s*regard:([+-]?\d*\.?\d+)\s*-->/.exec(body)
    const regardValue = regardHit === null ? 0 : Math.max(-1, Math.min(1, Number(regardHit[1])))
    /**
     * **我猜他怎么看我**（米德的 Me）。
     * 只跟"关于某个人"的结论一起出现——猜别人怎么看我，前提是心里有那个人。
     */
    const metaHit = /<!--\s*meta:([+-]?\d*\.?\d+)\s*-->/.exec(body)
    const metaValue = metaHit === null ? undefined : Math.max(-1, Math.min(1, Number(metaHit[1])))
    /** 信不信他：跟"我怎么看他"分开记——人可以不错，但话不一定算数。 */
    const trustHit = /<!--\s*trust:([+-]?\d*\.?\d+)\s*-->/.exec(body)
    const trustValue = trustHit === null ? undefined : Math.max(-1, Math.min(1, Number(trustHit[1])))
    /** 防他什么、欠他什么：一句话，原样收着，不改写。 */
    const guardHit = /<!--\s*guard:([^>]*)-->/i.exec(body)
    const guardValue = (guardHit?.[1] ?? '').trim().slice(0, 60)
    const debtHit = /<!--\s*debt:([^>]*)-->/i.exec(body)
    const debtValue = (debtHit?.[1] ?? '').trim().slice(0, 60)
    const clean = body
      .replace(/<!--\s*regard:[^>]*-->/g, '')
      .replace(/<!--\s*meta:[^>]*-->/g, '')
      .replace(/<!--\s*trust:[^>]*-->/g, '')
      .replace(/<!--\s*guard:[^>]*-->/g, '')
      .replace(/<!--\s*debt:[^>]*-->/g, '')
      .replace(/\[(\d+)\]/g, '')
      .replace(/\s+/g, ' ')
      .trim()
    /** 没有出处的结论不要：那就是编。 */
    if (clean === '' || cites.length === 0) continue
    if (tag === 'self') rows.push({ at: now, kind: 'self', text: clean, cited: cites })
    /**
     * **三观：她自己写的那三条。**
     *
     * 2026-11-27 23:24 老板："提示词里不应该把整个历史塞进去，
     * 而是应该用 llm 通过反思来把整个变动的历史反思成一个核心三观。"
     *
     * 这就是那条通道——它原来**根本不存在**（`creed` 只有读，没有写）。
     * 三观要慢：至少三条事撑着，才许改一句。
     */
    else if (tag === 'creed:world' || tag === 'creed:value' || tag === 'creed:life') {
      if (cites.length < 3) continue
      const key = tag.split(':')[1] as 'world' | 'value' | 'life'
      rows.push({ at: now, kind: 'creed', text: clean, cited: cites, creed: { key, text: clean.slice(0, 120) } })
    }
    else if (tag === 'world') rows.push({ at: now, kind: 'world', text: clean, cited: cites })
    else if (tag === 'aim') {
      /**
       * **想做成的事，也要有出处。**
       *
       * 她不能凭一句"我想当作家"就给自己派个目标——那跟平台派给她没区别。
       * 至少两条事撑着：老往哪儿跑、留下的东西在说什么。
       */
      if (cites.length < 2) continue
      rows.push({ at: now, kind: 'aim', text: clean, cited: cites, aim: clean.slice(0, 80) })
    }
    else if (tag === 'pattern') {
      /**
       * **模式要有两条以上的事撑着**。
       * 一件事只是"这次怎么回事"，两次以上才谈得上"我老是这样"——
       * 不然她每天都能给自己发明一条脾气，那就不是性格，是随机。
       */
      if (cites.length < 2) continue
      const split = /^(.{1,60}?)\s*(?:→|->|=>)\s*(.+)$/.exec(clean)
      if (split === null) continue
      const when = (split[1] ?? '').trim()
      const then = (split[2] ?? '').trim()
      if (when === '' || then === '') continue
      rows.push({ at: now, kind: 'pattern', text: clean, cited: cites, when, then })
    } else {
      const rawTarget = tag.slice('person:'.length)
      const resolved = aliases === undefined ? { who: rawTarget, ok: true } : resolvePerson(rawTarget, aliases)
      rows.push({
        at: now, kind: 'person', text: clean, cited: cites,
        /**
         * 对不上名册的**不署名**：她的话还留着，但不往谁的名下记。
         * （不写成 `self`——她写的确实不是关于自己，硬改是替她改意思。）
         */
        ...(resolved.ok ? { target: resolved.who } : { targetRaw: rawTarget }),
        regard: regardValue, meta: metaValue,
        trust: trustValue,
        guard: guardValue === '' ? undefined : guardValue,
        debt: debtValue === '' ? undefined : debtValue,
      })
    }
  }
  return rows
}

/**
 * 把"关于自己的反思"聚合成一段自我叙事（就是 self.md 的内容）。
 *
 * 只取**仍然作数**的那些（没被 superseded），最新的在后——
 * 因为她最近的想法最接近现在的她。
 * @param rows - 反思本。
 * @param limit - 最多取几条。
 * @returns 一段可放进提示词的话；没有就空串。
 */
export function selfNarrative(rows: readonly Reflection[], limit = 8): string {
  /**
   * **判决和模式，是两样东西。**
   *
   * 2026-11-27 15:3x 拿新基座（第十三节"她怎么长"）审代码，审出这一处：
   *
   * 这里原来只收 `kind === 'self'`——那些是**对自己的判决**：
   *   "我把那口吃的排在回话后头"
   *   "他一句话把我说轻了，我当场不省自己的不是"
   * 判决进得了提示词，却一步也挪不动她（诺伦-霍克斯玛：那是反刍）。
   *
   * 而她库里真正写成"下一次"的那些，是 `pattern`：
   *   「屋里静得只剩自己的呼吸 → 往有人的地方去，可到了也不跟人搭话，
   *     只捧着一只杯子站着，听自己的脚步声，够了就回来」
   * **这条一次都没进过提示词。**
   *
   * 现在两种都收，pattern 按"什么场面上 → 我通常怎么做"原样摆出来——
   * 它本来就是 if-then，那是能改下一次的那种反思。
   */
  const live = rows.filter(row => (row.kind === 'self' || row.kind === 'pattern')
    && row.supersededBy === undefined)
  if (live.length === 0) return ''
  const recent = live.slice(-limit)
  const pattern = recent.filter(row => row.kind === 'pattern')
  const self = recent.filter(row => row.kind === 'self')
  return [
    '【你自己说过的、关于你自己的话】',
    ...self.map(row => `- ${row.text}`),
    ...(pattern.length === 0 ? [] : [
      '【你身上那些"一到某个场面就这样"的规律】（不是毛病，是你自己看出来的）',
      ...pattern.map(row => `- ${row.when ?? ''} → ${row.then ?? row.text}`),
    ]),
    '这些是你自己从经历里得出的，不是你出生时被写好的。哪条你如今不认了，可以改——但改了要留痕。',
  ].join('\n')
}

/** 关于某个人的结论（给关系用）。 */
export function aboutPerson(rows: readonly Reflection[], who: string | readonly string[], limit = 4): string {
  /**
   * **同一个人有好几个称呼。**
   *
   * 2026-12-14 19:3x 查出：提示词让她写 `[person:他]`，解析出来 `target` 就是"他"；
   * 而读的时候问的是 `aboutPerson(rows, '老板')`——**对不上**。
   * 她认认真真写下的结论，一条也回不到她眼前。
   * 还有人写全名"赵甲"、写姓"赵"。所以读的时候按一个名单认。
   */
  const names = typeof who === 'string' ? [who] : who
  const live = rows.filter(row => row.kind === 'person' && row.target !== undefined
    && names.includes(row.target) && row.supersededBy === undefined)
  if (live.length === 0) return ''
  return live.slice(-limit).map(row => row.text).join('；')
}

/**
 * **人名归一：她写下的那一个称呼，对得上世上的哪一个人。**
 *
 * 2026-12-14 19:3x。两个毛病都是同一个根：
 *
 * 一、**同一个人被写成好几个人。** 老板在提示词里叫"他"，全名"赵甲"，姓"赵"——
 *    她随手写哪个，平台就新开一条关系。王语嫣那儿有 `赵甲`，黄蓉那儿有 `赵`，
 *    于是"她怎么看老板"被拆成几条，互不知情。
 * 二、**不是人也能写成"关于某个人"。** 李师师那儿有一条 `[person:我自己那点没办成的]`——
 *    她把半句话塞进了人名栏，平台就照着开了个人。
 *
 * 所以这里只做一件事：**对得上名册的才是一个人**。
 * 老板的几种写法归一成 `老板`（写回时再变 `owner`）；名册上的名字一字不改；
 * 对不上的一律 `ok=false`——她的那句话仍然留着，但**不往谁的名下记**。
 *
 * @param raw - 她写的那个名字（`[person:…]` 里的原文）。
 * @param aliases - 老板的几种写法 + 名册上的人。
 * @returns `who` 归一到的人名；`ok=false` 表示这不是一个人。
 */
export function resolvePerson(raw: string, aliases: PeopleAliases): { readonly who: string; readonly ok: boolean } {
  const clean = raw.trim()
    .replace(/^[「『"'（(\[]+|[」』"'）)\]]+$/gu, '')
    .replace(/[，。、；：,.;:]+$/u, '')
    .trim()
  if (clean === '' || clean.length > 8) return { who: '', ok: false }
  /**
   * **归一成用户的 id，不是"老板"两个字。**
   *
   * 2026-12-14 19:29 用户："哪里有什么老板？？？？我就是个普通用户……
   * 你得给我有一个固定的 user id，其他的都是昵称，假名。"
   *
   * 所以在账本里他是 `USER_ID`；"他/老板/赵甲/赵/张三"都只是称呼，
   * 是她自己听到或写下的那一个——**称呼不进主键**。
   */
  if (aliases.owner.includes(clean)) return { who: USER_ID, ok: true }
  if (aliases.known.includes(clean)) return { who: clean, ok: true }
  return { who: clean, ok: false }
}

/** 人名归一等号：老板的几种写法，和名册上的人。 */
export interface PeopleAliases {
  /** 老板可能被写成的样子（`他` / `老板` / `赵甲` / `赵`）。 */
  readonly owner: readonly string[]
  /** 名册上的人（成员、地点上那些掌柜先生）。 */
  readonly known: readonly string[]
}
