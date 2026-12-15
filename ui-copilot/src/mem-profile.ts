/**
 * 记忆的**特性层**：写什么、怎么查、怎么给模型看。
 *
 * 它不实现存储（那是 mem-sqlite / 向量 / 图的事），只决定"用哪套做法"。
 * 之所以单独一层：以前这三件事散在业务插件里（掌柜的记忆装配、写入门槛、
 * 检索格式），结果任何别的 agent 都用不上——**这就是特制，不是插件**。
 *
 * ## 只有两套预设
 *
 * 老板定的：冲突只有两类——**干活的**和**陪人的**。所以这里不给用户调十几个参数，
 * 只给两套预设，跟着"这个人是干什么的"走：
 *
 * | | 干活型 | 陪伴型 |
 * |---|---|---|
 * | 目标 | 别漏事、别记错 | 像个人，不像档案 |
 * | 先记什么 | 事实、承诺、期限、数字 | 他讲过的事、当时的语气、没说完的话 |
 * | 怎么查 | 按任务/项目/时间，宁可多给 | 按时间翻、"上次那件事"，宁可少给 |
 * | 先给看什么 | 任务、单子、期限 | 关系、未说完的事、此刻状态 |
 * | 主动性 | 不主动翻旧账（打断干活） | 可以提，但有分寸 |
 *
 * ## 给用户的三根旋钮（可选，不选就按预设）
 *
 * - 记多少：只记要紧的 / 尽量都记
 * - 提不提旧事：从不主动提 / 偶尔 / 常提
 * - 会不会淡忘：记得久 / 越久越淡
 *
 * 引擎（sqlite / 向量 / 图）**不在旋钮里**：它是部署决策，不是人的性格。
 *
 * @module ui-copilot/mem-profile
 */

/**
 * 这个人是干什么的。
 *
 * `crew` 是 2026-11-23 加的第三种：剧组的**手艺人**（编剧/导演这类）。
 * 跟 `work` 的差别在"有没有上次"，跟 `companion` 的差别在"要不要讨人喜欢"。
 */
export type Purpose = 'work' | 'companion' | 'crew' | 'task'

/** 用户能感知、能选的旋钮。 */
export interface Knobs {
  /** 记多少：只记要紧的 / 尽量都记。 */
  readonly remember?: 'little' | 'most'
  /** 提不提旧事。 */
  readonly mentionOld?: 'never' | 'sometimes' | 'often'
  /** 会不会淡忘。 */
  readonly fade?: 'slow' | 'normal'
}

/** 一套预设解析后的做法（内部用，不直接给界面）。 */
export interface MemoryPolicy {
  readonly purpose: Purpose
  /** 写入门槛：高于这个分才记。 */
  readonly writeFloor: number
  /** 哪些类型优先写（命中即加权重）。 */
  readonly preferKinds: readonly string[]
  /** 装配时排在前面的类型。 */
  readonly showFirst: readonly string[]
  /** 一次最多给模型看几条。 */
  readonly maxCards: number
  /** 允许主动提旧事吗（陪伴型才有意义）。 */
  readonly mayRaiseOld: boolean
}

/**
 * 两套预设。
 *
 * 数字不是拍脑袋：干活型 floor 0.35（原来就是这个值，行为和现在一致）；
 * 陪伴型 0.45——**宁可少记，也别把每句话都记成档案**，那是调查员不是伴儿。
 * @param purpose - 干什么的。
 * @param knobs - 用户可选的三根旋钮（不填就按预设）。
 * @returns 解析后的策略。
 */
export function resolvePolicy(purpose: Purpose, knobs: Knobs = {}): MemoryPolicy {
  const base: MemoryPolicy = purpose === 'companion'
    ? {
      purpose,
      writeFloor: 0.45,
      preferKinds: ['episode', 'preference'],
      showFirst: ['episode', 'preference', 'fact'],
      maxCards: 4,
      mayRaiseOld: true,
    }
    /**
     * 手艺人：**要"上次"，不要"讨好"**。
     *
     * 跟 `companion` 一样优先记 `episode`（"这场她不肯先开口"是事，不是事实卡），
     * 门槛也取 0.45——他记的是细节，挑着记不如记全。
     * 但 `mayRaiseOld` 是 false：他**不主动开口**，也就没有"主动提旧事"这回事。
     * 跟 `work` 的差别就在那个 0.45 和 `episode` 排第一——**干活型只记交办和结果。**
     */
    : purpose === 'crew'
    ? {
      purpose,
      writeFloor: 0.45,
      preferKinds: ['episode', 'preference'],
      showFirst: ['episode', 'preference', 'fact'],
      maxCards: 6,
      mayRaiseOld: false,
    }
    : {
      purpose,
      writeFloor: 0.35,
      preferKinds: ['fact'],
      showFirst: ['fact', 'preference', 'episode'],
      maxCards: 6,
      mayRaiseOld: false,
    }

  // 旋钮只调"记多少"和"提不提旧事"，不动类型偏好——那是预设的骨。
  const remember = knobs.remember ?? 'little'
  const writeFloor = remember === 'most' ? Math.max(0, base.writeFloor - 0.1) : base.writeFloor
  const maxCards = remember === 'most' ? base.maxCards + 3 : base.maxCards
  const mayRaiseOld = base.purpose === 'companion'
    ? (knobs.mentionOld ?? 'sometimes') !== 'never'
    : base.mayRaiseOld
  return { ...base, writeFloor, maxCards, mayRaiseOld }
}

/**
 * 一句记忆该排在多前。
 *
 * 排序只表达"先给模型看什么"，不表达"该不该提"——后者是模型的事。
 * @param kind - 记忆类型。
 * @param policy - 预设。
 * @returns 越小越靠前；未知类型排最后。
 */
export function orderOf(kind: string | undefined, policy: MemoryPolicy): number {
  const at = policy.showFirst.indexOf(kind ?? '')
  return at < 0 ? policy.showFirst.length : at
}

/**
 * 按预设给一批记忆排序（不改内容，只改顺序）。
 * @param rows - 记忆。
 * @param policy - 预设。
 * @returns 新数组，按"先给看什么"排好。
 */
export function arrange<T extends { readonly kind?: string }>(rows: readonly T[], policy: MemoryPolicy): T[] {
  return [...rows].sort((left, right) => orderOf(left.kind, policy) - orderOf(right.kind, policy))
}

/**
 * 用户能看到的那几根旋钮的**人话说明**。
 *
 * 只给"能说出后果"的选项；说不出后果的（阈值、倍率、半衰期）不在这里。
 */
export const KNOB_OPTIONS = {
  remember: [
    { value: 'little', label: '只记要紧的', note: '省上下文，也不容易翻旧账' },
    { value: 'most', label: '尽量都记', note: '更懂你，但话会多、也慢一点' },
  ],
  mentionOld: [
    { value: 'never', label: '从不主动提', note: '你不问，它就不翻' },
    { value: 'sometimes', label: '偶尔提', note: '想起来会提一句' },
    { value: 'often', label: '常提', note: '记着的都爱翻出来说' },
  ],
  fade: [
    { value: 'slow', label: '记得久', note: '隔一个月也认你' },
    { value: 'normal', label: '越久越淡', note: '久不提的事会自然淡掉' },
  ],
} as const
