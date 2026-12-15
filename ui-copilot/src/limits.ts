/**
 * 「你的手」：把工具白名单翻译成**这个人自己知道的能力边界**。
 *
 * 为什么必须做这件事：实测里掌柜手上没有工具，却自称"要动文件、要看代码"。
 * 提示词（嘴）不知道白名单（手）的边界，后果不是权限漏洞，是**失信**——
 * 老板第一次听到"我能改"，第二次就看到"没有权限"，这个人就废了。
 *
 * 三条设计取舍：
 * 1. **写能力，不写工具 id。** 模型不认识 `working_directory` 是什么；
 *    它认识"读写你工作目录里的文件"。
 * 2. **写清"做不到"的默认。** 白名单是闭集：没列的就不是"暂时不行"，是"不行"。
 * 3. **被拦过要记得。** 同一件事被拦第二次，是这个人不长记性；所以把
 *    「最近被拦下的动作 + 原话」也写进他的上下文，下一轮自己就不去撞。
 *
 * @module ui-copilot/limits
 */

/** 工具 id → 一句人话（这个人能拿它干什么）。 */
/** 工具 → 人话。导出是给"他的出厂设置"卡片用的：同一份说法，不给用户看工具 id。 */
export const CAPABILITY: Readonly<Record<string, string>> = {
  working_directory: '读写你工作目录里的文件（看目录、读、写、改、搜内容都在这双手里）',
  team_task_create: '在团队任务板上开一条任务',
  team_task_list: '看团队任务板上有什么活',
  team_task_get: '查一条任务的细节',
  team_task_update: '改一条任务的状态（认领、做完、标卡住）',
  bash: '在这台机器上跑命令',
  read: '读文件',
  write: '写文件',
  edit: '改文件',
  glob: '按文件名找文件',
  grep: '在文件里搜内容',
  web_search: '上网搜',
  web_fetch: '打开一个网页读内容',
  skill: '调用已经装好的技能',
  todo_write: '给自己列待办',
  present: '把结果展示给你',
  shop_point: '把用户指到店里某个真实的东西上（某个人 / 后厂 / 店面）',
  shop_order: '把用户一句话写成一张定制单，交给后厂去造',
  shop_order_list: '查你开出去的单子：编号、原话、状态、开了多久',
  shop_order_update: '改单子状态（后厂接了 / 已出厂），用来催办与结案',
  shop_quote: '把货架与后厂的实情念成清单（只读）',
  entity_handoff: '把用户带到另一位同事那里（只切换界面，不替人传话）',
  staff_hire: '把店里的某个人请到用户门下（雇员能派活；朋友只能聊）',
}

/**
 * 生成「你的手」这一段提示词。
 *
 * 空白名单是一个**明确答案**，不是"还没配"：所以写"你只能说话"，
 * 并且明确要求：做不到就说做不到，并说出缺哪只手。
 * @param tools - 名册里给这个实体的工具白名单。
 * @returns 一段中文（会拼进人设段）。
 */
export function handsPrompt(tools: readonly string[]): string {
  if (tools.length === 0) {
    return [
      '你的手：你只有嘴，没有手。',
      '你不能读文件、不能写文件、不能运行命令、不能上网、不能改任何配置。',
      '有人要你做这些事时：**直接说做不到**，并告诉他你需要哪只手（例如"给我加一个能读写工作目录的手"），',
      '不要答应、不要"我试试看"、不要描述你会怎么做——那都是在骗人。',
    ].join('')
  }
  const lines = tools.map(tool => `- ${CAPABILITY[tool] ?? tool}`)
  return [
    `你的手：你能做的事只有下面这些，别的一律做不到。\n${lines.join('\n')}\n`,
    '超出这个范围的事：**先说明你做不到**，再说需要补哪只手；不要先答应再被拦下来。',
  ].join('')
}

/**
 * 生成「最近被拦下」这一段。
 *
 * 只写事实与原话，不写"你应该如何反省"——那是他的事，不是我们塞给他的台词。
 * @param denials - 最近被 guard 拦下的原因（原话）。
 * @param limit - 最多写几条（避免把上下文撑爆）。
 * @returns 一段中文；没有拦截时返回空串（不占上下文）。
 */
export function denialsPrompt(denials: readonly string[], limit = 5): string {
  const recent = denials.slice(-limit)
  if (recent.length === 0) return ''
  return [
    '你最近被当场拦下过（这些是原话，不是别人转述）：\n',
    ...recent.map(line => `- ${line}\n`),
    '再遇到同类的事，先自己说"这个我没有权限/做不到"，不要等被拦。\n',
  ].join('')
}

/**
 * 把两者拼成一段完整的人设尾巴。
 * @param tools - 白名单。
 * @param denials - 最近被拦下的原话，可空。
 * @returns 拼好的文本。
 */
export function limitsPrompt(tools: readonly string[], denials: readonly string[] = []): string {
  return handsPrompt(tools) + denialsPrompt(denials) + baselinePrompt()
}

/**
 * 平台底线：**不做错事的最低要求**，不是本事。
 *
 * 原来这三条被当成"武功"摆在第 4 层——那是挂错了地方：
 * 正常人不用教就会问清要求、就会说结果，这不叫招式，叫别犯蠢。
 * 武功应该是"不教就一定做错"的领域手艺（比如 xlsx 的零公式错误、必须用公式不写死数）。
 * 所以它们降级到这里：每个 agent 都带，不算可选，也不占"武功"那个位置。
 *
 * @returns 一段中文。
 */
export function baselinePrompt(): string {
  return [
    '\n底线（不是本事，是别做错）：',
    '- 目标、边界、交付物有任何一样不清、而这事要动手：**先问那一项**，给出你的默认理解让他点头，别挤牙膏。',
    '- 回来只说发生了什么：先说结果，再说证据（数字、文件名、错误原话），卡住就说卡在哪、谁挡的。',
    '- 想不起具体细节就去查（你有记忆检索这只手）；查不到就直说"我这儿没存下"，**不要为了显得记性好而编**。',
  ].join('\n')
}
