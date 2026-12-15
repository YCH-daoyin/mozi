/**
 * 写入门槛：**这句话配不配变成一条记忆**。
 *
 * 为什么需要一个显式的门槛：把每句话都存成"记忆"，等于没有记忆——召回时全是噪声，
 * 而且真正重要的事会被淹掉；反过来只存"明显的偏好"，就会漏掉那句轻描淡写的
 * 「我这个月手头紧」。所以门槛必须是**可解释的**：每次判断都要能说出"因为哪几条"，
 * 而不是一个调不动的黑箱分数。
 *
 * 三条规矩：
 * 1. **原话永远先存**（由 provider 的原话层负责），这里只决定"要不要再提炼一条结论"。
 *    提炼是奢侈品，原话是必需品——所以门槛再严，也不会丢话。
 * 2. **只判文本，不改文本**：产出的结论必须是原话的子串或原话本身，不许替对方改写
 *    （"我讨厌加班"不许被写成"老板讨厌加班"，那是两个人）。
 * 3. **低分不写、但也别偷偷写**：返回 `reasons` 与 `score`，界面上能显示"这句我没记，
 *    因为……"，用户可以当场推翻。
 *
 * @module ui-copilot/write-gate
 */

/**
 * 门槛能写的三种记忆。
 *
 * 不含 `affect`：情感记忆由人格层按情感公式产出，门槛只负责"这件事值得留下"。
 * 一个入口一个职责，才不会出现两套阈值互相打架。
 */
export type WritableKind = 'episode' | 'preference' | 'fact'

/** 一条候选记忆。 */
export interface Candidate {
  readonly kind: WritableKind
  /** 要写进库里的文本：**取原话的子串**，不加工。 */
  readonly text: string
  /** 0..1：这件事有多重。 */
  readonly importance: number
  /** 为什么判成这个种类（给人看的）。 */
  readonly reason: string
}

/** 门槛的判定结果。 */
export interface GateVerdict {
  /** 分数 ≥ 阈值才写。 */
  readonly score: number
  readonly threshold: number
  /** 写不写。 */
  readonly write: boolean
  /** 命中的规则（空表示一句闲聊）。 */
  readonly reasons: readonly string[]
  /** 要写的记忆（`write=false` 时为空）。 */
  readonly candidates: readonly Candidate[]
  /**
   * 情绪底色：这句话说出口时的 PAD 与强度。
   *
   * 与文本规则**分开**记：强烈的情绪本身就是值得记的事（"他那天是真的火"），
   * 哪怕句子里没有一个"偏好词"。
   */
  readonly affectIntensity: number
}

/** 判定所需的一切；纯函数，不读时钟、不读库。 */
export interface GateInput {
  readonly text: string
  /** 说话人当时的 PAD（没有就不传，不要编一个）。 */
  readonly pad?: { readonly pleasure: number; readonly arousal: number; readonly dominance: number } | undefined
  /** 这句话说出口的时刻，用来判"具体到哪天"的信息。 */
  readonly at?: number | undefined
}

/** 判定阈值。0.35 的依据：单条弱信号（只说了一个偏好词）是 0.4，够；纯寒暄是 0。 */
export const WRITE_THRESHOLD = 0.35

/** 一句话最多提炼几条：多到这个数，说明门槛失效了，宁可少。 */
const MAX_CANDIDATES = 3

interface Rule {
  readonly id: string
  /** 命中时给出的分数。 */
  readonly weight: number
  readonly test: (text: string) => boolean
  readonly candidate?: (text: string) => Candidate | undefined
}

/**
 * 「要记住」这种**显式指令**：权重最高，因为这是用户亲口要求的。
 * 它凌驾于其它一切判断——用户说记住，就记住。
 */
const EXPLICIT: readonly RegExp[] = [/记住/, /记一下/, /别忘了/, /别忘记/, /帮我记/, /提醒我/, /下次记得/]

/** 偏好与厌恶：都是"以后要照顾到的"。 */
const PREFERENCE: readonly RegExp[] = [
  /我喜欢/, /我偏爱/, /我习惯/, /我更愿意/, /我倾向/,
  /我讨厌/, /我不喜欢/, /我受不了/, /我烦/, /我最怕/, /我不想/,
]

/** 身份与称呼：定了就长期有效，且直接影响怎么叫。 */
const IDENTITY: readonly RegExp[] = [/我叫/, /叫我/, /我是做/, /我的名字/, /我姓/]

/** 具体的事：钱、期、人、量——带数字或时间点的话，事后要对得上。 */
const CONCRETE: readonly RegExp[] = [
  /\d+(?:\.\d+)?\s*(?:万|千|百|块|元|天|周|个月|年)/,
  /(?:下周|下个月|下季度|明天|后天|月底|年底|周五|周六|周日|星期一|星期二|星期三|星期四|星期五)/,
  /手头紧|预算紧|没预算|超支|亏了|赚了/,
]

/** 承诺：答应了就得兑现，是羁绊数值的原料。 */
const PROMISE: readonly RegExp[] = [/我会/, /我保证/, /包在我身上/, /我一定/, /我答应/]

const RULES: readonly Rule[] = [
  {
    id: 'explicit-remember',
    weight: 1,
    test: text => EXPLICIT.some(pattern => pattern.test(text)),
    candidate: text => ({
      kind: 'fact', text: clip(text), importance: 0.9,
      reason: '你明确要求记住这句话',
    }),
  },
  {
    id: 'identity',
    weight: 0.7,
    test: text => IDENTITY.some(pattern => pattern.test(text)),
    candidate: text => ({
      kind: 'fact', text: clip(text), importance: 0.8,
      reason: '这句在定身份或称呼，之后一直要用',
    }),
  },
  {
    id: 'preference',
    weight: 0.5,
    test: text => PREFERENCE.some(pattern => pattern.test(text)),
    candidate: text => ({
      kind: 'preference', text: clip(text), importance: 0.6,
      reason: '这句说了偏好或厌恶，以后要照顾到',
    }),
  },
  {
    id: 'promise',
    weight: 0.6,
    test: text => PROMISE.some(pattern => pattern.test(text)),
    candidate: text => ({
      kind: 'episode', text: clip(text), importance: 0.7,
      reason: '这句是承诺，将来要兑现',
    }),
  },
  {
    id: 'concrete',
    weight: 0.45,
    test: text => CONCRETE.some(pattern => pattern.test(text)),
    candidate: text => ({
      kind: 'fact', text: clip(text), importance: 0.6,
      reason: '这句带具体的钱、日期或量，事后要对得上',
    }),
  },
]

/** 结论的长度上限：一句原话再长，提炼出来也只留最能站住的那段。 */
const MAX_TEXT = 120

/**
 * 取原话本身（超长则截断）——**不改写**。
 * @param text - 原话。
 * @returns 可入库的文本。
 */
const clip = (text: string): string => {
  const trimmed = text.trim().replace(/\s+/g, ' ')
  return trimmed.length <= MAX_TEXT ? trimmed : `${trimmed.slice(0, MAX_TEXT)}…`
}

/**
 * 情绪强度：PAD 的偏离量 × 唤起度。
 *
 * 公式：`max(|p|,|a|,|d|)` 打底，乘 `0.6 + 0.4×arousal`——平静的难过（低唤起）
 * 不该和炸毛一样重，这是"时间形状"的一部分。
 * @param pad - 说话时的 PAD。
 * @returns 0..1。
 */
export function affectIntensityOf(pad: { pleasure: number; arousal: number; dominance: number }): number {
  const away = Math.max(Math.abs(pad.pleasure), Math.abs(pad.arousal), Math.abs(pad.dominance))
  return Math.max(0, Math.min(1, away * (0.6 + 0.4 * Math.max(0, pad.arousal))))
}

/**
 * 判一句话配不配变成记忆。
 *
 * 纯函数：同样的输入永远同样的判断——这样"为什么记住了这句"才能被复现、被追责。
 * @param input - 原话与当时的心情。
 * @returns 判定结果（含理由与候选）。
 */
export function gateWrite(input: GateInput, options: { readonly floor?: number } = {}): GateVerdict {
  const text = typeof input.text === 'string' ? input.text.trim() : ''
  const affectIntensity = input.pad === undefined ? 0 : affectIntensityOf(input.pad)
  /**
   * 门槛可以按**记忆预设**调：陪伴型更高（宁可少记，也别把每句都记成档案），
   * 干活型仍是 0.35（与既有行为一致）。不传就是默认值。
   */
  const threshold = typeof options.floor === 'number' && options.floor >= 0 && options.floor <= 1
    ? options.floor
    : WRITE_THRESHOLD
  if (text === '') {
    return { score: 0, threshold, write: false, reasons: [], candidates: [], affectIntensity }
  }

  /**
   * **问句不是事实。**
   *
   * 实测踩过：老板问"你还记得我是做什么的吗？"，里面含"我是做"——
   * 于是这句话被当成身份事实写进记忆，之后模型真拿它当"老板说过的话"。
   * 记忆一旦被问题污染，后面所有"记得"都是假的。
   * 所以只要是问句（结尾问号或含"吗/呢/么"），除了"记住"这种显式指令，一律不写。
   */
  const asksQuestion = /[？?]\s*$/.test(text) || /[吗呢么]\s*[？?]?\s*$/.test(text)
  const explicit = /记住|记一下|别忘了|别忘记|帮我记|提醒我|下次记得/.test(text)
  const hits = RULES.filter(rule => rule.test(text) && (!asksQuestion || explicit))
  const reasons = hits.map(rule => `${rule.id}:${rule.weight}`)
  // 多信号叠加但要收敛：三条弱信号不该压过一条"记住"。
  const raw = hits.reduce((total, rule) => total + rule.weight, 0)
  const score = Math.min(1, raw === 0 ? 0 : raw / (1 + 0.35 * (hits.length - 1)))

  const candidates: Candidate[] = []
  for (const rule of hits) {
    const candidate = rule.candidate?.(text)
    // 同一句话只记一次：`fact` 与 `preference` 用同一句原文，会让"我记了几件事"虚高。
    // 留先命中的那条（规则按权重从高到低排，先到的就是更该算的那一种）。
    if (candidate !== undefined && !candidates.some(row => row.text === candidate.text)) {
      candidates.push(candidate)
    }
    if (candidates.length >= MAX_CANDIDATES) break
  }

  /**
   * 情绪很重的话也要记，即使没有一个"偏好词"。
   *
   * 这是"触景生情"的另一半：文本没信号、但当时情绪强度 ≥ 0.6，说明这句话有分量。
   * 记成 `episode` 而不是 `affect`：`affect` 由人格层按情感公式产，门槛在两处，
   * 这里只负责"这件事值得留下"。
   */
  const emotional = affectIntensity >= 0.6
  if (emotional) reasons.push(`affect:${affectIntensity.toFixed(2)}`)
  if (candidates.length === 0 && emotional) {
    candidates.push({ kind: 'episode', text: clip(text), importance: 0.5, reason: '说这句的时候情绪很重' })
  }

  const write = candidates.length > 0 && (score >= threshold || emotional)
  return {
    score, threshold, write,
    reasons,
    candidates: write ? candidates : [],
    affectIntensity,
  }
}
