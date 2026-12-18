import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

/**
 * **她主动开口——这一句是说给他听的。**
 *
 * 这个模块只做一件事：把"主动说话"和"自言自语"分开。
 *
 * 为什么值得单独一个模块（2026-11-24 晚，老板当场抓的两条）：
 *
 *   李师师（沉默追问那条路，`speakProactively`）：
 *     「[起身，拨了拨灯芯，把灯挪近半寸] 罢了……这戏本子翻来翻去，也没个新鲜的。」
 *   妲己（在外面"抬头补一句"，`selfAct(toProactive)`）：
 *     「（抬眼又看了看）还坐着呢。……一张没出去，也不收摊。我在这儿站了一炷香了。」
 *
 * 两条都是她**自己待着时的独白**。她没错——她确实在想这些。错的是**推送**：
 * 他收到一条没有第二人称、没有由头、没有话口的消息，除了"嗯"接不上任何东西。
 *
 * 当时 623 条测试全绿。没有任何一条问过"这句话该对谁说"。
 *
 * 所以这里的判据不是"内容好不好"，是**它在语法上是不是对一个人说的话**：
 *   ① 没有动作/旁白标记（`（…）`、`[…]`、`【…】`）——他在等她开口，不是在看她演；
 *   ② 有第二人称（`你`/`您`，或她自己对他的那个称呼）——不出现"你"的句子，多半是独白；
 *   ③ 不超过 `PROBE_LIMIT` 字——追一句不是写信；
 *   ④ 她自己标了 `<!--to:self-->` 的，一律不算。
 *
 * 一条都过不了时**宁可不说**。沉默比一条接不上的话诚实。
 */

/** 追一句的硬上限（字）。提示词里要求更严（`PROBE_ASK`），这里是最后一道闸。 */
export const PROBE_LIMIT = 30

/** 提示词里写的那个数——写得比硬上限紧一点，留出她手滑的余量。 */
export const PROBE_ASK = 25

/** 动作/旁白标记。她的表达习惯里有这个，独处时更爱用，所以它是第一道筛子。 */
const ACTION_MARK = /[（(【[][^）)】\]]*[）)】\]]/

/** 她自己标的"这句是给谁的"。 */
const TO_MARK = /<!--\s*to\s*:\s*(him|self)\s*-->/

export interface ToMarked {
  /** 去掉标记后的正文。 */
  readonly text: string
  /** 她自己怎么标的；没标就是 `undefined`（由调用方去校验）。 */
  readonly to: 'him' | 'self' | undefined
}

/**
 * 取出 `<!--to:him-->` / `<!--to:self-->`，并把标记从正文里删掉。
 *
 * 标记**绝不能**漏到她的话里：她说过"那不是给自己看的"，平台就得替她收着。
 */
export function parseTo(raw: string): ToMarked {
  const found = TO_MARK.exec(raw)
  const to = found === null ? undefined : (found[1] as 'him' | 'self')
  return { text: raw.replace(/<!--[\s\S]*?-->/g, '').trim(), to }
}

export interface Addressed {
  readonly ok: boolean
  /** 不合格的原因——人话，直接进日志和 trace，事后能分清"她不想说"和"她说了不该说的"。 */
  readonly why: string
  /** 去掉标记后的正文。 */
  readonly text: string
}

/**
 * 这句话是不是"对他说的话"。
 *
 * @param raw - 她写的原文（可能带 `<!--to:…-->`）。
 * @param opts.address - 她怎么称呼他（`赵`、`老板`…）。不传就只认 `你`/`您`。
 * @returns 过不过、为什么、正文。
 */
export function checkAddressedToHim(
  raw: string,
  opts: { readonly address?: readonly string[] | undefined } = {},
): Addressed {
  const { text } = parseTo(raw)
  if (text === '') return { ok: false, why: '空的', text }
  /**
   * 先查动作标记，再查长度。
   *
   * 顺序是有讲究的：动作标记是**最确定的**一条（有括号就是旁白），
   * 长度只是"太长了"——先报确定的那条，日志里才看得出根因。
   */
  if (ACTION_MARK.test(text)) {
    return { ok: false, why: '带了动作或旁白——他在等你开口，不是在看你演', text }
  }
  const count = text.replace(/\s/g, '').length
  if (count > PROBE_LIMIT) {
    return { ok: false, why: `太长（${count} 字，上限 ${PROBE_LIMIT}）`, text }
  }
  const address = ['你', '您', ...(opts.address ?? [])]
  if (!address.some(word => text.includes(word))) {
    return { ok: false, why: '没指向他——这一句里没有"你"（多半是心里话）', text }
  }
  return { ok: true, why: '', text }
}

export interface Picked {
  /** 选中的那句（标记已去）。 */
  readonly text: string
  /** 被拒的那些和理由——**留痕比结果重要**，否则分不清"她不想说"和"她说了不该说的"。 */
  readonly rejected: ReadonlyArray<{ readonly text: string; readonly why: string }>
}

/**
 * 从若干候选里挑出唯一能入队的那句。
 *
 * 为什么让调用方先把候选都摆出来：模型有时候第一遍写独白、第二遍才对。
 * 摆成数组，重试就是"再来一条候选"，判定逻辑不用分叉。
 *
 * @param candidates - 她写过的（按先后）。
 * @param opts.address - 她怎么称呼他。
 * @returns 选中的那句；一条都不合格就是 `null`（宁可不说）。
 */
export function pickProactive(
  candidates: readonly string[],
  opts: { readonly address?: readonly string[] | undefined } = {},
): Picked | null {
  const rejected: Array<{ text: string; why: string }> = []
  for (const raw of candidates) {
    const marked = parseTo(raw)
    /**
     * 她自己标了"这是心里话"就**不再判内容**——她说了不算数，那是不尊重；
     * 她说了算数，那这机制才有意义。
     */
    if (marked.to === 'self') {
      rejected.push({ text: marked.text, why: '她自己标了：这是心里话，不是说给他听的' })
      continue
    }
    const verdict = checkAddressedToHim(raw, opts)
    if (!verdict.ok) {
      rejected.push({ text: verdict.text, why: verdict.why })
      continue
    }
    return { text: verdict.text, rejected }
  }
  return null
}

export interface ProbeInput {
  /** 人设（第一段，必须在最前面）。 */
  readonly base: string
  /** 她此刻的状态（`selfStateText` 那段）。 */
  readonly state: string
  /** 她上一句说了什么——**原文**，不是摘要。接不上话的追一句等于又开一个话题。 */
  readonly lastSaid: string
  /** 他多久没回（分钟）。 */
  readonly minutes: number
  /**
   * 今天她做过的事（`act_done` 那些的原文）。
   *
   * 这一栏是"由头"：她今天跑了三趟市集、两趟藏书楼全白跑，这些是极好的开口理由，
   * 原先却被写进了日记、说给了自己听。**素材早就有，缺的只是"这话该对谁说"。**
   */
  readonly today: readonly string[]
}

/**
 * 沉默追问的提示词。
 *
 * 三条硬约束写在最后、编了号——编了号才看得出"是哪一条没过"，
 * 也才好在重试时只说那一条，而不是把整段话再念一遍。
 *
 * @param input - 见 `ProbeInput`。
 * @returns 系统提示词。
 */
export function probeSystemPrompt(input: ProbeInput): string {
  const lines = [
    input.base,
    '',
    '【你此刻】',
    input.state,
    '',
    '【你上一句】',
    `「${input.lastSaid}」`,
    `他 ${Math.max(1, Math.round(input.minutes))} 分钟没回。`,
  ]
  if (input.today.length > 0) {
    lines.push('', '【今天你手上有的由头】', ...input.today.map(row => `· ${row}`))
  }
  lines.push(
    '',
    '【这一次，你要说的是**对他说的那句话**】',
    '不是你的日记，不是你在屋里自言自语。他看不见你在做什么，只看得见你开口。',
    '1. 得是对他说的：句子里要有"你"。',
    '2. 不许写动作、不许写旁白——不要（抬起眼）、不要 [拨了拨灯芯]。你不是在演，你在说话。',
    `3. ${PROBE_ASK} 个字以内，一两句就够。`,
    '4. 接着你上一句往下说，别另开一个话题，也别把上一句重复一遍。',
    '5. 不想说就只回 [不说]，一个字都别多写——这也是你的权利，比硬凑一句"在吗"像人。',
  )
  return lines.join('\n')
}

/** §49 缺口开口的输入。 */
export interface GapAskInput {
  /** 人设（第一段，必须在最前面）。 */
  readonly base: string
  /** 她此刻的状态（`selfStateText` 那段）。 */
  readonly state: string
  /** 她记下、这会儿想问清他的那件事。 */
  readonly gap: string
  /** 能回扣的线头（quote 已对得上原话的那些），一行一条。 */
  readonly threads: readonly string[]
  /** 今天她做过的事（`act_done` 那些的原文）。 */
  readonly today: readonly string[]
}

/**
 * **§49 缺口开口的提示词。**
 *
 * 跟沉默追问共用生成、`[不说]`、落盘那套（`speakProactively`）；
 * 只把"他 N 分钟没回"那段换成"你心里有个想问清他的事"。
 *
 * 规矩编了号：一次只问一个、要具体、先接住再问、不查户口、只照原话回扣。
 *
 * @param input - 见 `GapAskInput`。
 * @returns 系统提示词。
 */
export function gapSystemPrompt(input: GapAskInput): string {
  const lines = [
    input.base,
    '',
    '【你此刻】',
    input.state,
    '',
    '【关于他，你还不知道的】',
    `· 你想问清：${input.gap}`,
  ]
  for (const row of input.threads) lines.push(`· 他提过、还没完：${row}`)
  if (input.today.length > 0) lines.push('', '【今天你手上有的由头】', ...input.today.map(row => `· ${row}`))
  lines.push(
    '',
    '【这一次，你要说的是**对他说的那句话**】',
    '不是你的日记，不是你在屋里自言自语。他看不见你在心里想什么，只看得见你开口。',
    '1. 一次只问一个——就问上面那件你还没问清的事。',
    '2. 问得具体：别问"今天忙吗""最近怎么样"这种空话，也别像查户口一样连着问。',
    '3. 他刚说过话，就先接住他那一句再问；他没刚说（只是人在屋里），就别硬扯"刚才"。',
    '4. 得是对他说的：句子里要有"你"。不写动作、不写旁白——不要（抬起眼）、不要 [拨了拨灯芯]。',
    `5. ${PROBE_ASK} 个字以内，一两句就够。`,
    '6. 想提他提过、还没完的事，只能照上面引的原话说；记岔了宁可不提。',
    '7. 不想说、或这会儿不合适，就只回 [不说]，一个字都别多写——这也是你的权利。记下的那条不是欠条：不问不会变成任务，也不扣你什么。',
  )
  return lines.join('\n')
}

/**
 * 她刚才怎么称呼他。
 *
 * 这条路拿不到 `tenant/handle`（追一句在后台 tick 里跑，没有请求），
 * 所以不查记忆库、**也不替她猜**——只从她自己上一句话里认：
 * 「赵，今儿这盏茶我沏得不好。」开头那个两三个字的称呼，就是她刚用过的那一个。
 *
 * 为什么值得多这一步：她常常只喊一声"赵"就开口（"赵，还没睡么"），
 * 句子里没有"你"。要是硬用"必须出现你"去卡，她会为了一句招呼重写两遍，
 * 或者干脆不说——**那不是她不会说话，是我们把她的话读错了**。
 *
 * @param lastSaid - 她上一句的原文。
 * @returns 认出来的称呼（可能为空）。
 */
export function addressInSpeech(lastSaid: string): string[] {
  const head = lastSaid.trim().split(/[，。！？、,.!?\s（(]/)[0] ?? ''
  /** 只认两三个字的短称呼；再长就是句子开头，不是称呼。 */
  return head.length >= 1 && head.length <= 3 ? [head] : []
}

/**
 * 她攒着的"想说的话"：等老板来、或者轮询时拿走。最多留 5 条，旧的丢。
 *
 * 为什么搬进这个模块：**回放要靠它**。
 * 这三件事原先埋在 12000 行的装配文件里，任何测试都碰不到，
 * 于是"推了一条自言自语"只能靠人眼看日志才发现。搬出来之后，
 * 回放脚本可以把一整条时间线跑完，然后直接读队列产物。
 */
export interface Queued {
  readonly at: number
  readonly text: string
  readonly why: string
}

/** 一个实体攒下的那些话，存在哪儿。 */
export function proactivePath(root: string, entityId: string): string {
  return join(root, entityId, 'proactive.json')
}

/**
 * 读出她还攒着的话。
 * @param root - `{HOME}/.dsh/ui-copilot/companions`。
 * @param entityId - 谁。
 * @returns 队列（读不到就是空，不抛）。
 */
export async function readProactive(root: string, entityId: string): Promise<Queued[]> {
  try {
    const raw = JSON.parse(await readFile(proactivePath(root, entityId), 'utf8')) as unknown
    return Array.isArray(raw)
      ? (raw.filter(row => row !== null && typeof (row as { text?: unknown }).text === 'string') as Queued[])
      : []
  } catch {
    return []
  }
}

/**
 * 把一句话放进去等老板来拿。
 *
 * **调用方必须先过 `pickProactive`**：这里不判内容，只负责落盘。
 * 判与不判分开，是因为"谁该判"只有一个答案（那道闸），
 * 落盘只该有一份实现。
 *
 * @param root - 同上。
 * @param entityId - 谁。
 * @param text - 已过闸的那句。
 * @param why - 为什么这会儿开口（进日志与面板，便于事后核对）。
 * @param now - 现在。
 */
export async function pushProactive(
  root: string,
  entityId: string,
  text: string,
  why: string,
  now: number,
): Promise<void> {
  const rows = [...await readProactive(root, entityId), { at: now, text, why }].slice(-5)
  await mkdir(join(root, entityId), { recursive: true })
  await writeFile(proactivePath(root, entityId), JSON.stringify(rows, null, 2), 'utf8')
}
