/**
 * **她是谁——一份，所有场景共用。**
 *
 * 2026-12-13 17:18，老板：
 *
 *   "一个人在什么地方，不应该改变她的行为吧？？你怎么如此愚蠢，
 *    每个不同的地方重新实现一下人的行为逻辑，这就导致了换个地方变了个人。"
 *   "我要的是完整而且统一的人格实现，不要给我缩减成 mvp。"
 *
 * ## 病：四套"她是谁"
 *
 * | 场景 | 谁在拼她的自我 | 内容 |
 * |---|---|---|
 * | 私聊 `expert/say` | `lifeBlock` | 底色、规律、记忆、日记、书页、物件、身体…… |
 * | 屋里 `speakInPlace` | 自己那四段 | 人设、此刻、屋里、场合（**没有他是谁、没有关系档**） |
 * | 独处 `selfAct` | 又一套 | 只有口袋里的几样 |
 * | 茶馆 `room` | 再一套 | — |
 *
 * 同一个李师师，在私聊里读八千字，在屋里读一千字，独处时读另一套。
 * **"换个地方变个人"不是场景该变，是每个场景都重写了一遍"她是谁"。**
 *
 * ## 这一层的职责
 *
 * **一处实现"她是谁"，场景只负责"她在哪、谁在旁边、刚才说了什么"。**
 *
 * ```
 * buildSelf(context) → 段数组（完整的候选段，一份实现）
 *     ├─ 私聊：context.mode = 'private'，追加长对话场合
 *     ├─ 屋里：context.mode = 'room'，追加"一两句就够"
 *     ├─ 独处：context.mode = 'solo'，追加"没人叫你，你想干什么"
 *     └─ 茶馆：context.mode = 'room'
 * ```
 *
 * ## 三条硬规矩
 *
 * 一、**场景不许自己拼"她是谁"。** 只能往 `SelfContext` 里填数据，然后调 `buildSelf`。
 * 二、**一段只有一个主人。** 同一个事实（关系档、他叫什么）不许两个场景各写一份。
 * 三、**完整，不裁剪。** 私聊有的记忆、日记、书页、走过的规矩，屋里也要有——
 *    只是屋里说得短（场合要求），不是"她记得少"。
 *
 * ## 现状（诚实写在这儿，免得下次又忘）
 *
 * | 段 | 有没有实现 |
 * |---|---|
 * | 底色 / 增量 / 规律 / 此刻 / 他是谁 / 关系档 | **有**（已两处共用） |
 * | 记忆、日记、书页、走过的规矩、走过的路、会说的事、物件、钱袋、邻居、礼物、信件、世上事件、未做完的事、承诺、没结的话头 | **只在私聊那条路**（`lifeBlock`），还没搬过来 |
 * | 身体（心率/激素/PAD 的文字化）、察觉、留意到什么、熟练度、她的样子、砖上的字、中咒 | 同上 |
 *
 * 搬的顺序：先契约（本文件）→ 逐段搬 → 私聊切到本模块（行为不变）→ 屋里切过来（补齐）→ 独处、茶馆。
 *
 * @module ui-copilot/companion-self
 */

import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { clockLineOf } from './companion-life.js'
import { coldOf, commonDayOf, commonPrompt, skyOf, skyPrompt } from './companion-season.js'
import { lightLine, windowLight } from './companion-light.js'
import { blockIndexText, blockOf } from './context-blocks.js'
import { readBody } from './companion-body.js'
import { readCoord } from './companion-coord.js'
import { CREED_KEYS, CREED_LABEL, readCreed } from './companion-creed.js'
import { readHome } from './companion-home.js'
import { readLife, readPromises, readTrace, recentJournal } from './companion-life.js'
import { readLingo } from './companion-lingo.js'
import { DESIRES } from './companion-life.js'
import { knownPrompt, peoplePrompt } from './companion-members.js'
import { gossipPrompt } from './companion-gossip.js'
import type { GossipEntry } from './companion-gossip.js'
import type { Acquaintance, Member } from './companion-members.js'
import { packDirOf } from './companion-selfimage.js'
import { readPurse } from './companion-money.js'
import { debtPrompt, readDebts } from './companion-debt.js'
import type { DebtRecord } from './companion-debt.js'
import { readGifts } from './companion-gift.js'
import { readInbox } from './companion-inbox.js'
import { readSkills } from './companion-skill.js'
import { readTexts } from './companion-texts.js'
import { worldOf } from './companion-graph.js'
import { selfStateText, urgePrompt } from './companion-life.js'
import { homePrompt } from './companion-home.js'
import { masteryPrompt } from './companion-life.js'
import { aboutHimPrompt, readAboutHim } from './companion-about-him.js'
import type { AboutHim } from './companion-about-him.js'

/** 场景：只决定"场合怎么说"，不决定"她是谁"。 */
export type SelfMode = 'private' | 'room' | 'solo'

/**
 * 拼"她是谁"需要的全部数据。
 *
 * 这是**契约**：谁调 `buildSelf`，谁负责把这里填满。
 * 填不满的部分由 `buildSelf` 自己标"这一项没有"，不许各场景自己编。
 */
export interface SelfContext {
  /** 她的实体名（中文名，也是记忆库里的 entityId）。 */
  readonly name: string
  /** 现在。 */
  readonly now: number
  /** 场景。 */
  readonly mode: SelfMode
  /** 她在哪儿（地点 id 与名字）。 */
  readonly place: { readonly id: string; readonly name: string }
  /**
   * **此刻在场的人（不含 owner，也不含她自己）。**
   *
   * 原来这里只是名字（`readonly string[]`），而且三处调用全传的 `[]`——
   * 段表里也没有一段认领它。于是"屋里还有谁"只活在 `speakInPlace` 末尾
   * 临时拼的一句话里，**她自己的提示词里根本没有这号人**。
   *
   * 2026-12-14 井台那一场：黄蓉把李师师叫成"他"。
   * 根因就在这儿——她手里没有一条能让她用"她"的事实。
   * 现在这里放的是**档案**（`Member`），由 `companion-members` 从角色包里读，
   * 不是平台按关系档现算的。
   */
  readonly present: readonly Member[]
  /**
   * **她来往过的人（账，不是看法）。**
   *
   * 2026-12-14 17:34 老板："我很期待她们有了自己的朋友，这样她们就不孤单了。"
   * 同一条消息里还有一句界线："你别忘记你是局外人。"
   *
   * 所以这里只递账：见过几回、说过几句、谁先开的口。
   * "算不算朋友"不在这里——那是她的判断，平台一旦替她算，她就没得认了。
   */
  readonly acquaintances?: readonly Acquaintance[] | undefined
  /**
   * **跟她有过来往的人一共有几个（`acquaintances` 只是最近的前几条）。**
   *
   * 不传这个数，她就只能看见窗口里那 4 个，把窗口当成全图——
   * 2026-12-15 实测她跟老板说"认识四个，算上你五个"，账上其实有六个。
   */
  readonly acquaintancesTotal?: number | undefined
  /**
   * **这一句是谁说的（只有"不是老板"时才给）。**
   *
   * 2026-12-14 17:4x 实测：李师师问金镶玉"你那坛子底下还压着我一张契不"，
   * 金镶玉回的是"镶玉姐不是我——**我叫赵甲**"。
   *
   * 根因不在她：提示词里第一段就是【他是谁】- 他叫 赵甲，
   * 而这一轮跟她说话的是李师师。平台把"对面"写死成了老板。
   *
   * 现在：对面是别的成员时，坐标段换成那个人的档案；
   * 【你跟他】那一档（关系档只有跟老板的）也不再摆出来。
   */
  readonly counterpart?: Member | undefined
  /**
   * **她听人说过对方什么**（`world/gossip.ndjson`；2026-12-15 13:44，第二步）。
   * 只含"她当时在场听见的"那些——不在场、背着她说的不算。
   */
  readonly gossip?: readonly GossipEntry[] | undefined
  /** 他刚说的那一句。 */
  readonly heard: string
  /** 他自己的坐标（coord.json 的内容，已渲染成文字）。 */
  readonly coordText: string
  /** 他自己给的称呼（他让她怎么叫他）。 */
  readonly address?: string | undefined
  /** 记忆官这一轮的产物（屋里/独处没有它，就是空串）。 */
  readonly officerBlock?: string | undefined
  /** 元 LLM 写的"此刻她在干什么"（没有就是空串）。 */
  readonly nowBlock?: string | undefined
  /** 他可能指的是哪件事（`officer.guess`）；拿不准时才有。 */
  readonly guess?: Guess | undefined
  /**
   * **她在自己的屋里吗。**
   *
   * 2026-12-13 18:46，老板："最滑稽，人在书铺，我却在她家跟她对上话了。"
   *
   * 查了：她的提示词里写着【你人在书铺】，可下面紧跟着【屋里】——
   * 水缸、米袋、炭筐，是她**家里**的东西。人在书铺，眼前不该是自家的水缸。
   *
   * 更糟的是那句话读起来像"你现在在屋里"，于是她对着书铺的案台说屋里的事。
   * 所以这一段**只有在自己的屋里才给**；在外头，家里那些东西只能是她"记得的"，
   * 不是"眼前的"（基座 §2.1：上手的东西才透明，不在手边的只能靠想）。
   */
  readonly atHome?: boolean | undefined
}

/** 一段：有名字、有出处、有正文。 */
export interface SelfPart {
  /** 稳定 id（与 `context-map.ts` 同名）。 */
  readonly id: string
  /** 人话出处（给切脉看）。 */
  readonly source: string
  /** 正文。空串 = 这一段这轮不在场。 */
  readonly text: string
  /**
   * 位置层，按 **Lost in the Middle（arXiv 2307.03172）的 U 形**安排：
   * - `1` 开头（首因最强）：她此刻在哪、对面是谁、我们到哪了
   * - `2` 前段：她是谁（底色、增量）
   * - `3` 中段（最弱区，可查即可）：规律、记忆、日记、书页、走过的地方、物件
   * - `4` 后段：她此刻的身体与欲望
   * - `5` 结尾（近因最强）：刚才说了什么、场合要求
   */
  readonly order: 1 | 2 | 3 | 4 | 5
}

/**
 * 完整的段清单（63 段），按位置层排。
 *
 * **这是"她是谁"的全集**——不是这一轮出现的那几段，是可能出现的所有段。
 * 每段现在归谁实现，写在 `owner` 里：
 * - `self`：已经在本模块实现（各场景共用）
 * - `private`：还只在私聊的 `lifeBlock` 里（待搬）
 * - `todo`：还没人实现
 *
 * 加段之前先问：它落在哪一层？答不出，就是还没想清它是什么。
 */
export const SELF_PARTS: readonly { id: string; order: 1 | 2 | 3 | 4 | 5; owner: 'self' | 'private' | 'todo' }[] = [
  // ── 1 开头：她此刻在哪儿、对面是谁、我们到哪了 ──
  { id: 'now.place', order: 1, owner: 'self' },
  { id: 'now.coord', order: 1, owner: 'self' },
  { id: 'now.people', order: 1, owner: 'self' },
  { id: 'past.relation', order: 1, owner: 'self' },

  // ── 2 前段：她是谁 ──
  { id: 'past.creed.base', order: 2, owner: 'self' },
  { id: 'past.creed.lived', order: 2, owner: 'self' },
  { id: 'past.persona', order: 2, owner: 'private' },

  // ── 3 中段：可以查的材料 ──
  { id: 'past.patterns', order: 3, owner: 'self' },
  { id: 'past.acquaintances', order: 3, owner: 'self' },
  { id: 'past.memory', order: 3, owner: 'private' },
  { id: 'past.journal', order: 3, owner: 'private' },
  { id: 'past.known', order: 3, owner: 'private' },
  { id: 'past.visited', order: 3, owner: 'private' },
  { id: 'past.texts', order: 3, owner: 'private' },
  { id: 'past.lingo', order: 3, owner: 'private' },
  { id: 'past.mastery', order: 3, owner: 'private' },
  { id: 'past.brick', order: 3, owner: 'private' },
  { id: 'past.rule', order: 3, owner: 'private' },
  { id: 'past.impression', order: 3, owner: 'private' },
  { id: 'past.blocked', order: 3, owner: 'private' },
  { id: 'now.home', order: 4, owner: 'private' },
  { id: 'now.purse', order: 3, owner: 'private' },
  { id: 'now.debt', order: 4, owner: 'self' },
  { id: 'now.gifts', order: 3, owner: 'private' },
  { id: 'now.letter', order: 3, owner: 'self' },
  { id: 'now.letterReceipt', order: 3, owner: 'self' },
  { id: 'now.worldEvents', order: 3, owner: 'private' },
  { id: 'now.neighbours', order: 3, owner: 'private' },
  { id: 'future.aims', order: 3, owner: 'private' },
  { id: 'future.promise', order: 3, owner: 'private' },
  { id: 'future.openLoop', order: 3, owner: 'private' },
  { id: 'future.aboutHim', order: 3, owner: 'self' },
  { id: 'future.tasks', order: 3, owner: 'private' },
  { id: 'future.owed', order: 3, owner: 'todo' },

  // ── 4 后段：她此刻的身体与欲望 ──
  { id: 'now.look', order: 4, owner: 'private' },
  { id: 'now.guess', order: 4, owner: 'self' },
  { id: 'now.appearance', order: 4, owner: 'private' },
  { id: 'now.bodyEvent', order: 4, owner: 'private' },
  { id: 'now.felt', order: 4, owner: 'private' },
  /**
   * 「今天她自己弄成了什么」。
   *
   * 这一段原来顶着 `past.mastery` 的 id 进提示词，和上面"她会了哪些本事"
   * **同一个 id 出现两次**——脉按 id 判"亮没亮"，两段就混成一段，
   * 也分不清她看到的是 skills 表还是她今天真做过的事。
   */
  { id: 'now.done', order: 4, owner: 'self' },
  { id: 'now.doing', order: 4, owner: 'self' },
  { id: 'now.urge', order: 4, owner: 'private' },
  { id: 'now.fall', order: 4, owner: 'self' },
  { id: 'now.gossip', order: 3, owner: 'self' },
  { id: 'now.selfCare', order: 4, owner: 'private' },
  { id: 'now.noticed', order: 4, owner: 'private' },
  { id: 'now.sky', order: 4, owner: 'private' },
  { id: 'now.common', order: 4, owner: 'self' },
  { id: 'now.light', order: 4, owner: 'private' },
  { id: 'now.etched', order: 4, owner: 'private' },
  { id: 'now.lure', order: 4, owner: 'private' },
  { id: 'now.board', order: 4, owner: 'private' },
  { id: 'now.awake', order: 4, owner: 'private' },
  { id: 'now.away', order: 4, owner: 'private' },
  { id: 'now.moment', order: 4, owner: 'self' },
  { id: 'now.selfState', order: 4, owner: 'self' },
  { id: 'now.clock', order: 4, owner: 'self' },

  // ── 5 结尾：刚才与场合 ──
  { id: 'now.talk', order: 5, owner: 'private' },
  { id: 'now.world', order: 5, owner: 'self' },
  { id: 'past.humanness', order: 5, owner: 'self' },
  { id: 'past.rulesImage', order: 5, owner: 'self' },
  { id: 'past.knowsRule', order: 5, owner: 'self' },
  { id: 'past.blocksIndex', order: 5, owner: 'self' },
]
// ───────────────────────── 实现 ─────────────────────────

/**
 * 她这一轮"身上有什么"的全部原始数据。
 *
 * **纯读**：不写 trace、不推进状态、不改任何文件。
 * 为什么要单独一步：屋里、私聊、独处都要同一份数据；
 * 谁去读、读得对不对，是场景的事；**怎么拼成"她是谁"，只有一个实现。**
 */
/**
 * **她拿不准时，手里该攥着的那点东西。**
 *
 * 老板 2026-12-13 21:31：
 * "用户的话语里面没有明确指代的时候，如何从最近的聊天记录里猜……一种是猜到之后
 * 不管对错就顺着这个往下说，直到被用户发现牛头不对马嘴时候打断；另一种是猜到之后
 * 跟用户确认……这两种行为都合理，只是不同性格人可能采取的策略不一样。"
 *
 * 所以平台**只给三样**：他可能指的是哪件、她有多确定、凭他哪句话。
 * **"问、顺着说、含糊带过"是她的选择**，不是平台的默认值——
 * 这一段通用到任何陪伴型：性格从她自己的 creed / 规律 / 关系档里长，不在这里写死。
 *
 * 三条线（越了就是造假）：
 *   一、可以赌"是哪件事"，**不许赌那件事里的细节**；
 *   二、赌错要能当场认，不硬撑；
 *   三、不许把不确定说成确定。
 */
export interface Guess {
  /** 他可能指的是哪一件。一句话，不含细节。 */
  readonly what: string
  /** 她的把握，0..1。平台只搬数，不替她定"该问还是该接"。 */
  readonly confidence: number
  /** 凭他哪句原话（照原话，不改写）。 */
  readonly evidence: string
}

export interface SelfData {
  readonly life: Awaited<ReturnType<typeof readLife>>
  readonly body: Awaited<ReturnType<typeof readBody>>
  readonly home: Awaited<ReturnType<typeof readHome>>
  readonly creed: Awaited<ReturnType<typeof readCreed>> | undefined
  readonly journal: Awaited<ReturnType<typeof recentJournal>>
  readonly promises: Awaited<ReturnType<typeof readPromises>>
  readonly lingo: Awaited<ReturnType<typeof readLingo>>
  readonly trace: Awaited<ReturnType<typeof readTrace>>
  readonly coord: Awaited<ReturnType<typeof readCoord>>
  /** 钱袋（带多少钱在身上）。 */
  readonly purse: Awaited<ReturnType<typeof readPurse>>
  /** 人与人之间的债（`world/debts.json`；缺省=没读，当空）。 */
  readonly debts?: readonly DebtRecord[] | undefined
  /** 她收到的东西。 */
  readonly gifts: Awaited<ReturnType<typeof readGifts>>
  /** 别人给她留的话。 */
  readonly letters: Awaited<ReturnType<typeof readInbox>>
  /** 她会了哪些本事。 */
  readonly skills: Awaited<ReturnType<typeof readSkills>>
  /** 她翻到过的那几页。 */
  readonly texts: Awaited<ReturnType<typeof readTexts>>
  /** 这一带的规矩（她撞见过的）。 */
  readonly known: Awaited<ReturnType<typeof worldOf>>
  /**
   * 她的样子与衣着——**来自角色包 `look.json`，不是模型编的**。
   *
   * 2026-12-13 18:39，老板："lishishi 的外貌和衣着，你去看看 web 的页面，
   * 里面有她的影像图片，**那就是她**。"
   *
   * 屋里那张剧照就是她；`look.json` 是那张图的文字版。
   * 以前这段由元 LLM 现编（`appearance`），于是她的脸每轮都可能不一样。
   */
  readonly look: Readonly<Record<string, string>> | undefined
  /** §49 她记下的"想问清他的事"与线头（about-him.json）；缺省=没读，当空账。 */
  readonly aboutHim?: AboutHim | undefined
  /**
   * 这一轮**没读成**的账本。
   *
   * 只记"读盘 / 解析失败"；文件本来就没有（ENOENT）不记。
   * 各位 reader 自己会把错吞成空，所以坏文件与空账在返回值上分不出来——
   * 这里的探针负责把这两样分开，给说话那条路留一句可查的话。
   */
  readonly failed: readonly SelfReadFailure[]
}

/** 一本没读成的账。 */
export interface SelfReadFailure {
  /** 哪本账（跟 `SelfData` 的字段同名：home / creed / skills / life …）。 */
  readonly account: string
  /** 出错的文件；不是文件出的错就是空串。 */
  readonly file: string
  /** 错的原话（带 code 或 name）。ENOENT 不进这儿。 */
  readonly detail: string
}

/** 文件本来就没有——不是错，不用出声。 */
const isMissing = (error: unknown): boolean =>
  typeof error === 'object' && error !== null && (error as { code?: unknown }).code === 'ENOENT'

/** 一句能查的错话。 */
const whyOf = (error: unknown): string => {
  if (!(error instanceof Error)) return String(error)
  const code = (error as { code?: unknown }).code
  return typeof code === 'string' && code !== '' ? `${code}：${error.message}` : `${error.name}：${error.message}`
}

/**
 * 给 JSON 账本先探一口气。
 *
 * 各 reader 自己都把错吞成空（坏文件与没有这本账，返回的一样是默认值）。
 * 所以"没读成"这件事只有在外面判：文件在、却读不开 / 解析不了，才记一笔。
 */
const probeJson = async (
  failed: SelfReadFailure[],
  account: string,
  file: string,
  shape: 'json' | 'jsonl',
): Promise<void> => {
  let raw = ''
  try {
    raw = await readFile(file, 'utf8')
  } catch (error) {
    if (!isMissing(error)) failed.push({ account, file, detail: whyOf(error) })
    return
  }
  try {
    if (shape === 'json') {
      JSON.parse(raw)
    } else {
      for (const [index, line] of raw.split('\n').entries()) {
        if (line.trim() === '') continue
        try {
          JSON.parse(line)
        } catch (error) {
          throw new Error(`第 ${index + 1} 行：${whyOf(error)}`)
        }
      }
    }
  } catch (error) {
    failed.push({ account, file, detail: `解析失败：${whyOf(error)}` })
  }
}

/**
 * 读她那几本账。
 *
 * 全部兜底成空/默认——**任何一本读不到，都不许拦住她说话**。
 * 但读崩了不装没事：`failed` 里留一条，由说话那条路打出来。
 *
 * @param root - 陪伴型根目录。
 * @param name - 她。
 * @param now - 现在。
 * @returns 九本账（缺的给空）+ 没读成的清单。
 */
export const loadSelfData = async (root: string, name: string, now: number): Promise<SelfData> => {
  const failed: SelfReadFailure[] = []
  /** JSON 账本先探：reader 会把坏文件吞成空，得在外面把"坏"与"没有"分开。 */
  await probeJson(failed, 'home', join(root, name, 'home.json'), 'json')
  await probeJson(failed, 'creed', join(root, name, 'creed.json'), 'json')
  await probeJson(failed, 'promises', join(root, name, 'promises.json'), 'json')
  await probeJson(failed, 'lingo', join(root, name, 'lingo.json'), 'json')
  await probeJson(failed, 'coord', join(root, name, 'coord.json'), 'json')
  await probeJson(failed, 'purse', join(root, name, 'purse.json'), 'json')
  await probeJson(failed, 'gifts', join(root, name, 'gifts.json'), 'json')
  await probeJson(failed, 'letters', join(root, name, 'inbox.json'), 'json')
  await probeJson(failed, 'skills', join(root, name, 'skills.jsonl'), 'jsonl')
  await probeJson(failed, 'texts', join(root, name, 'texts.json'), 'json')
  await probeJson(failed, 'aboutHim', join(root, name, 'about-him.json'), 'json')

  /** 兜底读一本：抛错（库坏了之类）才记；ENOENT 不算。 */
  const account = async <T>(key: string, file: string, run: () => Promise<T>, fallback: T): Promise<T> => {
    try {
      return await run()
    } catch (error) {
      if (!isMissing(error)) failed.push({ account: key, file, detail: whyOf(error) })
      return fallback
    }
  }
  const dbFile = join(root, name, 'state.db')
  /** 读不到账本时的兜底：**只要够 buildSelf 用**，不假装她是完整的。 */
  const life = await account('life', dbFile, () => readLife(root, name, now), { relations: {}, patterns: [], aims: [] } as unknown as Awaited<ReturnType<typeof readLife>>)
  const body = await account('body', join(root, name, 'body.json'), () => readBody(root, name, now), undefined as unknown as Awaited<ReturnType<typeof readBody>>)
  const home = await readHome(root, name, now).catch(() => ({} as unknown as Awaited<ReturnType<typeof readHome>>))
  const creed = await readCreed(root, name).catch(() => undefined)
  const journal = await account('journal', dbFile, () => recentJournal(root, name, 2, now), [])
  const promises = await readPromises(root, name).catch(() => [])
  const lingo = await readLingo(root, name).catch(() => [])
  const trace = await account('trace', dbFile, () => readTrace(root, name, 24 * 7, now), [])
  const coord = await readCoord(root, name).catch(() => ({ facts: [], updatedAt: 0 }))
  const purse = await readPurse(root, name, now).catch(() => ({} as unknown as Awaited<ReturnType<typeof readPurse>>))
  const debts = await readDebts(root).catch(() => [] as DebtRecord[])
  const gifts = await readGifts(root, name).catch(() => [])
  const letters = await readInbox(root, name).catch(() => [])
  const skills = await readSkills(root, name).catch(() => [])
  const texts = await readTexts(root, name).catch(() => [])
  const known = await account('known', '', () => worldOf(name, 8), [])
  const aboutHim = await account('aboutHim', join(root, name, 'about-him.json'), () => readAboutHim(root, name), { gaps: [], done: [], threads: [] })
  let look: Readonly<Record<string, string>> | undefined
  try {
    const dir = await packDirOf(name)
    if (dir !== '') {
      const file = join(dir, 'look.json')
      try {
        const raw = JSON.parse(await readFile(file, 'utf8')) as Record<string, unknown>
        const out: Record<string, string> = {}
        for (const [key, value] of Object.entries(raw)) {
          if (typeof value === 'string' && value.trim() !== '') out[key] = value.trim()
        }
        look = out
      } catch (error) {
        if (!isMissing(error)) failed.push({ account: 'look', file, detail: error instanceof SyntaxError ? `解析失败：${whyOf(error)}` : whyOf(error) })
      }
    }
  } catch (error) {
    if (!isMissing(error)) failed.push({ account: 'look', file: '', detail: whyOf(error) })
  }
  return { life, body, home, creed, journal, promises, lingo, trace, coord, purse, debts, gifts, letters, skills, texts, known, look, aboutHim, failed }
}

/**
 * **她手边刚做完的一件事**（2026-12-17 17:04 老板定，红队复核）。
 *
 * 王语嫣屋里那一轮（16:42）：trace 里 16:42:26 真有一条 `act_done「舀水喝」`，
 * 后台读得到（`index.ts` 的 `doingOf`，界面上的"她在做什么"就是它），
 * **可它不进提示词**——她手里只有"饿、黏、灶凉"，被问"忙什么"只能答"没忙什么"。
 *
 * 读法照 `doingOf`：只看 `act_done`（`self_act` 里多是"没动手"的空转记录，
 * 拿它当"做了什么"就是没做什么）；6 小时内才算数（再旧就是别的事了，报旧的等于说谎）。
 * 一行事实，不评价、不劝。
 *
 * @param trace - 她的痕迹（`data.trace`）。
 * @param now - 现在。
 * @returns 一行话；没有就空串。
 */
export const doingPromptLine = (
  trace: readonly { readonly at?: number; readonly kind?: string; readonly summary?: string }[],
  now: number,
): string => {
  const last = [...trace].reverse().find(row => row.kind === 'act_done')
  if (last === undefined) return ''
  const minutes = Math.round((now - Number(last.at ?? now)) / 60000)
  if (minutes < 0 || minutes > 360) return ''
  const summary = String(last.summary ?? '').trim()
  if (summary === '') return ''
  /** `summary` 形如 `舀水喝：舀了半瓢凉水喝下去` —— 冒号后头那半才是"做了什么"。 */
  const cut = summary.indexOf('：')
  const did = (cut < 0 ? summary : summary.slice(cut + 1)).trim().replace(/[。；;]+$/u, '')
  if (did === '') return ''
  const when = minutes <= 60 ? '你刚' : `${String(Math.round(minutes / 60))} 小时前，你`
  return `【你手边刚做完的一件事】${when}${did}。`
}

/**
 * **她是谁——一份实现。**
 *
 * 场景只填 `SelfContext`，这里返回按位置层（1–5）排好的段。
 * 空串表示这一段这轮不在场（装配那边会跳过）。
 *
 * @param context - 场景填的数据。
 * @param data - `loadSelfData` 读出来的九本账。
 * @returns 段数组（已按 order 排序）。
 */
export const buildSelf = (context: SelfContext, data: SelfData): readonly SelfPart[] => {
  const parts: SelfPart[] = []
  const push = (id: string, source: string, text: string, order: 1 | 2 | 3 | 4 | 5): void => {
    if (text.trim() === '') return
    parts.push({ id, source, text, order })
  }

  // ── 1 开头：她在哪、对面是谁、我们到哪了 ──
  /**
   * **"你在哪儿"是一句话，不是一个标题。**
   *
   * 原来写成 `【你人在X的屋】`，下面是空的——因为这一段本来就没有正文，
   * 标题下面直接接下一段【他的全名】。老板贴出来的时候正是这个形状：
   *   【你人在王语嫣的屋】
   *   （空行）
   *   - 他的全名：赵甲
   * **【】是给"一段内容"用的；只有一句话的，就别套标题。**
   */
  push('now.place', '地点：此刻她在哪儿、什么时辰', `你人在${context.place.name}。`, 1)
  push('now.coord', '他的坐标（coord.json）', context.coordText, 1)
  /**
   * **屋里还有谁——按档案说，不按印象说。**
   *
   * 位置层放在 1（"对面是谁"跟"她在哪儿"是同一句里的两半）。
   * 名单只摆事实：性别、岁数、靠什么吃饭、旁人怎么叫她。
   * **没有档案的人只给名字**，并在末尾说清"别替他定性别"——
   * 模型看到一份光秃秃的名单，第一反应就是替每个人补上身份。
   */
  push('now.people', '在场的人（角色包 identity）',
    peoplePrompt(context.present.filter(row => row.name !== context.name)), 1)
  /**
   * **她认得的人——账摆出来，亲疏不替她算。**
   *
   * 位置层放在 3（可以查的材料），不放在 1：见没见过跟"此刻"无关，
   * 但"想找谁说一句"的时候她翻得到。
   *
   * 三个细节：
   * - `lonely` = 欲望过线 **且 这会儿没人**（跟 tick 里 seeking 同一把尺）。
   *   只看欲望会出笑话：井台站着两个人，她读到的却是"屋里空"。
   *   平台不劝她社交，只在她真的一个人、又真的想说话时，才递那句"可以去找"。
   * - 只有独处才提"留个话（send_to）"——屋里说话时她手上没有那只手，
   *   提示词里写一个不存在的工具，她会真的去调。
   */
  const wantsPeople = (DESIRES.belonging.threshold <= (data.life.desires?.belonging ?? 0))
    || (DESIRES.recognition.threshold <= (data.life.desires?.recognition ?? 0))
  const alone = context.present.filter(row => row.name !== context.name).length === 0
  push('past.acquaintances', '她来往过的人（world/edges.json）',
    knownPrompt(context.acquaintances ?? [], context.now, context.name, {
      lonely: wantsPeople && alone,
      canLetter: context.mode === 'solo' && alone,
      ...(context.acquaintancesTotal === undefined ? {} : { total: context.acquaintancesTotal }),
    }), 3)
  /**
   * **对面不是老板时，不摆"你跟他"。**
   *
   * 关系档（`relations.owner`）只有跟老板那一档；这一轮说话的是别的成员，
   * 摆出来就等于告诉她"你跟他（李师师）走到了亲近"——没有一个字是真的。
   * 她跟那个人的账在 `past.acquaintances` 里，份量对得上。
   */
  if (context.counterpart === undefined) {
    const stage = data.life.relations?.['owner']?.stage ?? 'stranger'
    const stageWord = stage === 'close' ? '亲近' : stage === 'friction' ? '有疙瘩' : stage === 'familiar' ? '熟了' : '还生'
    push('past.relation', '关系档（life.json relations）', `【你跟他】走到了「${stageWord}」这一步。`, 1)
  }

  // ── 2 前段：她是谁 ──
  /**
   * **加标题，不然它会并进上一段。**
   *
   * 踩过（2026-12-13 17:24 第一次接上）：底色那三行没带【】标题，
   * 于是整段被切分器并进了"【你跟他】走到了「亲近」这一步"——那一段变成 221 字，
   * 老板看的时候根本看不出那是她自己认下的三句。
   * **一段没有标题的文字，读的人只会算在上一段账上。**
   */
  if (data.creed !== undefined) {
    const base = CREED_KEYS
      .map(line => data.creed?.lines.find(item => item.key === line && item.from === 'backstory'))
      .filter((row): row is NonNullable<typeof row> => row !== undefined)
      .map(row => `- ${CREED_LABEL[row.key]}：${row.text}`)
    if (base.length > 0) {
      push('past.creed.base', '小传认出来的底色（creed.json from=backstory）',
        ['【你一直是这么看事的】', ...base,
          '（这些是从你过来的那些年里长出来的。哪天觉得不对了——**你可以改，但要你自己改**。）'].join('\n'), 2)
    }
    const lived = CREED_KEYS
      .map(line => data.creed?.lines.find(item => item.key === line && (item.from ?? 'lived') === 'lived'))
      .filter((row): row is NonNullable<typeof row> => row !== undefined)
      .map(row => `- ${CREED_LABEL[row.key]}：${row.text}`)
    if (lived.length > 0) {
      push('past.creed.lived', '日子磨出来的增量（creed.json from=lived）',
        ['【后来你慢慢改了的】', ...lived,
          '（这些是最近的。它们能改上面那几条，但要慢——**一次被顶不算数**。）'].join('\n'), 2)
    }
  }

  // ── 3 中段：可以查的材料 ──
  const patterns = data.life.patterns ?? []
  if (patterns.length > 0) {
    push('past.patterns', '她自己看出的规律（反思产出）',
      ['【你自己看出来的规律】', '（别当成规矩背，是你发现自己总这样）',
        ...patterns.map(row => `- ${row.when} → ${row.then}`)].join('\n'), 3)
  }
  if (context.officerBlock !== undefined && context.officerBlock !== '') {
    push('past.memory', '记忆检索：记忆官翻出来的那一包', context.officerBlock, 3)
  }
  if (data.journal.length > 0) {
    push('past.journal', '她自己的日记（只给最近两天、每条开头 120 字）',
      ['【你自己写的日记·只有开头】',
        ...data.journal.slice(0, 2).map(row => {
          const text = row.text.replace(/\s+/gu, ' ').trim()
          return `${row.day}：${text.length <= 120 ? text : `${text.slice(0, 120)}…`}`
        }),
        '（日记很长，你只记得开头这些。想起什么就说什么，别照着半句往下编。）'].join('\n'), 3)
  }
  const aims = (data.life.aims ?? []).filter(row => (row.doneAt ?? 0) === 0)
  if (aims.length > 0) {
    push('future.aims', '她自己认下、还没做成的事（life.json aims）',
      ['【你自己认下的、还没做成的事】', ...aims.map(row => `- ${row.text}`),
        '这些不是谁派给你的，是你自己看出来的。凑不动就搁着，但它们还在那儿。'].join('\n'), 3)
  }
  if (data.promises.length > 0) {
    /**
     * **取最近答应的六条，不是最早的六条**（2026-12-13 19:3x）。
     *
     * 原来 `slice(0, 6)` 按落盘顺序取，于是她答应得越多、**最新的越看不到**：
     * 王语嫣实测 8 条，"回屋趁热吃炊饼""抄残卷换三十文"（当天刚答应的）全被切掉，
     * 留给她的反而是十天前那三条同义的"去食摊弄口热的吃"。
     * 她要接的是眼前的话，不是最早那句。
     */
    push('future.promise', '她答应过的事（pledges）',
      ['【你答应过的事】', ...data.promises.slice(-6).map(row => `- ${row.text}`)].join('\n'), 3)
  }
  if (data.lingo.length > 0) {
    push('past.lingo', '两人之间的黑话（lingo.json）',
      ['【你们俩才懂的话】', ...data.lingo.slice(0, 12).map(row => `- 他说「${row.term}」= ${row.means}`)].join('\n'), 3)
  }
  if (data.known.length > 0) {
    push('past.known', '这一带的规矩，她自己撞见过的（worldOf，最多 8 条）',
      ['【这一带的规矩（你自己撞见过的）】', ...data.known.map(row => `- ${row.content}`)].join('\n'), 3)
  }
  if (data.texts.length > 0) {
    push('past.texts', '她翻到过的那几页（texts）',
      ['【你翻到过的那几页 · 只有这些】',
        ...data.texts.slice(0, 6).map(row => `- ${String((row as { line?: string }).line ?? '').slice(0, 80)}`)].join('\n'), 3)
  }
  if (data.skills.length > 0) {
    /**
     * **给她看的得是人话，不是工具名**（2026-12-13 19:3x）。
     *
     * 原来这一栏印的是 `id`（examine:window / act:askPrice）。
     * 老板贴出来的提示词里就是七行英文冒号——她读到的是"我会了 examine:window"，
     * 那不是她会的事，是平台的注册表。`skills.jsonl` 里本来就存了 `name`
     * （"看窗外的白""摸一盏茶凉没凉"），只是没人用它。
     */
    push('past.mastery', '她会了哪些本事（skills）',
      ['【你会了的】', ...data.skills.slice(0, 8).map(row => {
        const named = String((row as { name?: string }).name ?? '').trim()
        const id = String((row as { id?: string }).id ?? '').trim()
        return `- ${named !== '' ? named : id}`
      })].join('\n'), 3)
  }
  if (data.gifts.length > 0) {
    /**
     * **礼物这段一直是空的，因为字段名写错了**（2026-12-13 19:3x）。
     *
     * `gifts.json` 里存的是 `{ at, goods, from, bearer, line }`，没有 `name`。
     * 于是【你收到的东西】永远印出四个空横线——老板早在脉里看见过这一条，
     * 当时记成"礼物空条目"，今晚才对上根：读的是不存在的字段。
     */
    push('now.gifts', '她收到的东西（gifts）',
      ['【你收到的东西】', ...data.gifts.slice(-4).map(row => {
        const gift = row as { goods?: string; from?: string; bearer?: string }
        const what = String(gift.goods ?? '').trim()
        const who = String(gift.from ?? '').trim()
        const bearer = String(gift.bearer ?? '').trim()
        return `- ${what !== '' ? what : '（记不清是什么）'}${who !== '' ? `（${who}给的${bearer !== '' ? `，${bearer}送来` : ''}）` : ''}`
      })].join('\n'), 3)
  }
  /**
   * **只给没读过的。**
   *
   * 2026-12-13 22:0x 老板贴出的提示词里，【有人给你留了话】那三条
   * （"你慢慢洗，水别兑太烫"…）从下午挂到夜里，每轮都在。
   * `readAt` 这个字段一直有，私聊那条路也在用，**只有屋里这条路没看它**。
   * 同一句话挂三个钟头，她就会当成"他一直在说这个"。
   */
  /**
   * **信：路上的不摆出来，回条另外摆。**
   *
   * 2026-12-14 18:1x 三件事一起落地：
   * - **时延**：`deliverAt` 没到 = 还在路上（跟走一趟路一样久），她看不见；
   * - **回合**：`replyTo` 有值 = 这一封是回她上一封的，抬头要说出来；
   * - **回条**：`kind: 'receipt'` 是"你写的话她取走了"，不是她的话，另外摆。
   */
  const arrived = data.letters.filter(row => (row.deliverAt ?? row.at) <= context.now)
  const letterWhen = (at: number): string => {
    const clock = new Date(at)
    const hh = String(clock.getHours()).padStart(2, '0')
    const mm = String(clock.getMinutes()).padStart(2, '0')
    const today = new Date(context.now)
    const isToday = clock.getFullYear() === today.getFullYear()
      && clock.getMonth() === today.getMonth()
      && clock.getDate() === today.getDate()
    return isToday ? `${hh}:${mm}` : `${String(clock.getMonth() + 1)}-${String(clock.getDate())} ${hh}:${mm}`
  }
  const nameOfLetter = (from: string): string => (from === '' || from === 'owner' ? '他' : from)
  const received = arrived.filter(row => (row.kind ?? 'letter') === 'letter')
  const receipts = arrived.filter(row => row.kind === 'receipt')
  const unreadLetters = context.mode === 'room'
    ? received.filter(row => (row.readAt ?? 0) === 0)
    : received
  if (unreadLetters.length > 0) {
    /**
     * **信上得写清是谁写的、什么时候写的。**
     *
     * 2026-12-14 18:0x 查"agent 之间能不能隔空说话"时发现的：
     * 这一段原来只印 `text`，**谁写的、什么时候写的都没有**——
     * 她收到一句"你上回说的那家书铺我去瞧了"，只能从字里猜是谁。
     * 现实里的信不会这样：抬头写着谁，落款写着日子。
     *
     * 末尾那句是实话：**写的人不知道你读没读**——现在的信箱就是这样，
     * 别让她以为对方在等她当场回话。
     */
    const letterLines = unreadLetters.slice(-3).map(row => {
      const item = row as { from?: string; intent?: string; at?: number; text?: string; replyTo?: number }
      const ask = item.intent === 'ask' ? '（这是在问你一件事）' : ''
      /** 回合：这是回她上一封的——抬头要说出来，不然读起来像凭空一句。 */
      const back = item.replyTo === undefined ? '' : '（这是回你上一封的）'
      return `- ${nameOfLetter(item.from ?? '')}，${letterWhen(Number(item.at ?? 0))}：「${String(item.text ?? '').slice(0, 80)}」${ask}${back}`
    })
    push('now.letter', '有人给她留了话（inbox）',
      ['【有人给你留了话】', ...letterLines,
        '（信是隔着日子递到手上的：**写的人不知道你读没读**。想回就写一封回去，不想回就搁着。）'].join('\n'), 3)
  }
  /**
   * **回条：你写出去的话，有人取走了。**
   *
   * 这一条不改她的行动，只改她能不能"等"：
   * 没有它，"她读了我的话没有"永远是个黑洞；有了它，等回音这件小事才成立。
   */
  const freshReceipts = receipts.filter(row => (row.readAt ?? 0) === 0).slice(-3)
  if (freshReceipts.length > 0) {
    push('now.letterReceipt', '她写出去的话被谁取走了（inbox 回条）',
      ['【你写出去的话，有人取走了】',
        ...freshReceipts.map(row => {
          const item = row as { from?: string; at?: number }
          return `- ${nameOfLetter(item.from ?? '')}，${letterWhen(Number(item.at ?? 0))} 取了（回条，不用回）。`
        })].join('\n'), 3)
  }
  /** 屋里的东西见下面 `homePrompt(data.home)` 那一段——只推一次。 */
  const purse = data.purse as { silver?: number; cash?: number } | undefined
  if (purse !== undefined && typeof purse.cash === 'number' && purse.cash > 0) {
    push('now.purse', '钱袋（money.json）', `【身上带着】${String(purse.cash)} 文。`, 3)
  }
  /**
   * **人与人之间的债**（2026-12-16）：她欠谁 / 谁欠她。只说账、不催不评。
   * 没有就空串（`debtPrompt` 空串 → push 自己会跳过）。
   */
  {
    const debtText = debtPrompt(data.debts ?? [], context.name, context.now)
    if (debtText !== '') push('now.debt', '债（world/debts.json，人与人之间的借还）', debtText, 4)
  }

  /**
   * **时钟、天色、窗纸的光。**
   *
   * 这三段以前只在私聊那条路出现；她独处和屋里时其实一样需要——
   * **时间与天色不因为换间屋就变。**
   * 全用现成函数（`clockLineOf` / `skyOf` / `windowLight`），不自己拼。
   */
  push('now.clock', '时钟：几点、农历、睡了几个钟头（clockLineOf）',
    `【现在】\n${clockLineOf(data.life, context.now, 'owner')}`, 4)
  const sky = skyOf(context.now)
  push('now.sky', '天色（节气 + 她身上觉出的凉）', skyPrompt(sky, coldOf(sky.chill, 0.5)), 4)
  /**
   * **今天城里**：节气/天气/市集，按日期算、全城同一句。
   * 不是她一个人的推断——谁说话翻开都是这一条。
   */
  push('now.common', '今天城里（节气/天气/市集，全城同一句）', commonPrompt(commonDayOf(context.now)), 4)
  if (context.mode !== 'room') {
    push('now.light', '窗纸上的光（由太阳赤纬算）',
      lightLine(windowLight(context.now), context.now, false), 4)
  }

  /**
   * **她的样子与衣着**——从 `look.json` 来，跟屋里那张剧照一致。
   *
   * 2026-12-13 18:39，老板："lishishi 的外貌和衣着，你去看看 web 的页面，
   * 里面有她的影像图片，**那就是她**。"
   *
   * 分工（基座 §2.1 上手/在手）：
   * - **常驻**：穿什么、身量、手、嗓音——这些她不用照镜子就知道；
   * - **不给**：脸上的细处（眉形、眼尾）——那要照过镜子才看得见。
   *   以前这段由元 LLM 现编（`appearance`），于是她的脸每轮都可能不一样。
   */
  if (data.look !== undefined) {
    /**
     * **"平常穿的"和"这会儿身上"不是一回事。**
     *
     * 2026-12-13 22:5x 老板贴出的提示词里，同一屏上写着两句：
     *   - 身上穿的：白色的抹胸长裙，外罩一件浅青的薄纱衫（来自 look.json，那是她平常的样子）
     *   - 元 LLM 写的：外衫不在身上，扣子剩一颗没系（来自 body.clothing，那是此刻）
     * 两句都对，摆在一起就像她同时穿着又没穿。
     *
     * 所以拆开：look.json 那行标明是"平常穿的"，当前衣着单列一行，
     * 由 `body.clothing` 给——**她在不在外衫里，是她此刻的事实，不是她的定妆照。**
     */
    const known = [
      data.look['build'] === undefined ? '' : `身量：${data.look['build']}`,
      data.look['attire'] === undefined ? '' : `平常穿的：${data.look['attire']}`,
      data.look['hands'] === undefined ? '' : `手：${data.look['hands']}`,
      data.look['voice'] === undefined ? '' : `说话：${data.look['voice']}`,
    ].filter(row => row !== '')
    const cloth = data.body?.clothing
    if (cloth !== undefined) {
      known.push(`这会儿身上：外衫${cloth.outer === 'off' ? '褪了、搭在一边' : '穿着'}，`
        + `扣子系着 ${String(cloth.buttonsClosed)} 颗（共 ${String(cloth.buttonsTotal)} 颗），`
        + `头发${cloth.hairUp ? '盘着' : '散着'}`)
    }
    if (known.length > 0) {
      push('now.look', '她的样子与衣着（look.json + 此刻的 body.clothing）',
        ['【你自己知道的】', ...known.map(row => `- ${row}`)].join('\n'), 4)
    }
  }

  // ── 4 后段：她此刻的身体与欲望 ──
  /**
   * **他大概指的是哪件事。**
   *
   * 这一段**不给结论**：只把"可能是这件、我有多确定、凭他哪句"摆出来。
   * 问、顺着说、含糊带过——都是她的选择，平台不替她选。
   * 三条线写在段尾：可以赌事，不许赌细节；赌错当场认；不许把不确定说成确定。
   */
  if (context.guess !== undefined && context.guess.what !== '') {
    const g = context.guess
    const level = g.confidence >= 0.7 ? '像是' : g.confidence >= 0.4 ? '可能是' : '也说不准，可能是'
    push('now.guess', '他大概指的是哪件事（officer.guess）',
      [
        '【他大概指的是哪件事】',
        `- ${level}：${g.what}`,
        g.evidence === '' ? '' : `- 凭的是他这句：「${g.evidence}」`,
        '（拿不准就拿不准说。要问一句、要顺着说下去、要含糊带过，都是你的事——'
          + '**但别把猜的说成记得的，也别替他编那件事里的细节**。被说穿了就当场认，别硬撑。）',
      ].filter(line => line !== '').join('\n'), 4)
  }
  if (context.nowBlock !== undefined && context.nowBlock !== '') {
    /**
     * **给它一个自己的标题。**
     *
     * 2026-12-13 21:1x 老板贴出的提示词里，这一段是**裸的正文**：
     * "我还坐着，手空着搁在膝上，指头有点发热……我眼睛落在他脸上，没挪开。"
     * 前面没有【】，直接夹在【你自己知道的】和【你此刻】之间——
     * 读的人（和模型）会把它当成上一段的续句，而它其实是另一件事：
     * 平台那份【你此刻】是清单（身上/心里/怎么看你），这一段是**把它翻成人话**。
     */
    push('now.moment', '此刻：元 LLM 写的（officer.now）',
      `【这会儿身上是这样】\n${context.nowBlock}`, 4)
  }
  /**
   * **她自己此刻的样子**（`selfStateText`：时候、身上、心里、关系几步）。
   *
   * 这一段以前只在私聊有，屋里没有——于是屋里她只剩"身上最清楚的一件"，
   * 而私聊她知道"现在是下午、心里平常、你们已经熟了"。**同一个人不该因为换间屋就少记这些。**
   */
  /**
   * **屋里不再给这一份。**
   *
   * 2026-12-13 21:41，老板贴出的屋里提示词里，这一段只剩一行：
   *   【你此刻】
   *   现在是夜里，21点。
   * ——因为"身上、心里、怎么看他"都交给元 LLM 了，平台只剩时辰。
   * 可时辰在【现在】（`now.clock`）里已经写过一遍，位置在【你人在X的屋】里也写过。
   * **一个标题下面只剩一句重复的话，就是空壳。**
   *
   * 私聊那条还留着（它没有 `now.clock` 那么全的一段）。
   */
  if (context.mode !== 'room') {
    push('now.selfState', '她的此刻（selfStateText：时候/身上/心里/关系）',
      `【你此刻】\n${selfStateText(data.life, context.now, 'owner')}`, 4)
  }
  /** 她此刻想做什么（欲望 × 手边的事）。 */
  push('now.urge', '她此刻想做什么（欲望 × 手边的事）', urgePrompt(data.life, [], context.now), 4)
  /**
   * **倒在地上**（2026-12-14 21:00，会疼的第一步）。
   *
   * 饿/渴撑到 0.96 就倒下，起不来；`act` 只做得了吃、喝，`go_out` 出不了门。
   * 这一段要让她自己知道"我现在动不了"——不然她会照样调工具、被拒，再自己编。
   */
  /**
   * **她听人说过在场的人什么**（2026-12-15 13:44 起；13:58 "声誉"）。
   *
   * 不只是"对面那一个"——**屋里在场的每个人**，只要她当时在场听见过别人说他，
   * 就在各自名字下一行写。这样"被说成的样子"会跟着她进每一场同处：
   * 谁在场，谁就带着别人嘴里的那个她。
   */
  if ((context.gossip ?? []).length > 0) {
    const names = new Set<string>()
    for (const m of context.present) if (m.name !== context.name) names.add(m.name)
    if (context.counterpart !== undefined && context.counterpart.name !== context.name) names.add(context.counterpart.name)
    const blocks: string[] = []
    for (const who of names) {
      const text = gossipPrompt(context.gossip ?? [], context.name, who, context.now)
      if (text === '') continue
      blocks.push(text.replace('【你听人说过她】', `【你听人说过${who}】`))
    }
    push('now.gossip', '她听人说过在场的人什么（world/gossip.ndjson）', blocks.join('\n\n'), 3)
  }
  if (data.life.fall !== undefined) {
    const why = data.life.fall.why === 'hunger' ? '饿' : '渴'
    push('now.fall', '倒下（life.fall，饿/渴到极限）',
      `【你倒下了】${why}得太久，眼前发黑，腿一软就倒在地上——这会儿起不来。`
      + '手抬不动，门也出不去。只能等人来扶，或者先吃口东西、喝口水。', 4)
  }
  /**
   * 屋里有什么（用现成的 `homePrompt`，不自己拼）。
   * **同样只在她自己屋里给**——人在书铺，眼前不是自家的水缸（见 `atHome` 的注释）。
   */
  if (context.atHome !== false) {
    push('now.home', '屋里有什么（home.json）', homePrompt(data.home), 4)
  }
  /**
   * 她今天自己弄成了什么（用现成的 `masteryPrompt`，它吃的是 **trace 行**，不是 skills 表）。
   * 传 `data.trace`：那是她做过的事，"会了"要从"做成过"里长出来。
   *
   * **id 不能叫 `past.mastery`**：上面"她会了哪些本事"（skills 表）已经用了那个 id，
   * 两个段同 id 在提示词里都亮着，切脉却只能看到一个——谁亮的、亮的是什么就分不清了。
   */
  push('now.done', '她今天自己做成的事（trace 里 act_done 的那些）',
    masteryPrompt(data.trace as unknown as Parameters<typeof masteryPrompt>[0], context.now), 4)
  /**
   * **她手边刚做完的一件事**——她读得到自己刚做了什么（`doingOf` 那条读法，见函数注释）。
   * 原来这一段只有界面的"在做啥"读，提示词里没有（2026-12-17 16:42 王语嫣屋里那一轮）。
   */
  push('now.doing', '她手边刚做完的事（trace 里最近一条 act_done）',
    doingPromptLine(data.trace, context.now), 4)
  /**
   * **§49：关于他，她还不知道的。**
   *
   * 只有她自己写进 `about-him.json` 的才有（平台不代写）；空账整段不出。
   * 线头（他提过、还没完的事）只在 quote 和近 7 天 `heard` 原话对得上时出现。
   */
  push('future.aboutHim', '关于他，你还不知道的（about-him.json；§49）',
    aboutHimPrompt(data.aboutHim, data.trace, context.now, context.mode === 'room' || context.mode === 'solo'), 3)
  const body = data.body
  if (body !== undefined) {
    const lines: string[] = []
    if (body.physiology.strength < 0.4) lines.push('腿有点软，站久了要扶一下。')
    if (body.physiology.tremor > 0.3) lines.push('手在抖。')
    if (body.physiology.sweat > 0.4) lines.push('出了一层汗。')
    if (body.hormones.cortisol > 0.5) lines.push('心里绷着一根弦，松不下来。')
    if (lines.length > 0) push('now.felt', '身体察觉（信号 × 注意力，不报数值）', `【身上】\n${lines.join('\n')}`, 4)
  }

  /**
   * **平台约定的那几段**（世界条款、说话要求、发图写法、知识边界）。
   *
   * 它们原来是硬编码，现在在 `context-blocks.json` 里；**两个场景都要有**——
   * 以前私聊有、屋里没有，于是她在屋里会编他站着、会不知道自己能发图。
   */
  /**
   * **§45 世界规则按需加载（试点）**：
   * - `now.world` / `past.knowsRule` 是红线，调用处**不传 facts** → 永远全文常驻；
   * - `past.humanness` / `past.rulesImage` 传这一轮的事实，命中才给全文，没命中返回空串
   *   （`missingOf` 里查得到"这轮没亮"）；摘要由 `past.blocksIndex` 的常驻索引给。
   */
  /**
   * `speaking`：`mode: 'solo'` 是主动那条路（没人刚对她说话，可她在给人写信/开口），
   * 那时候 `heard` 是空串——红队补：这两条也算"要她写回话"，不许把说话的样子丢了。
   */
  const blockFacts = { heard: context.heard, speaking: context.mode === 'solo' }
  push('now.world', '世界地基（世界条款，context-blocks）', blockOf('now.world'), 5)
  push('past.humanness', '说话的样子（平台约定，context-blocks）', blockOf('past.humanness', blockFacts), 5)
  push('past.rulesImage', '发图写法（平台约定，context-blocks）', blockOf('past.rulesImage', blockFacts), 5)
  push('past.knowsRule', '"我知道"的边界（平台约定，context-blocks）', blockOf('past.knowsRule'), 5)
  push('past.blocksIndex', '写法提要（context-blocks 每块一行摘要）', blockIndexText(), 5)

  // ── 5 结尾：刚才与场合 ──
  /**
   * **屋里不再重复一遍"刚才这几句"。**
   *
   * 2026-12-13 22:0x 老板贴出的屋里提示词里，她的 20:55 / 21:10 / 21:39 三句
   * 出现在**两处**：这里一次、【这屋里刚才】又一次（那边还带着他说的话和时间）。
   * 同一段话摆两遍，等于让她读两遍自己的台词——第二遍就开始"修正"第一遍。
   *
   * 屋里那边已经有现场记录（双方、带钟点、按发生顺序），这一段就多余。
   * 私聊没有现场记录，仍然要有。
   */
  const talk = context.mode === 'room'
    ? []
    : data.trace.filter(row => row.kind === 'speak').slice(-6)
  if (talk.length > 0) {
    push('now.talk', '刚才这几句（trace 原话）',
      ['【刚才这几句】', ...talk.map(row => {
        const who = String((row.payload as { who?: string } | undefined)?.who ?? '')
        /**
         * **不截断。**
         *
         * 老板 2026-12-13 21:21："不要截断啊。"
         *
         * 原来切 80 字，实测后果是"谁要你能……"后面没了、"真要挑……我挑个坐屋里看"断在半句——
         * 她读到的是一句被人掐断的话，接下去只能猜。**半句比整句更容易招编。**
         */
        return `${who === 'owner' ? '他' : who === '' ? '你' : who}：${row.summary}`
      })].join('\n'), 5)
  }

  return parts.sort((left, right) => left.order - right.order)
}

/** 把段拼成提示词（段间空一行）。 */
export const selfText = (parts: readonly SelfPart[]): string =>
  parts.map(part => part.text).join('\n\n')
