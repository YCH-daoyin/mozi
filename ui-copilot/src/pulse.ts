/**
 * 脉（pulse）：一次交互到底走了哪几步，以及**哪两步对不上**。
 *
 * 为什么要它（2026-12-13 老板提）：
 * 我们的日志是"人写给自己的句子"，出问题时只能事后 grep。那天六个 bug
 * ——记忆写入被闸掉、写入和查询用了两个名字、两个租户、图有货就短路、
 * 手 9 只而 visible 10 只、prompt 里两个人名——**没有一个能从他回复里看出来**。
 * 它答得礼貌、有条理、还会说"我不敢编"。
 *
 * 但这六个 bug 有同一个形状：**两个本该相等的值不相等**。
 * 所以这里真正的产出不是"流程图"，是 `inspect()` 那一组矛盾检查；
 * 事件流只是它们的证据。
 *
 * 字段名照 OpenTelemetry GenAI 语义约定取（`gen_ai.*` 仍在 Development，
 * 未 stable）——**不自创名字**：以后要导出到 OTel / Phoenix / Langfuse 就是白送，
 * 自创就是自绝后路。
 *
 * @module dsh-plugin-ui-copilot/pulse
 */

import { appendFile, mkdir, readFile, writeFile } from 'node:fs/promises'
import { AsyncLocalStorage } from 'node:async_hooks'
import { join } from 'node:path'

/** 事件种类。**闭集**：加一种要在这里加，别在调用处随手写字符串。 */
export type PulseKind =
  | 'turn.start'
  | 'prompt.assembled'
  | 'hands.attached'
  | 'memory.recall'
  | 'memory.write'
  /**
   * 她的身体参数（心率、力气、体温、激素）。
   *
   * 2026-12-13 老板："情绪这些都是身体参数的衍生物……让我看到她的当前原始状态。"
   * 所以单独一种事件：**数值就是数值**，情绪不在这里解读。
   */
  | 'body.state'
  /**
   * **元 LLM 的一次调用**（老板 2026-12-13 20:10："对于元 LLM，输入输出都重要"）。
   *
   * 元 LLM 指那些"替她想"而不是"她开口"的调用：记忆官、反思、自画像、一天收一次账。
   * 它们的产物直接变成她提示词里的某一段（【你此刻】【你自己看出来的规律】三观…），
   * 所以查"她为什么这么说话/这么想"，根子往往在这几次调用里。
   *
   * 与 `llm.done` 分开：那个是"她这一轮开口"的那次，依附一次交互；
   * 这个是后台跑的单次判断，**没有交互上下文**（没有 pulseScope），必须显式带 actor。
   */
  | 'meta.call'
  | 'tool.call'
  | 'tool.result'
  | 'guard.denied'
  | 'llm.done'
  | 'reply'
  | 'turn.end'

/** 一行事件。**不可变**：写下去就是事实，不改写。 */
export interface PulseEvent {
  /** 毫秒时间戳。 */
  readonly at: number
  /** 一次交互一个；同一次里的多步共用。 */
  readonly trace: string
  /** 同一 trace 内递增，用来还原顺序（时间戳会撞）。 */
  readonly seq: number
  /** 谁在动（实体名，不带 `expert:` 前缀）。 */
  readonly actor: string
  /** 跟谁在说话。 */
  readonly handle: string
  readonly kind: PulseKind
  /** 一行人能读的摘要——**给人看的，不是给机器解析的**。 */
  readonly step: string
  /** 机器要用的细节。字段名尽量对齐 OTel GenAI。 */
  readonly data?: Readonly<Record<string, unknown>>
}

/** 一条矛盾。 */
export interface Finding {
  /** 规则 id，稳定不变，便于日后再查。 */
  readonly rule: string
  readonly level: 'red' | 'amber'
  readonly trace: string
  readonly actor: string
  readonly at: number
  /** 哪两件事对不上。 */
  readonly what: string
  /** 大概该去哪儿看。 */
  readonly where: string
  /** 证据：相关事件的一行摘要。 */
  readonly evidence: readonly string[]
}

const ROOT = join(process.env['HOME'] ?? '.', '.dsh', 'pulse')
const MAX_MEMORY = 800

/** 内存里最近的事件（进程重启就没了；盘上有）。 */
const recentEvents: PulseEvent[] = []
/** 每个 trace 的序号。 */
const seqOf = new Map<string, number>()

/** 一天一个文件：`2026-12-13.jsonl`。 */
const dayFile = (at: number): string => {
  const clock = new Date(at)
  const day = `${String(clock.getFullYear())}-${String(clock.getMonth() + 1).padStart(2, '0')}`
    + `-${String(clock.getDate()).padStart(2, '0')}`
  return join(ROOT, `${day}.jsonl`)
}

/** 生成一个 trace id。可读优先：`p-<base36 时间>-<随机>`。 */
export const newTraceId = (): string =>
  `p-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`

/**
 * 记一条。
 *
 * **写盘失败不影响说话**：这条只是观测，不能因为观测把业务弄挂。
 * 盘上是一行一个 JSON，`tail -f` 直接能看。
 *
 * @param event - 不含 `seq` 的事件；序号由这里补。
 * @returns 实际写下的那条（带 seq）。
 */
export const pulse = (event: Omit<PulseEvent, 'seq'>): PulseEvent => {
  const seq = (seqOf.get(event.trace) ?? 0) + 1
  seqOf.set(event.trace, seq)
  const row: PulseEvent = { ...event, seq }
  recentEvents.push(row)
  if (recentEvents.length > MAX_MEMORY) recentEvents.splice(0, recentEvents.length - MAX_MEMORY)
  /** trace 收尾了就把序号丢掉，别让这张表长到天上去。 */
  if (event.kind === 'turn.end') seqOf.delete(event.trace)
  void (async () => {
    try {
      const file = dayFile(row.at)
      await mkdir(ROOT, { recursive: true })
      await appendFile(file, `${JSON.stringify(row)}\n`, 'utf8')
    } catch {
      /* 观测坏了不许影响业务 */
    }
  })()
  return row
}

/** 最近 n 条（内存里的，不读盘）。 */
export const recent = (count = 200): readonly PulseEvent[] =>
  recentEvents.slice(-Math.max(0, count))

/**
 * **当前这次交互是谁、叫什么。**
 *
 * 为什么要用它而不是层层传参：埋点在十几个函数里，每个都多收一个 `trace`
 * 参数，签名叫人改到吐，而且总有一处漏传——漏传的那处就是看不到的那一步。
 * `enterWith` 之后，同一条异步链上任何地方都能读到它。
 *
 * 并发风险：Node 一个请求一条异步链，`enterWith` 不会串到别人那儿；
 * 但**同一个 agent 同时处理两个请求**时，后一个会盖掉前一个的 trace。
 * 现在的入口是串行的（一次 say 一次 handle），先按这个前提用；
 * 真要做并发，得像上面那样显式包一层 `run()`。
 */
interface PulseScope {
  readonly trace: string
  readonly actor: string
  readonly handle: string
}

export const pulseScope = new AsyncLocalStorage<PulseScope>()

/**
 * 在当前交互里记一条。**没有上下文就什么也不做**——
 * 服务启动、后台任务、测试里调用它，不该因此报错或写脏数据。
 *
 * @param kind - 事件种类。
 * @param step - 一行人能读的摘要。
 * @param data - 机器用的细节。
 */
export const pulseHere = (kind: PulseKind, step: string, data?: Record<string, unknown>): void => {
  const scope = pulseScope.getStore()
  if (scope === undefined) return
  pulse({
    at: Date.now(),
    trace: scope.trace,
    actor: scope.actor,
    handle: scope.handle,
    kind,
    step,
    ...data === undefined ? {} : { data },
  })
}

/**
 * **记一次元 LLM 调用**（没有交互上下文也能记）。
 *
 * 为什么不能直接用 `pulseHere`：元调用跑在后台（tick、收账、自画像），
 * 那一刻根本没有 `pulseScope`——`pulseHere` 会直接 return，所以过去一条都看不到。
 * 这不是埋点漏了，是埋点方式只对"有对话的那条路"有效。
 *
 * `trace` 用 `meta:<actor>`：按人分一条流，`seq` 每条人只占一行（不随调用涨）。
 * 一次调用的先后看 `at`，页面上按时间排。
 *
 * @param event.actor - 谁的元调用（归一后的名字，与 `?entity=` 同一套）。
 * @param event.step - 一行人能读的摘要。
 * @param event.data - 详情：输入（system/user）、输出、耗时、写进了哪一段。
 */
/**
 * **记一次元 LLM 调用**。
 *
 * 为什么不能直接用 `pulseHere`：元调用有时跑在后台（tick、收账、自画像），
 * 那一刻根本没有 `pulseScope`——`pulseHere` 会直接 return，所以过去一条都看不到。
 *
 * **有上下文就挂在这一次交互上**（老板 2026-12-13 20:33 的纠正）：
 * 记忆官是在她说这句之前跑的，它属于"这一句怎么来的"。
 * 原来无条件写 `meta:<actor>`，于是切脉点开那一轮只有 turn.start / prompt / reply，
 * 记忆官那一步在另一条流里——看起来就像"只有主 LLM 的"。
 *
 * 后台任务没有 scope 时才用 `meta:<actor>`：一个人一条流，页面上按时间排。
 *
 * @param event.actor - 谁的元调用（归一后的名字，与 `?entity=` 同一套）。
 * @param event.step - 一行人能读的摘要。
 * @param event.data - 详情：输入（system/user）、输出、耗时。
 */
export const pulseMeta = (event: {
  readonly actor: string
  readonly step: string
  readonly data?: Record<string, unknown>
}): void => {
  const scope = pulseScope.getStore()
  pulse({
    at: Date.now(),
    trace: scope?.trace ?? `meta:${event.actor}`,
    actor: event.actor,
    handle: scope?.handle ?? '',
    kind: 'meta.call',
    step: event.step,
    ...event.data === undefined ? {} : { data: event.data },
  })
}

/** 按 trace 分组，组内按 seq 排。 */
export const byTrace = (events: readonly PulseEvent[]): Map<string, PulseEvent[]> => {
  const out = new Map<string, PulseEvent[]>()
  for (const row of events) {
    const list = out.get(row.trace)
    if (list === undefined) out.set(row.trace, [row])
    else list.push(row)
  }
  for (const list of out.values()) list.sort((left, right) => left.seq - right.seq)
  return out
}

/** 取某条事件里某个数字/字符串，取不到给 undefined（**不猜**）。 */
const num = (value: unknown): number | undefined => typeof value === 'number' ? value : undefined
const str = (value: unknown): string | undefined => typeof value === 'string' && value !== '' ? value : undefined

/**
 * 一个 trace 里，同一个工具的调用次数。
 *
 * 为什么不用 `tool.result` 数：被 guard 拦下的调用没有 result，
 * 而那正是"它在反复撞墙"最该报的时候。
 */
const toolCounts = (events: readonly PulseEvent[]): Map<string, number> => {
  const counts = new Map<string, number>()
  for (const row of events) {
    if (row.kind !== 'tool.call') continue
    const name = str(row.data?.['gen_ai.tool.name']) ?? '(unnamed)'
    counts.set(name, (counts.get(name) ?? 0) + 1)
  }
  return counts
}

/** 一行证据。 */
const line = (row: PulseEvent): string => `${String(row.seq).padStart(2, '0')} ${row.kind} · ${row.step}`

/**
 * **看这一批事件里有没有对不上的地方。**
 *
 * 六条规则，每条都对应 2026-12-13 那天真的踩过的一个 bug。
 * 规则用**同一份数据里的两个值**做比较，不做推断——推断会误报，
 * 而误报多了人就关了面板（LangSmith 的 Engine 就是靠"标误报→降级"活下来的）。
 *
 * @param events - 按 trace 混在一起也行，这里自己分组。
 * @returns 按严重度、再按时间倒序的矛盾清单。
 */
export const inspect = (events: readonly PulseEvent[]): readonly Finding[] => {
  const findings: Finding[] = []
  for (const [trace, rows] of byTrace(events)) {
    const first = rows[0]
    if (first === undefined) continue
    const push = (rule: string, level: 'red' | 'amber', what: string, where: string, evidence: readonly string[]): void => {
      findings.push({ rule, level, trace, actor: first.actor, at: first.at, what, where, evidence })
    }
    const of = (kind: PulseKind): PulseEvent[] => rows.filter(row => row.kind === kind)

    /**
     * ① **手给了几只，跟它以为的一样吗。**
     * 那天：`hands.attached tools=9`，而 probe 里 `tools:array(10)`。
     * 它手上没有 `memory_recall`，自己却不知道——因为两边不是同一份清单。
     */
    const hands = of('hands.attached')
    const prompt = of('prompt.assembled')
    for (const hand of hands) {
      const attached = num(hand.data?.['tools.count'])
      const promised = prompt
        .map(row => num(row.data?.['tools.visible.count']))
        .find(value => value !== undefined)
      if (attached !== undefined && promised !== undefined && attached !== promised) {
        push(
          'hands.mismatch', 'red',
          `给它的手是 ${String(attached)} 只，人设里说它有 ${String(promised)} 只`,
          '查 ensureExpert 的 handNow 与 spec.persona 的 limitsPrompt 是不是同一份清单',
          [line(hand), ...prompt.map(line)],
        )
      }
    }

    /**
     * ② **写进去的和查出来的，是不是同一个名字。**
     * 那天：写 `expert:侦察兵 / office`，查 `侦察兵 / owner`——库里有，捞不出。
     */
    const writes = of('memory.write').filter(row => num(row.data?.['count']) !== undefined)
    const recalls = of('memory.recall')
    for (const write of writes) {
      const wrote = `${String(write.data?.['entity'])}/${String(write.data?.['handle'])}`
      for (const recall of recalls) {
        const read = `${String(recall.data?.['entity'])}/${String(recall.data?.['handle'])}`
        if (wrote !== read && !wrote.startsWith('undefined')) {
          push(
            'memory.key-mismatch', 'red',
            `记在这本账上（${wrote}），去那本账里翻（${read}）`,
            '写入与查询都要过 memoryEntity / memoryHandle，别各自拼名字',
            [line(write), line(recall)],
          )
          break
        }
      }
    }

    /**
     * ③ **账上有货，它却查回空。**
     * 那天：三条规矩躺在 sqlite 里，`hits=0`，它答"我记忆里没有"。
     */
    for (const recall of recalls) {
      const hits = num(recall.data?.['hits'])
      const stored = num(recall.data?.['store'])
      /**
       * **有固定档案就不算"暗"。**
       *
       * 踩过（第一次跑就误报）：预召回本来就"只留固定档案、不按相似度预装"，
       * 所以 `联想 0 条` 是**设计如此**，不是 bug。一条规则第一次跑就误报，
       * 人就再也不信这一栏了——宁可少报，不可错报。
       */
      const sticky = num(recall.data?.['sticky']) ?? 0
      if (hits === 0 && sticky === 0 && stored !== undefined && stored > 0) {
        push(
          'memory.dark', 'red',
          `库里有 ${String(stored)} 条，这次一条没捞回来`,
          '先看租户与三元组是否与写入一致，再看是否被相似度门槛卡掉',
          [line(recall)],
        )
      }
    }

    /**
     * ④ **同一只工具在一轮里被调了三次以上。**
     * 这不是"勤奋"，是撞墙：参数没换、页面没变、被拦了还在伸。
     * 那天侦察兵搜小红书五次，第五次才被任何人发现。
     */
    for (const [name, count] of toolCounts(rows)) {
      if (count < 3) continue
      push(
        'tool.loop', count >= 5 ? 'red' : 'amber',
        `同一轮里 ${name} 被调了 ${String(count)} 次`,
        '看是不是在重复撞同一堵墙（同一参数、同一错误）；第一次失败就该换路或回报',
        rows.filter(row => row.kind === 'tool.call' && row.data?.['gen_ai.tool.name'] === name).map(line),
      )
    }

    /**
     * ⑤ **图和向量有货，精确库就被短路了。**
     * 那天：`recall-graph hits=6` 之后没有 `recall-tool`，事实卡一次都没查过。
     */
    /**
     * **判据用"精确那一层跑没跑"，不是"捞回几条"。**
     *
     * 捞回 0 条可能是门槛卡的（那是另一回事，会由 `memory.dark` 报到），
     * 而"压根没跑"才是那天那个 return 的病灶。混在一起就会天天误报。
     */
    const shortcuts = recalls.filter(row => num(row.data?.['graph']) !== undefined && row.data?.['exactRan'] === false)
    for (const row of shortcuts) {
      push(
        'memory.shortcut', 'red',
        `图里翻了 ${String(row.data?.['graph'])} 段，精确库那一层没走`,
        '图/向量有货不等于精确库没货；事实卡是"不能错"的那一层，不能排后面等',
        [line(row)],
      )
    }

    /**
     * ⑥ **人设里有两个"你是"。**
     * 那天：侦察兵的系统提示里同时写着"你是侦察兵"和"你是司墨，长篇小说界的慕容复"。
     * 它一边找活一边管人叫"作者"。
     */
    for (const row of prompt) {
      const youAre = num(row.data?.['persona.youAre'])
      if (youAre !== undefined && youAre >= 2) {
        push(
          'persona.double', 'red',
          `系统提示里有 ${String(youAre)} 处"你是…"`,
          '判据别用大类（purpose=task），用岗位（roleId）；两个人设不许同时挂',
          [line(row)],
        )
      }
    }
  }
  findings.sort((left, right) => {
    const rank = (level: 'red' | 'amber'): number => level === 'red' ? 0 : 1
    return rank(left.level) - rank(right.level) || right.at - left.at
  })
  return findings
}

/**
 * **这一次到底喂给了模型什么。**
 *
 * 为什么单独存文件而不是塞进事件行：一份系统提示两三千字，塞进 JSONL
 * 一天就几百兆，`tail -f` 也没法看了。所以事件里只放**结构**
 * （几块、每块多少字、开头是什么），全文落到 `ctx/<trace>.txt`，
 * 要看的时候按 trace 取。
 *
 * 目录跟事件分开（`ctx/` 子目录），清理的时候互不影响。
 *
 * @param trace - 这次交互的 id。
 * @param text - 完整的系统提示。
 * @returns 相对路径（相对 pulse 根）；写失败返回空串——
 *          观测失败不许影响说话。
 */
export const saveContext = async (trace: string, text: string): Promise<string> => {
  /** 没有 trace 就没有文件名——不落空文件。 */
  if (trace === '' || text === '') return ''
  try {
    const dir = join(ROOT, 'ctx')
    await mkdir(dir, { recursive: true })
    await writeFile(join(dir, `${trace}.txt`), text, 'utf8')
    return `ctx/${trace}.txt`
  } catch {
    return ''
  }
}

/** 按 trace 读回那次喂进去的全部上下文。 */
export const readContext = async (trace: string): Promise<string> => {
  /** trace 来自 URL，**只许这些字符**——不然就是目录穿越。 */
  if (!/^[A-Za-z0-9._-]+$/u.test(trace)) return ''
  try {
    return await readFile(join(ROOT, 'ctx', `${trace}.txt`), 'utf8')
  } catch {
    return ''
  }
}

/**
 * 把一段长文本切成块，给"看得清但不用全读"用。
 *
 * 切法：按空行分块（提示词本来就是一段一段拼的），每块记字数 + 开头一行。
 * **不猜语义**（不判断"这是人设、这是工具"）——猜错了比不给更糟，
 * 只如实呈现它长什么样。
 *
 * @param text - 系统提示全文。
 * @param head - 每块留多少字做预览。
 * @returns 块列表。
 */
export const splitBlocks = (text: string, head = 60): readonly { readonly chars: number; readonly head: string }[] => {
  const blocks: { chars: number; head: string }[] = []
  for (const raw of text.split(/\n{2,}/u)) {
    const block = raw.trim()
    if (block === '') continue
    blocks.push({ chars: block.length, head: block.replace(/\s+/gu, ' ').slice(0, head) })
  }
  return blocks
}

/** 从盘上读某一天（用于事后回看；不传就读今天）。 */
export const readDay = async (day?: string): Promise<readonly PulseEvent[]> => {
  const clock = new Date()
  const name = day ?? `${String(clock.getFullYear())}-${String(clock.getMonth() + 1).padStart(2, '0')}`
    + `-${String(clock.getDate()).padStart(2, '0')}`
  try {
    const text = await readFile(join(ROOT, `${name}.jsonl`), 'utf8')
    const rows: PulseEvent[] = []
    for (const raw of text.split('\n')) {
      const trimmed = raw.trim()
      if (trimmed === '') continue
      try { rows.push(JSON.parse(trimmed) as PulseEvent) } catch { /* 半行跳过 */ }
    }
    return rows
  } catch {
    return []
  }
}

/** 给页面用的一棵"树"：trace 头 + 步骤。 */
export interface PulseTrace {
  readonly trace: string
  readonly actor: string
  readonly handle: string
  readonly startedAt: number
  readonly endedAt: number | undefined
  readonly steps: number
  readonly ok: boolean
  readonly stepsDetail: readonly {
    readonly at: number
    readonly kind: PulseKind
    readonly step: string
    readonly ms?: number
    readonly args?: string
    /** 那一轮喂进去的上下文文件（只在 `prompt.assembled` 上有）。 */
    readonly ctxFile?: string
    /** 摆进窗口的记忆卡（只在 `memory.recall` 上有）。 */
    readonly cards?: readonly string[]
    /** 拨出去的手（只在 `prompt.assembled` 上有）。 */
    readonly tools?: readonly string[]
    /** 每段的字数、开头、来源（只在 `prompt.assembled` 上有）。 */
    readonly blocks?: readonly { readonly chars: number; readonly head: string; readonly source: string }[]
    /** 身体参数：心率、力气、体温、激素、PAD（只在 `body.state` 上有）。 */
    readonly body?: Readonly<Record<string, number>>
    /** 上下文全集与这一轮的下落（只在 `prompt.assembled` 上有）。 */
    readonly context?: {
      readonly total: number
      readonly seen: readonly string[]
      readonly missingSigned: readonly { readonly id: string; readonly name: string; readonly slot: string; readonly load: string; readonly today: string }[]
      readonly missingUnsigned: readonly { readonly id: string; readonly name: string; readonly slot: string; readonly load: string; readonly today: string }[]
    }
  }[]
  readonly findings: readonly Finding[]
}

/** 把事件整理成页面可以直接画的形状。 */
export const traces = (events: readonly PulseEvent[], limit = 30): readonly PulseTrace[] => {
  const findings = inspect(events)
  const out: PulseTrace[] = []
  for (const [trace, rows] of byTrace(events)) {
    const first = rows[0]
    if (first === undefined) continue
    const end = rows.find(row => row.kind === 'turn.end')
    const mine = findings.filter(row => row.trace === trace)
    out.push({
      trace,
      actor: first.actor,
      handle: first.handle,
      startedAt: first.at,
      endedAt: end?.at,
      steps: rows.length,
      ok: mine.every(row => row.level !== 'red'),
      stepsDetail: rows.map(row => {
        const ms = num(row.data?.['duration.ms'])
        const toolArgs = str(row.data?.['args'])
        const ctxFile = str(row.data?.['ctx.file'])
        const toolsRaw = str(row.data?.['tools.list'])
        const cardsRaw = row.data?.['cards']
        return {
          at: row.at,
          kind: row.kind,
          step: row.step,
          ...ms === undefined ? {} : { ms },
          ...toolArgs === undefined || toolArgs === '' ? {} : { args: toolArgs },
          ...ctxFile === undefined ? {} : { ctxFile },
          ...toolsRaw === undefined || toolsRaw === '' ? {} : { tools: toolsRaw.split(',') },
          ...Array.isArray(cardsRaw) ? { cards: cardsRaw.map(item => String(item)) } : {},
          /**
           * **元 LLM 的输入与输出，原样带出去。**
           *
           * 老板 2026-12-13 20:10："对于元 LLM，输入输出都重要。"
           * 页面默认折叠，点开才展开——不截断：截断的那半句往往正是病因。
           */
          ...typeof row.data?.meta === 'string'
            ? {
              meta: {
                label: row.data.meta,
                system: str(row.data.system),
                user: str(row.data.user),
                out: str(row.data.out),
              },
            }
            : {},
          ...Array.isArray(row.data?.['persona.block.list'])
            ? {
              blocks: (row.data?.['persona.block.list'] as readonly unknown[]).map(item => {
                const block = (item ?? {}) as { chars?: unknown; head?: unknown; source?: unknown }
                return {
                  chars: typeof block.chars === 'number' ? block.chars : 0,
                  head: typeof block.head === 'string' ? block.head : '',
                  source: typeof block.source === 'string' ? block.source : '',
                }
              }),
            }
            : {},
          ...(() => {
            /**
             * **上下文全集与下落**：这一轮 64 段里亮了哪些、没亮的各自为什么。
             *
             * 分两堆：`missingSigned` 是代码里已署名、确实没亮的（可信）；
             * `missingUnsigned` 是还没包 `part()` 的（**判定不了**，如实另列）。
             */
            const seen = Array.isArray(row.data?.['context.seen'])
              ? (row.data?.['context.seen'] as readonly unknown[]).map(item => String(item))
              : undefined
            if (seen === undefined) return {}
            const pick = (key: string): { id: string; name: string; slot: string; load: string; today: string }[] => {
              const raw = row.data?.[key]
              if (!Array.isArray(raw)) return []
              return (raw as readonly unknown[]).map(item => {
                const one = (item ?? {}) as Record<string, unknown>
                return {
                  id: String(one['id'] ?? ''),
                  name: String(one['name'] ?? ''),
                  slot: String(one['slot'] ?? ''),
                  load: String(one['load'] ?? ''),
                  today: String(one['today'] ?? ''),
                }
              })
            }
            return {
              context: {
                total: num(row.data?.['context.total']) ?? 0,
                seen,
                missingSigned: pick('context.missing.signed'),
                missingUnsigned: pick('context.missing.unsigned'),
              },
            }
          })(),
          ...(() => {
            /** 只挑 body./hormone./pad. 三类数值键——别把整条 data 灌进页面。 */
            const body: Record<string, number> = {}
            for (const [key, value] of Object.entries(row.data ?? {})) {
              if (typeof value !== 'number') continue
              if (!key.startsWith('body.') && !key.startsWith('hormone.') && !key.startsWith('pad.')) continue
              body[key] = value
            }
            return Object.keys(body).length === 0 ? {} : { body }
          })(),
        }
      }),
      findings: mine,
    })
  }
  out.sort((left, right) => right.startedAt - left.startedAt)
  return out.slice(0, limit)
}
