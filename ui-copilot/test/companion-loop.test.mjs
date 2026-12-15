/**
 * **她自己的回合循环。**
 *
 * 2026-11-28 13:39 老板："把我们陪伴型 agent 的自有 message 重构了……
 * 既兼容了任务型 agent，又自创了陪伴型 agent。"
 *
 * 这一组守四件事：
 * - 一轮一次：messages 每轮从空开始（不累积跨轮历史）；
 * - 工具调用的 call id 必须跟 tool 结果配对（对不上，provider 直接报错）；
 * - 坏 JSON 不许崩，也不许把 `Unexpected token` 漏给她；
 * - 走远了要收：早期 step 的工具原文换成摘要，但**消息本身不许删**。
 */
import assert from 'node:assert/strict'
import test from 'node:test'

import { runCompanionTurn } from '../lib/companion-loop.js'

/** 造一条流：每个请求做什么，由 `script` 按轮次给。 */
const streamOf = (script, seen = []) => async function* (options) {
  seen.push(options)
  const round = seen.length - 1
  const plan = script[round] ?? { text: '' }
  if (plan.text) yield { type: 'text-delta', text: plan.text }
  for (const call of plan.calls ?? []) {
    yield { type: 'block-end', block: { type: 'tool-call', id: call.id, name: call.name, arguments: call.args ?? '{}' } }
  }
  if (plan.usage) yield { type: 'usage', usage: plan.usage }
}

test('没有工具调用：一句话就回，只有一轮', async () => {
  const seen = []
  const got = await runCompanionTurn({
    system: '你是黄蓉。',
    user: '在不在',
    stream: streamOf([{ text: '在。' }], seen),
    runTool: async () => ({ ok: true, line: '' }),
  })
  assert.equal(got.text, '在。')
  assert.equal(got.rounds, 1)
  assert.equal(got.steps.length, 0)
  /** 请求里只有 system + 这一句 —— 没有历史。 */
  const messages = seen[0].messages
  assert.equal(messages.length, 2)
  assert.equal(messages[0].role, 'system')
  assert.equal(messages[1].role, 'user')
})

test('调一次工具 → 结果按 call id 回填 → 第二轮才说话', async () => {
  const seen = []
  const ran = []
  const got = await runCompanionTurn({
    system: '你是黄蓉。',
    user: '弄点吃的',
    stream: streamOf([
      { calls: [{ id: 'c1', name: 'act', args: '{"what":"做饭"}' }] },
      { text: '米下锅了。' },
    ], seen),
    runTool: async (name, args) => {
      ran.push([name, args])
      return { ok: true, line: '舀米下锅，火起来了' }
    },
  })
  assert.deepEqual(ran, [['act', { what: '做饭' }]])
  assert.equal(got.text, '米下锅了。')
  assert.equal(got.rounds, 2)
  assert.equal(got.steps.length, 1)

  /** 第二个请求里：assistant(带 tool-call) 紧跟 tool(带 toolCallId)，id 必须一致。 */
  const second = seen[1].messages
  const assistant = second.find(m => m.role === 'assistant')
  const tool = second.find(m => m.role === 'tool')
  assert.ok(assistant !== undefined && tool !== undefined)
  assert.equal(tool.toolCallId, assistant.content.find(b => b.type === 'tool-call').id)
  assert.equal(tool.content[0].text, '舀米下锅，火起来了')
})

test('工具报错：进 messages 时标 isError，她看得见"没成"', async () => {
  const seen = []
  await runCompanionTurn({
    system: 's',
    user: '打水',
    stream: streamOf([
      { calls: [{ id: 'c1', name: 'act', args: '{"what":"打水"}' }] },
      { text: '打不上。' },
    ], seen),
    runTool: async () => ({ ok: false, line: '你刚放下手里的东西，这一两分钟还腾不出手。' }),
  })
  const tool = seen[1].messages.find(m => m.role === 'tool')
  assert.equal(tool.isError, true)
  assert.match(tool.content[0].text, /腾不出手/)
})

test('坏 JSON 不许崩，给她的是一句人话', async () => {
  const ran = []
  const got = await runCompanionTurn({
    system: 's',
    user: 'x',
    stream: streamOf([
      { calls: [{ id: 'c1', name: 'act', args: '{"what": 做饭' }] },
      { text: '嗯。' },
    ]),
    runTool: async (_name, args) => {
      ran.push(args)
      return { ok: false, line: '（这件事没办成）' }
    },
  })
  assert.equal(got.text, '嗯。')
  assert.ok(ran.length === 1)
  assert.ok(typeof ran[0].__badJson === 'string', '坏 JSON 要装箱，不能原样抛')
})

test('步数有上限：模型一直要调工具，走满就停', async () => {
  const calls = [{ id: 'c1', name: 'act', args: '{}' }]
  const script = Array.from({ length: 10 }, (_, i) => ({ calls: [{ ...calls[0], id: `c${i}` }] }))
  const got = await runCompanionTurn({
    system: 's', user: 'x',
    stream: streamOf(script),
    runTool: async () => ({ ok: true, line: '做完了' }),
    maxSteps: 3,
  })
  assert.equal(got.rounds, 3)
  assert.equal(got.steps.length, 3)
})

test('走远了要收：早期工具原文换成摘要，但消息本身还在（call id 不许断）', async () => {
  const seen = []
  const script = [
    { calls: [{ id: 'a', name: 'act', args: '{}' }] },
    { calls: [{ id: 'b', name: 'look_around', args: '{}' }] },
    { calls: [{ id: 'c', name: 'act', args: '{}' }] },
    { calls: [{ id: 'd', name: 'come_back', args: '{}' }] },
    { text: '回来了。' },
  ]
  const got = await runCompanionTurn({
    system: 's', user: 'x',
    stream: streamOf(script, seen),
    runTool: async name => ({ ok: true, line: `${name} 的原文（很长很长）` }),
    maxSteps: 6, trimAfter: 2,
  })
  assert.equal(got.text, '回来了。')
  const last = seen[seen.length - 1].messages
  const tools = last.filter(m => m.role === 'tool')
  assert.equal(tools.length, 4, 'tool 消息一个都不能少')
  /** 最早那两条被换成摘要。 */
  assert.match(tools[0].content[0].text, /前面还做过/)
  assert.ok(!tools[0].content[0].text.includes('很长很长'))
  /** 最近两条保持原文。 */
  assert.match(tools[3].content[0].text, /come_back 的原文/)
})

test('每一轮都从空 messages 开始：跑两次，互不携带', async () => {
  const seen = []
  const run = () => runCompanionTurn({
    system: 's', user: 'x',
    stream: streamOf([{ text: '好。' }], seen),
    runTool: async () => ({ ok: true, line: '' }),
  })
  await run()
  await run()
  assert.equal(seen[0].messages.length, 2)
  assert.equal(seen[1].messages.length, 2, '第二轮不许带上第一轮那句')
})

/**
 * **平台记号不许漏到她嘴里。**
 *
 * 2026-11-28 17:14 老板贴的对话：她的回复变成
 *   `<tool_call>web_search<tool_call>金瓶梅 第一卷 第一回 内容 梗概</tool_call>`
 * 那是模型用文本模仿工具调用——它想要一只自己手上没有的手。
 *
 * 老板看到的不是她在说话，是协议碎片。
 */
test('回复里带 <tool_call> 标记：剥掉，并且记成"伸了一次空手"', async () => {
  const got = await runCompanionTurn({
    system: 's', user: '书里写的什么',
    stream: streamOf([
      { text: '我查一下：<tool_call>web_search<tool_call>金瓶梅 第一卷</tool_call>' },
      { text: '我这儿没有那本书。' },
    ]),
    runTool: async () => ({ ok: true, line: '' }),
  })
  assert.ok(!got.text.includes('tool_call'), `标记不许进回复：${got.text}`)
  assert.ok(!got.text.includes('<'), '任何尖括号标记都不该留下')
  assert.match(got.text, /没有那本书/)
  assert.equal(got.steps.length, 1, '伸空手要记一步')
  assert.equal(got.steps[0].ok, false)
})

test('只有标记、没有一个字的：不许当回复交出去', async () => {
  const got = await runCompanionTurn({
    system: 's', user: 'x',
    stream: streamOf([
      { text: '<tool_call>web_search<tool_call>金瓶梅</tool_call>' },
      { text: '我这儿没有。' },
    ]),
    runTool: async () => ({ ok: true, line: '' }),
  })
  assert.equal(got.text.trim(), '我这儿没有。')
})

/**
 * **不闭合的标记也要剥。**
 *
 * 2026-11-28 17:5x 真机连挨了两回，第二回是她这样写的：
 *   `<tool_call>web_search<tool_call>金瓶梅 是什么书 内容 简介 作者`
 * ——**没有 `</tool_call>` 收尾**。只认成对标记的正则一条都剥不掉。
 *
 * 顺带记一个更隐蔽的坑：带 `g` 的正则不许先 `test()` 再 `replace()`
 * （`lastIndex` 会留在中间，第二次从半路开始找）。
 */
test('不闭合的 <tool_call> 也要剥，且不许把正文一起吃掉', async () => {
  const got = await runCompanionTurn({
    system: 's', user: '金瓶梅是什么书',
    stream: streamOf([
      { text: '我去问问。<tool_call>web_search<tool_call>金瓶梅 是什么书 内容' },
      { text: '书铺老板说，是本写市井的书。' },
    ]),
    runTool: async () => ({ ok: true, line: '' }),
  })
  assert.ok(!got.text.includes('tool_call'), `标记不许进回复：${got.text}`)
  assert.ok(!got.text.includes('web_search'), '工具名也不该留下')
  assert.match(got.text, /书铺老板说/)
})
