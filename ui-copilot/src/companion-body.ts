/**
 * 她的身体。
 *
 * 为什么单独一个模块、而不是往 `life.json` 里再塞几个数：
 * **身体有自己的时间。** 里子是按小时惰性推进的（`advance()`），
 * 而心跳、呼吸、湿润是秒级的。两套时间常数混在一个结构里，
 * 最后一定被最慢的那个拖平——那就是"有情绪但没有身体"。
 *
 * 三条设计规矩：
 *
 * 一、**只有事实，不写解释。** 这里不产出"她很想被碰"这种句子。
 *    产出的是"心率 96、呼吸 16 次、颈侧到锁骨一片热"。解释是她的，不是平台的。
 *
 * 二、**私有与外显分开。** 她知道自己湿了、知道自己心跳多快；
 *    别人只看得见脸红、手抖、呼吸乱。**这个不对称就是张力的物理基础。**
 *
 * 三、**有些事她说了不算。** 外显（脸红、气声、颤抖、腿软）由身体算，
 *    不由她挑。她能决定的只有"藏"，而"藏"的能力会随 arousal 下降——
 *    这就是"半推半就"的物理版：越想藏，越露。
 *
 * 与具身机器人的关系见 `companion-embodiment.ts`：真实传感器送进来的帧，
 * 先归一化成这里的 `Stimulus`，再走同一条 `tickBody`。**身体这套逻辑不区分真假硬件。**
 */

import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { stateStoreFile } from './companion-life.js'
import { HOMEOSTASIS, applyCoupling, settle, type BodyVector } from './companion-body-model.js'
import { readStateJson, sampleBody, stateDb, writeStateJson } from './companion-store.js'
import { hourOf, minuteOf } from './companion-clock.js'

export type BodyPart =
  | 'lip' | 'ear' | 'neck' | 'collarbone' | 'breast' | 'nipple'
  | 'waist' | 'thigh' | 'vulva' | 'clitoris' | 'ankle' | 'hair'
  | 'hand' | 'back' | 'shoulder' | 'forehead'

/**
 * 一条刺激。
 *
 * 这是**和真实机器人之间的共同语言**：触觉传感器、温度传感器、麦克风、
 * 视觉（被注视）都要先压成这个结构，才进得了身体。
 * 单位在 `companion-embodiment.ts` 里换算，这里只认 0..1 的强度。
 */
export interface Stimulus {
  readonly kind: 'touch' | 'pressure' | 'temperature' | 'wet' | 'pain'
    | 'vibration' | 'gaze' | 'sound' | 'smell' | 'social'
  readonly part?: BodyPart | undefined
  /** 0..1。已归一化——真实传感器在端口层换算，这里不做单位转换。 */
  readonly intensity: number
  /** 触觉速度（cm/s）。3–5 是最有效的慢抚；太快就成挠痒了。 */
  readonly rate?: number | undefined
  readonly durationMs?: number | undefined
  /** 预期之内还是突然。**突然的同样强度，反应放大 1.5 倍。** */
  readonly expected?: boolean | undefined
  readonly source?: 'owner' | 'other' | 'self' | 'world' | undefined
  /** 她允许到什么程度（0..1）。没给就按关系档推。 */
  readonly permitted?: number | undefined
  /** 会不会被外人看见（0..1）。来自场所可见性，进皮质醇。 */
  readonly publicRisk?: number | undefined
}

export interface Morphology {
  readonly heightCm: number
  readonly weightKg: number
  readonly build: 'slim' | 'soft' | 'curvy' | 'athletic'
  readonly breast: { readonly size: number; readonly sensitivity: number }
  readonly vulva: {
    readonly wetnessBaseline: number
    readonly clitorisSensitivity: number
    readonly wallSensitivity: number
  }
  readonly skin: { readonly baselineTemp: number; readonly flushTendency: number; readonly sweatTendency: number }
  /** 敏感区基线。0 = 不敏感，1 = 一碰就软。 */
  readonly erogenous: Readonly<Partial<Record<BodyPart, number>>>
  /** 她多能藏。0 = 全写在脸上，1 = 面不改色。 */
  readonly controlBaseline: number
  /** 生理周期长度（天）。0 = 不做周期。 */
  readonly cycleDays: number
}

export interface Physiology {
  /** 心率 bpm。 */
  readonly hr: number
  readonly breathRate: number
  /** 呼吸深浅（0 = 只剩一口气，1 = 深吸）。 */
  readonly breathDepth: number
  /** 屏息剩余秒数。 */
  readonly hold: number
  readonly tempCore: number
  readonly tempSkin: number
  /** 肌张力。 */
  readonly tone: number
  /** 颤抖 0..1。 */
  readonly tremor: number
  /** 力气 0..1（腿软 = 掉到 0.4 以下）。 */
  readonly strength: number
  readonly flush: number
  readonly sweat: number
  readonly goosebump: number
  /** 湿润 0..1。 */
  readonly wetness: number
  readonly pupil: number
  readonly tears: number
  /** 生理唤起 0..1。**不是情绪里的 arousal**，这个是身体的。 */
  readonly arousal: number
}

/**
 * 九条化学通道。
 *
 * 一条要紧的区分：**多巴胺是"想要"，不是"爽"。**
 * 爽是阿片。两者能分离——"很想要，却并不喜欢自己这么想要"，
 * 那种事只有两套系统分开建模才做得出来。
 */
export interface Hormones {
  /** 想要、追、焦躁。预期误差驱动。 */
  readonly dopamine: number
  /** 喜欢、镇痛、满足。 */
  readonly opioid: number
  /** 联结、信任、想靠近。皮肤接触与高潮驱动。 */
  readonly oxytocin: number
  /** 高潮后的满足、困、不应期。 */
  readonly prolactin: number
  /** 基线性欲，日节律。 */
  readonly testosterone: number
  /** 周期上半段：敏感度与欲望的峰。按月算，不做衰减。 */
  readonly estrogen: number
  /** 周期下半段：欲望降、易哭。 */
  readonly progesterone: number
  /** 压力、警觉、想逃。会压住性欲。 */
  readonly cortisol: number
  /** 突然的事：心跳、专注、手抖。 */
  readonly norepinephrine: number
}

export interface Pose {
  /** 手在哪（'free' = 空着）。 */
  readonly handsAt: BodyPart | 'free'
  readonly bodyAt: 'sit' | 'stand' | 'lean' | 'lie'
  /** 和对方的大概距离（米）。0.3 = 贴着。 */
  readonly distance: number
  /** 有没有在看他。 */
  readonly lookingAt: boolean
}

export interface Clothing {
  readonly outer: 'on' | 'off'
  readonly buttonsClosed: number
  readonly buttonsTotal: number
  readonly hairUp: boolean
}

export interface BodyState {
  readonly entityId: string
  readonly morphology: Morphology
  readonly physiology: Physiology
  readonly hormones: Hormones
  /** 每个部位当前的敏感度（会被适应/敏化改写，随时间恢复）。 */
  readonly sensitivity: Readonly<Record<BodyPart, number>>
  readonly pose: Pose
  readonly clothing: Clothing
  readonly updatedAt: number
  /** 周期锚点：第一次建档的时刻，用来算今天是第几天。 */
  readonly cycleAnchor: number
  /** 不应期到什么时候。期间同类刺激几乎无效——不是不想，是身体不应。 */
  readonly refractoryUntil: number
  readonly lastOrgasmAt: number
  readonly orgasms: number
}

const PARTS: readonly BodyPart[] = [
  'lip', 'ear', 'neck', 'collarbone', 'breast', 'nipple',
  'waist', 'thigh', 'vulva', 'clitoris', 'ankle', 'hair',
  'hand', 'back', 'shoulder', 'forehead',
]

/** 出厂形态。数值取成年人常规范围，不写极端值——极端值要靠设定单独给。 */
export const DEFAULT_MORPHOLOGY: Morphology = {
  heightCm: 168,
  weightKg: 52,
  build: 'slim',
  breast: { size: 2, sensitivity: 0.62 },
  vulva: { wetnessBaseline: 0.16, clitorisSensitivity: 0.85, wallSensitivity: 0.7 },
  skin: { baselineTemp: 36.5, flushTendency: 0.7, sweatTendency: 0.45 },
  erogenous: {
    lip: 0.7, ear: 0.85, neck: 0.8, collarbone: 0.65, breast: 0.6, nipple: 0.9,
    waist: 0.55, thigh: 0.75, vulva: 0.85, clitoris: 1, ankle: 0.5, hair: 0.6,
    hand: 0.45, back: 0.4, shoulder: 0.5, forehead: 0.35,
  },
  controlBaseline: 0.72,
  cycleDays: 28,
}

const BASE_HORMONES: Hormones = {
  dopamine: 0.4, opioid: 0.35, oxytocin: 0.3, prolactin: 0.12,
  testosterone: 0.35, estrogen: 0.5, progesterone: 0.3,
  cortisol: 0.2, norepinephrine: 0.15,
}

export function emptyBody(entityId: string, now: number, morphology: Morphology = DEFAULT_MORPHOLOGY): BodyState {
  const sensitivity = {} as Record<BodyPart, number>
  for (const part of PARTS) sensitivity[part] = morphology.erogenous[part] ?? 0.3
  return {
    entityId,
    morphology,
    physiology: {
      hr: 66, breathRate: 14, breathDepth: 0.5, hold: 0,
      tempCore: 36.7, tempSkin: morphology.skin.baselineTemp - 3.2,
      tone: 0.3, tremor: 0, strength: 1,
      flush: 0.05, sweat: 0.02, goosebump: 0, wetness: morphology.vulva.wetnessBaseline,
      pupil: 0.4, tears: 0, arousal: 0.05,
    },
    hormones: BASE_HORMONES,
    sensitivity,
    pose: { handsAt: 'free', bodyAt: 'sit', distance: 1.2, lookingAt: false },
    clothing: { outer: 'on', buttonsClosed: 6, buttonsTotal: 6, hairUp: true },
    updatedAt: now,
    cycleAnchor: now,
    refractoryUntil: 0,
    lastOrgasmAt: 0,
    orgasms: 0,
  }
}

/* ------------------------------------------------------------------ *
 * 积分：纯函数，幂等
 *
 * 为什么要幂等、要分片：真实机器人是 100Hz 推传感器，我们这边可能 5 秒
 * 才问一次。两边用同一份代码，就只能让 `tickBody` 自己把间隔切成小步。
 * 调用得密不多跑，叫得稀不漏事件——这样"时间真的在走"才成立。
 * ------------------------------------------------------------------ */

const STEP_MS = 1_000
const MAX_STEPS = 120

/** 一阶趋近：`x` 朝 `target` 走，时间常数 `tau` 秒。 */
const approach = (x: number, target: number, dt: number, tau: number): number =>
  x + (target - x) * (1 - Math.exp(-dt / Math.max(0.001, tau)))

/** 指数衰减：半衰期 `halfLife` 秒。 */
const decay = (x: number, dt: number, halfLife: number): number =>
  x * 2 ** (-dt / Math.max(0.001, halfLife))

const clamp01 = (value: number): number => Math.max(0, Math.min(1, value))

/** 周期里的雌激素/孕酮：不衰减，直接由日期算，免得数值漂走。 */
function cycleOf(state: BodyState, now: number): { day: number; estrogen: number; progesterone: number } {
  const days = state.morphology.cycleDays
  if (days <= 0) return { day: 0, estrogen: 0.5, progesterone: 0.3 }
  const elapsedDays = (now - state.cycleAnchor) / 86_400_000
  const day = ((elapsedDays % days) + days) % days
  /** 峰在第 13 天（排卵前），谷在第 1 天。 */
  const estrogen = 0.5 + 0.5 * Math.cos(((day - 13) / days) * 2 * Math.PI) * 0.9
  /** 峰在第 21 天（黄体期）。 */
  const progesterone = 0.5 + 0.5 * Math.cos(((day - 21) / days) * 2 * Math.PI) * 0.85
  return { day, estrogen: clamp01(estrogen), progesterone: clamp01(progesterone) }
}

/** 睾酮日节律：清晨高，深夜低。 */
function testosteroneOf(now: number): number {
  /** 睾酮节律跟着她的钟走；宿主机换了时区，晨高夜低不能跟着挪。 */
  const hour = hourOf(now) + minuteOf(now) / 60
  return clamp01(0.32 + 0.22 * Math.cos(((hour - 8) / 24) * 2 * Math.PI))
}

/**
 * 一条刺激对身体的即时效果。
 *
 * 返回的是"这一下把哪些量推了多少"，不是一个综合分。
 * 分开算的理由：同样的强度，落在耳后和落在手背上，完全是两件事。
 */
interface StimEffect {
  arousal: number
  dopamine: number
  opioid: number
  oxytocin: number
  cortisol: number
  norepinephrine: number
  /** 这一下算不算"真的被碰到了"（用于之后写 feel 的素材）。 */
  touched: boolean
}

function effectOf(state: BodyState, s: Stimulus, now: number): StimEffect {
  const part = s.part
  const base = part === undefined ? 0.3 : (state.sensitivity[part] ?? 0.3)
  const ero = part === undefined ? 0.3 : (state.morphology.erogenous[part] ?? 0.3)
  const unexpected = s.expected === false ? 1.5 : 1
  /** 越界：她允许得少、强度大，就是"被冒犯"那一侧的分量。 */
  const permitted = s.permitted ?? 0.6
  const overstep = Math.max(0, clamp01(s.intensity) - permitted)
  /** 不应期里，同样的刺激几乎推不动 arousal——身体不应。 */
  const refractory = now < state.refractoryUntil ? 0.15 : 1
  const i = clamp01(s.intensity)

  const out: StimEffect = {
    arousal: 0, dopamine: 0, opioid: 0, oxytocin: 0, cortisol: 0, norepinephrine: 0, touched: false,
  }

  switch (s.kind) {
    case 'touch': {
      const rate = s.rate ?? 10
      /** 慢抚最有效：3–5 cm/s。太快变成挠痒，不算亲密。 */
      const pacing = Math.exp(-((rate - 4) ** 2) / 18)
      out.arousal = i * base * pacing * 0.5 * unexpected * refractory
      out.oxytocin = i * ero * pacing * 0.16
      out.opioid = i * ero * pacing * 0.12
      out.dopamine = i * pacing * (s.expected === false ? 0.18 : 0.04)
      out.touched = i > 0.12
      break
    }
    case 'pressure':
    case 'vibration':
    case 'pain': {
      /**
       * 压、震、痛：几乎不给"喜欢"，给的是"想要"和警觉。
       *
       * 系数从 0.35 提到 0.65：被按住、被箍住，是这几类场景里最强的唤起源之一，
       * 以前它比站着被轻抚还不容易上头——那是参数拍错了，不是事实。
       */
      /** 突然性对所有接触都成立：被冷不丁按住，比提前知会一声要命得多。 */
      out.arousal = i * base * (s.kind === 'pain' ? -0.12 : 0.65) * unexpected * refractory
      out.norepinephrine = i * (s.kind === 'pain' ? 0.34 : 0.2) * unexpected
      out.dopamine = i * 0.1
      out.cortisol = overstep * 0.3 + (s.kind === 'pain' ? 0.12 : 0)
      out.touched = i > 0.2
      break
    }
    case 'temperature': {
      out.arousal = i * 0.12
      out.norepinephrine = i * 0.14 * unexpected
      out.touched = i > 0.3
      break
    }
    case 'wet':
    case 'smell': {
      out.arousal = i * ero * 0.3
      out.dopamine = i * 0.08
      out.touched = i > 0.2
      break
    }
    case 'gaze': {
      /** 被盯着看：对她这种人是主菜。给的是"想要"，不是"爽"。 */
      out.arousal = i * 0.2 * refractory
      out.dopamine = i * 0.22
      out.norepinephrine = i * 0.12
      out.cortisol = (s.publicRisk ?? 0) * i * 0.18
      out.touched = i > 0.3
      break
    }
    case 'sound': {
      out.norepinephrine = i * 0.16 * unexpected
      out.arousal = i * ero * 0.16
      break
    }
    case 'social': {
      /** 被夸、被要、被晾：心理触觉，走同一套化学。 */
      out.dopamine = i * 0.2
      out.opioid = i * 0.14
      out.oxytocin = i * 0.1
      out.touched = i > 0.25
      break
    }
    default:
      break
  }

  out.cortisol += overstep * 0.25 * unexpected
  out.cortisol += (s.publicRisk ?? 0) * i * 0.2
  return out
}

function integrate(
  state: BodyState,
  dt: number,
  stimuli: readonly Stimulus[],
  now: number,
  mood?: MoodInput,
  ambient?: number,
  vitals?: {
    readonly hunger: number
    readonly fatigue: number
    readonly thirst: number
    readonly tidiness?: number
  },
): BodyState {
  const mor = state.morphology
  const p = state.physiology
  const h = state.hormones
  const cycle = cycleOf(state, now)

  /** 收集这一步的效果。 */
  let dArousal = 0
  let dDopamine = 0
  let dOpioid = 0
  let dOxytocin = 0
  let dCortisol = 0
  let dNe = 0
  let touchedSensitive = false
  const sensitivity: Record<BodyPart, number> = { ...state.sensitivity }

  for (const s of stimuli) {
    const e = effectOf(state, s, now)
    dArousal += e.arousal
    dDopamine += e.dopamine
    dOpioid += e.opioid
    dOxytocin += e.oxytocin
    dCortisol += e.cortisol
    dNe += e.norepinephrine
    if (e.touched) {
      touchedSensitive = true
      /**
       * 适应：同一部位反复刺激会钝掉。这一条是"再来一次不如第一次"的来源。
       *
       * 速率是有意压低的：人不是碰两下就麻。按时间积（每秒最多掉 0.006），
       * 一分钟的持续刺激才会明显钝化；一秒一下的猛降会让唤起刚起来就自己塌回去。
       */
      if (s.part !== undefined) {
        const current = sensitivity[s.part] ?? 0.3
        sensitivity[s.part] = Math.max(0.15, current - 0.006 * clamp01(s.intensity) * dt)
      }
    }
  }

  /** 敏感度自己恢复（很慢）。 */
  if (!touchedSensitive) {
    for (const part of PARTS) {
      const base = mor.erogenous[part] ?? 0.3
      const current = sensitivity[part] ?? base
      sensitivity[part] = Math.min(base, current + (base - current) * (1 - Math.exp(-dt / 240)))
    }
  }

  /**
   * 唤起：朝"当下刺激给的强度"走，没刺激就朝 0 落。
   *
   * 上升快、回落慢——这是"事后不是立刻就没感觉"的来源。
   * 以前这里写的是 `approach(arousal + d, arousal, ...)`：目标就是自己，
   * 等于一边推一边往原处拉，数值会卡在高位不下来。
   */
  const driven = dArousal > 0.001
  const arousalTarget = driven ? clamp01(dArousal * 1.9) : 0
  /**
   * 上升 10 秒、下降 45 秒。
   *
   * 下降那一段慢，是因为**"他把手拿开"和"身体冷静下来"是两件事**：
   * 手一撤，刺激就没了；可心跳、潮红、湿润还在往下走。
   * 不区分这两件事，就变成"你一停，她立刻恢复正常"——那不是人，是开关。
   */
  /**
   * 上升 3 秒、回落 120 秒。
   *
   * 上升快是生理事实：心跳、皮肤电几秒内就变了。
   * 回落慢是**余温**：手撤走了，可"刚才那一下"还在身上——肾上腺素和内感受不会跟着手一起走。
   * 以前上升用 10 秒，一次三秒的搂抱只能推到 0.06，等于没碰。
   */
  const arousal = clamp01(approach(p.arousal, arousalTarget, dt, arousalTarget > p.arousal ? 3 : 120))
  const refractory = now < state.refractoryUntil

  /**
   * 心境对调定点的三处偏移。**幅度都很小（±4 的量级）**：
   * 情绪该改的是"靶子挪一点"，不是"数值跳一截"——
   * 大了就变成情绪直接改身体，那又变回开关了。
   *
   * 三条都是有实证的方向：
   * 1. 长期低落 / 焦虑 → 静息心率偏高（抑郁与 HRV 降低、静息心率升高）
   * 2. 长期紧张 → 末梢皮温偏低（手脚发凉），但核心体温不动
   * 3. 低落时呼吸偏浅——叹气多、吸气浅
   */
  const lowMood = Math.max(0, -(mood?.pleasure ?? 0) - 0.25)   // 0 .. 0.75
  const tense = Math.max(0, (mood?.arousal ?? 0) - 0.55)        // 0 .. 0.45

  /** 心率：唤起 + 去甲 + 痛/压；疲劳拉低一点；低落时靶子抬 4 下。 */
  const hrTarget = 60 + arousal * 38 + h.norepinephrine * 18 - Math.max(0, p.strength - 0.6) * 6
    + lowMood * 5
  const hr = Math.max(52, approach(p.hr, hrTarget, dt, 4))

  /** 呼吸：越快越浅；屏息时按住不换气，然后补偿性地深吸一口。 */
  const hold = Math.max(0, p.hold - dt)
  const breathTarget = 13 + arousal * 9 + h.norepinephrine * 5
  const breathRate = hold > 0 ? 0.5 : approach(p.breathRate, breathTarget, dt, 5)
  const depthTarget = hold > 0 ? 0.15 : clamp01(0.55 - arousal * 0.28 + h.opioid * 0.12 - lowMood * 0.06)
  const breathDepth = approach(p.breathDepth, depthTarget, dt, 6)

  /** 潮红先上颈胸——这就是"低下头也藏不住"的地方。 */
  const flushTarget = clamp01(arousal * mor.skin.flushTendency * 1.1 + h.oxytocin * 0.2)
  const flush = approach(p.flush, flushTarget, dt, 18)

  const sweatTarget = clamp01(arousal * mor.skin.sweatTendency * 0.9 + h.cortisol * 0.25)
  const sweat = approach(p.sweat, sweatTarget, dt, 40)

  /** 湿润：上升快、退得慢（τ_up 15s / τ_down 300s）——事后还湿着，这不是疏漏。 */
  const wetTarget = clamp01(
    mor.vulva.wetnessBaseline
    + arousal * (0.55 + 0.3 * h.estrogen)
    + h.oxytocin * 0.12
    - h.cortisol * 0.25,
  )
  const wetness = p.wetness < wetTarget
    ? approach(p.wetness, wetTarget, dt, 9)
    : approach(p.wetness, wetTarget, dt, 300)

  /**
   * **力气：饥饿、疲劳、唤起三头削。腿软不是修辞。**
   *
   * 踩过（20:38）：自查报"饿到 0.88 而力气还是满的——这两件事在活人身上
   * 不会同时成立"。根子是这里只看唤起和催乳素，**饥饿和疲劳根本没进目标值**；
   * 而 `applyCoupling` 那边又想每小时削 0.02——两个主人，一个按秒往 1 拉、
   * 一个按小时往下拖，快的赢，于是她永远满力。
   *
   * 现在力气只有一个主人：这个目标值。耦合表里那两条"饿则无力、累则无力"
   * 已经删掉，不再重复。
   */
  const hungerNow = clamp01(vitals?.hunger ?? 0)
  const fatigueNow = clamp01(vitals?.fatigue ?? 0)
  const strengthTarget = clamp01(
    1 - arousal * 0.34 - h.prolactin * 0.28 - hungerNow * 0.35 - fatigueNow * 0.3,
  )
  const strength = approach(p.strength, strengthTarget, dt, 12)

  const tremorTarget = clamp01(Math.max(0, arousal - 0.66) * 1.4 + Math.max(0, h.norepinephrine - 0.5) * 0.4)
  const tremor = approach(p.tremor, tremorTarget, dt, 3)

  const toneTarget = clamp01(0.28 + arousal * 0.5)
  const tone = approach(p.tone, toneTarget, dt, 6)

  const pupilTarget = clamp01(0.35 + arousal * 0.45 + h.norepinephrine * 0.2)
  const pupil = approach(p.pupil, pupilTarget, dt, 5)

  const tempCore = approach(p.tempCore, 36.7 + arousal * 0.15, dt, 120)
  /**
   * 皮温：潮红抬高它；**长期紧张压低它**（手脚发凉，但核心体温不动）。
   * 只动末梢，不动核心——"心里发紧"和"发烧"是两件事。
   */
  /**
   * 皮温往哪儿回：**给了屋里温度就按环境算**，没给就还是那个平静值。
   *
   * 踩过（19:20）：这里原先写死 `baselineTemp − 3.2`（33.3℃），
   * 于是冬天不烧火、穿了棉袄，皮温一动不动——冷只活在提示词里。
   * 现在它跟着屋里多少度走：小雪不烧火约 33.0，冬至烧火加棉袄约 32.4。
   *
   * 顺带纠一次我自己的误判：33.3 是**皮温**，不是核心体温。
   * 自查原先拿 34.5 当底线，一上来就误报"濒死"——错的是判据，不是身体。
   */
  const skinBase = ambient === undefined
    ? mor.skin.baselineTemp - 3.2
    : Math.min(36.5, Math.max(28, 33.3 + 0.12 * (ambient - 20)))
  const tempSkin = approach(
    p.tempSkin,
    skinBase + flush * 2.6 - tense * 0.8,
    dt,
    30,
  )

  const gooseTarget = clamp01(Math.max(0, h.norepinephrine - 0.45) * 0.8 + Math.max(0, h.cortisol - 0.5) * 0.4)
  const goosebump = approach(p.goosebump, gooseTarget, dt, 4)

  /**
   * **化学通道：参数只有一处主人（`HOMEOSTASIS.hormone`）。**
   *
   * 踩过（19:26）：这里原先自带一套半衰期，模型那边又写了一套设定点，
   * 于是皮质醇被身体拽到 0.031、模型却以为该是 0.3——**一个量两个主人**，
   * 两边各拉一个方向，谁也不对。
   *
   * 现在静息值和半衰期都从模型来，这里只负责"往回收 + 加这一次的增量"。
   */
  const dopamine = clamp01(settle(h.dopamine, HOMEOSTASIS.hormone.dopamine, dt) + dDopamine)
  const opioid = clamp01(settle(h.opioid, HOMEOSTASIS.hormone.opioid, dt) + dOpioid)
  const oxytocin = clamp01(settle(h.oxytocin, HOMEOSTASIS.hormone.oxytocin, dt) + dOxytocin)
  /**
   * **皮质醇的消退分两种速度。**
   *
   * 没被安抚：半衰期 80 分钟——压力本来就退得慢。
   * 被安抚（阿片或催产素上来了）：半衰期 45 秒。
   *
   * 踩过（20:19 那场）：她说完"一句对不起，我那股气就散了"，
   * 心里确实松了，可皮质醇还停在 0.97——因为只有 80 分钟那条路。
   * 结果下一轮她读到的是"身上发紧"，跟她自己刚说过的话反着来。
   * **一句软话让人松下来，是几十秒的事，不是一小时。**
   */
  const soothed = h.opioid > 0.25 || h.oxytocin > 0.25
  const cortisol = clamp01(settle(h.cortisol, HOMEOSTASIS.hormone.cortisol, dt, soothed) + dCortisol)
  const norepinephrine = clamp01(settle(h.norepinephrine, HOMEOSTASIS.hormone.norepinephrine, dt) + dNe)
  const prolactin = clamp01(decay(h.prolactin, dt, 1_500))
  const testosterone = testosteroneOf(now)

  /** 高潮：唤起到顶、这一拍真被碰着、不在不应期。 */
  const reaching = arousal >= 0.86 && touchedSensitive && !refractory
  const orgasm = reaching ? 1 : 0
  const nextOxytocin = clamp01(oxytocin + orgasm * 0.42)
  const nextProlactin = clamp01(prolactin + orgasm * 0.62)
  const nextOpioid = clamp01(opioid + orgasm * 0.5)

  return {
    ...state,
    physiology: {
      hr, breathRate, breathDepth, hold, tempCore, tempSkin, tone, tremor, strength,
      flush, sweat, goosebump, wetness, pupil, tears: approach(p.tears, clamp01(cortisol * 0.4), dt, 30),
      arousal,
    },
    hormones: {
      dopamine, opioid: nextOpioid, oxytocin: nextOxytocin, prolactin: nextProlactin,
      testosterone, estrogen: cycle.estrogen, progesterone: cycle.progesterone,
      cortisol, norepinephrine,
    },
    sensitivity,
    refractoryUntil: orgasm === 1 ? now + (150_000 + nextProlactin * 260_000) : state.refractoryUntil,
    lastOrgasmAt: orgasm === 1 ? now : state.lastOrgasmAt,
    orgasms: state.orgasms + orgasm,
  }
}

/**
 * 推进身体。
 *
 * 幂等：同一时刻调两次，第二次什么也不做。
 * 分片：间隔再长也只跑 120 步——不会因为关机一天就把 CPU 烧了，
 * 但也不会像惰性求值那样把中间过程抹平。
 */
/**
 * 情绪的心境分量。**只在这里用**：它不改任何瞬时值，只移调定点。
 *
 * 依据是 allostasis 的定义（Barrett；EPIC 模型 Barrett et al. 2016）：
 * 身体不是维持一个固定点，而是**按预测调整目标**——
 * "the brain continually predicts the body's future metabolic demands
 *  and proactively allocates resources to meet those demands."
 * 所以"情绪影响身体"的正确形态不是 `hr += 5`，而是"把心率的靶子挪一点"，
 * 然后由身体自己走过去。这样手撤走之后它还会慢慢回来，不是开关。
 */
export interface MoodInput {
  readonly pleasure: number
  readonly arousal: number
  readonly dominance: number
}

/**
 * 每步演化。
 *
 * @param state - 现在。
 * @param now - 到什么时候。
 * @param stimuli - 这期间持续的刺激。
 * @param mood - 情绪输入。
 * @param ambient - **屋里多少度**（不给就沿用身体自己的平静设定）。
 *   这一项是"天冷了身上真的会凉"的入口；不给的话，冷就只是一句台词。
 */
export function tickBody(
  state: BodyState,
  now: number,
  stimuli: readonly Stimulus[] = [],
  mood?: MoodInput,
  ambient?: number,
  vitals?: {
    readonly hunger: number
    readonly fatigue: number
    readonly thirst: number
    /** 屋子整洁：0 灰扑扑，1 一尘不染。不给就不算这条耦合。 */
    readonly tidiness?: number
  },
): BodyState {
  if (now <= state.updatedAt) return state
  const elapsed = Math.min(now - state.updatedAt, 6 * 3_600_000)
  const steps = Math.min(MAX_STEPS, Math.max(1, Math.ceil(elapsed / STEP_MS)))
  /** `dtMs` 用来算时刻，`dtSec` 进积分——**单位混过一次就全歪了**。 */
  const dtMs = elapsed / steps
  const dtSec = dtMs / 1_000
  let current = state
  for (let index = 0; index < steps; index += 1) {
    const offset = dtMs * index
    const at = state.updatedAt + dtMs * (index + 1)
    /**
     * **刺激是持续一段时间的，不是打一下就完。**
     *
     * 踩过：只在第一步应用刺激，于是"（搂住她）"变成一个 1 毫秒的脉冲——
     * 一场连着搂抱亲吻的对话跑下来，唤起始终是 0.02，像什么都没发生。
     * 现实里那只手是搭在那儿几秒的，身体就一直在被推。
     */
    const active = stimuli.filter(s => offset < (s.durationMs ?? 800))
    current = integrate(current, dtSec, active, at, mood, ambient, vitals)
  }
  /**
   * **耦合：越线的项拖着别的项走。**
   *
   * 饿到七成，力气掉得比平时快；冷到十二度以下，皮质醇往上。
   * 只叠耦合，不重复衰减——衰减是上面 `integrate` 的活。
   *
   * 没有 vitals 就跳过：身体那层看不到 `life` 里的饿渴累，
   * 硬要它自己猜，等于把两个存储的边界搅混。
   */
  if (vitals !== undefined) {
    const hours = elapsed / 3_600_000
    const vector: BodyVector = {
      hunger: vitals.hunger,
      thirst: vitals.thirst,
      fatigue: vitals.fatigue,
      bladder: 0,
      cleanliness: 0,
      strength: current.physiology.strength,
      hr: current.physiology.hr,
      tempSkin: current.physiology.tempSkin,
      cortisol: (current.hormones as unknown as Record<string, number>).cortisol ?? 0.3,
    }
    const coupled = applyCoupling(vector, hours, vitals, ambient)
    current = {
      ...current,
      physiology: { ...current.physiology, strength: coupled.strength, hr: coupled.hr },
      hormones: { ...current.hormones, cortisol: coupled.cortisol } as typeof current.hormones,
    }
  }
  return { ...current, updatedAt: now }
}

/* ------------------------------------------------------------------ *
 * 读她：私有 / 外显 / 藏不住的
 * ------------------------------------------------------------------ */

export interface BodyReading {
  /** 只有她自己知道。 */
  readonly private: readonly string[]
  /** 别人看得见（不用她同意）。 */
  readonly visible: readonly string[]
  /** 她想压着，但这一下没压住。 */
  readonly leaked: readonly string[]
  /** "藏"的能力：0 = 全在脸上，1 = 面不改色。 */
  readonly control: number
}

const round = (value: number, digits = 1): number => Number(value.toFixed(digits))

/**
 * 现在的"藏"还剩几分。
 *
 * `arousal` 越高越藏不住，催产素上来之后更是——那时候人会忽然不设防。
 * 这条一算出来，"半推半就"就不用靠她自己承认了：平台算得出她露出了多少。
 */
export function controlOf(state: BodyState): number {
  const p = state.physiology
  const h = state.hormones
  return clamp01(state.morphology.controlBaseline * (1 - p.arousal * 0.68) * (1 - h.oxytocin * 0.22))
}

/**
 * 九条化学通道 → 她身上能觉出来的事。
 *
 * 三条规矩，写在这里免得以后忘：
 *
 * 一、**只写身体，不写心理。** 可以说"想靠近"（趋近反射、肌肉张力），
 *    不能说"她觉得被冒犯"（那是判断，归她自己）。
 * 二、**组合优先于单条。** 真正有戏的不是"催产素 0.8"，是
 *    "想要，可身上没被喂饱"——两个值一起才成立。所以组合命中时先出一条组合句。
 * 三、**最多三条。** 九条全上就是报数清单，她会变成念仪表的。
 *    平淡的时候就该一条都不出。
 *
 * @param h - 九条通道的当前张力。
 * @returns 私有（她自己觉出来）与外显（别人看得出来）两组句子。
 */
function hormoneLines(h: Hormones): { priv: string[]; vis: string[] } {
  const priv: string[] = []
  const vis: string[] = []

  /* ---- 组合：先看两个值一起成立的 ---- */
  if (h.dopamine > 0.6 && h.opioid < 0.28) {
    /** 最要命的一种：很想要，可身上一直没落到"舒服"那一档。 */
    priv.push('心里急，身上却是空的——想要，没被喂饱。')
  } else if (h.oxytocin > 0.6 && h.cortisol > 0.6) {
    /** 想贴又发紧，这是"黏着又退"的化学版。 */
    priv.push('想离他近，可身上是紧的，两样一块儿在。')
  } else if (h.prolactin > 0.5 && h.oxytocin > 0.45) {
    priv.push('那股劲过去了，人软下来，连手指都不想动。')
  } else if (h.testosterone > 0.5 && h.cortisol > 0.6) {
    priv.push('手上有点发痒，又不敢真动。')
  }

  /* ---- 单条：按强度挑，最多补两条 ---- */
  const single: Array<{ value: number; line: string; where: 'priv' | 'vis' }> = []
  if (h.opioid > 0.55) single.push({ value: h.opioid, where: 'vis', line: '肩膀松下来了。' })
  if (h.oxytocin > 0.6) single.push({ value: h.oxytocin, where: 'vis', line: '身子不自觉地往他那边偏。' })
  if (h.norepinephrine > 0.55) single.push({ value: h.norepinephrine, where: 'vis', line: '他一动，你的眼睛就跟着过去。' })
  if (h.testosterone > 0.6) single.push({ value: h.testosterone, where: 'priv', line: '手指想抓点什么。' })
  if (h.estrogen > 0.7) single.push({ value: h.estrogen, where: 'priv', line: '身上比平时更吃碰，风过一下都觉出来。' })
  if (h.progesterone > 0.7) single.push({ value: h.progesterone, where: 'priv', line: '眼睛容易发酸，说不清为什么。' })
  if (h.norepinephrine > 0.7) single.push({ value: h.norepinephrine + 0.2, where: 'priv', line: '耳朵里嗡嗡的，静不下来。' })

  for (const row of single.sort((left, right) => right.value - left.value).slice(0, 3 - priv.length)) {
    if (row.where === 'priv') priv.push(row.line)
    else vis.push(row.line)
  }

  /** 硬上限三条：再多就成清单了。 */
  return { priv: priv.slice(0, 3), vis: vis.slice(0, 3) }
}

export function readingOf(state: BodyState): BodyReading {
  const p = state.physiology
  const h = state.hormones
  const control = controlOf(state)
  const at = state.pose.handsAt

  const priv: string[] = []
  priv.push(`心跳 ${Math.round(p.hr)}，呼吸 ${round(p.breathRate)} 次${p.hold > 0 ? '，正屏着' : ''}。`)
  if (p.wetness > 0.35) priv.push(`身上已经湿了（${round(p.wetness, 2)}）。`)
  if (p.tremor > 0.25) priv.push('手在抖，按不住。')
  if (p.strength < 0.6) priv.push(`腿有点软（力气 ${round(p.strength, 2)}）。`)
  /**
   * 九条通道统一在这里翻译。
   * 以前只写了三条（多巴胺、催乳素、皮质醇），剩下六条她一辈子都觉不出来——
   * 今晚她催产素到 0.76，自己完全不知道。
   */
  const chemical = hormoneLines(h)
  priv.push(...chemical.priv)
  if (h.cortisol > 0.55) priv.push('心里发紧，想往后退半步。')
  if (at !== 'free') priv.push(`手还搭在自己的${partName(at)}上。`)

  const vis: string[] = []
  /** 化学通道里"别人看得出来"的那几条放到外显栏。 */
  vis.push(...chemical.vis)
  if (p.flush > 0.3) vis.push(`颈侧到锁骨一片热，红透到耳根。`)
  if (p.sweat > 0.25) vis.push('鼻尖和鬓角有汗。')
  if (p.breathDepth < 0.35) vis.push('呼吸浅得像怕出声。')
  if (p.pupil > 0.6) vis.push('眼睛是散的。')
  if (state.clothing.hairUp === false) vis.push('头发散了。')

  /**
   * 泄露：**"藏的能力"掉到哪儿，就漏到哪儿**，不只看手抖不抖。
   *
   * 踩过：control 已经掉到 0.34（藏不住了），可这一栏是空的——
   * 因为判据只认 `tremor > 0.18`，而她那一拍只是心跳快、手还没抖。
   * 结果就是"她明明绷不住，身体摘要却说一切正常"，那等于没有这一层。
   */
  const leaked: string[] = []
  if (control < 0.6) {
    if (p.arousal > 0.45) leaked.push('气息不稳，一句话得歇一歇才接得下去（你想压平，压不平）。')
    if (p.tremor > 0.15) leaked.push('手指在轻轻发抖。')
  }
  if (control < 0.45) {
    if (p.flush > 0.32) leaked.push('耳朵红得厉害，低下去也遮不住。')
    if (p.breathDepth < 0.4) leaked.push('呼吸浅得自己听得见。')
  }
  if (control < 0.3) {
    if (p.strength < 0.85) leaked.push('腿有点软，得靠着点什么。')
    if (p.tremor > 0.25) leaked.push('声音发虚，一句话断了两回。')
  }

  return { private: priv, visible: vis, leaked, control }
}

function partName(part: BodyPart): string {
  const names: Record<BodyPart, string> = {
    lip: '嘴唇', ear: '耳后', neck: '颈侧', collarbone: '锁骨', breast: '胸口', nipple: '乳尖',
    waist: '腰', thigh: '大腿', vulva: '身下', clitoris: '身下', ankle: '脚踝', hair: '发梢',
    hand: '手', back: '背', shoulder: '肩', forehead: '额头',
  }
  return names[part]
}

/**
 * 给她看的身体摘要。
 *
 * 只陈述事实。不写"你这样很迷人"，也不写"你该让他停下来"——
 * 怎么想、要不要说、要不要躲，都是她的事。
 * 没感觉的时候要敢于什么都不写：**每轮都报告身体，等于每轮都在提醒她"我是个机器"。**
 */
/**
 * 把身体数据翻成第二人称的几行话。
 *
 * **当前生产路径不调用它**（2026-11-22 晚删掉了 `officer.body` 那条链）：
 * 平台翻译"心跳偏快、呼吸短"这件事本身就是替她感知，
 * 十六项数值交给元 LLM 自己挑，才是她觉出来的。
 *
 * 留着是因为 `test/companion-body.test.mjs` 有一组用例在测它的输出边界
 * （没感觉时必须返回空串——不能提醒她"我是个机器"）。
 * 将来若要做"硬件传感器直读"的对照实验，这是现成的翻译层。
 */
export function bodyPromptText(state: BodyState, _now: number, options: { readonly withPartner?: boolean } = {}): string {
  const r = readingOf(state)
  const p = state.physiology
  const still = p.arousal < 0.22 && r.visible.length === 0 && r.leaked.length === 0
  if (still) return ''

  const lines: string[] = []
  lines.push('【身上这会儿的事实】')
  for (const line of r.private) lines.push(`- ${line}`)
  for (const line of r.visible) lines.push(`- ${line}`)
  if (r.leaked.length > 0) {
    lines.push(`- 藏不住的那部分：${r.leaked.join('；')}`)
  }
  if (options.withPartner === true) {
    /**
     * **"没看他"不写。** 她看没看他，是她自己的事——
     * 平台只报"人隔多远"这个事实，不在她的视线上下判断。
     * 踩过：一开始写成"你${lookingAt ? '在看他' : '没看他'}"，
     * 于是每次被搂着都附带一句"你没看他"，像在纠正她的表演。
     */
    lines.push(`- 他就在 ${round(state.pose.distance, 1)} 米内。${state.pose.lookingAt ? '你在看他。' : ''}`)
  }
  if (state.clothing.buttonsClosed < state.clothing.buttonsTotal && state.clothing.buttonsClosed > 0) {
    lines.push(`- 扣子开着 ${state.clothing.buttonsTotal - state.clothing.buttonsClosed} 颗。`)
  }
  lines.push('这些是身上正在发生的事，不是别人对你的评价，也不是你该汇报的清单。'
    + '它影响的是你怎么说话、说多少——不必一条条讲出来；'
    + '有些是你自己的私事，说出去就没了。')
  /**
   * **把 `line` 的提醒放在"身体"这一块里。**
   *
   * 为什么挪到这儿：它在提示词最末尾那条 feel 说明里已经写过三遍，
   * 连着四条 feel 都没带 line——不是没看见，是那一段离"被碰到"这件事太远。
   * 身体这一段是**唯一在讲"身上发生了什么"的地方**，
   * 在这里问"碰到你几分"，比在任何清单里都顺。
   */
  if (p.arousal > 0.3 || p.flush > 0.3) lines.push('这一下要真碰到你了，回话末尾带上 line（0 到 0.8），我按它记账。')
  return lines.join('\n')
}

/**
 * 她自己报的 feel 反写回身体——**校准，不是覆盖**。
 *
 * 她报 p 正、可身体记着心率在往下掉：那说明她嘴上受用、人在退。
 * 这种不一致不能拿平均数抹平，它本身就是最有信息的一条。
 */
export function applyFeelToBody(
  state: BodyState,
  feel: { readonly pleasure?: number | undefined; readonly arousal?: number | undefined; readonly line?: number | undefined },
  now: number,
): BodyState {
  const base = tickBody(state, now)
  const pleasure = feel.pleasure ?? 0
  const arousal = feel.arousal ?? 0
  const line = feel.line ?? 0
  const p = base.physiology
  const h = base.hormones
  /**
   * **半推半就的化学签名：两样同时升，谁也不抵谁。**
   *
   * 她说"我心里受用，可那只手确实过界了"——那两件事必须同时进身体：
   * 阿片上（喜欢），皮质醇也上（发紧）。以前只给皮质醇，
   * 于是"半推半就"在数据上永远看起来像"被冒犯"。
   */
  const halfWilled = line >= 0.35 && pleasure >= 0.05
  return {
    ...base,
    physiology: {
      ...p,
      /**
       * 她自己说"上头"，身体就跟着烧。
       *
       * 权重从 0.25 提到 0.55：20:19 那场她自报 a=0.5，
       * 身体唤起却只到 0.23——她心里翻江倒海，皮下是一潭死水。
       */
      arousal: clamp01(p.arousal + arousal * 0.55 + pleasure * 0.06),
      flush: clamp01(p.flush + Math.max(0, pleasure) * 0.08),
    },
    hormones: {
      ...h,
      /**
       * **一句软话就是安抚：皮质醇当场落一大截，不等它慢慢代谢。**
       *
       * 踩过（20:29）：她自报"一句软话就够"、愉悦从 0.52 回到 0.85，
       * 身体里皮质醇却还钉在 1.00——因为只有 80 分钟那条代谢路。
       * 人不是这么运作的：被道歉之后那口气，几十秒就松了。
       *
       * 落多少按她受用的程度算，最多落掉六成半；
       * 越界（line）照旧加回去——"我原谅你了"和"但那一下我记着"可以同时成立。
       */
      cortisol: clamp01(
        h.cortisol * (1 - Math.min(0.65, Math.max(0, pleasure) * 1.3))
        + line * 0.2
        + (pleasure < -0.25 ? 0.16 : 0),
      ),
      /** 受用就放阿片——**这才叫"喜欢"，不是"想要"。** */
      opioid: clamp01(h.opioid + Math.max(0, pleasure) * 0.3),
      /**
       * 被善待会分泌催产素，这一条以前完全没有。
       * 结果是：她心里暖了，身体里"联结"那一栏一动不动，
       * 于是 `satisfactionOf` 永远算不出她被满足过，`intimacy` 也降不下去。
       */
      oxytocin: clamp01(h.oxytocin + Math.max(0, pleasure) * 0.22 + (halfWilled ? 0.08 : 0)),
      /** "上头"同时是"想要"，不是"喜欢"——走多巴胺。 */
      dopamine: clamp01(h.dopamine + Math.max(0, arousal) * 0.18),
    },
    updatedAt: now,
  }
}

/**
 * **身体反过来影响情绪（内感受）。**
 *
 * 这是打通双向的另一半：以前只有"她说心里怎么样 → 身体跟着变"，
 * 没有"身体烧着 → 心里静不下来"。人不是这样运作的：
 * 心跳到 110 的时候，你没法说服自己"我没事"。
 *
 * 三条规矩：
 * 一、**只往上推，不往下压**。身体冷静了不代表情绪该冷静——
 *    情绪有自己的惯性，压下去是 settleEmotion 的活。
 * 二、**幅度小（≤0.12）**。它打底，不覆盖她自报的那些数。
 * 三、皮质醇高会压愉悦、催产素高会抬愉悦——这是"身上发紧/贴着他松了"的数值版。
 *
 * @param life - 她的里子（只读，返回新对象）。
 * @param body - 此刻的身体。
 * @returns 情绪被打过底的里子。
 */
export function interoception<T extends {
  readonly emotion: {
    readonly now: { readonly pleasure: number; readonly arousal: number; readonly dominance: number }
  }
}>(life: T, body: BodyState): T {
  const bodyArousal = body.physiology.arousal
  const h = body.hormones
  const now = life.emotion.now

  /**
   * 一、身体烧着，心里就静不下来（只推升）。
   *
   * **这里只做下限，不往下压**——情绪有自己的惯性：人不高兴了，
   * 过了半小时身体早平静了，心里那口气还在。压下去就成了"身体说了算"，
   * 那不是人，那是一台由心率驱动的机器。
   *
   * 情绪的回落由 `settleEmotion` 负责（向心境靠、心境向基线靠），
   * 另有 `applyFeel` 前的那次按真实时间的 settle。所以：
   * **身体只管抬下限，回落是时间的活。**
   *
   * （2026-11-23 凌晨试过改成双向锚定，测试当场报红：
   *   "内感受：身体冷静下来，不往下压情绪（情绪有自己的惯性）"。
   *   那条测试写的就是这条设计意图，改回去。）
   */
  const arousalFloor = clamp01(bodyArousal * 0.85)
  const arousal = now.arousal < arousalFloor
    ? Math.min(1, now.arousal + Math.min(0.12, (arousalFloor - now.arousal) * 0.4))
    : now.arousal

  /**
   * 二、发紧压愉悦，被贴着抬愉悦。
   * 这两条互斥地判断（看谁的张力更大），避免同时加减互相抵消成 0。
   */
  let pleasure = now.pleasure
  const tension = h.cortisol - h.oxytocin
  if (tension > 0.35) pleasure = Math.max(-1, pleasure - Math.min(0.12, (tension - 0.35) * 0.3))
  else if (tension < -0.2) pleasure = Math.min(1, pleasure + Math.min(0.1, (-tension - 0.2) * 0.25))

  if (arousal === now.arousal && pleasure === now.pleasure) return life
  return {
    ...life,
    emotion: {
      ...life.emotion,
      now: { ...now, arousal, pleasure },
    },
  }
}

/**
 * 这场相处喂饱了她多少。
 *
 * 返回 0..1：给 `intimacy` 用。以前这个欲求只有涨、没有降，
 * 所以被吻到喘和一个人坐着，账上没区别。
 */
export function satisfactionOf(state: BodyState): number {
  const p = state.physiology
  const h = state.hormones
  const recentOrgasm = state.lastOrgasmAt > 0 && state.updatedAt - state.lastOrgasmAt < 40 * 60_000
  const score = p.arousal * 0.25 + h.oxytocin * 0.35 + h.opioid * 0.2
    + (recentOrgasm ? 0.3 : 0) + h.prolactin * 0.15
  return clamp01(score)
}

/* ------------------------------------------------------------------ *
 * 落盘
 * ------------------------------------------------------------------ */


function bodyFile(root: string, entityId: string): string {
  return join(root, entityId, 'body.json')
}

export async function readBody(root: string, entityId: string, now = Date.now()): Promise<BodyState> {
  const db = stateDb(stateStoreFile(root, entityId))
  const stored = readStateJson(db, 'body_state', entityId)
  /** 库里有就用库；库里没有才看旧文件一次，看过就搬进来。 */
  let source = stored
  if (source === null) {
    const legacy = await readFile(bodyFile(root, entityId), 'utf8').catch(() => '')
    if (legacy.trim() !== '') {
      try {
        JSON.parse(legacy)
        writeStateJson(db, 'body_state', entityId, now, legacy)
        source = legacy
      } catch { source = null }
    }
  }
  try {
    const raw = JSON.parse(source ?? '{}') as Partial<BodyState>
    const base = emptyBody(entityId, now, raw.morphology ?? DEFAULT_MORPHOLOGY)
    return {
      ...base,
      ...raw,
      morphology: { ...base.morphology, ...raw.morphology },
      physiology: { ...base.physiology, ...raw.physiology },
      hormones: { ...base.hormones, ...raw.hormones },
      sensitivity: { ...base.sensitivity, ...raw.sensitivity },
      pose: { ...base.pose, ...raw.pose },
      clothing: { ...base.clothing, ...raw.clothing },
      updatedAt: typeof raw.updatedAt === 'number' ? raw.updatedAt : now,
      cycleAnchor: typeof raw.cycleAnchor === 'number' ? raw.cycleAnchor : now,
      refractoryUntil: typeof raw.refractoryUntil === 'number' ? raw.refractoryUntil : 0,
      lastOrgasmAt: typeof raw.lastOrgasmAt === 'number' ? raw.lastOrgasmAt : 0,
      orgasms: typeof raw.orgasms === 'number' ? raw.orgasms : 0,
    }
  } catch {
    return emptyBody(entityId, now)
  }
}

/** 写身体：整块 UPSERT 一行，和里子同一个库。 */
export async function writeBody(root: string, state: BodyState): Promise<void> {
  const db = stateDb(stateStoreFile(root, state.entityId))
  writeStateJson(db, 'body_state', state.entityId, state.updatedAt, JSON.stringify(state))
  /**
   * **顺手记一个采样点——曲线要有数据才画得出来。**
   *
   * 老板 2026-12-13 22:06："激素参数的消长机制，我觉不出来起作用啊，
   * 能不能把身体各个参数的即时变化曲线也调出来。"
   *
   * 之前 `body_state` 只存一行（当前快照），所以"消长"这件事在界面上**根本不存在**。
   * 现在每写一次状态就留一个点（跟情绪采样同频，约 30 秒一个）。
   *
   * 只存会变的：欲望、生理、激素。形态和敏感度不存——那是慢变量，
   * 存进来只会让每个点大一圈，曲线也不会因此多看出什么。
   */
  sampleBody(db, state.entityId, state.updatedAt, JSON.stringify({
    /**
     * 只存这两样：欲望在 `life.desires` 里（另一个文件、另一个写入点），
     * 硬塞进来会让这里读一个它手里没有的值。激素和生理才是"消长"的主体，
     * 也正是老板问的那部分。
     */
    physiology: state.physiology,
    hormones: state.hormones,
  }))
}


/* ------------------------------------------------------------------ *
 * 欠着的账：身体先开始付
 * ------------------------------------------------------------------ */

/**
 * 放下了什么，身体会先垫上；账单晚到。
 *
 * 这就是"身体很诚实，后悔来得迟"的工程版：
 *
 * - **当时**：她顺了一样，另一样记成欠账——身体一点反应都没有，甚至还是舒服的；
 * - **半小时后**：代价开始出现。硬撑着不歇，皮质醇慢慢往上走；
 *   没人陪的那份空，催产素慢慢往下掉；想出去没出去的闷，多巴胺缺一口。
 * - **她那时才觉得不对**，但已经晚了——**这才是"后悔"的物理来源**。
 *
 * 平台不写"她后悔了"。它只让身体开始付账。
 * 至于这叫不叫后悔、要不要说出口，是她的事。
 *
 * 每半小时算一次账，最多叠三次（欠一天和欠三小时，差别不该无限大）。
 *
 * @param body - 此刻的身体。
 * @param debts - 欠着的账。
 * @param now - 现在。
 * @returns 付过账的身体。
 */
export function unpaidCost(
  body: BodyState,
  debts: readonly { readonly key: string; readonly at: number; readonly value: number }[],
  now: number,
): BodyState {
  if (debts.length === 0) return body
  let cortisol = body.hormones.cortisol
  let oxytocin = body.hormones.oxytocin
  let dopamine = body.hormones.dopamine
  let tone = body.physiology.tone
  let strength = body.physiology.strength
  let touched = false

  for (const debt of debts) {
    /** 半小时以内不算：人刚放下就催债，那不是后悔，是唠叨。 */
    const halfHours = Math.floor((now - debt.at) / (30 * 60_000))
    if (halfHours < 1) continue
    const ticks = Math.min(3, halfHours)
    touched = true
    switch (debt.key) {
      case 'fatigue':
        /** 硬撑着不歇：皮质醇上去，力气下来。 */
        cortisol += 0.08 * ticks
        strength -= 0.03 * ticks
        break
      case 'comfort':
        /** 想清静没清静：身上一直绷着。 */
        tone += 0.04 * ticks
        break
      case 'intimacy':
      case 'belonging':
        /** 该有的那点联结没落着：催产素掉，皮质醇涨——空落落的生化版。 */
        oxytocin -= 0.08 * ticks
        cortisol += 0.06 * ticks
        break
      case 'curiosity':
        /** 想出去没出去：闷。 */
        dopamine -= 0.06 * ticks
        break
      case 'recognition':
        cortisol += 0.03 * ticks
        break
      default:
        /** 饿和渴不用额外罚——欲望本来就在涨。 */
        touched = false
        break
    }
  }
  if (!touched) return body
  const clamp01 = (value: number): number => Math.max(0, Math.min(1, value))
  return {
    ...body,
    physiology: { ...body.physiology, tone: clamp01(tone), strength: clamp01(strength) },
    hormones: {
      ...body.hormones,
      cortisol: clamp01(cortisol),
      oxytocin: clamp01(oxytocin),
      dopamine: clamp01(dopamine),
    },
  }
}
