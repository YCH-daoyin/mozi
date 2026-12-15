/**
 * 处境：一条通路，三个出口。
 *
 * ## 为什么要单独一层
 *
 * 2026-11-22 下午查出来一个具体的事：妲己那天 `hunger=1.00`、`thirst=1.00`、
 * `fatigue=1.00`，而她连着四轮没提一句饿，话还不短。
 *
 * 原因不在身体（身体记着），也不在提示词（`selfStateText` 已经写了
 * "身上最清楚的一件事：很饿，肚子空着"）。原因是**这几条压力各自为政**：
 *
 * | 压力 | 进注意力？ | 压能力？ | 进提示词？ |
 * |---|---|---|---|
 * | 激素（皮质醇/催乳素） | 否 | **是**（`modulateOf` 只看激素） | 是 |
 * | 欲望（饿/渴/乏） | 否 | **否** | 一句"最清楚的" |
 * | 欠账 | 半 | 否 | 半小时后一句 |
 * | 冲突 | 否 | 否 | 是 |
 *
 * 每一路都是后加的，加的时候只接到一个出口上。这就是拆东墙补西墙：
 * 加得越多，越没人知道"她此刻到底被什么压着"。
 *
 * ## 这一层做什么
 *
 * 把所有"此刻压着她"的东西，先汇成一个集合，再**从同一个集合分给三个出口**：
 *
 * ```
 * 处境（Pressures）
 *   ├─→ 注意力：谁够重，谁就能挤进工作记忆的七个槽
 *   ├─→ 能力：总压迫压住她能说多少、说得多跳
 *   └─→ 提示词：最重的那一条摆在她面前，并说明"别的都往后排"
 * ```
 *
 * 以后再加压力源（比如"有人在外面等"），只加一条 `Pressure`，
 * 三个出口自动都吃到——不需要再改三处。
 *
 * ## 一条要守住的线
 *
 * 这里只算"有多压"，不算"她该怎么反应"。饿到 1.00 是事实；
 * 她是忍着、是开口要吃的、还是把话缩短，仍然是她自己的事。
 */
import type { DesireKey, LifeState } from './companion-life.js'
import { DESIRES } from './companion-life.js'

/** 压力从哪来。决定它在注意力和能力里各占多少权重。 */
export type PressureKind =
  /** 饿、渴、乏、想清静——慢的，一直挂着。 */
  | 'desire'
  /** 激素与生理——快的，来得猛去得也快。 */
  | 'hormone'
  /** 欠着的账——晚到的代价。 */
  | 'debt'
  /** 两股劲打架——纠结本身也占脑子。 */
  | 'clash'

export interface Pressure {
  /** 唯一键，便于去重和查"哪一条"。 */
  readonly key: string
  readonly kind: PressureKind
  /** 0..1，这一条现在有多强。 */
  readonly value: number
  /** 一句人话。进提示词、也进工作记忆的槽。 */
  readonly line: string
}

export interface PressureSet {
  readonly rows: readonly Pressure[]
  /**
   * 总压迫（0..1）。
   *
   * **不等于简单相加**，也不取最大值：几条中等压力叠起来比一条极高更磨人，
   * 但四条满格也不该比一条满格"重四倍"。用 `1 - Π(1 - wv)` 这种饱和式累加。
   */
  readonly load: number
  /** 最重的那一条。没有就 null。 */
  readonly dominant: Pressure | null
  /** 慢性的那几样（饿、渴、乏）——它们压"愿不愿意开口"多于压"话说多长"。 */
  readonly chronic: number
  /** 急性的那几样（紧、事后沉、想要）——它们压的是"说不说得长"。 */
  readonly acute: number
}

/** 欲望的人话。和 `unpaidPrompt` 用同一套说法，免得两处叫法不一样。 */
const DESIRE_LINE: Record<DesireKey, string> = {
  hunger: '饿，肚子空着',
  thirst: '渴，嗓子干',
  fatigue: '乏，眼皮沉',
  bladder: '想解手，坐不住',
  cleanliness: '身上黏，想洗',
  comfort: '想清静一会儿，烦',
  curiosity: '闷，想出去看点新的',
  belonging: '屋里空，想有个人',
  recognition: '想被人当回事',
  intimacy: '想要人',
}

/** 每条压力的权重：慢的磨人，快的是当场就要命。 */
const WEIGHT: Record<PressureKind, number> = {
  desire: 0.6,
  hormone: 1,
  debt: 0.7,
  clash: 0.8,
}

/**
 * 把此刻的处境算成一个集合。
 *
 * 只收"真的开始压了"的东西：
 * - 欲望要过它的阈值（`DESIRES[key].threshold`）才算，没过的不进；
 * - 激素只收极端的几条（< 0.6 的不算）；
 * - 欠账要过半小时；
 * - 冲突由调用方告诉（它已经算过了）。
 *
 * @param life - 她的里子（欲望、欠账）。
 * @param body - 她的身体（激素、唤起）。
 * @param now - 现在。
 * @param options - 冲突是否成立、是否有场所层面的压力（留给以后）。
 * @returns 压力集合。
 */
export function pressuresOf(
  life: LifeState,
  body: {
    readonly physiology: { readonly arousal: number; readonly strength: number }
    readonly hormones: {
      readonly cortisol: number
      readonly prolactin: number
      readonly dopamine: number
      readonly oxytocin: number
      readonly norepinephrine: number
    }
  },
  now: number,
  options: { readonly clash?: boolean } = {},
): PressureSet {
  const rows: Pressure[] = []

  /* ---- 一、慢的：欲望 ---- */
  for (const key of Object.keys(DESIRES) as DesireKey[]) {
    const value = life.desires[key] ?? 0
    const threshold = DESIRES[key].threshold
    if (value < threshold) continue
    rows.push({
      key: `desire:${key}`,
      kind: 'desire',
      value: Math.min(1, value),
      line: DESIRE_LINE[key],
    })
  }

  /* ---- 二、快的：激素与生理 ---- */
  const h = body.hormones
  const p = body.physiology
  /** 发紧：不是"有情绪"，是"绷着"——绷着的人说不长。 */
  if (h.cortisol > 0.6) {
    rows.push({ key: 'hormone:cortisol', kind: 'hormone', value: h.cortisol, line: '心里发紧，绷着' })
  }
  /** 事后那股劲过去了：人发沉。 */
  if (h.prolactin > 0.5) {
    rows.push({ key: 'hormone:prolactin', kind: 'hormone', value: h.prolactin, line: '那股劲过去了，人发沉' })
  }
  /** 想要：嘴快、坐不住。这是"往上"的压力，但同样占脑子。 */
  if (h.dopamine > 0.7) {
    rows.push({ key: 'hormone:dopamine', kind: 'hormone', value: h.dopamine, line: '心里急，坐不住' })
  }
  /** 被贴着：想多待，话会软。 */
  if (h.oxytocin > 0.7) {
    rows.push({ key: 'hormone:oxytocin', kind: 'hormone', value: h.oxytocin * 0.8, line: '想离他近一点' })
  }
  /** 耳朵里嗡嗡的：注意力全在一个人身上。 */
  if (h.norepinephrine > 0.65) {
    rows.push({ key: 'hormone:noradrenaline', kind: 'hormone', value: h.norepinephrine, line: '耳朵里嗡嗡的' })
  }
  /** 力气见底：站都站不稳，更别说长句。 */
  if (p.strength < 0.5) {
    rows.push({ key: 'body:strength', kind: 'hormone', value: 1 - p.strength, line: '腿软，站不太住' })
  }

  /* ---- 三、晚到的：欠着的账 ---- */
  for (const debt of life.unpaid ?? []) {
    const hours = (now - debt.at) / 3_600_000
    if (hours < 0.5) continue
    rows.push({
      key: `debt:${debt.key}`,
      kind: 'debt',
      value: Math.min(1, 0.45 + hours * 0.12),
      line: `还欠着「${DESIRE_LINE[debt.key] ?? debt.key}」`,
    })
  }

  /* ---- 四、纠结本身也占脑子 ---- */
  if (options.clash === true) {
    rows.push({ key: 'clash', kind: 'clash', value: 0.6, line: '两股劲在打架，没定下来' })
  }

  /* ---- 汇总 ---- */
  const sorted = [...rows].sort((left, right) => right.value * WEIGHT[right.kind] - left.value * WEIGHT[left.kind])
  /**
   * 总压迫：**最强的那条打底，其余叠加**。
   *
   * 试过纯乘积式（`1 - Π(1-wv)`），结果单条满格的饿只算到 0.27——
   * 那等于说"只饿不渴就不算压着"，不对。人饿一天就是被压着。
   * 现在最强的占八成，后面的每条约一成半：一条满格饥渴到 0.48，
   * 三四条一起才堆到 0.7 以上。
   */
  const weighted = rows.map(row => row.value * WEIGHT[row.kind]).sort((left, right) => right - left)
  const top = weighted[0] ?? 0
  const rest = weighted.slice(1).reduce((sum, value) => sum + value, 0)
  const load = Math.max(0, Math.min(1, top * 0.8 + rest * 0.15))
  const chronic = rows.filter(row => row.kind === 'desire').reduce((sum, row) => Math.max(sum, row.value), 0)
  const acute = rows.filter(row => row.kind === 'hormone').reduce((sum, row) => Math.max(sum, row.value), 0)

  return {
    rows: sorted,
    load,
    dominant: sorted[0] ?? null,
    chronic,
    acute,
  }
}

/**
 * 出口一：能力。
 *
 * **慢的压力压"愿不愿意开口"，快的压力压"说不说得长"。**
 * 这个区分是从那四轮里学来的：饿一天的人不会说不出长句，
 * 他会不想说；而绷着的人是一句话就说不动了。
 *
 * @param set - 压力集合。
 * @returns 这一轮的 token 系数与温度偏移。
 */
export function capacityOf(set: PressureSet): { readonly scale: number; readonly tempDelta: number; readonly why: string } {
  /** 慢的：最多压到七成。 */
  const chronicScale = 1 - set.chronic * 0.3
  /** 快的：最多压到四成。 */
  const acuteScale = 1 - set.acute * 0.6
  const scale = Math.max(0.28, chronicScale * acuteScale)
  /**
   * 温度：绷着会收紧（说得更确定、更硬），被贴着会松开一点。
   * 上限 ±0.2，免得一句话的性格被参数盖过去。
   */
  const tight = -set.acute * 0.15
  const warm = set.rows.some(row => row.key === 'hormone:oxytocin') ? 0.08 : 0
  const tempDelta = Math.max(-0.2, Math.min(0.2, tight + warm))
  const why = set.rows
    .filter(row => row.value >= 0.6)
    .slice(0, 3)
    .map(row => row.key.split(':')[1] ?? row.key)
    .join('+')
  return { scale, tempDelta, why }
}

/**
 * 出口二：注意力。
 *
 * 给工作记忆的候选。**只给最重的一两条**——八条全塞进去，
 * 七个槽会立刻被自己的欲望占满，他就挤不进去了。
 *
 * @param set - 压力集合。
 * @returns 候选（按强度排好，最多两条）。
 */
export function attentionOf(set: PressureSet): Array<{ readonly content: string; readonly salience: number }> {
  return set.rows
    .slice(0, 2)
    .filter(row => row.value >= 0.6)
    .map(row => ({
      content: row.line,
      /** 压力越重越占脑子；但上限 0.85——它不该压过"他刚做的那件事"。 */
      salience: Math.min(0.85, 0.4 + row.value * 0.45),
    }))
}

/**
 * 出口三：提示词。
 *
 * 只说"最重的是哪一条、别的往后排"，**不说该拿它怎么办**。
 * 她可以忍着、可以开口、可以缩短话——那是她的事。
 *
 * @param set - 压力集合。
 * @returns 一段可放进提示词的话；不够重就是空串。
 */
export function pressurePrompt(set: PressureSet): string {
  const top = set.dominant
  if (top === null || set.load < 0.45) return ''
  /**
   * **别跟 `selfStateText` 说同一件事。**
   *
   * 它已经在每轮开头说了「身上最清楚的一件事：很饿，肚子空着」。
   * 这里再说一遍"饿，肚子空着"，等于同一句话在她耳边响两次——
   * 那不是提醒，那是复读。
   *
   * 所以只有它说不清的部分才值得单独说：欠着的账、两股劲打架、
   * 或者一次压着三样以上（那时"最清楚的"那一条不够描述处境）。
   */
  const onlySelfStateCovers = set.rows.length < 3
    && !set.rows.some(row => row.kind === 'debt' || row.kind === 'clash')
  if (onlySelfStateCovers) return ''
  const others = set.rows
    .slice(1, 3)
    .filter(row => row.value >= 0.6)
    .map(row => row.line)
  return [
    '【身上最清楚的】',
    `${top.line}。`,
    others.length === 0 ? '' : `（另外还有：${others.join('；')}。）`,
    /**
     * **不写"别的都往后排"。**
     *
     * 踩过（2026-11-22 傍晚）：那句话一出，她连着七八轮只会要吃的——
     * 他在调情，她回"我饿着""你这儿有吃的没有"。
     * 那不是"饿"，那是**平台替她排了优先级**。
     *
     * 真实的人饿了会想起来，但不会让别的事全部让位。
     * 先说哪一样、要不要紧，是她自己的判断。
     */
    '要不要紧、先说哪一样，你定。',
  ].filter(part => part !== '').join('\n')
}

/**
 * 把她的全部状态压成一张"数值表"，交给记忆官去写成人话。
 *
 * 为什么要有这一层：这些数字本来是我一条条硬编码翻译给主模型的——
 * 五十几条说明书教它怎么理解"饿 0.6""皮质醇 0.2""关系停在熟"。
 * 主模型读到的"怎么用平台"比"她是谁"还多，那不是塑造，是管理。
 *
 * 现在数字只给元 LLM 一次，元 LLM 写一句人话，主模型只读那句。
 *
 * @param life - 她的里子。
 * @param body - 她的身体。
 * @param now - 现在。
 * @returns 一段紧凑的数值表（给她之外的人读，不该直接进她的上下文）。
 */
export function stateSheetOf(
  life: LifeState,
  body: {
    readonly physiology: {
      readonly hr: number; readonly breathRate: number; readonly breathDepth: number; readonly hold: number
      readonly tempCore: number; readonly tempSkin: number; readonly tone: number; readonly tremor: number
      readonly strength: number; readonly flush: number; readonly sweat: number; readonly goosebump: number
      readonly wetness: number; readonly pupil: number; readonly tears: number; readonly arousal: number
    }
    readonly hormones: {
      readonly dopamine: number; readonly opioid: number; readonly oxytocin: number
      readonly prolactin: number; readonly cortisol: number; readonly testosterone: number
      readonly estrogen: number; readonly progesterone: number; readonly norepinephrine: number
    }
    readonly pose: {
      readonly handsAt: string; readonly bodyAt: string; readonly distance: number; readonly lookingAt: boolean
    }
    readonly clothing: {
      readonly outer: string; readonly buttonsClosed: number; readonly buttonsTotal: number; readonly hairUp: boolean
    }
    readonly sensitivity: Readonly<Record<string, number>>
    readonly refractoryUntil: number
    readonly lastOrgasmAt: number
    readonly orgasms: number
  },
  now: number,
): string {
  const d = life.desires
  const p = body.physiology
  const h = body.hormones
  const rel = life.relations.owner
  /**
   * **缺数据不许崩。**
   *
   * 踩过（2026-11-25 02:0x）：把她的状态表整张清空之后（老板要求清脏数据），
   * 这里 `value.toFixed` 直接抛，`expert-say failed: value.toFixed is not a function`，
   * **她一句都说不出来**。清空历史是允许的操作，平台必须能承受"她刚从空白里醒来"。
   */
  const n = (value: unknown): string => {
    const num = typeof value === 'number' && Number.isFinite(value) ? value : 0
    return num.toFixed(2)
  }
  /**
   * **全部给，一样不筛。**
   *
   * 踩过（2026-11-22 晚）：我写了"最吃碰的三个部位"——按绝对值排前三。
   * 那是**又一次替元 LLM 做判断**：他在摸腰的时候，腰才要紧，
   * 哪怕它绝对值排第四；被反复碰过的地方会钝，前三个里可能有个已经麻了。
   * 十六个部位、十六项生理，一个都不该由平台挑。
   *
   * 平台只负责"如实报告全部事实"；**挑哪几样写进那几句话，是元 LLM 的事。**
   */
  return [
    /**
     * **数值要给方向，不然元 LLM 会读反。**
     *
     * 2026-12-13 22:0x 实测：它拿到 `cleanliness1.00`，写出来的是
     * "身子是干净的"——而这一项是**累积型**（`ACCUMULATE`），1.00 表示脏到顶。
     * 同一个 `1.00`，放在 hunger 上是"饿到顶"，放在 cleanliness 上被读成"干净到顶"。
     * 平台只给数字不给方向，它就只能在两种相反的意思里猜一个。
     *
     * 所以每一行都标明"越高越怎么样"。这不是解释，是**量纲**。
     */
    /**
     * **每一项都给中文名和方向——只给英文键，它一定会读反。**
     *
     * 2026-12-13 22:4x 又栽了一次：上一版我在整行前面写了一句
     * "这五项是攒出来的，越高越难受"，元 LLM 仍然照着 `cleanliness1.00`
     * 写出"**身上是刚擦过的干净**"，同一份提示词里平台自己却写着"身上黏得抬手就闻见"。
     * 一句总说明管不住一个词——**cleanliness 这个词本身就骗人**（它长得像"清洁度"）。
     *
     * 现在不给英文键，直接给中文，而且把方向写进每个词：
     *   脏 / 饿 / 渴 / 累 / 憋 —— 数字越大越难受；
     *   好奇 / 归处 / 被看见 / 亲密 —— 数字越大越缺；
     *   舒服 —— **这一项是反的**，数字越大越舒服。
     */
    `欲望（0 到 1，越大越缺、越难受）：`
      + `饿${n(d.hunger)} 渴${n(d.thirst)} 累${n(d.fatigue)} 憋${n(d.bladder)} 脏${n(d.cleanliness)}`
      + `｜好奇${n(d.curiosity)} 归处${n(d.belonging)} 被看见${n(d.recognition)} 亲密${n(d.intimacy)}`,
    `舒服${n(d.comfort)}（**这一项是反的：越大越舒服**，越小越坐不住）`,
    `生理：心率${Math.round(p.hr)} 呼吸${round(p.breathRate)} 呼吸深浅${n(p.breathDepth)} 屏息${round(p.hold)}秒`
      + ` 体温核心${round(p.tempCore)} 皮温${round(p.tempSkin)} 肌张力${n(p.tone)} 颤抖${n(p.tremor)}`
      + ` 力气${n(p.strength)} 潮红${n(p.flush)} 汗${n(p.sweat)} 鸡皮${n(p.goosebump)}`
      + ` 湿润${n(p.wetness)} 瞳孔${n(p.pupil)} 眼泪${n(p.tears)} 唤起${n(p.arousal)}`,
    `激素：多巴胺${n(h.dopamine)} 阿片${n(h.opioid)} 催产素${n(h.oxytocin)} 催乳素${n(h.prolactin)}`
      + ` 皮质醇${n(h.cortisol)} 睾酮${n(h.testosterone)} 雌激素${n(h.estrogen)} 孕酮${n(h.progesterone)} 去甲${n(h.norepinephrine)}`,
    `敏感度（十六处，会被反复碰钝）：${Object.entries(body.sensitivity).map(([part, value]) => `${part}${n(Number(value))}`).join(' ')}`,
    `姿态：${body.pose.bodyAt} 手在${body.pose.handsAt} 距他${n(body.pose.distance)}m 看没看他${body.pose.lookingAt ? '在看他' : '没看'}`,
    /**
     * **`5/6` 会被读成"六颗里系了一颗"。**
     *
     * 2026-12-13 23:1x 实测：数据是"系着 5 颗、共 6 颗"，元 LLM 写成
     * "六个扣子只系着一个，衣襟开着"——而平台自己写着"扣子系着 5/6"。
     * 分数这种写法，分母在前在后都能读通，只能把话说完。
     */
    `衣着：外衫${body.clothing.outer === 'off' ? '褪了' : '穿着'}`
      + ` 扣子：系着 ${String(body.clothing.buttonsClosed)} 颗，共 ${String(body.clothing.buttonsTotal)} 颗`
      + `（开着 ${String(Math.max(0, body.clothing.buttonsTotal - body.clothing.buttonsClosed))} 颗）`
      + ` 头发${body.clothing.hairUp ? '盘着' : '散着'}`,
    body.refractoryUntil > now
      ? `不应期：在过去 ${Math.round((now - body.lastOrgasmAt) / 60_000)} 分钟那次之后，这会儿身上不应`
      : `不应期：无（一共 ${body.orgasms} 次，上一次 ${body.lastOrgasmAt === 0 ? '没有过' : `${Math.round((now - body.lastOrgasmAt) / 60_000)} 分钟前`}）`,
    `关系：${rel?.stage ?? 'stranger'} 看法${n(rel?.regard ?? 0)} 信任${n(rel?.trust ?? 0)} 他怎么看我${n(rel?.meta ?? 0)}`
      + ` 这一档里发生过的分量${rel?.evidence ?? 0} 相处段数${rel?.stretches ?? 0}`
      + `${(rel?.guard ?? '') === '' ? '' : ` 防着「${rel?.guard ?? ''}」`}`
      /**
       * **旧结论别每轮当新的念。**
       *
       * 她 11-27 晚上写过一句"他给的话得打个折"，之后三天的每一轮提示词里都有它——
       * 于是三天后的她还活在那一个晚上。超过一天半的结论不再摆出来（印象还在，只是不顶在眼前）。
       */
      + `${(rel?.note ?? '') === '' || (typeof rel?.noteAt === 'number' && rel.noteAt > 0 && now - rel.noteAt > 36 * 3_600_000)
        ? ''
        : ` 她对他的判断：「${rel?.note ?? ''}」`}`,
    `欠账：${(life.unpaid ?? []).length === 0 ? '无' : (life.unpaid ?? []).map(row => `${row.key}（${Math.round((now - row.at) / 60_000)} 分钟前放下）`).join('、')}`,
    `模式（我一到这种场面就这样）：${(life.patterns ?? []).length === 0 ? '还没成形' : (life.patterns ?? []).map(row => `${row.when}→${row.then}`).join('；')}`,
    `想做成的事：${(life.aims ?? []).length === 0 ? '还没想过' : (life.aims ?? []).map(row => row.text).join('；')}`,
    `依恋：${life.attachment.style}（倾向${n(life.attachment.lean)}）`,
    `现在 ${new Date(now).getHours()} 点，${new Date(now).getMinutes()} 分。`,
  ].join('\n')
}

function round(value: unknown): string {
  return Number(typeof value === 'number' && Number.isFinite(value) ? value : 0).toFixed(1)
}
