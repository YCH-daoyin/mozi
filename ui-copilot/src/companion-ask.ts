/**
 * **打听：问什么答什么，答的人是那地方的人。**
 *
 * 2026-11-28 17:21 老板："这个设计有点崩塌，不可能让所有 agent 都仅仅在这个小世界里，
 * 这样一千年都演化不出来。她们在得到明确暗示的时候应该可以上网……
 * 金瓶梅这样的，llm 早就读过不知道多少版本了。
 * 我的问题是：这些知识应该在什么样的机制下被渐进披露到 agent 层面？"
 *
 * 这一段是本平台对这个问题的回答。三条：
 *
 * **一、不给她"上网"这只手。**
 * `web_search` 返回的是**我们这个世界的网页**。她一拿到就会说"我查了一下，网上说…"——
 * 立刻出戏。她那个世道没有检索，只有**打听**。
 *
 * **二、知识必须经由一个具体的人。**
 * 问"金瓶梅是什么书"，在**书铺**问到的和**井台**问到的，本来就不是一个答案：
 * 书铺老板知道（那是他吃饭的东西），金镶玉不知道（她只卖热水）。
 * **边界不由平台划，由"你问谁"划。** 这才是那个世道。
 *
 * **三、渐进披露 = 问一次得一点，记住一点。**
 * 不一次性把 LLM 肚子里的知识倒出来：她要走到那儿、要开口、要听、
 * 要把听来的当成"听人说的"记住（进记忆库）。
 * 下一次她自己能复述——带着出处（"书铺老板说"），而不是"我知道"。
 *
 * 三条合起来，就是这家基座第十四节说的**及物**：
 * 知识不是被"灌"进她脑子里的，是她**对人开了口**才长出来的。
 */

/** 一次打听的输入。 */
export interface AskInput {
  /** 她问的那句话（原话）。 */
  readonly asked: string
  /** 在哪儿问。 */
  readonly place: { readonly name?: string; readonly layout?: string; readonly talk?: string; readonly folk?: readonly { readonly who?: string; readonly does?: string }[] }
  /** 一次流式调用（跟主循环同一条路）。 */
  readonly stream: (options: unknown) => AsyncIterable<{ readonly type?: string; readonly text?: string }>
}

/**
 * 那地方的人怎么答她。
 *
 * @param input - 问什么、在哪儿问、怎么调模型。
 * @returns 一句人话（那人的口吻）；生成不出来就返回空串，由上层退回固定台词。
 */
export async function answerAtPlace(input: AskInput): Promise<string> {
  const asked = input.asked.trim()
  if (asked === '') return ''
  const place = input.place
  const folk = (place.folk ?? [])
    .map(row => `${row.who ?? '有人'}${row.does === undefined ? '' : `（${row.does}）`}`)
    .filter(text => text !== '')
  const lines = [
    '你正在替这个场景里的一个人回一句话。',
    '',
    `地点：${place.name ?? '这里'}${place.layout === undefined ? '' : `——${place.layout}`}`,
    folk.length === 0 ? '' : `在场的人：${folk.join('、')}`,
    place.talk === undefined || place.talk === '' ? '' : `这地方平常的话头：${place.talk}`,
    '',
    `有人问：「${asked}」`,
    '',
    '**回一句，二十到六十个字。** 规则：',
    '一、**以在场那个人（或那些人）的身份回答**，用他的见识、他的口吻；',
    '二、**他知道的就照实说；他不知道的就说不知道**——别替他编，',
    '   一个卖热水的不该懂刻本，一个书铺老板不该懂井绳的价钱；',
    '三、**不许出现这个世道没有的东西**：不写"网上""搜索""资料"，',
    '   也不写"根据史料"这种后世的说法；',
    '四、**只说一句话**，不要解释你在扮演谁，不要加引号。',
  ].filter(line => line !== '')
  let out = ''
  try {
    for await (const chunk of input.stream({
      messages: [
        { role: 'system', content: [{ type: 'text', text: lines.join('\n') }] },
        { role: 'user', content: [{ type: 'text', text: asked }] },
      ],
    })) {
      if (chunk.type === 'text-delta' && typeof chunk.text === 'string') out += chunk.text
    }
  } catch {
    return ''
  }
  return out.trim().replace(/^["「『]|["」』]$/g, '').slice(0, 160)
}
