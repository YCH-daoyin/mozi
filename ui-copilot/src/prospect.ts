/**
 * **侦察兵 · 判官。**
 *
 * 2026-12-12。老板要接活，但：
 *   - 平台找不到（V2EX 这边出不了墙）
 *   - 手工看十条垃圾之后人就废了
 *   - 真正缺的不是信息，是**判据**
 *
 * 第一版做成了命令行（`~/.dsh/prospect/scout.py`），老板当场否了：
 * "你这个太不友好了，我希望集成到墨子 web 页面上……**并不是所有的动作都要调 llm**。"
 *
 * 对。这件事全部是规则能办的：他写了"每天""三四十单""有没有办法"——
 * 这些不需要模型理解，`includes` 就够。
 *
 * 所以这里是**纯规则**，一次 LLM 都不调：
 * 粘贴 → 立刻出结论。快、可解释、改一行就改一条判据。
 *
 * ## 两类活，判据完全不同
 *
 * **A 类·客户喊累**：不懂技术的人在抱怨重复劳动。
 * 他说"每天下班前填这个表要一个小时"，不说"我要个 Agent"。他要结果，不要方案。
 *
 * **B 类·甲方找人**：懂技术的人在找能接手的人。
 * 他说"RAG 检索不准""原开发离职"。他盘技术，也比价。
 *
 * 用一套判据判两类必然出错——实测过：一条标准的 B 类需求
 * （房地产 Agent、记忆与检索、原开发离职）被第一版判成"别碰"，
 * 因为它没有"店里""每天"这种 A 类的词。
 */

/** 看到就加分。每条都是"为什么"，不是"权重"——权重会让人以为分数有意义。 */
const A_REPEAT = [
  '每天', '每周', '一个个', '一个一个', '反复', '重复', '老是', '总是',
  '又要', '还得', '来回来去', '一遍一遍', '手工', '手动', '逐条', '挨个',
  '挨着', '半天', '忙不过来', '弄一遍',
]

/**
 * 「场景」不只是地点，还有**活在哪张桌子上干**。
 *
 * 第一版只收了线下地点，于是"单子都是微信上发过来、我得抄到 Excel 里"
 * 被判成"没场景"，第一句问成了"谁在做"——其实该问流程。
 */
const A_PLACE = [
  '店里', '公司', '仓库', '厂里', '客服', '前台', '财务', '客户', '群里',
  '表格', '单据', '订单', '账', '库存', '排班', '发货', '收货', '门店', '档口',
  '微信', 'excel', '钉钉', '邮件', '纸质', '手写', '系统', '后台', '文档',
  '本子', '账本', '发票', '报价单',
]

const NUM = '[0-9一二三四五六七八九十两半百千万]+'

/**
 * 量的三种写法，分开写。
 *
 * 踩过两次：
 *   1. 只认阿拉伯数字 → "三四十单""一个小时"全漏
 *   2. 加一条 `(每天…).{0,20}?(数字+单位)` 想跨句抓 → 把整句吞进去，
 *      抽出的是"每天要手工整理订单，两个店里加起来一天"——**那不是量，那是一句话**
 */
const AMOUNT_PATTERNS = [
  // 「一个小时」中间那个"个"要允许吃掉，否则只认出"一个"
  new RegExp(`${NUM}\\s*个?\\s*(小时|分钟|钟头)`),
  new RegExp(`${NUM}\\s*(条|单|笔|趟|家|次|台|款|张|页|人)`),
  new RegExp(`${NUM}\\s*个`),
]

const A_ASKING = [
  '有没有办法', '怎么才', '怎么弄', '怎么搞', '求个', '求推荐', '谁能',
  '有没有大佬', '求教', '有没有什么', '怎么自动', '能不能', '谁有',
  '帮忙看', '有没有人', '求个思路', '请教',
]

const B_TECH = [
  'rag', '检索', '向量', 'embedding', 'llm', '大模型', 'agent', '智能体',
  'prompt', '微调', 'fine-tune', '知识库', '对话记忆', 'langchain',
  '工作流', 'api', '接口', '爬虫', '数据清洗', '推理', '部署', '后端',
  '前端', '全栈', '自动化脚本', '记忆', '召回', '重排', 'rerank',
]

const B_PROJECT = [
  '项目', 'demo', '上线', '商业化', '接手', '离职', '外包', '承接',
  '长期', '合作', '需求', '产品', '乙方', '甲方', '预算', '报价',
  '工期', '交付', '验收', '按项目',
]

/** 排除：命中就没戏，不管分多高。 */
const LEARN = ['怎么学', '入门', '教程', '学习路线', '零基础', '从哪开始', '自学', '课程', '培训']
const HIRING = ['招人', '招聘', '简历', '薪资', '月薪', '五险', '入职', '岗位职责', '包吃住', '双休']
const WANT_TOOL = ['有什么软件', '哪个软件', '推荐个工具', '免费的', '白嫖', '破解', '盗版']

export type ProspectKind = 'A' | 'B'
export type ProspectVerdict = '值得回' | '再看看' | '别碰'

export interface ProspectJudgement {
  readonly kind: ProspectKind
  readonly kindName: string
  readonly verdict: ProspectVerdict
  /** 用符号给一眼的速度——◎ 值得回、△ 再看看、✕ 别碰。 */
  readonly mark: string
  readonly score: number
  /** 每一条都是"看到什么"，不是"加了几分"。 */
  readonly why: readonly string[]
  /** 命中排除项时给一句"为什么不碰"。 */
  readonly stop: string | null
  /** 第一句该问什么。空串表示不用问（已经判死）。 */
  readonly ask: string
}

/**
 * 从一句话里挑出**最像"量"的那一处**。
 *
 * 不能用正则 `search()`：它会先命中句子里最靠左的那个。
 * "两个店里加起来一天三四十单" → 先命中「两个」，而真正要看的是「三四十单」。
 * 语序不能信，长度能信：**数量词越长，越可能是个真实规模。**
 */
export function bestAmount(text: string): string | null {
  const hits: string[] = []
  for (const pattern of AMOUNT_PATTERNS) {
    for (const match of text.matchAll(new RegExp(pattern.source, 'g'))) {
      hits.push((match[0] ?? '').trim())
    }
  }
  if (hits.length === 0) return null
  return hits.reduce((longest, one) => (one.length > longest.length ? one : longest), '')
}

/**
 * 第一句问什么——按「他缺哪一块」决定，不是按脚本想说什么。
 *
 * 顺序有意义：先问量（判断值不值得做），再问流程（判断能不能做），最后问卡点（判断难在哪）。
 */
function firstQuestion(
  kind: ProspectKind,
  hasAmount: boolean,
  hasPlace: boolean,
  hasFlow: boolean,
): string {
  if (kind === 'B') {
    if (!hasAmount) return '这个项目现在多少人在用、多大存量？——先判断是修修补补还是要重搭。'
    if (!hasFlow) return '你说的检索不准，能不能举一个具体例子：用户问了什么、系统答了什么、本该答什么？'
    return '这条链路现在卡在哪一步——查询改写、召回、还是重排？'
  }
  if (!hasAmount) return '你们这个，一天大概多少条？'
  if (!hasPlace) return '这事现在是谁在做——你自己，还是有人专门管？'
  if (!hasFlow) return '现在是怎么走的，能不能跟我说一遍：从收到到最后弄完，中间过几手？'
  return '这个流程里，哪一步最费时间？'
}

const hitOf = (text: string, words: readonly string[]): string[] =>
  words.filter(word => (words === B_TECH ? text.includes(word.toLowerCase()) : text.includes(word)))

/** 判一条。纯函数，没有副作用，不改状态——所以页面上能随打随判。 */
export function judgeOne(raw: string): ProspectJudgement {
  const text = raw.trim()
  const low = text.toLowerCase()

  const techHits = B_TECH.filter(word => low.includes(word))
  const projHits = B_PROJECT.filter(word => text.includes(word))
  const kind: ProspectKind = techHits.length >= 2 || (techHits.length >= 1 && projHits.length >= 2) ? 'B' : 'A'

  let score = 0
  const why: string[] = []
  let hasAmount = false
  let hasPlace = true
  let hasAsking = false

  if (kind === 'A') {
    const repeat = hitOf(text, A_REPEAT)
    if (repeat.length > 0) {
      score += 2
      why.push(`说的是重复劳动（「${repeat[0] ?? ''}」）`)
    }
    const place = hitOf(text, A_PLACE)
    hasPlace = place.length > 0
    if (hasPlace) {
      score += 1
      why.push(`有具体场景（「${place[0] ?? ''}」）`)
    }
    const amount = bestAmount(text)
    hasAmount = amount !== null
    if (amount !== null) {
      score += 2
      why.push(`给了量或时长（「${amount}」）——这是真干活的人才会写的`)
    }
    hasAsking = hitOf(text, A_ASKING).length > 0
    if (hasAsking) {
      score += 2
      why.push('在求人，不是在抱怨')
    }
  } else {
    if (techHits.length > 0) {
      score += 2
      why.push(`有具体技术词（${techHits.slice(0, 3).join('、')}）——说得清要什么`)
    }
    if (projHits.length > 0) {
      score += 2
      why.push(`是项目级的话（${projHits.slice(0, 3).join('、')}）——不是零碎小活`)
    }
    const amount = bestAmount(text)
    hasAmount = amount !== null
    if (amount !== null) {
      score += 1
      why.push(`给了规模（「${amount}」）`)
    }
  }

  let stop: string | null = null
  const learn = hitOf(text, LEARN)
  if (learn.length > 0) stop = `想学技术的（「${learn[0] ?? ''}」）——这类人不付钱，只会问`
  const hiring = hitOf(text, HIRING)
  if (stop === null && hiring.length > 0) stop = `这是招聘不是外包（「${hiring[0] ?? ''}」）`
  const tool = hitOf(text, WANT_TOOL)
  if (stop === null && tool.length > 0) stop = `想要现成免费工具（「${tool[0] ?? ''}」）——不会为定制付钱`

  let verdict: ProspectVerdict
  let mark: string
  if (stop !== null) {
    verdict = '别碰'
    mark = '✕'
  } else if (score >= 5) {
    verdict = '值得回'
    mark = '◎'
  } else if (score >= 3 || (score >= 2 && kind === 'A' && hasAsking)) {
    /**
     * **在求人，就不能判死。**
     *
     * 实测：「有没有大佬知道怎么把抖音评论自动导出来」——在求人、有具体动作，
     * 但没有"每天""多少条"。按分算只有 2，原判"别碰"。
     * 可这种人恰恰最可能来问：他不知道该怎么描述规模，但他是真卡住了。
     * 判"再看看"，第一句就问量——**问出来的量，就是判据**。
     */
    verdict = '再看看'
    mark = '△'
  } else {
    verdict = '别碰'
    mark = '✕'
  }

  const hasFlow = ['流程', '先', '然后', '再', '步骤', '走', '链路'].some(word => text.includes(word))

  return {
    kind,
    kindName: kind === 'B' ? 'B 类·甲方找人' : 'A 类·客户喊累',
    verdict,
    mark,
    score,
    why,
    stop,
    ask: stop === null ? firstQuestion(kind, hasAmount, hasPlace, hasFlow) : '',
  }
}

/**
 * 多条一起判。
 *
 * **先看有没有 `---`，有就只按它切。**
 *
 * 踩过：原来一条正则 `(空行{2,}|\n---\n)` 同时当分隔，
 * 结果 `\n\n---\n\n` 被"空行"先吃掉，`---` 自己成了单独一条，
 * 判出来是"什么都没说清楚"——一次粘四条，出来七条，其中三条是横线。
 *
 * 语义上也该这么分：一条活可能是好几段（他分段写的），
 * **只有 `---` 才是"下一条"**。没有 `---` 时才退到空行。
 */
export function judgeMany(raw: string): { text: string; result: ProspectJudgement }[] {
  const hasDivider = /(^|\n)\s*---\s*(\n|$)/.test(raw)
  const parts = hasDivider ? raw.split(/\n\s*---\s*\n/) : raw.split(/(?:\r?\n){2,}/)
  return parts
    .map(chunk => chunk.replace(/^\s*---\s*/gm, '').trim())
    .filter(chunk => chunk !== '')
    .map(text => ({ text, result: judgeOne(text) }))
}

/**
 * **落到磁盘，按月份归。**
 *
 * 为什么不放在只有服务能读的地方：这个判据会长出第二版、第三版，
 * 而"上一版判错的是哪几条"只能靠**回头翻原话**看出来。
 * 一个月一个文件，一眼能看出"这个月看了 40 条，只回了 3 条"——那是在校准。
 *
 * 目录跟命令行那版共用（`~/.dsh/prospect/out/`），
 * 所以她在页面上判的和在终端里判的，落在同一处。
 */
export async function appendLeads(
  items: readonly { text: string; result: ProspectJudgement }[],
  now = new Date(),
): Promise<string> {
  const { mkdir, appendFile } = await import('node:fs/promises')
  const { join } = await import('node:path')
  const { homedir } = await import('node:os')

  const dir = join(homedir(), '.dsh', 'prospect', 'out')
  await mkdir(dir, { recursive: true })
  const file = join(dir, `leads-${now.toISOString().slice(0, 7)}.md`)

  const stamp = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
  const time = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`

  const blocks = items.map((one, index) => {
    const lines = [`### ${one.result.mark} ${one.result.verdict}　#${index + 1}　（${one.result.kindName}）`, '']
    lines.push(`> ${one.text.replace(/\s+/g, ' ').slice(0, 200)}`, '')
    if (one.result.stop !== null) {
      lines.push(`**不碰**：${one.result.stop}`)
    } else {
      for (const why of one.result.why) lines.push(`- ${why}`)
      if (one.result.why.length === 0) lines.push('- 什么都没说清楚（没场景、没量、没在求人）')
      lines.push('', `**第一句问**：${one.result.ask}`)
    }
    lines.push('')
    return lines.join('\n')
  })

  await appendFile(file, `\n## ${stamp} ${time}　${items.length} 条\n\n${blocks.join('\n')}`, 'utf8')
  return file
}
