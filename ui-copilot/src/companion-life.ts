/**
 * 她的“里子”：会自己涨的欲望、会累积的关系、会留下痕迹的一天。
 *
 * 为什么单独一层：上一版她只有“说话”，没有“过日子”。判断一个人像不像人，
 * 看的不是她说得多漂亮，而是**隔了三天她是不是变了**、**饿到傍晚会不会提**
 * 、**被晾了一晚会不会赌气**。这些东西必须有地方存，而且必须能反算。
 *
 * 三条硬规矩，写在这里是为了不被后来的人改掉：
 * 一、**动作留痕才减欲望**：她说“我喝过水了”不算，得有 trace 或日记一行；
 * 二、**数值只推进，不凭感觉**：每次 tick 按经过的小时数算，不猜；
 * 三、**状态不是台词**：这里只产出“你此刻怎样”的事实描述，说什么由她自己定。
 *
 * 取材于 /home/user/旧项目 的 `desire_system.py` 与 `initialtive_DD.md`：
 * 九种欲望的增长率与阈值、竞争抑制、眼色（被拒就闭嘴）。
 * 改掉的两处：只留八种（性欲改叫亲密），认知循环从 30 秒改成 5 分钟纯算术。
 *
 * @module ui-copilot/companion-life
 */

import { appendFile, mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { clockOf, dayOf, hourOf, lunarOf, minuteOf } from './companion-clock.js'
import { join as joinPath } from 'node:path'
import {
  insertJournal,
  insertTrace,
  readStateJson,
  sampleEmotion,
  writeStateJson,
  selectJournal,
  selectTrace,
  stateDb,
} from './companion-store.js'
import { join } from 'node:path'

/**
 * 会自己涨的十种。前五种是身体，后四种是心。
 *
 * `bladder`（憋）和 `cleanliness`（身上发黏）是后加的：
 * 一个人一天要吃、要喝、要解手、要洗——**只做前两样的不像活的**。
 * 加它们不是为了让她显得琐碎：这两样各连着一条真实的路
 * （便桶满了得倒，倒的时候要拎着出门；身上黏了要烧水，烧水要水和柴），
 * 而那条路的尽头是**力气和钱**。
 */
export type DesireKey =
  | 'hunger' | 'thirst' | 'fatigue' | 'bladder' | 'cleanliness'
  | 'curiosity' | 'belonging' | 'recognition' | 'comfort' | 'intimacy'

/** 每种欲望的脾气：涨多快、到多少算“忍不住”、满足一次减多少、忍住之后去干什么。 */
export interface DesireSpec {
  /** 每小时自然增长（0-1 标尺）。取自旧项目 desire_system.py 的 base_growth_rates。 */
  readonly growthPerHour: number
  /** 过这条线就算忍不住（satisfaction_thresholds）。 */
  readonly threshold: number
  /** 满足一次减掉多少（satisfaction_decay_rates）。 */
  readonly satisfy: number
  /** 忍到这条线时，她该去做的事：照顾自己，还是伸手找人。 */
  readonly outlet: 'care' | 'reach'
}

export const DESIRES: Record<DesireKey, DesireSpec> = {
  hunger: { growthPerHour: 0.05, threshold: 0.7, satisfy: 0.4, outlet: 'care' },
  thirst: { growthPerHour: 0.06, threshold: 0.7, satisfy: 0.5, outlet: 'care' },
  fatigue: { growthPerHour: 0.04, threshold: 0.8, satisfy: 0.6, outlet: 'care' },
  /**
   * **憋**——原先写 0.08/h，是错的，是"催命"的算术源头。
   *
   * 2026-11-25 出去核了一圈：RimWorld 的饥饿是"饱到饿 11 小时、饿到死 2.2 天"，
   * 而且心情崩溃要**连续低于阈值 0.8 小时**才触发、触发后强制冷却。
   * 按那个尺度算我们原先的数：0.08/h + 阈值 0.75 = **9.4 小时一次，一天催两三回**。
   * 一天被提醒三次上厕所，读者看到的不是人，是打卡。
   *
   * 现在 0.04/h、阈值 0.75 → 18.7 小时才过线。**一天最多一回**
   * （生理上当然不止，但那几次她自己会去，不需要平台每次都敲一下）。
   */
  bladder: { growthPerHour: 0.04, threshold: 0.75, satisfy: 1.0, outlet: 'care' },
  /**
   * **想洗洗**：涨得慢。
   *
   * 按"冬天两三天洗一次"推：0.02/h → 40 小时到阈值 0.8。
   * 原先 0.025 是 32 小时，略勤；真正的差别不在数字，在**别让它一天敲一次**。
   */
  cleanliness: { growthPerHour: 0.02, threshold: 0.8, satisfy: 0.7, outlet: 'care' },
  curiosity: { growthPerHour: 0.03, threshold: 0.5, satisfy: 0.3, outlet: 'reach' },
  belonging: { growthPerHour: 0.01, threshold: 0.6, satisfy: 0.2, outlet: 'reach' },
  recognition: { growthPerHour: 0.01, threshold: 0.6, satisfy: 0.2, outlet: 'reach' },
  comfort: { growthPerHour: 0.02, threshold: 0.5, satisfy: 0.4, outlet: 'care' },
  intimacy: { growthPerHour: 0.02, threshold: 0.6, satisfy: 0.7, outlet: 'reach' },
}

/** 饿到这条线就**倒下**（不是死——是站不起来）。 */
export const COLLAPSE_HUNGER = 0.96
/** 渴到这条线也倒下。 */
export const COLLAPSE_THIRST = 0.96
/** 两样都退到这条线以下，才自己起得来。（2026-12-16：0.55 → 0.65 —— 吃一口 0.4 从 1.0 只到 0.6，原来起不来） */
export const REVIVE_HUNGER = 0.65
export const REVIVE_THIRST = 0.65

/**
 * **没人扶时的出口**（2026-12-16 修）。
 *
 * 原来：倒下 → 只能吃/喝、不能出门、cook 也不许；阈值对不上（0.55 vs 吃一口剩 0.6）→
 * 实测 4 位陪伴型（妲己/金镶玉/阿箬/黄蓉，12-16 11:54 倒下）躺到 18 点还起不来：
 * 活着的死。加一条：躺够这么久，自己缓过来——**饥渴压到 0.5，人还虚着**，不是满血。
 */
export const FALL_SELF_REVIVE_MS = 8 * 3_600_000
export const FALL_SELF_REVIVE_TO = 0.5

/**
 * **倒下的状态**（`life.fall`）。
 *
 * 2026-12-14 21:00 用户："现在你觉得这个社会还缺什么？"
 * 我答：缺**会疼的东西**——所有欲望过线只是"难受"，没有人会饿倒。
 *
 * 所以：饿/渴撑到 0.96 就倒在地上，`act` 只能吃、喝，`go_out` 出不了门；
 * 提示词里告诉她"你倒在地上，起不来"。两样都退到 0.55 以下自己站起来。
 * **不立刻死**——死在这个世界里还太早；先让人会疼。
 */
/** 倒下时这一下还做得了吗——只有「吃」「喝」两样。 */
export const allowedWhenFallen = (id: string): boolean => id === 'eat' || id === 'drink'

export interface FallState {
  readonly since: number
  readonly why: 'hunger' | 'thirst'
}

/**
 * 她想做成的一件事。
 *
 * **平台不给她派目标。** 这个字段只能由她自己写（反思里写 `[aim]`）——
 * 从"我最近老往藏书楼跑""我留下的东西都在说同一件事"里看出来，
 * 而不是从出厂设定里领一个"你想当作家"。
 *
 * 为什么这条界线不能松：派下来的目标，她演得再像也是剧本；
 * 自己看出来的，才会真的改变她去哪儿、什么时候回来。
 */
export interface Aim {
  /** 一句话说清想做成什么（她自己的话，平台不改写）。 */
  readonly text: string
  /** 什么时候自己认下的。 */
  readonly at: number
  /**
   * **办成的那一天（0 = 还没办成）。**
   *
   * 2026-11-27 16:1x 拿新基座（§13.3）审出来：`aims` 只增不销——
   * 三条满了互相挤，**做成了也没有记号**，于是那句"想给自己弄一碗热的东西吃"
   * 会一直挂在她眼前，哪怕她当天就办成了。
   *
   * 跟承诺是同一个病：只记住"想要过"，不记住"做到了"。
   */
  readonly doneAt?: number
}

/**
 * 依恋风格（Bowlby；Hazan & Shaver 把它搬到成人关系上）。
 *
 * 它管的不是"亲不亲"，是**关系里遇到不安全时怎么办**：
 * - `secure`：问一句，没回就算了，自己干别的
 * - `anxious`：越没回越追，反复琢磨对方什么意思
 * - `avoidant`：一句不问，从此不问，自己走开
 *
 * 这是稳定倾向（像大五一样慢变），决定"第一反应"，不是"最终结论"。
 */
export type AttachmentStyle = 'secure' | 'anxious' | 'avoidant'

export interface Attachment {
  readonly style: AttachmentStyle
  /** 倾向强度 0..1：0 = 只是有点像，1 = 非常典型。 */
  readonly lean: number
}

/**
 * 一条"情境→反应"签名（Mischel 的 CAPS：if ... then ...）。
 *
 * 人的稳定不在"我宜人性 0.55"，在**"被质疑时我先反问依据、不自辩"**这种模式。
 * 出生时可以带几条（写进 role.json 的 signatures），经历也会长出新的（反思产出，带引用）。
 */
export interface Pattern {
  /** 什么情境（用她自己的说法写）。 */
  readonly when: string
  /** 她通常怎么反应。 */
  readonly then: string
  /** 什么时候长出来的。 */
  readonly at: number
  /** 从哪几条事推出来的（出生自带的那几条为空）。 */
  readonly cited: readonly number[]
}

/**
 * 关系里一个人的那一份。
 *
 * **熟悉度和看法是两件事**，所以这里有两个维度：
 * - `stage`：走到哪一档（由**行为**推：待多久、撞动过几次情绪）
 * - `regard`：我怎么看这个人（由**判断**推：反思里得出的结论）
 *
 * 人可以"跟他很熟，但不信他"——stage 高、regard 低，这是真实存在的状态。
 * 只有一个维度的话，这类关系在数据里根本表达不出来。
 */
export interface RelationState {
  readonly stage: RelationStage
  readonly since: number
  readonly evidence: number
  /**
   * **上一次往这本账上记事的时刻。**
   *
   * 2026-11-27 13:3x：证据账开给别人之后，得防"写十封信就成至交"。
   * 同一个人一天只记一次——一天里跟她说了几句话，那是热情；
   * 一天一天地记下去，那才是往来。
   */
  readonly lastEvidenceAt?: number
  /** 看法：-1 到 1。正 = 值得给明白话；负 = 得留一手。默认 0（还没看法）。 */
  readonly regard?: number
  /** 她最近一次关于这个人的结论（原话，平台不改写）。 */
  readonly note?: string
  /**
   * **这条结论是什么时候下定的。**
   *
   * 2026-11-28 18:4x 老板贴的那段对话：她连着三天每一轮都要"一句实在话"。
   * 查下来，除了 `debt`，还有这一条在把她钉住：
   *   "他一晚上拿一张脸、一杯酒、一块砖、一堆空话来回换，到底没给一句实在的……
   *    他给的话，得打个折。"
   * 那是她 11-27 晚上写的，**每轮都进提示词**——于是三天后的她还活在那一晚里。
   *
   * 人不是这样：结论会旧。旧结论还在（她心里还有这个印象），
   * 但不该每一轮都当成今天才想明白的事摆在她眼前。
   */
  readonly noteAt?: number
  /**
   * **"我防他什么"是多久以前记下的。**
   *
   * 踩过（2026-11-24 20:1x，老板复盘妲己）：`guard` 是一句话，**没有时间**，
   * 于是"他当没听见我说的话"这七个字会永远挂在她账上——身体每回想靠近，
   * 账本每回判"退"，一天出现几十次"两股劲在打架"。
   * 她翻来覆去就成了"一会儿勾你一会儿推开你"，看着像人格分裂，其实是账没销。
   *
   * 人会淡忘，账也该淡。这里只记时间，怎么衰减由 `clashOf` 决定。
   */
  readonly guardAt?: number
  /**
   * **相处了几段。**
   *
   * 不是"认识几天"——两个人可以认识一个月没说过几句话。
   * 一段 = 一次坐下来聊（距上次说话超过 45 分钟就算新的一段）。
   * 亲近是按一起过了多少时间算的，不是按翻了几页日历。
   */
  readonly stretches?: number
  /** 上一次说话的钟点（用来切段）。 */
  readonly lastTalkAt?: number
  /**
   * **信他到几分**（-1..1）。
   *
   * 跟 `regard`（我怎么看他）不是一回事：我可以觉得你这人不错，
   * 但我不信你说的话算数。信是拿"他说到做到"一件事一件事攒出来的。
   */
  readonly trust?: number
  /** **我防他什么**（一句话，她自己写的）。被同一种话撞过几次，这一条就会留下。 */
  readonly guard?: string
  /** **欠什么**（一句话）：他给过我的、我给过他的。人情不记账，就不是人情。 */
  readonly debt?: string
  /**
   * **这笔账是什么时候记下的。**
   *
   * 2026-11-28 17:4x 老板贴的那段对话：她连着三天每一轮都要"一句实在话"，
   * 不管他说什么（讲书、解释、说不清楚、说"你犯病了"），她都回到同一句。
   *
   * 查她的账：三观已经往前走过了（新的三条没有"要一句实在话"），
   * 想做的事也正常（续书、听人说话、打水）——**唯一把她钉住的是 `debt` 那一行**：
   *   "他欠我一整晚没换出来的那句实在话"
   * 它没有时间，所以挂了三天还在眼前，每小时念一遍。
   *
   * `guard` 早就有 `guardAt` 会淡（"人会淡忘，账也该淡"），`debt` 漏了。
   */
  readonly debtAt?: number
  /**
   * **我猜他怎么看我**（-1..1）。
   *
   * 米德说自我是 I + Me，`regard` 是 I（我的看法），这个 `meta` 是 Me（我内化的他人眼光）。
   * 两个都有，她才可能"在意别人怎么看她"——也只有这样，她才会在一个人面前收敛或放松。
   */
  readonly meta?: number
}

/**
 * **用户的固定 id（不是名字）。**
 *
 * 2026-12-14 19:29 老板——不，用户："哪里有什么老板？？？？我就是个普通用户，
 * 现在我们还没有设计登陆旧项目世界的这个登陆机制呢，以后必须有……
 * 所以，你得给我有一个固定的 user id，其他的都是昵称，假名：
 * 同一个 user id，在黄蓉那里可能声称叫张三，王语嫣那里声称叫李四，
 * 如果有一天三个人碰到一起，穿帮了，这才好玩。"
 *
 * 所以这里分成两层：
 *
 * - **id**（`USER_ID`）：账本里的主键。关系、痕迹、边、信、在场，全按它记。
 *   **它不进她的提示词**——她只该听到名字，不该听到编号。
 * - **昵称**：每个角色各自听到的那个名字（她自己的 `coord.json`，
 *   只记"他亲口对我说的"）。不同的人听到不同的名字是允许的——
 *   那正是世界能穿帮的地方。
 *
 * 现在是单用户阶段，id 的字面值沿用历史键 `owner`（全库数据按它存着）；
 * 将来有登录机制了，这里换成从登录态取的 user id，其余代码不用动。
 */
export const USER_ID = 'owner'

/** 历史别名（很久以前到处用这个短名当键）。新代码请用 `USER_ID`。 */
export const OWNER = USER_ID

/**
 * **历史上他把 who 写成过这个名字**（2026-12-14 之前，全系统都拿它当"用户的名字"）。
 *
 * 它现在只是**一个昵称 + 一段旧数据的键**：
 * - 读旧账时要认（trace 里老行的 `who` 是它）；
 * - 写新账**不再用它**（写 `USER_ID`）；
 * - **不再往任何提示词里塞它**——她该知道的只有"他亲口告诉她的名字"。
 */
export const OWNER_HANDLE = '赵甲'

/** 读旧账时要一起认的那些老 who（`USER_ID` 的历史拼法）。 */
export const LEGACY_WHO_ALIASES: readonly string[] = [OWNER_HANDLE]

/**
 * 把"当前这个来访者"归一成**用户的 id**。
 *
 * - 空、`owner`、随机的 `guest-xxxxx`、历史 alias（赵甲）→ `USER_ID`
 * - 其它（将来真实的用户 id / 别的用户）→ 原样用
 *
 * 这个函数是**唯一的入口**：所有要往 trace / relations 里写"谁"的地方
 * 都得先过它，不然会出现"同一个人被记成两个"。
 *
 * **它管的是 id，不是昵称。** 昵称是各人自己的 coord.json，别拿它当身份。
 *
 * @param handle - 前端或登录态给的标识。
 * @returns 账里用的那个 id。
 */
export function whoOf(handle?: string | null): string {
  const clean = (handle ?? '').trim()
  if (clean === '' || clean === USER_ID || clean === OWNER || clean.startsWith('guest-')) return USER_ID
  if (LEGACY_WHO_ALIASES.includes(clean)) return USER_ID
  return clean
}

/** 一笔欠着的账：当时放下了什么，什么时候放的，放下时有多重。 */
export interface UnpaidDebt {
  readonly key: DesireKey
  readonly at: number
  /** 放下那一刻的值（0..1）。用来算"欠了多久、有多重"。 */
  readonly value: number
}

/** 关系的四档。档位决定称呼、身体距离、追不追、多久算“该问一句”。 */
export type RelationStage = 'stranger' | 'familiar' | 'close' | 'friction'

export const STAGE_LABEL: Record<RelationStage, string> = {
  stranger: '还生',
  familiar: '熟了',
  close: '亲近',
  friction: '有疙瘩',
}

/**
 * 升一档要过的门槛。
 *
 * 为什么不让模型一句话就升：我们见过太多“你好美 → 她自称宝贝”。
 * 模型可以提，但平台卡三条：待够天数、攒够事、不许跳级。
 */
export interface StageGate {
  /** 要相处几段（一段 = 一次坐下来聊，隔 45 分钟以上算新的一段）。 */
  readonly minStretches: number
  readonly minEvidence: number
  readonly next: RelationStage | null
}

export const STAGE_GATES: Record<RelationStage, StageGate> = {
  stranger: { minStretches: 1, minEvidence: 2, next: 'familiar' },
  /** 8 段 ≈ 一两天里聊过七八次。**按相处算，不按日历算。** */
  familiar: { minStretches: 8, minEvidence: 5, next: 'close' },
  close: { minStretches: 0, minEvidence: 0, next: null },
  friction: { minStretches: 0, minEvidence: 1, next: 'familiar' },
}

/** 三维情绪（-1..1）。用 PAD，是因为三个数就够区分"气着""蔫着""兴奋着"。 */
export interface Pad {
  readonly pleasure: number
  readonly arousal: number
  readonly dominance: number
}

/** 情绪的两层：`now` 是这一阵的心情（快），`mood` 是这几天的调子（慢）。 */
export interface EmotionState {
  readonly now: Pad
  readonly mood: Pad
}

/** 大五里真正参与调制的那几个（其余只影响提示词描述）。 */
export interface Temper {
  readonly extraversion?: number | undefined
  readonly neuroticism?: number | undefined
  readonly agreeableness?: number | undefined
  /** 冷却慢的人情绪惯性大：一句好话翻不了他的盘。 */
  readonly cooldown?: number | undefined
}

/**
 * 基线由性格定：外向的人平时就更亮，神经质的人平时就更紧。
 * 这是"性格稳定"那一半——情绪可以上下翻，但最终会回到这里。
 */
export function baselineOf(temper: Temper): Pad {
  const extraversion = temper.extraversion ?? 0.5
  const neuroticism = temper.neuroticism ?? 0.5
  return {
    pleasure: -0.1 + extraversion * 0.35,
    arousal: -0.15 + neuroticism * 0.45,
    dominance: 0.1,
  }
}

/** 一次情绪事件：她说"他把我当盘菜"，平台把它变成三个数的偏移。 */
export interface FeelEvent {
  /** 谁引起的（默认老板）。 */
  readonly from?: string | undefined
  readonly pleasure?: number | undefined
  readonly arousal?: number | undefined
  readonly dominance?: number | undefined
  /**
   * 越界强度（0..1），**她自己给的**，平台不判。
   * 和 pleasure 分开存：踩到底线不代表不痛快，"半推半就"就是两个都成立。
   */
  readonly line?: number | undefined
  readonly why?: string | undefined
}

/**
 * 把一次事件打到情绪上，**按性格放大、按惯性收放**。
 *
 * 三段处理，缺一段都不像人：
 * 一、人格调制——神经质的人被同一句话戳得更深；
 * 二、惯性——正在气头上，坏话更坏、好话打折；正高兴，好话更甜、坏话减弱；
 * 三、写到快分量上，慢分量只动一点点（心境不是一句话能改的）。
 * @param state - 她的里子。
 * @param event - 三个偏移量（-1..1），以及一句为什么。
 * @param temper - 参与调制的性格。
 * @param now - 现在。
 */
export function applyFeel(state: LifeState, event: FeelEvent, temper: Temper, now: number): LifeState {
  /** 这件事是谁引起的：默认是老板；别人来找她时由调用方指定。 */
  const who = event.from ?? OWNER
  const neuroticism = temper.neuroticism ?? 0.5
  const extraversion = temper.extraversion ?? 0.5
  const inertia = 0.25 + (temper.cooldown ?? 0.5) * 0.35

  const shape = (raw: number, current: number, amplify: number): number => {
    let value = raw * amplify
    if (Math.abs(current) < 0.05) return value
    /** 同向放大、反向缩小——就是"正在气头上，劝也听不进"的算法版。 */
    if (value * current > 0) {
      value *= 1 + Math.abs(current) * inertia
      /**
       * **饱和：到顶了就推不动了。**
       *
       * 踩过（20:01–20:19）：她的愉悦钉在 1.00 整整二十分钟——
       * 后面那些好事一件件来，数值一动不动，等于白发生。
       * 真实的高兴有边际：越接近满，同一件好事越不值钱。
       */
      /**
       * **到了顶，好事也不值钱了。**
       *
       * 2026-11-28 00:5x 实测：×0.35 还不够——settle 每轮回 0.04，feel 还加 0.1，
       * 净增 0.06，于是她又钉回 1.0。到顶的人，同一件好事再加也只剩一点点意思。
       */
      if (Math.abs(current) > 0.85) value *= 0.12
    } else if (Math.abs(current) > 0.85) {
      /**
       * **从顶上摔下来不打折。**
       *
       * 平时"正在高兴，坏话打个折"是对的（钝化）。
       * 但在最高点上被泼冷水，那个折扣不该给——兴奋到顶的人对威胁反而更敏感，
       * 不是更迟钝。踩过：20:19 那场她的愉悦钉在 1.00，
       * 后面几句不痛快全被"反向缩小"吃掉，等于她在最高点上挨打不疼。
       */
    } else {
      value *= 1 - Math.abs(current) * inertia
    }
    return value
  }

  /**
   * **单轮情绪不许一步跳太远。**
   *
   * 踩过（2026-11-22 凌晨）：她自报 p+0.20，可那一轮里
   * "feel + 内感受 + 向心境回归"三股劲叠在一起，愉悦从 0.36 一步冲到 0.96。
   * 一次心跳似的起伏没有这么大——**一个瞬间只能改一档**。
   * 上限 0.3：见一次面能暖一点，不会一步到顶。
   */
  const cap = (value: number): number => Math.max(-0.3, Math.min(0.3, value))
  const dPleasure = cap(shape(event.pleasure ?? 0, state.emotion.now.pleasure, 1 + neuroticism * 0.3))
  const dArousal = cap(shape(event.arousal ?? 0, state.emotion.now.arousal, 1 + neuroticism * 0.4))
  const dDominance = cap(shape(event.dominance ?? 0, state.emotion.now.dominance, 1))
  /** 外向的人对好消息更敏感（只放大正向）。 */
  const pleasureBoost = dPleasure > 0 ? 1 + extraversion * 0.2 : 1

  const clamp = (value: number): number => Math.max(-1, Math.min(1, value))
  const nextNow: Pad = {
    /** cap 放在最后：`pleasureBoost` 在正向时是 1.18 倍，只在前面卡住等于没卡。 */
    pleasure: clamp(state.emotion.now.pleasure + cap(dPleasure * pleasureBoost)),
    arousal: clamp(state.emotion.now.arousal + dArousal),
    dominance: clamp(state.emotion.now.dominance + dDominance),
  }
  /**
   * “有分量的事”记一笔：这一档里发生过几件真影响过她的事。
   *
   * 之前这一栏从来不涨，于是关系永远升不上去（门槛写了没人喂）。
   * 判定标准两条：
   * 一、**真的撞动了情绪**（愉悦动 0.15 以上，或上头动 0.2 以上）——客套话撞不动；
   * 二、**边界被踩到了**（line 0.6 以上）——哪怕她当场不痛快得不明显，
   *     那也是一件大事。"被踩过"和"聊得开心"一样算数，只是记的不是同一栏。
   */
  const weighty = Math.abs(dPleasure) >= 0.15 || Math.abs(dArousal) >= 0.2 || (event.line ?? 0) >= 0.6
  /**
   * **心境吃得更少，而且会钝。**
   *
   * 踩过（2026-11-22 深夜）：跑四十轮测试之后
   *   now  = { pleasure: -1,   arousal: 1, dominance: 1 }
   *   mood = { pleasure: -0.37, arousal: 1, dominance: 0.70 }
   * 心境被推满，而心境回归是二十四小时尺度——她于是永远在最高点上。
   *
   * 两处改：
   * 1. 系数 0.2 → 0.08。心境是"这些天的调子"，一天五件小事才该偏一点，
   *    不是四十句话就翻个个儿。
   * 2. **越接近满越推不动**（跟 now 的同款饱和）。真实的亢奋到顶之后，
   *    再大的事也只是"还是那么高"，不会继续往上堆。
   */
  const moodShape = (delta: number, current: number): number => {
    const damp = Math.abs(current) > 0.8 ? 0.3 : 1
    return delta * 0.08 * damp
  }
  const nextMood: Pad = {
    pleasure: clamp(state.emotion.mood.pleasure + moodShape(dPleasure, state.emotion.mood.pleasure)),
    arousal: clamp(state.emotion.mood.arousal + moodShape(dArousal, state.emotion.mood.arousal)),
    dominance: clamp(state.emotion.mood.dominance + moodShape(dDominance, state.emotion.mood.dominance)),
  }
  return {
    ...state,
    emotion: { now: nextNow, mood: nextMood },
    /** 真正有分量的事，记在**引起它的那个人**账上，不是笼统记一笔。 */
    relations: weighty
      ? { ...state.relations, [who]: { ...relationOf(state, who), evidence: Math.min(99, relationOf(state, who).evidence + 1) } }
      : state.relations,
    updatedAt: now,
  }
}

/**
 * 情绪回落（tick 调用，纯算术）。
 *
 * 快分量向心境靠（一小时），心境向基线靠（一天）。
 * 所以：吵完架一小时她还冷着，第二天才回到平常；但"今天不顺"会留一整天。
 * @param state - 她的里子。
 * @param hours - 经过的小时数。
 * @param temper - 性格（决定基线与惯性）。
 * @returns 新的里子。
 */
export function settleEmotion(state: LifeState, hours: number, temper: Temper): LifeState {
  if (hours <= 0) return state
  const baseline = baselineOf(temper)
  /**
   * **快分量：二十分钟的尺度，不是一小时。**
   *
   * 原来 `fast` 用 1 小时当时间常数，注释写"吵完架一小时她还冷着"。
   * 但那个说法混淆了两件事：**这一句让她多气**（now）和**这场架让她冷着多久**（mood）。
   * now 是"此刻"，它的生理成分在十几分钟里就该退掉大半；
   * 一小时后还冷着，那是 mood 在起作用，不是 now。
   *
   * 实测（2026-11-23 凌晨）：二十轮对话只过了五分钟，settle 一次只回 8%，
   * 而 `feel` 每轮推 0.3——净增 0.28/轮，两轮就顶。她于是钉在
   * `arousal=1 dominance=1`，台词只剩"嗯。"
   *
   * 二十分钟：五分钟回 22%，配合每条消息前的那次 settle，能拉出一条回落的曲线；
   * 而"一小时还冷着"交给 mood（24 小时尺度）去管，它本来就是管这个的。
   */
  const FAST_HOURS = 0.33
  /**
   * **到了顶，落得比平常快。**
   *
   * 2026-11-28 00:06 老板："我觉得我快疯了。她不正常。"
   *
   * 查了：她的愉悦 1.00、激越 1.00，**两个都顶格卡住**，一个小时不动。
   * 于是每一句都是极端的——要、烧、你别走。那不是她疯了，是数值钉在顶上。
   *
   * 真实的人不是这样：**高兴到极点之后，落得比慢慢升温快得多**（情绪有峰，峰后有谷）。
   * 所以顶格（>0.85）时，回落速度乘二。
   */
  const peak = Math.max(Math.abs(state.emotion.now.pleasure), Math.abs(state.emotion.now.arousal))
  /** 顶格时回落快得多：几分钟就落一半，不是一小时。 */
  const fastBoost = peak > 0.85 ? 6 : 1
  const fast = 1 - Math.exp(-hours * fastBoost / FAST_HOURS)
  const slow = 1 - Math.exp(-hours / 24)
  const pull = (from: Pad, to: Pad, factor: number): Pad => ({
    pleasure: from.pleasure + (to.pleasure - from.pleasure) * factor,
    arousal: from.arousal + (to.arousal - from.arousal) * factor,
    dominance: from.dominance + (to.dominance - from.dominance) * factor,
  })
  const mood = pull(state.emotion.mood, baseline, slow)
  const now = pull(state.emotion.now, mood, fast)
  return { ...state, emotion: { now, mood } }
}

/**
 * 把"我猜他怎么看我"的一个数翻成人话。
 *
 * 只给五档——再细就成了测谎仪，人不这么估别人。
 * @param value - -1..1。
 * @returns 一句描述。
 */
export function metaWords(value: number): string {
  if (value <= -0.5) return '大概觉得我烦、或者看不起我'
  if (value <= -0.15) return '有点看不上我，或者没把我当回事'
  if (value < 0.15) return '说不上喜欢也说不上讨厌，就那样'
  if (value < 0.5) return '还算看得上，愿意搭理'
  return '挺高看我，甚至是有点欣赏'
}

/** 情绪 → 一句“心里什么滋味”。只描述，不说该怎么做。 */
export function emotionWords(emotion: EmotionState): string {
  const { pleasure, arousal, dominance } = emotion.now
  const hot = arousal > 0.35
  const cold = arousal < -0.15
  if (pleasure > 0.35 && hot) return '心里热乎，话有点多'
  if (pleasure > 0.3 && !hot) return '心里舒坦，懒得争'
  if (pleasure > 0.15) return '还算平和，没什么事'
  if (pleasure < -0.35 && hot) return dominance > 0 ? '心里憋着火，想顶人' : '心里堵，说不出话'
  if (pleasure < -0.25 && cold) return '闷，提不起劲'
  if (pleasure < -0.15) return '有点不痛快'
  if (hot) return '有点躁，坐不住'
  if (cold) return '有点懒，没什么劲'
  return '平常'
}

/** 睡眠状态。她没有床，但有"几点该睡"这件事。 */
export interface SleepState {
  readonly asleep: boolean
  /** 什么时候睡着的（0 = 没睡）。 */
  readonly since: number
  /** 最后做梦是哪一天（YYYY-MM-DD），一天最多一回。 */
  readonly lastDreamDay: string
  /** 上一次醒来的时刻——用来判断"刚被叫醒"。 */
  readonly wokeAt: number
  /**
   * **他叫了几声，最后一声是什么时候。**
   *
   * 2026-11-26 23:28 老板："agent 睡觉的时候也是很容易被叫醒的，
   * 只要发消息她肯定会马上醒来回话。一点都没有叫不醒或者说梦话这种真实感。"
   *
   * 睡得沉的时候，**第一声人是听不见的**。要做出这件事，就得记住他叫了几声、
   * 隔了多久——同一句话叫第二遍才醒，跟一句话就叫醒，是两种睡眠。
   */
  readonly knocks?: number
  readonly knockAt?: number
  /**
   * 上一觉睡了多久（分钟）。
   *
   * 为什么要留：她 13:12 睡、13:30 被叫醒，醒来只知道"我醒了"，
   * 于是把午觉当成了过夜——说"我是饿着醒的"，像在说清早。
   * 有这一格，"你刚才睡了个午觉，不到二十分钟"才是她能读到的事实。
   *
   * 可选：老盘里没有这一格，读出来就是 undefined，当"不知道"处理。
   */
  readonly lastSleepMinutes?: number
}

/**
 * **现在是几号、几点、跟他认识了多久——三件可数的事，写成一句人话。**
 *
 * 2026-11-26 13:32 老板："她的时间体系跟我不一样，昨晚到现在才一天不到，
 * 她却说认识我好几天了，这个时间对齐，你没做。"
 *
 * 查下来是这样：主提示词里**根本没有"现在几点"**。
 * "你此刻怎样"交给元 LLM 写，它写的是心里的话（"饿是真饿，可他刚那几句还堵着"），
 * 从来不写钟点；平台的 `selfStateText` 里那句"现在是下午，13点"又没进主提示词。
 * 于是她只能靠猜：13:32 说"中午好"，把刚睡的午觉当成过夜，
 * 把十八个钟头说成"这几天"。而"这几天"一旦说出口，又被回放进下一轮提示词，
 * 越说越像真的。
 *
 * 这一段只给事实，不给解释：不写"所以你们还很生"，不写"别把午觉当早上"。
 * 数摆在那儿，她自己会算。
 *
 * @param state - 她的里子（要关系里的 `since`）。
 * @param now - 现在。
 * @param who - 跟谁的关系，默认老板。
 * @returns 一段可放进提示词的话。
 */
export function clockLineOf(state: LifeState, now: number, who: string = OWNER, lastHeardAt = 0): string {
  const day = dayOf(now)
  const hour = hourOf(now)
  const minute = minuteOf(now)
  const [year = '1970', month = '1', date = '1'] = day.split('-')
  /**
   * **纪年也给她。**
   *
   * 2026-11-26 13:37 老板："问题是你根本连纪年都没有。"
   *
   * 之前这里只写"11 月 26 日"——没有年份。一个人不知道自己活在哪个年头，
   * 就谈不上"过了几天"：底下没有任何东西可以量。所以年月日、星期一起给。
   * 她会发现这年号不是大宋的——那是她该自己去想的事，平台不替她解释。
   */
  /**
   * **日子分两套：她过的那套，和这地方的机器那套。**
   *
   * 2026-11-26 13:41 老板："星期这个词，她应该不懂的。"
   * 对——"星期"是清末才有的西历词，一个宋人没有这东西。
   * 她记日子靠农历（丙午年十月十八），而砖上写的是公历（2026 年 11 月 26 日）。
   *
   * 所以：第一句给她自己的历法；第二句告诉她"砖上那串数字是这么回事"。
   * 两套都摆出来，怎么对上，是她自己的事——不写"这就是公元纪年"。
   */
  /**
   * **先给"是什么时候"，再给钟点。**
   *
   * 2026-11-26 用基座做 code review 查出来的：上一版第一句是
   * "今天是丙午年十月十八，晌午 13 点 42 分"——**钟点是主语**。
   * 可按基座，能数的钟点是从时间性派生出来的（流俗时间）；
   * 她先感到的是"晌午了"，需要跟人对表时才去看砖。
   *
   * 所以第一句只给时段感；精确的日子和钟点放进括号，标明它是查来的。
   */
  const lines = [
    `${dayPart(hour)}了。`,
    `（要对时辰，砖上写着：${lunarOf(now)}，${hour} 点 ${minute} 分；外头那套日子是 ${year} 年 ${Number(month)} 月 ${Number(date)} 日。）`,
  ]
  /**
   * 上一觉是怎么结束的。
   *
   * 只说睡了多久、几点醒的，不说"这是午觉"——她看一眼钟点自己知道。
   * 这条以前没有，于是午觉醒来她会说成清早起来。
   */
  if (state.sleep.asleep) {
    const slept = (now - state.sleep.since) / 3_600_000
    lines.push(`你正睡着（从上一次睡下算起 ${slept.toFixed(1)} 个钟头）。`)
  } else if (state.sleep.wokeAt > 0) {
    const wokenMin = Math.round((now - state.sleep.wokeAt) / 60_000)
    const sleptMin = state.sleep.lastSleepMinutes
    const sleptText = sleptMin === undefined
      ? ''
      : sleptMin < 60
        ? `那一觉只睡了 ${sleptMin} 分钟，`
        : `那一觉睡了 ${(sleptMin / 60).toFixed(1)} 个钟头，`
    if (wokenMin <= 30) {
      lines.push(`你是被叫起来的：${sleptText}${clockOf(state.sleep.wokeAt)} 醒的，到现在 ${wokenMin} 分钟。`)
      /**
       * **刚被叫醒的头两分钟，人是不齐的。**
       *
       * 2026-11-26 23:28 老板："一点都没有叫不醒或者说梦话这种真实感。"
       *
       * 上一句只说她"睡了七分钟"，她照样答得条理清楚。
       * 缺的不是数字，是**这会儿身上的事实**：眼睛睁不开、耳朵还没接上、
       * 他这句话只到半截。给处境，不给结论——她要不要迷糊，是她的事。
       */
      const depth = sleepDepthOf(sleptMin ?? 0)
      if (wokenMin <= 2) {
        if (depth === 'doze') {
          lines.push('你觉得自己根本没睡着——刚躺下，眼睛才合上，脑子还在转。')
        } else if (depth === 'deep') {
          lines.push('你是从很深的地方被拽上来的：眼皮沉得撑不住，耳朵里嗡嗡的。')
        } else {
          lines.push('一个梦刚断，人还在梦的边上，梦里的事跟屋里的黑混在一起。')
        }
        /**
         * **别写"只接到半句"——那句话其实一字不落给了她。**
         *
         * 2026-12-13 23:35 回归时看的：提示词里写着"他这一句，你只接到半句"，
         * 可同一屏上他那句话是完整的。模型读到的是矛盾：
         * 要么装没听见（演），要么照常回答（那句话就成了废话）。
         *
         * 改成"进得慢"——**慢是真的（刚被拽醒），听不见是假的。**
         */
        lines.push('他这一句进得慢：像隔着一层布，你得把它在脑子里搁一下才对上。')
      }
    }
  }
  /**
   * **上一句话是多久以前说的。**
   *
   * 2026-11-26 13:37 老板："一昼夜无论如何也不能错成过了好几天。"
   *
   * 她错成"这几天"，病根是**没有别的东西可以量**：
   * 一轮一轮说下来，每一轮都像新的一天。给她"他上一句话在 X 分钟前"，
   * 她手里就有了一把尺——十分钟就是十分钟，不会变成五天。
   */
  if (lastHeardAt > 0 && lastHeardAt < now) {
    const gapMin = Math.round((now - lastHeardAt) / 60_000)
    const gapHour = gapMin / 60
    const said = gapMin < 2
      ? '他上一句话就在刚才。'
      : gapMin < 60
        ? `他上一句话是 ${gapMin} 分钟前说的。`
        : gapHour < 24
          ? `他上一句话是 ${gapHour.toFixed(1)} 个钟头前（${clockOf(lastHeardAt)}）说的。`
          : `他上一句话是 ${Math.floor(gapHour / 24)} 天前（${clockOf(lastHeardAt)}）说的，中间没有别人来过。`
    lines.push(said)
  }
  /**
   * 认识多久。
   *
   * 只给可数的数，不给"该觉得近还是远"。他要的是她能算账，
   * 不是平台替她判"你们才一天"。
   */
  const since = relationOf(state, who).since
  if (since > 0) {
    const hours = (now - since) / 3_600_000
    const sinceHour = hourOf(since)
    const sameDay = dayOf(since) === day
    if (hours < 1) {
      lines.push('你跟他认识还不到一个钟头。')
    } else if (sameDay) {
      lines.push(`你跟他到今天 ${sinceHour} 点才算认识，到这会儿 ${Math.round(hours)} 个钟头。`)
    } else if (hours < 48) {
      lines.push(`你跟他昨天 ${sinceHour} 点多才说上第一句话，到这会儿 ${Math.round(hours)} 个钟头，还没满两天。`)
    } else {
      const [, sinceMonth = '1', sinceDate = '1'] = dayOf(since).split('-')
      lines.push(`你跟他认识 ${Math.floor(hours / 24)} 天了，第一句话是 ${Number(sinceMonth)} 月 ${Number(sinceDate)} 日说上的。`)
    }
  }
  return lines.join('\n')
}

/** 作息：几点关灯、几点起。给她一个"日子"，不是 24 小时营业。 */
export const BED_HOUR = 23
export const WAKE_HOUR = 7

/**
 * 该不该睡、该不该醒。
 *
 * 三条依据，都是可数的事实：
 * 一、钟点（`bedHour` 之后、`wakeHour` 之前算夜里）；
 * 二、疲劳（熬到 0.85 就顶不住了，不管几点）；
 * 三、睡够了（睡满 6 小时或疲劳降到 0.3 以下就醒）。
 * @param state - 她的里子。
 * @param hour - 现在几点（0-23）。
 * @param now - 现在（毫秒）。
 * @returns 要不要切换睡眠状态，以及理由。
 */
export function sleepVerdict(state: LifeState, hour: number, now: number): { readonly toggle: 'sleep' | 'wake' | null; readonly why: string } {
  const night = hour >= BED_HOUR || hour < WAKE_HOUR
  const fatigue = state.desires.fatigue ?? 0
  /**
   * **困了就该睡，不等谁闭嘴。**
   *
   * 这里原本有一条豁免：二十分钟内说过话就 `toggle: null`。
   * 它修的是 2026-11-22 凌晨那个 bug——她"睡着"了还一句接一句回话。
   * 可药下错了方向：
   *
   * - 他只要一直坐着跟她说话，她就**永远不会睡**。11-26 凌晨就是这样：
   *   0 点她 fatigue 0.50、嘴上说"你一停我大概就倒头睡"，trace 里
   *   `sleep`/`wake` 一条都没有，一直熬到正午 13:12 疲劳爆到 0.85 才昏睡过去——
   *   在**真实世界的下午一点**上床。
   * - 真人的逻辑不是"没人说话才困"，是"困到一定程度，说着话也会睡过去"；
   *   被人叫醒那是另一件事，由 `wakeByCall` 管，不该由"能不能睡"来管。
   *
   * 所以豁免整条撤掉：睡觉只看钟点和疲劳，看不看他。
   */
  if (!state.sleep.asleep) {
    /**
     * **刚被叫醒的人不会立刻又睡。**
     *
     * 没有这一条会来回翻：他夜里说一句话 → 叫醒（fatigue 0.45）→ 下一个心跳判
     * "夜里了、累了" → 又睡 → 他再说一句又叫醒，一晚上翻十几次。
     * 给半小时宽限，够她把这轮话说完。累到 0.85 的例外照旧——那是身体赢了。
     */
    const justWoke = state.sleep.wokeAt > 0 && now - state.sleep.wokeAt < 30 * 60_000
    if (justWoke && fatigue < 0.85) return { toggle: null, why: '' }
    if (fatigue >= 0.85) return { toggle: 'sleep', why: `累到 ${fatigue.toFixed(2)}，撑不住了` }
    if (night && fatigue >= 0.45) return { toggle: 'sleep', why: `${hour} 点，夜里了` }
    return { toggle: null, why: '' }
  }
  /**
   * 睡着之后的醒来只认三件事：天亮、睡太久、乏劲下去了。
   *
   * 这里原本也有 `justTalked` 一条（"人在说话，先不算作息"）——
   * 那一行会把睡着的人**永久钉在睡着**：他一直在，她就一直醒不过来。
   * 人被叫醒这件事不在这里判，在 `wakeByCall`。
   */
  const sleptHours = (now - state.sleep.since) / 3_600_000
  if (!night && sleptHours >= 5) return { toggle: 'wake', why: `睡够了 ${sleptHours.toFixed(1)} 小时，天亮了` }
  if (sleptHours >= 9) return { toggle: 'wake', why: `睡了 ${sleptHours.toFixed(1)} 小时，再睡就过了` }
  if (fatigue <= 0.25 && sleptHours >= 3) return { toggle: 'wake', why: '乏劲儿下去了' }
  return { toggle: null, why: '' }
}

/**
 * **夜里躺下，就是睡了。**
 *
 * 2026-11-28 12:2x 查出来的真问题：她 01:00 说"我这就躺下睡"，
 * 手上做的是 `rest`（歇一会儿）——平台只把疲劳清掉，人还醒着，
 * 一夜到天亮 `sleep.asleep` 从没 true 过。**她说睡了，身体没睡，梦也没有。**
 * 第二天早上，她是在一具没睡过的身体上醒的。
 *
 * 判据只有两条：夜里（`BED_HOUR` 之后、`WAKE_HOUR` 之前）、还困着（0.4 以上）。
 * 两条都够就是睡着了——这不是替她决定，是人躺下就这样。
 * **要不要躺，仍然是她自己的事。**
 *
 * @param state - 做完那件事之后的里子。
 * @param specId - 她刚做的是哪个动作（只有 `rest` 会触发）。
 * @param now - 现在。
 * @returns 里子（睡着就换了 sleep 段）+ 这一下到底睡没睡。
 */
export function sleepOnRest(
  state: LifeState,
  specId: string,
  now: number,
): { readonly state: LifeState, readonly slept: boolean } {
  if (specId !== 'rest') return { state, slept: false }
  if (state.sleep.asleep) return { state, slept: false }
  const hour = hourOf(now)
  const night = hour >= BED_HOUR || hour < WAKE_HOUR
  if (!night) return { state, slept: false }
  if ((state.desires.fatigue ?? 0) < 0.4) return { state, slept: false }
  return {
    state: { ...state, sleep: { ...state.sleep, asleep: true, since: now, knocks: 0, knockAt: 0 } },
    slept: true,
  }
}

/**
 * 有人来叫，就得醒。
 *
 * 睡着和被叫醒是两件事，得分开算：
 *
 * - **睡够了被叫醒**（≥5 小时）：人醒了，乏劲下去了（疲劳 0.15），只是还有点懵；
 * - **没睡够被叫醒**（<5 小时）：照样得醒，但醒来是难受的（疲劳 0.45）。
 *
 * 为什么要单独一个函数：`expert/say` 那条路上原本**根本不看 `asleep`**。
 * 于是 11-22 凌晨和 11-26 中午都出现同一件事——账上写着"睡着"，
 * 她仍然一句接一句回话，而提示词那边还挂着"你本来睡着了，这会儿是被叫醒的"。
 * 状态和话对不上，比不睡更假。
 *
 * 现在：他开口之前先叫醒，醒没醒、睡得够不够，都落在账上（`wokeAt`）。
 * @param state - 她此刻的里子。
 * @param now - 现在（毫秒）。
 * @returns 醒来之后的里子；本来就醒着就原样返回。
 */
/**
 * **睡得多沉。**
 *
 * 一个睡眠周期大约九十分钟，前二十分钟是刚躺下，之后进深睡，一个周期结束转浅。
 * 这不是玄学，是常识——**睡得沉的时候，第一声听不见**。
 *
 * 所以分三档，只用来判"这一声能不能把她叫起来"：
 * - `doze`：刚躺下（<20 分钟）。一叫就醒，但醒了以为自己没睡着。
 * - `deep`：深睡（20~90 分钟）。**第一声叫不醒**，只会嘟囔一句梦话。
 * - `light`：一个周期过完（≥90 分钟）。能叫醒，发懵。
 *
 * @param sleptMinutes - 这一觉睡了多久。
 * @returns 三档之一；没睡够 1 分钟按 `doze`。
 */
export function sleepDepthOf(sleptMinutes: number): 'doze' | 'deep' | 'light' {
  if (sleptMinutes < 20) return 'doze'
  if (sleptMinutes < 90) return 'deep'
  return 'light'
}

/** 他这一声把她叫成什么样了。 */
export interface CallWake {
  readonly state: LifeState
  readonly why: string
  /** `mumble` = 没真醒，只在梦里应了一声；`awake` = 醒了。 */
  readonly kind: 'awake' | 'mumble'
  readonly sleptMinutes: number
  readonly depth: 'doze' | 'deep' | 'light'
}

/**
 * 有人来叫，就得应一声——**但叫得醒叫不醒，是两回事。**
 *
 * 2026-11-26 23:28 老板："只要发消息她肯定会马上醒来回话，
 * 一点都没有叫不醒或者说梦话这种真实感。"
 *
 * 他说得对。原来的 `wakeByCall` 只要有人说话就当场醒，只看睡够没够改疲劳值——
 * **睡字在这里只值一个数，不值一种状态。**
 *
 * 现在：
 * - 深睡（睡了 20~90 分钟）**第一声听不见**，只嘟囔半句（`mumble`），人还睡着；
 * - 同一轮里再叫一声（十分钟内）才真的醒（`awake`）；
 * - 刚躺下、或者一个周期过完了，一声就能叫起来，但醒了是懵的。
 *
 * @param state - 她此刻的里子。
 * @param now - 现在（毫秒）。
 * @returns 醒来之后（或没醒）的里子 + 这一声算数不算数。
 */
export function wakeByCall(state: LifeState, now: number): CallWake {
  if (!state.sleep.asleep) {
    return { state, why: '', kind: 'awake', sleptMinutes: 0, depth: 'light' }
  }
  const sleptMinutes = Math.max(0, Math.round((now - state.sleep.since) / 60_000))
  const depth = sleepDepthOf(sleptMinutes)
  /** 十分钟以内再叫，算同一阵；过了就重新数。 */
  const recent = (state.sleep.knockAt ?? 0) > 0 && now - (state.sleep.knockAt ?? 0) < 10 * 60_000
  const knocks = recent ? (state.sleep.knocks ?? 0) + 1 : 1

  /**
   * **深睡要叫三声才醒，不是两声。**
   *
   * 2026-11-27 23:38 老板："她说头发不是她的那句好像是睡着了梦话，
   * 可是第二句她就醒了，你这个梦境是不是太潦草了，太容易被叫醒了。"
   *
   * 对。深睡的时候，头一声人根本听不见（只在梦里应半句），
   * 第二声听见的也只是**半个字**，人还在梦里打转；**第三声才真的把人拽上来**。
   * 真人被从深睡里叫醒，是要费那个劲的。
   */
  if (depth === 'deep' && knocks < 3) {
    return {
      state: { ...state, sleep: { ...state.sleep, knocks, knockAt: now } },
      why: knocks === 1
        ? `睡得正沉（${sleptMinutes} 分钟），头一声没叫醒`
        : `第二声听见半个字，人还在梦里（${sleptMinutes} 分钟）`,
      kind: 'mumble',
      sleptMinutes,
      depth,
    }
  }

  const enough = sleptMinutes >= 300
  return {
    state: {
      ...state,
      sleep: {
        ...state.sleep, asleep: false, since: 0, wokeAt: now,
        lastSleepMinutes: sleptMinutes, knocks: 0, knockAt: 0,
      },
      desires: { ...state.desires, fatigue: enough ? 0.15 : 0.45 },
    },
    /** 说时长用人话：不到一个钟头说分钟，过了就说小时。 */
    why: enough
      ? `睡了 ${(sleptMinutes / 60).toFixed(1)} 小时，被叫醒`
      : sleptMinutes < 60
        ? `才睡 ${sleptMinutes} 分钟，被叫醒（还困着）`
        : `才睡 ${(sleptMinutes / 60).toFixed(1)} 小时，被叫醒（还困着）`,
    kind: 'awake',
    sleptMinutes,
    depth,
  }
}

/**
 * 读盘时的关系迁移：老文件里只有一个 `relation`，把它当成"老板"那一份。
 * 迁移必须留痕（`console` 不在这里——纯函数），所以只做数据，不吭声。
 */
function relationsOf(raw: Partial<LifeState> & { relation?: RelationState }, base: LifeState, now: number): Record<string, RelationState> {
  const merged = { ...(raw.relations ?? {}) }
  if (raw.relation !== undefined && merged[OWNER] === undefined) {
    merged[OWNER] = raw.relation
  }
  if (merged[OWNER] === undefined) merged[OWNER] = base.relations[OWNER] ?? { stage: 'familiar', since: now, evidence: 0 }
  return merged
}

/** 她对某个人的那一份；没有就按初值建一份。 */
export function relationOf(state: LifeState, who: string): RelationState {
  return state.relations[who] ?? { stage: 'stranger', since: Date.now(), evidence: 0 }
}

/** 改写某个人的那一份（其他人的不动）。 */
export function withRelation(state: LifeState, who: string, next: RelationState): LifeState {
  return { ...state, relations: { ...state.relations, [who]: next } }
}

/** 她此刻的全部“里子”。落盘，重启不清。 */
export interface LifeState {
  readonly entityId: string
  /** 上次推进的时刻，算经过了多少小时全靠它。 */
  updatedAt: number
  readonly desires: Record<DesireKey, number>
  /**
   * 情绪两层：`now` 是这一阵（一小时回到心境），`mood` 是这几天（一天回到基线）。
   * 性格只定基线，不定当下——这就是"性格稳、情绪活"的分界。
   */
  emotion: EmotionState
  /** 耐心：被冒犯减、被认真对待加。0-1。 */
  patience: number
  /** 兴致：今天想不想说话。0-1。 */
  interest: number
  /**
   * 关系**每人一份**。
   *
   * 以前只有一份，因为只有老板一个人。一旦第二个人走进来，那一份就是错的：
   * 他会自动获得"熟了"，他对她做过的事也算进她跟老板的账上。
   * 键是对方的名字；老板固定用 `owner`（内部标识，不参与显示）。
   */
  relations: Record<string, RelationState>
  /** 睡没睡、睡多久、今天做没做梦。 */
  sleep: SleepState
  /** 上一次记情绪快照的时刻：算"该不该再记一个点"。 */
  lastSnapAt: number
  /**
   * 性格的缓慢漂移：`{ extraversion: -0.012, agreeableness: +0.004 }`。
   *
   * 每件事只推 0.002~0.005，|累计| 不许超过 0.15——**这就是"变得极慢但真的变"**。
   * 真值 = role.json 里的出生值 + 这个偏移；偏移跨过 0.65/0.35 的坎，
   * 提示词里那句"可观察的话"就会自己换掉。
   */
  drift: Record<string, number>
  /**
   * 依恋风格：关系里不安全时的第一反应。
   * 出生时从角色包读，之后只会极慢地偏（被反复失信 → 偏 anxious / avoidant）。
   */
  attachment: Attachment
  /**
   * 经历把依恋往哪边推了多少（0..1，各自累积）。
   * 出生带的是 `attachment` 那一份；这一份是后来的事留下的。
   */
  attachmentDrift: { readonly anxious: number; readonly avoidant: number }
  /** 从经历里长出来的"情境→反应"（出生自带的不在这，在 role.json）。 */
  patterns: readonly Pattern[]
  /** 她自己认下的"想做成的事"。最多三条——太多就等于没有。 */
  aims: readonly Aim[]
  /**
   * 她在等谁的回音（每人一个时刻）。
   *
   * 原来只有一个 `awaitingSince`，那是专对老板的。她等欧阳克回话时平台毫不知情——
   * 而"等人"这件事本身就是关系里最费神的一段，不该只对一个人成立。
   */
  awaitingPeers: Record<string, number>
  /**
   * **欠着的账**：两头都在拉的时候她顺了一样，另一样就记在这儿。
   *
   * 为什么必须记：不记的话，"放弃"这件事等于没发生——
   * 她下一次出现时又是干干净净一个人，那所有冲突都白演了。
   * 但**平台不命名它叫"后悔"**：平台只说"还欠着"，叫不叫后悔是她的事。
   */
  unpaid?: readonly UnpaidDebt[]
  /**
   * 语言习惯的计数（跨轮）。
   * 只数"最近几轮用过哪些口头禅"——不评判，只把事实摆出来：
   * 一个人连着三句都"哟"起头，自己也会觉出腻。
   */
  style: {
    readonly recentFillers: readonly string[]
    /**
     * 最近几轮**句子开头**用的是哪个口癖（没有就是空串）。
     *
     * 跟 `recentFillers` 分开记，因为两件事不一样：
     * `recentFillers` 数的是"这个词出现过几次"（"经得住"里的"得"也算），
     * 这里记的才是"每句都以它开头"——**那个才叫腻**。
     * 踩过：把出现次数当成起头次数，结果她连着四句"哟"开头时不提醒，
     * 反而提醒她"老拿'得'起头"——而"得"一次都没起过头，全是补语里的字。
     */
    readonly recentHeads: readonly string[]
    /** 最近几轮怎么收尾：问句还是陈述。她几乎每轮都以问句收尾，像怕冷场。 */
    readonly recentEnds: readonly ('question' | 'plain')[]
    /** 最近几轮有没有在开头加括号动作（"（打了个哈欠）"）——每段都加就成了剧本。 */
    readonly recentActions: readonly ('stage' | 'plain')[]
    /** 最近几轮各说了多少字：判断"话是不是太满"。 */
    readonly recentWords: readonly number[]
  }
  /**
   * 她说完最后一句话的时刻；0 表示“没在等谁”。
   * 沉默追问全靠它：人说话会等回音，agent 不会——这是最像机器的地方。
   */
  awaitingSince: number
  /** 这轮静默已经追过一次没有（同一次只追一次）。 */
  probed: boolean
  /** 连续被无视的次数；到 2 就闭嘴一段时间。 */
  ignored: number
  /** 闭嘴到什么时候（毫秒时间戳）。 */
  cooldownUntil: number
  /**
   * **她自己做成的次数。**
   *
   * 2026-11-25 21:10 查"懒"查到的一条：
   * Eisenberger 1992 的 learned industriousness——被强化的高努力会把"努力感"
   * 本身变成次级强化物；**反过来说，只强化低努力就是在训练懒**。
   *
   * 我们这里正好是反的：她开口求助每次都有回音，她自己动手每次都没人看见。
   * 于是"求助"这条路越来越顺，"自己弄"这条路越来越荒。
   *
   * 这个计数器只记**她自己动手做成的长事**（做饭、提水、糊窗、洗衣），
   * 不记求助、不记说话。它缓慢衰减——半年不动手，那点底气就没了。
   */
  readonly mastery?: { readonly count: number; readonly lastAt: number }
  /** **倒在地上起不来**（饿/渴撑到极限）。没有这一栏就是没事。 */
  fall?: FallState | undefined
}

export const EMPTY_LIFE = (entityId: string, now: number): LifeState => ({
  entityId,
  updatedAt: now,
  desires: {
    hunger: 0.15, thirst: 0.2, fatigue: 0.25, bladder: 0.2, cleanliness: 0.15,
    curiosity: 0.35, belonging: 0.3, recognition: 0.25, comfort: 0.2, intimacy: 0.1,
  },
  emotion: {
    now: { pleasure: 0.1, arousal: 0.0, dominance: 0.1 },
    mood: { pleasure: 0.1, arousal: 0.0, dominance: 0.1 },
  },
  patience: 0.7,
  interest: 0.6,
  relations: { [OWNER]: { stage: 'familiar', since: now, evidence: 0 } },
  sleep: { asleep: false, since: 0, lastDreamDay: '', wokeAt: 0 },
  lastSnapAt: 0,
  drift: {},
  attachment: { style: 'secure', lean: 0.5 },
  attachmentDrift: { anxious: 0, avoidant: 0 },
  patterns: [],
  aims: [],
  awaitingPeers: {},
  style: { recentFillers: [], recentHeads: [], recentEnds: [], recentActions: [], recentWords: [] },
  awaitingSince: 0,
  probed: false,
  ignored: 0,
  cooldownUntil: 0,
})

/** 竞争抑制：最要命的那一件事会盖住其他的（旧项目 competition_factor=0.3）。 */
const COMPETITION_FACTOR = 0.3
/** 最强烈的欲望超过这条线，其它欲望的涨速就被压住。 */
const COMPETITION_DOMINANT = 0.8

/** 夜里：累得更快，想新鲜事的劲头下降，但想人的念头反而涨。 */
function nightMix(hour: number): { fatigue: number; curiosity: number; belonging: number; comfort: number } {
  const night = hour >= 23 || hour < 7
  const evening = hour >= 20 && hour < 23
  if (night) return { fatigue: 2, curiosity: 0.3, belonging: 0.5, comfort: 2 }
  if (evening) return { fatigue: 1.3, curiosity: 0.7, belonging: 1.2, comfort: 1.4 }
  return { fatigue: 1, curiosity: 1, belonging: 1, comfort: 1 }
}

/** 一次推进的结果：新状态 + 刚刚越过线的那些欲望。 */
export interface AdvanceResult {
  readonly state: LifeState
  readonly crossed: readonly { readonly key: DesireKey; readonly value: number; readonly outlet: 'care' | 'reach' }[]
}

/**
 * 按经过的小时数推进欲望。**纯算术，不调模型**——它每 5 分钟跑一次，不能花钱。
 * @param state - 当前状态。
 * @param now - 现在（毫秒）。
 * @returns 新状态与被越过的线。
 */
export function advance(state: LifeState, now: number): AdvanceResult {
  /**
   * 睡着的时候，乏劲儿是往下走的，不是往上走的。
   *
   * 踩过：睡眠期间照常按小时推疲劳，于是"睡了一夜，fatigue 0.83 比睡前还高"。
   * 那不像睡觉，像躺了一夜没合眼。
   */
  const sleeping = state.sleep.asleep
  const hours = Math.max(0, (now - state.updatedAt) / 3_600_000)
  if (hours <= 0) return { state, crossed: [] }
  const hour = hourOf(now)
  const mix = nightMix(hour)

  let dominant = 0
  let dominantKey: DesireKey | null = null
  for (const key of Object.keys(DESIRES) as DesireKey[]) {
    const value = state.desires[key] ?? 0
    if (value > dominant) { dominant = value; dominantKey = key }
  }

  const next: Record<DesireKey, number> = { ...state.desires }
  const crossed: { key: DesireKey; value: number; outlet: 'care' | 'reach' }[] = []
  for (const key of Object.keys(DESIRES) as DesireKey[]) {
    const spec = DESIRES[key]
    const before = state.desires[key] ?? 0
    let rate = spec.growthPerHour * hours
    if (key === 'fatigue') rate = sleeping ? -0.12 * hours : rate * mix.fatigue
    if (key === 'curiosity') rate *= mix.curiosity
    if (key === 'belonging') rate *= mix.belonging
    if (key === 'comfort') rate *= mix.comfort
    if (dominantKey !== null && dominantKey !== key && dominant > COMPETITION_DOMINANT) {
      rate *= 1 - COMPETITION_FACTOR
    }
    const after = Math.min(1, Math.max(0, before + rate))
    next[key] = after
    if (before < spec.threshold && after >= spec.threshold) {
      crossed.push({ key, value: after, outlet: spec.outlet })
    }
  }
  /**
   * **会疼：饿/渴撑到顶就倒下；两样都退下去才自己起得来。**
   *
   * 只在越过线那一刻记 since；已经倒着就不反复改时间。
   */
  const { fall: prevFall, ...restState } = state
  let fall: FallState | undefined = prevFall
  const starved = next.hunger >= COLLAPSE_HUNGER
  const parched = next.thirst >= COLLAPSE_THIRST
  if (fall === undefined && (starved || parched)) {
    fall = { since: now, why: starved ? 'hunger' : 'thirst' }
  } else if (fall !== undefined && next.hunger < REVIVE_HUNGER && next.thirst < REVIVE_THIRST) {
    fall = undefined
  } else if (fall !== undefined && now - fall.since >= FALL_SELF_REVIVE_MS) {
    /** 没人扶、也吃不上时自己缓过来（只缓到能起身，饥渴还在）。 */
    next.hunger = Math.min(next.hunger, FALL_SELF_REVIVE_TO)
    next.thirst = Math.min(next.thirst, FALL_SELF_REVIVE_TO)
    fall = undefined
  }
  return {
    state: { ...restState, desires: next, updatedAt: now, ...(fall === undefined ? {} : { fall }) },
    crossed,
  }
}

/** 满足一个欲望（只由**有痕迹**的动作调用，见 selfCare）。 */
export function satisfy(state: LifeState, key: DesireKey, amount?: number): LifeState {
  const spec = DESIRES[key]
  const before = state.desires[key] ?? 0
  const after = Math.min(1, Math.max(0, before - (amount ?? spec.satisfy)))
  /**
   * **满足了就把账销掉。** 销账按"真的补上了"算：
   * 降下去一点不算——只有压到阈值下面，那件事才算过去。
   * 这条很要紧，不然她"补了一点"就销账，欠的账会永远不见。
   */
  const settled = after < spec.threshold * 0.6
  const unpaid = (state.unpaid ?? []).filter(row => !(row.key === key && settled))
  return { ...state, desires: { ...state.desires, [key]: after }, ...(unpaid.length === (state.unpaid ?? []).length ? {} : { unpaid }) }
}

/** 记一笔欠账（同一件只留最新的一笔，最多三笔）。 */
export function addUnpaid(state: LifeState, key: DesireKey, at: number, value: number): LifeState {
  const rest = (state.unpaid ?? []).filter(row => row.key !== key)
  const next = [{ key, at, value }, ...rest]
    .sort((left, right) => right.at - left.at)
    .slice(0, 3)
  return { ...state, unpaid: next }
}

/**
 * 欠着的账，说给她听。
 *
 * **只说"还欠着"，不说"所以你现在后悔"。**
 * 后悔是她自己的命名——平台替她命名一次，这个词就不真了。
 * 欠得太短（半小时内）也不提：人刚放下就念叨，那叫催债，不叫回味。
 *
 * @param state - 她的里子。
 * @param now - 现在。
 * @returns 一段可放进提示词的话；没有欠账就是空串。
 */
export function unpaidPrompt(state: LifeState, now: number): string {
  const rows = (state.unpaid ?? []).filter(row => now - row.at >= 30 * 60_000)
  if (rows.length === 0) return ''
  const label: Record<DesireKey, string> = {
    hunger: '吃口东西', thirst: '喝口水', fatigue: '歇一会儿', bladder: '解个手', cleanliness: '洗一洗',
    comfort: '清静一会儿',
    curiosity: '出去看看', belonging: '有人在身边', recognition: '被人当回事', intimacy: '被人要',
  }
  return [
    '【还欠着】',
    ...rows.map(row => {
      const minutes = Math.round((now - row.at) / 60_000)
      return `- ${minutes} 分钟前你顺了别的，把「${label[row.key]}」搁下了；这会儿它还在。`
    }),
    '欠着的东西不会自己消。怎么处置由你定——补上、搁着、还是干脆认了就这么过。',
  ].join('\n')
}

/** 这个时刻属于一天里的哪一段（给她一句人话用）。 */
export function dayPart(hour: number): string {
  if (hour < 6) return '后半夜'
  if (hour < 9) return '清早'
  if (hour < 12) return '上午'
  if (hour < 14) return '晌午'
  if (hour < 18) return '下午'
  if (hour < 20) return '傍晚'
  if (hour < 23) return '夜里'
  return '深夜'
}

/**
 * 欲望 → 一句"身体上的感觉"。不写台词，只写感受。
 *
 * 导出是因为**反思素材要用同一套说法**：她回头看自己这一天，
 * 看到的应该是"傍晚饿得手发空"，不是"desire_cross: hunger 0.72"。
 * 平台术语一旦进了她的反思素材，她就会用平台的话总结自己。
 */
export function desireSentence(key: DesireKey, value: number, spec: DesireSpec): string {
  const strength = value >= Math.min(1, spec.threshold + 0.15) ? '很' : value >= spec.threshold ? '' : '有点'
  switch (key) {
    case 'hunger': return `${strength}饿，肚子空着`
    case 'thirst': return `${strength}渴，想喝口水`
    case 'fatigue': return `${strength}乏，脑子转得慢`
    /**
     * 这两句要写得**能被她自己的身体印证**：
     * 一个说的是坐着不舒服，一个说的是衣裳贴着皮。
     * 别写成"需要排泄"——那是手册，不是感觉。
     */
    case 'bladder': return value >= 0.9 ? '憋得慌，坐也不是站也不是' : `${strength}想解手，小腹坠着`
    case 'cleanliness': return value >= 0.85 ? '身上发黏，抬手闻见自己' : `${strength}想洗一洗，领口贴着脖子`
    case 'curiosity': return `${strength}想知道点新东西，手有点闲`
    case 'belonging': return `${strength}想有人说话，屋里太静`
    case 'recognition': return `${strength}想被人夸一句，或者至少被认真听`
    case 'comfort': return `${strength}不舒服，想找个松快的地方待着`
    case 'intimacy': return `${strength}想靠得近一点`
    default: return ''
  }
}


/**
 * **刚才这几句。**
 *
 * 2026-11-25 20:25 看聊天记录发现的：他连着说了三遍"我回来了"，
 * 她三次都当成第一次——"你回来了。那就别站着""你再说一遍""别只说这两个字"。
 *
 * 她有 `trace`（每一句都在库里），但**提示词里没有"刚才这几句"**。
 * 于是她记得很久以前的事（`etch`），却不知道一分钟前说过什么。
 * 这不是记忆的问题，是**短时上下文**没接上。
 *
 * 三条规矩：
 * 一、**只摆原话**，不总结、不评价"他又重复了"——那一下该她自己听出来；
 * 二、**最多三轮**，再长就成了会议记录；
 * 三、**半小时以内**，早了不提（那不是"刚才"）。
 *
 * @param rows - 最近的 trace。
 * @param now - 现在。
 * @param options - 条数与时间窗。
 * @returns 一段对话；没有就是空串。
 */
export function recentTalkPrompt(
  rows: readonly { readonly at: number; readonly kind: string; readonly summary: string }[],
  now: number,
  options: { readonly limit?: number; readonly windowMs?: number } = {},
): string {
  const limit = options.limit ?? 10
  /**
   * **"刚才这几句"只管 30 分钟——这是 12-12 之前唯一的一块。**
   *
   * 后果：老板隔一天回来，那 6 句早过期了，她手里只剩一个空名字和几块检索碎片。
   * 她说"姓什么我还是空的"，老板问"正常人会这么认人吗"。
   *
   * **正常人不是这样的。** 隔三天进门，第一句是"你可算来了，上回你说那事办成没有"——
   * 认人靠的是**上次那件事**，不是名字。名字常常到最后都不知道，也不影响认得。
   *
   * 所以这里分两种：
   * - 半小时内 → 「刚才这几句」（接着说的）
   * - 更久     → 「上回」（**明说这是上回**，让她知道中间隔了一段，别当成刚说完）
   *
   * 只在有"上回"的时候才加这句提醒；半小时内不加，免得她把接着说的话当成回忆。
   */
  const talks = rows
    .filter(row => row.kind === 'speak' || row.kind === 'heard')
    .slice(-limit)
  if (talks.length === 0) return ''
  const lastAt = talks[talks.length - 1]?.at ?? 0
  const gap = Math.max(0, now - lastAt)
  const fresh = gap <= 30 * 60_000

  /** 隔了多久：几分钟 / 几小时 / 几天。不用精确到秒，人记时间本来就这么粗。 */
  const span = ((): string => {
    if (gap < 60 * 60_000) return `${String(Math.max(1, Math.round(gap / 60_000)))} 分钟`
    if (gap < 24 * 3600_000) return `${String(Math.round(gap / 3600_000))} 个钟头`
    const days = Math.round(gap / (24 * 3600_000))
    return days <= 1 ? '一天' : `${String(days)} 天`
  })()

  const lines = talks.map(row => {
    /** 只取开头——原话太长会挤掉别的。 */
    const text = row.summary.replace(/\s+/g, ' ').trim().slice(0, 46)
    return `${row.kind === 'heard' ? '他' : '你'}：${text}`
  })

  if (fresh) return ['【刚才这几句】', ...lines].join('\n')

  return [
    `【上回（${span}前）】`,
    ...lines,
    `（隔了 ${span}。这是上回说的，不是刚说的——**你认得这个人，只是一时想不起名字也不要紧**：`
      + '先接上回那件事，比问"你是谁"更像人。）',
  ].join('\n')
}

/**
 * **"这件事压过别的"——不是提醒，是许可。**
 *
 * 2026-11-25 实测的老毛病：她明明看见了（"米袋翻过来，就抖出几粒"），
 * 却只是把它说出来等着对方给办法。出去看了一圈，这件事有名字：
 * AutoBuddy（arXiv 2611.12393）把它叫"识别了任务却停在不做"——
 * **发现任务和执行任务是两种能力**，中等模型常常只完成了前一半。
 *
 * 平台原先只做了前一半：把"很饿"写进提示词。可"很饿"是一句状态，
 * 不是一句许可——她读到"很饿"，很自然地拿它当话头，而不是当差事。
 *
 * 所以这一段的写法要变：
 * - 不是"你饿了"（她本来就知道），
 * - 而是"**这件事压过手边别的**"（DF 里那条品红色的、不可打断的个人事务）。
 *
 * 三条硬规矩（照外面的做法抄的）：
 * 一、**过线的都报，不替她挑哪一条最要紧**（2026-11-28 12:2x 老板：
 *    "你挑最近要两三样，不是已经替 llm 做决定哪个是最要紧吗"——挑就是判断，
 *    判断归她。平台只算哪几样过了阈值，那是算术）；
 * 二、**半小时内做过、试过的不提**（刚端上碗别催第二碗；正卡在那儿别逼她撞同一堵墙）；
 * 三、**不指路**：只说哪几样过线了，不说"去水房打水"。
 *
 * @param state - 她的里子。
 * @param rows - 最近若干条 trace（用来判"今天做过没有""刚才试过没有"）。
 * @param now - 现在。
 * @returns 一句话；没有就是空串。
 */
export function urgePrompt(
  state: LifeState,
  rows: readonly { readonly at: number; readonly kind: string; readonly payload?: unknown }[],
  now: number,
): string {
  /** 哪样身体对应哪个动作（跟 `self_care` 的 kind 对得上）。 */
  /**
   * `act` 用**动作册的 id**，不是旧 `self_care` 的 kind。
   *
   * 踩过（19:32）：这里原先写 `eat`/`drink`——那正是旧通道的 kind。
   * 旧的 `act_done` 记录还留在 trace 里，而它带的正是 `payload.kind='eat'`，
   * 于是"今天已经做过饭"永远成立，`【这件事压过手边别的】`一次都没出来过。
   *
   * 现在：认动作册的 id（cook / drink / pee / bathe）；
   * 旧记录只在 `kind` 上作过渡兼容，两周后可以删。
   */
  const map: readonly { key: DesireKey; act: string; legacy: string; line: string }[] = [
    { key: 'hunger', act: 'cook', legacy: 'eat', line: '饿到这会儿，已经不只是"想吃"了' },
    { key: 'thirst', act: 'drink', legacy: 'drink', line: '嗓子干得咽口水都费劲' },
    { key: 'bladder', act: 'pee', legacy: 'pee', line: '憋到坐着也不安稳' },
    { key: 'cleanliness', act: 'bathe', legacy: 'bathe', line: '身上黏得抬手就闻见' },
  ]
  const over = map
    .map(row => ({ ...row, value: state.desires[row.key] ?? 0, threshold: DESIRES[row.key].threshold }))
    .filter(row => row.value >= row.threshold)
  if (over.length === 0) return ''
  /**
   ** 刚做过就别提，但**不是"今天做过就不提"**。
   *
   * 踩过（19:35）：原判据用 `localDay(at) === today`，于是她 18:40 吃了饭，
   * 19:35 又饿到 0.82，平台仍然认为"今天做过了"，一句话都不提。
   * 可人吃过还会再饿——**"今天"不是一个尺度，"这顿之后"才是。**
   *
   * 现在：三十分钟内做过就不提（刚端上碗，别催第二碗）；
   * 超过三十分钟、而且又过线了，那就该提。
   */
  /**
   * **每一样各算各的"刚做过没有"。**
   *
   * 原先只判一样（挑出来的那一样），因为只报一样。
   * 现在全都报，就得一样一样地过：饿的那一项刚吃过就别提，
   * 憋的那一项没去过照样要提——不能因为"刚吃过"把"憋着"也一起吞掉。
   */
  const quiet = (row: typeof over[number]): boolean => {
    const done = rows.some(trace => {
      if (trace.kind !== 'act_done' || now - trace.at >= 30 * 60_000) return false
      const payload = trace.payload as { id?: string; kind?: string } | undefined
      /** 新记录认 `id`，旧记录认 `kind`（过渡期）。 */
      return payload?.id === row.act || payload?.kind === row.legacy
    })
    if (done) return true
    /** 半小时内试过没成：不提。她正卡在那儿，催她只会让她再撞一次。 */
    return rows.some(trace => {
      if (trace.kind !== 'act_failed' || now - trace.at >= 30 * 60_000) return false
      const payload = trace.payload as { id?: string; kind?: string } | undefined
      return payload?.id === row.act || payload?.kind === row.legacy
    })
  }
  const speaking = over.filter(row => !quiet(row))
  if (speaking.length === 0) return ''
  return [
    /**
     * **措辞改过两回。**
     *
     * 第一回（11-28 12:0x）："【这件事压过手边别的】，手边的先搁一搁"——
     * 那是平台在给她排先后。
     * 第二回（11-28 12:2x，老板："你挑最近要两三样，不是已经替 llm 做决定哪个是最要紧吗"）：
     * "【身上这一样最紧】"——**"最紧"也是我挑的。** 现在挑也撤了：
     * 过线的有几样就报几样，哪一样压过别的、先做哪件，归她。
     */
    '【身上过线的】',
    ...speaking.map(row => `- ${row.line}。`),
    '（过了线而已，不代表别的都能等；先做哪件、做不做，你定——但别装成没这回事。）',
  ].join('\n')
}

/**
 * **身上这会儿想不想让人靠近。**（已并入 `bodyReadoutOf` 的十项欲望里）
 *
 * 2026-11-27 23:51 —— 这里原来单独给一行"【你身上】"，
 * 但 index 那边新增了完整的身体读数（16 项生理 + 9 项激素 + 10 项欲望 + 3 项情绪），
 * 两处都给会重复。所以这一条留说明、不再单独输出。
 */

/**
 * 把数值翻成“你此刻”的一段事实。
 *
 * 只写状态，不写该说什么——说什么交给模型。这是旧项目两级 LLM 的做法：
 * 元 LLM 产出 self_state，主 LLM 才开口。我们这里 self_state 是算出来的，
 * 省一次调用，且不会跑偏。
 *
 * @param state - 她此刻的里子。
 * @param now - 现在。
 * @returns 一段可直接放进系统提示的词。
 */
export function selfStateText(state: LifeState, now: number, who: string = OWNER): string {
  /**
   * `who === ''` 表示**这会儿没有对象**（她自己待着）。
   *
   * 一个人自己坐着的时候，心里不会有"你们已经熟了"这种话——
   * 那是对着人才有的判断。没有对象，就不该把关系那段摆出来。
   */
  const hasCounterpart = who !== ''
  const hour = hourOf(now)
  const lines: string[] = []
  lines.push(`现在是${dayPart(hour)}，${hour}点。`)
  /**
   * 睡着和刚醒，是两件不同的事，说法也该不同。
   * 她不会因为睡着了就"不在"，但确实会说不一样的话——这一点比任何话术都像人。
   */
  if (state.sleep.asleep) {
    const slept = (now - state.sleep.since) / 3_600_000
    lines.push(`你本来睡着了（睡了 ${slept.toFixed(1)} 小时），这会儿是被叫醒的——脑子还钝，话短，别急着讲道理。`)
  } else if (state.sleep.wokeAt > 0 && now - state.sleep.wokeAt < 20 * 60 * 1000) {
    const sleptMin = state.sleep.lastSleepMinutes
    /** 说清是"睡了一会儿被叫起来"还是"睡够了"——她不该把午觉当清早。 */
    const how = sleptMin === undefined
      ? ''
      : sleptMin < 60 ? `（只睡了 ${sleptMin} 分钟）` : `（睡了 ${(sleptMin / 60).toFixed(1)} 个钟头）`
    lines.push(`你刚醒没多久${how}，人还没完全回神。`)
  }

  /**
   * **身上和心里，平台不再替她说。**
   *
   * 老板 2026-12-13 21:21："平台那份只能给此刻，只能给客观的时间位置查询。
   * 其他的全都交给 llm。"
   *
   * 所以删掉的是这几行（原来这里产出）：
   *   "身上最清楚的一件事：…" / "另外：…" / "心里：…" / "你猜他这会儿怎么看你：…"
   *   / "你乏了…" / "你这会儿嘴不利索…" / "你现在有点上头…" / "你兴致不高…"
   *   / "你现在没什么耐心…" / "没回音的时候，你…"（依恋那一段）
   *
   * 为什么这些必须走：它们是**平台在替她感觉**，而元 LLM 手里有十六项生理数值、
   * 有 creed、有这几天的经历——同一个"身上黏"，它能写成"手空着搁在膝上，指头有点发热"，
   * 平台只能写成"身上黏得抬手就闻见"。**两个声音同时出现在提示词里，她就不知道该听谁的。**
   *
   * 平台留下的只有客观事实：现在几点、睡没睡、关系到哪一步、说话的旧习统计。
   */

  /**
   * 口癖超频就把事实摆出来，不写"别再说 X"。
   * 说"你这几轮老拿'哟'起头"是提醒；说"禁止使用哟"是捆住她的嘴。
   */
  /**
   * **说话习惯的体检——只报一条，报最严重的。**
   *
   * 踩过（2026-11-22 晚）：这里原来有四条独立诊断（口癖超频、问句收尾、
   * 平均字数、括号动作密度），四条同时命中就是四行体检报告。
   * 加上另外十几段状态，提示词到了 8400 字——她不是在被塑造，是在被管理。
   *
   * 现在四项各算一个"超标程度"，只把最严重的那一条摆出来。
   * 同一件事不需要每天提醒四遍。
   */
  const habits: Array<{ readonly over: number; readonly line: string }> = []
  const counts = new Map<string, number>()
  for (const word of state.style.recentHeads ?? []) {
    if (word === '') continue
    counts.set(word, (counts.get(word) ?? 0) + 1)
  }
  for (const [word, times] of counts) {
    if (times >= 3) {
      habits.push({
        over: times / 3,
        line: `你这几轮老拿「${word}」起头（${times} 次了），自己听着也有点腻。`,
      })
    }
  }
  const ends = state.style.recentEnds
  const askedAtEnd = ends.filter(end => end === 'question').length
  if (ends.length >= 3 && askedAtEnd >= 3) {
    habits.push({
      over: askedAtEnd / 3,
      line: `你最近 ${ends.length} 句里有 ${askedAtEnd} 句拿问题收尾——像怕冷场。这次话说死一两句也行。`,
    })
  }
  const words = state.style.recentWords
  if (words.length >= 4) {
    const avg = Math.round(words.reduce((sum, value) => sum + value, 0) / words.length)
    if (avg >= 120) {
      habits.push({ over: avg / 120, line: `你最近 ${words.length} 轮平均说了 ${avg} 个字，每句都太满。有时候一句"嗯"就够了。` })
    }
  }
  /**
   * **括号动作这一条拿掉了——它在跟她的人设打架。**
   *
   * 她的 `role.json` 里，"怎么说话"那一栏写着：
   *   「一句话常常只走一半，剩下的用眼睛、用停顿、**用一个手上的动作补**」
   * 示例里十二个场景，每一个都是括号动作开头。
   *
   * 而这里原来会诊断：「你最近 8 段里有 8 段在开头加了括号动作——太像写剧本」。
   * 实测最近 8 轮：8/8 都是括号动作——她没错，她正照着自己的人设在说话。
   *
   * **这是平台在跟自己写的卡打架。** 规则说别这样，示例全是这样——示例赢。
   * 留着只会让她每轮读一句"你太像写剧本了"，然后照旧写。
   */
  const worst = habits.sort((left, right) => right.over - left.over)[0]
  if (worst !== undefined) lines.push(worst.line)

  /**
   * 这里原来还有六条："你乏了…""你这会儿嘴不利索…""你现在有点上头…"
   * "你兴致不高/好…""你现在没什么耐心…""你不太想聊…"。
   *
   * 2026-12-13 21:21 全部删掉：**说多少、怎么说是她的事，数据里已经写着**
   * （fatigue / interest / arousal 就在 stateSheet 里给元 LLM），
   * 平台再念一遍规则，就成了"平台在管她怎么说话"。
   */

  const stage = hasCounterpart ? relationOf(state, who).stage : null
  if (stage === 'friction') {
    lines.push('你们之间还有疙瘩没解开，你说话会短、会绕开某些话。')
    /**
     * **气是会被一件小事化掉的。**
     *
     * 原来只写了"有疙瘩"，没写"什么时候能松开"——于是她一直端着，
     * 关系永远卡在摩擦档（2026-11-24 20:1x 查到：妲己和王语嫣都在 friction，
     * 看法 -0.27 / -0.38，几十轮都没回来）。
     * 人不是这样的：他记得你不喝茶、他认了一句错、他坐下不催你，气就松一半。
     */
    lines.push('不过气不是石头：他要是做了件实的事——记得你说过的话、认了一句错、坐下来不催你，'
      + '你这口气就松一点；真松了就说出来，别端着让人猜。')
  }
  else if (stage === 'close') lines.push('你们已经熟了，可以不必客气。')
  else if (stage === 'stranger') lines.push('你们还生，别太热络。')

  /**
   * "你刚才被晾过，这会儿不想先开口"——删。
   * 被晾过是事实（`cooldownUntil` 在数据里），可"不想先开口"是她的决定，不是平台的。
   */

  /**
   * **依恋风格**：这是"关系里不安全时"的第一反应，比心情更深一层。
   * 只在她这类倾向够明显时说，不然就是给人贴标签。
   */
  /**
   * 只在**真有人在等回音**的时候说。平时每轮都提一句"没回音怎么办"，
   * 等于没过脑子地反复念同一句——那是提示词噪音，不是性格。
   */
  /**
   * **依恋那一段删了**（2026-12-13 21:21）。
   *
   * 原来写的是"没回音的时候，你一般不会追着问——手收回来，自己找别的事做"，
   * 三种依恋风格各一句。听着像性格，其实是**平台在替她决定怎么反应**。
   * `awaitingSince` / `ignored` / 依恋分量都在数据里，元 LLM 看得见；
   * 她怎么应对，归她。
   */
  /**
   * **他大概怎么看我**（米德的 Me）。
   * 这是她自己猜的，平台只存不改；没猜过就不提——**不替她猜**。
   */
  /**
   * **"你猜他这会儿怎么看你"也删了**（2026-12-13 21:21）。
   *
   * 老板的原话是"其他的全都交给 llm"。这句原来是平台把 `relation.meta`
   * 这个数翻成"还算看得上，愿意搭理"——**翻译权在她，不在平台**。
   * 数照旧给元 LLM（在 stateSheet 的"关系"那一行里），平台不再替她开口。
   */
  return lines.join('\n')
}

/** 两段相处之间隔多久算"另一次"（毫秒）。 */
export const STRETCH_GAP_MS = 45 * 60_000

/**
 * 记一次"坐下来说话"。
 *
 * 隔了 45 分钟以上才算新的一段——同一个人下午连着聊一小时，那还是同一次。
 * 这一项决定"熟没熟"，比日历天靠谱得多：认识一个月没说过话，那不叫熟。
 * @param state - 她的里子。
 * @param who - 跟谁。
 * @param now - 现在。
 * @returns 新的里子（同一段内不动 stretches，只更新 lastTalkAt）。
 */
export function noteTalk(state: LifeState, who: string, now: number): LifeState {
  const current = relationOf(state, who)
  const last = current.lastTalkAt ?? 0
  const fresh = last === 0 || now - last >= STRETCH_GAP_MS
  return withRelation(state, who, {
    ...current,
    stretches: (current.stretches ?? 0) + (fresh ? 1 : 0),
    lastTalkAt: now,
  })
}

/**
 * **到点自动升一档。**
 *
 * 2026-12-12。老板问"怎么大家都不记得我了"，查出来十个人全卡在「熟了」，
 * 一个「亲近」都没有——王语嫣 stretches 15 / evidence 99 / regard 0.30，
 * 三道门早过了，可她永远是「熟了」。
 *
 * 原因不是门槛太高，是**最后一步要她自己提**：`<!--stage:...-->`。
 * 而 11-23 李师师那次"拿 stage 这个账本字段在想自己的事"之后，
 * 老板把这句指令从提示词里撤了，解析代码却留着——
 * 于是**没有任何人会提，这一档永远升不上去**。
 *
 * 老板的原话是"她心里自有一杆秤"。既然不该由她操心档位，
 * 那就不该让她写字段：**门槛到了自己升**。
 *
 * 三道门一个不松（相处段数、有分量的事、看法），
 * 过不了就留在原处，理由写清楚给日志看。
 *
 * @param state - 她的状态。
 * @param who - 对谁（默认老板）。
 * @returns 该升到哪一档；`null` 表示还不够。
 */
export function autoStageOf(
  state: LifeState,
  who: string = OWNER,
): { readonly next: RelationStage | null; readonly why: string } {
  const current = relationOf(state, who)
  /** 只自动升「熟了 → 亲近」。再往上没有档了；往下（摩擦）是她自己的事，不替她定。 */
  if (current.stage !== 'familiar') return { next: null, why: '' }
  const gate = STAGE_GATES.familiar
  const evidence = current.evidence ?? 0
  const stretches = current.stretches ?? 0
  const effective = stretches + Math.min(4, Math.floor(evidence / 4))
  if (effective < gate.minStretches) {
    return { next: null, why: `相处 ${String(effective)} 段 / 要 ${String(gate.minStretches)}` }
  }
  if (evidence < gate.minEvidence) {
    return { next: null, why: `有分量的事 ${String(evidence)} 件 / 要 ${String(gate.minEvidence)}` }
  }
  const regard = current.regard ?? 0
  if (regard < 0.2) {
    return { next: null, why: `看法 ${regard.toFixed(2)} / 要 0.20` }
  }
  return { next: 'close', why: `相处 ${String(effective)} 段、有分量的事 ${String(evidence)} 件、看法 ${regard.toFixed(2)}` }
}

/** 关系阶段能否升：模型可以提，但得先过这三道门。 */
export function gateFor(
  state: LifeState,
  proposed: RelationStage,
  _now: number,
  who: string = OWNER,
): { readonly ok: boolean; readonly reason: string } {
  const current = relationOf(state, who)
  /**
   * **`friction` 不占"一次一档"的名额。**
   *
   * 踩过（2026-11-22 傍晚）：她被捏了一把屁股，当场标了 `<!--stage:friction-->`。
   * 平台回的是一句"一次只能走一档：下一档是「亲近」"——降档被当成"跳级"拒了。
   * 结果：她的档位还是"熟"，而她正在学"熟"那一档的举止
   * （递杯子到嘴边、贴着说话），同时憋着一肚子气。
   * 于是她说出了那句"我冷？……我手都还没伸过去呢"——**在被指控时替自己辩解**，
   * 而"不要解释"恰恰是她卡里"冲突"那一档的禁令。**规则根本没到她手上。**
   *
   * 语义上也想通了：`friction` 不是"关系退了一级"，是"这会儿吵起来了"。
   * 吵起来不需要攒够段数和分量，也不需要按顺序走。
   */
  if (proposed === 'friction') {
    if (current.stage === 'friction') return { ok: false, reason: '本来就在冲突里' }
    return { ok: true, reason: '你自己把气摆到明面上了' }
  }
  const gate = STAGE_GATES[current.stage]
  if (gate.next === null) return { ok: false, reason: '已经是最高一档，没有下一档' }
  if (proposed !== gate.next) return { ok: false, reason: `一次只能走一档：下一档是「${STAGE_LABEL[gate.next]}」` }
  const stretches = current.stretches ?? 0
  /**
   * **段数要按强度补正，不能只按时间数。**
   *
   * 45 分钟一段，是"时间"的代理——但关系的深浅不是时间堆出来的。
   * 踩过（20:19 那一场）：一晚上 49 分钟、20 轮、两次踩到底线、36 件有分量的事，
   * 在关系上等于"你们才坐下来聊过 2 次"，推进按钮永远是灰的。
   * 身体记住了 36 件事，关系一件都没记住。
   *
   * 折算规则：每 4 件有分量的事算一段额外的相处，**最多补 4 段**。
   * 上限是有意的——不然一夜密集就能把"亲近"抵掉，
   * 那等于说"被踩得多"就能换到"亲近"，完全反了。
   */
  const effective = stretches + Math.min(4, Math.floor(current.evidence / 4))
  if (effective < gate.minStretches) {
    const extra = effective - stretches
    /**
     * 有折算和没折算，说法要能分开：
     * 没折算就是"见得少"；有折算就是"事够重，但还差几回"——
     * 这两种在她听来完全不同，不能混成一句"次数不够"。
     */
    return {
      ok: false,
      reason: extra > 0
        ? `你们坐下来聊过 ${stretches} 次，加上这些事的份量折算成 ${effective} 次，`
          + `还差 ${gate.minStretches - effective} 次才算「${STAGE_LABEL[gate.next === null ? current.stage : gate.next]}」`
        : `你们才坐下来聊过 ${stretches} 次，至少 ${gate.minStretches} 次`,
    }
  }
  if (current.evidence < gate.minEvidence) {
    return { ok: false, reason: `这一档里只发生了 ${current.evidence} 件有分量的事，至少 ${gate.minEvidence} 件` }
  }
  /**
   * 还有一道门：**看法得配得上这个档位**。
   *
   * 人可以跟一个自己看不上的人天天见面——那是"熟"，不是"亲近"。
   * 所以往上走要 `regard` 撑得住：心里还留着三分防备，就不该自称亲近。
   */
  const regard = current.regard ?? 0
  if (proposed === 'close' && regard < 0.2) {
    return { ok: false, reason: `你对他还没什么好看法（regard ${regard.toFixed(2)}），这会儿说亲近，你自己也不信` }
  }
  return { ok: true, reason: `一起坐过 ${stretches} 次（折算 ${effective} 次）、攒够 ${current.evidence} 件事、看法 ${regard.toFixed(2)}` }
}

/**
 * **气消了，就从摩擦回到熟。**
 *
 * 为什么需要它：进摩擦要她自己标（`<!--stage:friction-->`），出摩擦也要她自己标——
 * 可她账上是负的，就不会主动往外走。于是"吵一架"变成"永久冷淡"，
 * 而人不是这样的：一顿饭、一句认错、一次记得，就回来了。
 *
 * 三条判据（都要满足才回暖，**不是无条件原谅**）：
 * 1. 摩擦已经过去一段实在的时间（≥45 分钟，等于"坐下来又聊过一回"）
 * 2. 这期间她没有记下新的不满（没有更新的 `guardAt`）
 * 3. 看法没到"深恶"（regard ≥ -0.5）
 *
 * @param state - 她的里子。
 * @param now - 现在。
 * @param who - 跟谁。
 * @returns 新的里子与一句"为什么回暖"（没回暖就是空串）。
 */
export function settleFriction(
  state: LifeState,
  now: number,
  who: string = OWNER,
): { readonly state: LifeState; readonly why: string } {
  const row = relationOf(state, who)
  if (row.stage !== 'friction') return { state, why: '' }
  const held = now - (row.since ?? now)
  if (held < 45 * 60_000) return { state, why: '' }
  /** 这期间又添了新账：那是有新理由，不该算"消气"。 */
  if (typeof row.guardAt === 'number' && row.guardAt > (row.since ?? 0)) return { state, why: '' }
  if ((row.regard ?? 0) < -0.5) return { state, why: '' }
  const next = moveStage(state, 'familiar', now, who)
  return {
    state: next,
    why: `气消了：摩擦持续 ${Math.round(held / 60_000)} 分钟，他这期间没再添新账`
      + (typeof row.regard === 'number' ? `，看法 ${row.regard.toFixed(2)}` : ''),
  }
}

/**
 * 关系推进/退步。
 *
 * **只该换 stage 和 since，别的都得留着。**
 *
 * 踩过（2026-11-23 中午，老板问"搭建得如何"，我去盘数据才发现）：
 * 原来是 `{ stage: next, since: now, evidence: 0 }`——只写三个字段，
 * 于是**每升一次档、每降一次档，regard / trust / note / guard / stretches 全被清空**。
 *
 * 昨晚到今早她的档位升降了 7 次，她"对他的看法"就被擦了 7 遍：
 *   11/22 20:34 friction→familiar（看法 0.00）
 *   11/22 21:46 familiar→friction
 *   11/22 23:35 friction→familiar
 *   11/22 23:37 familiar→friction
 *   11/22 23:55 两次
 *   11/23 00:30 friction→familiar
 *   11/23 13:45 familiar→friction
 * 现在 `regard` / `trust` 是 undefined，`stretches` 从 5 掉到 1。
 *
 * 这是最伤的一类丢失：**她的判断没了，而她不知道。**
 * "吵架"和"忘了这人怎么样"是两回事。
 *
 * @param state - 她的里子。
 * @param next - 新档位。
 * @param now - 现在。
 * @param who - 跟谁。
 * @returns 只换档、其余原样保留的里子。
 */
export function moveStage(state: LifeState, next: RelationStage, now: number, who: string = OWNER): LifeState {
  const current = relationOf(state, who)
  return withRelation(state, who, { ...current, stage: next, since: now, evidence: 0 })
}

/** 追不追：同一次沉默只追一次，被无视两次就闭嘴，夜里不追。 */
export interface ProbeVerdict {
  readonly probe: boolean
  readonly reason: string
}

/** 各档“多久没回我就该问一句”。 */
const PROBE_AFTER_MS: Record<RelationStage, number> = {
  stranger: Number.POSITIVE_INFINITY,
  familiar: 45 * 60 * 1000,
  close: 8 * 60 * 1000,
  friction: Number.POSITIVE_INFINITY,
}

/**
 * 她说完话、你没回，该不该再问一句。
 * @param state - 她的里子。
 * @param now - 现在。
 * @returns 追问与否，以及理由（理由要能进日志，便于事后核对）。
 */
export function probeVerdict(state: LifeState, now: number, overrideMs?: number): ProbeVerdict {
  if (state.awaitingSince === 0) return { probe: false, reason: '她没在等谁' }
  if (state.probed) return { probe: false, reason: '这一次已经问过了' }
  if (state.cooldownUntil > now) return { probe: false, reason: '还在冷却里' }
  /**
   * **依恋风格在这里生效**——它是"没回音时怎么办"的那一条 if-then。
   *
   * 同一个"他没回"，回避型一句不问就走开，焦虑型越问越紧，
   * 安全型问一次、问不到就自己干别的。这不是人设文案，是行为的实际分岔。
   */
  const attach = effectiveAttachment(state)
  if (attach.style === 'avoidant' && attach.lean >= 0.4) {
    return { probe: false, reason: `她这类人不为这种事再开口（回避 ${attach.lean.toFixed(2)}）` }
  }
  const refuseAt = attach.style === 'anxious' ? 2 + Math.round(2 * attach.lean) : 2
  if (state.ignored >= refuseAt) return { probe: false, reason: `已经被晾 ${state.ignored} 回，不再问` }
  const hour = hourOf(now)
  if (hour >= 23 || hour < 7) return { probe: false, reason: '深夜不追问' }
  /** 看不上的人，她不追——不是规矩，是"我懒得理他"。 */
  const ownerRegard = relationOf(state, OWNER).regard ?? 0
  if (ownerRegard <= -0.3) return { probe: false, reason: `对他还没什么好看法，不想追着问` }
  /** 焦虑型等不了那么久：等待阈值按 lean 打折，最多打到六折。 */
  const raw = overrideMs ?? PROBE_AFTER_MS[relationOf(state, OWNER).stage]
  const wait = attach.style === 'anxious' ? Math.round(raw * (1 - 0.4 * attach.lean)) : raw
  if (now - state.awaitingSince < wait) return { probe: false, reason: '还没到该问的时候' }
  const minutes = Math.round((now - state.awaitingSince) / 60000)
  return { probe: true, reason: `她说了话，${minutes < 1 ? '不到一分钟' : `${minutes} 分钟`}没回音` }
}

/**
 * 现在的依恋风格（出生倾向 + 经历推过的那一份）。
 *
 * 安全型不是"没有倾向"，是"底子稳"——它的 `lean` 会按四折抵掉后来的推：
 * 一个底子稳的人被晾十次，也还是会自己走开去干别的。
 * @param state - 她的里子。
 * @returns 生效的风格与强度。
 */
export function effectiveAttachment(state: LifeState): Attachment {
  const base = state.attachment
  const drift = state.attachmentDrift ?? { anxious: 0, avoidant: 0 }
  const resist = base.style === 'secure' ? base.lean * 0.4 : 0
  const anxious = (base.style === 'anxious' ? base.lean : 0) + (drift.anxious ?? 0) - resist
  const avoidant = (base.style === 'avoidant' ? base.lean : 0) + (drift.avoidant ?? 0) - resist
  const best = Math.max(anxious, avoidant)
  if (best < 0.25) return { style: 'secure', lean: Math.min(1, Math.max(0.2, base.style === 'secure' ? base.lean : 0.5)) }
  return { style: anxious >= avoidant ? 'anxious' : 'avoidant', lean: Math.min(1, best) }
}

/**
 * 一件事把依恋往某边推一点。
 *
 * 它跟性格漂移一样是慢变量，但**只走两个方向**：焦虑 / 回避。
 * 被晾多了会往焦虑推，被失信多了会往回避推——这就是"关系经验改变了一个人怎么爱人"。
 * @param state - 她的里子。
 * @param toward - 往哪边。
 * @param delta - 推多少（建议 0.02~0.04）。
 * @returns 新的里子。
 */
export function biasAttachment(state: LifeState, toward: 'anxious' | 'avoidant', delta: number): LifeState {
  const drift = state.attachmentDrift ?? { anxious: 0, avoidant: 0 }
  const next = {
    anxious: toward === 'anxious' ? Math.min(1, (drift.anxious ?? 0) + delta) : drift.anxious ?? 0,
    avoidant: toward === 'avoidant' ? Math.min(1, (drift.avoidant ?? 0) + delta) : drift.avoidant ?? 0,
  }
  return { ...state, attachmentDrift: next }
}

/**
 * 我猜他怎么看我，跟我怎么看他，差多远。
 *
 * 米德的 I / Me：`regard` 是 I（我的判断），`meta` 是 Me（我内化的他的眼光）。
 * 两者有落差，她才可能"在他面前不自在"——落差本身就是戏。
 * @param state - 她的里子。
 * @param who - 谁。
 * @returns 落差；她还没猜过时返回 null（**平台不替她猜**）。
 */
export function metaGap(state: LifeState, who: string = OWNER): number | null {
  const relation = relationOf(state, who)
  if (typeof relation.meta !== 'number') return null
  return (relation.regard ?? 0) - relation.meta
}

/**
 * 认下一件想做的事。
 *
 * 同一句不重复记；最多三条——**一个人同时惦记着十件事，就等于一件没惦记**。
 * 旧的不会被删，只是排后面；她不再提，自然会淡出提示词（只取最近三条）。
 * @param state - 她的里子。
 * @param text - 她自己的话。
 * @param at - 什么时候认下的。
 * @returns 新的里子。
 */
/**
 * **这件想做的事，办成了。**
 *
 * 只认"她自己说的"：反思里写 `[aimdone] 原话`，或者她明说办成了。
 * 平台不替她判"这算不算做成了"——那是她的事（基座第一格）。
 *
 * @param state - 里子。
 * @param said - 她指的哪一件（她自己的原话，按包含关系匹配）。
 * @param at - 什么时候办成的。
 * @returns 新的里子；没匹配上就原样返回。
 */
export function markAimDone(state: LifeState, said: string, at: number): LifeState {
  const key = said.trim().replace(/[「」“”"']/g, '')
  if (key.length < 4) return state
  let hit = false
  const aims = (state.aims ?? []).map(row => {
    if ((row.doneAt ?? 0) > 0) return row
    const text = row.text.replace(/[「」“”"']/g, '')
    if (!text.includes(key) && !key.includes(text.slice(0, Math.min(12, text.length)))) return row
    hit = true
    return { ...row, doneAt: at }
  })
  return hit ? { ...state, aims } : state
}

export function withAim(state: LifeState, text: string, at: number): LifeState {
  const clean = text.trim().slice(0, 80)
  if (clean === '') return state
  if ((state.aims ?? []).some(row => row.text === clean)) return state
  return { ...state, aims: [...(state.aims ?? []), { text: clean, at }].slice(-3) }
}

/**
 * 长出一条新的"情境→反应"。
 *
 * 同一句话不重复记；上限 12 条——**太多就等于没有**，提示词里塞二十条模式，
 * 她只会变成一本行为手册，不再是个人。
 * @param state - 她的里子。
 * @param pattern - 新的那一条。
 * @returns 新的里子。
 */
export function withPattern(state: LifeState, pattern: Pattern): LifeState {
  const existed = state.patterns.some(row => row.when === pattern.when && row.then === pattern.then)
  if (existed) return state
  /**
   * **"是不是新的"由反思那边判，这里只挡一模一样的。**
   *
   * 2026-11-29 15:1x：十二条"她自己看出来的规律"里至少七条是同一个意思
   * （"身上叫了 → 记一条 / 定个钟点 / 坐着等"），堆在提示词最前面，
   * 等于每轮先跟她说十二遍"你就是不动手"。
   *
   * 我先试过在这里按"前八个字相同"去重——**不行**：
   * "身上叫了"和"身上一叫"差一个字，照样进来。这种事代码判不准，
   * 该在反思时就告诉它"你以前看出来的是这些，别换个说法再来一遍"。
   * （见 `companion-reflect` 的 prompt。）
   *
   * 这里只留两道硬闸：一模一样的不重复记；上限八条。
   */
  const next = [...state.patterns, pattern].slice(-8)
  return { ...state, patterns: next }
}

/** 漂移的边界：再怎么变，也只在这条带子里。 */
export const DRIFT_LIMIT = 0.15

/**
 * 一件事把性格推一点点。
 *
 * 为什么这么小：人格稳定是自我成立的前提。一次冒犯只推 0.004，
 * 要连着五年被同一种事撞，才会从"外向 0.80"滑到"不冷不热"。
 * 这就是"慢变量"——它不参与一轮对话的判断，只参与这个人一生的走向。
 * @param state - 她的里子。
 * @param deltas - 每一项推多少（正负都行）。
 * @returns 新的里子（每项夹在 ±DRIFT_LIMIT 内）。
 */
export function driftPersona(state: LifeState, deltas: Record<string, number>): LifeState {
  const next = { ...state.drift }
  for (const [key, delta] of Object.entries(deltas)) {
    const value = (next[key] ?? 0) + delta
    next[key] = Math.max(-DRIFT_LIMIT, Math.min(DRIFT_LIMIT, value))
  }
  return { ...state, drift: next }
}

/**
 * **漂移只走白名单**：哪种事件、推哪几个维度、往哪边推，全写死在这里。
 *
 * 为什么必须写死：有一项 2026 年的研究（Do AI Personas Grow?, arXiv 2608.06485，待核）
 * 指出——让模型自己"因为经历而朝某方向变"，方向保真度很差，
 * 有无人类已知变化方向的事件，漂移速率几乎一样，也就是**它更像噪声，不保方向**。
 *
 * 所以分工跟 feel 一样：
 * 模型负责"**发生了什么**"（被羞辱、被夸到点上、守了约、被晾着），
 * 平台负责"**这该往哪推**"——只有下表这几条路，别的路一律封死。
 */
export type DriftEvent = 'humiliated' | 'praised' | 'kept-word' | 'isolated' | 'betrayed'

export const DRIFT_RULES: Record<DriftEvent, ReadonlyArray<{ readonly dim: string; readonly delta: number }>> = {
  /** 被当东西掂、被羞辱：更警觉，更不顺人。 */
  humiliated: [{ dim: 'neuroticism', delta: 0.004 }, { dim: 'agreeableness', delta: -0.003 }],
  /** 被夸到点上（夸脑子/品味，不是夸乖）：更愿意开口。 */
  praised: [{ dim: 'extraversion', delta: 0.002 }],
  /** 应下的事办成了：更靠得住。 */
  'kept-word': [{ dim: 'conscientiousness', delta: 0.002 }],
  /** 连着好些天没人来说话：话少一点，但更耐得住自己想事。 */
  isolated: [{ dim: 'extraversion', delta: -0.002 }, { dim: 'openness', delta: 0.001 }],
  /** 被失信/被欺骗：更难信人，也更警觉。 */
  betrayed: [{ dim: 'agreeableness', delta: -0.004 }, { dim: 'neuroticism', delta: 0.002 }],
}

/** 把事件翻成增量（只认白名单里的）。 */
export function driftOf(kind: DriftEvent): Record<string, number> {
  const rules = DRIFT_RULES[kind] ?? []
  const out: Record<string, number> = {}
  for (const rule of rules) out[rule.dim] = (out[rule.dim] ?? 0) + rule.delta
  return out
}

/**
 * 锚点校验：她还是不是她。
 *
 * 两个可数的判据，越界只**告警**，不自动回滚——回不回退是人决定的，
 * 平台擅自"纠正"她，等于又替她做了一次主。
 * @param state - 她的里子。
 * @param behavior - 最近若干轮的可数行为（平均字数、反问率）。
 * @returns 告警列表；空数组表示没问题。
 */
export function driftAlerts(
  state: LifeState,
  behavior: { readonly avgWords: number; readonly askedRatio: number; readonly rounds: number },
  temper: Temper,
): string[] {
  const alerts: string[] = []
  const total = Object.values(state.drift).reduce((sum, value) => sum + Math.abs(value), 0)
  if (total >= 0.3) alerts.push(`累计漂移 ${total.toFixed(2)}，已经不小了，该看一眼她跟出生时差多少`)
  for (const [key, value] of Object.entries(state.drift)) {
    if (Math.abs(value) >= 0.12) alerts.push(`${key} 漂了 ${value.toFixed(3)}，快顶到上限（±${DRIFT_LIMIT}）`)
  }
  /** 行为与人格对不上：外向高的人连着十几轮话都很短，或者反过来。 */
  if (behavior.rounds >= 8) {
    const extraversion = (temper.extraversion ?? 0.5) + (state.drift.extraversion ?? 0)
    const expectLong = extraversion >= 0.65
    if (expectLong && behavior.avgWords < 20) {
      alerts.push(`她外向 ${extraversion.toFixed(2)}，可最近 ${behavior.rounds} 轮平均只说 ${behavior.avgWords} 字——要么状态低，要么人格描述跟行为脱节了`)
    }
    if (!expectLong && extraversion <= 0.35 && behavior.avgWords > 90) {
      alerts.push(`她外向只有 ${extraversion.toFixed(2)}，最近却连着说了很多——像不像她自己，值得看一眼`)
    }
  }
  return alerts
}

/** 她给谁留了话，就开始等他的回音。 */
export function awaitPeer(state: LifeState, who: string, now: number): LifeState {
  return { ...state, awaitingPeers: { ...state.awaitingPeers, [who]: now } }
}

/** 他的回音到了：这一笔等账清掉。 */
export function answerPeer(state: LifeState, who: string): LifeState {
  if (state.awaitingPeers[who] === undefined) return state
  const next = { ...state.awaitingPeers }
  delete next[who]
  return { ...state, awaitingPeers: next }
}

/** 等一个人多久算"不等了"（超过就自己放下，不再惦记）。 */
export const AWAIT_GIVE_UP_MS = 4 * 3_600_000

/**
 * 超时的那几笔：她等太久了，自己把这事放下。
 *
 * 为什么要清：人不会无限等。留着这笔账，她三天后还在"等一个回音"，
 * 那不是深情，是程序没收拾干净。
 * @param state - 她的里子。
 * @param now - 现在。
 * @returns 新里子与"放下的人"名单（调用方拿去记日志）。
 */
export function dropStaleWaits(state: LifeState, now: number): { state: LifeState; dropped: string[] } {
  const dropped: string[] = []
  const next: Record<string, number> = {}
  for (const [who, since] of Object.entries(state.awaitingPeers)) {
    if (now - since >= AWAIT_GIVE_UP_MS) dropped.push(who)
    else next[who] = since
  }
  if (dropped.length === 0) return { state, dropped }
  return { state: { ...state, awaitingPeers: next }, dropped }
}

/**
 * 一条关于某人的反思，写回"我怎么看他"。
 *
 * 看法是**慢慢挪的**：一条结论只挪一部分（取 0.5 权重），
 * 免得一句气话把三年的印象全翻了。而且原文留着——她以后凭什么这么看他，查得到。
 * @param state - 她的里子。
 * @param who - 谁。
 * @param regard - 这条结论的态度（-1..1，她自己给的）。
 * @param note - 结论原话。
 * @returns 新的里子。
 */
export function noteRegard(state: LifeState, who: string, regard: number, note: string): LifeState {
  const current = relationOf(state, who)
  const merged = Math.max(-1, Math.min(1, (current.regard ?? 0) * 0.5 + regard * 0.5))
  return withRelation(state, who, {
    ...current,
    regard: merged,
    note: note.slice(0, 120),
    noteAt: Date.now(),
  })
}

/**
 * 一条"我猜他怎么看我"的判断，写回关系。
 *
 * 跟 `noteRegard` 一样慢慢挪：她不会因为一句话就认定"他觉得我蠢"。
 * 但这一层比 regard 更脆——被别人怎么看，人是很敏感的。
 * @param state - 她的里子。
 * @param who - 谁。
 * @param meta - 她猜的那个数（-1..1）。
 * @returns 新的里子。
 */
export function noteMeta(state: LifeState, who: string, meta: number): LifeState {
  const current = relationOf(state, who)
  const previous = typeof current.meta === 'number' ? current.meta : meta
  const merged = Math.max(-1, Math.min(1, (previous ?? 0) * 0.6 + meta * 0.4))
  return withRelation(state, who, { ...current, meta: merged })
}

/**
 * 从她的回复里取出"我真做了什么"那道标记。
 *
 * 为什么要有这道标记：她写"（起身去倒了碗热水，捧手里）"读起来像真做了，
 * 可那只是话。人对"我说了"和"我做了"是分得开的——只说了会承认"我还没去"。
 * 平台不猜她做没做（那是词表），只认她写没写；写了再去对 `self_care` 的手印。
 * @param reply - 她的原话。
 * @returns 去掉标记之后的话，以及她自报做的动作（没写就是空串）。
 */
export function takeDid(reply: string): { readonly text: string; readonly what: string } {
  const hit = /<!--\s*did:([^>]*)-->/i.exec(reply)
  const text = reply.replace(/<!--\s*did:[^>]*-->/gi, '').trim()
  const what = (hit?.[1] ?? '').replace(/\s+/g, ' ').trim().slice(0, 80)
  return { text, what: what.length >= 2 ? what : '' }
}

/** 这人对他的印象（信、防、欠、看法、猜他怎么看我）→ 一段话。 */
export function impressionOf(state: LifeState, who: string = OWNER): string {
  const row = relationOf(state, who)
  const lines: string[] = []
  if (typeof row.regard === 'number') lines.push(`- 我怎么看他：${metaWords(row.regard)}`)
  /**
   * 信任那一行的数字去掉了：`（-0.09）` 是我们的刻度，她读到只会发懵，
   * 或者干脆照着这个数说话——那不是她的判断，是参数。
   */
  if (typeof row.trust === 'number') lines.push(`- 信他到几分：${row.trust >= 0.5 ? '他的话我基本当真' : row.trust >= 0.15 ? '多半能信，还得再看看' : row.trust > -0.15 ? '说不好，听过就算' : '他的话我得打个折'}`)
  if (typeof row.guard === 'string' && row.guard !== '') lines.push(`- 我防他什么：${row.guard}`)
  /**
   * **挂久了的账，不再每小时念一遍。**
   *
   * 一天之内还摆着（那是新账，她确实还惦记）；
   * 过了三天，她心里还有这笔，但不该再顶在眼前——
   * 人不是这么记仇的，日子也不是这么过的。
   */
  if (typeof row.debt === 'string' && row.debt !== '') {
    const ageDays = typeof row.debtAt === 'number' && row.debtAt > 0
      ? (Date.now() - row.debtAt) / 86_400_000
      : 0
    if (ageDays < 3) lines.push(`- 欠着的：${row.debt}`)
  }
  return lines.join('\n')
}

/**
 * 把一条反思里关于某个人的判断写回印象。
 *
 * 看法（regard）慢慢挪，信任也慢慢挪；"防什么""欠什么"是原话，直接覆盖——
 * 但旧的那条由反思本留着（可查"她以前防过他什么"）。
 * @param state - 她的里子。
 * @param who - 谁。
 * @param input - 这条判断里的各项（缺的就不动）。
 * @returns 新的里子。
 */
export function noteImpression(
  state: LifeState,
  who: string,
  input: { readonly regard?: number | undefined; readonly meta?: number | undefined; readonly trust?: number | undefined; readonly guard?: string | undefined; readonly debt?: string | undefined },
): LifeState {
  const current = relationOf(state, who)
  /**
   * 一条什么数都没有的结论，不该凭空造出一个关系条目。
   *
   * 踩过：欧阳克反思里写了"她拿我的讲究开玩笑，我竟觉得受用"，但没打分，
   * 落盘时就生成了一条空的 `黄蓉: {}`——看着像"他对她有看法"，
   * 点开什么都没有。没有数就是没有数，别拿空格子冒充。
   */
  const hasSomething = typeof input.regard === 'number' || typeof input.meta === 'number'
    || typeof input.trust === 'number'
    || (typeof input.guard === 'string' && input.guard !== '')
    || (typeof input.debt === 'string' && input.debt !== '')
  if (!hasSomething) return state
  const merged: RelationState = {
    ...current,
    ...(typeof input.regard === 'number' ? { regard: Math.max(-1, Math.min(1, (current.regard ?? 0) * 0.5 + input.regard * 0.5)) } : {}),
    ...(typeof input.meta === 'number' ? { meta: Math.max(-1, Math.min(1, ((typeof current.meta === 'number' ? current.meta : input.meta) ?? 0) * 0.6 + input.meta * 0.4)) } : {}),
    ...(typeof input.trust === 'number' ? { trust: Math.max(-1, Math.min(1, (current.trust ?? 0) * 0.6 + input.trust * 0.4)) } : {}),
    ...(typeof input.guard === 'string' && input.guard !== ''
      /**
       * 同一句话再记一次，就把时间刷新——**"他又犯了一次"本来就该重新计时。**
       * 新换了一句，同样从今天起算。
       */
      ? { guard: input.guard.slice(0, 60), guardAt: current.guard === input.guard.slice(0, 60) && typeof current.guardAt === 'number' ? current.guardAt : Date.now() }
      : {}),
    ...(typeof input.debt === 'string' && input.debt !== ''
      /** 同一句话再记一次，就把时间刷新（"他又欠了一回"本来就该重新计时）。 */
      ? {
        debt: input.debt.slice(0, 60),
        debtAt: current.debt === input.debt.slice(0, 60) && typeof current.debtAt === 'number' ? current.debtAt : Date.now(),
      }
      : {}),
  }
  return withRelation(state, who, merged)
}

/**
 * 从她的回复里取出"这句话里提到了什么"。
 *
 * 为什么要她自己报：平台的名单只有三类（名册人名、世界物件、地点），
 * 她说"深圳""项目收尾"一律认不出——图里只留一条裸的话，跟谁都不连。
 *
 * 旧项目那边是"分词抽名词 + 元 LLM 顺带分离实体"；我们这里让**她自己标**——
 * 不额外调一次模型，也不会把"她很"当成一个人名。
 * @param reply - 她的原话。
 * @returns 去掉标记之后的话，以及她自报的实体（最多 6 个）。
 */
export function takeEnt(reply: string): { readonly text: string; readonly ents: readonly string[] } {
  const hits = [...reply.matchAll(/<!--\s*ent:([^>]*)-->/gi)]
  const text = reply.replace(/<!--\s*ent:[^>]*-->/gi, '').replace(/\n{3,}/g, '\n\n').trim()
  const ents: string[] = []
  for (const hit of hits) {
    for (const piece of (hit[1] ?? '').split(/[|,，、;；\s]+/)) {
      const clean = piece.trim().slice(0, 16)
      /** 太短（一个字）的不收：那多半是"嗯""行"这类语气，不是实体。 */
      if (clean.length >= 2 && !ents.includes(clean)) ents.push(clean)
    }
  }
  return { text, ents: ents.slice(0, 6) }
}

/** 一次 trace。只增不改，按天分文件。 */
export interface TraceEntry {
  readonly at: number
  /**
   * `act_failed`：她试过，但没成（缸空、袋空）。
   *
   * 为什么单立一种：**失败和"没做过"是两件事。**
   * 没做过的人该被提醒；试过失败的人该被放过——再催一遍，只是逼她撞同一堵墙。
   */
  /**
   * `etch`：这一刻被什么东西撞出了旧事。
   *
   * 记它只为两件事：**冷却**（刚想起过就不再想起）和**可回溯**
   * （老板要问"她怎么突然说这个"，能查到是哪一刻撞的）。
   * 里面**不放记忆内容**——那不该被当成档案调阅。
   */
  /**
   * `intent`：她自己说了"我要去做 X"。
   *
   * 记它只为一件事：**下一轮把她自己的话摆回她面前**。
   * 说了不做，比说得不漂亮糟得多——那是"话"和"人"分成两张皮。
   */
  /**
   * `felt`：她**自己察觉**到身上怎么了（身体保持）。
   *
   * 跟 `desire_cross`（平台算出来的越线）不是一回事：
   * 那个是事实，这个是**她的觉察**——会漏、会晚、会重复。
   */
  readonly kind: 'desire_cross' | 'etch' | 'intent' | 'felt' | 'act_done' | 'act_failed' | 'act_claimed' | 'act_step' | 'probe' | 'stage_up' | 'stage_down' | 'ignored' | 'journal' | 'speak' | 'heard' | 'feel' | 'self_act' | 'dream' | 'sleep' | 'wake' | 'emotion' | 'body' | 'she_reached' | 'desire_conflict' | 'desire_chose' | 'system_clash' | 'swallowed' | 'expect_miss' | 'gave' | 'rule_broken' | 'rule_made' | 'world' | 'lifebook' | 'collapse' | 'doubt'
  readonly summary: string
  readonly payload?: unknown
  /**
   * 这条痕迹是**跟谁**发生的。
   *
   * 不传就是主人。`heard` / `swallowed` / `stage_*` / `feel` 这些
   * 都是"她跟某个人之间"的事，必须分得开；`body` / `emotion` / `dream`
   * 是她自己的，不需要 who。
   */
  readonly who?: string | undefined
}

/**
 * 同一个人的里子，写入要排队。
 *
 * 踩过：08:39 她（欧阳克那次）在自主动作里读了一份 life，08:40 反思又读了一份、
 * 写了新关系；自主动作跑完拿着**旧的那一份**落回去，反思刚写的 `黄蓉` 条目就没了。
 * 单线程不等于安全——异步 IO 之间照样会交错。
 *
 * 所以"读—改—写"这一整段要串在一条链上：后来的人读到的永远是前一个人写完的样子。
 * @param key - 排队键（一个人一条链）。
 * @param fn - 读改写那一段。
 * @returns fn 的结果。
 */
const lifeQueues = new Map<string, Promise<unknown>>()

export function serialLife<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const prev = lifeQueues.get(key) ?? Promise.resolve()
  const next = prev.then(fn, fn)
  lifeQueues.set(key, next.then(() => undefined, () => undefined))
  return next
}

/** 她的家：一个人的所有文件都在这个目录下。 */
export function lifeDir(root: string, entityId: string): string {
  return join(root, entityId)
}

/** 本地日期键（YYYY-MM-DD）。 */
export function localDay(at: number): string {
  /** 钉在她的时区上：换台 UTC 的机器，同一天不该变成两天。 */
  return dayOf(at)
}

/**
 * 读她的里子；没有就按初值建一份。
 *
 * 为什么第一次给“熟了”而不是“还生”：她是老板亲手造的人，不是街上遇到的陌生人。
 * @param root - 陪伴型根目录。
 * @param entityId - 实体 id。
 * @param now - 现在。
 */
export async function readLife(root: string, entityId: string, now = Date.now()): Promise<LifeState> {
  const db = stateDb(stateStoreFile(root, entityId))
  const stored = readStateJson(db, 'life_state', entityId)
  /**
   * 库里有就用库。库里没有才去看旧文件——**看一次就搬进来**，
   * 之后文件只作为备份留在原地（不读、不写、不删）。
   */
  let source = stored
  if (source === null) {
    const legacy = await readFile(join(lifeDir(root, entityId), 'life.json'), 'utf8').catch(() => '')
    if (legacy.trim() !== '') {
      try {
        JSON.parse(legacy)
        writeStateJson(db, 'life_state', entityId, now, legacy)
        source = legacy
      } catch { source = null }
    }
  }
  try {
    const raw = JSON.parse(source ?? '{}') as Partial<LifeState>
    const base = EMPTY_LIFE(entityId, now)
    return {
      ...base,
      ...raw,
      desires: { ...base.desires, ...raw.desires },
      relations: relationsOf(raw, base, now),
      sleep: { ...base.sleep, ...raw.sleep },
      lastSnapAt: typeof raw.lastSnapAt === 'number' ? raw.lastSnapAt : 0,
      drift: typeof raw.drift === 'object' && raw.drift !== null ? raw.drift : {},
      attachment: raw.attachment ?? base.attachment,
      attachmentDrift: raw.attachmentDrift ?? base.attachmentDrift,
      patterns: Array.isArray(raw.patterns) ? raw.patterns : [],
      aims: Array.isArray(raw.aims) ? raw.aims : [],
      awaitingPeers: typeof raw.awaitingPeers === 'object' && raw.awaitingPeers !== null ? raw.awaitingPeers : {},
      unpaid: Array.isArray(raw.unpaid) ? raw.unpaid : [],
      style: {
        recentFillers: Array.isArray(raw.style?.recentFillers) ? raw.style.recentFillers : [],
        recentHeads: Array.isArray(raw.style?.recentHeads) ? raw.style.recentHeads : [],
        recentEnds: Array.isArray(raw.style?.recentEnds) ? raw.style.recentEnds : [],
        recentActions: Array.isArray(raw.style?.recentActions) ? raw.style.recentActions : [],
        recentWords: Array.isArray(raw.style?.recentWords) ? raw.style.recentWords : [],
      },
      emotion: {
        now: { ...base.emotion.now, ...raw.emotion?.now },
        mood: { ...base.emotion.mood, ...raw.emotion?.mood },
      },
    } as LifeState
  } catch {
    return EMPTY_LIFE(entityId, now)
  }
}

/** 原子写：先写临时文件再改名，半截文件不会出现在磁盘上。 */
export async function writeLife(root: string, state: LifeState): Promise<void> {
  /**
   * **UPSERT 一行，不写文件。**
   *
   * 以前是"写临时文件 + rename"：不会写断，但没有事务、没法比较两次状态、
   * 更没法回答"她这周情绪怎么走的"（那要靠下面的情绪采样表）。
   * 现在整块状态一行存下，写就是一次原子的替换。
   */
  const db = stateDb(stateStoreFile(root, state.entityId))
  writeStateJson(db, 'life_state', state.entityId, state.updatedAt, JSON.stringify(state))
  /** 顺手记一个情绪采样点：曲线要有数据才画得出来。 */
  sampleEmotion(db, state.entityId, state.updatedAt, state.emotion.now, 'state')
}

/** 记一条痕迹（按天一个文件，只追加）。 */
/**
 * 往一个文件末尾追加一行：**只追加，不读改写**。
 *
 * 踩过（2026-11-21，同一天两回）：
 * 原来是 `读全量 → 拼一行 → 整个文件覆盖写`。两个后果都真发生了——
 * 一、并发写互相覆盖：A 读到 X、B 读到 X，A 写 `X+A`、B 写 `X+B`，A 那条就没了；
 * 二、进程在 `writeFile` 中途被杀，**文件从中间断掉**。妲己当天的 trace 里
 *    就留着一条半截 JSON，把整天的证据切成了两截。
 *
 * 换成 `appendFile`（O_APPEND，内核层面追加）+ 进程内同一文件串行排队：
 * 既不覆盖，也不会截断。
 *
 * @param file - 目标文件（父目录由调用方建好）。
 * @param line - 已经拼好的一整行（要带结尾换行）。
 */
const appendLocks = new Map<string, Promise<unknown>>()

export async function appendLine(file: string, line: string): Promise<void> {
  const previous = appendLocks.get(file) ?? Promise.resolve()
  const next = previous.then(() => appendFile(file, line, 'utf8')).catch(() => undefined)
  appendLocks.set(file, next)
  await next
}


export async function appendTrace(root: string, entityId: string, entry: TraceEntry): Promise<void> {
  /**
   * **进库，不写文件。**
   *
   * 踩过：原来是"读全量 → 拼一行 → 整个文件覆盖写"，
   * 并发会互相覆盖、进程被杀会写出半行——今天一整天的痕迹从 276 条掉到 179 条，
   * 19:35 到 20:19 那一场全没了。SQLite 一次 INSERT 就是原子的，
   * 不需要我再自己发明"追加"。
   */
  const db = stateDb(stateStoreFile(root, entityId))
  insertTrace(db, entityId, entry === undefined ? entry : { ...entry, who: entry.who ?? impliedWho(entry.kind) })
}

/**
 * **哪些痕迹"跟人有关"。**
 *
 * 不是所有事都该挂上一个人的名字：
 *
 * - **跟人有关**：听见什么、说了什么、咽下什么、心里动没动、关系升降。
 *   这些事离开"对谁"就不成立。
 * - **她自己的**：心跳、情绪、做梦、睡觉、日记、自己做的事。
 *   这些事她一个人也会发生，挂上"跟谁"反而是错的——
 *   难道"心跳 58"是对某个人心跳 58 吗。
 *
 * 旧调用点不传 `who`，靠这个函数兜底（现阶段只有一个人，就是他）。
 * 将来多用户时，`heard` / `speak` 这类要在调用点显式传。
 */
function impliedWho(kind: string): string | undefined {
  switch (kind) {
    case 'heard':
    case 'speak':
    case 'swallowed':
    case 'feel':
    case 'desire_cross':
    case 'stage_up':
    case 'stage_down':
    case 'probe':
    case 'ignored':
    case 'expect_miss':
    case 'gave':
    case 'she_reached':
    case 'system_clash':
      return USER_ID
    default:
      return undefined
  }
}

/**
 * 读**某个人**留下的痕迹。
 *
 * 为什么要有这个而不只是 `readTrace`：她说"我等你很久了"这句话，
 * 得知道是对谁说的。全部混在一起，加第二个人就串了。
 *
 * @param root - companions 目录。
 * @param entityId - 她的名字。
 * @param who - 谁的痕迹（原始 handle，会过 `whoOf` 归一）。
 * @param sinceHours - 往回几小时。
 */
export async function readTraceBy(
  root: string,
  entityId: string,
  who: string,
  sinceHours = 24 * 7,
  now = Date.now(),
): Promise<TraceEntry[]> {
  const db = stateDb(stateStoreFile(root, entityId))
  /**
   * **读旧账时，历史别名一起认。**
   *
   * 2026-12-14 之前他的痕迹 `who` 写的是「赵甲」；之后写的是 `USER_ID`。
   * 只按 `USER_ID` 查，昨天以前那些"他说过的话"就一条也读不到。
   */
  const id = whoOf(who)
  const query = id === USER_ID ? [USER_ID, ...LEGACY_WHO_ALIASES] : id
  return selectTrace(db, entityId, now - sinceHours * 3_600_000, now, 5_000, query) as TraceEntry[]
}

/** 读最近若干小时的痕迹（追问/升级理由都靠它对外解释）。 */
export async function readTrace(root: string, entityId: string, sinceHours = 24, now = Date.now()): Promise<TraceEntry[]> {
  const db = stateDb(stateStoreFile(root, entityId))
  return selectTrace(db, entityId, now - sinceHours * 3_600_000, now).map(row => ({
    at: row.at,
    kind: row.kind as TraceEntry['kind'],
    summary: row.summary,
    ...(row.payload === undefined ? {} : { payload: row.payload }),
    /**
     * **`who` 也要带走。**
     *
     * 2026-11-23 23:18 踩到：库里写进去了，但这里 map 成新对象时只挑了三样，
     * `who` 被丢在半路——上层永远读不到"这句话是谁说的"，
     * 而库里其实是对的。**写对了、读丢了，比没写还难查。**
     */
    ...(row.who === undefined || row.who === '' ? {} : { who: row.who }),
  })) as TraceEntry[]
}

/**
 * 一句她答应过、还没兑现的话。
 *
 * 为什么要单独记：`她说了"我去翻"` 和 `她真去翻了` 是两件事，
 * 而"说了不做"正是最像假人的地方——上一段对话里她就说过"我去翻几条下午的新鲜事"，
 * 然后没了。平台不替她办，只负责**在下一轮把她自己说过的话摆到她面前**。
 */
export interface Pledge {
  readonly id: number
  /** 她原话里要做的那件事（她自己给的，不是平台猜的）。 */
  readonly text: string
  readonly at: number
  /** 兑现的时刻；0 = 还没。 */
  readonly doneAt: number
  /** 提醒过几次（超过 2 次就不再提，省得变唠叨）。 */
  readonly reminded: number
  /**
   * **纸在不在她手上。**
   *
   * 2026-11-28 17:54 老板贴的对话：
   *   "书铺推来一部残卷，三天三十文，纸还没到我手上。"
   *   "问了掌柜两遍，他就一句'三天三十文'，卡在哪步我没问出来。"
   *
   * 她说的是真的。`takeCopyWork` 只写了一条"应下抄那部残卷"的账，
   * **纸上一个字都没记**，而那句"老板把一叠纸推过来"是平台写在代码里的一句台词。
   * 于是她手里永远没有纸，也永远抄不成——话说了，世界没动。
   */
  readonly hasPaper?: boolean
  /**
   * **抄到第几页了。**
   *
   * 接活到交稿之间原本**没有"抄"这个动作**：只有"接"和"交"。
   * 中间那三天她做什么都行，纸在那里一动不动——那不是一条链，是三截断的。
   * 现在：每抄一段 +1，抄满三段才交得出去。
   */
  readonly copied?: number
  /**
   * **这件事什么时候到期**（0 = 没有期限）。
   *
   * 2026-11-26 19:49 —— 第三步"一件必须"：书铺那部残卷三天要交。
   *
   * 没有期限的承诺，只是一句好话：可以无限往后推。
   * 有了期限，它才是一件**会过去的事**——这才是"必须"的来源，
   * 不是平台催她，是**时间会到**。
   */
  readonly dueAt?: number
}

/** 承诺本：一人一份。最多留 20 条，旧的挤掉。 */
export function promiseFile(root: string, entityId: string): string {
  return join(lifeDir(root, entityId), 'promises.json')
}

/** 读承诺本（坏了当空）。 */
export async function readPromises(root: string, entityId: string): Promise<Pledge[]> {
  try {
    const raw = JSON.parse(await readFile(promiseFile(root, entityId), 'utf8')) as unknown
    return Array.isArray(raw)
      ? (raw.filter(row => row !== null && typeof (row as Pledge).text === 'string') as Pledge[])
        .map(row => {
          const due = (row as { dueAt?: unknown }).dueAt
          return typeof due === 'number' && Number.isFinite(due) ? { ...row, dueAt: due } : row
        })
      : []
  } catch {
    return []
  }
}

/** 写承诺本（原子写）。 */
export async function writePromises(root: string, entityId: string, rows: readonly Pledge[]): Promise<void> {
  await mkdir(lifeDir(root, entityId), { recursive: true })
  const file = promiseFile(root, entityId)
  const temp = `${file}.${process.pid}.tmp`
  await writeFile(temp, JSON.stringify(rows.slice(-20), null, 2), 'utf8')
  await rename(temp, file)
}

/**
 * 还没兑现的那些，变成一段“你自己说过的话”。
 *
 * 只陈述事实，不给台词：她可以现在去办，也可以承认自己忘了，也可以岔开——
 * 三条路都是她的。平台唯一坚持的是：**这句话不许她当作没说过**。
 * @param rows - 承诺本。
 * @param now - 现在。
 * @returns 一段可放进系统提示的话；没有就空串。
 */
export function promisePrompt(rows: readonly Pledge[], now: number): string {
  /**
   * **有期限的活，不该被"提醒三次"从眼前抹掉。**
   *
   * 2026-11-28 19:0x 真机：黄蓉接了抄书的活（三天三十文），
   * 到第三轮之后提示词里**再也不提这件事**了——因为"摆到眼前就算提醒过"，三次封顶。
   * 于是她只剩嘴上记得"纸还在掌柜柜里"，账上那叠纸、那三天、那三十文，全从眼前消失。
   *
   * 限次是为了防唠叨（没期限的碎事，提三次够了）；
   * 但**有 deadline 的是一件会过去的事**，它不该因为"说过了"就不存在。
   */
  const open = rows.filter(row => row.doneAt === 0 && ((row.dueAt ?? 0) > 0 || row.reminded < 3))
  if (open.length === 0) return ''
  const lines = open.map((row, index) => {
    const hours = Math.floor((now - row.at) / 3_600_000)
    const when = hours < 1 ? '刚才' : hours < 24 ? `${hours} 小时前` : `${Math.floor(hours / 24)} 天前`
    /**
     * **有期限的，把期限说出来。**
     *
     * 只说事实：还剩多久、或者已经过了多久。不说"你该抓紧"。
     * 过了期限也不加责备——**时间已经替它说过话了**。
     */
    const due = row.dueAt ?? 0
    const dueText = due <= 0
      ? ''
      : due > now
        ? `，还差 ${Math.max(1, Math.round((due - now) / 3_600_000))} 个钟头到期`
        : `，期限已经过了 ${Math.max(1, Math.round((now - due) / 3_600_000))} 个钟头`
    /**
     * **东西在不在手上、做到哪一步了，得说出来。**
     *
     * 2026-11-28 17:54 真机：黄蓉接了抄书的活，账上 `hasPaper: true` 了，
     * 可她还是一遍遍说"纸还压在掌柜柜里"——因为提示词里只有"你说过要做「抄那部残卷」"，
     * **没有一个字告诉她纸已经在手上、抄到第几段了。**
     *
     * 账上有、她看不见，等于没有。
     */
    const stage = row.hasPaper === false
      ? '（东西还没到你手上）'
      : typeof row.copied === 'number' && row.copied > 0
        ? `（已经做到第 ${row.copied} 步，共 3 步）`
        : ''
    return `${index + 1}. ${when}你说过要做「${row.text}」${dueText}${stage}——到现在还没办。`
  })
  return [
    '【你自己说过的话】',
    ...lines,
    '这些是你自己应下的。你可以现在去办，也可以承认自己忘了或者不想办；但别当没说过。'
      + '真办了，在回话最后单独一行写 <!--done:编号-->；这次还不办，就什么都不用写。',
  ].join('\n')
}

/**
 * **哪些事已经过期了，还没办。**
 *
 * 2026-11-26 20:07 —— 世界模型：**截止 + 惰性结算。**
 *
 * 不设定时器：三天后的事不挂任务，只存一个 `dueAt`；
 * 等有人问、或 tick 走到，再用 `now − dueAt` 一次算出"晚了多久"。
 * 这样她不在的时候世界也在走，成本近乎零。
 *
 * @param rows - 承诺本。
 * @param now - 现在。
 * @returns 已经过了期限、还没兑现的那几条（按期限排，最久的在前）。
 */
export function overdueOf(rows: readonly Pledge[], now: number): Pledge[] {
  return rows
    .filter(row => row.doneAt === 0 && (row.dueAt ?? 0) > 0 && now > (row.dueAt ?? 0))
    .sort((left, right) => (left.dueAt ?? 0) - (right.dueAt ?? 0))
}

/**
 * 她的状态库。
 *
 * 一个实体一个库文件，放在这个实体的目录里——和 `life.json` / `body.json` 并排。
 * 以后可以把生活状态也搬进来，那时文件就只剩"世界设定"（role.json / places.json）。
 */
export function stateStoreFile(root: string, entityId: string): string {
  return joinPath(lifeDir(root, entityId), 'state.db')
}

/** 当天的日记路径（**已废弃**：日记进库了，留着只为迁移旧文件）。 */
export function journalFile(root: string, entityId: string, day: string): string {
  return join(lifeDir(root, entityId), 'journal', `${day}.md`)
}

/** 追加一行日记。 */
export async function appendJournal(
  root: string,
  entityId: string,
  day: string,
  time: string,
  text: string,
): Promise<void> {
  const db = stateDb(stateStoreFile(root, entityId))
  /** `at` 用"当天 + 这个时刻"拼一个时间戳，排序才稳。 */
  const stamp = Date.parse(`${day}T${time.length === 5 ? time : '00:00'}:00`) || Date.now()
  insertJournal(db, entityId, day, stamp, time, text)
}

/** 读某天日记（没有就是空串）。 */
export async function readJournal(root: string, entityId: string, day: string): Promise<string> {
  const db = stateDb(stateStoreFile(root, entityId))
  return selectJournal(db, entityId, day)
}

/** 最近几天的日记（从新到旧），没有的跳过。 */
export async function recentJournal(
  root: string,
  entityId: string,
  days = 3,
  now = Date.now(),
): Promise<{ day: string; text: string }[]> {
  const rows: { day: string; text: string }[] = []
  for (let offset = 0; offset < days; offset += 1) {
    const day = localDay(now - offset * 86_400_000)
    const text = await readJournal(root, entityId, day)
    if (text.trim() !== '') rows.push({ day, text: text.trim() })
  }
  return rows
}

/* ------------------------------------------------------------------ *
 * 需求冲突：两头都在拉你
 * ------------------------------------------------------------------ */

/**
 * 一条"她此刻被两头拉着"的冲突。
 *
 * 为什么非要有这一层：八个欲望各涨各的，**从来不会打架**，
 * 所以她的行为看起来总是"顺手做最想做的那个"——那不是人，那是求最大值。
 * 真实的张力恰恰来自**两个都想要，只能顺一样**，而放弃的那一份会留着。
 */
export interface DesireConflict {
  /** 照顾自己那一头（吃、喝、歇、清静）。 */
  readonly care: { readonly key: DesireKey; readonly value: number }
  /** 想找人那一头（好奇、归属、被看重、想被要）。 */
  readonly reach: { readonly key: DesireKey; readonly value: number }
}

/** 两头都到这个份上才叫"拉着"，不然只是"有点想"。 */
const CONFLICT_FLOOR = 0.55

/**
 * 看她现在是不是被两头拉着。
 *
 * 只做**发现**，不做裁决——**选哪个永远是她的事**。
 * 平台这里只回答一个问题："此刻是不是有两件事同时要她？"
 *
 * @param state - 她的里子。
 * @returns 冲突，或者 null（不冲突）。
 */
export function conflictOf(state: LifeState): DesireConflict | null {
  const pick = (outlet: 'care' | 'reach'): { key: DesireKey; value: number } | null => {
    let best: { key: DesireKey; value: number } | null = null
    for (const key of Object.keys(DESIRES) as DesireKey[]) {
      if (DESIRES[key].outlet !== outlet) continue
      const value = state.desires[key] ?? 0
      if (value < CONFLICT_FLOOR) continue
      if (best === null || value > best.value) best = { key, value }
    }
    return best
  }
  const care = pick('care')
  const reach = pick('reach')
  if (care === null || reach === null) return null
  return { care, reach }
}

const CONFLICT_LABEL: Record<DesireKey, string> = {
  hunger: '饿',
  thirst: '渴',
  fatigue: '乏，想歇',
  bladder: '想解手',
  cleanliness: '想洗一洗',
  comfort: '想清静一会儿',
  curiosity: '想出去看点新的',
  belonging: '想有人在身边',
  recognition: '想被人当回事',
  intimacy: '想被人要',
}

/**
 * 把冲突说给她听。
 *
 * **只陈述两头都在拉，不指路。** 一句"应该先顾自己"或"其实你更想见他"，
 * 都是平台替她做了选择——那是这套东西最不该越的线。
 *
 * @param conflict - 冲突。
 * @returns 可直接放进提示词的一段。
 */
export function conflictPrompt(conflict: DesireConflict): string {
  return [
    '【两头都在拉你】',
    `你身上有两件事同时要：`,
    `- ${CONFLICT_LABEL[conflict.care.key]}（${conflict.care.key}）`,
    `- ${CONFLICT_LABEL[conflict.reach.key]}（${conflict.reach.key}）`,
    '两样都真，可这会儿只能顺一样。顺了哪样，另一样就还欠着——那不是你的错，是人就这么窄。',
    '选哪个不由平台定，也不由"更强烈"定。你怎么选都行；选了之后，心里那笔欠账是你自己的。',
  ].join('\n')
}

/* ------------------------------------------------------------------ *
 * 双系统：身上一股劲，心里一本账
 * ------------------------------------------------------------------ */

/**
 * 快系统（身体）和慢系统（账）各要什么。
 *
 * 这两样经常不一致，而**人对自己的惊讶，多半来自这种不一致**：
 * "我知道该走了，可我没走"——那句话里没有谁是错的，是两个系统在抢方向盘。
 */
export interface SystemClash {
  /** 身上要什么：往他那边去 / 往后退 / 没什么。 */
  readonly fast: 'approach' | 'avoid' | 'steady'
  /** 心里那本账说什么。 */
  readonly slow: 'approach' | 'avoid' | 'steady'
  /** 两边方向相反，才叫"打架"。 */
  readonly clash: boolean
  readonly fastWhy: string
  readonly slowWhy: string
}

/**
 * 看这一下是不是"身上和账打架"。
 *
 * 三条判据全部来自已有的数，不新增任何猜测：
 * - 快：唤起、催产素、力气、皮质醇（身体的趋近/回避反射）
 * - 慢：regard、trust、guard、档位（她记下的账）
 *
 * **它只诊断冲突，不裁决。** 谁压过谁，是她那一刻的事——
 * 平台要是替她加权，前面所有"她自己定"就都是演的。
 *
 * @param body - 此刻的身体。
 * @param relation - 她跟他的关系账。
 * @returns 两股劲，以及它们是否相反。
 */
export function clashOf(
  body: {
    readonly physiology: { readonly arousal: number; readonly strength: number }
    readonly hormones: { readonly oxytocin: number; readonly cortisol: number }
  },
  relation: {
    readonly regard?: number | undefined
    readonly trust?: number | undefined
    readonly guard?: string | undefined
    readonly guardAt?: number | undefined
    readonly stage: RelationStage
  },
  /** 现在。**不给就不衰减**（老账没有时间戳，只能当它刚发生）。 */
  now = Date.now(),
): SystemClash {
  const p = body.physiology
  const h = body.hormones

  /**
   * 快系统：不看理由，只看身上的趋近/回避。
   * 催产素高是"想过去"；皮质醇高是"想退开"；两样都高就是身体自己在拧。
   */
  const pull = h.oxytocin * 1.1 + p.arousal * 0.5
  const push = h.cortisol * 0.9 + (1 - p.strength) * 0.4
  const fast: SystemClash['fast'] = pull > push + 0.25 ? 'approach'
    : push > pull + 0.25 ? 'avoid'
      : 'steady'
  const fastWhy = fast === 'approach'
    ? '身上想往他那边去'
    : fast === 'avoid' ? '身上想往后退' : '身上没什么动静'

  /**
   * 慢系统：账本怎么记。看的是她给他打的看法、信他到几分、防着什么。
   * **这不是"理智"，是"她记得的事"**——账也可能是错的，但那是她自己的账。
   */
  /**
   * **防备会淡。**
   *
   * 7 天之内满权重；之后按天线性衰减，30 天到 0。
   * 不是"原谅"，是**人本来就会把旧事放下一点**——尤其一件小事被记了整整一个月的时候。
   * 衰减后 `guard` 原文还留着（她记得那件事），只是不再天天拿它否决身体。
   */
  const guardText = (relation.guard ?? '').trim()
  /**
   * **老账没有时间戳的，一律当旧账。**
   *
   * 理由：这套机制以前不记时间，所以"没有时间"既可能是昨天、也可能是上个月。
   * 把它当成"刚发生"（原来的写法）会让一句旧话永久否决身体——
   * 老板复盘妲己时看到的"一天打架几十次"就是这么来的。
   * 反过来当"已经很久"最多是少记一次仇；两害相权，取轻的那个。
   * 从 2026-11-24 起写的新账都带 `guardAt`，按真实天数算。
   */
  const guardAgeDays = relation.guardAt === undefined
    ? (guardText === '' ? 0 : 30)
    : Math.max(0, (now - relation.guardAt) / 86_400_000)
  const guardWeight = guardAgeDays <= 7 ? 1 : Math.max(0, 1 - (guardAgeDays - 7) / 23)
  const guarded = guardText !== '' && guardWeight > 0.05
  const score = (relation.regard ?? 0) * 0.6 + (relation.trust ?? 0) * 0.4 - (guarded ? 0.15 * guardWeight : 0)
  /** 有防备本身（guard 非空）就该算"账还没翻过去"——不一定要等到看法很难看。 */
  const slow: SystemClash['slow'] = score < -0.1 ? 'avoid'
    : score > 0.1 ? 'approach'
      : 'steady'
  const baseWhy = slow === 'avoid'
    ? `你那本账还没翻过去${guarded ? '（防着他那句「' + guardText.slice(0, 12) + '」）' : ''}`
    : slow === 'approach' ? '你那本账上他没什么亏欠' : '你那本账没什么可记的'
  /** 账淡了也要说清"记得，只是不压人了"——不说的话，她会以为自己忘了个干净。 */
  const slowWhy = baseWhy + (guardText !== '' && !guarded ? '——那件事还在，只是已经不天天压着你了' : '')

  const clash = (fast === 'approach' && slow === 'avoid') || (fast === 'avoid' && slow === 'approach')
  return { fast, slow, clash, fastWhy, slowWhy }
}

/**
 * 把"打架"说给她听。
 *
 * **只陈述两股劲，不指定谁赢。**
 * 一句"你其实心里想留"，或者"理智点"，都是平台替她做了那个决定——
 * 而这个决定恰恰是这套东西唯一不能代劳的。
 *
 * @param clash - 诊断结果。
 * @returns 一段可放进提示词的话；不冲突就是空串。
 */
export function clashPrompt(clash: SystemClash): string {
  if (!clash.clash) return ''
  return [
    '【两股劲在打架】',
    `- ${clash.fastWhy}，是身上先有的，讲不出理由。`,
    `- ${clash.slowWhy}，是慢慢记下来的，也讲得出理由。`,
    '两样都是你的。谁压过谁，这会儿你自己说了算——**不是哪边更"对"，是你这一下更认哪边**。',
  ].join('\n')
}


/* ------------------------------------------------------------------ *
 * 收回去的话
 * ------------------------------------------------------------------ */

/**
 * 她自己说出口的"收话"。
 *
 * 为什么只认这几个词：**这是她自己承认的收敛点**，不是平台猜的回避。
 * "算了""不说了""没什么""当我没问""不提了"——这五个说法本身就是在收话，
 * 不依赖任何上下文判断。平台记下来，但**不追问、不解释、不提示她"你在回避"**。
 *
 * 它记的是"这一句她收住了"，不是"她回避了什么"。
 * 后者只有她自己知道，要等她在反思里自己说出来。
 */
const SWALLOW_WORDS = ['算了', '不说了', '没什么', '当我没问', '不提了', '就这样吧'] as const

/**
 * 看这句里有没有她自己收的话。
 *
 * @param text - 她的回复。
 * @returns 命中的那个说法，或者 null。
 */
export function swallowOf(text: string): string | null {
  for (const word of SWALLOW_WORDS) {
    if (text.includes(word)) return word
  }
  return null
}


/* ------------------------------------------------------------------ *
 * 她往外给的
 * ------------------------------------------------------------------ */

/**
 * 有两种"有分量的事"，平台以前只认一种。
 *
 * - **被撞到**：一句话戳到她，她躲不及，写下 `<!--feel:-->`。妲己是这种。
 * - **多给一点**：她本来可以只接话、不给东西，可这一次她多添了一句真心话、
 *   多让了一步、多添了一次茶。李师师是这种。
 *
 * 二等人物的毛病不是"不动情"，是**她不动声色的方式让平台根本认不出**——
 * 24 轮对话只攒下 1 件"有分量的事"，于是关系永远停在"熟"。
 * 修法不是逼她写 feel（那是改她的性格），是**给她一个跟她人设对齐的入口**。
 *
 * 她自己写一句"多给了什么"，平台只记账，不评深浅。
 */
export interface GaveNote {
  readonly what: string
}

/**
 * 她多给了什么。
 *
 * @param text - 她的回复（已剥掉其他标记）。
 * @returns 去掉标记后的文本，和那句"多给了什么"（没有就是空串）。
 */
export function takeGave(text: string): { text: string; gave: string } {
  const hit = /<!--\s*gave:\s*([^>]{1,80})-->/i.exec(text)
  if (hit === null) return { text, gave: '' }
  return {
    text: text.replace(hit[0], '').trim(),
    gave: (hit[1] ?? '').trim().slice(0, 80),
  }
}

/**
 * 记一次"我自己做成了"。
 *
 * 只有**动手做的长事**算数——开口求助不算，说一句话不算。
 * 而且会衰减：一年半不做，那份底气折半（跟别的量一样，搁着会淡）。
 *
 * @param state - 她的里子。
 * @param at - 现在。
 * @returns 新的里子。
 */
export function noteMastery(state: LifeState, at: number): LifeState {
  const before = state.mastery ?? { count: 0, lastAt: at }
  /** 每 180 天折半一次——搁着会淡，但不归零。 */
  const idleDays = Math.max(0, (at - before.lastAt) / 86_400_000)
  const decayed = before.count * Math.pow(0.5, idleDays / 180)
  return { ...state, mastery: { count: Math.min(99, decayed + 1), lastAt: at } }
}


/**
 * **她自己弄成过的事。**
 *
 * 2026-11-25 21:10 查到的一条最狠的（Eisenberger 1992）：
 * 被强化的高努力会把"努力感"变成次级强化物；**只强化低努力，就是在训练懒**。
 *
 * 在她这儿正好是反的：开口求助每次都有回音（他立刻应），
 * 自己动手每次都没人看见（他不在，平台也不提）。所以"求助"那条路越走越宽。
 *
 * 这一段只做一件事：**把做成的摆在她眼前**。
 * 不夸、不奖励、不说"你真棒"——那是外部打分，会把她训成演员。
 * 只陈述：前几天你提过水、煮过粥、糊过窗。
 *
 * @param rows - 最近的 trace。
 * @param now - 现在。
 * @param limit - 最多几条。
 * @returns 一段话；没做成过就空串。
 */
export function masteryPrompt(
  rows: readonly { readonly at: number; readonly kind: string; readonly summary: string; readonly payload?: unknown }[],
  now: number,
  limit = 3,
): string {
  const did = rows
    .filter(row => row.kind === 'act_done')
    .filter(row => {
      const payload = row.payload as { id?: string; kind?: string } | undefined
      /**
       * **新旧两种记录都认。**
       *
       * 旧通道（`self_care`）写的是 `kind: 'eat'`，新通道（`act`）写的是 `id: 'cook'`。
       * 只认新的，她 18:35 那锅真煮过的粥就看不见了——那正是"自己弄成过"的第一笔。
       */
      const id = payload?.id ?? ''
      const legacy = payload?.kind ?? ''
      return ['cook', 'draw', 'bathe', 'wash', 'tidy', 'pasteWindow'].includes(id)
        || ['eat', 'drink', 'bathe', 'wash', 'tidy', 'empty'].includes(legacy)
    })
    .slice(-limit)
  if (did.length === 0) return ''
  const line = (at: number): string => {
    const days = Math.floor((now - at) / 86_400_000)
    if (days <= 0) return '今天'
    if (days === 1) return '昨天'
    return `${days} 天前`
  }
  return [
    '【你自己弄成的】',
    ...did.map(row => `· ${line(row.at)}你自己${row.summary.replace(/^[^：]*：/, '').slice(0, 30)}`),
  ].join('\n')
}
