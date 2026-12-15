/**
 * **她自己的回合循环。**
 *
 * 2026-11-28 13:39 老板："把我们陪伴型 agent 的自有 message 重构了，
 * 这样也不影响任务类型 agent，还可以在我们的平台下既兼容了任务型 agent，
 * 又自创了陪伴型 agent。"
 *
 * 为什么必须自己管 messages：
 *
 * 陪伴型 agent 每轮看到的东西**全部由我们自己组装**（四库 + 身体 + 屋里 + 三观 + 日记），
 * 而 harness 的 agent loop 会把整条会话历史一并塞给模型——
 * 那份历史既重复（我们给过一遍）、又会污染（她自己说错的活被原文喂回去），
 * 实测单次请求涨到 20 万 token。
 *
 * 所以这一条路不走 agent：**messages 在我们手上，一轮一次，步数有上限**。
 * 任务型 agent 继续用 harness 的 loop（它需要逐字精确的历史），互不影响。
 *
 * 三条边界：
 * 一、**一轮一次**：`messages` 每轮从空开始，历史只来自我们自己组装的那一份；
 * 二、**步数有上限**：走满 `maxSteps` 就停，不无限循环；
 * 三、**工具结果可裁剪**：早期 step 的原文可以换成一句摘要，账在文件里，不在上下文里。
 */

/** 流里可能出现的东西（只认我们用得上的几种）。 */
export interface LoopChunk {
  readonly type?: string
  readonly index?: number
  readonly text?: string
  readonly block?: { readonly type?: string; readonly id?: string; readonly name?: string; readonly arguments?: string }
  readonly usage?: { readonly inputTokens?: number; readonly outputTokens?: number }
}

/** 一步走完留下的痕迹。 */
export interface LoopStep {
  readonly tool: string
  readonly args: unknown
  readonly ok: boolean
  /** 工具回给她的那句话（进下一轮 messages）。 */
  readonly line: string
}

export interface LoopOutcome {
  /** 她说出来的话（所有 step 的文本按顺序拼）。 */
  readonly text: string
  readonly steps: readonly LoopStep[]
  /** 走了几步（含最后一轮没调工具的）。 */
  readonly rounds: number
  readonly usage: { readonly inputTokens: number; readonly outputTokens: number }
}

export interface LoopInput {
  /** 系统提示：她这一轮看到的全部（人设 + 事实 + 指令）。 */
  readonly system: string
  /** 他这一句。 */
  readonly user: string
  /** 她手上这几只（ToolSchema 原样给，不在这里改）。 */
  readonly tools?: readonly unknown[]
  /** 一次流式调用（`ctx.llm.stream`）。 */
  readonly stream: (options: unknown) => AsyncIterable<LoopChunk>
  /**
   * 执行一只工具。
   *
   * 参数是**模型给的原始字符串**（JSON），由这里解析——解不开也要回一句人话，
   * 不能把 `Unexpected token` 扔给她。
   */
  readonly runTool: (name: string, args: unknown) => Promise<{ readonly ok: boolean; readonly line: string }>
  /** 最多走几步（默认 6：够她做完一两件事，不够她绕圈）。 */
  readonly maxSteps?: number
  /**
   * 早期 step 的裁剪阈值。
   *
   * 走满三步之后，最早那几步的**工具原文**换成一句摘要——
   * 走路的人不会一直念着"第一步我迈的左脚"。
   * 摘要里留着"做过什么"，因为她要能说"我打了两趟水"。
   */
  readonly trimAfter?: number
}

/** 一句摘要里最多留几个动作。 */
const DIGEST = 4

/**
 * 跑一轮。
 *
 * @param input - 这一轮的全部输入。
 * @returns 她说了什么、做了哪些步。
 */
export async function runCompanionTurn(input: LoopInput): Promise<LoopOutcome> {
  const maxSteps = Math.max(1, Math.min(12, input.maxSteps ?? 6))
  const trimAfter = Math.max(1, input.trimAfter ?? 3)
  const messages: Array<Record<string, unknown>> = [
    { role: 'user', content: [{ type: 'text', text: input.user }] },
  ]
  const steps: LoopStep[] = []
  const texts: string[] = []
  const usage = { inputTokens: 0, outputTokens: 0 }
  /** 补话只补一次——补不到就照实空着，不编。 */
  let rescued = false

  for (let round = 1; round <= maxSteps; round += 1) {
    const calls: Array<{ id: string; name: string; arguments: string }> = []
    let said = ''
    for await (const chunk of input.stream({
      messages: [
        { role: 'system', content: [{ type: 'text', text: input.system }] },
        ...messages,
      ],
      ...(input.tools === undefined || input.tools.length === 0 ? {} : { tools: input.tools }),
    })) {
      if (chunk.type === 'text-delta' && typeof chunk.text === 'string') said += chunk.text
      if (chunk.type === 'usage' && chunk.usage !== undefined) {
        usage.inputTokens += Number(chunk.usage.inputTokens ?? 0)
        usage.outputTokens += Number(chunk.usage.outputTokens ?? 0)
      }
      /**
       * **工具调用在 `block-end` 里是完整的**（`tool-call-delta` 是碎片）。
       * 只认完整的，不拼碎片——拼错了比不调更糟。
       */
      if (chunk.type === 'block-end' && chunk.block?.type === 'tool-call') {
        const block = chunk.block
        if (typeof block.id === 'string' && typeof block.name === 'string') {
          calls.push({ id: block.id, name: block.name, arguments: typeof block.arguments === 'string' ? block.arguments : '{}' })
        }
      }
    }
    /**
     * **平台记号不许漏到她嘴里。**
     *
     * 2026-11-28 17:14 老板贴的对话里，她的回复变成这样：
     *   「<tool_call>web_search<tool_call>金瓶梅 第一卷 第一回 内容 梗概</tool_call>…」
     *
     * 那是模型**用文本模仿工具调用**——它想要一只自己手上没有的手（`web_search` 没接进这条路），
     * 于是把调用标记写进了正文。老板看到的不是她在说话，是协议碎片。
     *
     * 两条都得做：
     * 一、**剥掉**：任何 `<tool_call>` 片段都不许进回复（那是给机器看的，不是给人看的）；
     * 二、**当作一次失败的手**：模型想用它，就照实告诉它"你手上没有这只"，
     *    让它要么用现有的手，要么改了嘴说没有——**不许拿标记冒充动作**。
     */
    /**
     * **带 `g` 的正则不许拿来 `test()`。**
     *
     * 踩过（2026-11-28 17:5x）：我先 `strayCall.test(said)` 再 `said.replace(strayCall, '')`，
     * 同一个正则对象被 `test` 推进了 `lastIndex`，后面的 `match`/`replace` 从中间开始找——
     * 于是标记**一个都没剥掉**，老板又挨了一遍 `<tool_call>web_search…`。
     *
     * 现在：检测用一个不带 `g` 的短正则，剥的时候每次新建一个。
     */
    /**
     * **半角全角、闭合不闭合，一律剥。**
     *
     * 2026-11-28 18:2x 真机又漏了一次：她写的是
     *   `<tool_call>web_search<tool_call>金瓶梅 是什么书 作者 明代 世情小说`
     * 只认半角成对标记的正则剥不掉。模型输出标记时**形状是不定的**——
     * 有时全角 `＜＞`，有时不闭合，有时中间夹空格。
     *
     * 所以：检测放宽到"任何看起来像 tool_call 的标签"，
     * 剥完还剩尖括号标签的，整段丢掉（宁可这一轮不说话，不许给她一张机器脸）。
     */
    const tagRe = /[<＜]\s*\/?\s*tool_call\s*[>＞]/i
    const triedStray = tagRe.test(said)
    if (triedStray) {
      const stray = said.slice(0, 60).split('\n').join(' ')
      console.log(`[ui-copilot] own-loop-stray text=${stray}`)
      said = said
        /** 从第一个 tool_call 标签起，整段切掉（闭合的连带内容一起；不闭合到末尾）。 */
        .replace(/[<＜]\s*\/?\s*tool_call[\s\S]*$/i, '')
        .replace(/[<＜][^>＞]*[>＞]/g, '')
        .trim()
      /** 把这件事记进 steps：她伸过一次手，那只手不在她腕上。 */
      steps.push({
        tool: (/([a-z_]{3,})/.exec(stray)?.[1] ?? 'unknown'),
        args: {},
        ok: false,
        line: '（你手上没有这只手。你现在能做的，都在上面那张表里。）',
      })
      /** 补一条 tool 结果给模型看，免得它以为"叫过了"。 */
      messages.push({
        role: 'user',
        content: [{ type: 'text', text: '（你那句话里带了工具标记，可你手上没有那只手。要么用表里有的，要么照实说没有。）' }],
      })
    }
    said = said.trim()
    if (said !== '') texts.push(said)

    if (calls.length === 0) {
      /**
       * **伸了空手的那一轮不算说完。**
       *
       * 只剥掉标记就返回，老板拿到的是"我查一下："——半句话，
       * 后头那句"我这儿没有那本书"永远不会生成。
       * 所以这一轮不结束，让它带着"你没有那只手"再走一轮。
       * 只许一次：第二回还这样，就按空回复处理（上面 `rescued` 兜底）。
       */
      if (triedStray && !rescued) {
        rescued = true
        continue
      }
      /**
       * **手用完了，嘴得开一次。**
       *
       * 2026-11-28 16:0x 真机（王语嫣 own-loop）：
       * `rounds=2 steps=1 in=12727 out=572 said=0` —— 走了一步工具，
       * 第二轮模型把 572 个 token 全花在"想"上，**没吐正文**。
       * 那不是她不肯说，是模型在多轮工具之后忘了自己还要开口。
       *
       * 补的办法只有一条：**不带工具，再问一次**。只说一句就行。
       * 只补一次（`rescued`），补不到就照实返回空——由上层报错，不编。
       */
      if (texts.length === 0 && steps.length > 0 && !rescued) {
        rescued = true
        let extra = ''
        /**
         * **补话的上下文要"轻"。**
         *
         * 第一版把整段 tool 消息带上了，模型看见"你刚放下手里的东西，
         * 这一两分钟还腾不出手"，就继续琢磨怎么才能动手——还是不开口。
         *
         * 现在：**只留他那一句 + 一句人话总结"刚才做过什么"**，
         * 一个 tool 消息都不带。她要回的是"他这个人"，不是"那件事"。
         */
        const digest = steps.map(step => (step.ok ? '做成了' : '没办成') + step.line.slice(0, 40)).slice(-2).join('；')
        for await (const chunk of input.stream({
          messages: [
            { role: 'system', content: [{ type: 'text', text: input.system }] },
            { role: 'user', content: [{ type: 'text', text: input.user }] },
            {
              role: 'user',
              content: [{
                type: 'text',
                text: `（你刚才做的事：${digest}。现在只用一句话回他，不写动作、不调工具。）`,
              }],
            },
          ],
        })) {
          if (chunk.type === 'text-delta' && typeof chunk.text === 'string') extra += chunk.text
          if (chunk.type === 'usage' && chunk.usage !== undefined) {
            usage.inputTokens += Number(chunk.usage.inputTokens ?? 0)
            usage.outputTokens += Number(chunk.usage.outputTokens ?? 0)
          }
        }
        extra = extra.trim()
        if (extra !== '') texts.push(extra)
        return { text: texts.join('\n').trim(), steps, rounds: round, usage }
      }
      return { text: texts.join('\n').trim(), steps, rounds: round, usage }
    }

    /** 把这一轮的 assistant 消息（文本 + 工具意图）押进 messages——下个请求要它的 call id。 */
    messages.push({
      role: 'assistant',
      content: [
        ...(said === '' ? [] : [{ type: 'text', text: said }]),
        ...calls.map(call => ({ type: 'tool-call', id: call.id, name: call.name, arguments: call.arguments })),
      ],
    })

    for (const call of calls) {
      let parsed: unknown = {}
      try {
        parsed = call.arguments.trim() === '' ? {} : JSON.parse(call.arguments)
      } catch {
        /** **解析失败也要说人话**：模型给的不是 JSON，那是它的事，不该变成她的世界。 */
        parsed = { __badJson: call.arguments.slice(0, 120) }
      }
      let result: { ok: boolean; line: string }
      try {
        result = await input.runTool(call.name, parsed)
      } catch (error) {
        result = { ok: false, line: `（这件事没办成：${String((error as Error)?.message ?? error).slice(0, 120)}）` }
      }
      steps.push({ tool: call.name, args: parsed, ok: result.ok, line: result.line })
      messages.push({
        role: 'tool',
        toolCallId: call.id,
        ...(result.ok ? {} : { isError: true }),
        content: [{ type: 'text', text: result.line === '' ? '（做完了）' : result.line }],
      })
    }

    /**
     * **走远了就收一收。**
     *
     * 从第 `trimAfter` 步起，把最早那几步的工具原文换成一句摘要——
     * 但**不删掉这个 tool 消息本身**（它跟 assistant 的 call id 是一对，
     * 删了下一个请求就对不上，provider 会直接报错）。只把正文换成摘要。
     */
    if (steps.length > trimAfter) {
      /** 只有**最早的**那几步换摘要，最近的留着原样——手边的事她还看得见。 */
      const cut = steps.length - trimAfter
      const digest = steps.slice(0, cut)
        .map(step => step.tool + (step.ok ? '' : '（没成）'))
        .slice(-DIGEST)
      const note = `（前面还做过：${digest.join('、')}。细节在你的账上，不在眼前。）`
      let index = 0
      for (const message of messages) {
        if (message.role !== 'tool') continue
        const at = index
        index += 1
        if (at >= cut) continue
        const content = message.content as Array<{ type?: string; text?: string }>
        const first = content[0]
        if (first !== undefined) first.text = note
      }
    }
  }

  /** 步数走满还没说完：把她做过的动作留下，话由上层补一句（不编）。 */
  return { text: texts.join('\n').trim(), steps, rounds: maxSteps, usage }
}
