/**
 * **流言：背着她说的那句话，会跟着舌头走。**
 *
 * 2026-12-15 13:44 用户："继续"（按 `docs/社会状态与计划.md` 第二步：公共记忆 / 流言）。
 *
 * ## 这一步只做一件事：**谁在谁面前，说了谁**
 *
 * 平台不编流言，也不评价谁——它只记下**真实发生过的**一句：
 * 某人在某地，提到了另一个人（名字出现，就在那句原话里）。
 * 在场的人（`witnesses`）听见了；**当时不在场的人，没听见。**
 *
 * ## 规矩（从基座来）
 *
 * 一、**只记说出口的**。别人心里怎么想，平台不替她广播。
 * 二、**只给听见的人**。A 背对着 C 说 C 的坏话，C 的提示词里没有——她要是知道了，
 *    那得是另一个人 (B) 后来自己告诉她。**走样不走样，是转述时自己的话决定的**——
 *    每次转述都是一句新的话，又是一条新流言（所以链条自己会歪）。
 * 三、**原话照抄、不改写**；截断只截尾巴。
 *
 * 文件：`world/gossip.ndjson`（一人一句，一行一条，只增）。
 *
 * @module ui-copilot/companion-gossip
 */

import { appendFile, mkdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { knownBy } from './companion-known.js'

/** 一句关于某人的话。 */
export interface GossipEntry {
  readonly at: number
  /** 在哪儿说的（场所 id 与名字）。 */
  readonly place: string
  readonly placeName?: string
  /** 谁说的。 */
  readonly speaker: string
  /** 说的是谁（名字在话里出现了）。 */
  readonly about: string
  /** 原话（截到 200 字）。 */
  readonly text: string
  /** 当时在场听见的人（不含说话人与被说的人）。 */
  readonly witnesses?: readonly string[]
  /**
   * **这是听来的时的上家**（2026-12-15 13:50，转述链）。
   *
   * 她听见 A 说过 C → 后来她（B）又跟人提起 C → B 这一句就记 `from: A`、`hand: 1`。
   * 每转一手加一。**原话永远是转述人自己那句**——所以链子会自己歪，不用谁去改它。
   */
  readonly from?: string
  /** 第几手：0 = 亲口所见所闻，1 = 听人说的，2 = 听人说听人说的…… */
  readonly hand?: number
}

export const gossipFile = (root: string): string => join(root, 'world', 'gossip.ndjson')

/** 读流言（坏的跳过；旧到新的顺序）。 */
export async function readGossip(root: string, limit = 300): Promise<GossipEntry[]> {
  try {
    const raw = await readFile(gossipFile(root), 'utf8')
    const rows = raw.split('\n')
      .map(line => line.trim())
      .filter(line => line !== '')
      .map(line => { try { return JSON.parse(line) as GossipEntry } catch { return null } })
      .filter((row): row is GossipEntry => row !== null
        && typeof row.speaker === 'string' && typeof row.about === 'string'
        && typeof row.text === 'string' && typeof row.at === 'number')
    return rows.slice(-limit)
  } catch {
    return []
  }
}

/** 记一句（只增）。 */
export async function noteGossip(root: string, entry: GossipEntry): Promise<void> {
  await mkdir(join(root, 'world'), { recursive: true })
  await appendFile(gossipFile(root), `${JSON.stringify(entry)}\n`, 'utf8')
}

/**
 * 这句话里提到了谁（不包含说话人自己）。
 *
 * 用精确的名字匹配，**不用模型猜**。说没说、指的是哪个人，名字在话里就算。
 */
export function mentionedIn(text: string, names: readonly string[], speaker: string): string[] {
  const out: string[] = []
  for (const name of names) {
    if (name.length < 2 || name === speaker) continue
    if (text.includes(name) && !out.includes(name)) out.push(name)
  }
  return out.slice(0, 4)
}

/**
 * 一句刚说出口的话 → 记下它提到的人。
 *
 * @returns 记了几条（0 = 没提到人，不记）。
 */
export async function noteGossipFrom(
  root: string,
  input: { readonly at: number; readonly place: string; readonly placeName?: string; readonly speaker: string; readonly text: string; readonly names: readonly string[]; readonly witnesses: readonly string[] },
): Promise<number> {
  const abouts = mentionedIn(input.text, input.names, input.speaker)
  if (abouts.length === 0) return 0
  /** **转述链**：说话人以前听谁说过这个"about"——那个人的那一句，就是这一句的上家。 */
  const prior = await readGossip(root).catch(() => [] as GossipEntry[])
  for (const about of abouts) {
    const heard = [...prior].reverse().find(row =>
      row.about === about && row.speaker !== input.speaker
      && (row.witnesses ?? []).includes(input.speaker))
    await noteGossip(root, {
      at: input.at,
      place: input.place,
      ...(input.placeName === undefined ? {} : { placeName: input.placeName }),
      speaker: input.speaker,
      about,
      text: input.text.slice(0, 200),
      witnesses: input.witnesses.filter(who => who !== about && who !== input.speaker).slice(0, 6),
      ...(heard === undefined ? {} : { from: heard.speaker, hand: (heard.hand ?? 0) + 1 }),
    })
  }
  return abouts.length
}

/** 时刻写成 HH:MM。 */
const clockOf = (at: number): string => {
  const d = new Date(at)
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}

/**
 * **给她看的那一段**：她听谁说过这个人。
 *
 * 只给**她当时在场听见的**那些（`witnesses` 里有她）。背着她说的、她不在场的，不出现。
 *
 * @param rows - 全部流言。
 * @param me - 谁在读（她自己）。
 * @param about - 说的是谁（此刻跟她说话的那位）。
 * @param now - 现在。
 * @returns 一段中文；没听过就是空串。
 */
export function gossipPrompt(rows: readonly GossipEntry[], me: string, about: string, now: number): string {
  if (about === '' || me === '' || about === me) return ''
  const hit = rows
    .filter(row => row.about === about && row.speaker !== about && row.speaker !== me)
    /** 信息视野闸门（§44.3 P1）：她当时在场听见了、或那句话本来就是她说的（`knownBy`）。 */
    .filter(row => knownBy({ kind: 'gossip', entry: row }, me))
    .filter(row => now - row.at <= 7 * 24 * 3_600_000)
    .slice(-3)
  if (hit.length === 0) return ''
  const lines = ['【你听人说过她】']
  for (const row of hit) {
    const where = row.placeName ?? row.place
    /** 听来的标明上家与手数——话传了几手，比"谁说的"要紧。 */
    const via = row.from === undefined
      ? ''
      : `（她是听${row.from}说的${(row.hand ?? 1) > 1 ? `，转了 ${String(row.hand)} 手` : ''}）`
    lines.push(`- ${row.speaker}在${where}说（${clockOf(row.at)}）：「${row.text.slice(0, 90)}」${via}`)
  }
  lines.push('（那是别人背着她说的，不是当着她的。信不信、要不要提，你看着办。）')
  return lines.join('\n')
}
