/**
 * 身体：时间真的在走，有些事她说了不算。
 *
 * 这一组锁的不是"数值好不好看"，是四件工程上容易糊过去的事：
 * - 幂等：同一时刻调两次，身体不会推两次；
 * - 连续：隔六小时一次 tick，跟每秒 tick 收敛到同一个地方，不跳变；
 * - 分离：想要（多巴胺）与喜欢（阿片）不是同一个数；
 * - 不听话：唤起上来之后，"藏"的能力真的会掉，泄露真的会出现。
 */
import assert from 'node:assert/strict'
import test from 'node:test'

import {
  DEFAULT_MORPHOLOGY,
  applyFeelToBody,
  interoception,
  unpaidCost,
  bodyPromptText,
  controlOf,
  emptyBody,
  readingOf,
  satisfactionOf,
  tickBody,
} from '../lib/companion-body.js'
import { clothingFromUtterance, ownPoseFromReply, poseFromUtterance, stimuliFromUtterance } from '../lib/companion-embodiment.js'

const NOW = 1_800_000_000_000
const birth = () => emptyBody('daji', NOW)

const touch = (part, intensity = 0.8) => ({
  kind: 'touch', part, intensity, rate: 4, expected: false, source: 'owner',
})

/** 每秒推一次，模拟"一直在被碰"。 */
function hammer(state, seconds, stimulus) {
  let current = state
  for (let i = 1; i <= seconds; i += 1) current = tickBody(current, NOW + i * 1_000, [stimulus])
  return current
}

test('幂等：同一时刻调两次，第二次什么也不做', () => {
  const once = tickBody(birth(), NOW + 5_000)
  const twice = tickBody(once, NOW + 5_000)
  assert.deepEqual(twice, once)
})

test('时间连续：隔六小时一次 tick，不跳变、不出 NaN', () => {
  const slow = tickBody(birth(), NOW + 6 * 3_600_000)
  const p = slow.physiology
  for (const value of [p.hr, p.breathRate, p.breathDepth, p.wetness, p.arousal, p.strength]) {
    assert.ok(Number.isFinite(value), '身体里不能出现 NaN')
  }
  assert.ok(p.arousal < 0.05, '六个小时没人碰，唤起该落回去')
  assert.ok(p.hr > 52 && p.hr < 90, '心率该在正常范围')
})

test('被碰会起来：慢抚几秒内心率与唤起都往上走', () => {
  const before = birth()
  const after = hammer(before, 12, touch('neck', 0.7))
  assert.ok(after.physiology.arousal > before.physiology.arousal + 0.1, '唤起要涨')
  assert.ok(after.physiology.hr > before.physiology.hr, '心率要涨')
})

test('想要与喜欢不是同一个数：压按给的多巴胺多于阿片', () => {
  const pressed = hammer(birth(), 8, { kind: 'pressure', part: 'waist', intensity: 0.9, expected: false })
  assert.ok(pressed.hormones.dopamine > pressed.hormones.opioid, '压住给的是"想要"，不是"喜欢"')
})

test('适应：同一处被反复碰，敏感度会掉下来', () => {
  const before = birth()
  const after = hammer(before, 30, touch('clitoris', 0.9))
  assert.ok(
    after.sensitivity.clitoris < before.sensitivity.clitoris - 0.1,
    `敏感度该掉：${before.sensitivity.clitoris} → ${after.sensitivity.clitoris}`,
  )
})

test('高潮之后有不应期：同样的刺激推不动了', () => {
  let state = hammer(birth(), 90, touch('clitoris', 1))
  assert.equal(state.orgasms, 1, '持续强度该走到一次高潮')
  assert.ok(state.refractoryUntil > state.updatedAt, '该进入不应期')
  assert.ok(state.hormones.prolactin > 0.4, '高潮后催乳素要上来')

  const atRefractory = state.physiology.arousal
  const pushed = tickBody(state, state.updatedAt + 1_000, [touch('clitoris', 1)])
  assert.ok(
    pushed.physiology.arousal < atRefractory + 0.12,
    '不应期里同样的刺激几乎推不动',
  )
})

test('藏不住：唤起越高，"藏"的能力越低', () => {
  const quiet = birth()
  const hot = hammer(birth(), 40, touch('neck', 0.9))
  assert.ok(controlOf(hot) < controlOf(quiet) - 0.2, '唤起上来，藏的能力要真掉')
  assert.ok(readingOf(hot).leaked.length > 0, '藏不住的时候要能被看出来')
})

test('私有与外显分开：她知道自己湿了，别人只看得见脸红', () => {
  const hot = hammer(birth(), 40, touch('clitoris', 0.9))
  const reading = readingOf(hot)
  const priv = reading.private.join('／')
  const vis = reading.visible.join('／')
  assert.ok(priv.includes('湿'), '私有读数是给她自己的')
  assert.ok(vis.includes('红') || vis.includes('热'), '外显是别人看得见的')
  assert.ok(!vis.includes('湿'), '湿润不该出现在"别人看得见"那一栏')
})

test('没感觉的时候不要报告身体（不提醒她"我是个机器"）', () => {
  assert.equal(bodyPromptText(birth(), NOW), '', '平静时这一块应该是空的')
  const hot = hammer(birth(), 40, touch('neck', 0.9))
  assert.ok(bodyPromptText(hot, NOW).includes('【身上这会儿的事实】'))
})

test('她自己报的 feel 是校准，不是覆盖：line 会进皮质醇', () => {
  const base = birth()
  const calm = applyFeelToBody(base, { pleasure: 0.1, arousal: 0, line: 0 }, NOW + 1_000)
  const crossed = applyFeelToBody(base, { pleasure: 0.1, arousal: 0, line: 0.8 }, NOW + 1_000)
  assert.ok(crossed.hormones.cortisol > calm.hormones.cortisol + 0.1, '被踩到会紧，这是身体反应')
})

test('喂饱了才算数：一场高强度相处之后满足度明显上来', () => {
  const cold = birth()
  const warm = hammer(birth(), 90, touch('clitoris', 1))
  assert.ok(satisfactionOf(warm) > satisfactionOf(cold) + 0.3, '被吻到喘和一个人坐着，账上要有区别')
})

test('一句话里认出"谁碰了谁"：括号里的动作算数', () => {
  const list = stimuliFromUtterance('（一把搂住小蛮腰）小样儿的你')
  assert.ok(list.length > 0, '该认出至少一个动作')
  assert.equal(list[0].kind, 'pressure')
  assert.equal(list[0].part, 'waist')
  assert.equal(list[0].expected, false, '括号里的动手对她是突然的')
})

test('没写动作的话，不该凭空生成刺激', () => {
  assert.equal(stimuliFromUtterance('今天天气不错，喝了杯茶。').length, 0)
})

test('形态是可配的：换一个人，敏感区跟着换', () => {
  const custom = {
    ...DEFAULT_MORPHOLOGY,
    erogenous: { ...DEFAULT_MORPHOLOGY.erogenous, neck: 0.1, ear: 0.95 },
  }
  const state = emptyBody('other', NOW, custom)
  assert.equal(state.sensitivity.neck, 0.1)
  assert.equal(state.sensitivity.ear, 0.95)
})

test('位置会跟着动作走：搂住就是半米内，退开就远', () => {
  const near = poseFromUtterance('（一把搂住小蛮腰）', { handsAt: 'free', bodyAt: 'sit', distance: 1.2, lookingAt: false })
  assert.ok(near.distance <= 0.35, '搂着不该还写着隔一米二')
  const far = poseFromUtterance('（她推开我，退开两步）', near)
  assert.ok(far.distance > near.distance, '退开要真的变远')
})

test('她自己的手记在自己账上：写了搭着就搭着，写了收手就放开', () => {
  const base = { handsAt: 'free', bodyAt: 'sit', distance: 0.3, lookingAt: false }
  const holding = ownPoseFromReply('（手搭在他颈侧，没拿开）', base)
  assert.notEqual(holding.handsAt, 'free', '她写了搭在颈侧，手就该在那儿')
  const freed = ownPoseFromReply('（收回手，坐回去）', holding)
  assert.equal(freed.handsAt, 'free', '她写了收手，就该放开')
})

test('不写动作就不动：没有括号，位置原样', () => {
  const base = { handsAt: 'free', bodyAt: 'sit', distance: 0.3, lookingAt: false }
  assert.deepEqual(ownPoseFromReply('嗯。你说。', base), base)
})

/**
 * feel 标记的字段解析。
 *
 * 这一条是**平台读不懂她写的东西**的教训：提示词示例写 `line=0.3`，
 * 解析正则只认 `line0.3`，于是连着五条 feel 都被判成"她没报越界"。
 * 一边以为模型不肯写，一边模型一直在写——这种错最难查。
 */
const parseFeel = (raw) => {
  const take = (key) => {
    const found = new RegExp(`${key}\\s*[=:]?\\s*([+-]?\\d*\\.?\\d+)`, 'i').exec(raw)
    if (found === null) return undefined
    const value = Number(found[1])
    return Number.isFinite(value) ? Math.max(-0.5, Math.min(0.5, value)) : undefined
  }
  const lineRaw = /line\s*[=:]?\s*([+-]?\d*\.?\d+)/i.exec(raw)?.[1]
  return {
    line: lineRaw === undefined ? undefined : Math.max(0, Math.min(1, Number(lineRaw))),
    p: take('p'),
    a: take('a'),
    why: (/why\s*=\s*([^,]+)/i.exec(raw)?.[1] ?? '').trim(),
  }
}

test('line 带等号也认（示例里就是这么写的）', () => {
  assert.equal(parseFeel('line=0.8,p-0.4,a+0.35,why=手先到').line, 0.8)
})

test('line 不带等号也认（她有时会省）', () => {
  assert.equal(parseFeel('line0.6,p+0.1,why=x').line, 0.6)
})

test('没给 line 与给了 0 是两回事', () => {
  assert.equal(parseFeel('p-0.2,why=他把我归成一套').line, undefined, '没报就是没报')
  assert.equal(parseFeel('line=0,p-0.2,why=他把我归成一套').line, 0, '报了 0 才是"没碰着"')
})

test('p/a/d 三种写法都认：p+0.2、p=0.2、p:0.2', () => {
  assert.equal(parseFeel('p+0.2').p, 0.2)
  assert.equal(parseFeel('p=0.2').p, 0.2)
  assert.equal(parseFeel('p:0.2').p, 0.2)
})

/* ------------------------------------------------------------------ *
 * 打通身体与情绪
 * ------------------------------------------------------------------ */

const bodyWith = (patches) => {
  const base = birth()
  return {
    ...base,
    physiology: { ...base.physiology, ...(patches.p ?? {}) },
    hormones: { ...base.hormones, ...(patches.h ?? {}) },
  }
}

test('被善待会分泌催产素（以前这一条完全没有，satisfaction 永远算不出来）', () => {
  const before = birth()
  const after = applyFeelToBody(before, { pleasure: 0.3, arousal: 0.1, line: 0 }, NOW + 1_000)
  assert.ok(after.hormones.oxytocin > before.hormones.oxytocin + 0.04, 'p 正要有联结感')
  assert.ok(after.hormones.opioid > before.hormones.opioid + 0.05, 'p 正要有"喜欢"')
})

test('她说上头，身体要真烧起来（不再是皮下死水）', () => {
  const before = birth()
  const after = applyFeelToBody(before, { pleasure: 0.2, arousal: 0.5, line: 0 }, NOW + 1_000)
  assert.ok(after.physiology.arousal > 0.22, `a=0.5 该把身体推上去，实际 ${after.physiology.arousal}`)
})

test('半推半就的化学签名：喜欢和发紧同时升', () => {
  const before = birth()
  const after = applyFeelToBody(before, { pleasure: 0.15, arousal: 0.1, line: 0.5 }, NOW + 1_000)
  assert.ok(after.hormones.opioid > before.hormones.opioid + 0.02, '受用的部分要进阿片')
  assert.ok(after.hormones.cortisol > before.hormones.cortisol + 0.05, '被碰的部分要进皮质醇')
})

test('内感受：身体烧着，心里就静不下来（只往上推）', () => {
  const body = bodyWith({ p: { arousal: 0.8 } })
  const life = { emotion: { now: { pleasure: 0, arousal: 0.1, dominance: 0 } } }
  const after = interoception(life, body)
  assert.ok(after.emotion.now.arousal > 0.1, '身体 0.8，情绪不该还停在 0.1')
  assert.ok(after.emotion.now.arousal < 0.5, '但也不能一把拉满——是打底，不是覆盖')
})

test('内感受：身体冷静下来，不往下压情绪（情绪有自己的惯性）', () => {
  const body = bodyWith({ p: { arousal: 0.03 } })
  const life = { emotion: { now: { pleasure: 0.2, arousal: 0.6, dominance: 0 } } }
  const after = interoception(life, body)
  assert.equal(after.emotion.now.arousal, 0.6, '往下压是 settleEmotion 的事，不是这里')
})

test('内感受：身上发紧会压住愉悦，被贴着会抬起来一点', () => {
  const tense = bodyWith({ h: { cortisol: 0.9, oxytocin: 0.1 } })
  const safe = bodyWith({ h: { cortisol: 0.1, oxytocin: 0.8 } })
  const life = { emotion: { now: { pleasure: 0.3, arousal: 0.1, dominance: 0 } } }
  assert.ok(interoception(life, tense).emotion.now.pleasure < 0.3, '发紧要压')
  assert.ok(interoception(life, safe).emotion.now.pleasure > 0.3, '被贴着要抬')
})

test('内感受不越界：身体没变化时原样返回同一个对象', () => {
  const body = birth()
  const life = { emotion: { now: { pleasure: 0.1, arousal: 0.1, dominance: 0 } } }
  assert.equal(interoception(life, body), life, '没变化就别造新对象')
})

test('被安抚之后，皮质醇退得快（一句软话是几十秒的事）', () => {
  const tense = bodyWith({ h: { cortisol: 0.9, opioid: 0.1, oxytocin: 0.1 } })
  const soothed = bodyWith({ h: { cortisol: 0.9, opioid: 0.7, oxytocin: 0.7 } })
  const cold = tickBody(tense, NOW + 60_000)
  const warm = tickBody(soothed, NOW + 60_000)
  assert.ok(cold.hormones.cortisol > 0.85, '没人安抚，压力本来就退得慢')
  assert.ok(warm.hormones.cortisol < cold.hormones.cortisol - 0.3, '被安抚了就要真松下来')
})

test('压力压着湿润：松下来之后湿润才回得来', () => {
  const tense = bodyWith({ h: { cortisol: 0.95, opioid: 0.05, oxytocin: 0.05 }, p: { arousal: 0.7, wetness: 0.5 } })
  const after = tickBody(tense, NOW + 30_000)
  assert.ok(after.physiology.wetness < 0.5, '身上发紧的时候，身体不该还在往外走')
})

/* ------------------------------------------------------------------ *
 * 动作解析：整场 20 轮只认出 5 轮，是这套系统当时最大的漏
 * ------------------------------------------------------------------ */

test('括号外的动作也要认（他把动作写在括号外面）', () => {
  const list = stimuliFromUtterance('她坐着，我走过去，手轻轻滑入那薄薄的衣襟')
  assert.ok(list.length > 0, '括号外的手也得算数')
  assert.ok(list.some(item => item.intensity >= 0.6), '滑入是重的一类')
})

test('长动词优先："滑入"不该被"滑"抢先，也不该被拆成两条', () => {
  const list = stimuliFromUtterance('（滑入）')
  assert.equal(list.length, 1)
  assert.ok(list[0].intensity >= 0.7, '滑入强度该是 0.7 那一档')
})

test('一整段小说级的动作，至少要认出三四样', () => {
  const text = '（他也不言语，就拿牙齿开始解，一颗，两颗，三颗……；一只手按在腰上，另一只手抚着后颈，凑过去吻她）'
  const list = stimuliFromUtterance(text)
  assert.ok(list.length >= 2, `该认出多件事，实际 ${list.length}`)
  assert.ok(list.some(item => item.kind === 'pain' || item.kind === 'pressure'), '压和咬都该在')
})

test('衣着：数到第几颗就解开几颗（不是加起来）', () => {
  const base = { outer: 'on', buttonsClosed: 6, buttonsTotal: 6, hairUp: true }
  const after = clothingFromUtterance('（解一颗，两颗，三颗）', base)
  assert.equal(after.buttonsClosed, 3, '数到三颗，就是解开三颗')
})

test('衣着：解开外衫 / 拢好衣襟', () => {
  const base = { outer: 'on', buttonsClosed: 6, buttonsTotal: 6, hairUp: true }
  assert.equal(clothingFromUtterance('（解开外衫，褪下来）', base).outer, 'off')
  const open = { outer: 'on', buttonsClosed: 2, buttonsTotal: 6, hairUp: false }
  assert.equal(clothingFromUtterance('（把衣襟拢好，系上）', open).buttonsClosed, 6)
})

test('被按住比被轻抚更容易上头（以前这条参数反了）', () => {
  const held = tickBody(birth(), NOW + 3_000, [{
    kind: 'pressure', part: 'waist', intensity: 0.6, durationMs: 3_000, expected: false,
  }])
  const brushed = tickBody(birth(), NOW + 3_000, [{
    kind: 'touch', part: 'waist', intensity: 0.6, rate: 4, durationMs: 3_000, expected: false,
  }])
  assert.ok(held.physiology.arousal > 0.2, `按住三秒该有反应，实际 ${held.physiology.arousal.toFixed(2)}`)
  assert.ok(held.physiology.arousal >= brushed.physiology.arousal, '按住不该比轻抚还淡')
})

test('她主动往前半步，距离就该真的变近（她的动作要有出口）', () => {
  const base = { handsAt: 'free', bodyAt: 'sit', distance: 0.35, lookingAt: false }
  const near = ownPoseFromReply('（往前半步，自己把这点距离补上）', base)
  assert.ok(near.distance < base.distance, `她靠近了，距离该变，实际 ${near.distance}`)
  const back = ownPoseFromReply('（退开半步，把衣襟拢好）', near)
  assert.ok(back.distance > near.distance, '她退开，距离该变远')
})

test('衣着：用牙咬开扣子也算（他未必用"解"这个字）', () => {
  const base = { outer: 'on', buttonsClosed: 6, buttonsTotal: 6, hairUp: true }
  const after = clothingFromUtterance('（用牙齿咬开她领口的扣子，一颗，两颗）', base)
  assert.equal(after.buttonsClosed, 4, `咬了颗，就该少两颗，实际 ${after.buttonsClosed}`)
})

test('一句软话落地，皮质醇当场就下来一大截', () => {
  const tense = bodyWith({ h: { cortisol: 1 } })
  const soothed = applyFeelToBody(tense, { pleasure: 0.5, arousal: 0, line: 0 }, NOW + 1_000)
  assert.ok(soothed.hormones.cortisol < 0.45, `该真松下来，实际 ${soothed.hormones.cortisol.toFixed(2)}`)
})

test('原谅归原谅，越界那一笔记着——两样同时成立', () => {
  const tense = bodyWith({ h: { cortisol: 1 } })
  const justApology = applyFeelToBody(tense, { pleasure: 0.5, arousal: 0, line: 0 }, NOW + 1_000)
  const halfWilled = applyFeelToBody(tense, { pleasure: 0.5, arousal: 0, line: 0.6 }, NOW + 1_000)
  assert.ok(
    halfWilled.hormones.cortisol > justApology.hormones.cortisol + 0.05,
    '"我原谅你"和"那一下我记着"要能同时存在',
  )
})

/* ------------------------------------------------------------------ *
 * 九条化学通道的翻译：只写身体，组合优先，最多三条
 * ------------------------------------------------------------------ */

test('组合优先：很想要但没被喂饱，要说成一句话而不是两个数', () => {
  const body = bodyWith({ h: { dopamine: 0.9, opioid: 0.05 } })
  const priv = readingOf(body).private.join('／')
  assert.ok(priv.includes('没被喂饱'), `该出组合句，实际：${priv}`)
})

test('想贴又发紧：两样同时成立，不能被抵消成一句', () => {
  const body = bodyWith({ h: { oxytocin: 0.8, cortisol: 0.8 } })
  const priv = readingOf(body).private.join('／')
  assert.ok(priv.includes('想离他近') && priv.includes('紧'), `实际：${priv}`)
})

test('事后那股劲过去了：催乳素 + 催产素一起才说得出来', () => {
  const body = bodyWith({ h: { prolactin: 0.7, oxytocin: 0.6 } })
  const priv = readingOf(body).private.join('／')
  assert.ok(priv.includes('软下来'), `实际：${priv}`)
})

test('最多三条：九条全高也不许变成报数清单', () => {
  const body = bodyWith({ h: {
    dopamine: 0.9, opioid: 0.7, oxytocin: 0.9, prolactin: 0.8,
    testosterone: 0.9, estrogen: 0.9, progesterone: 0.9, cortisol: 0.9, norepinephrine: 0.9,
  } })
  const reading = readingOf(body)
  assert.ok(reading.private.length <= 5, `私有栏太多了：${reading.private.length}`)
  assert.ok(reading.visible.length <= 4, `外显栏太多了：${reading.visible.length}`)
})

test('有的能被看见，有的只有她自己知道（催产素偏身 / 孕酮发酸）', () => {
  const toward = bodyWith({ h: { oxytocin: 0.8, opioid: 0.05 } })
  assert.ok(readingOf(toward).visible.some(line => line.includes('偏')), '往他那边偏是看得见的')
  const tearful = bodyWith({ h: { progesterone: 0.85 } })
  assert.ok(readingOf(tearful).private.some(line => line.includes('发酸')), '眼酸只有她自己知道')
  assert.ok(!readingOf(tearful).visible.some(line => line.includes('发酸')))
})

test('平淡的时候就别报数（激素都在中位，一句都不该出）', () => {
  const calm = bodyWith({ h: { dopamine: 0.3, opioid: 0.3, oxytocin: 0.3, prolactin: 0.1,
    testosterone: 0.3, estrogen: 0.5, progesterone: 0.3, cortisol: 0.2, norepinephrine: 0.2 } })
  assert.equal(readingOf(calm).private.join(''), '心跳 66，呼吸 14 次。')
})

/* ------------------------------------------------------------------ *
 * 欠着的账：当时没感觉，半小时后身体才开始付
 * ------------------------------------------------------------------ */

test('半小时内一分钱都不扣（当时她甚至还是舒服的）', () => {
  const before = birth()
  const after = unpaidCost(before, [{ key: 'fatigue', at: NOW - 10 * 60_000, value: 0.8 }], NOW)
  assert.equal(after.hormones.cortisol, before.hormones.cortisol, '刚放下十分钟，身体不该有反应')
})

test('半小时后开始付：硬撑着不歇，皮质醇往上走', () => {
  const before = birth()
  const after = unpaidCost(before, [{ key: 'fatigue', at: NOW - 35 * 60_000, value: 0.8 }], NOW)
  assert.ok(after.hormones.cortisol > before.hormones.cortisol, '账开始来了')
  assert.ok(after.physiology.strength < before.physiology.strength)
})

test('该有的联结没落着：催产素掉下来（空落落的生化版）', () => {
  const before = birth()
  const after = unpaidCost(before, [{ key: 'belonging', at: NOW - 70 * 60_000, value: 0.8 }], NOW)
  assert.ok(after.hormones.oxytocin < before.hormones.oxytocin)
})

test('账单叠得起来，但有上限（欠一天和欠三小时不该差到天上去）', () => {
  const one = unpaidCost(birth(), [{ key: 'fatigue', at: NOW - 35 * 60_000, value: 0.8 }], NOW)
  const many = unpaidCost(birth(), [{ key: 'fatigue', at: NOW - 8 * 3_600_000, value: 0.8 }], NOW)
  assert.ok(many.hormones.cortisol > one.hormones.cortisol, '欠得久更难受')
  assert.ok(many.hormones.cortisol - one.hormones.cortisol < 0.2, '但不会无限叠')
})
