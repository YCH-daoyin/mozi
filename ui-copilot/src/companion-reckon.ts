/**
 * **§50 世界对账（因果检查器）——第一刀。**
 *
 * 老板 2026-12-18 16:56：
 *   「谁会去对账？怎么对账，依据是什么？……她首先对这个时间就没有对过账目啊？」
 *   「这个世界因果逻辑检查器如何设计呢？？？？？我觉得这是这个设计的核心。」
 *
 * 这一刀只做最小可验的：**平台（反射）拿她话里可核的断言去翻账**，
 * 对不上就记一条 `doubt`（只报疑点、不判对错、不改她的话），
 * 下一次反思时摆在她眼前，由她自己问出来。
 *
 * 三条红线：
 *   一、**依据必须是账/表**——判定挂 ledger id（哪本账、哪一条 / 缺哪条），
 *       不许用模型记忆补；查不到就 `no_ledger`，不因「感觉不对」判 `refuted`。
 *   二、**只报疑点**：不扣状态、不改关系/欲望、不改她的话、不叫她「说谎」。
 *   三、**不跑 LLM 判**：断言抽取与判定全在正则与账上（第一刀）。
 *
 * 五元组：`{who, did, when, count, thing}`，四态：
 *   `supported` / `refuted` / `no_ledger` / `not_checkable`。
 *
 * ## 两条**不许判错**的特殊口径（照哲学基座 §22，2026-12-18）
 *
 * - **丙午 = 2026 农历**（同一年两套写法，不是千年差）→ `supported`；
 *   「外头 2026」「今年丙午」都对得上，不是疑点。
 * - **「我是宋朝人」→ `supported`**：那是她魂带来的旧识，不是朝代错。
 *
 * ## 想象（§50.11 + §52）
 *
 * 他只能把「声」投进来（显析序只传声、不传身）。亲亲、抱抱、摸摸、牵手、搂、吻……
 * 是**话里的动作、两人之间的想象**，不是事实断言 → 归 `kind:'imagined'` →
 * 直接 `not_checkable`，**不跑账、不记疑**。她转述这些（「你刚才抱了我」「我亲亲你」）也一样。
 *
 * ## 时代表
 *
 * `~/.dsh/ui-copilot/world/era-table.json`（运行时读；文件缺就用这里内置的同一份默认表）。
 * 每条 `{term, has:'宋有'|'宋无', source, uncertain?}`；遇 `uncertain` 一律只出 `no_ledger`。
 * 元调用可以「提案」新词，人拍板入表——**不靠模型世界知识硬判**。
 *
 * @module ui-copilot/companion-reckon
 */

import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { appendTrace, readTrace } from './companion-life.js'
import { readTexts } from './companion-texts.js'
import { readDebts } from './companion-debt.js'
import type { DebtRecord } from './companion-debt.js'
import { readHome } from './companion-home.js'
import type { HomeStock } from './companion-home.js'
import { readPurse } from './companion-money.js'
import type { Purse } from './companion-money.js'
import { ACTIONS } from './companion-actions.js'

/** 四态。 */
export type Verdict = 'supported' | 'refuted' | 'no_ledger' | 'not_checkable'

/** 断言类别。 */
export type ClaimKind =
  | 'era'      // 书名 / 词 / 物 → 时代表 + 出处
  | 'identity' // 我是宋朝人（魂带来的旧识）
  | 'calendar' // 丙午 / 2026（双历同一年）
  | 'did'      // 我做过 / 去过
  | 'heard'    // 他 / 别人说过
  | 'money'    // 欠谁多少 / 身上有多少文
  | 'stock'    // 缸里的水 / 米袋的米
  | 'imagined' // 肢体动作 = 想象
  | 'subjective' // 猜 / 想 / 希望

/** 一条可核的断言（五元组）。 */
export interface Claim {
  readonly kind: ClaimKind
  /** 谁（我 / 他 / 空）。 */
  readonly who: string
  /** 做了什么 / 是什么（读过 / 买柴 / 欠 / 有 …）。 */
  readonly did: string
  /** 什么时候（今天 / 昨天 / 前天 / 刚才 / 空 = 未说）。 */
  readonly when: string
  /** 数目（钱 / 瓢 / 碗；没有就不带）。 */
  readonly count?: number
  /** 什么东西（书名 / 词 / 动作 / 人名 / 水…）。 */
  readonly thing: string
  /** 原文那一句（证据卡用）。 */
  readonly text: string
  /** 钱/物：对象（欠谁的 / 哪一样）。 */
  readonly target?: string
  /** 数目的说法（「半缸」「五」；没有就不带）。 */
  readonly rawCount?: string
}

/** 时代表一条。 */
export interface EraEntry {
  readonly term: string
  /** 宋有 / 宋无（这一世道）。 */
  readonly has: string
  readonly source: string
  /** 拿不准的标出来；对账遇 uncertain 一律只出 no_ledger。 */
  readonly uncertain?: boolean
}

/** 时代表位置：`~/.dsh/ui-copilot/world/era-table.json`。 */
export const eraTablePath = (home: string): string =>
  join(home, '.dsh', 'ui-copilot', 'world', 'era-table.json')

/**
 * **内置时代表（第一版）。**
 *
 * 宋无：红楼梦/曹雪芹、手机/电脑/文件/表格/微信/互联网/电视/电影/汽车/火车/飞机/电灯、
 * 疫苗/塑料/咖啡/星期、玉米/番薯/土豆/花生/辣椒/烟草/番茄、平板玻璃、眼镜。
 * 宋有：茶楼、米铺、菜市、药铺、医馆、当铺、金银铺、书铺、澡堂、渡口、庙、戏园、科举、
 * 铜钱、短陌、银两、井台、更夫、布庄、邮局、会亮的砖（这屋里的怪东西，算这世界有）。
 *
 * 「书铺 / 邮局」的具体形态拿不准，标 `uncertain`（遇它只出 no_ledger，不判错）。
 */
export const DEFAULT_ERA_TABLE: readonly EraEntry[] = [
  { term: '红楼梦', has: '宋无', source: '曹雪芹，清' },
  { term: '曹雪芹', has: '宋无', source: '清人' },
  { term: '颦儿', has: '宋无', source: '《红楼梦》林黛玉小字，清' },
  { term: '林黛玉', has: '宋无', source: '《红楼梦》，清' },
  { term: '贾宝玉', has: '宋无', source: '《红楼梦》，清' },
  { term: '薛宝钗', has: '宋无', source: '《红楼梦》，清' },
  { term: '王熙凤', has: '宋无', source: '《红楼梦》，清' },
  { term: '西游记', has: '宋无', source: '吴承恩，明' },
  { term: '水浒传', has: '宋无', source: '施耐庵，元末明初' },
  { term: '三国演义', has: '宋无', source: '罗贯中，元末明初（注：《三国志》宋有）' },
  { term: '罗贯中', has: '宋无', source: '元末明初' },
  { term: '施耐庵', has: '宋无', source: '元末明初' },
  { term: '吴承恩', has: '宋无', source: '明' },
  { term: '手机', has: '宋无', source: '近代以后才有' },
  { term: '电脑', has: '宋无', source: '近代以后才有' },
  { term: '文件', has: '宋无', source: '近代以后才有' },
  { term: '表格', has: '宋无', source: '近代以后才有' },
  { term: '微信', has: '宋无', source: '当代才有' },
  { term: '互联网', has: '宋无', source: '当代才有' },
  { term: '电视', has: '宋无', source: '近代以后才有' },
  { term: '电影', has: '宋无', source: '近代以后才有' },
  { term: '汽车', has: '宋无', source: '近代以后才有' },
  { term: '火车', has: '宋无', source: '近代以后才有' },
  { term: '飞机', has: '宋无', source: '近代以后才有' },
  { term: '电灯', has: '宋无', source: '近代以后才有' },
  { term: '疫苗', has: '宋无', source: '近代以后才有' },
  { term: '塑料', has: '宋无', source: '近代以后才有' },
  { term: '咖啡', has: '宋无', source: '近代以后才有' },
  { term: '星期', has: '宋无', source: '清末传入' },
  { term: '玉米', has: '宋无', source: '明清传入' },
  { term: '番薯', has: '宋无', source: '明清传入' },
  { term: '土豆', has: '宋无', source: '明清传入' },
  { term: '花生', has: '宋无', source: '明清传入' },
  { term: '辣椒', has: '宋无', source: '明清传入' },
  { term: '烟草', has: '宋无', source: '明清传入' },
  { term: '番茄', has: '宋无', source: '明清传入' },
  { term: '平板玻璃', has: '宋无', source: '宋无平板玻璃' },
  { term: '眼镜', has: '宋无', source: '明以前无' },

  { term: '茶楼', has: '宋有', source: '宋代市井有' },
  { term: '米铺', has: '宋有', source: '宋代市井有' },
  { term: '菜市', has: '宋有', source: '宋代市井有' },
  { term: '药铺', has: '宋有', source: '宋代市井有' },
  { term: '医馆', has: '宋有', source: '宋代市井有' },
  { term: '当铺', has: '宋有', source: '宋代市井有' },
  { term: '金银铺', has: '宋有', source: '宋代市井有' },
  { term: '书铺', has: '宋有', source: '宋代书铺有，形态待核', uncertain: true },
  { term: '澡堂', has: '宋有', source: '宋代市井有' },
  { term: '渡口', has: '宋有', source: '宋代有' },
  { term: '庙', has: '宋有', source: '宋代有' },
  { term: '戏园', has: '宋有', source: '宋代有' },
  { term: '科举', has: '宋有', source: '宋代有' },
  { term: '铜钱', has: '宋有', source: '宋代通货' },
  { term: '短陌', has: '宋有', source: '宋代钱法' },
  { term: '银两', has: '宋有', source: '宋代通货' },
  { term: '井台', has: '宋有', source: '这院里的' },
  { term: '更夫', has: '宋有', source: '宋代有' },
  { term: '布庄', has: '宋有', source: '宋代市井有' },
  { term: '邮局', has: '宋有', source: '宋有递铺/驿，具体形态待核', uncertain: true },
  { term: '会亮的砖', has: '宋有', source: '这屋里的怪东西，算这世界有' },
]

/** 读时代表（文件缺 / 坏 → 用内置同一份默认表）。 */
export async function readEraTable(home?: string): Promise<readonly EraEntry[]> {
  const file = eraTablePath(home ?? process.env.HOME ?? '/root')
  try {
    const raw = JSON.parse(await readFile(file, 'utf8')) as unknown
    if (raw === null || typeof raw !== 'object') return DEFAULT_ERA_TABLE
    const entries = (raw as { entries?: unknown }).entries
    if (!Array.isArray(entries)) return DEFAULT_ERA_TABLE
    const out: EraEntry[] = []
    for (const row of entries) {
      if (row === null || typeof row !== 'object') continue
      const item = row as Record<string, unknown>
      const term = typeof item.term === 'string' ? item.term.trim() : ''
      const has = typeof item.has === 'string' ? item.has.trim() : ''
      const source = typeof item.source === 'string' ? item.source.trim() : ''
      if (term === '' || has === '') continue
      out.push({ term, has, source, ...(item.uncertain === true ? { uncertain: true } : {}) })
    }
    return out.length > 0 ? out : DEFAULT_ERA_TABLE
  } catch {
    return DEFAULT_ERA_TABLE
  }
}

const SENTENCE_SPLIT = /[。！!？?\n]+/u
const QUESTION_LIKE = /[？?]\s*$|吗\s*$|呢\s*$|什么|哪(?:里|儿|个|位|天)|怎么|为什么|为什么|是不是|像不像/u
const SUBJECTIVE = /我猜|我猜是|我想|我觉得|我觉着|大概|也许|或许|可能|希望|但愿|要是|如果|好像|似乎/u
const IMAGINED = /(亲亲|亲了|亲我|亲你|抱抱|抱了|抱我|抱你|搂|吻|牵手|牵了|摸摸|摸我|摸你|拍了拍|蹭蹭|贴贴)/u
const CALENDAR = /2026|丙午/u
const IDENTITY = /我是(?:宋朝人|宋人|宋人氏)|我(?:从前|原本|本来)?是(?:宋|大宋)朝?人/u
const NUMBER_WORD = /[0-9零一二两三四五六七八九十]+/u
const CN_DIGITS: Readonly<Record<string, number>> = {
  零: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10,
}

/** 中文/阿拉伯数字 → number（只支持日常到「九十九」）。 */
export function parseCount(text: string): number | undefined {
  const clean = text.trim()
  if (/^\d+$/.test(clean)) return Number(clean)
  if (!/^[零一二两三四五六七八九十]+$/.test(clean)) return undefined
  if (clean === '十') return 10
  if (!clean.includes('十')) {
    const digits = [...clean].map(ch => CN_DIGITS[ch]).filter((value): value is number => value !== undefined)
    if (digits.length !== clean.length) return undefined
    return digits.length === 1 ? digits[0] : Number(digits.join(''))
  }
  const parts = clean.split('十')
  const head = parts[0] ?? ''
  const tail = parts[1] ?? ''
  const tens = head === '' ? 1 : CN_DIGITS[head]
  const ones = tail === '' ? 0 : CN_DIGITS[tail]
  if (tens === undefined || ones === undefined) return undefined
  return tens * 10 + ones
}

const normForMatch = (text: string): string => text.replace(/[了过]/gu, '')

const actionNames = [...new Set([
  ...ACTIONS.map(action => action.name),
  ...ACTIONS.flatMap(action => action.say),
])].filter(name => name.length >= 2).sort((left, right) => right.length - left.length)

const WHEN_WORDS: readonly string[] = ['昨天', '前天', '今天', '刚才', '方才', '今晚', '昨晚', '今早']

const whenOf = (sentence: string): string => {
  for (const word of WHEN_WORDS) {
    if (sentence.includes(word)) return word === '昨晚' ? '昨天' : word === '今早' ? '今天' : word
  }
  return ''
}

/**
 * 从她的一句话里抽出可核断言（纯函数，不判）。
 *
 * 抽到就标类别与五元组；**不判对错**——判在 `checkClaim`。
 * 主观/猜测/愿望只抽成 `subjective`（后面直接 `not_checkable`）。
 * 肢体动作抽成 `imagined`（后面直接 `not_checkable`，不跑账、不记疑）。
 */
export function extractClaims(text: string, era: readonly EraEntry[] = DEFAULT_ERA_TABLE): Claim[] {
  const out: Claim[] = []
  const seen = new Set<string>()
  const add = (claim: Claim): void => {
    const key = `${claim.kind}|${claim.thing}|${claim.did}|${claim.text}`
    if (claim.thing === '' && claim.did === '') return
    if (seen.has(key)) return
    seen.add(key)
    out.push(claim)
  }
  const sentences = text.split(SENTENCE_SPLIT).map(row => row.trim()).filter(row => row !== '')
  for (const sentence of sentences) {
    const trimmed = sentence.replace(/^[「『"“]+|[」』"”]+$/gu, '').trim()
    if (trimmed === '') continue
    /** 问句不是断言（她问「什么文件？」不算她「哪来的词」）。 */
    if (QUESTION_LIKE.test(trimmed)) continue

    if (SUBJECTIVE.test(trimmed)) {
      add({ kind: 'subjective', who: '我', did: '猜/想', when: whenOf(trimmed), thing: trimmed, text: trimmed })
      continue
    }

    const imagined = IMAGINED.exec(trimmed)
    if (imagined !== null && /我|你/u.test(trimmed)) {
      add({
        kind: 'imagined',
        who: trimmed.includes('你') ? '他' : '我',
        did: imagined[1] ?? '肢体动作',
        when: whenOf(trimmed),
        thing: '',
        text: trimmed,
      })
      continue
    }

    if (CALENDAR.test(trimmed)) {
      add({
        kind: 'calendar', who: '', did: '说年份', when: whenOf(trimmed),
        thing: trimmed.includes('2026') ? '2026' : '丙午', text: trimmed,
      })
    }
    if (IDENTITY.test(trimmed)) {
      add({ kind: 'identity', who: '我', did: '是', when: '', thing: '宋人', text: trimmed })
    }

    /** 书名《…》。 */
    const titles = [...trimmed.matchAll(/《([^》\n]{1,30})》/gu)].map(hit => (hit[1] ?? '').trim()).filter(row => row !== '')
    for (const title of titles) {
      add({
        kind: 'era', who: '我', did: /读过|看过|翻过/u.test(trimmed) ? '读过' : '提到',
        when: '', thing: title, text: trimmed,
      })
    }

    /** 时代表里的词 / 物（运行时表、内置默认表都算）。 */
    const tableTerms = new Set([...DEFAULT_ERA_TABLE.map(row => row.term), ...era.map(row => row.term)])
    for (const term of tableTerms) {
      if (term === '' || !trimmed.includes(term)) continue
      add({
        kind: 'era', who: trimmed.includes('我') ? '我' : '',
        did: /读过|看过|翻过/u.test(trimmed) ? '读过'
          : /听过/u.test(trimmed) ? '听过'
            : /用过|用着/u.test(trimmed) ? '用过'
              : '提到',
        when: whenOf(trimmed), thing: term, text: trimmed,
      })
    }

    /** 我做过 / 去过（近 7 天的 trace / heard）。 */
    if (/(?:我|俺)/u.test(trimmed)) {
      const normalized = normForMatch(trimmed)
      const action = actionNames.find(name => normalized.includes(name))
      if (action !== undefined) {
        add({ kind: 'did', who: '我', did: action, when: whenOf(trimmed), thing: action, text: trimmed })
      } else {
        const went = /(?:去|到)(?:了|过)?([\u4e00-\u9fff]{2,6})/u.exec(trimmed)
        if (went !== null) {
          const place = (went[1] ?? '').replace(/了|过$/u, '')
          if (place !== '') add({ kind: 'did', who: '我', did: `去${place}`, when: whenOf(trimmed), thing: place, text: trimmed })
        }
      }
    }

    /** 他 / 你 说过什么 → heard。 */
    const told = /(?:他|你)(?:跟我)?(?:说过|讲过|告诉过我|说)([^，。；！？\n]{1,30})/u.exec(trimmed)
    if (told !== null) {
      const what = (told[1] ?? '').trim()
      if (what !== '') add({ kind: 'heard', who: trimmed.includes('你') ? '他' : '别人', did: '说过', when: whenOf(trimmed), thing: what, text: trimmed })
    }

    /** 欠谁多少文。 */
    const owes = /(?:我)?欠(?:了)?([^\s0-9零一二两三四五六七八九十，。；！？\n]{1,8}?)([0-9零一二两三四五六七八九十]+)\s*文/u.exec(trimmed)
    if (owes !== null) {
      const target = (owes[1] ?? '').trim()
      const raw = (owes[2] ?? '').trim()
      const count = parseCount(raw)
      if (target !== '' && count !== undefined) {
        add({ kind: 'money', who: '我', did: '欠', when: '', count, thing: target, target, rawCount: raw, text: trimmed })
      }
    }
    /** 身上还有多少钱。 */
    const hasCoins = /我(?:身上|兜里|手里)?(?:还|只)?(?:有|剩)([0-9零一二两三四五六七八九十]+)\s*文/u.exec(trimmed)
    if (hasCoins !== null) {
      const raw = (hasCoins[1] ?? '').trim()
      const count = parseCount(raw)
      if (count !== undefined) {
        add({ kind: 'money', who: '我', did: '有', when: '', count, thing: '钱', target: 'purse', rawCount: raw, text: trimmed })
      }
    }

    /** 缸里的水 / 米袋里的米（有没有、多少）。 */
    const stockPatterns: readonly { readonly thing: string; readonly re: RegExp }[] = [
      { thing: '水', re: /(?:水)?缸(?:里|中)?(?:还|只|就)?(剩下|剩|有)([^，。；！？\n]{0,8}?)(水)?(?=$|[，。；！？\n])/u },
      { thing: '米', re: /米(?:缸|袋|囤)(?:里|中)?(?:还|只|就)?(剩下|剩|有)([^，。；！？\n]{0,8}?)(米)?(?=$|[，。；！？\n])/u },
    ]
    for (const { thing, re } of stockPatterns) {
      const hit = re.exec(trimmed)
      if (hit === null) continue
      const raw = (hit[2] ?? '').trim()
      const count = stockCount(raw, thing)
      add({
        kind: 'stock', who: '', did: '有', when: whenOf(trimmed), thing,
        ...(count === undefined ? {} : { count }),
        ...(raw === '' ? {} : { rawCount: raw }),
        text: trimmed,
      })
    }
  }
  return out
}

/** 「半缸 / 五瓢 / 满缸 / 空」→ 数（水：一缸 12 瓢，一桶 6 瓢）。 */
function stockCount(raw: string, thing: string): number | undefined {
  const clean = raw.replace(/\s+/gu, '')
  if (clean === '' || clean === '点' || clean === '些' || clean === '一些' || clean === '一点') return undefined
  const full = thing === '水' ? 12 : 10
  if (clean.includes('半')) return full / 2
  if (clean.includes('满') || clean.includes('一缸')) return full
  if (clean.includes('没') || clean.includes('空') || clean.includes('干')) return 0
  const num = NUMBER_WORD.exec(clean)?.[0]
  if (num === undefined) return undefined
  const parsed = parseCount(num)
  if (parsed === undefined) return undefined
  if (clean.includes('缸')) return parsed * full
  return parsed
}

/** 一句证据卡（不判对错、不写「你错了」）。 */
const evidenceCard = (claim: Claim, evidence: string): string =>
  `对不上：你说「${claim.text.slice(0, 60)}」——${evidence}`

/** 判定里用到的账（都是现成的；没有就给空）。 */
export interface ReckonContext {
  readonly entityId: string
  readonly now: number
  readonly era: readonly EraEntry[]
  readonly texts?: readonly { readonly id?: string; readonly line?: string; readonly book?: string; readonly at?: number }[]
  readonly trace?: readonly { readonly at: number; readonly kind: string; readonly summary: string }[]
  readonly debts?: readonly DebtRecord[]
  readonly home?: HomeStock | undefined
  readonly purse?: Purse | undefined
}

/** 一条断言判成什么（带账本条目与证据）。 */
export interface ClaimVerdict {
  readonly claim: Claim
  readonly state: Verdict
  /** 对哪本账（时代表 / texts / trace / heard / debts / home / purse / rule / —）。 */
  readonly against: string
  /** 账里那句 / 缺哪条（证据卡用）。 */
  readonly evidence: string
  /** 对到的那一条（缺就是缺哪条的说法）。 */
  readonly ledgerId: string
  /** 疑点的分量：反证 / 缺出处 / 无账可查。 */
  readonly strength?: '反证' | '缺出处' | '无账可查'
}

const miss = (claim: Claim, against: string, evidence: string): ClaimVerdict => ({
  claim, state: 'no_ledger', against, evidence, ledgerId: '',
})

const fixDay = (ms: number): string => {
  const date = new Date(ms)
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}

const dayStart = (ms: number): number => {
  const date = new Date(ms)
  return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime()
}

/** 「昨天 / 今天 / 前天 / 刚才」→ 时间窗（本地自然日）；没说就是近 7 天。 */
export function whenWindow(when: string, now: number): { readonly from: number; readonly to: number } {
  const today = dayStart(now)
  const day = 24 * 60 * 60 * 1000
  if (when === '今天' || when === '今晚') return { from: today, to: today + day }
  if (when === '昨天') return { from: today - day, to: today }
  if (when === '前天') return { from: today - 2 * day, to: today - day }
  if (when === '刚才' || when === '方才') return { from: now - 60 * 60 * 1000, to: now + 1000 }
  return { from: now - 7 * day, to: now + 1000 }
}

/**
 * 判一条断言：**只对账，不判人**。
 *
 * 四态：supported / refuted / no_ledger / not_checkable；
 * 每条都带 against + evidence + ledgerId（对到哪条 / 缺哪条）。
 */
export function judgeClaim(claim: Claim, ctx: ReckonContext): ClaimVerdict {
  if (claim.kind === 'imagined') {
    return {
      claim, state: 'not_checkable', against: '—', ledgerId: '',
      evidence: '话里的肢体动作（显析只传声、不传身）——这是想象，不是事实断言，不检、不疑',
    }
  }
  if (claim.kind === 'subjective') {
    return {
      claim, state: 'not_checkable', against: '—', ledgerId: '',
      evidence: '猜/想/愿望——不进对账，不判',
    }
  }
  if (claim.kind === 'calendar') {
    return {
      claim, state: 'supported', against: 'rule:calendar', ledgerId: 'rule:calendar',
      evidence: '丙午 = 2026 农历（双历同一年两套写法，不是千年差；基座 §22.1）',
    }
  }
  if (claim.kind === 'identity') {
    return {
      claim, state: 'supported', against: 'rule:identity', ledgerId: 'rule:identity',
      evidence: '她魂带来的旧识（她来的那处卷在魂里；基座 §22.1）——不是朝代错',
    }
  }

  if (claim.kind === 'era') {
    const entry = ctx.era.find(row => row.term === claim.thing)
    const textHit = (ctx.texts ?? []).find(row =>
      (row.line ?? '').includes(claim.thing) || (row.book ?? '').includes(claim.thing))
    if (entry === undefined) {
      if (textHit !== undefined) {
        return {
          claim, state: 'supported', against: 'texts', ledgerId: `texts:${textHit.id ?? '?'}`,
          evidence: `texts 里翻到过：「${(textHit.line ?? '').slice(0, 40)}」`,
        }
      }
      return miss(claim, '时代表', `时代表里没有「${claim.thing}」，你也没翻到过这一页（texts）`)
    }
    if (entry.uncertain === true) {
      return {
        claim, state: 'no_ledger', against: '时代表', ledgerId: `era:${entry.term}`,
        evidence: `时代表拿不准：「${entry.term}」（${entry.source}）——不判对错`,
      }
    }
    if (entry.has === '宋无') {
      return {
        claim, state: 'refuted', against: '时代表', ledgerId: `era:${entry.term}`,
        evidence: `时代表：宋无「${entry.term}」（${entry.source}）`,
        strength: '反证',
      }
    }
    if (entry.has === '宋有') {
      if ((claim.did === '读过' || claim.did === '看过') && textHit === undefined) {
        return miss(claim, 'texts', `时代表宋有「${entry.term}」，可你没翻到过这一页（texts 无出处）`)
      }
      return {
        claim, state: 'supported', against: textHit === undefined ? '时代表' : 'texts',
        ledgerId: textHit === undefined ? `era:${entry.term}` : `texts:${textHit.id ?? '?'}`,
        evidence: `时代表：宋有「${entry.term}」（${entry.source}）`,
      }
    }
    return miss(claim, '时代表', `时代表没有「${entry.term}」的明确记载`)
  }

  if (claim.kind === 'did') {
    const window = whenWindow(claim.when, ctx.now)
    const keyword = normForMatch(claim.did).replace(/^去/u, '')
    const hit = (ctx.trace ?? []).find(row => row.kind === 'act_done'
      && row.at >= window.from && row.at < window.to
      && (row.summary.includes(keyword) || row.summary.includes(claim.did)))
    if (hit !== undefined) {
      return {
        claim, state: 'supported', against: 'trace', ledgerId: `trace:${hit.at}`,
        evidence: `trace：${fixDay(hit.at)}「${hit.summary.slice(0, 40)}」`,
      }
    }
    return miss(claim, 'trace', `近 7 天 trace 里没有「${claim.did}」这一条`)
  }

  if (claim.kind === 'heard') {
    const hit = (ctx.trace ?? []).find(row => row.kind === 'heard'
      && ctx.now - row.at <= 7 * 24 * 60 * 60 * 1000
      && row.summary.includes(claim.thing))
    if (hit !== undefined) {
      return {
        claim, state: 'supported', against: 'heard', ledgerId: `trace:${hit.at}`,
        evidence: `他/别人说过：「${hit.summary.slice(0, 40)}」`,
      }
    }
    return miss(claim, 'heard', `近 7 天 heard 里没有「${claim.thing}」这一句`)
  }

  if (claim.kind === 'money') {
    const count = claim.count ?? 0
    if (claim.did === '欠') {
      const target = claim.target ?? claim.thing
      const owing = (ctx.debts ?? []).filter(row => row.borrower === ctx.entityId && row.lender === target && row.repaidAt === 0)
      const total = owing.reduce((sum, row) => sum + row.amount, 0)
      if (total === count) {
        return {
          claim, state: 'supported', against: 'debts',
          ledgerId: `debts:${owing.map(row => row.id).join(',')}`,
          evidence: `债账：你欠${target} ${total} 文`,
        }
      }
      return {
        claim, state: 'refuted', against: 'debts',
        ledgerId: owing.length === 0 ? `debts:${target}:none` : `debts:${owing.map(row => row.id).join(',')}`,
        evidence: owing.length === 0
          ? `债账上没有你欠${target}的账——你说欠 ${count} 文`
          : `债账上你欠${target} ${total} 文——你说 ${count} 文`,
        strength: '反证',
      }
    }
    if (ctx.purse === undefined) return miss(claim, 'purse', '钱袋账没读到')
    if (ctx.purse.coins === count) {
      return {
        claim, state: 'supported', against: 'purse', ledgerId: 'purse:coins',
        evidence: `钱袋：铜钱 ${ctx.purse.coins} 文`,
      }
    }
    return {
      claim, state: 'refuted', against: 'purse', ledgerId: 'purse:coins',
      evidence: `钱袋：铜钱 ${ctx.purse.coins} 文——你说 ${count} 文`,
      strength: '反证',
    }
  }

  if (claim.kind === 'stock') {
    if (ctx.home === undefined) return miss(claim, 'home', '屋里那本账没读到')
    const actual = claim.thing === '水' ? ctx.home.water : ctx.home.rice
    const unit = claim.thing === '水' ? '瓢' : '碗'
    if (claim.count === undefined) {
      if (actual > 0) {
        return {
          claim, state: 'supported', against: 'home', ledgerId: `home:${claim.thing === '水' ? 'water' : 'rice'}`,
          evidence: `屋里：${claim.thing}还有 ${actual} ${unit}`,
        }
      }
      return {
        claim, state: 'refuted', against: 'home', ledgerId: `home:${claim.thing === '水' ? 'water' : 'rice'}`,
        evidence: `屋里：${claim.thing}已经没了（home 里是 0）`,
        strength: '反证',
      }
    }
    if (Math.abs(actual - claim.count) <= 0.5) {
      return {
        claim, state: 'supported', against: 'home', ledgerId: `home:${claim.thing === '水' ? 'water' : 'rice'}`,
        evidence: `屋里：${claim.thing} ${actual} ${unit}`,
      }
    }
    return {
      claim, state: 'refuted', against: 'home', ledgerId: `home:${claim.thing === '水' ? 'water' : 'rice'}`,
      evidence: `屋里：${claim.thing} ${actual} ${unit}——你说 ${claim.rawCount ?? claim.count}`,
      strength: '反证',
    }
  }

  return miss(claim, '—', '这一类还没有账可查')
}

/** `checkClaim` 的薄壳：只返回四态。 */
export function checkClaim(claim: Claim, ctx: ReckonContext): Verdict {
  return judgeClaim(claim, ctx).state
}

/** 一条疑点（写进 `trace(kind='doubt')` 的内容）。 */
export interface DoubtRecord {
  readonly at: number
  readonly claim: Claim
  readonly kind: ClaimKind
  readonly against: string
  readonly evidence: string
  readonly strength: '反证' | '缺出处' | '无账可查'
  readonly ledgerId: string
}

/** 一条疑点的去重指纹（同一条 claim 24h 内不重复记）。 */
export const doubtFingerprint = (claim: Claim): string =>
  `${claim.kind}|${claim.thing}|${claim.did}|${claim.count ?? ''}|${claim.text.replace(/\s+/gu, '')}`

/** 一天最多新增多少条 doubt。 */
export const DOUBT_DAILY_MAX = 6
/** 同一条 claim 多久内不重复记。 */
export const DOUBT_DEDUP_MS = 24 * 60 * 60 * 1000
/** 反思素材里最多摆几条。 */
export const DOUBT_MATERIAL_MAX = 3

/**
 * 反思素材那一行：「这一阵有这几处对不上：…」（近 24 小时、最多 3 条原文）。
 *
 * **只进反思素材**，不进她的提示词正文（§16.5 暗的只进切脉）。
 */
export function doubtMaterial(
  rows: readonly { readonly at: number; readonly kind: string; readonly summary: string }[],
  now: number,
): string {
  const recent = rows
    .filter(row => row.kind === 'doubt' && now - row.at <= 24 * 60 * 60 * 1000)
    .slice()
    .sort((left, right) => left.at - right.at)
    .slice(-DOUBT_MATERIAL_MAX)
  if (recent.length === 0) return ''
  return `这一阵有这几处对不上：${recent.map(row => row.summary).join('；')}`
}

/** `reckonText` 的入参（root/home 留给测试的隔离 HOME）。 */
export interface ReckonOptions {
  readonly root?: string
  readonly home?: string
}

/** `reckonText` 的结果。 */
export interface ReckonResult {
  readonly claims: readonly Claim[]
  readonly verdicts: readonly ClaimVerdict[]
  /** 这次真的写进 trace 的疑点（去重/限频之后的）。 */
  readonly doubts: readonly DoubtRecord[]
  /** 被判成 refuted 但被去重/限频拦下的条数。 */
  readonly skipped: number
}

const companionRootOf = (options: ReckonOptions): string =>
  options.root ?? join(process.env.HOME ?? '/root', '.dsh', 'ui-copilot', 'companions')

/**
 * **对账：她说完一句之后，平台拿她这句里的断言去翻账。**
 *
 * 只写 `trace(kind='doubt')`；**不改她的话、不动关系/欲望/状态**。
 * 去重限频：同一条 claim 24h 内不重复记；一天新增至多 6 条。
 *
 * @param entityId - 谁说的。
 * @param text - 她这一轮说的话。
 * @param now - 现在。
 * @param options - 测试用隔离根（不传就用本机默认根）。
 * @returns 抽到的断言、判定、这次写下的疑点。
 */
export async function reckonText(
  entityId: string,
  text: string,
  now: number,
  options: ReckonOptions = {},
): Promise<ReckonResult> {
  const root = companionRootOf(options)
  const home = options.home ?? process.env.HOME ?? '/root'
  const era = await readEraTable(home)
  const [texts, trace, debts, homeStock, purse] = await Promise.all([
    readTexts(root, entityId).catch(() => []),
    readTrace(root, entityId, 24 * 7, now).catch(() => []),
    readDebts(root).catch(() => [] as DebtRecord[]),
    readHome(root, entityId, now).catch(() => undefined),
    readPurse(root, entityId, now).catch(() => undefined),
  ])
  const ctx: ReckonContext = {
    entityId, now, era, texts, trace, debts,
    ...(homeStock === undefined ? {} : { home: homeStock }),
    ...(purse === undefined ? {} : { purse }),
  }
  const claims = extractClaims(text, era)
  const verdicts = claims.map(claim => judgeClaim(claim, ctx))

  /** 现有的 doubt（去重 / 一天上限都要看）。 */
  const existing = trace.filter(row => row.kind === 'doubt')
  const today = fixDay(now)
  let todayCount = existing.filter(row => fixDay(row.at) === today).length
  const written: DoubtRecord[] = []
  let skipped = 0

  for (const verdict of verdicts) {
    if (verdict.state !== 'refuted') continue
    const claim = verdict.claim
    const fingerprint = doubtFingerprint(claim)
    const recent = existing.some(row => {
      const payload = (row as { payload?: unknown }).payload as { fingerprint?: unknown } | undefined
      return typeof payload?.fingerprint === 'string'
        && payload.fingerprint === fingerprint
        && now - row.at <= DOUBT_DEDUP_MS
    })
    if (recent) { skipped += 1; continue }
    if (todayCount >= DOUBT_DAILY_MAX) { skipped += 1; continue }
    const strength = verdict.strength ?? '反证'
    const doubt: DoubtRecord = {
      at: now, claim, kind: claim.kind, against: verdict.against,
      evidence: verdict.evidence, strength, ledgerId: verdict.ledgerId,
    }
    await appendTrace(root, entityId, {
      at: now, kind: 'doubt',
      summary: evidenceCard(claim, verdict.evidence),
      payload: {
        at: now, claim, kind: claim.kind, against: verdict.against,
        evidence: verdict.evidence, strength, ledgerId: verdict.ledgerId, fingerprint,
      },
    }).catch(() => undefined)
    written.push(doubt)
    todayCount += 1
  }

  return { claims, verdicts, doubts: written, skipped }
}
