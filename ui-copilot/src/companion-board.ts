/**
 * **街口那块砖：公共的话，刻在上头。**
 *
 * 2026-11-28 14:07 老板："有必要设立一个讨论区或者论坛，社会上的人来讨论公共治理，
 * 这样逼着这些 agent 不能不辩论发表意见，但是这个怎么设计我还没想好。"
 *
 * 这里的设计守住三条，一条都不能松：
 *
 * **一、议题来自世界，不是平台出题。**
 * 板上出现的每一句，都是某个活人在某个真实地方说的一句话。
 * 平台**不出题**——一出题，"讨论"就变成了答题，她们又从动词存在者退回名词表演者。
 *
 * **二、"逼"是后果，不是命令。**
 * 我们不写"你必须发表意见"。真实的压力是这样：**公共的事没人接，就算那个开口的人说的算。**
 * 沉默不是安全的，沉默是弃权——这是那个世界的规矩，不是平台的规矩。
 *
 * **三、发言必须及物。**
 * 刻上去的那句话会留在砖上，别人路过读得到，可以被接、被驳、被引用。
 * 一句没人接的话，就真的是白说——那也是及物：**世界对它的回应是"没有回应"。**
 *
 * 为什么用"砖"不用"论坛"：她那个世道没有网络。墙上的字、茶楼里的话、井台边的闲谈，
 * 是那个世道里唯一公共的东西。`examine:brick:swipe`（划一下砖能换出一行字）早就埋在那儿了。
 */
import { readFile, writeFile, mkdir } from 'node:fs/promises'
import { join } from 'node:path'

/** 一条公开的话。 */
export interface BoardPost {
  readonly at: number
  /** 谁说的（她的名字）。 */
  readonly who: string
  /** 在哪儿说的（场所 id）。 */
  readonly place: string
  /** 原话，不改写。 */
  readonly text: string
}

/** 板上留多少条（旧的会被新的挤掉——砖就这么大）。 */
const KEEP = 40

const fileOf = (root: string): string => join(root, 'world', 'board.jsonl')

/**
 * 读板上最近几条。
 *
 * @param root - 陪伴型根目录。
 * @param limit - 要几条。
 * @returns 新的在前。
 */
export async function readBoard(root: string, limit = 5): Promise<readonly BoardPost[]> {
  let raw = ''
  try {
    raw = await readFile(fileOf(root), 'utf8')
  } catch {
    return []
  }
  const rows: BoardPost[] = []
  for (const line of raw.split('\n')) {
    if (line.trim() === '') continue
    try {
      const row = JSON.parse(line) as Partial<BoardPost>
      if (typeof row.text !== 'string' || row.text.trim() === '') continue
      rows.push({
        at: typeof row.at === 'number' ? row.at : 0,
        who: typeof row.who === 'string' ? row.who : '有人',
        place: typeof row.place === 'string' ? row.place : '',
        text: row.text.trim(),
      })
    } catch {
      /** 坏行跳过：一块砖上有一行看不清，不该让整面砖都读不出来。 */
    }
  }
  return rows.sort((left, right) => right.at - left.at).slice(0, limit)
}

/**
 * 刻一句上去。
 *
 * @param root - 陪伴型根目录。
 * @param post - 谁、在哪、说什么。
 * @returns 刻成了没有（空白的话刻不上去）。
 */
export async function postToBoard(
  root: string,
  post: { readonly who: string; readonly place: string; readonly text: string; readonly at: number },
): Promise<{ readonly ok: boolean; readonly line: string }> {
  const text = post.text.trim().slice(0, 200)
  if (text === '') return { ok: false, line: '（一个字也没刻上去。）' }
  await mkdir(join(root, 'world'), { recursive: true }).catch(() => undefined)
  const rows = await readBoard(root, KEEP)
  const next = [{ at: post.at, who: post.who, place: post.place, text }, ...rows].slice(0, KEEP)
  await writeFile(
    fileOf(root),
    `${next.slice().reverse().map(row => JSON.stringify(row)).join('\n')}\n`,
    'utf8',
  ).catch(() => undefined)
  return { ok: true, line: `你在砖上刻下：${text}` }
}

/**
 * 提示词里那一段：【砖上这几句】。
 *
 * 只给**别人说的**（自己刚刻的不用念给自己听），带"谁说的、在哪儿"。
 * 不加一句"你怎么看"——那是我在催她表态。要不要接，是她的事；
 * 但**沉默的后果由那个世界的规矩去承担**（见文件头第二条）。
 *
 * @param root - 陪伴型根目录。
 * @param self - 她自己（排除自己那几条）。
 * @param limit - 给几条。
 * @returns 一段话；没有就是空串。
 */
export async function boardPrompt(root: string, self: string, limit = 4): Promise<string> {
  const rows = (await readBoard(root, limit + 3)).filter(row => row.who !== self).slice(0, limit)
  if (rows.length === 0) return ''
  const now = Date.now()
  const when = (at: number): string => {
    const minutes = Math.max(0, Math.round((now - at) / 60_000))
    if (minutes < 60) return `${minutes} 分钟前`
    if (minutes < 24 * 60) return `${Math.round(minutes / 60)} 个钟头前`
    return `${Math.round(minutes / 1440)} 天前`
  }
  const placeName: Record<string, string> = {
    well: '井台', teahouse: '茶楼', market: '菜市', foodstall: '食摊', grain: '米铺', street: '街上',
  }
  return [
    '【砖上刻着这几句】（谁路过都读得到，谁都能在底下接一句）',
    ...rows.map(row => `· ${row.who}（${placeName[row.place] ?? row.place}，${when(row.at)}）：「${row.text.slice(0, 90)}」`),
  ].join('\n')
}
