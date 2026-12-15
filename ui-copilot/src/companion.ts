/**
 * 陪伴型的心跳：**她什么时候不该说话**。
 *
 * 这是陪伴和"定时问候机器人"唯一的分界线：
 * 到点了不等于该说话；没有新消息也不等于必须沉默。
 * 每一次心跳，她都要先判断一次——**判断本身要留痕**，
 * 否则我们永远分不清"她决定不说"和"她根本没被叫醒"。
 *
 * 这一版刻意只做三件事：
 * 1. 心跳（多久看一次）；
 * 2. 判断（现在该不该开口）；
 * 3. 记录（醒 / 静 / 开口）。
 *
 * 它**不做**的是：替她说话。说话还是她自己的事，我们只负责叫醒，
 * 并且给她一条事实（"多久没说话了"），不给她台词。
 *
 * 边界先说清：这仍然是"外部叫醒"——真正的主动性要等循环内部有这条路。
 * 但先把"能不能闭嘴"跑通，才知道那条路该怎么修。
 *
 * @module ui-copilot/companion
 */

/** 一次心跳的判断结果。 */
export type BeatVerdict = 'quiet' | 'speak'

/** 心跳需要的、全部来自事实的输入。 */
export interface BeatFacts {
  /** 距上次老板说话多久（毫秒）；从没说过就是 null。 */
  readonly sinceLastUserMs: number | null
  /** 今天她已经主动开过几次口。 */
  readonly spokeToday: number
  /** 上次是她主动开口、而老板没接（没回话）。 */
  readonly lastAttemptIgnored: boolean
  /** 现在几点（0-23），深夜不该打扰。 */
  readonly hour: number
}

/** 心跳的节奏与门槛（都能调，不改代码）。 */
export interface RhythmConfig {
  /** 多久醒一次看一眼。 */
  readonly tickMs: number
  /** 老板安静多久之后，才允许她主动开口。 */
  readonly quietAfterMs: number
  /** 一天最多主动开口几次。 */
  readonly maxSpokePerDay: number
  /** 深夜区间：这个点之后、那个点之前不开口（24 小时制）。 */
  readonly quietHours: readonly [number, number]
}

export const DEFAULT_RHYTHM: RhythmConfig = {
  /**
   * **十分钟一拍，不是半小时。**
   *
   * 2026-11-28 00:41 老板："两小时一次太长了，十分钟调节一次还凑合。"
   *
   * 半小时一拍的时候，她憋到 1.00 要等三十分钟才有人管——**那不是她忍着，
   * 是平台根本没给她机会去。** 十分钟是"身上难受能及时处理"的下限。
   */
  tickMs: 10 * 60 * 1000,
  quietAfterMs: 6 * 60 * 60 * 1000,
  maxSpokePerDay: 2,
  quietHours: [23, 8],
}

/**
 * 判断这一拍该不该开口。
 *
 * 每一条都是"不开口"的理由，命中任何一条就安静：
 * - 老板刚说完话（还在聊）；
 * - 今天已经开过口了（别黏人）；
 * - 上次开口没被接（再开口就是骚扰）；
 * - 深夜（不许打扰）。
 *
 * 这些是**下限**，不是"该说什么"——说什么仍然是她的事。
 * @param facts - 全是可数的事实，没有一条来自猜测。
 * @param config - 节奏参数。
 * @returns 'speak' 或 'quiet'。
 */
export function beat(facts: BeatFacts, config: RhythmConfig = DEFAULT_RHYTHM): BeatVerdict {
  if (facts.spokeToday >= config.maxSpokePerDay) return 'quiet'
  if (facts.lastAttemptIgnored) return 'quiet'
  if (facts.sinceLastUserMs === null) return 'quiet'
  if (facts.sinceLastUserMs < config.quietAfterMs) return 'quiet'
  const [from, to] = config.quietHours
  const night = from <= to ? (facts.hour >= from && facts.hour < to) : (facts.hour >= from || facts.hour < to)
  if (night) return 'quiet'
  return 'speak'
}

/**
 * 给她的**事实**，不是台词。
 *
 * 她醒来时看到的只有这几条，说什么由她自己定。
 * 上一版我们给她写过"是不是想问问老板今天怎么样"——那是替她说话，
 * 出来的就是客服口吻，不是人。
 *
 * @param facts - 同一份事实。
 * @returns 一句陈述，只陈述事实。
 */
export function wakeNotice(facts: BeatFacts): string {
  const hours = facts.sinceLastUserMs === null ? null : Math.floor(facts.sinceLastUserMs / 3_600_000)
  const silences = hours === null ? '他还没跟你说过话。' : `他已经 ${hours} 小时没跟你说话了。`
  return `（${silences}今天是${facts.hour}点。你想说什么就说，不想说就不用说。）`
}

/** 一个陪伴型的心跳状态（全是可数的事实，不存"感觉"）。 */
export interface CompanionState {
  /** 上次老板说话的时间；从没说过是 null。 */
  readonly lastUserAt: number | null
  /** 计数器属于哪一天（YYYY-MM-DD，本地时区）。 */
  readonly day: string
  /** 这一天她已经主动开过几次口。 */
  readonly spokeToday: number
  /** 上次主动开口的时间；没主动过是 null。 */
  readonly lastAttemptAt: number | null
  /** 上次主动开口之后，老板回过话没有。 */
  readonly answered: boolean
  /**
   * 她有话想说、但还没说出口。
   *
   * 不直接 push 一条消息进来，是因为那会**冒充老板说话**（会话里会出现一句
   * 他没说过的话）。所以只记"她想说"，等她下次进来时先开口——那时候
   * "她主动"是真的，也没有伪造任何人的话。
   */
  readonly pendingSpeak: boolean
}

const EMPTY: CompanionState = {
  lastUserAt: null, day: '', spokeToday: 0, lastAttemptAt: null, answered: true, pendingSpeak: false,
}

/** 本地日期键：跨天要重置"今天说过几次"。 */
export function dayKey(at: number): string {
  const date = new Date(at)
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}

/**
 * 心跳状态本：一个人一份，落在磁盘上（重启不重置）。
 *
 * 为什么不放内存：陪伴的"分寸"依赖"今天开过几次口""上次他有没有接"，
 * 这些都跨重启——一重启就忘，等于每天第一次见她都像陌生人，
 * 又会殷勤过头。
 */
export class CompanionBook {
  private cache: Record<string, CompanionState> | undefined

  constructor(private readonly path: string) {}

  private async load(): Promise<Record<string, CompanionState>> {
    if (this.cache !== undefined) return this.cache
    try {
      const { readFile } = await import('node:fs/promises')
      const raw = JSON.parse(await readFile(this.path, 'utf8')) as Record<string, CompanionState>
      this.cache = raw !== null && typeof raw === 'object' ? raw : {}
    } catch {
      this.cache = {}
    }
    return this.cache
  }

  private async save(): Promise<void> {
    const { mkdir, writeFile } = await import('node:fs/promises')
    const { dirname } = await import('node:path')
    await mkdir(dirname(this.path), { recursive: true })
    await writeFile(this.path, JSON.stringify(this.cache ?? {}, null, 2), 'utf8')
  }

  /** 读一个人的状态；跨天自动把"今天说过几次"清零。 */
  async of(entityId: string, now = Date.now()): Promise<CompanionState> {
    const all = await this.load()
    const row = all[entityId] ?? EMPTY
    const today = dayKey(now)
    return row.day === today ? row : { ...row, day: today, spokeToday: 0 }
  }

  /** 老板说话了：记时间，并标记"上次主动开口被接住了"。 */
  async noteUserSpoke(entityId: string, now = Date.now()): Promise<void> {
    const all = await this.load()
    const row = await this.of(entityId, now)
    // 老板来了：上次那条"想说"的话，见面时就直接说，不用再挂着了
    all[entityId] = { ...row, lastUserAt: now, answered: true, pendingSpeak: false }
    await this.save()
  }

  /** 她主动开口了：记一次，并先当作"还没被接"。 */
  async noteSpoke(entityId: string, now = Date.now()): Promise<void> {
    const all = await this.load()
    const row = await this.of(entityId, now)
    all[entityId] = { ...row, spokeToday: row.spokeToday + 1, lastAttemptAt: now, answered: false }
    await this.save()
  }

  /**
   * 记下"她想说话"（还没说出口）。
   * @param entityId - 实体 id。
   * @param now - 现在。
   */
  async markPending(entityId: string, now = Date.now()): Promise<void> {
    const all = await this.load()
    const row = await this.of(entityId, now)
    all[entityId] = { ...row, pendingSpeak: true }
    await this.save()
  }
}
