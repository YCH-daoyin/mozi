/**
 * **提示词的体检。**
 *
 * 这个模块原先是"提示词的调度器"：有一套 `assemblePrompt`（must/high/low 三档 +
 * 预算裁剪 + dropped 清单）。2026-12-16 老板定：**删掉**——
 * 没有优先级依据（`SelfPart` 只有 order，不能编 must/high/low）、
 * 18000 的预算屋里撞不到、结果又不带 source……摆着一套没人调用的"看起来完整"，
 * 等于文档里写了假话。以后真有按预算裁段的需求，再拿真实依据重设计。
 *
 * 现在只留下**体检**：把一眼能判的毛病（裸数值、平台的嘴、重复标题、超预算）
 * 变成日志，让拼完提示词的人当场看见。
 *
 * @module ui-copilot/companion-prompt
 */

/**
 * **体检：这一份上下文里有没有不该出现的东西。**
 *
 * 2026-11-26 18:32 老板："就怕你是个知错认错不改错的孩子，知行合一如何体现和落实。"
 *
 * 对。`docs/上下文工程.md` 那十条，如果只是我一个人读、一个人记，
 * 那就是"知"，不会有"行"——我今天认了六七次错，每次都改，明天照样犯。
 *
 * 所以把**能自动测的那几条**变成这个函数，在**每轮拼完之后跑一次**：
 * 查出问题就打日志，让我当场看见，而不是等老板发现。
 *
 * 只收"一眼能判"的：数值、平台的嘴、重复标题、超预算。
 * "这一行是处境还是说明"这种要靠人判的，不进这里——**硬套会变成猜**。
 */
export interface PromptIssue {
  /** 哪一类。 */
  readonly kind: 'bare-number' | 'platform-mouth' | 'duplicate-title' | 'over-budget'
  /** 具体是什么（带原文片段，方便一眼找到）。 */
  readonly detail: string
}

/** 平台的记号：这些东西不属于她的世界。 */
const MOUTH_PATTERNS: ReadonlyArray<{ readonly why: string; readonly re: RegExp }> = [
  /** 裸数值：`（-0.24）`、`（0.31）`——我们的刻度，不是她的感觉。 */
  { why: '裸数值', re: /（[-+]?\d+(?:\.\d+)?）|\([-+]?\d+\.\d+\)/ },
  /** 工具名 / 报错串。 */
  { why: '工具名', re: /\b(unknown tool|self_care|read_image|keep_word|come_back|go_out)\b/ },
  /** 字段名：`hunger=`、`cortisol 0.56`、`stage=familiar`。 */
  { why: '字段名', re: /\b(hunger|thirst|fatigue|cortisol|oxytocin|pleasure|arousal|dominance|regard|trust)\b\s*[=:：]?\s*[-+]?\d/ },
  /** 标记里写英文 key（`<!--chose:intimacy-->`）。 */
  { why: '标记用英文 key', re: /<!--\s*(?:chose|feel):\s*[a-z]/ },
]

/**
 * 跑一遍体检。
 *
 * @param text - 拼好的上下文。
 * @param budgetChars - 预算（不写就不查超预算）。
 * @returns 问题清单；没问题就是空数组。
 */
export function auditPrompt(text: string, budgetChars?: number): PromptIssue[] {
  const issues: PromptIssue[] = []
  for (const pattern of MOUTH_PATTERNS) {
    const hit = pattern.re.exec(text)
    if (hit !== null) {
      const at = Math.max(0, hit.index - 20)
      issues.push({ kind: 'platform-mouth', detail: `${pattern.why}：…${text.slice(at, hit.index + 30).replace(/\n/g, ' ')}…` })
    }
  }
  /** 同一个标题出现两次 = 同一件事说了两遍，她得自己判断哪个是真的。 */
  const titles = new Map<string, number>()
  for (const hit of text.matchAll(/^【([^】]{2,20})】/gm)) {
    const name = (hit[1] ?? '').trim()
    titles.set(name, (titles.get(name) ?? 0) + 1)
  }
  for (const [name, count] of titles) {
    if (count > 1) issues.push({ kind: 'duplicate-title', detail: `【${name}】出现了 ${count} 次` })
  }
  if (budgetChars !== undefined && text.length > budgetChars) {
    issues.push({ kind: 'over-budget', detail: `${text.length} 字，超出预算 ${budgetChars}` })
  }
  return issues
}
