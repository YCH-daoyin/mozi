/**
 * 场所就是聊天室：**进了那间屋，就听得见屋里的人说话。**
 *
 * 为什么用这个类比：位置原先只是一个字段——"她在茶馆"。
 * 但茶馆里真正发生的不是"她在"，是**有人说话、有人听见、有人接**。
 * 聊天室恰好把这件事说清楚了：一个房间、一份共同的现场记录、在场的人都能看见。
 *
 * 三条硬规矩：
 *
 * 一、**现场记录只有一份**。谁说了什么，按时间落在同一个文件里；
 *    所有人读到的顺序一样——不能每人一份想象（那还不如没有）。
 * 二、**在场才听得见**。不在这个房间的人，读不到这里的对话。
 * 三、**说话要花时间**。她在那儿才说得上话；不在，就不该"隔空插嘴"。
 *
 * @module ui-copilot/companion-room
 */

import { mkdir, readFile, appendFile } from 'node:fs/promises'
import { join } from 'node:path'

/** 现场的一句话（或者一个动静）。 */
export interface RoomLine {
  /** 谁说/谁动了。 */
  readonly who: string
  /** 说了什么。进来出去的动静也记在这儿，`kind` 分。 */
  readonly text: string
  readonly at: number
  /** say = 说话；in = 进来；out = 出去。 */
  readonly kind: 'say' | 'in' | 'out'
  /**
   * **这一句是对谁说的。**
   *
   * 老板 2026-12-14 15:33："正常人在人堆里也可以去找一个具体人说话，
   * 旁人只是可以听见，规则上也能插嘴，但一般不会。"
   *
   * 所以一句话有两层：**指向**（对谁）和**可见性**（谁听得见）。
   * 不写 `to` = 对着所有人说（公开的一句）；写了 = 对着某个人说，
   * 但这句仍然留在现场——旁人一样听得见。
   */
  readonly to?: string
}

const roomFile = (root: string, place: string): string => join(root, 'world', 'rooms', `${place}.ndjson`)

/**
 * 读一间屋的现场记录。
 *
 * 只取最近若干条：一屋子人聊一下午，全塞进提示词等于没有重点。
 * @param root - 陪伴型根目录。
 * @param place - 哪间屋（场所 id）。
 * @param limit - 最多几条（从新到旧取完再翻正）。
 * @returns 按时间正序的那些话；没聊过就是空。
 */
export async function readRoom(root: string, place: string, limit = 12): Promise<RoomLine[]> {
  try {
    const raw = await readFile(roomFile(root, place), 'utf8')
    const rows = raw.split('\n')
      .map(line => line.trim())
      .filter(line => line !== '')
      .map(line => {
        try {
          return JSON.parse(line) as RoomLine
        } catch {
          return null
        }
      })
      .filter((row): row is RoomLine => row !== null && typeof row.who === 'string' && typeof row.text === 'string')
    return rows.slice(-limit)
  } catch {
    return []
  }
}

/**
 * 往现场记一句。
 * @param root - 陪伴型根目录。
 * @param place - 哪间屋。
 * @param line - 记什么。
 */
export async function sayInRoom(root: string, place: string, line: RoomLine): Promise<void> {
  const file = roomFile(root, place)
  await mkdir(join(root, 'world', 'rooms'), { recursive: true })
  await appendFile(file, `${JSON.stringify(line)}\n`, 'utf8')
}

/**
 * 现场记录 → 给她看的一段话。
 *
 * 只摆发生过什么，不解释、不评价。谁该接话、怎么接，是她的事。
 * @param lines - 现场记录。
 * @param self - 她自己的名字（用来分"我说的"和"别人说的"）。
 * @returns 一段中文；空房间就空串。
 */
export function roomPrompt(lines: readonly RoomLine[], self: string, ownerLabel = '他'): string {
  if (lines.length === 0) return ''
  return [
    '【这屋里刚才】',
    /**
     * **屋里只共享"说过的话"，不共享"座位表"。**
     *
     * 19:19 那场茶馆：黄蓉的模型从话里认人，认成了"只有我和老板"，
     * 一句「这半张桌空了一晚上，人影都没一个」；欧阳克的模型认成"我就占着这半张"。
     * 两个人的世界模型对不上，各说各话——**这一场好笑，但好用**
     * （老板当场插进去闹了一回），所以平台**不补一张座位表**把分歧抹平。
     *
     * 补的是另一件事：**明确告诉她"谁在这儿，你得从话里认"**。
     * 她原先不知道这件事该由自己推，才会把"旁边有人刚说过话"读成"屋里就我"。
     */
    '（这些话都是当着人说的。谁这会儿还在这儿，你得从话里认——认得对不对，你自己担。）',
    /**
     * **按发生的时刻排，且跨天要标日子**（2026-12-13 19:3x）。
     *
     * 一、她的回答要等模型生成完才落盘，老板的下一句早就写进去了，
     *    所以文件顺序是"完成顺序"不是"发生顺序"。`at` 一直都在，只是没人用它排。
     *
     * 二、**只写时:分会让昨天混进"刚才"**。实测王语嫣那份现场：
     *    19:12、19:23 是**昨天**的，19:20、19:21 是今天的。
     *    排完序看着还像乱序，其实时间是对的——错的是没标哪一天，
     *    她读到"19:23 owner：现在呢？想起来了吗"，会当成几分钟前刚问过。
     *    同一天只写钟点（"刚才"就该这么短），不是今天就带上月-日。
     */
    ...[...lines].sort((left, right) => left.at - right.at).map(row => {
      const clock = new Date(row.at)
      const time = `${String(clock.getHours()).padStart(2, '0')}:${String(clock.getMinutes()).padStart(2, '0')}`
      const stamp = `${clock.getMonth() + 1}-${clock.getDate()}`
      const today = new Date()
      const isToday = clock.getFullYear() === today.getFullYear()
        && clock.getMonth() === today.getMonth()
        && clock.getDate() === today.getDate()
      /** 今天：「19:20」；不是今天：「12-12 19:23」。 */
      const shown = isToday ? time : `${stamp} ${time}`
      /**
       * **`owner` 是个内部键，不许进她的提示词。**
       *
       * 2026-12-13 21:47 老板："你给他写提示词的时候称呼用户为老板是什么意思？？？
       * 平台难道不应该从用户画像中提取合适的称呼吗？"
       *
       * 她读到的原来是"20:55 **owner**：晚上一个人怕不怕？"——
       * 一个英文键名夹在中文里，比"老板"更糟。现在按画像里的名字来，
       * 画像里没有才用"他"（她在人设里本来就说"他"）。
       */
      const label = row.who === 'owner' ? ownerLabel : row.who
      if (row.kind === 'in') return `${shown} ${label}进来`
      if (row.kind === 'out') return `${shown} ${label}走了`
      /**
       * **对谁说的，要在现场记录上写出来。**
       *
       * 不写的话，旁人读到的是一句没有指向的话，只能凭内容猜——
       * 而"猜这句话是不是对我说的"正是最容易猜错的一步。
       * 写出来之后，被点到的人知道是冲自己，旁人知道是旁听。
       */
      const saidTo = row.to === undefined || row.to === '' || row.to === 'all'
        ? ''
        : `（对${row.to === 'owner' ? ownerLabel : row.to}）`
      return `${shown} ${row.who === self ? '你' : label}${saidTo}：${row.text}`
    }),
  ].join('\n')
}
