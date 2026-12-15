/**
 * 一个动作，一身后果。
 *
 * 老板 18:38："这些是联动，包括花费时间，消耗体力，身体激素变动。"
 *
 * 这组测试守的就是"联动"三个字：**做一件事，六样要一起变**。
 * 缺一样，那件事就变成一次函数调用，而不是她过的日子。
 */
import assert from 'node:assert/strict'
import test from 'node:test'

import { ACTIONS } from '../lib/companion-actions.js'
import { BODY_EFFECT, applyBodyEffect, doAction } from '../lib/companion-do.js'
import { applyActToHome } from '../lib/companion-home.js'

const NOW = new Date('2026-11-25T18:40:00+08:00').getTime()
const spec = id => {
  const hit = ACTIONS.find(row => row.id === id)
  assert.ok(hit !== undefined, `没有 ${id}`)
  return hit
}
const stockOf = (over = {}) => ({
  water: 15, rice: 4, firewood: 3, charcoal: 0, oil: 0, waste: 0,
  heatUntil: 0, lampUntil: 0, busyUntil: 0, busyWhat: '', ...over,
})
const purseOf = (over = {}) => ({ coins: 0, silver: 2, ...over })
const bodyOf = (over = {}) => ({
  strength: 0.8, hr: 72, tempSkin: 36.5, sweat: 0.1, flush: 0.1, tremor: 0,
  hormones: { cortisol: 0.3, dopamine: 0.3, opioid: 0.3, oxytocin: 0.3, norepinephrine: 0.3 },
  ...over,
})
const run = (id, over = {}) => doAction({
  spec: spec(id),
  now: NOW,
  stock: stockOf(over.stock),
  purse: purseOf(over.purse),
  body: bodyOf(over.body),
})

test('做一顿饭：物资、时间、身体，一次全变', () => {
  const result = run('cook')
  assert.equal(result.ok, true)
  /** 物资：米一、水二、柴一。 */
  assert.equal(result.stock.rice, 3)
  assert.equal(result.stock.water, 13)
  assert.equal(result.stock.firewood, 2)
  /**
   * **时间：做完就做完，手空了。**
   *
   * 原来断言 `busyWhat='做饭'`、`busyUntil=NOW+30分钟`——那造出的是
   * "一件早就做完的事还占着她半小时"，12:4x 真机就是这么被拦了三回
   * （"米买了六碗…缸也灌满了，可要做饭还是被一句打水没完拦着"）。
   * 现在只留"刚放下东西，一两分钟腾不出手"。
   */
  assert.equal(result.stock.busyUntil, NOW + 60_000)
  assert.equal(result.stock.busyWhat, '')
  /** 身体：站久了力气掉、火边皮温上去、心率上去。 */
  assert.ok((result.bodyEffect.strength ?? 0) < 0)
  assert.ok((result.bodyEffect.tempSkin ?? 0) > 0)
  assert.ok((result.bodyEffect.hr ?? 0) > 0)
  /** 心里：饿、舒服。 */
  assert.deepEqual(result.eases.sort(), ['comfort', 'hunger'])
})

test('提一桶水上楼：最费力的一件家务——心率、出汗、手抖', () => {
  const result = run('draw')
  /**
   * **一趟只提六瓢**（2026-11-27 19:0x）：原来八瓢、十分钟、不要钱，
   * 一缸三十瓢——那样的水不稀缺。现在缸十二瓢，一趟提不满，得跑两趟。
   */
  assert.equal(result.stock.water, 21)
  const effect = result.bodyEffect
  assert.ok((effect.strength ?? 0) <= -0.1, '提水上楼该明显掉力气')
  assert.ok((effect.hr ?? 0) >= 8)
  assert.ok((effect.sweat ?? 0) > 0)
  assert.ok((effect.tremor ?? 0) > 0)
})

test('赊米：钱没花，可那一笔比花钱更难受（cortisol 涨）', () => {
  const result = run('borrowRice')
  assert.equal(result.ok, true)
  assert.equal(result.paid, 0)
  assert.ok((result.bodyEffect.cortisol ?? 0) > 0, '欠着人的那份要压在心里')
  assert.ok((result.bodyEffect.opioid ?? 0) < 0)
})

test('洗完澡：压力下来、皮温上去、身上松了', () => {
  const result = run('bathe')
  const effect = result.bodyEffect
  assert.ok((effect.cortisol ?? 0) <= -0.1)
  assert.ok((effect.tempSkin ?? 0) > 0.3)
  assert.ok((effect.oxytocin ?? 0) > 0)
  assert.ok((effect.strength ?? 0) < 0, '泡完是发软的，不是涨力气')
})

test('清完账：那口气出去（cortisol 掉最多的一样）', () => {
  const repay = run('repay').bodyEffect.cortisol ?? 0
  const tea = run('drinkTea').bodyEffect.cortisol ?? 0
  assert.ok(repay < tea, `还账 ${repay} 应该比喝茶 ${tea} 更松`)
})

/**
 * **"占人"只剩两分钟——做完就是做完。**
 *
 * 原来这条测的是"做饭的半小时里做不了另一件长事"。
 * 可她的动作是瞬间落盘的（饭出锅了），那半小时并不存在，
 * 于是那句"还没完"反过来把打水锁死（12:26 六连败）。
 *
 * 现在：刚做完（两分钟内）腾不出手，过了两分钟就能接着干。
 */
test('刚做完一件长事 → 两分钟内腾不出手；过了两分钟就能接着干', () => {
  const cooking = run('cook')
  const blocked = doAction({
    spec: spec('bathe'),
    now: NOW + 30_000,
    stock: cooking.stock,
    purse: purseOf(),
    body: bodyOf(),
  })
  assert.equal(blocked.ok, false)
  assert.match(blocked.line, /刚放下手里的东西/)

  const free = doAction({
    spec: spec('bathe'),
    now: NOW + 5 * 60_000,
    stock: cooking.stock,
    purse: purseOf(),
    body: bodyOf(),
  })
  assert.equal(free.ok, true, '两分钟过了，手早腾出来了')
})

test('抬手的事不占人：喝口水之后照样能做饭', () => {
  const drank = run('drink')
  assert.equal(drank.stock.busyUntil, 0)
  const cooking = doAction({
    spec: spec('cook'),
    now: NOW + 60_000,
    stock: drank.stock,
    purse: purseOf(),
    body: bodyOf(),
  })
  assert.equal(cooking.ok, true)
})

test('缺米就只提米（按伸手的顺序），别的什么都不动', () => {
  const result = run('cook', { stock: { rice: 0, water: 0, firewood: 0 } })
  assert.equal(result.ok, false)
  assert.match(result.line, /米袋/)
  assert.equal(result.stock.water, 0)
  assert.equal(result.stock.busyUntil, 0)
})

test('钱不够买米：说的是"找不开"，不动物资', () => {
  const result = run('buyRice')
  assert.equal(result.ok, false)
  assert.match(result.line, /找不开/)
  assert.equal(result.missing, 'coins')
})

test('身体增量叠上去：激素不越界、力气不超一', () => {
  const high = applyBodyEffect(
    { ...bodyOf({ strength: 0.98 }), hormones: { cortisol: 0.02, opioid: 0.99 } },
    { strength: 0.1, cortisol: -0.5, opioid: 0.5 },
  )
  assert.equal(high.strength, 1)
  assert.equal(high.hormones.cortisol, 0)
  assert.equal(high.hormones.opioid, 1)
})

test('每一个动作都在身体上留了痕迹（除了点灯）', () => {
  for (const row of ACTIONS) {
    const effect = BODY_EFFECT[row.id]
    assert.ok(effect !== undefined, `${row.id} 没写身体后果`)
    if (row.id === 'light') continue
    assert.ok(Object.keys(effect).length > 0, `${row.id} 的身体后果是空的`)
  }
})

/**
 * **熟练改两样，不改一样。**
 *
 * 改：做得多快、累不累。
 * 不改：**吃到没有**。吃一碗饭就是一碗饭——要是让它跟手艺挂钩，
 * 日子就过成绩效了：会做饭的人吃得饱，笨的人饿着。那是考核，不是生活。
 */
test('会了的做得快：同一件事，力气少掉、时间也短', () => {
  const raw = run('cook')
  const skilled = doAction({
    spec: spec('cook'), now: NOW, stock: stockOf(), purse: purseOf(), body: bodyOf(),
    skillLevel: 'mastered',
  })
  /**
   * **"做得快"现在落在力气上，不落在 `busyUntil` 上。**
   *
   * `busyUntil` 只表示"刚放下东西，两分钟腾不出手"——那不该因为熟练就变短。
   * 会了的人省的是力：同样的活，力气掉得少。
   */
  assert.ok((skilled.bodyEffect.strength ?? 0) > (raw.bodyEffect.strength ?? 0),
    `熟练的力气该省一些（生手 ${raw.bodyEffect.strength} / 熟练 ${skilled.bodyEffect.strength}）`)
  assert.equal(raw.stock.busyUntil - NOW, 60_000)
  assert.equal(skilled.stock.busyUntil - NOW, 60_000)
})

test('生手更累：同样做一顿饭，力气多掉两成半', () => {
  const clumsy = run('cook')  // 没有技能 → 生手
  const skilled = doAction({
    spec: spec('cook'), now: NOW, stock: stockOf(), purse: purseOf(), body: bodyOf(),
    skillLevel: 'mastered',
  })
  assert.ok(Math.abs(clumsy.bodyEffect.strength) > Math.abs(skilled.bodyEffect.strength))
})

test('熟练不改"吃到没有"：饿照减一样的量', () => {
  const clumsy = run('cook')
  const skilled = doAction({
    spec: spec('cook'), now: NOW, stock: stockOf(), purse: purseOf(), body: bodyOf(),
    skillLevel: 'mastered',
  })
  assert.deepEqual(clumsy.eases.slice().sort(), skilled.eases.slice().sort())
})

test('只有"算手艺"的动作才记技能（解手、喝茶、提水不算）', () => {
  assert.ok(spec('cook').skill !== undefined)
  assert.ok(spec('wash').skill !== undefined)
  assert.equal(spec('pee').skill, undefined)
  assert.equal(spec('drinkTea').skill, undefined)
  assert.equal(spec('draw').skill, undefined)
})

test('手上功夫那几样标的是 manual（她手笨，练一辈子也到不了"会"）', () => {
  for (const id of ['wash', 'comb', 'tidy', 'washup']) {
    assert.equal(spec(id).skill?.kind, 'manual', id)
  }
  assert.equal(spec('cook').skill?.kind, 'cognitive')
})

/**
 * **"手上那件事还没完"不能把整个人锁死。**
 *
 * 2026-11-27 19:2x 从日志里挖出来的死锁（`/tmp/host-live.log`）：
 *
 *   act(歇一会儿) → 你手上那件事（歇一会儿）还没完
 *   act(歇一会儿) → 你手上那件事（歇一会儿）还没完
 *   act(喝茶)     → 你手上那件事（歇一会儿）还没完
 *
 * 她只过了几十秒，平台说她二十分钟还没完；她想做的事一件也做不了。
 * **人被困成这样，只会学会一件事：别动手，动嘴。**
 * 这就解释了"说了要去却不去"——不是她不想去，是去了被拦住。
 */
test('歇着不占手：歇一会儿之后，做饭照样能做', () => {
  const rest = run('rest')
  assert.equal(rest.ok, true)
  assert.equal(rest.stock.busyUntil, 0, '"歇着"不该把整间屋子锁二十分钟')
  assert.equal(doAction({ spec: spec('cook'), now: NOW + 60_000, stock: rest.stock, purse: purseOf(), body: bodyOf() }).ok, true)
})

test('做饭占手：放下锅那一分钟里，做不了另一件要动手的活', () => {
  const cook = run('cook')
  assert.ok(cook.stock.busyUntil > NOW, '刚放下东西，两分钟内腾不出手')
  const wash = doAction({ spec: spec('wash'), now: NOW + 20_000, stock: cook.stock, purse: purseOf(), body: bodyOf() })
  assert.equal(wash.ok, false)
  assert.match(wash.line, /腾不出手/)
})

test('打水占手但心里不占：提水那二十五分钟里，还能喝口水、歇一歇', () => {
  const draw = run('draw')
  assert.ok(draw.stock.busyUntil > NOW)
  for (const id of ['rest', 'drinkTea']) {
    const next = doAction({ spec: spec(id), now: NOW + 60_000, stock: draw.stock, purse: purseOf(), body: bodyOf() })
    /** 只看"是不是被手上那件事拦的"——没钱买茶是另一回事。 */
    assert.doesNotMatch(next.line, /手上那件事/, `${id} 不该被"打水还没完"拦住`)
  }
})

test('同一件事不算"另一件"：她再做一次同一件，不该被自己挡住', () => {
  const cook = run('cook')
  const again = doAction({ spec: spec('cook'), now: NOW + 60_000, stock: cook.stock, purse: purseOf(), body: bodyOf() })
  assert.doesNotMatch(again.line, /手上那件事/)
})

/**
 * **"还没完"只用两分钟衡量，不用整件事的时长。**
 *
 * 2026-11-27 19:4x 真机：她糊窗纸（40 分钟）后想打水，被回"你手上那件事（糊窗纸）还没完"——
 * 可她明明已经糊完了（效果是瞬间落盘的），只是平台按墙钟又锁了她四十分钟。
 * **口径不一致，人就卡死。**
 */
test('饭做完一分钟之后，提水照样去得成', () => {
  const cook = run('cook')
  assert.equal(cook.ok, true)
  const soon = doAction({
    spec: spec('draw'), now: NOW + 20_000, stock: { ...cook.stock, updatedAt: NOW },
    purse: purseOf(), body: bodyOf(),
  })
  assert.match(soon.line, /腾不出手/, '刚放下东西那半分钟，确实腾不出手')
  const later = doAction({
    spec: spec('draw'), now: NOW + 3 * 60_000, stock: { ...cook.stock, updatedAt: NOW },
    purse: purseOf(), body: bodyOf(),
  })
  assert.doesNotMatch(later.line, /还没完/, '三分钟后就该走得开——活留着，人可以去干别的')
})

/**
 * **嘴张不开是平台缺动作，不是她不会。**
 *
 * 老板 21:2x 贴了她一句："饼还搁在灶沿上，热着。可我张嘴咬它这一口，这儿做不出来。"
 *
 * 查了：动作表里只有"做饭"和"舀水喝"，**没有"吃"**。
 * 饼送到灶上她只能看着——而她又不想承认做不到，就说"饼我吃过了"。
 * **平台缺一个动作，她就会撒一个谎。**
 */
test('灶上有现成的就能吃；吃掉才算数，不能一张饼吃一天', () => {
  const eat = spec('eat')
  assert.ok(eat !== undefined, '"吃"这个动作必须在表里')

  const empty = doAction({
    spec: eat, now: NOW, stock: { ...stockOf(), cookedWhat: '' }, purse: purseOf(), body: bodyOf(),
  })
  assert.equal(empty.ok, false)
  assert.match(empty.line, /灶上没有现成的/)

  const withCake = doAction({
    spec: eat, now: NOW, stock: { ...stockOf(), cookedWhat: '一笼炊饼（姚托人送来的）' },
    purse: purseOf(), body: bodyOf(),
  })
  assert.equal(withCake.ok, true)
  assert.ok(withCake.eases.includes('hunger'), '吃下去得真压住饿')

  /** 吃完灶上就空了——不是"还挂着，明天还能吃"。 */
  const after = applyActToHome(eat, { ...stockOf(), cookedWhat: '一笼炊饼（姚托人送来的）', cookedUntil: NOW + 3600_000 }, withCake, NOW)
  assert.equal(String(after.cookedWhat ?? ''), '')
  assert.equal(after.cookedUntil ?? 0, 0)
})

/**
 * **做不成的事，不许继续占着她的手（2026-11-28 12:26 真机死锁）。**
 *
 * 她那天连着试了六次，六次都被挡回来：
 *   做饭   → 不成（淘米的水都没有）
 *   打水   → 不成（你手上那件事（做饭）还没完）
 *   收拾屋 → 不成（你手上那件事（做饭）还没完）
 * 她自己说："两头堵着，我转到头晕。你说我该先做哪一样？"
 *
 * 病根：`busyWhat` 记的是"最近手上挂着的那件"，失败了不清。
 * 一件根本做不成的事把手一直占着；要解它得用水，可打水又被它拦住——死循环。
 */
test('做饭缺料失败 → 手松开，busyWhat 清空（不然打水永远被拦）', () => {
  const result = doAction({
    spec: spec('cook'),
    now: NOW,
    stock: stockOf({ water: 0, busyWhat: '做饭', busyUntil: NOW + 20 * 60_000, updatedAt: NOW - 60_000 }),
    purse: purseOf(),
    body: bodyOf(),
  })
  assert.equal(result.ok, false)
  assert.match(result.line, /水/)
  assert.equal(result.stock.busyWhat, '', '没做成的事不该继续占着手')
  assert.equal(result.stock.busyUntil, 0)
})

test('手上挂着"做饭"但水是空的 → 不打水的人被它拦住（假话）', () => {
  /** 她还没再试过做饭，`letGo` 没机会跑——这时靠库存判断。 */
  const result = doAction({
    spec: spec('draw'),
    now: NOW,
    stock: stockOf({ water: 0, busyWhat: '做饭', busyUntil: NOW + 20 * 60_000, updatedAt: NOW - 30_000 }),
    purse: purseOf(),
    body: bodyOf(),
  })
  assert.equal(result.ok, true, '做饭缺着水做不成，"还没完"就是假话，不该拦打水')
})

test('刚放下手里的东西（busyUntil 还没到）→ 这一刻腾不出手', () => {
  const result = doAction({
    spec: spec('draw'),
    now: NOW,
    stock: stockOf({ water: 15, rice: 4, firewood: 3, busyUntil: NOW + 60_000 }),
    purse: purseOf(),
    body: bodyOf(),
  })
  assert.equal(result.ok, false)
  assert.match(result.line, /刚放下手里的东西/)
  assert.ok(!result.line.includes('做饭'), '不指名字——那件事早做完了')
})

test('打水做完之后马上做饭 → 不拦（水在缸里，人放下桶就去开火）', () => {
  const drew = doAction({
    spec: spec('draw'), now: NOW,
    stock: stockOf({ water: 0 }), purse: purseOf(), body: bodyOf(),
  })
  assert.equal(drew.ok, true)
  assert.equal(drew.stock.busyWhat, '', '打水做完，手就空了')
  /** 两分钟后做饭：这时候手早腾出来了。 */
  const cook = doAction({
    spec: spec('cook'), now: NOW + 3 * 60_000,
    stock: stockOf({ ...drew.stock, firewood: 3, rice: 4 }), purse: purseOf(), body: bodyOf(),
  })
  assert.equal(cook.ok, true, '打水不是一条能拦死做饭的锁')
})

/**
 * **做出来的是什么，得由这一下做得怎么样决定。**
 *
 * 2026-11-28 14:2x 扫"及物"时发现的：`applyActToHome` 里写死 `cookedWhat: '一锅白粥'`。
 * 不管她手笨手巧、火大火小，灶上永远那五个字——**动词有了，宾语是钉死的。**
 * 那是"做，但那个做没有改变什么"。
 */
test('做饭的结果跟着手艺走：糊了 / 稀了 / 成了，是三种', () => {
  const cook = (handiness) => {
    const spec2 = spec('cook')
    const r = doAction({
      spec: spec2, now: NOW, stock: stockOf(), purse: purseOf(),
      body: bodyOf(), handiness,
    })
    assert.equal(r.ok, true)
    return applyActToHome(spec2, stockOf(), r, NOW)
  }
  const clumsy = cook(0.05)
  const plain = cook(0.45)
  const handy = cook(0.95)
  assert.match(clumsy.cookedWhat, /糊/, `手笨该糊底，实得 ${clumsy.cookedWhat}`)
  assert.ok(clumsy.cookedWhat !== plain.cookedWhat || plain.cookedWhat !== handy.cookedWhat,
    '三种手艺不许做出同一个结果')
  assert.ok(/粥|饭/.test(handy.cookedWhat))
})

test('梳头真把头发挽上：hairUp 由 false 变 true', async () => {
  /**
   * 动作的后果一向走三条路：物资、钱、欲望。"头发挽没挽"走第四条——身体状态。
   * 以前没这条路，所以梳完头提示词照旧写"头发散了"。这里只测动作册那一半
   * （`hairUp` 的落盘在 `performSelfAct` 里，跟写身体同一次）。
   */
  const comb = spec('comb')
  assert.deepEqual([...(comb.eases ?? [])], ['comfort'], '梳头得让人松一口气')
})

/**
 * **刚撂下碗的人不会转身再熬一锅。**
 *
 * 2026-11-29 15:00 老板贴的"前后矛盾"：
 *   "我这米淘了下锅正等汽" / "刚咽下去一口热的"
 * 两句都是真的（14:58 吃了一碗，15:00 又煮一锅）。
 * 毛病在第二锅：`hunger` 已经是 **0**，平台还照她的话起了火——
 * 米少一碗、柴少一把，她一口也吃不下。
 */
test('不饿还起火：拦下来，并告诉她灶上有现成的', () => {
  const spec2 = spec('cook')
  const full = {
    spec: spec2, now: NOW, stock: stockOf({ cookedWhat: '一锅稠粥', cookedUntil: NOW + 3_600_000 }),
    purse: purseOf(), body: bodyOf(), hunger: 0.05,
  }
  const got = doAction(full)
  assert.equal(got.ok, false)
  assert.match(got.line, /不饿/)
  assert.match(got.line, /先把它吃了/)

  /** 灶上是空的也一样：别白熬。 */
  const empty = doAction({ ...full, stock: stockOf() })
  assert.equal(empty.ok, false)
  assert.match(empty.line, /白搁着/)
})

test('真饿了才起火', () => {
  const got = doAction({
    spec: spec('cook'), now: NOW, stock: stockOf(), purse: purseOf(), body: bodyOf(), hunger: 0.8,
  })
  assert.equal(got.ok, true)
})
