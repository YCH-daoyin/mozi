/**
 * 屋里那五样东西：余量会少，少了就做不成。
 *
 * 这组测试守的不是"函数返回什么"，是三件在生活里会要命的事：
 *
 * 一、**不许白拿**。缸空了就舀不出水，米袋瘪了就做不成饭。
 *    缺料时不能说"操作失败"，得说清缺的是哪一样——她伸手的时候只会先发现一样。
 * 二、**不许白亏**。水不够洗澡，就不能先把柴烧了。扣了柴又说洗不成，等于骗。
 * 三、**不许报数**。余量不进提示词。满着的时候不提（人不惦记满缸），
 *    快见底的时候才说一句"你心里有数"；真要知道确切多少，得自己掀开看。
 */
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { EMPTY_LIFE, urgePrompt } from '../lib/companion-life.js'
import {
  HOME_FULL,
  doAtHome,
  homePrompt,
  possibleAtHome,
  readHome,
  seedHome,
  writeHome,
} from '../lib/companion-home.js'

const NOW = new Date('2026-11-25T16:00:00+08:00').getTime()

const full = (over = {}) => ({ ...seedHome(NOW), water: 30, rice: 12, firewood: 12, waste: 0, ...over })

test('搬进来不是样样齐全：半缸水、几碗米、几把柴', () => {
  const stock = seedHome(NOW)
  assert.ok(stock.water < HOME_FULL.water)
  assert.ok(stock.rice < HOME_FULL.rice)
  assert.ok(stock.firewood < HOME_FULL.firewood)
  assert.equal(stock.waste, 0)
})

test('喝一口水：缸里少一瓢，抵掉的是渴', () => {
  const before = full({ water: 10 })
  const result = doAtHome(before, 'drink', NOW)
  assert.equal(result.ok, true)
  assert.equal(result.stock.water, 9)
  assert.deepEqual(result.eases, ['thirst'])
})

test('缸空了舀不出水，而且说的是"刮不出"不是"失败"', () => {
  const result = doAtHome(full({ water: 0 }), 'drink', NOW)
  assert.equal(result.ok, false)
  assert.match(result.line, /刮不出水/)
  assert.deepEqual(result.eases, [])
})

test('做饭要米、水、柴三样齐：缺米就只提米', () => {
  const result = doAtHome(full({ rice: 0, water: 0, firewood: 0 }), 'cook', NOW)
  assert.equal(result.ok, false)
  assert.match(result.line, /米袋/)
  assert.doesNotMatch(result.line, /柴/)
})

test('做一顿饭：米一水二柴一，抵饿和松快', () => {
  const result = doAtHome(full({ rice: 5, water: 5, firewood: 5 }), 'cook', NOW)
  assert.equal(result.ok, true)
  assert.equal(result.stock.rice, 4)
  assert.equal(result.stock.water, 3)
  assert.equal(result.stock.firewood, 4)
  assert.deepEqual(result.eases, ['hunger', 'comfort'])
})

test('水不够洗澡：柴一根都不许动（先烧柴再说洗不成是骗人）', () => {
  const before = full({ water: 3, firewood: 6 })
  const result = doAtHome(before, 'bathe', NOW)
  assert.equal(result.ok, false)
  assert.equal(result.stock.firewood, 6)
  assert.equal(result.stock.water, 3)
})

test('解手攒在桶里，满了会漫；没攒够不倒（拎出去倒不值当）', () => {
  const one = doAtHome(full(), 'pee', NOW)
  assert.equal(one.ok, true)
  assert.ok(one.stock.waste > 0)
  const early = doAtHome(one.stock, 'empty', NOW)
  assert.equal(early.ok, false)
  let stock = full()
  for (let i = 0; i < 12; i += 1) stock = doAtHome(stock, 'pee', NOW).stock
  assert.equal(stock.waste, 1)
  const later = doAtHome(stock, 'empty', NOW)
  assert.equal(later.ok, true)
  assert.equal(later.stock.waste, 0)
})

/**
 * **屋里有什么，一样不落地摆出来（2026-11-28 12:52）。**
 *
 * 老板："你就告诉她，屋里有什么什么，然后她可以用这些上手之物来解决生活问题……
 * 她自然就会安排了啊。"
 *
 * 原来只报缺的，够了给一句"都在这儿，盖着"——她不知道灶上有没有那口锅，
 * 于是自己编（"米下了锅，火没上来"）。
 */
test('屋里九样全报，每样带名字', () => {
  const rich = homePrompt(full({ tidiness: 1, windowPaper: 1 }))
  for (const name of ['水缸', '米袋', '柴垛', '炭筐', '灯油', '灶上']) {
    assert.match(rich, new RegExp(name), `少了「${name}」——她没法安排`)
  }
  /** 不报读数：人不会念着"缸里还有 17 瓢"。 */
  assert.doesNotMatch(rich, /\d+\s*(瓢|碗|把)/)
  /**
   * 屋子脏了、窗破了才说——那是"她没管过"的样子。
   */
  const worn = homePrompt(full({ tidiness: 0.2, windowPaper: 0.3 }))
  assert.match(worn, /灰/)
  assert.match(worn, /破/)
})

test('掀开看才给数（peek 是唯一的知情途径）', () => {
  const peeked = doAtHome(full({ water: 3, rice: 1 }), 'peek', NOW)
  assert.equal(peeked.ok, true)
  assert.match(peeked.line, /水缸/)
  assert.match(peeked.line, /米袋/)
  assert.match(peeked.line, /见底/)
})

test('此刻做得了什么：缺料的干脆不出现（不是菜单，是手边的事实）', () => {
  const thin = possibleAtHome(full({ water: 2, rice: 0, firewood: 0 }))
  assert.deepEqual(thin, ['舀水喝'])
  const enough = possibleAtHome(full())
  assert.ok(enough.includes('做饭'))
  assert.ok(enough.includes('烧水洗澡'))
})

test('余量落盘再读回来，一点也不许漂', async () => {
  const root = await mkdtemp(join(tmpdir(), 'home-'))
  try {
    const stock = { ...full(), water: 7, rice: 2, firewood: 3, waste: 0.42 }
    await writeHome(root, '王语嫣', stock)
    const back = await readHome(root, '王语嫣', NOW)
    assert.equal(back.water, 7)
    assert.equal(back.rice, 2)
    assert.equal(back.firewood, 3)
    assert.equal(back.waste.toFixed(2), '0.42')
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('文件坏了就当没记过——退回"搬进来那天"，不许崩', async () => {
  const root = await mkdtemp(join(tmpdir(), 'home-'))
  try {
    await mkdir(join(root, '王语嫣'), { recursive: true })
    await writeFile(join(root, '王语嫣', 'home.json'), '{ 这不是 json', 'utf8')
    const back = await readHome(root, '王语嫣', NOW)
    assert.equal(back.water, seedHome(NOW).water)
    assert.equal(back.rice, seedHome(NOW).rice)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('peek 会把"看过"记下来（她掀过盖这件事有据）', async () => {
  const root = await mkdtemp(join(tmpdir(), 'home-'))
  try {
    await writeHome(root, '王语嫣', full())
    const result = doAtHome(await readHome(root, '王语嫣', NOW), 'peek', NOW)
    await writeHome(root, '王语嫣', result.stock)
    const raw = JSON.parse(await readFile(join(root, '王语嫣', 'home.json'), 'utf8'))
    assert.equal(raw.lookedAt, NOW)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

/**
 * **身体不许被吞。**
 *
 * 踩过（2026-11-25 16:55）：饿 0.92、憋 0.95、缸里米袋全空，
 * 提示词里【屋里】四条都写着"空了"，可**一个字都没提她饿**——
 * 那些数值只以数字交给元 LLM，它这一轮觉得"顶到眼前的是他"。
 * 于是她饿得发抖，还在追问"你这一趟外头什么样"。
 */



/**
 * **"身上这一样最紧"——不许变成催命，也不许替她排先后。**
 *
 * 出去看的依据：DF 的未满足需求会生成个人事务（可打断/不可打断两档）；
 * RimWorld 的心情崩溃要"连续低于阈值 0.8 小时"才触发、触发后强制冷却；
 * Voyager 把 failed tasks 一起放进提示词，是为了让她换法子，不是再撞一次。
 */
const lifeWith = desires => ({ ...EMPTY_LIFE('王语嫣', NOW), desires: { ...EMPTY_LIFE('王语嫣', NOW).desires, ...desires } })
/** 新记录带 `id`（动作册的 id），不是旧通道的 `kind`。 */
const actDone = (at, id) => ({ at, kind: 'act_done', payload: { id } })
const actFailed = (at, id) => ({ at, kind: 'act_failed', payload: { id } })

test('饿过线、今天没做过 → 说"身上过线的"', () => {
  const text = urgePrompt(lifeWith({ hunger: 0.9 }), [], NOW)
  assert.match(text, /身上过线的/)
  assert.match(text, /饿/)
})

test('刚做过（三十分钟内）→ 不再提（刚端上碗，别催第二碗）', () => {
  const text = urgePrompt(lifeWith({ hunger: 0.9 }), [actDone(NOW - 10 * 60_000, 'cook')], NOW)
  assert.equal(text, '')
})

/**
 * **"今天"不是一个尺度，"这顿之后"才是。**
 *
 * 踩过（19:35）：原判据用 `localDay(at) === today`，于是她 18:40 吃了饭、
 * 19:35 又饿到 0.82，平台仍认为"今天做过了"，一句话都不提——
 * 人吃过还会再饿的。
 */
test('一小时前吃过、现在又饿了 → 该提', () => {
  const text = urgePrompt(lifeWith({ hunger: 0.9 }), [actDone(NOW - 3600_000, 'cook')], NOW)
  assert.match(text, /身上过线的/)
})

test('半小时内刚试过没成 → 也不提（正卡在那儿，再催就是逼她撞墙）', () => {
  const text = urgePrompt(lifeWith({ hunger: 0.9 }), [actFailed(NOW - 10 * 60_000, 'cook')], NOW)
  assert.equal(text, '')
})

test('失败超过半小时 → 可以再提一次（她该换个法子了）', () => {
  const text = urgePrompt(lifeWith({ hunger: 0.9 }), [actFailed(NOW - 90 * 60_000, 'cook')], NOW)
  assert.match(text, /身上过线的/)
})

/**
 * **过线的都报，不挑"最要紧的那一样"。**
 *
 * 2026-11-28 12:2x 老板："你挑最近要两三样，不是已经替 llm 做决定哪个是最要紧吗？？？？"
 * 挑就是判断，判断归她。平台只算哪几样过了阈值——那是算术。
 */
test('几样一起过线 → 几样都报，一样不少', () => {
  const text = urgePrompt(lifeWith({ hunger: 0.95, thirst: 0.95, bladder: 0.99 }), [], NOW)
  assert.match(text, /饿到这会儿/)
  assert.match(text, /嗓子干/)
  assert.match(text, /憋到坐着/)
  assert.equal((text.match(/【身上过线的】/g) ?? []).length, 1)
})

test('一样刚做过、另一样没有 → 只吞掉做过的那样，没做过的照样报', () => {
  const text = urgePrompt(
    lifeWith({ hunger: 0.95, bladder: 0.99 }),
    [actDone(NOW - 10 * 60_000, 'cook')],
    NOW,
  )
  assert.ok(!text.includes('饿到这会儿'), '刚吃过，别催第二碗')
  assert.match(text, /憋到坐着/, '憋着这件事不能因为刚吃过就被吞掉')
})

test('都没过线 → 一个字不说', () => {
  assert.equal(urgePrompt(EMPTY_LIFE('王语嫣', NOW), [], NOW), '')
})


/**
 * **短时上下文：刚才这几句。**
 *
 * 踩过（20:25 看记录）：他连说三遍"我回来了"，她三次都当第一次——
 * "你回来了。那就别站着""你再说一遍""别只说这两个字"。
 * 她有 trace（每句都在库里），但提示词里没有"刚才"。
 */
test('刚才这几句：摆原话，标明谁说的', async () => {
  const { recentTalkPrompt } = await import('../lib/companion-life.js')
  const rows = [
    { at: NOW - 180_000, kind: 'heard', summary: '我回来了。' },
    { at: NOW - 179_000, kind: 'speak', summary: '你回来了。那就别站着，再近一点。' },
    { at: NOW - 60_000, kind: 'heard', summary: '我回来了。' },
  ]
  const text = recentTalkPrompt(rows, NOW)
  assert.match(text, /刚才这几句/)
  assert.match(text, /他：我回来了/)
  assert.match(text, /你：你回来了/)
  /** 只摆原话，不评价"他又重复了"——那一下该她自己听出来。 */
  assert.doesNotMatch(text, /重复|又说|第三次/)
})

test('半小时以前的，不当"刚才"——改成【上回】，明说隔了多久', async () => {
  const { recentTalkPrompt } = await import('../lib/companion-life.js')
  const rows = [{ at: NOW - 2 * 3600_000, kind: 'heard', summary: '我回来了。' }]
  const text = recentTalkPrompt(rows, NOW)
  /**
   * 2026-12-12 起分两种：半小时内是「刚才这几句」，更久是「上回」——
   * 老板隔一天回来，她得认出"上回那件事"，而不是当第一次见。
   */
  assert.doesNotMatch(text, /刚才这几句/)
  assert.match(text, /【上回（2 个钟头前）】/)
  assert.match(text, /先接上回那件事/)
})

test('最多十条（再长就成了会议记录）', async () => {
  const { recentTalkPrompt } = await import('../lib/companion-life.js')
  const rows = Array.from({ length: 12 }, (_, i) => ({
    at: NOW - (12 - i) * 10_000, kind: i % 2 === 0 ? 'heard' : 'speak', summary: `第 ${i} 句`,
  }))
  const text = recentTalkPrompt(rows, NOW)
  /** 2026-12 改成默认十句（`context-map.ts` 的 now.talk 也写"最多 10 句"）。 */
  assert.equal(text.split('\n').length - 1, 10)
})

/* ------------------------------------------------------------------ *
 * 东西会没
 * ------------------------------------------------------------------ */

test('灶上的粥会凉——凉了就结皮，热着就冒气', () => {
  const now = Date.now()
  const hot = homePrompt(full({ cookedWhat: '一锅白粥', cookedUntil: now + 3_600_000 }))
  assert.match(hot, /还温着/)
  const cold = homePrompt(full({ cookedWhat: '一锅白粥', cookedUntil: now - 60_000 }))
  assert.match(cold, /凉了/)
  assert.match(cold, /结了/)
})

test('没煮过东西就不提灶上', () => {
  assert.doesNotMatch(homePrompt(full({})), /灶上还温|灶上那/)
})

/* ------------------------------------------------------------------ *
 * 够了也要说够
 *
 * 2026-11-27 12:5x：李师师米 4 水 15 柴 3（够做三顿），
 * 提示词的【屋里】只有"窗纸破了""灯油见底"——一句"够"都没有。
 * 她于是说"生火下米的手还没伸出来"、"那只手不在"。
 * ------------------------------------------------------------------ */

test('H-FULL 米水柴都够：摆出来就够，不再替她算"够做一顿"', () => {
  const text = homePrompt({
    water: 15, rice: 4, firewood: 3, waste: 0.1, charcoal: 0, coat: 1,
    heatUntil: 0, oil: 0.5, lampUntil: 0, busyUntil: 0, busyWhat: '', tidiness: 0.8, windowPaper: 0.9,
  })
  assert.match(text, /水缸：满着/)
  assert.match(text, /米袋：还剩小半袋/)
  assert.match(text, /柴垛：/)
  /**
   * **"生火下米就成"删了。**
   *
   * 那是平台替她算完再指路——她会自己看：有米、有水、有柴。
   * 算得越多，她越像个等指令的执行器（老板 12:52）。
   */
  assert.ok(!text.includes('生火下米就成'), '不指路')
})

test('H-FULL2 屋里另有缺的东西时，够的那几样照样在', () => {
  const text = homePrompt({
    water: 15, rice: 4, firewood: 3, waste: 0.1, charcoal: 0, coat: 1,
    heatUntil: 0, oil: 0, lampUntil: 0, busyUntil: 0, busyWhat: '', tidiness: 0.6, windowPaper: 0.5,
  })
  assert.match(text, /窗纸：破了三处/, '缺的要报')
  assert.match(text, /水缸：满着/, '够的也要在——只说缺的，她读到的家就是残缺的')
})

test('H-FULL3 缺的那样直接说"空了"', () => {
  const text = homePrompt({
    water: 5, rice: 1, firewood: 0, waste: 0.1, charcoal: 0, coat: 1,
    heatUntil: 0, oil: 0.5, lampUntil: 0, busyUntil: 0, busyWhat: '', tidiness: 0.8, windowPaper: 0.9,
  })
  assert.match(text, /柴垛：空了/, '缺的那一样要说出来')
})
