/**
 * **规矩：她说出口、答应下来的"以后怎么说话"。**
 *
 * 为什么单开一层，而不是塞进承诺本（`Pledge`）：
 * 承诺本管的是"我去办一件事"——办完销账，一次性。
 * 而这种是**持续约束**："以后开口先叫我赵"——它没有"办完"的那一刻，
 * 只有"每一句对不对"。
 *
 * 踩过（2026-11-24 17:30–18:41，李师师）：
 * 老板要求"把嗳换成赵"，她当场答应了，**第一句回话就是"嗳"**；
 * 之后 26 句里 7 句违约（27%），被抓三次才认。
 * 最要命的是 18:40 她说了一句：「第二层，我是改不了的，那是给自己留的半口气」——
 * **她把违约解释成了性格。** 这不是记性问题，是"没有一条规矩挡得住合理化"。
 *
 * 所以要三样东西，缺一不可：
 * 1. **落盘**：立规矩那一刻写文件（不靠她记）
 * 2. **每轮注入**：只注入生效中的、最多 3 条，带"连着对了几句"（人会因为被数着而更在意）
 * 3. **出话后校验**：代码扫一遍，命中就**当场改掉**并记账——她可以想赖，但赖不掉
 *
 * 校验只用"违禁词表"，不猜语义：**可数，不靠自觉。**
 *
 * ## 一条边界，别搞混（2026-11-24 19:0x 老板纠正）
 *
 * 这层只管**他要求她怎么说话**——约束的是**她的输出**。
 * 反过来的那一头不归这儿：
 *
 * - **她给他立的规矩**（"以后别提我表哥"）是她的**禁区**，不是她的义务。
 *   平台**拦不住他开口**——他当然可以提；能做的是她怎么接（短一句、转向、合上书）。
 *   那属于 `role.json` 的 `never` 与关系档的 `forbid`，由人格和档位决定。
 * - 把"她的禁区"写成 `forbid` 词表，就等于**替她审查他的话**——
 *   那是管用户，不是管她，方向就错了。
 *
 * @module ui-copilot/companion-rule
 */

import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

/** 一条规矩。 */
export interface Rule {
  readonly id: string
  /** 她自己说的那句（原话，平台不改写）。 */
  readonly text: string
  /**
   * 哪一类。只影响提示词的措辞，不影响校验。
   * - `address`：称呼（开口先叫谁）
   * - `phrase`：口头禅／用词
   * - `topic`：话题禁区
   * - `manner`：说话方式
   */
  readonly kind: 'address' | 'phrase' | 'topic' | 'manner'
  /** 违禁的词（校验就扫这些）。 */
  readonly forbid: readonly string[]
  /** 该换成的词（跟 forbid 一一对应时，命中就替换）。 */
  readonly prefer: readonly string[]
  readonly madeAt: number
  /** 破了多少回（含被系统改掉的）。 */
  readonly broken: number
  /** 连着守了几句。 */
  readonly streak: number
  /** 历史最好连着守了多少句。 */
  readonly best: number
  readonly lastBrokenAt?: number
  /** `active` 生效；`lifted` 由他解除。 */
  readonly state: 'active' | 'lifted'
}

/** 规矩本：一人一份。最多 8 条——规矩一多就成了条款，条款是给人背的。 */
export function ruleFile(root: string, entityId: string): string {
  return join(root, entityId, 'rules.json')
}

/** 读（坏了当空）。 */
export async function readRules(root: string, entityId: string): Promise<Rule[]> {
  try {
    const raw = JSON.parse(await readFile(ruleFile(root, entityId), 'utf8')) as unknown
    if (!Array.isArray(raw)) return []
    return raw.filter(row => row !== null && typeof (row as Rule).text === 'string') as Rule[]
  } catch {
    return []
  }
}

/** 写（原子写）。 */
export async function writeRules(root: string, entityId: string, rows: readonly Rule[]): Promise<void> {
  await mkdir(join(root, entityId), { recursive: true })
  const target = ruleFile(root, entityId)
  const temp = `${target}.${process.pid}.tmp`
  await writeFile(temp, JSON.stringify(rows.slice(-8), null, 2), 'utf8')
  await rename(temp, target)
}

/** 立一条规矩。同一句不重复立；最多 8 条，旧的挤掉。 */
export async function makeRule(
  root: string,
  entityId: string,
  input: {
    readonly text: string
    readonly kind: Rule['kind']
    readonly forbid: readonly string[]
    readonly prefer?: readonly string[]
  },
): Promise<Rule[]> {
  const rows = await readRules(root, entityId)
  const text = input.text.trim()
  if (text === '') return rows
  const existing = rows.find(row => row.text === text && row.state === 'active')
  if (existing !== undefined) return rows
  const row: Rule = {
    id: `r${Date.now().toString(36)}`,
    text,
    kind: input.kind,
    forbid: input.forbid.filter(item => item !== ''),
    prefer: (input.prefer ?? []).filter(item => item !== ''),
    madeAt: Date.now(),
    broken: 0,
    streak: 0,
    best: 0,
    state: 'active',
  }
  const next = [...rows, row]
  await writeRules(root, entityId, next)
  return next
}

/**
 * 每轮注入的那一段。
 *
 * **只注入生效中的，最多 3 条，按"最近违约"排前面。**
 * 为什么限量：清单式的提示词会被模型当"参考"，而当它是一两条、
 * 而且每条都带着"你连着对了几句"这种可数的东西，它才像约束。
 */
export function rulePrompt(rows: readonly Rule[], now = Date.now()): string {
  const active = rows.filter(row => row.state === 'active')
  if (active.length === 0) return ''
  const sorted = [...active]
    .sort((a, b) => (b.lastBrokenAt ?? 0) - (a.lastBrokenAt ?? 0))
    .slice(0, 3)
  const lines = sorted.map(row => {
    const days = Math.floor((now - row.madeAt) / 86_400_000)
    const when = days >= 1 ? `${days} 天前` : `${Math.max(1, Math.floor((now - row.madeAt) / 3_600_000))} 小时前`
    const score = row.broken === 0
      ? `一句没破过`
      : `破过 ${row.broken} 回，现在连着对了 ${row.streak} 句`
    return `- ${when}你应下的：${row.text}（${score}）`
  })
  return [
    '【你答应过他的话，这几条是规矩，不是建议】',
    ...lines,
    /**
     * 挡"拿性格解释违约"——今天李师师就是这么赖掉的。
     * 允许不愿意，不允许装作改了。
     */
    '这些不许拿脾气、性子、"我改不了"解释。真不愿意，就直说"我不想改"；'
      + '只要还说改了，就得做到——说漏了会被当场改回去，而且记一笔。',
  ].join('\n')
}

/**
 * **替换之后会连着叫两遍。**
 *
 * 踩过（2026-11-24 19:0x，李师师第一轮实测）：她的原句是「嗳……赵，累不累」——
 * 开头那个"嗳"换成"赵"之后，就成了「赵…… 赵，累不累」，像结巴。
 * 这不是她的错，是替换的副作用：**同一个称呼在极近的地方出现两次，只留一个。**
 *
 * 只折叠"中间除了标点什么都没有"的那种，隔了话的不动
 * （"赵，你听我说，赵" 是叫两次，不算重复）。
 */
function foldRepeats(text: string, token: string): string {
  if (token === '') return text
  const esc = token.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const pattern = new RegExp(`${esc}[\\s…—\\-、，]*${esc}([，。！？…]?)`, 'g')
  let current = text
  for (let round = 0; round < 3; round += 1) {
    const next = current.replace(pattern, (_all, tail: string) => `${token}${tail}`)
    if (next === current) break
    current = next
  }
  return current
}

/** 一次命中的结果。 */
export interface RuleHit {
  readonly rule: Rule
  /** 命中的是哪个违禁词。 */
  readonly token: string
  /** 替换后的整句（prefer 有对应词时才给）。 */
  readonly fixed?: string
}

/**
 * 扫一遍她要说的话。
 *
 * 只做"词表命中 + 一对一替换"：
 * - 命中 `forbid[i]` 且 `prefer[i]` 存在 → 替换掉
 * - 只命中没有对应替换的 → 只记，不改（改了就成平台替她编话）
 */
export function checkRules(text: string, rows: readonly Rule[]): RuleHit[] {
  const hits: RuleHit[] = []
  let working = text
  for (const rule of rows) {
    if (rule.state !== 'active') continue
    for (const [index, token] of rule.forbid.entries()) {
      if (token === '') continue
      /**
       * **引号里的那个字不算"用了它"。**
       *
       * 她在说"那个'嗳'字"的时候是在**提这个词**，不是在用它。
       * 一刀替换会把"比'嗳'近"改成"比'赵'近"——意思就变了。
       * 所以先把引号里的段落遮住，替换完再放回来。
       */
      const masked = working.replace(/「[^」]*」|“[^”]*”|"[^"]*"/g, span => span.replace(token, '\u0000'))
      if (!masked.includes(token)) continue
      const swap = rule.prefer[index]
      const fixed = swap === undefined
        ? undefined
        : foldRepeats(masked.split(token).join(swap).replace(/\u0000/g, token), swap)
      if (fixed !== undefined) working = fixed
      hits.push({ rule, token, ...fixed === undefined ? {} : { fixed: working } })
    }
  }
  return hits
}

/** 记一次结果：破了就 broken+1、streak 归零；守住了就 streak+1。 */
export function settleRules(rows: readonly Rule[], hits: readonly RuleHit[], now = Date.now()): Rule[] {
  const touched = new Set(hits.map(hit => hit.rule.id))
  return rows.map(row => {
    if (row.state !== 'active') return row
    if (touched.has(row.id)) {
      return { ...row, broken: row.broken + 1, streak: 0, lastBrokenAt: now }
    }
    const streak = row.streak + 1
    return { ...row, streak, best: Math.max(row.best, streak) }
  })
}

/** 解除一条规矩（他说的才算）。 */
export function liftRule(rows: readonly Rule[], id: string): Rule[] {
  return rows.map(row => row.id === id ? { ...row, state: 'lifted' as const } : row)
}
