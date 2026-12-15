/**
 * 具身接口：身体和"外面"之间的那一层。
 *
 * 现在跑的是本地模拟（`SimulatedPort`），但**数据契约按真实机器人定**。
 * 这样以后接带传感器的实体，换的只是端口实现，身体那套动力学一行不用改。
 *
 * 三层，各管一件事：
 *
 * 1. `SensorFrame` —— 硬件原始帧（牛顿、摄氏度、分贝、帧率）。**单位齐全**，
 *    因为真实设备一定有量程和标定，硬编码 0..1 以后一定要重写。
 * 2. `Stimulus` —— 归一化后的刺激（`companion-body.ts`）。硬件和模拟器在这里汇合。
 * 3. `ObservableSnapshot` —— 她能"表现出来"的东西（体温、呼吸、脸色、声音参数）。
 *    这一端是给执行器的：真机上对应热度片、表情舵机、扬声器参数。
 *
 * 一条不能破的规矩：**执行器只能表现，不能决定。**
 * 脸色红不红、声音抖不抖，由身体算完了推下去；硬件不许回写"她现在很高兴"。
 */

import type { BodyPart, BodyState, Stimulus } from './companion-body.js'
import { readingOf } from './companion-body.js'

/* ------------------------------------------------------------------ *
 * 一、硬件原始帧
 * ------------------------------------------------------------------ */

export type SensorKind = 'touch' | 'pressure' | 'temperature' | 'mic' | 'camera' | 'imu' | 'bio' | 'olfaction'

export interface SensorChannel {
  /** 哪个传感器。 */
  readonly sensor: SensorKind
  /** 贴在哪（硬件标签，如 'left_wrist'）。由 `SensorMapping.toPart` 翻成身体部位。 */
  readonly label?: string
  readonly value: number
  /** 单位：N / C / cm/s / dB / bpm / m / 0..1。**不写单位的数值不可信。** */
  readonly unit: string
  /** 附加量：接触面积、方向、持续时间。 */
  readonly extra?: Readonly<Record<string, number>>
}

export interface SensorFrame {
  readonly at: number
  readonly channels: readonly SensorChannel[]
}

/** 硬件标签 → 身体部位。默认只认常见的几个，其余交给标定表。 */
export interface SensorMapping {
  readonly toPart: (channel: SensorChannel) => BodyPart | undefined
  /** 原始值 → 0..1 强度。量程在这里换算，身体那边不碰单位。 */
  readonly toIntensity: (channel: SensorChannel) => number
}

/** 常用标定：压力 0–25N、温度偏离 33℃ 的绝对值、麦 30–90dB、注视置信度。 */
export const DEFAULT_MAPPING: SensorMapping = {
  toPart: (channel) => {
    const label = (channel.label ?? '').toLowerCase()
    const table: Record<string, BodyPart> = {
      left_wrist: 'hand', right_wrist: 'hand', neck: 'neck', nape: 'neck',
      ear: 'ear', cheek: 'forehead', forehead: 'forehead', lip: 'lip',
      waist: 'waist', waistband: 'waist', shoulder: 'shoulder', back: 'back',
      thigh: 'thigh', inner_thigh: 'thigh', ankle: 'ankle', breast: 'breast',
      hair: 'hair',
    }
    for (const key of Object.keys(table)) {
      if (label.includes(key)) return table[key]
    }
    return undefined
  },
  toIntensity: (channel) => {
    const clamp01 = (value: number): number => Math.max(0, Math.min(1, value))
    switch (channel.sensor) {
      case 'pressure':
        /** 牛顿：0–25N 覆盖"搭手"到"按住"。 */
        return clamp01(channel.value / 25)
      case 'touch':
        return clamp01(channel.value)
      case 'temperature':
        /** 摄氏度：越偏离体温越"有感觉"，但冷热都算。 */
        return clamp01(Math.abs(channel.value - 33) / 12)
      case 'mic':
        return clamp01((channel.value - 30) / 60)
      case 'camera':
        return clamp01(channel.value)
      case 'imu':
        return clamp01(Math.abs(channel.value) / 4)
      case 'bio':
        return clamp01(channel.value)
      case 'olfaction':
        return clamp01(channel.value)
      default:
        return 0
    }
  },
}

/**
 * 把一帧硬件数据翻成刺激。
 *
 * 聚合是有意的：100Hz 的原始帧不能直接喂 1s 的积分步长，
 * 否则同一个动作会被算成一百次"被碰"。**取窗口内的峰值 + 平均速度**，
 * 一个动作就是一条刺激。
 */
export function stimuliFromFrame(
  frame: SensorFrame,
  mapping: SensorMapping = DEFAULT_MAPPING,
  options: { readonly expected?: boolean; readonly publicRisk?: number } = {},
): Stimulus[] {
  const out: Stimulus[] = []
  for (const channel of frame.channels) {
    const intensity = mapping.toIntensity(channel)
    if (intensity <= 0.02) continue
    const part = mapping.toPart(channel)
    switch (channel.sensor) {
      case 'touch':
      case 'pressure':
        out.push({
          kind: channel.sensor === 'touch' ? 'touch' : 'pressure',
          part,
          intensity,
          rate: channel.extra?.speed,
          durationMs: channel.extra?.durationMs,
          source: 'owner',
          expected: options.expected,
          publicRisk: options.publicRisk,
        })
        break
      case 'temperature':
        out.push({ kind: 'temperature', part, intensity, source: 'owner', expected: options.expected })
        break
      case 'mic':
        out.push({ kind: 'sound', intensity, source: 'owner' })
        break
      case 'camera':
        /** 摄像头给的是"有没有人在看我"——对她是正经输入。 */
        out.push({ kind: 'gaze', intensity, source: 'owner', publicRisk: options.publicRisk })
        break
      case 'olfaction':
        out.push({ kind: 'smell', intensity, source: 'owner' })
        break
      case 'imu':
        out.push({ kind: 'vibration', intensity, source: 'world' })
        break
      case 'bio':
        /** 贴在她身上的生物传感器（心率/体温）**不进刺激**：那是她自己的读数，走内感受。 */
        break
      default:
        break
    }
  }
  return out
}

/* ------------------------------------------------------------------ *
 * 二、跑出去：她能"表现"成什么样
 * ------------------------------------------------------------------ */

/**
 * 给执行器的快照。
 *
 * 每一项都带单位或明确量纲——真机上这些东西要驱动具体的件：
 * 体温片、呼吸波形、面部舵机、扬声器参数。
 * 没有单位，机器人那边就得猜，猜就是二次建模。
 */
export interface ObservableSnapshot {
  readonly at: number
  readonly hrBpm: number
  /** 生理唤起 0..1。执行器拿它决定"表现得多明显"，但不许拿它改身体。 */
  readonly arousal: number
  readonly breathPerMin: number
  readonly breathDepth: number
  readonly skinTempC: number
  readonly flush: number
  readonly sweat: number
  readonly tremor: number
  readonly pupil: number
  readonly strength: number
  readonly voice: {
    /** 基频（Hz）。平时说话掉下来就是"声音发虚"。 */
    readonly pitchHz: number
    /** 气声比例 0..1。 */
    readonly breathiness: number
    /** 句中断裂度 0..1。 */
    readonly brokenness: number
  }
  readonly pose: {
    readonly bodyAt: 'sit' | 'stand' | 'lean' | 'lie'
    readonly handsAt: BodyPart | 'free'
    readonly distanceM: number
  }
  /** 这一拍里有哪些"想藏没藏住"。执行器应**表现**它们，但不能解释。 */
  readonly leaked: readonly string[]
}

/**
 * **缺数据不许崩。**
 *
 * 踩过（2026-11-25 02:0x）：把她全部历史（含 body_state）清掉之后，
 * 身体状态是空的，`p.arousal.toFixed` 直接抛 → 她整轮说不出话。
 * 清空历史是老板明确要的操作；**平台必须能承受"她刚从空白里醒来"**。
 */
export function snapshotOf(state: BodyState): ObservableSnapshot {
  const raw = state.physiology as Partial<BodyState['physiology']> | undefined
  const num = (value: unknown, fallback = 0): number =>
    (typeof value === 'number' && Number.isFinite(value) ? value : fallback)
  const p = {
    hr: num(raw?.hr, 70),
    arousal: num(raw?.arousal),
    breathRate: num(raw?.breathRate, 14),
    breathDepth: num(raw?.breathDepth, 0.4),
    tempSkin: num(raw?.tempSkin, 34),
    flush: num(raw?.flush),
    sweat: num(raw?.sweat),
    tremor: num(raw?.tremor),
    pupil: num(raw?.pupil, 0.4),
    strength: num(raw?.strength, 0.5),
  }
  const control = Math.max(0.01, 1 - p.arousal)
  return {
    at: state.updatedAt,
    hrBpm: Math.round(p.hr),
    arousal: Number(p.arousal.toFixed(3)),
    breathPerMin: Number(p.breathRate.toFixed(1)),
    breathDepth: Number(p.breathDepth.toFixed(3)),
    skinTempC: Number(p.tempSkin.toFixed(2)),
    flush: Number(p.flush.toFixed(3)),
    sweat: Number(p.sweat.toFixed(3)),
    tremor: Number(p.tremor.toFixed(3)),
    pupil: Number(p.pupil.toFixed(3)),
    strength: Number(p.strength.toFixed(3)),
    voice: {
      /** 唤起上来，基频抬高、气声变多、句子断。 */
      pitchHz: Math.round(210 + p.arousal * 55 - p.strength * 12),
      breathiness: Number((0.18 + p.arousal * 0.45).toFixed(3)),
      brokenness: Number((p.tremor * 0.8 + Math.max(0, p.arousal - 0.7) * 0.6).toFixed(3)),
    },
    pose: {
      bodyAt: state.pose.bodyAt,
      handsAt: state.pose.handsAt,
      distanceM: Number(state.pose.distance.toFixed(2)),
    },
    leaked: readingOf(state).leaked,
  }
  void control
}

/* ------------------------------------------------------------------ *
 * 三、端口
 * ------------------------------------------------------------------ */

/**
 * 一个"身体落在哪儿"的适配器。
 *
 * - `drainStimuli`：把外面的世界变成她能感觉到的刺激（真机 = 传感器聚合；模拟 = 文本解析）。
 * - `emit`：把她的表现送出去（真机 = 执行器；模拟 = 落盘给面板看）。
 *
 * **两边都允许失败。** 硬件掉线不该让她"停止存在"——
 * 身体的本地积分继续跑，只是这一段时间她听不见外面。
 */
export interface EmbodimentPort {
  readonly id: string
  readonly kind: 'simulated' | 'hardware'
  drainStimuli(now: number): Promise<readonly Stimulus[]>
  emit(snapshot: ObservableSnapshot): Promise<void>
  health(): Promise<{ readonly ok: boolean; readonly note: string }>
}

/** 本地模拟：没有硬件可读，表现落盘给面板。 */
export class SimulatedPort implements EmbodimentPort {
  readonly id = 'simulated'
  readonly kind = 'simulated' as const
  #pending: Stimulus[] = []
  #sink: ((snapshot: ObservableSnapshot) => Promise<void>) | undefined

  constructor(sink?: (snapshot: ObservableSnapshot) => Promise<void>) {
    this.#sink = sink
  }

  /** 由调用方（本地的世界解析、面板上的手动触发）塞进来。 */
  push(stimuli: readonly Stimulus[]): void {
    this.#pending.push(...stimuli)
  }

  async drainStimuli(_now: number): Promise<readonly Stimulus[]> {
    const out = this.#pending
    this.#pending = []
    return out
  }

  async emit(snapshot: ObservableSnapshot): Promise<void> {
    if (this.#sink !== undefined) await this.#sink(snapshot)
  }

  async health(): Promise<{ readonly ok: boolean; readonly note: string }> {
    return { ok: true, note: 'simulated' }
  }
}

/**
 * 真机适配器的形状（现在不实现，接口先钉死）。
 *
 * 写在这里而不是留个 TODO：**契约比实现重要**。
 * 以后接机械身体的人照着这五个方法填就行，不用回来改身体那套代码。
 */
export interface HardwareAdapter {
  readonly deviceId: string
  /** 拉取自上次以来的原始帧（可能多帧，按时间排序）。 */
  readFrames(sinceMs: number): Promise<readonly SensorFrame[]>
  /** 把表现推给执行器。失败要抛，让上层决定降级。 */
  applyObservable(snapshot: ObservableSnapshot): Promise<void>
  /** 设备自检：舵机、加热、传感器是否在线。 */
  probe(): Promise<{ readonly ok: boolean; readonly missing: readonly string[] }>
}

export class HardwarePort implements EmbodimentPort {
  readonly id: string
  readonly kind = 'hardware' as const
  #adapter: HardwareAdapter
  #mapping: SensorMapping
  #lastDrainAt: number

  constructor(adapter: HardwareAdapter, mapping: SensorMapping = DEFAULT_MAPPING, now = Date.now()) {
    this.#adapter = adapter
    this.#mapping = mapping
    this.id = adapter.deviceId
    this.#lastDrainAt = now
  }

  async drainStimuli(now: number): Promise<readonly Stimulus[]> {
    const frames = await this.#adapter.readFrames(this.#lastDrainAt)
    this.#lastDrainAt = now
    const out: Stimulus[] = []
    for (const frame of frames) out.push(...stimuliFromFrame(frame, this.#mapping))
    return out
  }

  async emit(snapshot: ObservableSnapshot): Promise<void> {
    await this.#adapter.applyObservable(snapshot)
  }

  async health(): Promise<{ readonly ok: boolean; readonly note: string }> {
    try {
      const probe = await this.#adapter.probe()
      return { ok: probe.ok, note: probe.missing.join(',') }
    } catch (error) {
      return { ok: false, note: String((error as Error)?.message ?? error).slice(0, 80) }
    }
  }
}

/* ------------------------------------------------------------------ *
 * 四、世界 → 身体：从一句话里认出"谁碰了谁"
 * ------------------------------------------------------------------ */

/**
 * 从**用户写的那句话**里认出动作。
 *
 * 只解析用户的消息，**绝不解析她自己的话**——
 * 她自己说"我把手搭在你颈侧"是她的表述，不是世界发生的事；
 * 拿她的话去反过来推她的身体，那叫自证，能把任何设定推成真的。
 *
 * 这一步不是"猜她怎么想"（那是词表判内心，明令禁止），
 * 而是把**老板描述的世界**变成传感器读数——相当于给真机换了个假传感器。
 */
/**
 * 动词 → 刺激。`durationMs` 是**这件事持续多久**：
 * 搂一下是三秒，亲一下是三秒，按着不动是五秒。
 * 没有时长，一次接触就变成一颗脉冲，身体根本来不及反应。
 */
const ACT_VERBS: Readonly<Record<string, {
  readonly kind: Stimulus['kind']
  readonly intensity: number
  readonly rate?: number
  readonly durationMs: number
  /** 没写部位时落在哪——"亲上去"默认是嘴，不是半空。 */
  readonly defaultPart?: BodyPart
}>> = {
  /* 施压：整个人被箍住、被按住。这一类容易上头，也容易觉得被当东西。 */
  搂: { kind: 'pressure', intensity: 0.55, durationMs: 3_000, defaultPart: 'waist' },
  抱: { kind: 'pressure', intensity: 0.6, durationMs: 4_000, defaultPart: 'back' },
  揽: { kind: 'pressure', intensity: 0.55, durationMs: 3_000, defaultPart: 'waist' },
  挽: { kind: 'pressure', intensity: 0.4, durationMs: 2_000, defaultPart: 'hand' },
  牵: { kind: 'pressure', intensity: 0.35, durationMs: 3_000, defaultPart: 'hand' },
  拽: { kind: 'pressure', intensity: 0.5, durationMs: 1_500 },
  拦: { kind: 'pressure', intensity: 0.55, durationMs: 2_500, defaultPart: 'waist' },
  扣住: { kind: 'pressure', intensity: 0.6, durationMs: 3_000 },
  攥: { kind: 'pressure', intensity: 0.5, durationMs: 2_500 },
  抓: { kind: 'pressure', intensity: 0.5, durationMs: 2_000 },
  握: { kind: 'pressure', intensity: 0.4, durationMs: 2_500 },
  掐: { kind: 'pain', intensity: 0.45, durationMs: 1_200 },
  捏: { kind: 'pressure', intensity: 0.4, durationMs: 1_500 },
  揪: { kind: 'pain', intensity: 0.4, durationMs: 1_000 },
  拧: { kind: 'pain', intensity: 0.45, durationMs: 1_000 },
  按: { kind: 'pressure', intensity: 0.52, durationMs: 3_500 },
  压: { kind: 'pressure', intensity: 0.6, durationMs: 5_000, defaultPart: 'waist' },
  按住: { kind: 'pressure', intensity: 0.65, durationMs: 4_000 },
  抵: { kind: 'pressure', intensity: 0.55, durationMs: 3_000 },
  顶: { kind: 'pressure', intensity: 0.6, durationMs: 2_500 },
  覆: { kind: 'pressure', intensity: 0.45, durationMs: 3_000 },
  环: { kind: 'pressure', intensity: 0.4, durationMs: 3_000, defaultPart: 'waist' },
  绕: { kind: 'pressure', intensity: 0.4, durationMs: 3_000 },
  抱紧: { kind: 'pressure', intensity: 0.7, durationMs: 4_000, defaultPart: 'back' },
  搂住: { kind: 'pressure', intensity: 0.62, durationMs: 3_000, defaultPart: 'waist' },
  按住腰: { kind: 'pressure', intensity: 0.7, durationMs: 3_500, defaultPart: 'waist' },

  /* 摩擦与口唇：慢的太柔，快的太痒——速率决定它像什么。 */
  摸: { kind: 'touch', intensity: 0.5, rate: 4, durationMs: 5_000 },
  抚: { kind: 'touch', intensity: 0.45, rate: 3, durationMs: 6_000 },
  摩挲: { kind: 'touch', intensity: 0.45, rate: 3, durationMs: 5_000 },
  摩梭: { kind: 'touch', intensity: 0.45, rate: 3, durationMs: 5_000 },
  蹭: { kind: 'touch', intensity: 0.38, rate: 5, durationMs: 3_000 },
  舔: { kind: 'touch', intensity: 0.6, rate: 2, durationMs: 2_500, defaultPart: 'lip' },
  舐: { kind: 'touch', intensity: 0.55, rate: 2, durationMs: 2_500, defaultPart: 'lip' },
  吮: { kind: 'touch', intensity: 0.62, rate: 1, durationMs: 3_000, defaultPart: 'lip' },
  含: { kind: 'touch', intensity: 0.6, rate: 1, durationMs: 3_000, defaultPart: 'lip' },
  亲: { kind: 'touch', intensity: 0.62, rate: 3, durationMs: 3_000, defaultPart: 'lip' },
  吻: { kind: 'touch', intensity: 0.66, rate: 3, durationMs: 3_500, defaultPart: 'lip' },
  咬: { kind: 'pain', intensity: 0.45, durationMs: 1_200 },
  咬住: { kind: 'pain', intensity: 0.5, durationMs: 1_500 },
  拂: { kind: 'touch', intensity: 0.3, rate: 3, durationMs: 3_000 },
  撩: { kind: 'touch', intensity: 0.35, rate: 4, durationMs: 2_000 },
  拨弄: { kind: 'touch', intensity: 0.35, rate: 4, durationMs: 2_500 },
  抚弄: { kind: 'touch', intensity: 0.4, rate: 3, durationMs: 3_000 },
  揉: { kind: 'pressure', intensity: 0.5, durationMs: 3_000 },

  /* 进入：强度高、时长长，也最容易越过边界。 */
  滑入: { kind: 'touch', intensity: 0.7, rate: 3, durationMs: 4_000 },
  探入: { kind: 'touch', intensity: 0.72, rate: 3, durationMs: 4_000 },
  伸进: { kind: 'touch', intensity: 0.65, rate: 3, durationMs: 3_500 },
  钻进: { kind: 'touch', intensity: 0.6, rate: 3, durationMs: 3_000 },
  探: { kind: 'touch', intensity: 0.5, rate: 4, durationMs: 3_000 },

  /* 轻触与拍打。 */
  碰: { kind: 'touch', intensity: 0.25, rate: 8, durationMs: 600 },
  触: { kind: 'touch', intensity: 0.3, rate: 6, durationMs: 1_000 },
  点: { kind: 'touch', intensity: 0.22, rate: 8, durationMs: 600 },
  拍: { kind: 'pressure', intensity: 0.3, durationMs: 800 },
  敲: { kind: 'pressure', intensity: 0.25, durationMs: 500 },
  弹: { kind: 'pressure', intensity: 0.28, durationMs: 400 },
  贴: { kind: 'touch', intensity: 0.32, rate: 4, durationMs: 4_000 },
  靠: { kind: 'pressure', intensity: 0.3, durationMs: 4_000 },
  扑: { kind: 'pressure', intensity: 0.7, durationMs: 4_000 },
}

const PART_WORDS: Readonly<Record<string, BodyPart>> = {
  腰: 'waist', 肩: 'shoulder', 颈: 'neck', 脖子: 'neck', 耳: 'ear', 唇: 'lip',
  嘴: 'lip', 发: 'hair', 头发: 'hair', 胸: 'breast', 腿: 'thigh',
  脚: 'ankle', 背: 'back', 脸: 'forehead', 额: 'forehead',
}

/** 括号里的动作优先；没有括号就整句扫一遍。 */
export function stimuliFromUtterance(text: string, options: { readonly publicRisk?: number } = {}): Stimulus[] {
  const bracketed = [...text.matchAll(/[（(]([^）)]{1,80})[）)]/g)].map(hit => hit[1] ?? '')
  /**
   * **括号内外都要扫。**
   *
   * 踩过（20:19 那一整场）：只在有括号时看括号内容，可他常常把动作写在括号外
   * （"手轻轻滑入那薄薄的衣襟"），或者括号里写的是神态、动作反而在外面——
   * 整场 20 轮只认出 5 轮刺激，身体唤起最高 0.12。
   * 现在括号内容优先拼在前面，整句也扫一遍，靠后面的去重兜住重复。
   */
  const scope = bracketed.length > 0 ? `${bracketed.join('；')}；${text}` : text
  const out: Stimulus[] = []
  /** 长词优先："滑入"不能被"滑"抢先，"按住"不能被"按"抢先。 */
  const verbs = Object.keys(ACT_VERBS).sort((left, right) => right.length - left.length)
  for (const verb of verbs) {
    if (!scope.includes(verb)) continue
    const spec = ACT_VERBS[verb]
    if (spec === undefined) continue
    /** 动词后面最近的那个部位词，算作落点。 */
    const at = scope.indexOf(verb)
    const tail = scope.slice(at, at + 6)
    let part: BodyPart | undefined
    for (const word of Object.keys(PART_WORDS)) {
      if (tail.includes(word)) { part = PART_WORDS[word]; break }
    }
    if (part === undefined && spec.defaultPart !== undefined) part = spec.defaultPart
    out.push({
      kind: spec.kind,
      part,
      intensity: spec.intensity,
      rate: spec.rate,
      durationMs: spec.durationMs,
      /** 括号里的动作，对她是"突然"的——这一条就是 1.5 倍反应的来源。 */
      expected: false,
      source: 'owner',
      publicRisk: options.publicRisk,
    })
  }
  /**
   * 同一处、同一种接触只算一条：原文里"搂"和"搂住"会各匹配一次，
   * 不去重的话一次搂抱被算成两份，强度凭空翻倍。留最强的那条。
   */
  const merged = new Map<string, Stimulus>()
  for (const item of out) {
    const key = `${item.kind}:${item.part ?? '-'}`
    const seen = merged.get(key)
    if (seen === undefined || item.intensity > seen.intensity) merged.set(key, item)
  }
  /** 一句里认出太多动作就只留最强的三条：一次动手不会同时七八样。 */
  return [...merged.values()].sort((left, right) => right.intensity - left.intensity).slice(0, 3)
}

/* ------------------------------------------------------------------ *
 * 五、世界 → 位置
 * ------------------------------------------------------------------ */

/**
 * 从他那句话里更新"两个人离多远"。
 *
 * 为什么这条必须做：`pose.distance` 本来是个死字段，永远是 1.2 米——
 * 于是她可以一边被搂着，一边在身体摘要里读到"和他隔着大约 1.2 米"。
 * 这种矛盾比不写身体更伤：**它在最该真的时候露了机器的底。**
 *
 * 只更新**位置**，不更新"她的手在哪"——她的手是她自己的，不从他的话里推。
 */
export function poseFromUtterance(
  text: string,
  previous: { readonly handsAt: BodyPart | 'free'; readonly bodyAt: 'sit' | 'stand' | 'lean' | 'lie'; readonly distance: number; readonly lookingAt: boolean },
): { handsAt: BodyPart | 'free'; bodyAt: 'sit' | 'stand' | 'lean' | 'lie'; distance: number; lookingAt: boolean } {
  const bracketed = [...text.matchAll(/[（(]([^）)]{1,80})[）)]/g)].map(hit => hit[1] ?? '')
  const scope = bracketed.length > 0 ? bracketed.join('；') : text
  let distance = previous.distance
  let lookingAt = previous.lookingAt
  let bodyAt = previous.bodyAt

  /** 靠近：贴、靠、搂、抱、亲、耳边、怀里，都算进了身周半米。 */
  if (/贴|靠|搂|抱|亲|吻|耳边|怀里|压|伏/.test(scope)) distance = Math.min(distance, 0.35)
  /** 退开：推开、起身、走开、退后。 */
  if (/推开|退开|起身|走开|退后|别碰/.test(scope)) distance = Math.min(3, Math.max(distance, 0.9) * 2.2)
  if (/看|盯|瞧/.test(scope)) lookingAt = true
  if (/坐下|坐/.test(scope)) bodyAt = 'sit'
  if (/站起来|站起|起身|拉起来|扶起|拽起/.test(scope)) bodyAt = 'stand'
  if (/躺|床上|扑倒/.test(scope)) bodyAt = 'lie'
  if (/靠|倚/.test(scope) && bodyAt === 'sit') bodyAt = 'lean'
  distance = Math.min(3, Math.max(0.05, distance))
  return { ...previous, distance: Number(distance.toFixed(2)), lookingAt, bodyAt }
}

/**
 * 她自己那句话里写的动作 → 她的手在哪。
 *
 * 这是**读她写下的动作**，不是猜她的心思：
 * 她写了"（手搭在他颈侧）"，手就还在那儿；她写了"收回手"，那就是放开了。
 * 不记这一条，`pose.handsAt` 永远是 'free'，
 * 于是下一轮她读到"手还搭在……"这种句子永远不出现——她自己的身体没法连戏。
 */
export function ownPoseFromReply(
  reply: string,
  previous: { readonly handsAt: BodyPart | 'free'; readonly bodyAt: 'sit' | 'stand' | 'lean' | 'lie'; readonly distance: number; readonly lookingAt: boolean },
): { handsAt: BodyPart | 'free'; bodyAt: 'sit' | 'stand' | 'lean' | 'lie'; distance: number; lookingAt: boolean } {
  const bracketed = [...reply.matchAll(/[（(\[][^）)\]\n]{1,40}[）)\]]/g)].map(hit => hit[0])
  if (bracketed.length === 0) return { ...previous }
  const scope = bracketed.join('；')
  let handsAt = previous.handsAt
  /**
   * 松手的判定要排掉否定："没拿开""不放"是**还搭着**，不是放开。
   * 踩过：`没拿开` 里含 `拿开`，正则会判成松手——她明明写着"没拿开"，
   * 平台却把她的手判成收回来了，下一轮她的身体就不认得刚才那只手在哪。
   */
  const released = /收手|抽回|放手|放开|拿开|松开|收回/.test(scope)
    && !/(没|不|别|未|莫)[^，。]{0,3}(拿开|放开|松开|收手|放手|收回)/.test(scope)
  /**
   * **她的距离，她自己改。**
   *
   * 这一段以前完全没有：`distance` 只有他那边能推，她写"往前半步"
   * （20:03 真写过）平台也不记——于是她整场看起来一次没主动过，
   * 而她的人设是 "initiative 0.95，她先动手不是等你来"。
   * 那不是她的问题，是**她的动作没有出口**。
   */
  let distance = previous.distance
  if (/走过去|走近|凑近|上前|往前半步|向前半步|贴上|靠过去|贴过去|自己先站起|起身过去/.test(scope)) {
    distance = Math.max(0.05, Math.min(distance, 0.25))
  }
  if (/退开|退后|往后退|坐回去|站起来走开|走开/.test(scope)) {
    distance = Math.min(3, Math.max(distance, 0.6) * 1.8)
  }

  if (released) {
    handsAt = 'free'
  } else if (/手|指尖|指头|掌/.test(scope)) {
    const verbs = /搭|放|按|扶|贴|抓|攥|勾|扣|环|握/
    if (verbs.test(scope)) {
      for (const word of Object.keys(PART_WORDS)) {
        if (scope.includes(word)) {
          const mapped = PART_WORDS[word]
          if (mapped !== undefined) { handsAt = mapped; break }
        }
      }
      /** 写了"手"但没说落在哪：仍然算她伸着手，部位不清就不瞎填。 */
    }
  }
  return { ...previous, handsAt, distance: Number(distance.toFixed(2)) }
}

/**
 * 从他那句话里更新衣着。
 *
 * 为什么这条要紧：扣子开着几颗是**可观测的状态**，也是这类场景里最直接的一条线。
 * 之前完全不解析，于是他把三颗扣子解了，身体里记的还是"6 颗全扣着"——
 * 下一轮她读到"扣子还扣得好好的"，现场就打脸了。
 *
 * 只认**明确的动作**（解、褪、扒、掀、拢、系），不做"欲解未解"的推测。
 */
const CN_NUM: Readonly<Record<string, number>> = {
  一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6,
}

export function clothingFromUtterance(
  text: string,
  previous: {
    readonly outer: 'on' | 'off'
    readonly buttonsClosed: number
    readonly buttonsTotal: number
    readonly hairUp: boolean
  },
): { outer: 'on' | 'off'; buttonsClosed: number; buttonsTotal: number; hairUp: boolean } {
  const bracketed = [...text.matchAll(/[（(]([^）)]{1,80})[）)]/g)].map(hit => hit[0])
  const scope = bracketed.length > 0 ? `${bracketed.join('；')}；${text}` : text
  let { outer, buttonsClosed, hairUp } = previous

  /**
   * 解扣：数到几颗就解开了几颗。
   *
   * "一颗，两颗，三颗"是他一边数一边解——**最后一个数才是解开的颗数**，
   * 不是加起来（加起来会算成 6 颗，把衣服直接脱光）。
   */
  /**
   * 解扣的动词要宽：他未必用"解"。
   * 踩过（20:29）：他写"用牙齿咬开她领口的扣子，一颗，两颗"——
   * "咬开"不在表里，于是衣着记成 6/6 全扣着，下一轮她的身体摘要就跟他刚做的事打架。
   */
  const openVerb = /解|褪|扒|掀|拉开|扯开|咬开|挑开|扯松|拉松|崩开|松开|散开/
  const garment = /扣|衣襟|衣裳|领口|衫|裙|带子/
  const undo = (openVerb.test(scope) && garment.test(scope))
    /** 只写"解一颗、两颗"也算——"颗"在这种语境里就是扣子。 */
    || /[解咬扯挑][^，。；]{0,4}颗/.test(scope)
  if (undo) {
    const counted = [...scope.matchAll(/([一二两三四五六]|\d+)\s*颗/g)]
      .map(hit => CN_NUM[hit[1] ?? ''] ?? Number(hit[1] ?? 0))
      .filter(value => Number.isFinite(value) && value > 0)
    const take = counted.length > 0 ? (counted[counted.length - 1] ?? 1) : 1
    buttonsClosed = Math.max(0, previous.buttonsClosed - Math.min(previous.buttonsTotal, take))
  }
  /** 整件褪下 / 扒光。 */
  if (/褪下|褪去|扒光|脱了|脱下|解开外衫|褪了衣裳/.test(scope)) outer = 'off'
  /** 拢好、系上、扣回。 */
  if (/拢好|拢上|系上|扣好|扣上|拉好/.test(scope)) buttonsClosed = previous.buttonsTotal
  /** 头发。 */
  if (/散|披下|拨开|扯散|垂下来/.test(scope) && /发|鬓|髻|簪/.test(scope)) hairUp = false
  if (/挽起|盘起|拢起|簪好|别到耳后/.test(scope)) hairUp = true

  return { outer, buttonsClosed, hairUp, buttonsTotal: previous.buttonsTotal }
}
