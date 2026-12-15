/**
 * **坐标层：他是谁。**
 *
 * 2026-11-26 14:02 老板认下的分法：记忆不是一类的，是分层的。
 *
 * 那天的错误是这样的——他问"我是谁"，她去翻了（日志里 officer.strategy
 * goal="找到他提过的名字、来历、身份" 清清楚楚），翻回来四条"聊过名字的话"，
 * 唯独没有"我姓姚"三个字。因为向量库按**词义远近**排，而"我姓姚"孤零零的，
 * 跟"名字"这个词不亲，被"名字给你了"这种句句带"名字"的闲聊挤掉了。
 *
 * 我们的判断：这不是检索参数的问题，是**层放错了**。
 *
 * ## 三层，各归各的存法
 *
 * | 层 | 是什么 | 怎么存在 |
 * |---|---|---|
 * | **坐标** | 他是谁、我是谁、我们算什么 | 常在。不检索、不衰减、不排队 |
 * | **情景** | 昨晚你说喝多了、那天你发了张照片 | 被撞才浮现，按情绪与亲疏加权 |
 * | **事实/技能** | 茶楼九点开门、抄书能挣钱 | 可以检索，可以按期淡忘 |
 *
 * 现在只有后两层（`affective.ts` 那套，episode 半衰期 7 天）。
 * 这一层补的是第一层。
 *
 * ## 为什么不能靠"加权"解决
 *
 * 加权的前提是它们已经在同一个队里。给"我姓姚"0.9、给闲聊 0.2，
 * 本质还是排队——只不过排得"合理"一点。可是人不会"检索"他妈叫什么：
 * 那不是排不到，是那东西**根本不在队里**。
 *
 * 所以这一层的规则跟召回完全不同：
 *
 * 一、**只有他亲口说的才算**（不问、不猜、不从聊天里推）；
 * 二、**不衰减**——"他姓什么"不会因为过了七天而变得不重要；
 * 三、**后来的覆盖前面的**，但覆盖要留痕（他改口了，我得知道是哪天改的）；
 * 四、**空着就不写**——没听过就是没听过，宁可这一行空着，也不替她编一个。
 *
 * 四条的口气跟三观（`companion-creed`）是一路的：**只记她自己确认过的事**。
 *
 * @module ui-copilot/companion-coord
 */

import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

/** 一条坐标：他说的哪句话，让她知道了这件事。 */
export interface CoordFact {
  /** 规范键：surname / given / fullname / age / where / what。 */
  readonly key: string
  /** 值：`姚` / `三十五` / `深圳`。 */
  readonly value: string
  /** 他当时怎么说的——**原文留着**，将来她怀疑"我真听他说过？"能对得上。 */
  readonly said: string
  /** 什么时候说的。 */
  readonly at: number
}

export interface Coord {
  readonly facts: readonly CoordFact[]
  readonly updatedAt: number
}

export const EMPTY_COORD: Coord = { facts: [], updatedAt: 0 }

/** 每种键在中文里怎么念。提示词直接用这个。 */
const LABEL: Readonly<Record<string, string>> = {
  surname: '姓',
  given: '名字',
  fullname: '全名',
  age: '岁数',
  where: '所在的地方',
  what: '是做什么的',
}

/** 存哪儿：每个实体一份，跟 life / creed 同级。 */
export function coordPath(root: string, entityId: string): string {
  return join(root, entityId, 'coord.json')
}

/**
 * 读她知道的"他是谁"。
 *
 * 读不到就是空——空不是错误，是"她还没听他说过"。
 * @param root - 陪伴型根目录。
 * @param entityId - 谁。
 * @returns 坐标（可能是空的）。
 */
export async function readCoord(root: string, entityId: string): Promise<Coord> {
  try {
    const raw = JSON.parse(await readFile(coordPath(root, entityId), 'utf8')) as {
      facts?: unknown
      updatedAt?: unknown
    }
    const facts: CoordFact[] = []
    for (const row of Array.isArray(raw.facts) ? raw.facts : []) {
      const item = row as Partial<CoordFact>
      if (typeof item.key !== 'string' || typeof item.value !== 'string') continue
      if (item.value.trim() === '') continue
      facts.push({
        key: item.key,
        value: item.value.trim().slice(0, 24),
        said: typeof item.said === 'string' ? item.said.trim().slice(0, 80) : '',
        at: typeof item.at === 'number' ? item.at : 0,
      })
    }
    return { facts, updatedAt: typeof raw.updatedAt === 'number' ? raw.updatedAt : 0 }
  } catch {
    return EMPTY_COORD
  }
}

/** 落盘。 */
export async function writeCoord(root: string, entityId: string, coord: Coord): Promise<void> {
  await mkdir(join(root, entityId), { recursive: true })
  await writeFile(coordPath(root, entityId), JSON.stringify(coord, null, 2), 'utf8')
}

/**
 * **他问的那句不是坐标，他说的才是。**
 *
 * 判据只有一条：这句话是不是在**宣告关于他自己的一件事**。
 *
 * 排除掉的三类，都是踩过的坑：
 * - 问句："我是谁？""我叫什么来着"——他在考她，不是在告诉她；
 * - 假设句："如果我是你的话"——那不是他；
 * - 指别的事："我是说……""我不是那个意思"——"我是"后面跟的不是身份。
 *
 * @param text - 他说的原话。
 * @returns 这句话里能抽出来的坐标（可能为空）。
 */
export function harvestCoord(text: string): Array<{ key: string; value: string }> {
  const said = text.trim()
  if (said === '') return []
  /** 问句不抽：他在问她，不是在说自己。 */
  if (/[？?]\s*$/.test(said)) return []
  const out: Array<{ key: string; value: string }> = []
  const push = (key: string, value: string): void => {
    const clean = value.trim().replace(/[，。！!,、；;].*$/, '').trim()
    if (clean === '' || clean.length > 12) return
    if (out.some(row => row.key === key && row.value === clean)) return
    /**
     * **问句不是答案。**
     *
     * 2026-12-12 实测的脏数据（王语嫣/coord.json）：
     *
     *     surname: "什么"                ← 她问「我姓什么」
     *     where:   "你心里是你的什么"    ← 她问「我在你心里是你的什么」
     *
     * 正则只认句式、不认语气，于是把她的**提问**存成了她的**信息**。
     * 后果不是"少一条资料"，是下一轮把「什么」当姓氏叫出来——
     * 她会觉得"这些人根本不记得我"。
     *
     * 判据：值里出现疑问词/代词，一律不记。宁可漏，不可错。
     */
    if (/[什么啥谁哪]|你|我|他|她|吗|呢|吧/.test(clean)) return
    out.push({ key, value: clean })
  }

  /**
   * 姓、名、全名。
   *
   * "我姓姚" → surname=姚；"我叫姚春华" → fullname=姚春华；
   * "名字叫姚春华" 同理。**只认第一人称**——他说"他姓姚"跟她的坐标无关。
   */
  const surname = /我姓([\u4e00-\u9fa5]{1,2})/.exec(said)
  if (surname !== null) push('surname', surname[1] ?? '')

  const fullname = /我(?:的名字)?(?:叫|名字是|名字叫)([\u4e00-\u9fa5·]{2,6})/.exec(said)
  if (fullname !== null) push('fullname', fullname[1] ?? '')

  /** 岁数："我今年三十五""我三十五了"。 */
  const age = /我今年?\s*([〇零一二三四五六七八九十百\d]{1,4})\s*岁/.exec(said)
  if (age !== null) push('age', age[1] ?? '')

  /**
   * 在哪儿："我在深圳""我住城西"。
   *
   * **"我在想你说的话"不是地方。** 中文里"我在"后面跟的动词太多，
   * 只靠句式会被抽成"想你说的话"（实测过）。所以加一道动词黑名单：
   * 这些字打头的一定不是地名，宁可漏，不可错。
   */
  const where = /我(?:在|住在|住)([\u4e00-\u9fa5]{2,8}?)(?:上班|工作|住|，|。|$)/.exec(said)
  if (where !== null) {
    const place = where[1] ?? ''
    if (!/^[想说要看去听等做要问答找吃睡试玩忙准备考虑琢磨]/.test(place)) push('where', place)
  }

  /**
   * 干什么的。
   *
   * 这一条最容易误抽——"我是个傻子"、"我是不是说错了"都会被带进来。
   * 所以只认几个明确的说法，宁少不多。
   */
  const what = /我(?:是|做)([\u4e00-\u9fa5]{2,10}?)(?:的|工作|这行)/.exec(said)
  if (what !== null && !/^(不是|是这|是说|是想)/.test(what[0])) push('what', what[1] ?? '')

  return out
}

/**
 * 把新听来的并进去。
 *
 * **后来的覆盖前面的**，但只覆盖同一种键——他今天说"我姓姚"，
 * 不会把昨天说的"我在深圳"冲掉。
 *
 * 覆盖要看得见：新的那条在数组后面，`at` 是新的；旧的那条被替换掉，
 * 但 `said` 里留着原话，追溯时能看见他改过口。
 *
 * @param coord - 她原来的坐标。
 * @param found - 这一轮抽出来的。
 * @param at - 现在。
 * @param said - 他这一轮的原话。
 * @returns 合并后的坐标，以及有没有变。
 */
export function mergeCoord(
  coord: Coord,
  found: ReadonlyArray<{ key: string; value: string }>,
  at: number,
  said: string,
): { readonly coord: Coord; readonly changed: Array<{ key: string; value: string; before?: string }> } {
  if (found.length === 0) return { coord, changed: [] }
  const next = [...coord.facts]
  const changed: Array<{ key: string; value: string; before?: string }> = []
  for (const row of found) {
    const index = next.findIndex(item => item.key === row.key)
    if (index >= 0 && next[index]?.value === row.value) continue
    const before = index >= 0 ? next[index]?.value : undefined
    const fact: CoordFact = { key: row.key, value: row.value, said: said.trim().slice(0, 80), at }
    if (index >= 0) next.splice(index, 1)
    next.push(fact)
    changed.push({ key: row.key, value: row.value, ...before === undefined ? {} : { before } })
  }
  if (changed.length === 0) return { coord, changed: [] }
  return { coord: { facts: next, updatedAt: at }, changed }
}

/**
 * 把坐标翻成她读得懂的一行字。
 *
 * 语气是**她自己的**，不是档案：不写"Owner: surname=姚"，
 * 写"他姓姚——是他自己说的"。
 *
 * 空着就返回空串：**宁可这一行没有，也不替她编**。
 *
 * @param coord - 她的坐标。
 * @returns 一段可放进提示词的话；什么都没有就是空串。
 */
export function coordPrompt(coord: Coord): string {
  if (coord.facts.length === 0) return ''
  const lines: string[] = []
  for (const fact of coord.facts) {
    const label = LABEL[fact.key] ?? fact.key
    lines.push(`- 他的${label}：${fact.value}（他自己说的）`)
  }
  return lines.join('\n')
}
