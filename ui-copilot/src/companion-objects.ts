/**
 * **她留在世界上的东西。**
 *
 * 2026-11-25 19:46 老板那句问到了根上：
 *
 * > "和世界模型的入口只是一个被动的感受吗？没有改造世界创造世界的入口吗？"
 *
 * 查完哲学那边（海德格尔 SZ 65 / SZ 73、Gibson、生成认知、生态位构建），
 * 结论是：**缺的不是"改造的能力"，是"痕迹的他者可见性"和回环。**
 *
 * 在那之前，她做过的事只有两种去处：
 * - 变成 trace（平台记的账，她看不到，别人也看不到）；
 * - 变成资源消耗（水少了、米少了——那是"世界被扣除"，不是"世界被改变"）。
 *
 * 她写的日记更尴尬：**只有她自己能读**（`read_journal`）。
 * 那不是留在世界上的东西，那是**装在脑子里的东西**。
 *
 * ## 三层，缺一层都不算"改造世界"
 *
 * | 层 | 条件 |
 * |---|---|
 * | ① 持久痕迹 | 世界状态是她的函数，且不会被时间偷偷抹平 |
 * | ② 被他者感知 | 进入别人的意蕴网络——他推门就看见桌上有张纸 |
 * | ③ 反过来约束她 | 她下次遇到这个被自己改变过的世界时，被它牵住 |
 *
 * 这一层只做**字条**一种（最小可行）：写得下、读得回、别人看得见。
 *
 * ## 三条从别人坑里学来的规矩
 *
 * 1. **不许反复刷同一个物件**——同一个地方同一类东西，六小时内不重复堆
 *    （2611.32966 的 over-canalization：agent 会不停刷同一处）。
 * 2. **物件不许承载规则**——纸上写的字是话，不是"必须遵守的条款"
 *    （2608.24569：产物承载规则会侵蚀约束，blocker 失活率最高 97.2%）。
 * 3. **会旧**——字条七天不碰就发黄、字糊（对抗状态无限增长，
 *    也让"她很久没回来"这件事在外面看得见）。
 *
 * @module ui-copilot/companion-objects
 */

import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'

/** 世界上的一个东西。 */
export interface WorldObject {
  readonly id: string
  /** 只有字条一种，先不铺开。 */
  readonly kind: 'note'
  /** 在哪儿（场所 id）。 */
  readonly place: string
  /** 上面写了什么——**她的原话，平台不改写**。 */
  readonly text: string
  /** 谁留的。 */
  readonly by: string
  readonly at: number
  /** 多久之后字就糊了（天）。0 = 不旧。 */
  readonly ttlDays: number
}

const objectsFile = (root: string): string => join(root, 'world', 'objects.json')

/**
 * 读世上所有的东西。
 * @param root - 陪伴型根目录。
 * @returns 列表；没有就是空。
 */
export async function readObjects(root: string): Promise<WorldObject[]> {
  try {
    const raw = JSON.parse(await readFile(objectsFile(root), 'utf8')) as unknown
    if (!Array.isArray(raw)) return []
    return raw.filter((row): row is WorldObject =>
      row !== null && typeof row === 'object'
      && typeof (row as WorldObject).id === 'string'
      && typeof (row as WorldObject).text === 'string'
      && typeof (row as WorldObject).place === 'string')
  } catch {
    return []
  }
}

/**
 * 落盘（整表覆盖，因为这是"世界"不是"账本"）。
 * @param root - 陪伴型根目录。
 * @param rows - 写成什么样。
 */
export async function writeObjects(root: string, rows: readonly WorldObject[]): Promise<void> {
  const file = objectsFile(root)
  await mkdir(dirname(file), { recursive: true })
  const temp = `${file}.${process.pid}.tmp`
  await writeFile(temp, JSON.stringify(rows, null, 2), 'utf8')
  await rename(temp, file)
}

/** 同一处同一人，六小时内不重复堆字条。 */
const REPEAT_WINDOW_MS = 6 * 3_600_000

/**
 * 留一张字条。
 *
 * **不做"她想留但平台替她写"**——`text` 是她的原话，空了就不留。
 *
 * @param root - 陪伴型根目录。
 * @param input - 谁、在哪儿、写了什么、现在。
 * @returns 留成没留成，以及那句该给她看的话。
 */
export async function leaveNote(
  root: string,
  input: { readonly by: string; readonly place: string; readonly text: string; readonly at: number },
): Promise<{ ok: boolean; line: string; object?: WorldObject }> {
  const text = input.text.trim()
  if (text === '') return { ok: false, line: '什么都没写，那就是没留。' }
  const rows = await readObjects(root)
  /**
   * **别在同一处反复堆。**
   *
   * 六小时内同一个人在同一处已经留过一张，就不再压第二张——
   * 不然她会一晚上在桌上堆十几张，世界变成垃圾场。
   */
  const recent = rows.find(row => row.by === input.by && row.place === input.place
    && input.at - row.at < REPEAT_WINDOW_MS)
  if (recent !== undefined) {
    return { ok: false, line: '桌上已经有一张你刚写的了。要改就撕了重写。' }
  }
  const object: WorldObject = {
    id: `note-${input.at}-${Math.random().toString(36).slice(2, 7)}`,
    kind: 'note',
    place: input.place,
    text: text.slice(0, 200),
    by: input.by,
    at: input.at,
    ttlDays: 7,
  }
  await writeObjects(root, [...rows, object])
  return { ok: true, line: '把纸搁在桌上，用砚台压住一角。', object }
}

/**
 * 某一个地方此刻摆着什么。
 *
 * **只说她能看见的形态，不替她读内容。**
 * 内容要读得她自己拿起纸来（`readNote`）——看得见和读得懂是两回事。
 *
 * @param root - 陪伴型根目录。
 * @param place - 哪个地方。
 * @param now - 现在（用来算纸旧没旧）。
 * @returns 一句话；没东西就空串。
 */
export async function objectsLine(root: string, place: string, now: number): Promise<string> {
  const rows = (await readObjects(root)).filter(row => row.place === place)
  if (rows.length === 0) return ''
  /** 最上面那张：最后一次留的。 */
  const top = [...rows].sort((left, right) => right.at - left.at)[0] as WorldObject
  const ageDays = (now - top.at) / 86_400_000
  const shape = ageDays > top.ttlDays
    ? '纸边发脆，字被水汽沤得糊了'
    : ageDays > top.ttlDays / 2
      ? '纸上有了黄斑'
      : '墨迹还新'
  const who = top.by === '' ? '' : `${top.by}的字，`
  const head = rows.length === 1
    ? `${who}一张纸，${shape}。`
    : `${who}${rows.length} 张纸摞着，最上面那张${shape}。`
  return `桌上：${head}`
}
