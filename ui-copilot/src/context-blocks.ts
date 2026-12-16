/**
 * **她会读到的那几句话，一个字都不许写在代码里。**
 *
 * 2026-12-13 15:44，老板：
 *
 *   "他妈的，我认为不应该有一点点硬编码啊！！！！！！！！！！
 *    我都不知道这些硬编码是怎么长出来的！！！"
 *
 * 他说得对。这些句子是这么长出来的：**每出一次事故，我在那个大数组里加一句。**
 * 十一天，加了三千多字（世界条款 755、知识边界 306、说话的样子 534、发图写法 100、人设文案 538、
 * 十五条标记说明约 900）。加的时候每一句都是对的——**加完没人删**。
 *
 * ## 这个模块的职责只有一条
 *
 * **代码里不再有她会读到的话。** 话在这里：`~/.dsh/ui-copilot/world/context-blocks.json`。
 * 那是数据，不是代码——老板改得动，改完不用重新编译。
 *
 * ## 三条边界（写清楚，免得又长回去）
 *
 * 一、**这里是"世界条款"和"平台约定"，不是"她的判断"。**
 *    像"他没有身子"这种是世界法则，可以存；像"他看不上你"这种是替她判断，**存都不许存**。
 * 二、**缺块不静默。** 文件读不到、某个 key 没有，都要在日志里喊一声——
 *    静默缺块会让她的提示词少一截，而表现只是"她今天有点怪"，没人查得出来。
 * 三、**这里不许成为新的垃圾桶。** 加一条要问：它是世界法则，还是我又想打补丁？
 *    后者加进去，就是换个地方硬编码。
 *
 * @module ui-copilot/context-blocks
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { CONTEXT_PARTS } from './context-map.js'

/** 文件位置：跟着她的世界数据走，不跟代码走。 */
const FILE = join(process.env['HOME'] ?? '/root', '.dsh', 'ui-copilot', 'world', 'context-blocks.json')

/** 一块什么时候才给全文（§45.2）。 */
export type BlockWhen = 'always' | { readonly kind: string; readonly [key: string]: unknown }

/** 一块：id + 一行摘要 + 正文 + 触发条件。 */
export interface ContextBlock {
  readonly id: string
  /** 常驻的那一行索引（一行、≤40 字）。v1 旧文件没有它，就是空串。 */
  readonly summary: string
  readonly text: string
  readonly when: BlockWhen
}

/**
 * 触发判定要的、这一轮的事实（纯数据：不读盘、不调模型）。
 *
 * 判据只回答"这轮有没有"，不替她做判断。
 */
export interface TriggerFacts {
  /** 这一轮要对她说/她正在回的话（空串 = 没有话头，如自循环/独处）。 */
  readonly heard: string
  /**
   * 这一轮她是不是**在跟人说话**（红队补，2026-12-16 20:4x）。
   *
   * 主动那条路（`mode: 'solo'`）没有 `heard`（没人刚对她说话），可她是**在给人写信/开口**。
   * "说话的样子"只在有人刚开口时才给，会让她主动写的信丢了那 534 字——
   * 判据该是「这轮不是在回话」而不是「没人跟她说话」。
   */
  readonly speaking?: boolean
}

/** summary 一行的长度上限（§45.2）。 */
export const SUMMARY_MAX = 40

/** "对方提到了图"——宁宽勿漏：多给一次全文只是多花几十字，漏给她就不知道怎么写图了。 */
const IMAGE_CUE = /图|照片|相片|截图|画面|!\[|image/iu

/**
 * `when` 的判定：**纯函数**（§45.3）——同一组 facts 永远同一个答案，能单测。
 *
 * 两个试点 kind 的「不亮时少了什么、为什么可以少」：
 *
 * - `reply`（past.humanness，说话的样子）：这一轮要她写一段回话（heard 非空），
 *   **或她自己在跟人说话（`speaking`，如 `mode: 'solo'` 主动写信）**才亮。
 *   不亮时少了：534 字的说话要求（别解释记忆过程 / 别一次全倒 / 没把握就说不确定…）。
 *   为什么可以少：没有话头、也不是在跟人说话（纯工具回合 / 独处动作）时，
 *   人设、三观、规律都还在，少的是"怎么开口"的细节。
 *
 * - `image`（past.rulesImage，发图写法）：这一轮上下文里提到图（图/照片/相片/截图/画面/![ /image）才亮。
 *   不亮时少了：发图写法（`![说明](/copilot/shot/文件名)` 那一句）。
 *   为什么可以少：没人提图、上下文里也没有图，她这一轮不会往他眼前放图；
 *   真要用时，一句话里出现"图/照片"就亮。
 *
 * - 说不清的 kind：当 `always`（拿不准就留在常驻——宁可多给，不许悄悄少给）。
 */
export function whenHit(when: BlockWhen, facts: TriggerFacts): boolean {
  if (when === 'always') return true
  if (when.kind === 'reply') return facts.heard.trim() !== '' || facts.speaking === true
  if (when.kind === 'image') return IMAGE_CUE.test(facts.heard)
  return true
}

const oneLine = (value: string): string => value.replace(/\s+/gu, ' ').trim()

/**
 * 读 context-blocks.json 的两种格式，读成同一种块。
 *
 * - **v1**：值是字符串 → `{ id: 键名, summary: '', text: 值, when: 'always' }`（旧文件不改也能跑）。
 * - **v2**：值是 `{ id, summary, text, when }`；`id` 必须与键同名（改 id = 悄悄换规则，不许）。
 * - summary 压成一行、超过 40 字截断并喊一声；缺 id/对不上、空文本都不静默。
 */
export function parseBlocks(raw: unknown): Record<string, ContextBlock> {
  const out: Record<string, ContextBlock> = {}
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return out
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof value === 'string') {
      if (value.trim() !== '') out[key] = { id: key, summary: '', text: value, when: 'always' }
      continue
    }
    if (value === null || typeof value !== 'object' || Array.isArray(value)) continue
    const row = value as Record<string, unknown>
    const id = typeof row['id'] === 'string' ? row['id'].trim() : key
    if (id !== key) {
      console.log(`[ui-copilot] context-blocks.id-mismatch key=${key} id=${id}`)
      continue
    }
    const text = typeof row['text'] === 'string' ? row['text'] : ''
    if (text.trim() === '') {
      console.log(`[ui-copilot] context-blocks.empty id=${key}`)
      continue
    }
    const rawSummary = typeof row['summary'] === 'string' ? oneLine(row['summary']) : ''
    const summary = rawSummary.length > SUMMARY_MAX ? rawSummary.slice(0, SUMMARY_MAX) : rawSummary
    if (rawSummary.length > SUMMARY_MAX) {
      console.log(`[ui-copilot] context-blocks.summary-long id=${key} len=${rawSummary.length}`)
    }
    const whenRaw = row['when']
    let when: BlockWhen = 'always'
    if (typeof whenRaw === 'string') {
      if (whenRaw === 'always') when = 'always'
      else console.log(`[ui-copilot] context-blocks.when-unknown id=${key} why=${whenRaw}`)
    } else if (whenRaw !== null && typeof whenRaw === 'object' && typeof (whenRaw as Record<string, unknown>)['kind'] === 'string') {
      const kind = String((whenRaw as Record<string, unknown>)['kind'])
      when = { ...(whenRaw as Record<string, unknown>), kind }
    } else if (whenRaw !== undefined) {
      console.log(`[ui-copilot] context-blocks.when-unknown id=${key} why=non-string`)
    }
    out[key] = { id: key, summary, text, when }
  }
  return out
}

/** 读一次，进程内缓存（这是静态文本，运行时不会变）。 */
const load = (): Record<string, ContextBlock> => {
  try {
    const raw = JSON.parse(readFileSync(FILE, 'utf8')) as unknown
    /**
     * 不在这里按 CONTEXT_PARTS 过滤：`past.persona.template` 这类块是从人设拼装处
     * 直接按 id 取的，不在 `CONTEXT_PARTS` 里却一直在用。**只给调用处真要的块**——
     * 没有谁的调用处会去取一份不存在的 id；多存一份在内存里不等于进了提示词。
     */
    return parseBlocks(raw)
  } catch (error) {
    console.log(`[ui-copilot] context-blocks.missing file=${FILE} detail=${String((error as Error)?.message ?? error).slice(0, 80)}`)
    return {}
  }
}

const BLOCKS = load()

/**
 * 取一块这一轮该给的文本。
 *
 * @param id - 段的 id（与 `context-map.ts` 里的 id 同名）。
 * @param facts - 给了才按 `when` 判；**不传 = 全文（红线那几处故意不传，永远常驻）**。
 * @returns 命中给全文；没命中返回空串——摘要由 `blockIndexText()` 的常驻索引给。
 *          **不是返回摘要**：这样没亮的块才在 `missingOf` 里查得到（§45.6）。
 *          缺块照旧喊，不许静默。
 */
export const blockOf = (id: string, facts?: TriggerFacts): string => {
  const block = BLOCKS[id]
  if (block === undefined) {
    console.log(`[ui-copilot] context-blocks.absent id=${id}`)
    return ''
  }
  if (facts !== undefined && !whenHit(block.when, facts)) return ''
  return block.text
}

/**
 * 常驻的那一层：每块 summary 一行（按 CONTEXT_PARTS 次序）。
 * v1 旧文件没有 summary → 空串（不占位）；缺块不在这里喊，照旧由 `blockOf` 喊。
 */
export const blockIndexText = (): string => {
  const lines: string[] = []
  for (const spec of CONTEXT_PARTS) {
    const block = BLOCKS[spec.id]
    if (block === undefined || block.summary === '') continue
    /** 只摆数据里的 summary 原文；这里不写任何额外的话（context-blocks.ts 第一条边界）。 */
    lines.push(`- ${block.summary}`)
  }
  return lines.join('\n')
}

/** 这一轮一共从数据里取了几块（给切脉/自检用）。 */
export const blockIds = (): readonly string[] => Object.keys(BLOCKS)
