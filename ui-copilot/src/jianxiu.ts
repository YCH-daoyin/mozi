/**
 * **蹇修：房梁上的那双眼睛。**
 *
 * 名字出自《离骚》："解佩纕以结言兮，**吾令蹇修以为理**"——
 * 蹇修是受命去办事的人。「理」就是媒人。
 *
 * ## 他是什么
 *
 * 不是门客，不是 agent，**没有对话框**。他坐在房梁上，
 * 看得见她这一天怎么过的、听见你们俩说了什么，
 * 在该说话的时候扔下一句——**有时候很有用，有时候很讨厌**。
 *
 * 传统里这个东西到处都是：希腊戏剧的歌队站在场边发议论、
 * 相声的捧哏在旁边"嚯"一声、《红楼梦》那块石头知道所有人的心事。
 * **共同点是：他知道得比谁都多，但不上桌。**
 *
 * ## 一条不能破的规矩：**单向玻璃**
 *
 * 蹇修读她，她读不到蹇修。
 *
 * 为什么必须从架构上隔死（不是靠提示词叮嘱"别理他"）：
 *
 * 1. **她能咽话，前提是"那半句只有她自己知道"。**
 *    一旦房梁上有人会说"她刚才想说的是另一句"，她就不咽了——
 *    或者开始咽一个"更值得被点出来"的话。
 * 2. 她知道自己被解说之后，`desire_cross` 不再是"她真有这个念头"，
 *    而是"她想让房梁上的人看见她有这个念头"。**那是知道自己在上电视的真人秀。**
 * 3. 蹇修是你的参谋，他敢直言"她刚才在躲"，因为**他不用对她负责**。
 *    她能听见，他就成了共同在场的人，每句话都要顾及她的感受——
 *    **从房梁上掉下来，变成桌上第三个人。**
 *
 * 所以这个模块：**只读她的账，只写到老板那一侧（`jianxiu/`），
 * 绝不写回 session / life.json / 记忆。**
 *
 * @module ui-copilot/jianxiu
 */

import { appendFile, mkdir, readFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'

/** 一条点评。**说给人听的，不是给系统看的。** */
export interface JianxiuNote {
  readonly at: number
  /** 为什么开口——不是分类标签，是"他看见什么了"。 */
  readonly cue: string
  /** 他说的话。一到两句，说完就走。 */
  readonly text: string
  /** 依据：他读了哪几条原始记录。**老板点开能验证他没瞎编。** */
  readonly evidence: readonly { readonly at: number; readonly kind: string; readonly said: string }[]
}

/** 一条原始记录（从她的 trace / journal 里读出来的）。 */
export interface TraceRow {
  readonly at: number
  readonly kind: string
  readonly summary: string
}

/**
 * 该不该开口。
 *
 * **不是每次都要说。** 幽默的命门是稀有——
 * 每回合都插一句，三回合之后老板就开始无视他，
 * 那他就从"神灵"掉成了"弹幕"。
 *
 * @returns 触发点和一句话的理由；不该说话就返回 `null`。
 */
export function pickCue(rows: readonly TraceRow[], lastSeenAt: number): { cue: string; rows: TraceRow[] } | null {
  const recent = [...rows].sort((a, b) => a.at - b.at)

  /**
   * ① 她咽了话——**这个最真，也最值得说。**
   *
   * "咽下去没说出口的半句"只有她自己知道；房梁上的人替你说出来，
   * 是因为他看得见，不是因为你会问。
   */
  const swallowed = recent.filter(row => row.kind === 'swallowed').at(-1)
  if (swallowed !== undefined && swallowed.at > lastSeenAt) {
    return { cue: '她咽了半句', rows: [swallowed] }
  }

  /**
   * ② 她有过越界念头（`desire_cross`）。
   *
   * 这一条要说得很轻——**念头不是行为**，说出来是为了让老板知道
   * "她心里动过"，不是为了让他去邀功。
   */
  const desire = recent.filter(row => row.kind === 'desire_cross').at(-1)
  if (desire !== undefined && desire.at > lastSeenAt) {
    return { cue: '她心里动了一下', rows: [desire] }
  }

  /**
   * ③ 老板很久没来。
   *
   * 门槛设在 12 小时：太短会天天报"你昨天没来"，太长就没用了。
   * 这一条不评判老板，**只报事实加一个判断**——
   * 参谋不是道德警察。
   */
  const gap = Date.now() - lastSeenAt
  if (gap > 12 * 3_600_000 && lastSeenAt > 0) {
    return { cue: `他隔了 ${Math.round(gap / 3_600_000)} 小时才回来`, rows: recent.slice(-8) }
  }

  return null
}

/**
 * 读**旧**的 ndjson 账。
 *
 * ⚠️ **这不是主路径。** 2026-11-23 22:47 查清楚：`appendTrace` 早就改成
 * 写 SQLite 了（`companions/<名字>/state.db`），`trace/*.ndjson` 是迁移之前留下的。
 *
 * 我一开始让蹇修读这个目录，结果读到 527 条**全是 11-21 及以前的**，
 * 今天一句都没看见——**他像一个只看旧报纸的人。**
 *
 * 真正该用的是 `companion-life.ts` 的 `readTrace(root, name, sinceHours)`，
 * 它读库。这个函数留着只为了兼容旧数据，**新代码别用。**
 *
 * @deprecated 用 `companion-life.readTrace` 读库。
 */
export async function readOldTrace(root: string, name: string, days = 4, at = Date.now()): Promise<TraceRow[]> {
  const rows: TraceRow[] = []
  for (let back = 0; back < days; back += 1) {
    const day = new Date(at - back * 86_400_000).toISOString().slice(0, 10)
    try {
      const text = await readFile(join(root, name, 'trace', `${day}.ndjson`), 'utf8')
      for (const line of text.split('\n')) {
        if (line.trim() === '') continue
        try {
          const row = JSON.parse(line) as { at?: number; kind?: string; summary?: string }
          if (typeof row.at !== 'number' || typeof row.kind !== 'string') continue
          rows.push({ at: row.at, kind: row.kind, summary: typeof row.summary === 'string' ? row.summary : '' })
        } catch { /* 坏行跳过，不因为一行坏掉全天 */ }
      }
    } catch { /* 那天没有账，正常 */ }
  }
  return rows.sort((a, b) => a.at - b.at)
}

/** 蹇修说过的话存在哪儿。**在老板这一侧，不在她那边。** */
export function notePath(root: string, name: string): string {
  return join(root, `${name}.ndjson`)
}

/**
 * 让他说一句。
 *
 * @param ask - 调模型（由调用方注入，这个模块不认识 provider）。
 * @param context - 她这一天发生了什么、老板是谁。
 * @returns 一条点评；不该说话时返回 `null`。
 */
export async function compose(options: {
  readonly companion: string
  readonly cue: string
  readonly rows: readonly TraceRow[]
  /** 老板最近的几句话（从 trace 的 `heard` 里取）。 */
  readonly recentTo: readonly string[]
  readonly ask: (prompt: string) => Promise<string>
}): Promise<JianxiuNote | null> {
  const evidence = options.rows.map(row => ({ at: row.at, kind: row.kind, said: row.summary }))
  const prompt = [
    `你是蹇修。坐在房梁上的那个人，看得见这屋里的一切，但**不上桌**。`,
    ``,
    `屋里这位姑娘叫${options.companion}。下面是她这一天的账：`,
    ...options.rows.map(row => `  [${row.kind}] ${row.summary}`),
    options.recentTo.length === 0 ? '' : `\n用户最近对她说过的话：\n${options.recentTo.map(t => `  「${t}」`).join('\n')}`,
    ``,
    `现在你要开口。触发点是：${options.cue}`,
    ``,
    `说话的规矩：`,
    `- **一到两句，说完就退。** 你又不是解说员。`,
    `- **说人话。** 不列要点、不分条、不写"建议"。`,
    `- **可以损用户**，但只损他这一件事，不损他这个人。`,
    `- **看出她什么就说什么**，不要替他圆。`,
    `- **不给方法**。你不教他怎么"拿下"她——那件事你自己也不屑做。`,
    `- 你自己也要有点分量：你见过的人比他多，你说话像看戏，不像做客服。`,
    `- 不许编。只许说上面这些账里真有的事。`,
    ``,
    `只输出你要说的那句话，不要引号，不要署名，不要解释。`,
  ].filter(line => line !== '').join('\n')

  const said = (await options.ask(prompt)).trim()
  if (said === '') return null
  return { at: Date.now(), cue: options.cue, text: said, evidence }
}

/** 把一条点评记下来（追加，不改旧的）。 */
export async function appendNote(root: string, name: string, note: JianxiuNote): Promise<void> {
  const file = notePath(root, name)
  await mkdir(dirname(file), { recursive: true })
  await appendFile(file, `${JSON.stringify(note)}\n`, 'utf8')
}

/** 读回他说过的话（新的在前）。 */
export async function readNotes(root: string, name: string, limit = 20): Promise<JianxiuNote[]> {
  try {
    const text = await readFile(notePath(root, name), 'utf8')
    const rows: JianxiuNote[] = []
    for (const line of text.split('\n')) {
      if (line.trim() === '') continue
      try {
        const row = JSON.parse(line) as JianxiuNote
        if (typeof row.text === 'string' && row.text !== '') rows.push(row)
      } catch { /* 坏行跳过 */ }
    }
    return rows.slice(-limit).reverse()
  } catch {
    return []
  }
}
