/**
 * 位置与不在场：**世界不等她，她也不等世界。**
 *
 * 在这之前世界是围着她转的：她要什么有什么，她一开口就有人应。
 * 位置要改的就是这件事——不是加个好看的字段，而是让"她不在这儿"变成
 * 别人也读得到的同一个事实。
 *
 * 这一组测的都是"位置有没有后果"：
 * 时间到了人算不算回来、说去两小时会不会只走了两分钟、
 * 位置过期了会不会变成永久的"外面"。
 */
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import {
  HOME_PLACE,
  findPlace,
  isHome,
  presenceLine,
  presenceOf,
  readPlaces,
  readPresence,
  seedPlacesIfEmpty,
  withPresence,
  writePresence,
  PRESENCE_GRACE_MS } from '../lib/companion-place.js'

const NOW = new Date('2026-11-21T10:00:00+08:00').getTime()

const fresh = async () => {
  const root = await mkdtemp(join(tmpdir(), 'place-'))
  return { root, done: () => rm(root, { recursive: true, force: true }) }
}

test('第一次建场所表：整个世界一次长齐，建一次就够', async () => {
  const { root, done } = await fresh()
  try {
    const first = await seedPlacesIfEmpty(root)
    const second = await seedPlacesIfEmpty(root)
    /**
     * **世界本来就长在那儿，看不见只是因为她还没走到。**
     *
     * 之前这里写的是 4——屋子 + 三个地方，其余靠"该看到了"再变出来。
     * 那等于世界是布景，等她走到才搭。现在一次全建：二十处，
     * 从门外那级台阶一直到城外渡口；她第一眼只看得到屋里，那是 `unlock` 的事。
     */
    /**
     * **数字不写死**：加一处地方（比如街口的食摊）不该让这条测试红。
     * 要守的是"一次全建齐、建一次就够"，不是"正好十八处"。
     */
    const COUNT = first.length
    assert.ok(COUNT >= 18, `世界该有十八处以上，实际 ${COUNT}`)
    assert.equal(second.length, COUNT, '建第二次不该多出来')
    assert.equal((await readPlaces(root)).length, COUNT)
    assert.ok(first.some(row => row.id === HOME_PLACE && row.public === false))
    /**
     * 屋里有水缸有灶，楼道尽头有水房——"渴"得有路可走。
     *
     * **水房不是另一个地方。**（2026-11-25 18:20 老板：
     * "不能默认她是个刚生出来的宝宝，她是成人，缸里没水了她应该自己知道怎么去找水。"）
     * 原先给水房单独挂了一层解锁，等于把"她不会找水"写进了世界结构。
     * 现在它就在楼道尽头：到了楼道就看见水槽。
     */
    const room = first.find(row => row.id === HOME_PLACE)
    assert.ok((room?.does ?? []).includes('做饭'))
    const corridor = first.find(row => row.id === 'corridor')
    assert.match(String(corridor?.note), /铁梯/, '推门就是楼道')
    /**
     * **水从楼道里分出去了**（2026-11-27 19:0x）。
     *
     * 楼道里"没人应声"——一个人提水，水一点社会关系都不产生。
     * 井台是楼后院子里的公共场所：打水这件事从此要见人。
     */
    assert.equal((corridor?.does ?? []).includes('打水'), false, '楼道里不该再打水')
    const well = first.find(row => row.id === 'well')
    assert.ok(well !== undefined, '井台必须是独立的一处')
    assert.equal(well?.public, true, '井台是公共场所')
    assert.ok((well?.does ?? []).includes('打水'))
    assert.ok((well?.rules ?? []).length >= 3, '井台得有几条能被违反的规矩')
    assert.equal(first.some(row => row.id === 'water'), false, '水房不该是独立场所')
    /**
     * **门外那片白扔了。**（2026-11-25 20:34 老板）
     * 白是抽象的隐喻；铁梯是具体的、凉的、能摸的——具体的陌生更吓人。
     */
    assert.equal(first.some(row => row.id === 'doorstep'), false, '门外不再是独立的一层')
  } finally {
    await done()
  }
})

test('没记过位置，人就在屋里', async () => {
  const { root, done } = await fresh()
  try {
    assert.equal(presenceOf(await readPresence(root), '黄蓉', NOW).place, HOME_PLACE)
  } finally {
    await done()
  }
})

test('出门：位置落盘，别人读到的也是同一行', async () => {
  const { root, done } = await fresh()
  try {
    const all = await readPresence(root)
    await writePresence(root, withPresence(all, '黄蓉', {
      place: 'library', since: NOW, why: '想看书', until: NOW + 3600_000, from: HOME_PLACE,
    }))
    const back = await readPresence(root)
    assert.equal(presenceOf(back, '黄蓉', NOW).place, 'library')
    assert.equal(presenceOf(back, '黄蓉', NOW).why, '想看书')
    assert.equal(isHome(back, '黄蓉', NOW), false)
  } finally {
    await done()
  }
})

test('说去一小时，就真是一小时——时间没到不算回来', async () => {
  const { root, done } = await fresh()
  try {
    const all = withPresence({}, '黄蓉', {
      place: 'teahouse', since: NOW, why: '想听个热闹', until: NOW + 3600_000, from: HOME_PLACE,
    })
    assert.equal(isHome(all, '黄蓉', NOW + 30 * 60_000), false, '半小时还在茶馆')
    /**
     * 到点**不等于已经回来了**。
     *
     * 2026-11-26 15:42 的事故：`isHome` 用"到点即家"，tick 收位置却用"到点+10 分钟"，
     * 于是那十分钟里她人在茶楼、系统当她在屋里——提示词同时给了
     * "屋里顶到眼前是那面镜子"和"街那头那间茶楼"，她说"我就在这半张桌边坐着"。
     *
     * 现在两处同一个口径：到点之后还要给十分钟，让"往回走"这一步有时间发生。
     */
    assert.equal(isHome(all, '黄蓉', NOW + 3600_000), false, '刚到点：还没走回来，仍算在外')
    assert.equal(isHome(all, '黄蓉', NOW + 3600_000 + PRESENCE_GRACE_MS), true, '宽限过了才算回来了')
  } finally {
    await done()
  }
})

test('没定什么时候回，就不算"时间到了"——但也不会永远在外头（由调用方兜底）', async () => {
  const all = withPresence({}, '黄蓉', { place: 'market', since: NOW, why: '想买东西', until: 0, from: HOME_PLACE })
  assert.equal(isHome(all, '黄蓉', NOW + 10 * 3600_000), false)
})

test('位置的说法：在外面要说清在哪、为什么、多久回来', () => {
  const place = { id: 'library', name: '藏书楼', note: '', public: true }
  const line = presenceLine(place, { place: 'library', since: NOW, why: '想看书', until: NOW + 40 * 60_000, from: HOME_PLACE }, NOW)
  assert.match(line, /藏书楼/)
  assert.match(line, /想看书/)
  assert.match(line, /40 分钟/)
})

test('在屋里、又没有计划时，不编她"在忙"', () => {
  const line = presenceLine({ id: HOME_PLACE, name: '自己的屋子', note: '', public: false },
    { place: HOME_PLACE, since: NOW, why: '', until: 0, from: HOME_PLACE }, NOW)
  assert.match(line, /手里没什么急事/)
})

test('地方按 id 或名字都认', () => {
  const rows = [
    { id: 'library', name: '藏书楼', note: '', public: true },
    { id: 'teahouse', name: '城南茶馆', note: '', public: true },
  ]
  assert.equal(findPlace(rows, '藏书楼')?.id, 'library')
  assert.equal(findPlace(rows, 'library')?.id, 'library')
  assert.equal(findPlace(rows, '不存在的地方'), undefined)
})

test('地方有人、有规矩：进门就看到，不用替她解释', async () => {
  const { seedPlaces, placePrompt } = await import('../lib/companion-place.js')
  const shop = seedPlaces().find(row => row.id === 'bookshop')
  const text = placePrompt(shop)
  assert.match(text, /书铺老板/)
  assert.match(text, /翻旧了要买/)
  assert.match(text, /书堆到地上/)
})

test('铺子里手边只有口袋：摊不开桌子；屋里才有', async () => {
  const { seedPlaces } = await import('../lib/companion-place.js')
  const rows = seedPlaces()
  assert.equal(rows.find(row => row.id === 'teahouse').hands, 'pocket')
  assert.equal(rows.find(row => row.id === 'bookshop').hands, 'pocket')
  assert.equal(rows.find(row => row.id === 'corridor').hands, 'pocket')
  assert.equal(rows.find(row => row.id === HOME_PLACE).hands, 'full')
})

test('老账本缺新字段：补缺不覆盖（她自己改过的地方不动）', async () => {
  const { mkdtemp, writeFile } = await import('node:fs/promises')
  const { tmpdir } = await import('node:os')
  const { join, dirname } = await import('node:path')
  const { placesFile, seedPlacesIfEmpty } = await import('../lib/companion-place.js')
  const root = await mkdtemp(join(tmpdir(), 'mig-'))
  const file = placesFile(root)
  await (await import('node:fs/promises')).mkdir(dirname(file), { recursive: true })
  await writeFile(file, JSON.stringify([{ id: 'bookshop', name: '书铺改名了', note: '她自己改的', public: true }]))
  const rows = await seedPlacesIfEmpty(root)
  const shop = rows.find(row => row.id === 'bookshop')
  assert.equal(shop.name, '书铺改名了', '已有的名字不许被覆盖')
  assert.match(String(shop.keeper), /书铺老板/, '缺的主人要补上')
  assert.equal(shop.hands, 'pocket')
})

test('她欠着一句话：同一人只欠一次，来几句只加数', async () => {
  const { markOwed, readOwed, clearOwed, dueToAnswer } = await import('../lib/companion-away.js')
  const { mkdtemp } = await import('node:fs/promises')
  const { tmpdir } = await import('node:os')
  const { join } = await import('node:path')
  const root = await mkdtemp(join(tmpdir(), 'owed-'))
  await markOwed(root, '黄蓉', 'owner', 'library', NOW)
  await markOwed(root, '黄蓉', 'owner', 'library', NOW + 1000)
  const rows = await readOwed(root, '黄蓉')
  assert.equal(rows.length, 1, '攒着，不是叠着')
  assert.equal(rows[0].heard, 2)
  assert.equal(rows[0].since, NOW, '起点是第一次应声')
})

test('不到点不补；到点才补——间隔由地方定，不是随机数', async () => {
  const { dueToAnswer } = await import('../lib/companion-away.js')
  const row = { who: 'owner', since: NOW, place: 'library', heard: 1 }
  assert.equal(dueToAnswer(row, 30, NOW + 5 * 60_000), false, '藏书楼半小时才抬头')
  assert.equal(dueToAnswer(row, 30, NOW + 30 * 60_000), true)
  assert.equal(dueToAnswer(row, 10, NOW + 12 * 60_000), true, '茶馆十分钟就摸一次手机')
  assert.equal(dueToAnswer(row, 0, NOW), true, '没设间隔就算随时')
})

test('回屋就还清', async () => {
  const { markOwed, readOwed, clearOwed } = await import('../lib/companion-away.js')
  const { mkdtemp } = await import('node:fs/promises')
  const { tmpdir } = await import('node:os')
  const { join } = await import('node:path')
  const root = await mkdtemp(join(tmpdir(), 'owed2-'))
  await markOwed(root, '黄蓉', 'owner', 'teahouse', NOW)
  await clearOwed(root, '黄蓉', 'owner')
  assert.equal((await readOwed(root, '黄蓉')).length, 0)
})

test('今天这儿正发生的：同一天同一地方永远是同一条', async () => {
  const { happeningsOf } = await import('../lib/companion-place.js')
  const a = happeningsOf('teahouse', '2026-11-21')
  const b = happeningsOf('teahouse', '2026-11-21')
  assert.deepEqual(a, b)
  assert.ok(a.length >= 0 && a.length <= 2)
})

test('换个日子就会变（不是只有一条固定话术）', async () => {
  const { happeningsOf } = await import('../lib/companion-place.js')
  const set = new Set()
  for (const day of ['2026-11-21', '2026-11-22', '2026-11-23', '2026-11-24', '2026-11-25', '2026-11-26', '2026-11-27']) {
    set.add(JSON.stringify(happeningsOf('library', day)))
  }
  assert.ok(set.size >= 3, `一周里该有多种样子，实际 ${set.size} 种`)
})

test('有的日子这儿就是没事——空着也是事实', async () => {
  const { happeningsOf } = await import('../lib/companion-place.js')
  const days = Array.from({ length: 40 }, (_, index) => `2026-12-${String(index % 28 + 1).padStart(2, '0')}`)
  const empty = days.filter(day => happeningsOf('market', day).length === 0).length
  assert.ok(empty > 0, '四十天里总该有空着的日子')
})

test('屋子这种地方不投放"正在发生的事"', async () => {
  const { happeningsOf } = await import('../lib/companion-place.js')
  assert.deepEqual(happeningsOf(HOME_PLACE, '2026-11-21'), [])
})

test('营业时间：市集过午就散——13 点后关了', async () => {
  const { seedPlaces, openAt, happeningsOf } = await import('../lib/companion-place.js')
  const market = seedPlaces().find(row => row.id === 'market')
  assert.equal(openAt(market, 9), true)
  assert.equal(openAt(market, 11), true)
  assert.equal(openAt(market, 12), false, '过午就散（开到午时为止）')
  assert.equal(openAt(market, 15), false)
  /** 关了之后看到的不是"正在发生的事"，是收摊的样子。 */
  const look = happeningsOf('market', '2026-11-21', 15)
  assert.ok(look.some(line => /收|散了|菜叶/.test(line)), `实际：${JSON.stringify(look)}`)
})

test('营业时间：书铺入夜就关，茶馆开到晚上', async () => {
  const { seedPlaces, openAt } = await import('../lib/companion-place.js')
  const rows = seedPlaces()
  assert.equal(openAt(rows.find(row => row.id === 'bookshop'), 16), true)
  assert.equal(openAt(rows.find(row => row.id === 'bookshop'), 19), false)
  assert.equal(openAt(rows.find(row => row.id === 'teahouse'), 20), true)
  assert.equal(openAt(rows.find(row => row.id === 'teahouse'), 21), false)
})

test('没写营业时间的地方，一直开着', async () => {
  const { openAt } = await import('../lib/companion-place.js')
  assert.equal(openAt({ id: 'x', name: 'x', note: '', public: true }, 3), true)
})

/**
 * **"你知道的地方"——她走过哪儿，得告诉她。**
 *
 * 踩过（2026-11-25 18:25）：她说"水我提得动，水房不远"，
 * 下一句却是"楼在哪儿呀？我这儿门外只有白，看不见楼梯"。
 * 她不是不会找水，是**不知道楼道存在**。
 */
test('走过的地方照实列；不再列"这一带有什么"（那是地图，不是留意）', async () => {
  const { seedPlaces, knownLine } = await import('../lib/companion-place.js')
  const places = seedPlaces()
  /** 一步没走过：一句话都不说。 */
  assert.equal(knownLine(places, { visits: {}, heard: [] }), '')

  const byDoor = knownLine(places, { visits: { corridor: 1 }, heard: [] })
  assert.match(byDoor, /走过的地方/)
  assert.match(byDoor, /楼道/)
  assert.doesNotMatch(byDoor, /茶楼|米铺|渡口/)

  /**
   * **走过 vs 留意，分属两个模块。**
   * `knownLine` 只说脚下踩过的；"这会儿跳出来什么"由 `companion-notice`
   * 按她缺什么算（不饿的时候，饭店在眼前也视而不见）。
   */
  const onStreet = knownLine(places, { visits: { corridor: 1, lobby: 1, street: 1 }, heard: [] })
  assert.match(onStreet, /走过的地方/)
  assert.doesNotMatch(onStreet, /这一带还有/, '不该再给一份地图')
})

test('"你知道的地方"不是菜单：不许出现"你可以去""该去"', async () => {
  const { seedPlaces, knownLine } = await import('../lib/companion-place.js')
  const text = knownLine(seedPlaces(), { visits: { doorstep: 5, corridor: 3, lobby: 3, street: 5 }, heard: ['茶楼', '渡口'] })
  assert.doesNotMatch(text, /可以去|该去|建议|需要/)
})

test('市日的菜市不一样：市日有赶集实情，平日一个字都不提', async () => {
  const { happeningsOf, placePrompt, seedPlaces } = await import('../lib/companion-place.js')
  const places = seedPlaces()
  const market = places.find(row => row.id === 'market')
  assert.ok(market !== undefined, '世界里该有菜市')
  const onDay = '2026-12-20'
  const offDay = '2026-12-16'
  const onPrompt = placePrompt(market, true, 9, onDay)
  const offPrompt = placePrompt(market, true, 9, offDay)
  assert.match(onPrompt, /赶集/)
  assert.match(onPrompt, /巷口/)
  assert.match(onPrompt, /过了晌午就散/)
  assert.doesNotMatch(offPrompt, /赶集|巷口/)
  assert.doesNotMatch(onPrompt, /该去买菜|应该|记得/, '只摆事实，不给建议')

  const onHappen = happeningsOf('market', onDay, 9)
  const offHappen = happeningsOf('market', offDay, 9)
  assert.ok(onHappen.some(line => /赶集|巷口|人多/.test(line)), `市日该有赶集的实情：${JSON.stringify(onHappen)}`)
  assert.ok(offHappen.every(line => !/赶集|巷口|人多/.test(line)), `平日不该看到赶集：${JSON.stringify(offHappen)}`)
  /** 过了晌午（hours 到 12 点）菜市收了，就没有赶集的话。 */
  assert.ok(happeningsOf('market', onDay, 20).every(line => !/赶集|人多/.test(line)))
  /** 别的日子别的地方不受牵连。 */
  assert.doesNotMatch(placePrompt(market, true, 9, undefined), /赶集/)
  const teahouse = places.find(row => row.id === 'teahouse')
  if (teahouse !== undefined) {
    assert.doesNotMatch(placePrompt(teahouse, true, 9, onDay), /赶集/)
  }
})

test('交节那天的菜市有节令摊子，非交节日原样', async () => {
  const { happeningsOf, placePrompt, seedPlaces } = await import('../lib/companion-place.js')
  const market = seedPlaces().find(row => row.id === 'market')
  assert.ok(market !== undefined)
  const solstice = '2026-12-22'
  const normal = '2026-12-16'
  const onPrompt = placePrompt(market, true, 9, solstice)
  const offPrompt = placePrompt(market, true, 9, normal)
  assert.match(onPrompt, /冬至/)
  assert.match(onPrompt, /饺子|汤圆/)
  assert.doesNotMatch(offPrompt, /冬至|饺子|汤圆/)
  /** 非交节日跟不传日期时一字不差（原样）。 */
  assert.equal(offPrompt, placePrompt(market, true, 9, undefined))
  const onHappen = happeningsOf('market', solstice, 9)
  const offHappen = happeningsOf('market', normal, 9)
  assert.ok(onHappen.some(line => /饺子|汤圆/.test(line)), `交节日该有节令摊子：${JSON.stringify(onHappen)}`)
  assert.ok(offHappen.every(line => !/冬至|饺子|汤圆/.test(line)), `非交节日不该有：${JSON.stringify(offHappen)}`)
  /** 没配风俗的节气（小寒）：不加摊子。 */
  const xiaohanPrompt = placePrompt(market, true, 9, '2027-01-06')
  assert.doesNotMatch(xiaohanPrompt, /饺子|汤圆|春饼|青团/)
  assert.equal(xiaohanPrompt, placePrompt(market, true, 9, undefined))
})
