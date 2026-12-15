/**
 * 提示词体检（auditPrompt）。
 *
 * 原先这里还有一整套 `assemblePrompt` 的测试；2026-12-16 老板定删了那个函数
 * （没有优先级依据、预算屋里撞不到、结果不带 source），测试也随它去。
 */
import assert from 'node:assert/strict'
import test from 'node:test'

/* ------------------------------------------------------------------ *
 * 体检：抓得住"不该出现在她眼前的东西"
 * ------------------------------------------------------------------ */

test('裸数值、工具名、英文 key，都算平台的嘴', async () => {
  const { auditPrompt } = await import('../lib/companion-prompt.js')
  const dirty = [
    '你心里对他的看法是 说不上好坏（-0.24）。',
    '真做了就去调 self_care。',
    '照这个样子写：<!--feel:line=0.8,p-0.4-->',
    '报的是 unknown tool。',
  ].join('\n')
  const kinds = auditPrompt(dirty).map(row => row.kind)
  assert.ok(kinds.every(kind => kind === 'platform-mouth' || kind === 'duplicate-title'))
  assert.ok(auditPrompt(dirty).length >= 3)
})

test('同一个标题出现两次，要报', async () => {
  const { auditPrompt } = await import('../lib/companion-prompt.js')
  const dup = '【你人在茶楼】\n甲\n\n【你人在茶楼】\n乙'
  assert.ok(auditPrompt(dup).some(row => row.kind === 'duplicate-title'))
})

test('干净的一份就一条都不报', async () => {
  const { auditPrompt } = await import('../lib/companion-prompt.js')
  const clean = '【现在】\n晌午了。\n（要对时辰，砖上写着：丙午年十月十八，13 点。）\n【你人在茶楼】\n八张方桌。'
  assert.deepEqual(auditPrompt(clean), [])
})

test('超预算也要报：说清多少字、超了哪个数', async () => {
  const { auditPrompt } = await import('../lib/companion-prompt.js')
  const issues = auditPrompt('x'.repeat(120), 100)
  const over = issues.find(row => row.kind === 'over-budget')
  assert.ok(over !== undefined, '超预算要报一条')
  assert.match(over.detail, /120/)
  assert.match(over.detail, /100/)
  assert.equal(auditPrompt('x'.repeat(100), 100).length, 0, '刚好到预算不算超')
})

/* ------------------------------------------------------------------ *
 * 错过：同一个件事每天往前走一格
 * ------------------------------------------------------------------ */

test('说书一天一格——她今天没去，那段就真过去了', async () => {
  const { storyLine } = await import('../lib/companion-place.js')
  const a = storyLine('2026-11-26')
  const b = storyLine('2026-11-27')
  assert.notEqual(a, b, '两天不能是同一回')
  assert.match(a, /第九回/)
  assert.match(b, /第十回/)
})

test('一本说完换一本——她要是那几天没在，整本就错过了', async () => {
  const { storyLine } = await import('../lib/companion-place.js')
  assert.match(storyLine('2026-11-26'), /寒江旧案/)
  assert.match(storyLine('2026-12-11'), /北楼夜话/)
})

/* ------------------------------------------------------------------ *
 * 世界：铺子有货、货会卖完
 * ------------------------------------------------------------------ */

test('十三家铺子都有底子，缺的能补上', async () => {
  const { SEED_SHOPS, seedShopsIfEmpty } = await import('../lib/companion-vendor.js')
  const ids = Object.keys(SEED_SHOPS)
  assert.ok(ids.length >= 13, `该有十三家以上，实际 ${ids.length}`)
  /** 每一条都要有钱、有房租、有状态——不然它不是"活着"的铺子。 */
  for (const [id, shop] of Object.entries(SEED_SHOPS)) {
    assert.equal(typeof shop.cash, 'number', `${id} 没有钱`)
    assert.equal(typeof shop.rentPerDay, 'number', `${id} 没有房租`)
    assert.ok(typeof shop.lastSettled === 'string', `${id} 没有结账日`)
  }
})

test('货卖完了就说卖完了，不留"明天再来"的错觉', async () => {
  const { SEED_SHOPS, shopLine } = await import('../lib/companion-vendor.js')
  const soldOut = { ...SEED_SHOPS.grain, stock: 0 }
  assert.match(shopLine(soldOut), /卖完了/)
  const low = { ...SEED_SHOPS.grain, stock: 0.1 }
  assert.match(shopLine(low), /还剩一点/)
  const full = { ...SEED_SHOPS.grain, stock: 1 }
  assert.doesNotMatch(shopLine(full), /卖完|还剩一点/)
})

/* ------------------------------------------------------------------ *
 * 截止 + 惰性结算：不设定时器，用 now − dueAt 一次算
 * ------------------------------------------------------------------ */

test('过期未办的才算"欠着"，办了的、没过期的不算', async () => {
  const { overdueOf } = await import('../lib/companion-life.js')
  const now = 1_800_000_000_000
  const rows = [
    { id: 1, text: '抄书', at: now - 5 * 86400000, doneAt: 0, reminded: 0, dueAt: now - 2 * 86400000 },
    { id: 2, text: '还没到期', at: now - 3600000, doneAt: 0, reminded: 0, dueAt: now + 86400000 },
    { id: 3, text: '已经办了', at: now - 5 * 86400000, doneAt: now - 86400000, reminded: 0, dueAt: now - 3 * 86400000 },
    { id: 4, text: '没有期限', at: now - 86400000, doneAt: 0, reminded: 0 },
  ]
  const late = overdueOf(rows, now)
  assert.deepEqual(late.map(row => row.id), [1])
})

test('过期了多久，是算出来的，不是记着的', async () => {
  const { overdueOf } = await import('../lib/companion-life.js')
  const now = 1_800_000_000_000
  const rows = [{ id: 1, text: '抄书', at: now - 10 * 86400000, doneAt: 0, reminded: 0, dueAt: now - 4 * 86400000 }]
  const [first] = overdueOf(rows, now)
  assert.equal(Math.floor((now - (first.dueAt ?? 0)) / 86400000), 4, '晚了四天')
})

/* ------------------------------------------------------------------ *
 * 叙事层：没人记得，等于没发生
 * ------------------------------------------------------------------ */

test('写一条、读回来、按地方和人筛', async () => {
  const { appendWorldEvent, readWorldEvents } = await import('../lib/companion-world-log.js')
  const { mkdtemp, rm } = await import('node:fs/promises')
  const { tmpdir } = await import('node:os')
  const { join } = await import('node:path')
  const root = await mkdtemp(join(tmpdir(), 'wlog-'))
  try {
    await appendWorldEvent(root, { at: 1000, place: 'bookshop', who: '王语嫣', what: '交了一回抄稿', kind: 'deal' })
    await appendWorldEvent(root, { at: 2000, place: 'grain', who: '王语嫣', what: '买米', kind: 'deal' })
    await appendWorldEvent(root, { at: 3000, place: 'grain', who: '黄蓉', what: '买米', kind: 'deal' })
    const mine = await readWorldEvents(root, { place: 'grain', who: '王语嫣' })
    assert.equal(mine.length, 1)
    assert.equal(mine[0].what, '买米')
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('掌柜的记得的是事实，不是态度', async () => {
  const { rememberLine } = await import('../lib/companion-world-log.js')
  const now = 1_800_000_000_000
  const line = rememberLine([
    { at: now - 3 * 86400000, place: 'grain', who: '她', what: '买米', kind: 'deal' },
    { at: now - 5 * 86400000, place: 'grain', who: '她', what: '买柴', kind: 'deal' },
  ], now)
  assert.match(line, /上次见你是3 天前/)
  assert.match(line, /做过 2 笔/)
  /** 不替掌柜的定态度：不该出现"他不太高兴""他挺喜欢"这类判词。 */
  assert.doesNotMatch(line, /高兴|喜欢|生气|欢迎|失望/)
})

test('从没来过，就一个字都不说', async () => {
  const { rememberLine } = await import('../lib/companion-world-log.js')
  assert.equal(rememberLine([], Date.now()), '')
})

/* ------------------------------------------------------------------ *
 * 信誉：不另存数，就是数欠了几回
 * ------------------------------------------------------------------ */

test('欠一回−1，欠两回−2，没欠就是 0', async () => {
  const { regardOf } = await import('../lib/companion-world-log.js')
  const miss = (id) => ({ at: id, place: 'bookshop', who: '她', what: `欠着#${id}`, kind: 'miss' })
  const deal = { at: 9, place: 'bookshop', who: '她', what: '买纸', kind: 'deal' }
  assert.equal(regardOf([]), 0)
  assert.equal(regardOf([deal]), 0)
  assert.equal(regardOf([deal, miss(1)]), -1)
  assert.equal(regardOf([deal, miss(1), miss(2)]), -2)
})

test('脸面几分，说的是他做了什么，不是他什么心情', async () => {
  const { regardLine } = await import('../lib/companion-world-log.js')
  assert.equal(regardLine(0), '')
  assert.match(regardLine(-1), /比上回淡/)
  assert.match(regardLine(-2), /敲了两下/)
  /** 不替他定情绪。 */
  for (const line of [regardLine(-1), regardLine(-2)]) {
    assert.doesNotMatch(line, /失望|生气|讨厌|恨|嫌弃/)
  }
})
