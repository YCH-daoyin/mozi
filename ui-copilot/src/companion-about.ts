/**
 * **她心里对他的一句话。**
 *
 * 2026-11-25 凌晨，老板连着否掉两版设计：
 *   第一版：四档（还生/熟了/很近/起别扭）——「太粗糙，五个太敷衍」。
 *   第二版：九档（陌路→爱人）+ 男女节奏——「这种档位也是傻逼设定，不应该有，
 *          她心里自有一杆秤，她自己定义」。
 *
 * 所以最后只剩一句话：**她自己写、自己改、随时能改。**
 * 平台只做两件事：存那一句、把它原样放回她眼前。
 * **不给她档位名、不给她"可以/不要"的动作表**——那些是我们替她下的判断。
 *
 * 平台账本（相处几段、失信几次、越界几次）照旧记，但那是**事实**，
 * 只喂给元 LLM，不总结成"你们到哪一步"。
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

export interface About {
  /** 她那句话（原文，一个字不改）。 */
  readonly line: string
  /** 什么时候写的 / 最后改的。 */
  readonly at: number
}

/** 一句话的上限。不是规矩，是怕她在提示词里写一篇小作文。 */
export const ABOUT_MAX = 80

/** 存哪儿：一个实体一份，按"对谁"。 */
export function aboutPath(root: string, entityId: string, who: string): string {
  return join(root, entityId, 'about', `${who}.json`)
}

/**
 * 读她对他的那一句。
 * @param root - 陪伴型根目录。
 * @param entityId - 谁。
 * @param who - 对谁（通常是 owner）。
 * @returns 她写的句子；没写过就是空字符串（**空着是允许的**，说明她还没想）。
 */
export async function readAbout(root: string, entityId: string, who: string): Promise<string> {
  try {
    const raw = JSON.parse(await readFile(aboutPath(root, entityId, who), 'utf8')) as Partial<About>
    return typeof raw.line === 'string' ? raw.line.trim() : ''
  } catch {
    return ''
  }
}

/**
 * 她自己改一句。
 * @param root - 同上。
 * @param entityId - 谁。
 * @param who - 对谁。
 * @param line - 她写的那句（空白等于没写，不会把旧句擦掉）。
 * @param now - 现在。
 */
export async function writeAbout(root: string, entityId: string, who: string, line: string, now: number): Promise<void> {
  const clean = line.trim().slice(0, ABOUT_MAX)
  if (clean === '') return
  const dir = join(root, entityId, 'about')
  await mkdir(dir, { recursive: true })
  await writeFile(aboutPath(root, entityId, who), JSON.stringify({ line: clean, at: now }, null, 2), 'utf8')
}

/**
 * 把她那句话放回她眼前。
 *
 * **有才注入，空着就一个字都没有**——空着不丢人，说明她还没想好。
 *
 * @param line - 她写的。
 * @returns 一段提示词；空字符串表示没写过。
 */
export function aboutPrompt(line: string): string {
  const clean = line.trim()
  if (clean === '') return ''
  return `【你心里对他】\n${clean}`
}
