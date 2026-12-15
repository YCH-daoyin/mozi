/**
 * **演法层：她说的是什么，由内容决定；怎么说，由这一刻决定。**
 *
 * 为什么需要这一层（2026-11-24 半夜，老板听完 DS 的声音说"没有节奏、没有情感"）：
 *
 * DS 的合成**没有情感参数、没有语速、只有两把嗓子**（官方：不支持语速控制）。
 * 也就是说"嗓音"这一层已经到顶，再怎么调接口都不会更年轻、更软。
 *
 * 但那个"没有节奏"其实不是音质问题——是**她那 6–8 秒的话里一次不换气**。
 * 真人说六秒话至少有两次换气、一次迟疑；合成器只会给 0.1–0.2 秒的标点停顿。
 * 所以情感不是靠引擎参数，是靠**文本里的呼吸**：
 *
 *   一、**句子要多碎**（`maxSentence`）——心里堵的人只说半句；
 *   二、**在哪里停多久**（`pauseMs`）——停顿的位置本身就是意思，
 *      委屈的停顿在指责之后，不在之前；
 *   三、**要不要用省略号**（`ellipsisMax`）——"……"是她咽下去的那半句；
 *   四、**先叫一声还是先问**（`openWith`）——急着的人先喊人，堵着的人直接说事。
 *
 * 这一层是**纯函数**：给她的情绪账和关系档位，出几条能执行的话。
 * 不调模型、不碰网络，所以能被测住——"有没有节奏"从感觉变成可数的规则。
 */
import { splitSentences } from './companion-voice.js'

/** 这一刻的说话方式。 */
export interface DeliveryStyle {
  /** 单句最多几个字。超了就断。 */
  readonly maxSentence: number
  /** 关键停顿多少毫秒（块与块之间真的空这么久）。 */
  readonly pauseMs: number
  /** 全段最多允许几处「……」。 */
  readonly ellipsisMax: number
  /** 开口的第一句是什么形状。 */
  readonly openWith: 'call' | 'question' | 'flat'
  /** 允许说碎片句（不完整的短句）。 */
  readonly fragments: boolean
  /** 为什么是这样——进日志、也让她自己知道。 */
  readonly why: string
}

export interface StyleInput {
  /** 愉悦（-1..1）。 */
  readonly pleasure: number
  /** 唤起（0..1）。 */
  readonly arousal: number
  /** 掌控（0..1）。 */
  readonly dominance: number
  /** 边界被碰的强度（0..1）。0 = 没被碰。 */
  readonly line?: number
  /** 关系档位。 */
  readonly stage: 'stranger' | 'familiar' | 'close' | 'friction'
}

/**
 * 她现在该怎么说话。
 *
 * 顺序是有讲究的（先报最硬的处境）：
 * 边界被碰 > 心里堵 > 急 > 亲近 > 平常。
 * 一个人同时"心里堵又急"时，**堵优先**——因为堵着的人不会连珠炮，
 * 那种急是往里压的，不是往外冲的。
 *
 * @param input - 见 `StyleInput`。
 * @returns 这一刻的演法。
 */
export function styleOf(raw: StyleInput): DeliveryStyle {
  /**
   * **输入可能是空的（比如她刚被清空全部历史）。**
   *
   * 踩过（2026-11-25 02:0x）：把她的状态表整个删掉之后，
   * `emotion.now.pleasure` 不是数字，`toFixed` 直接抛——**她整轮说不出话**。
   * 演法层不该是"缺一个数就崩"的东西：缺就当没有，按平常演。
   */
  const num = (value: unknown): number => (typeof value === 'number' && Number.isFinite(value) ? value : 0)
  const input = {
    pleasure: num(raw.pleasure),
    arousal: num(raw.arousal),
    dominance: num(raw.dominance),
    line: num(raw.line),
    stage: raw.stage,
  }
  const line = input.line ?? 0
  if (line >= 0.5) {
    /**
     * **被冒犯的时候不该"软"下去。**
     *
     * 踩过（2026-11-24 23:43，王语嫣）：她被"乖乖"两个字标成越界 0.60、
     * 愉悦掉到 -0.77，而这一档原来给的是"14 字 + 700ms 停顿 + 两个省略号"——
     * 那套参数在亲密场合里听起来是**撒娇和喘**，于是"被冒犯"演成了"更黏人"。
     * 老板看到的是"花痴"，其实是她说不出"别这样"。
     *
     * 改成：话短，但**硬**——不拖音、不用省略号、停顿放长（每句之间是断开的），
     * 提示词里明确写"你可以说不"。
     */
    return {
      maxSentence: 18,
      pauseMs: 600,
      ellipsisMax: 0,
      openWith: 'flat',
      fragments: true,
      why: `边界被碰（${line.toFixed(2)}）——短而硬，不拖音；该说不就说不`,
    }
  }
  /**
   * **又急又堵：短，但要连着说，不能一句一停。**
   *
   * 这是被王语嫣那次教出来的分档：她当时 `p=-0.76 / a=1.00`，
   * 落进"心里堵"那一档（16 字 + 800ms），于是每句话之间空 0.8 秒——
   * 读起来像逐句蹦，机械感就是从这来的。
   * 又急又堵的人话是**连着往下压**的，不是慢慢往外吐。
   */
  if (input.pleasure <= -0.3 && input.arousal >= 0.8) {
    return {
      maxSentence: 18,
      pauseMs: 250,
      ellipsisMax: 0,
      openWith: 'flat',
      fragments: true,
      why: `又急又堵（愉悦 ${input.pleasure.toFixed(2)}、唤起 ${input.arousal.toFixed(2)}）——短句连着压下去，不停`,
    }
  }
  if (input.pleasure <= -0.3) {
    return {
      maxSentence: 24,
      pauseMs: 800,
      ellipsisMax: 1,
      openWith: 'flat',
      fragments: true,
      why: `心里堵（愉悦 ${input.pleasure.toFixed(2)}）——不解释，只说半句，停顿最长`,
    }
  }
  if (input.arousal >= 0.6) {
    return {
      maxSentence: 12,
      pauseMs: 300,
      ellipsisMax: 0,
      openWith: 'call',
      fragments: true,
      why: `急（唤起 ${input.arousal.toFixed(2)}）——先喊人，短句连着来，不停`,
    }
  }
  if (input.pleasure >= 0.3 && input.stage === 'close') {
    return {
      /**
       * **`maxSentence` 是上限，不是目标。**
       *
       * 松下来的时候给她更大的上限（40），是允许她绕、允许一句话里转两个弯；
       * 不是要求她每句都写满 40 字。堵着的时候上限压到 16，她**想绕也绕不动**——
       * 这就是"演法"落在文本上的方式：不是告诉她要有感情，是改她能说话的空间。
       */
      maxSentence: 40,
      pauseMs: 550,
      ellipsisMax: 1,
      openWith: 'call',
      fragments: false,
      why: `心里松（愉悦 ${input.pleasure.toFixed(2)}、很近）——句子可以长、可以绕，一个省略号留给撒娇`,
    }
  }
  return {
    maxSentence: 36,
    pauseMs: 400,
    ellipsisMax: 0,
    openWith: 'flat',
    fragments: false,
    why: `平常（愉悦 ${input.pleasure.toFixed(2)}、唤起 ${input.arousal.toFixed(2)}、${input.stage}）`,
  }
}

/**
 * 把演法翻成她能执行的话。
 *
 * 三条原则：
 * 一、**只说怎么断句，不说"要有感情"**——"有感情"是评论，不是指令；
 * 二、**给数**（几个字、几处省略号），她才能照做；
 * 三、**不许写动作**——那是旁白，念出来是字幕音（这条在语音层也守一遍）。
 *
 * @param style - `styleOf` 的结果。
 * @returns 一段可以直接贴进提示词的文字。
 */
export function deliveryPrompt(style: DeliveryStyle): string {
  const open = style.openWith === 'call'
    ? '- 开口先叫他一声（就一个称呼，别加修饰），再说事。'
    : style.openWith === 'question'
      ? '- 开口先问一句，答案你其实已经有了。'
      : '- 直接说事，不铺垫、不寒暄。'
  /**
   * **"形状"要说具体动作，不能给形容词。**
   *
   * 第一版只给了字数和省略号的上限，实测三种情绪写出来几乎一样
   * （都是「姚。等了你两天。茶热了两回。」）——因为"允许"不等于"必须"，
   * 模型最省力的做法就是原样说一遍。所以每一档要指定**形状**：
   * 半句停在哪、要不要重复、结尾解释不解释。
   */
  const shape = style.why.includes('边界被碰')
    ? '- 形状：说清楚，别绕——「别这样。」「我不喜欢这个。」这类句子可以整句说出来。\n'
      + '- 不要笑着岔过去，也不要用"嗯""没事"把它盖住。'
    : style.pauseMs >= 700
    ? '- 形状：把「为什么」咽掉，只留事实。一句话说完就断。\n'
      + '- 结尾不要再解释，也不要说"没事""算了"——那半句留在停顿里。'
    : style.openWith === 'call' && style.pauseMs <= 300
      ? '- 形状：先喊人（用——或！收住，别用句号），后面用六七个字的短句连着来。\n'
        + '- 可以用反问，可以重复同一个词；不要用逗号把话串长。'
      : '- 形状：可以拖一个语气词（呀、呢、么），可以重复他刚说过的那个词。'
  const ellipsis = style.ellipsisMax === 0
    ? '- 不用「……」，别把话拖软。'
    : `- 「……」最多 ${style.ellipsisMax} 处，用来咽下没说出口的那半句。`
  return [
    '【这一刻你怎么说话】',
    `- 一句最多 ${style.maxSentence} 个字。长了就断开，用句号。`,
    ellipsis,
    open,
    shape,
    style.fragments
      ? '- 允许说半句、说短语，不用把每句都说完。'
      : '- 句子可以说完整，别刻意往碎里断。',
    '- 不解释、不劝、不总结，也不写动作（不要在括号里写你在做什么）。',
    /**
     * **一句一行是"机械"的主要来源。**
     *
     * 踩过（2026-11-24 23:41，王语嫣）：那条回复被拆成八行，每行三五个字——
     * 单看每句都对，连起来读像电报。真人不这么说话：一口气里有两三句，
     * 换行是段落，不是呼吸。
     */
    '- 两三句连成一段，**不要一句一行**。换行是另起一件事，不是换气。',
    '（上面的数就是你的节奏：字数、停顿、省略号。照它断句，不要照平常那句长气往下说。）',
  ].join('\n')
}

/** 送去合成的一块。 */
export interface SpokenBlock {
  readonly text: string
  /** 这块播完空多久（毫秒）。最后一块是 0。 */
  readonly pauseAfterMs: number
}

/**
 * 把一段话切成"能插停顿"的几块。
 *
 * 为什么不能一句一块：DS 每开一个会话有 0.9–1.3 秒的起步开销（认证 + 起合成）。
 * 一句一块等于把首音拖成一句一停的机器人。所以：
 *   - **最多 3 块**，通常 2 块；
 *   - 停顿只插在**块与块之间**，一处；
 *   - 但那一处是**真的空**，不是标点里挤出来的一点点。
 *
 * 不许丢字：所有块拼起来必须等于去掉旁白的原文。
 *
 * @param text - 她的整段话。
 * @param style - 这一刻的演法。
 * @param maxBlocks - 最多几块（默认 3）。
 * @returns 块列表；没话可说就是空数组。
 */
export function planSpeech(text: string, style: DeliveryStyle, maxBlocks = 3): SpokenBlock[] {
  const sentences = splitSentences(text, style.maxSentence)
  if (sentences.length === 0) return []
  if (sentences.length === 1) return [{ text: sentences[0] ?? '', pauseAfterMs: 0 }]
  const blocks: string[] = []
  /** 均分：5 句切 2 块 → 3 + 2。宁可前一块长一点，因为开头要有东西垫住。 */
  const size = Math.ceil(sentences.length / Math.min(maxBlocks, sentences.length))
  for (let index = 0; index < sentences.length; index += size) {
    blocks.push(sentences.slice(index, index + size).join(''))
  }
  return blocks.map((block, index) => ({
    text: block,
    pauseAfterMs: index === blocks.length - 1 ? 0 : style.pauseMs,
  }))
}
