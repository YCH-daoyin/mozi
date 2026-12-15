/**
 * 越界强度（line）与"半推半就"。
 *
 * 这一组测的是**数据链有没有断**：
 * - 她给了 line，平台认不认？（以前 FeelEvent 里根本没这个字段，解析完就丢）
 * - 边界被踩到算不算"有分量的事"？（不然被踩十次，关系一件都没记）
 * - 写坏的标记会不会漏到面板上？（18:31 / 18:46 各漏过一次）
 *
 * 规矩：line 是**她自己给的**，平台只记账、只按她自己给的数算分量，绝不替她判越界。
 */
import assert from 'node:assert/strict'
import test from 'node:test'

import { EMPTY_LIFE, OWNER, addUnpaid, applyFeel, clashOf, clashPrompt, conflictOf, conflictPrompt, gateFor, relationOf, satisfy, sleepVerdict, swallowOf, unpaidPrompt, withRelation } from '../lib/companion-life.js'

const TEMPER = { neuroticism: 0.3, extraversion: 0.8, agreeableness: 0.55, cooldown: 0.45, burst: 0.85 }
const NOW = 1_800_000_000_000

const birth = () => EMPTY_LIFE('daji', NOW)

test('被踩到边界也算一件有分量的事（line 0.7，情绪几乎没动）', () => {
  const before = birth()
  const after = applyFeel(before, { pleasure: -0.02, arousal: 0, line: 0.7, why: '不问就上手' }, TEMPER, NOW)
  assert.equal(relationOf(after, OWNER).evidence, relationOf(before, OWNER).evidence + 1)
})

test('只是蹭了一下不算分量（line 0.3，情绪没动）', () => {
  const before = birth()
  const after = applyFeel(before, { pleasure: -0.02, arousal: 0, line: 0.3, why: '顺口叫了句小妞' }, TEMPER, NOW)
  assert.equal(relationOf(after, OWNER).evidence, relationOf(before, OWNER).evidence)
})

test('没给 line 时按原来的规矩走：情绪动了才算（不因为缺字段就记一笔）', () => {
  const before = birth()
  const after = applyFeel(before, { pleasure: -0.02, arousal: 0, why: '话糙' }, TEMPER, NOW)
  assert.equal(relationOf(after, OWNER).evidence, relationOf(before, OWNER).evidence)
})

test('半推半就两个都能成立：line 高 + 受用，两样都留着，谁也不抵消谁', () => {
  const before = birth()
  const after = applyFeel(before, { pleasure: 0.2, arousal: 0.3, line: 0.6, why: '他手凉，还知道说对不起' }, TEMPER, NOW)
  assert.ok(after.emotion.now.pleasure > before.emotion.now.pleasure, '受用要记进情绪')
  assert.equal(relationOf(after, OWNER).evidence, relationOf(before, OWNER).evidence + 1, '越界要记成分量')
})

/**
 * 写坏标记的剥除。
 *
 * 正则和 `index.ts` 里那段保持同一份——这里锁的是**行为**：
 * 有 `-->` 的是合法标记（留给后面的解析器），没闭合的才是残片。
 */
const stripFragment = (text) => {
  const pattern = /<!--(?![^\n]*?-->)/
  if (!pattern.test(text)) return text
  return text.replace(/<!--(?![^\n]*?-->)[^\n]*/g, '').replace(/\n{3,}/g, '\n\n').trim()
}

test('没闭合的 feel 标记整行剥掉（18:46 那次漏上屏的原样）', () => {
  const raw = '（笑收了）\n\n我没有耍。\n\n<!--feel:p-0.3,d+0.1,line=0'
  assert.equal(stripFragment(raw), '（笑收了）\n\n我没有耍。')
})

test('写错名字、没冒号的残片也剥（18:31 那次：<!--felt?-）', () => {
  assert.equal(stripFragment('没哭。\n\n<!--felt?-'), '没哭。')
})

test('合法标记不在这里动——留给 feel/todo/ent/did/stage 的解析器', () => {
  const legal = '（点头）好。\n<!--feel:p+0.2,a+0.1,line=0.3,why=他夸我脑子-->'
  assert.equal(stripFragment(legal), legal)
  const inline = '我笑了 <!--feel:p+0.1--> 你猜'
  assert.equal(stripFragment(inline), inline)
})

test('没有标记的正文一个字节都不动', () => {
  const plain = '（把杯子放下）\n\n茶凉了，添一回就热。'
  assert.equal(stripFragment(plain), plain)
})

/* ------------------------------------------------------------------ *
 * 关系推进：段数要按强度补正
 * ------------------------------------------------------------------ */

const familiarWith = (stretches, evidence, regard = 0.5) => {
  const base = EMPTY_LIFE('daji', NOW)
  const current = relationOf(base, OWNER)
  return withRelation(base, OWNER, { ...current, stage: 'familiar', stretches, evidence, regard })
}

test('36 件有分量的事，不该在关系上等于"只见过两次面"', () => {
  const life = familiarWith(2, 36)
  const gate = gateFor(life, 'close', NOW)
  assert.ok(gate.reason.includes('折算'), `理由里该说明补正，实际：${gate.reason}`)
  assert.ok(!/才坐下来聊过/.test(gate.reason), '有折算的时候不该说"才见过几次"——那是另一个意思')
  assert.ok(/还差 2 次/.test(gate.reason), `该说清还差多少，实际：${gate.reason}`)
})

test('补正有上限：再密的夜也补不出满 8 段', () => {
  const life = familiarWith(2, 400)
  const gate = gateFor(life, 'close', NOW)
  assert.equal(gate.ok, false, '一夜之间不该直接到亲近')
  assert.ok(/折算成 6 次/.test(gate.reason), `最多补 4 段，实际：${gate.reason}`)
})

test('段数够、分量够，但看法不够，仍然不许亲近', () => {
  const life = familiarWith(8, 10, -0.3)
  const gate = gateFor(life, 'close', NOW)
  assert.equal(gate.ok, false)
  assert.ok(/还没什么好看法/.test(gate.reason))
})

test('什么都没发生的时候，不许跳级', () => {
  const life = familiarWith(9, 9, 0.6)
  const gate = gateFor(life, 'stranger', NOW)
  assert.equal(gate.ok, false)
  assert.ok(/一次只能走一档/.test(gate.reason))
})

/* ------------------------------------------------------------------ *
 * 情绪饱和：别钉在 1.00 下不来
 * ------------------------------------------------------------------ */

test('快到顶的时候，同一件好事不值钱了（饱和）', () => {
  /** 直接摆位置：一个在 0.5，一个在 0.9——免得被 baseline 和放大系数绕晕。 */
  const at = (pleasure) => {
    const base = birth()
    return { ...base, emotion: { ...base.emotion, now: { ...base.emotion.now, pleasure } } }
  }
  const low = applyFeel(at(0.5), { pleasure: 0.3, arousal: 0 }, TEMPER, NOW)
  const high = applyFeel(at(0.9), { pleasure: 0.3, arousal: 0 }, TEMPER, NOW)
  const gainLow = low.emotion.now.pleasure - 0.5
  const gainHigh = high.emotion.now.pleasure - 0.9
  assert.ok(gainHigh < gainLow * 0.7, `从高处再加同一件好事，涨得该更少（${gainHigh.toFixed(3)} vs ${gainLow.toFixed(3)}）`)
})


test('从顶上摔下来更疼（乐极生悲）', () => {
  /** 直接摆两个位置：一个平地上，一个在顶上——免得被 baseline 和放大系数绕晕。 */
  const at = (pleasure) => {
    const base = birth()
    return { ...base, emotion: { ...base.emotion, now: { ...base.emotion.now, pleasure } } }
  }
  const low = applyFeel(at(0.2), { pleasure: -0.3, arousal: 0 }, TEMPER, NOW)
  const top = applyFeel(at(0.95), { pleasure: -0.3, arousal: 0 }, TEMPER, NOW)
  const fallLow = 0.2 - low.emotion.now.pleasure
  const fallTop = 0.95 - top.emotion.now.pleasure
  assert.ok(fallTop > fallLow, `高处摔下来该更狠（${fallTop.toFixed(3)} vs ${fallLow.toFixed(3)}）`)
})

/* ------------------------------------------------------------------ *
 * 需求冲突：两头都在拉，但选哪边是她的
 * ------------------------------------------------------------------ */

const withDesires = (patch) => {
  const base = EMPTY_LIFE('daji', NOW)
  return { ...base, desires: { ...base.desires, ...patch } }
}

test('两头都过线，才算"被拉着"', () => {
  const both = conflictOf(withDesires({ fatigue: 0.8, intimacy: 0.8 }))
  assert.ok(both !== null, '乏和想被要同时高，就该是冲突')
  assert.equal(both.care.key, 'fatigue')
  assert.equal(both.reach.key, 'intimacy')
})

test('只有一头高，不算冲突（那只是"想要"）', () => {
  assert.equal(conflictOf(withDesires({ fatigue: 0.9, intimacy: 0.2 })), null)
  assert.equal(conflictOf(withDesires({ fatigue: 0.1, curiosity: 0.9 })), null)
})

test('两头都低，也不算', () => {
  assert.equal(conflictOf(withDesires({ fatigue: 0.3, intimacy: 0.3 })), null)
})

test('每一头取最强的那一个，不取第一个遇到的', () => {
  const both = conflictOf(withDesires({ hunger: 0.6, fatigue: 0.9, curiosity: 0.5, belonging: 0.85 }))
  assert.equal(both.care.key, 'fatigue')
  assert.equal(both.reach.key, 'belonging')
})

test('只陈述两头在拉，不指路（不能替她选）', () => {
  const text = conflictPrompt({
    care: { key: 'fatigue', value: 0.8 },
    reach: { key: 'intimacy', value: 0.8 },
  })
  assert.ok(text.includes('乏') && text.includes('想被人要'))
  assert.ok(!/应该|最好|建议|其实你|不如|当然/.test(text), '一旦出现指路的话，就是平台替她选了')
  assert.ok(text.includes('你怎么选都行'))
})

/* ------------------------------------------------------------------ *
 * 欠着的账：身体先付，后悔后到
 * ------------------------------------------------------------------ */

test('放下了就记一笔', () => {
  const life = addUnpaid(EMPTY_LIFE('daji', NOW), 'fatigue', NOW, 0.82)
  assert.equal(life.unpaid?.length, 1)
  assert.equal(life.unpaid[0].key, 'fatigue')
})

test('同一件只留最新一笔，最多三笔', () => {
  let life = EMPTY_LIFE('daji', NOW)
  life = addUnpaid(life, 'fatigue', NOW, 0.8)
  life = addUnpaid(life, 'fatigue', NOW + 1000, 0.9)
  assert.equal(life.unpaid?.length, 1, '同一件不该积累')
  life = addUnpaid(life, 'intimacy', NOW + 2000, 0.7)
  life = addUnpaid(life, 'curiosity', NOW + 3000, 0.7)
  life = addUnpaid(life, 'comfort', NOW + 4000, 0.7)
  assert.equal(life.unpaid?.length, 3, '最多三笔')
})

test('补上了才销账，补一点不算', () => {
  const base = withDesires({ hunger: 0.9 })
  const owe = addUnpaid(base, 'hunger', NOW, 0.9)
  const little = satisfy(owe, 'hunger', 0.1)
  assert.equal(little.unpaid?.length, 1, '补一点不能销账')
  const enough = satisfy(owe, 'hunger', 0.9)
  assert.equal(enough.unpaid?.length, 0, '真补上了才销账')
})

test('半小时内不念叨（刚放下就催债不是后悔，是唠叨）', () => {
  const life = addUnpaid(EMPTY_LIFE('daji', NOW), 'fatigue', NOW, 0.82)
  assert.equal(unpaidPrompt(life, NOW + 10 * 60_000), '', '十分钟不该提')
  const later = unpaidPrompt(life, NOW + 50 * 60_000)
  assert.ok(later.includes('还欠着') && later.includes('歇一会儿'), `该提了：${later}`)
})

test('只说欠着，不替她命名"后悔"', () => {
  const life = addUnpaid(EMPTY_LIFE('daji', NOW), 'belonging', NOW - 3600_000, 0.8)
  const text = unpaidPrompt(life, NOW)
  assert.ok(!/后悔|懊悔|应该/.test(text), `一旦出现"后悔"，就是平台替她定性了：${text}`)
  assert.ok(text.includes('怎么处置由你定'))
})

/* ------------------------------------------------------------------ *
 * 双系统：身上一股劲，心里一本账
 * ------------------------------------------------------------------ */

const bodyWith2 = (h, p = {}) => ({
  physiology: { arousal: 0.2, strength: 1, ...p },
  hormones: { oxytocin: 0.2, cortisol: 0.2, ...h },
})
const relationWith = (patch) => ({ stage: 'familiar', regard: 0, trust: 0, guard: '', ...patch })

test('身上想去、账上该退——这才是打架', () => {
  const clash = clashOf(bodyWith2({ oxytocin: 0.85, cortisol: 0.1 }, { arousal: 0.6 }), relationWith({ regard: -0.4, trust: -0.2, guard: '先上手再问' }))
  assert.equal(clash.fast, 'approach')
  assert.equal(clash.slow, 'avoid')
  assert.equal(clash.clash, true)
})

test('身上想退、账上可以近——也是打架（身体先怕了）', () => {
  const clash = clashOf(bodyWith2({ oxytocin: 0.05, cortisol: 0.8 }, { strength: 0.5 }), relationWith({ regard: 0.4, trust: 0.3 }))
  assert.equal(clash.fast, 'avoid')
  assert.equal(clash.slow, 'approach')
  assert.equal(clash.clash, true)
})

test('两边方向一致就不叫打架（那就没什么好纠结的）', () => {
  const near = clashOf(bodyWith2({ oxytocin: 0.9 }), relationWith({ regard: 0.5, trust: 0.4 }))
  assert.equal(near.clash, false)
  const back = clashOf(bodyWith2({ cortisol: 0.9 }, { strength: 0.4 }), relationWith({ regard: -0.5, trust: -0.3 }))
  assert.equal(back.clash, false)
})

test('只摆两股劲，不指定谁赢（不写"其实你想"也不写"理智点"）', () => {
  const clash = clashOf(bodyWith2({ oxytocin: 0.85 }, { arousal: 0.6 }), relationWith({ regard: -0.4, trust: -0.2, guard: '先上手再问' }))
  const text = clashPrompt(clash)
  assert.ok(text.includes('身上想往他那边去'))
  assert.ok(text.includes('账'))
  assert.ok(!/应该|最好|理智|其实你|听身体|别信/.test(text), `不能指路：${text}`)
  assert.ok(text.includes('你自己说了算'))
})

test('不打架的时候一个字都不写', () => {
  assert.equal(clashPrompt(clashOf(bodyWith2({}), relationWith({}))), '')
})

test('账本看的是她记下的，不是"客观事实"（新近的 guard 会影响判定）', () => {
  const body = bodyWith2({ oxytocin: 0.85 }, { arousal: 0.6 })
  const noGuard = clashOf(body, relationWith({ regard: 0, trust: 0 }))
  const guarded = clashOf(body, relationWith({
    regard: 0, trust: 0, guard: '他总是先上手', guardAt: Date.now() - 2 * 86_400_000,
  }))
  assert.ok(guarded.slowWhy.includes('防着他'), '有防备就该说出来')
  assert.ok(!noGuard.slowWhy.includes('防着他'))
})

/**
 * **账会淡，不是一句旧话永久否决身体。**
 *
 * 2026-11-24 复盘时加的：`guard` 原来没有时间，妲己那句"他拿乖字来按我"
 * 挂了不知道多少天，每轮都判"账上要退"，一天几十次"两股劲打架"，
 * 她就成了一會兒亲一会儿推。现在 7 天内满权重、30 天归零。
 */
test('旧账会淡：一个月前的 guard 不再左右判定', () => {
  const body = bodyWith2({ oxytocin: 0.85 }, { arousal: 0.6 })
  const fresh = clashOf(body, relationWith({
    regard: 0, trust: 0, guard: '他总是先上手', guardAt: Date.now() - 2 * 86_400_000,
  }))
  const stale = clashOf(body, relationWith({
    regard: 0, trust: 0, guard: '他总是先上手', guardAt: Date.now() - 40 * 86_400_000,
  }))
  assert.equal(fresh.slow, 'avoid', '两天前的账还该算')
  assert.notEqual(stale.slow, 'avoid', '四十天前的账不该还压着她')
})

test('没有时间戳的老账，按旧账算（不能永久否决身体）', () => {
  const body = bodyWith2({ oxytocin: 0.85 }, { arousal: 0.6 })
  const legacy = clashOf(body, relationWith({ regard: 0, trust: 0, guard: '他总是先上手' }))
  assert.notEqual(legacy.slow, 'avoid')
  assert.ok(legacy.slowWhy.includes('那件事还在'), '原文要留着：她记得，只是不再天天拿它压人')
})

/* ------------------------------------------------------------------ *
 * 收回去的话：只认她自己说出口的
 * ------------------------------------------------------------------ */

test('她自己说收话，才算收话', () => {
  assert.equal(swallowOf('算了。你这种人，也就图个新鲜。'), '算了')
  assert.equal(swallowOf('不提了。'), '不提了')
  assert.equal(swallowOf('当我没问。'), '当我没问')
})

test('正常把话说完，不算收话（不然就成了拿词表判内心）', () => {
  assert.equal(swallowOf('茶凉了，我再给你换一盏。'), null)
  assert.equal(swallowOf('你问这个，是要关窗，还是舍不得关。'), null)
})

test('她说"没什么"，记的是这四个字，不是"她心里有事"', () => {
  const hit = swallowOf('没什么。（低头把茶盏挪了挪）')
  assert.equal(hit, '没什么', '只记她自己说的词，不加任何推断')
})

/* ------------------------------------------------------------------ *
 * 半夜那一场暴露的三处
 * ------------------------------------------------------------------ */

test('单轮情绪不许一步跳太远（从 0.36 一步冲到 0.96 是假的）', () => {
  const base = birth()
  const hot = { ...base, emotion: { ...base.emotion, now: { ...base.emotion.now, pleasure: 0.36 } } }
  const after = applyFeel(hot, { pleasure: 0.5, arousal: 0.3, dominance: 0.2 }, TEMPER, NOW)
  const jump = after.emotion.now.pleasure - 0.36
  assert.ok(jump <= 0.31, `一步最多 0.3，实际 ${jump.toFixed(2)}`)
})

test('困了就该睡，不等他闭嘴（说着话也会睡过去）', () => {
  const base = birth()
  const talked = withRelation(base, OWNER, { ...relationOf(base, OWNER), lastTalkAt: NOW - 60_000 })
  const tired = { ...talked, desires: { ...talked.desires, fatigue: 0.6 } }
  /**
   * 这条断言原来是反的（`toggle === null`，理由是"人在说话就别让她睡"）。
   *
   * 2026-11-26 13:28 老板："睡眠应该跟我们真实世界一个时区。"
   * 查下去才发现那条豁免意味着**他只要一直坐着说话，她永远不会睡**——
   * 她真的从凌晨熬到正午 13:12，疲劳爆到 0.85 才昏睡，在下午一点上床。
   *
   * 真人不是这样：困到一定程度，说着话也会睡过去。被叫醒是另一件事（`wakeByCall`）。
   */
  assert.equal(sleepVerdict(tired, 23, NOW).toggle, 'sleep', '夜里累过 0.45，他说不说不影响')
  assert.equal(sleepVerdict(tired, 13, NOW).toggle, null, '白天同样的累，不该上床')
})

/* ------------------------------------------------------------------ *
 * 降档不该被"一次一档"挡住
 * ------------------------------------------------------------------ */

test('她要把气摆到明面上，任何时候都行（friction 不是"退一级"）', () => {
  const life = familiarWith(1, 0, 0.5)
  const gate = gateFor(life, 'friction', NOW)
  assert.equal(gate.ok, true, `降档被拒了：${gate.reason}`)
  assert.ok(/摆到明面上/.test(gate.reason))
})

test('已经在冲突里就不重复降', () => {
  const base = EMPTY_LIFE('daji', NOW)
  const inFriction = withRelation(base, OWNER, { ...relationOf(base, OWNER), stage: 'friction' })
  assert.equal(gateFor(inFriction, 'friction', NOW).ok, false)
})

test('从冲突里回"熟"也不需要攒段数（把话说开了就回来了）', () => {
  const base = EMPTY_LIFE('daji', NOW)
  const inFriction = withRelation(base, OWNER, { ...relationOf(base, OWNER), stage: 'friction', evidence: 1 })
  assert.equal(gateFor(inFriction, 'familiar', NOW).ok, true)
})
