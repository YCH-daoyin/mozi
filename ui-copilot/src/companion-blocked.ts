/**
 * 她**想走近一点，没走成**——那一次被拦的原因。
 *
 * 为什么要有这一层（2026-12-13）：
 *
 * 老板："陪伴型 agent 的答案没有所谓对错，只有像不像这个角色。"
 * 而被拦这件事，是"像不像"最容易破的地方——不是因为她答错了，
 * 是因为**平台替她做了决定，却没告诉她**。
 *
 * 踩过的样子（2026-11-22 傍晚）：她被捏了一把屁股，当场标了 `<!--stage:friction-->`。
 * 平台回她"一次只能走一档"，`gate.reason` 只进了 console 和 trace。
 * 于是她这一轮看到的提示词里**一个字都没提这件事**：她的档位还是"熟"，
 * 而她正在学"熟"那一档的举止，同时憋着一肚子气。
 * 之后那句"我冷？……我手都还没伸过去呢"——在被指控时替自己辩解，
 * 而"不要解释"恰恰是"冲突"那一档的禁令。**规则根本没到她手上。**
 *
 * 这一层要做的就一件事：**把被拦的那一下，还给她。**
 *
 * 三条规矩：
 *
 * 一、**只说平台拦了什么、为什么，不说她该怎么做。** 后一件事是她自己的判断，
 *    平台一旦写上"所以你该……"，她就又变成执行清单的人了。
 * 二、**留一条，不攒。** 同一次想走近只记最近那一回——攒十条就成了账本，
 *    而她需要的是"刚才那一下",不是"历史违规记录"。
 * 三、**过时就丢**（默认 12 小时）。隔了一夜还提"你刚才想亲近"，那不是她，是录音机。
 *
 * @module ui-copilot/companion-blocked
 */

import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

/** 一次被拦。 */
export interface Blocked {
  /** 什么时候想走近的。 */
  readonly at: number
  /** 她想走到哪一档（`familiar` / `close` / `friction`）。 */
  readonly want: string
  /** 她当时在哪一档。 */
  readonly from: string
  /** 平台给的理由，原话——那是 `gateFor` 写的，人话。 */
  readonly why: string
}

/** 过了这么久就不再提（隔夜就不是"刚才"了）。 */
const KEEP_MS = 12 * 60 * 60 * 1000

const file = (root: string, name: string): string => join(root, name, 'blocked.json')

/** 读最近那一次（坏了、过时了都当没有）。 */
export async function readBlocked(root: string, name: string, now = Date.now()): Promise<Blocked | undefined> {
  try {
    const raw = JSON.parse(await readFile(file(root, name), 'utf8')) as unknown
    if (raw === null || typeof raw !== 'object') return undefined
    const row = raw as Blocked
    if (typeof row.at !== 'number' || typeof row.why !== 'string') return undefined
    if (now - row.at > KEEP_MS) return undefined
    return row
  } catch {
    return undefined
  }
}

/**
 * 记一笔被拦。**只留最新的一条**——同一次想走近被拦，前一条就该让位。
 *
 * @param root - 陪伴型根目录。
 * @param name - 谁。
 * @param blocked - 这一次是什么。
 */
export async function noteBlocked(root: string, name: string, blocked: Blocked): Promise<void> {
  const target = file(root, name)
  await mkdir(join(root, name), { recursive: true })
  const temp = `${target}.${process.pid}.tmp`
  await writeFile(temp, JSON.stringify(blocked, null, 2), 'utf8')
  await rename(temp, target)
}

/**
 * 渲染成提示词里的一段。
 *
 * **写法上刻意不用第二人称命令。** 不写"你不能"，也不写"你应该"——
 * 只陈述：你想走近，平台拦了，理由是这个。她怎么反应，是她的事。
 * 一句"系统提示：你的请求被拒绝"会把她说成客服；一段人话不会。
 *
 * @param blocked - 那一次被拦。
 * @returns 一段话；没有就空串（空串这段就不装）。
 */
export function blockedBlock(blocked: Blocked | undefined): string {
  if (blocked === undefined) return ''
  /**
   * **还给她的时候要说一声。**
   *
   * 这段是"平台拦了她、又告诉她"的唯一证据。不打这一行日志，
   * 事后没法回答"她那次到底知不知道自己被拦"——那就又回到靠感觉。
   */
  console.log(`[ui-copilot] companion.blocked-mirror want=${blocked.want} from=${blocked.from} at=${new Date(blocked.at).toISOString()}`)
  const clock = new Date(blocked.at)
  const hh = String(clock.getHours()).padStart(2, '0')
  const mm = String(clock.getMinutes()).padStart(2, '0')
  return [
    '【刚才没走成的那一下】',
    `${hh}:${mm} 你想跟他更近一步（${blocked.want}），没成。当时你们还停在「${blocked.from}」。`,
    `拦住你的理由是：${blocked.why}`,
    '这不是你不想，是还没到时候。你可以接着按现在这一档说话，也可以就这么算了——怎么处，你自己定。',
  ].join('\n')
}
