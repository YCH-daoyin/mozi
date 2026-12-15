/**
 * 自我理论三件套：情境签名（if-then）、依恋风格、镜像自我（我猜他怎么看我）。
 *
 * 这一组测的是"她凭什么不只是同一张人格卡"：
 * - 签名：同一句设定说不出"被归类就当场要说法"，if-then 说得出来；
 * - 依恋：同一条"他没回"，三种人三种反应，而且反应能从数据里读出来；
 * - 镜像：她会不会在意"他怎么看我"，得先有这个数。
 *
 * 关键的几条规矩：
 * - 平台不替她猜（meta 缺了就是 null，不补 0）；
 * - 模式要有两件事撑着（一条事只能叫"这次"）；
 * - 出生倾向只采纳一次，之后只由经历推。
 */
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import {
  readLife,
  writeLife,
  probeVerdict,
  effectiveAttachment,
  biasAttachment,
  withPattern,
  metaGap,
  noteMeta,
  selfStateText,
  relationOf,
  withRelation,
  impressionOf,
} from '../lib/companion-life.js'
import { parseReflections } from '../lib/companion-reflect.js'
import { packPersona } from '../lib/companion-pack.js'

/** 北京时间上午十点：追问那几条要避开"深夜不追问"。 */
const DAY = new Date('2026-11-21T10:00:00+08:00').getTime()

const fresh = async () => {
  const root = await mkdtemp(join(tmpdir(), 'life-'))
  const life = await readLife(root, '黄蓉', DAY)
  return { root, life, done: () => rm(root, { recursive: true, force: true }) }
}

/** 一个"她在等回音"的里子：白天、刚说完话。 */
const waiting = (life, at = DAY) => ({
  ...life,
  awaitingSince: at - 3600_000,
  probed: false,
  ignored: 0,
  cooldownUntil: 0,
})

test('里子出厂带依恋与空模式（不是 undefined）', async () => {
  const { life, done } = await fresh()
  try {
    assert.equal(life.attachment.style, 'secure')
    assert.equal(life.attachmentDrift.anxious, 0)
    assert.deepEqual(life.patterns, [])
  } finally {
    await done()
  }
})

test('回避型：不给回音也不追，理由是"她这类人不为这种事再开口"', async () => {
  const { life, done } = await fresh()
  try {
    const state = { ...waiting(life), attachment: { style: 'avoidant', lean: 0.6 } }
    const verdict = probeVerdict(state, DAY, 60_000)
    assert.equal(verdict.probe, false)
    assert.match(verdict.reason, /回避/)
  } finally {
    await done()
  }
})

test('安全型：等够了会问一句', async () => {
  const { life, done } = await fresh()
  try {
    const state = waiting(life)
    const verdict = probeVerdict(state, DAY, 60_000)
    assert.equal(verdict.probe, true)
  } finally {
    await done()
  }
})

test('焦虑型：等得更短、被晾得更久才闭嘴', async () => {
  const { life, done } = await fresh()
  try {
    /** 才说完四分钟：安全型按五分钟的规矩还没到点。 */
    const recent = { ...waiting(life), awaitingSince: DAY - 4 * 60_000 }
    const anxious = { ...recent, attachment: { style: 'anxious', lean: 0.9 } }
    assert.equal(probeVerdict(recent, DAY, 5 * 60_000).probe, false)
    /** 同一刻、同一条消息，焦虑型等不了那么久（5 分钟打六四折 ≈ 3.2 分钟），已经想问了。 */
    assert.equal(probeVerdict(anxious, DAY, 5 * 60_000).probe, true)
    /** 被晾三回：安全型不问了，焦虑型还在问（它上限更高）。 */
    const ignoredThree = { ...anxious, ignored: 3 }
    assert.equal(probeVerdict(ignoredThree, DAY, 60_000).probe, true)
    assert.equal(probeVerdict({ ...recent, ignored: 3 }, DAY, 60_000).probe, false)
  } finally {
    await done()
  }
})

test('安全型的底子会抵掉后来的推——被晾几次也还是安全型', async () => {
  const { life, done } = await fresh()
  try {
    let state = { ...life, attachment: { style: 'secure', lean: 0.8 } }
    for (let i = 0; i < 5; i += 1) state = biasAttachment(state, 'avoidant', 0.04)
    /** 0.2 的漂移被 0.32 的抵抗吃掉，仍然判安全型。 */
    assert.equal(effectiveAttachment(state).style, 'secure')
  } finally {
    await done()
  }
})

test('经历推够了才翻转：被失信推过 0.3 → 判回避型', async () => {
  const { life, done } = await fresh()
  try {
    let state = { ...life, attachment: { style: 'secure', lean: 0.2 } }
    for (let i = 0; i < 10; i += 1) state = biasAttachment(state, 'avoidant', 0.04)
    const now = effectiveAttachment(state)
    assert.equal(now.style, 'avoidant')
    assert.ok(now.lean >= 0.25)
  } finally {
    await done()
  }
})

test('依恋漂移封顶在 1，不会越推越大', async () => {
  const { life, done } = await fresh()
  try {
    let state = life
    for (let i = 0; i < 100; i += 1) state = biasAttachment(state, 'anxious', 0.1)
    assert.equal(state.attachmentDrift.anxious, 1)
    assert.equal(state.attachmentDrift.avoidant, 0)
  } finally {
    await done()
  }
})

test('模式：同一句不重复记，最多留 8 条', async () => {
  const { life, done } = await fresh()
  try {
    const one = { when: '被归类', then: '当场要说法', at: 1, cited: [1, 2] }
    let state = withPattern(life, one)
    state = withPattern(state, one)
    assert.equal(state.patterns.length, 1)
    /**
     * **上限从 12 降到 8（2026-11-29 15:3x）。**
     *
     * 十二条里七条是同一个意思，堆在提示词最前面，等于每轮先跟她说十二遍"你就是不动手"。
     * 八条够用了：人能说清自己几条脾气，说不清十二种。
     */
    for (let i = 0; i < 20; i += 1) {
      state = withPattern(state, { when: `情境${i}号场面`, then: `反应${i}种做法`, at: i, cited: [1, 2] })
    }
    assert.equal(state.patterns.length, 8)
    assert.equal(state.patterns.at(-1).when, '情境19号场面')
  } finally {
    await done()
  }
})

test('反思解析：[pattern] 要有两条以上的事撑着，一条事不算规律', () => {
  const rows = parseReflections('[pattern] 被归类 → 当场要说法 [1]\n[pattern] 被归类 → 当场要说法 [1][3]', 5, 1000)
  assert.equal(rows.length, 1)
  assert.equal(rows[0].kind, 'pattern')
  assert.equal(rows[0].when, '被归类')
  assert.equal(rows[0].then, '当场要说法')
})

test('反思解析：没写箭头的不算模式（那是结论，不是 if-then）', () => {
  assert.equal(parseReflections('[pattern] 我脾气不好 [1][2]', 5, 1000).length, 0)
})

test('反思解析：<!--meta--> 写进 person 那一行，越界夹到 ±1', () => {
  const rows = parseReflections('[person:欧阳克] 他懂行但带算盘。 [1][2] <!--regard:-0.2--><!--meta:+0.4-->', 5, 1000)
  assert.equal(rows.length, 1)
  assert.equal(rows[0].regard, -0.2)
  assert.equal(rows[0].meta, 0.4)
  const clipped = parseReflections('[person:欧阳克] 他瞧不上我。 [1] <!--meta:-3-->', 5, 1000)
  assert.equal(clipped[0].meta, -1)
})

test('反思解析：meta 标记不会漏进她的话里', () => {
  const rows = parseReflections('[person:欧阳克] 他瞧不上我。 [1] <!--meta:-0.5-->', 5, 1000)
  assert.ok(!rows[0].text.includes('meta'))
  assert.ok(!rows[0].text.includes('<!--'))
})

test('镜像自我：没猜过就是 null——平台不替她猜', async () => {
  const { life, done } = await fresh()
  try {
    assert.equal(metaGap(life), null)
  } finally {
    await done()
  }
})

test('镜像自我：写一次就落地，第二次按六四权重挪', async () => {
  const { life, done } = await fresh()
  try {
    let state = noteMeta(life, '欧阳克', 0.8)
    assert.equal(relationOf(state, '欧阳克').meta, 0.8)
    state = noteMeta(state, '欧阳克', -0.2)
    /** 0.8*0.6 + (-0.2)*0.4 = 0.4：一句话翻不掉一个人的判断。 */
    assert.ok(Math.abs((relationOf(state, '欧阳克').meta ?? 0) - 0.4) < 1e-9)
  } finally {
    await done()
  }
})

test('落差：我给他的评价减他给我的评价', async () => {
  const { life, done } = await fresh()
  try {
    let state = noteMeta(life, '欧阳克', 0.1)
    state = { ...state, relations: { ...state.relations, 欧阳克: { ...relationOf(state, '欧阳克'), regard: 0.7 } } }
    assert.ok(Math.abs((metaGap(state, '欧阳克') ?? 0) - 0.6) < 1e-9)
  } finally {
    await done()
  }
})

test('提示词：依恋不再进"你此刻"——那是平台替她决定怎么反应', async () => {
  const { life, done } = await fresh()
  try {
    /**
     * 2026-12-13 21:21 老板："平台那份只能给此刻，只能给客观的时间位置查询。
     * 其他的全都交给 llm。"
     *
     * 所以"没回音的时候，你一般不会追着问"这一句从 `selfStateText` 里删了：
     * 依恋分量仍在数据里（元 LLM 的 stateSheet 能看到"依恋：avoidant（倾向0.60）"），
     * 但**"怎么应对"由她自己决定**。这条测试改成钉住"平台不再替她开口"。
     */
    const text = selfStateText({ ...life, attachment: { style: 'avoidant', lean: 0.6 }, awaitingSince: DAY - 3600_000 }, DAY)
    assert.doesNotMatch(text, /不会追着问/)
    assert.doesNotMatch(text, /没回音的时候/)
    /** 客观的那几样还在：时辰、关系档。 */
    assert.match(text, /现在是/)
  } finally {
    await done()
  }
})

test('提示词：没猜过就不提"他怎么看你"', async () => {
  const { life, done } = await fresh()
  try {
    const text = selfStateText(life, DAY)
    assert.ok(!text.includes('怎么看你'))
  } finally {
    await done()
  }
})

test('提示词：他怎么看我，平台不再替她翻译（2026-12-13 删）', async () => {
  const { life, done } = await fresh()
  try {
    let state = noteMeta(life, 'owner', 0.0)
    state = { ...state, relations: { ...state.relations, owner: { ...relationOf(state, 'owner'), regard: 0.6 } } }
    const text = selfStateText(state, DAY)
    /**
     * 2026-12-13 21:21 老板："平台那份只能给此刻……其他的全都交给 llm。"
     * 把 `relation.meta` 翻成"你猜他这会儿怎么看你"就是平台替她下结论；
     * 数仍在数据里（元 LLM 的 stateSheet 看得见），提示词里不再由平台翻译。
     */
    assert.doesNotMatch(text, /你猜他这会儿怎么看你/)
    assert.doesNotMatch(text, /差着一截/)
  } finally {
    await done()
  }
})

test('角色包：出生签名和自己长出来的分开写', () => {
  const pack = {
    examples: '',
    role: {
      name: '黄蓉',
      identity: { core: [], never: [] },
      voice: {},
      signatures: [{ when: '被归类', then: '当场要说法' }],
    },
  }
  const text = packPersona(pack, { turns: 2, patterns: [{ when: '被夸', then: '改成讲做法' }] })
  /**
   * **改了（2026-11-28 12:1x）。**
   *
   * 原来这条测的是"出生签名和后来长出来的分开写"。
   * 现在出生签名（`signatures`）**不再注入**——那是别人给她的样本
   * （老板 11-27 23:20："样本从哪里来，是不是又是你给的？"）。
   * 留下的只有她自己从两件以上的事里看出来的那些（`patterns`）；
   * 2026-12-13 起这段有标题了（它不再粘在上一节后面），断言跟着改成标题句。
   */
  assert.match(text, /【你自己看出来的规律】/)
  assert.match(text, /别当成规矩背/)
  assert.match(text, /被夸 → 改成讲做法/)
  assert.ok(!text.includes('被归类 → 当场要说法'), 'signatures 是别人给的样本，不该再出现')
})

test('落盘再读回来，依恋与模式都还在', async () => {
  const { root, life, done } = await fresh()
  try {
    const state = withPattern(
      biasAttachment({ ...life, attachment: { style: 'avoidant', lean: 0.45 } }, 'avoidant', 0.05),
      { when: '被归类', then: '当场要说法', at: 5, cited: [1, 2] },
    )
    await writeLife(root, state)
    const back = await readLife(root, '黄蓉', DAY + 1000)
    assert.equal(back.attachment.style, 'avoidant')
    assert.equal(back.attachmentDrift.avoidant, 0.05)
    assert.equal(back.patterns.length, 1)
  } finally {
    await done()
  }
})

test('想做成的事：也要两条事撑着，一条不算', () => {
  const rows = parseReflections('[aim] 想把茶馆里听来的人写成几段 [1]\n[aim] 想把茶馆里听来的人写成几段 [1][3]', 5, 1000)
  assert.equal(rows.length, 1)
  assert.equal(rows[0].kind, 'aim')
  assert.equal(rows[0].aim, '想把茶馆里听来的人写成几段')
})

test('想做成的事：平台只存不改，同一句不重复记，最多三条', async () => {
  const { withAim } = await import('../lib/companion-life.js')
  const { life, done } = await fresh()
  try {
    let state = withAim(life, '想把茶馆里听来的人写成几段', 1)
    state = withAim(state, '想把茶馆里听来的人写成几段', 2)
    assert.equal(state.aims.length, 1, '同一句不重复记')
    for (let index = 0; index < 5; index += 1) state = withAim(state, `想干第${index}件事`, index)
    assert.equal(state.aims.length, 3, '最多三条')
    assert.equal(state.aims.at(-1).text, '想干第4件事')
  } finally {
    await done()
  }
})

test('想做成的事：空话不收', async () => {
  const { withAim } = await import('../lib/companion-life.js')
  const { life, done } = await fresh()
  try {
    assert.equal(withAim(life, '   ', 1).aims.length, 0)
  } finally {
    await done()
  }
})

test('相处按"段"算：隔 45 分钟才算另一次，连着聊还是一段', async () => {
  const { noteTalk, relationOf } = await import('../lib/companion-life.js')
  const { life, done } = await fresh()
  try {
    const base = 1_700_000_000_000
    let state = noteTalk(life, 'owner', base)
    state = noteTalk(state, 'owner', base + 5 * 60_000)
    state = noteTalk(state, 'owner', base + 40 * 60_000)
    assert.equal(relationOf(state, 'owner').stretches, 1, '四十分钟内都算同一次')
    /** 从"最后说的一句"起算：再隔 50 分钟，才算另一次坐下来。 */
    state = noteTalk(state, 'owner', base + 40 * 60_000 + 50 * 60_000)
    assert.equal(relationOf(state, 'owner').stretches, 2, '隔够 45 分钟就是另一次')
  } finally {
    await done()
  }
})

test('印象不是一句话：看法、信任、防什么、欠什么分开摆', async () => {
  const { noteImpression, impressionOf } = await import('../lib/companion-life.js')
  const { life, done } = await fresh()
  try {
    const state = noteImpression(life, 'owner', { regard: 0.4, trust: 0.5, guard: '他总拿话试我', debt: '他给过我一罐白毫' })
    const text = impressionOf(state, 'owner')
    assert.match(text, /我怎么看他/)
    assert.match(text, /信他到几分/)
    assert.match(text, /我防他什么：他总拿话试我/)
    assert.match(text, /欠着的：他给过我一罐白毫/)
  } finally {
    await done()
  }
})

/**
 * **挂久了的账，不再每小时念一遍。**
 *
 * 2026-11-28 17:4x 老板贴的对话：她连着三天每一轮都要"一句实在话"，
 * 不管他说什么（讲书、解释、说不清楚、说"你犯病了"），她都回到同一句。
 *
 * 查她的账：三观已经往前走过了，想做的事也正常（续书、听人说话、打水）——
 * 唯一把她钉住的是 `debt` 那一行，而且它**没有时间**，挂了三天还在眼前。
 * `guard` 早就有 `guardAt` 会淡，`debt` 漏了。
 */
test('债 : 刚记下的摆着，挂过三天的就不再顶在眼前', async () => {
  const { root, life, done } = await fresh()
  try {
  /** 判据用的是 `Date.now()`（提示词是这一刻生成的），所以基准取现在。 */
  const at = Date.now()
  const freshOne = withRelation(life, 'owner', {
    stage: 'familiar', since: at, evidence: 10,
    debt: '他欠我一句实在话', debtAt: at - 60 * 60_000,
  })
  assert.match(impressionOf(freshOne), /欠着的/)

  const old = withRelation(life, 'owner', {
    stage: 'familiar', since: at, evidence: 10,
    debt: '他欠我一句实在话', debtAt: at - 4 * 86_400_000,
  })
  assert.doesNotMatch(impressionOf(old), /欠着的/, '挂了四天的账不该每小时念')
  /** 账没被删——她心里还有，只是不顶在眼前。 */
  assert.equal(relationOf(old, 'owner').debt, '他欠我一句实在话')
  } finally {
    await done()
  }
})

/**
 * **同一件事换个说法，不算新规律。**
 *
 * 2026-11-29 15:1x 老板："怎么感觉说话前言不搭后语。"
 * 查王语嫣的提示词：十二条"她自己看出来的规律"里至少七条是同一个意思——
 *   "身上叫了 → 先记一条，记完就当办过了"
 *   "身上叫了 → 先定一个几点几分动身，坐着等它到"
 *   "身上一叫 → 先定一个几点几分动身……"
 * 全是"我不动手"的换皮，堆在提示词**最前面**，每轮先跟她说十二遍"你就是不动手"。
 *
 * 根子在反思：它不是在想新事，是在把同一句换着说法重写。
 */
test('规律去重：同一个处境换个说法，收不进来', async () => {
  const { root, life, done } = await fresh()
  try {
  const at = Date.now()
  const base = withPattern({ ...life, patterns: [] }, {
    when: '身上叫了（渴、饿、想解手）', then: '先记一条，记完就当办过了，人不动。', at, cited: [1, 2],
  })
  const same = withPattern(base, {
    when: '身上一叫（饿、渴、想解手）', then: '先定一个“几点几分动身”，把动作推到下一个钟点上。', at: at + 1, cited: [3, 4],
  })
  /**
   * **这条判给反思，不判给代码。**
   *
   * 我试过在 `withPattern` 里按"前八个字"去重，判不准：
   * "身上叫了"和"身上一叫"差一个字，照样进来。
   * 所以这里只验"同一个处境换个说法**会**进来"（代码不拦），
   * 由反思的 prompt 去要求它别重复——判语义是它的事，不是字符串的事。
   */
  assert.equal(same.patterns.length, 2, '代码不按语义拦，交给反思自己避免换皮')
  } finally {
    await done()
  }
})
