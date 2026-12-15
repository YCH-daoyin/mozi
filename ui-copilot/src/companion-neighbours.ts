/**
 * **这院里住着谁——只知道名字，别的不给。**
 *
 * 2026-11-27 22:33 老板：
 *
 *   "我问你金镶玉跟其他人有没有本质区别？没有吧，你是拿什么把她定格在那种任务上的？
 *    她还有自己的对于世界的发现吗？还是说她也是一段小传盘活的一个被抛在世界中的人呢？"
 *
 * 他说中了。我下午给她加了一份 **"谁在哪儿、谁家缸见底"** 的状态清单——
 * 那不是"认识所有人"，那是**把她变成了一个查询接口**。
 * 她站在井台上，凭什么知道三条街外谁家缸里剩几瓢？
 *
 * ## 分得清的两样
 *
 * | 样 | 是什么 | 给不给 |
 * |---|---|---|
 * | **这院里有谁** | 常人层的知道：住着几户、都是干什么的 | **给**（人人都知道） |
 * | **谁家缺什么、谁此刻在哪** | 私事 | **不给**（要她自己看见、自己听来） |
 *
 * 所以这里只回名字。**"谁家缸空了"要等那个人提着空桶走到井台上来。**
 */

import { stat } from 'node:fs/promises'
import { join } from 'node:path'

/**
 * 这院里住着谁。
 *
 * 判据很硬：**有没有一间屋子**（`home.json`）。
 * 名册上还有装机工、财务、制片——他们是干活的，不住这院。
 *
 * @param root - 陪伴型根目录。
 * @param names - 名册上的名字。
 * @param self - 她自己（不列）。
 * @returns 名字（按名册顺序）。
 */
export async function neighboursOf(
  root: string,
  names: readonly string[],
  self: string,
): Promise<readonly string[]> {
  const out: string[] = []
  for (const name of names) {
    if (name === self) continue
    const hasHome = await stat(join(root, name, 'home.json')).then(() => true).catch(() => false)
    if (!hasHome) continue
    out.push(name)
  }
  return out
}

/**
 * 提示词里那一句：这院里住着谁。
 *
 * **只给名字。** 谁家什么情况、谁这会儿在哪儿——一个字都不给。
 *
 * @param names - 上面算出来的。
 * @returns 一句；一个都没有就空串。
 */
export function neighboursPrompt(names: readonly string[]): string {
  if (names.length === 0) return ''
  return [
    `【这院里住着的人】${names.join('、')}。`,
    '（就这些名字。谁家缸空了、谁这会儿在哪儿——**你得自己看见、自己听来**。）',
  ].join('\n')
}
