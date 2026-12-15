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

/** 文件位置：跟着她的世界数据走，不跟代码走。 */
const FILE = join(process.env['HOME'] ?? '/root', '.dsh', 'ui-copilot', 'world', 'context-blocks.json')

/** 读一次，进程内缓存（这是静态文本，运行时不会变）。 */
const load = (): Record<string, string> => {
  try {
    const raw = JSON.parse(readFileSync(FILE, 'utf8')) as unknown
    if (raw === null || typeof raw !== 'object') return {}
    const out: Record<string, string> = {}
    for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
      if (typeof value === 'string' && value.trim() !== '') out[key] = value
    }
    return out
  } catch (error) {
    console.log(`[ui-copilot] context-blocks.missing file=${FILE} detail=${String((error as Error)?.message ?? error).slice(0, 80)}`)
    return {}
  }
}

const BLOCKS = load()

/**
 * 取一块文本。
 *
 * @param id - 段的 id（与 `context-map.ts` 里的 id 同名）。
 * @returns 那一块；没有就是空串——**空串等于这段不在场**，装配那边会跳过。
 *          缺了会在日志里喊一声，不许静默。
 */
export const blockOf = (id: string): string => {
  const text = BLOCKS[id]
  if (text === undefined) {
    console.log(`[ui-copilot] context-blocks.absent id=${id}`)
    return ''
  }
  return text
}

/** 这一轮一共从数据里取了几块（给切脉/自检用）。 */
export const blockIds = (): readonly string[] => Object.keys(BLOCKS)
