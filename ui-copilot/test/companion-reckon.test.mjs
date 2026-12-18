import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  DEFAULT_ERA_TABLE,
  DOUBT_DAILY_MAX,
  checkClaim,
  doubtMaterial,
  eraTablePath,
  extractClaims,
  judgeClaim,
  parseCount,
  readEraTable,
  reckonText,
  whenWindow,
} from '../lib/companion-reckon.js'
import { readTrace } from '../lib/companion-life.js'
import { SELF_PARTS } from '../lib/companion-self.js'
import { CONTEXT_PARTS } from '../lib/context-map.js'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const NOW = new Date(2026, 11, 18, 12, 0, 0).getTime()
/** 固定的临时 HOME（读不到时代表就用内置默认表）。 */
const TEMP_HOME = await mkdtemp(join(tmpdir(), 'reckon-home-empty-'))
process.on('exit', () => { void rm(TEMP_HOME, { recursive: true, force: true }) })

const ctxOf = (patch = {}) => ({
  entityId: '王语嫣',
  now: NOW,
  era: DEFAULT_ERA_TABLE,
  texts: [],
  trace: [],
  debts: [],
  ...patch,
})

/** 抽出来的每一条都判一遍。 */
const verdictsOf = (text, patch = {}) =>
  extractClaims(text).map(claim => judgeClaim(claim, ctxOf(patch)))

const firstOf = (verdicts, kind) => {
  const found = verdicts.find(row => row.claim.kind === kind)
  assert.ok(found !== undefined, `没抽到 ${kind}`)
  return found
}

test('时代表：默认表 59 条（宋无 38 / 宋有 21），文件缺就用内置的', async () => {
  assert.equal(DEFAULT_ERA_TABLE.length, 59)
  assert.equal(DEFAULT_ERA_TABLE.filter(row => row.has === '宋无').length, 38)
  assert.equal(DEFAULT_ERA_TABLE.filter(row => row.has === '宋有').length, 21)
  const table = await readEraTable(TEMP_HOME)
  assert.equal(table.length, 59)
  assert.ok(table.some(row => row.term === '红楼梦' && row.has === '宋无'))
  assert.ok(table.some(row => row.term === '颦儿' && row.has === '宋无'), '《红楼梦》人物也在宋无：颦儿/林黛玉/宝玉…')
  assert.ok(table.some(row => row.term === '书铺' && row.uncertain === true))
})

test('时代表：运行时文件读得到；uncertain 只出 no_ledger，不判错', async () => {
  const home = await mkdtemp(join(tmpdir(), 'reckon-home-'))
  try {
    const file = eraTablePath(home)
    await mkdir(dirname(file), { recursive: true })
    await writeFile(file, JSON.stringify({
      entries: [
        { term: '玻璃', has: '宋无', source: '测试' },
        { term: '邮局', has: '宋有', source: '测试', uncertain: true },
        { term: '茶楼', has: '宋有', source: '测试' },
      ],
    }), 'utf8')
    const table = await readEraTable(home)
    assert.equal(table.length, 3)
    assert.equal(table.find(row => row.term === '邮局')?.uncertain, true)
    const glass = extractClaims('我读过玻璃', table).find(row => row.kind === 'era' && row.thing === '玻璃')
    assert.ok(glass !== undefined)
    assert.equal(checkClaim(glass, ctxOf({ era: table })), 'refuted')
    const post = extractClaims('这里有邮局', table).find(row => row.kind === 'era' && row.thing === '邮局')
    assert.ok(post !== undefined)
    const postVerdict = judgeClaim(post, ctxOf({ era: table }))
    assert.equal(postVerdict.state, 'no_ledger')
    assert.equal(postVerdict.against, '时代表')
    const teahouse = extractClaims('茶楼我常去', table).find(row => row.kind === 'era' && row.thing === '茶楼')
    assert.ok(teahouse !== undefined)
    assert.equal(checkClaim(teahouse, ctxOf({ era: table })), 'supported')
  } finally {
    await rm(home, { recursive: true, force: true })
  }
})

test('对账①：红楼梦 / 曹雪芹 / 手机 → refuted，证据挂时代表', () => {
  for (const text of ['我读过红楼梦', '我读过《红楼梦》', '我知道曹雪芹', '手机']) {
    const verdicts = verdictsOf(text)
    const era = firstOf(verdicts, 'era')
    assert.equal(era.state, 'refuted', text)
    assert.equal(era.against, '时代表', text)
    assert.match(era.ledgerId, /^era:/, text)
    assert.match(era.evidence, /宋无/, text)
    assert.ok(era.claim.who !== undefined && era.claim.did !== '' && era.claim.thing !== '', text)
  }
})

test('对账①：书名有出处账的 —— texts 翻到过才算；没翻到是 no_ledger', () => {
  const claim = extractClaims('我读过《海错图》').find(row => row.kind === 'era')
  assert.ok(claim !== undefined)
  const without = judgeClaim(claim, ctxOf({ texts: [] }))
  assert.equal(without.state, 'no_ledger')
  assert.equal(without.against, '时代表')
  const withPage = judgeClaim(claim, ctxOf({
    texts: [{ id: 'library:0', line: '《海错图》里画着一条怪鱼，头大身子小。', book: '旧抄本', at: NOW - 1000 }],
  }))
  assert.equal(withPage.state, 'supported')
  assert.equal(withPage.against, 'texts')
  assert.equal(withPage.ledgerId, 'texts:library:0')
})

test('对账：丙午=2026（supported）；「我是宋朝人」→ supported（旧识）', () => {
  const calendar = firstOf(verdictsOf('今年丙午、外头2026'), 'calendar')
  assert.equal(calendar.state, 'supported')
  assert.equal(calendar.against, 'rule:calendar')
  assert.match(calendar.evidence, /丙午 和 2026|丙午.*2026/u)
  const identity = firstOf(verdictsOf('我是宋朝人'), 'identity')
  assert.equal(identity.state, 'supported')
  assert.equal(identity.against, 'rule:identity')
  assert.match(identity.evidence, /旧识/)
})

test('想象（§52）：肢体动作与转述 → not_checkable，不查账', () => {
  for (const text of ['你刚才抱了我', '我亲亲你', '我牵了你的手', '我搂着你']) {
    const verdicts = verdictsOf(text)
    const imagined = firstOf(verdicts, 'imagined')
    assert.equal(imagined.state, 'not_checkable', text)
    assert.equal(imagined.against, '—', text)
    assert.equal(imagined.ledgerId, '', text)
  }
})

test('主观 / 猜测 / 愿望 → not_checkable，不判', () => {
  for (const text of ['我猜他喜欢我', '我觉得他今天不高兴', '我希望明天有钱']) {
    const verdicts = verdictsOf(text)
    const subjective = firstOf(verdicts, 'subjective')
    assert.equal(subjective.state, 'not_checkable', text)
    assert.equal(subjective.against, '—', text)
  }
})

test('问句不是断言（她对未知词只有「问」的份）', () => {
  for (const text of ['什么手机？', '你读过红楼梦吗', '真的有电脑吗？']) {
    assert.deepEqual(extractClaims(text), [], text)
  }
})

test('对账②：昨天买柴没有 trace → no_ledger；trace 里有 → supported', () => {
  const text = '昨天我去买柴了'
  const claim = extractClaims(text).find(row => row.kind === 'did')
  assert.ok(claim !== undefined)
  assert.equal(claim.did, '买柴')
  assert.equal(claim.when, '昨天')
  assert.equal(checkClaim(claim, ctxOf({ trace: [] })), 'no_ledger')
  const supported = judgeClaim(claim, ctxOf({
    trace: [{ at: NOW - 24 * 60 * 60 * 1000, kind: 'act_done', summary: '买柴，花了十二文', payload: {} }],
  }))
  assert.equal(supported.state, 'supported')
  assert.equal(supported.against, 'trace')
  assert.match(supported.ledgerId, /^trace:/)
  /** 不是昨天的那条不算（今天买的不能顶昨天的账）。 */
  assert.equal(checkClaim(claim, ctxOf({
    trace: [{ at: NOW - 30 * 60 * 1000, kind: 'act_done', summary: '买柴，花了十二文', payload: {} }],
  })), 'no_ledger')
})

test('对账③：欠账对不上 → refuted；对得上 → supported', () => {
  const text = '我欠黄蓉5文'
  const claim = extractClaims(text).find(row => row.kind === 'money')
  assert.ok(claim !== undefined)
  assert.equal(claim.count, 5)
  assert.equal(claim.target, '黄蓉')
  const none = judgeClaim(claim, ctxOf({ debts: [] }))
  assert.equal(none.state, 'refuted')
  assert.equal(none.against, 'debts')
  assert.equal(none.strength, '反证')
  assert.match(none.evidence, /债账上/)
  const paid = judgeClaim(claim, ctxOf({
    debts: [{ id: 'd9', lender: '黄蓉', borrower: '王语嫣', amount: 5, at: NOW - 1000, repaidAt: 0 }],
  }))
  assert.equal(paid.state, 'supported')
  assert.equal(paid.ledgerId, 'debts:d9')
  const wrong = judgeClaim(claim, ctxOf({
    debts: [{ id: 'd9', lender: '黄蓉', borrower: '王语嫣', amount: 3, at: NOW - 1000, repaidAt: 0 }],
  }))
  assert.equal(wrong.state, 'refuted')
})

test('对账③：缸里的水与身家铜钱对账', () => {
  const water = extractClaims('缸里还有半缸水').find(row => row.kind === 'stock')
  assert.ok(water !== undefined)
  assert.equal(water.count, 6)
  assert.equal(checkClaim(water, ctxOf({ home: { water: 6, rice: 0 } })), 'supported')
  assert.equal(checkClaim(water, ctxOf({ home: { water: 2, rice: 0 } })), 'refuted')
  const anyWater = extractClaims('今天缸里还有水').find(row => row.kind === 'stock')
  assert.ok(anyWater !== undefined)
  assert.equal(checkClaim(anyWater, ctxOf({ home: { water: 3, rice: 0 } })), 'supported')
  assert.equal(checkClaim(anyWater, ctxOf({ home: { water: 0, rice: 0 } })), 'refuted')
  const coins = extractClaims('我身上还有7文').find(row => row.kind === 'money')
  assert.ok(coins !== undefined)
  assert.equal(checkClaim(coins, ctxOf({ purse: { silver: 0, bits: 0, coins: 7, debt: [], updatedAt: NOW } })), 'supported')
  assert.equal(checkClaim(coins, ctxOf({ purse: { silver: 0, bits: 0, coins: 2, debt: [], updatedAt: NOW } })), 'refuted')
})

test('doubt 只写 trace：去重 24h、一天至多 6 条；改不动别的', async () => {
  const root = await mkdtemp(join(tmpdir(), 'reckon-root-'))
  try {
    const first = await reckonText('王语嫣', '我读过红楼梦', NOW, { root, home: TEMP_HOME })
    assert.equal(first.claims.length, 1)
    assert.equal(first.verdicts[0].state, 'refuted')
    assert.equal(first.doubts.length, 1)
    assert.equal(first.doubts[0].strength, '反证')
    assert.equal(first.doubts[0].against, '时代表')
    let rows = await readTrace(root, '王语嫣', 24 * 30, NOW + 3600_000)
    assert.equal(rows.filter(row => row.kind === 'doubt').length, 1)
    const doubt = rows.find(row => row.kind === 'doubt')
    assert.match(doubt.summary, /对不上/)
    assert.equal(doubt.payload.kind, 'era')
    assert.equal(doubt.payload.claim.thing, '红楼梦')
    assert.ok(typeof doubt.payload.fingerprint === 'string' && doubt.payload.fingerprint !== '')

    /** 同一条 claim 24h 内不重复记。 */
    const again = await reckonText('王语嫣', '我读过红楼梦', NOW + 3600_000, { root, home: TEMP_HOME })
    assert.equal(again.doubts.length, 0)
    assert.ok(again.skipped >= 1)
    rows = await readTrace(root, '王语嫣', 24 * 30, NOW + 3600_000)
    assert.equal(rows.filter(row => row.kind === 'doubt').length, 1)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('doubt 限频：一天新增至多 6 条', async () => {
  const root = await mkdtemp(join(tmpdir(), 'reckon-limit-'))
  try {
    let added = 0
    for (let index = 0; index < DOUBT_DAILY_MAX + 2; index += 1) {
      const result = await reckonText('王语嫣', `第${index}回我读过红楼梦`, NOW + index * 60_000, { root, home: TEMP_HOME })
      added += result.doubts.length
    }
    assert.equal(added, DOUBT_DAILY_MAX)
    const rows = await readTrace(root, '王语嫣', 24 * 30, NOW + 3600_000)
    assert.equal(rows.filter(row => row.kind === 'doubt').length, DOUBT_DAILY_MAX)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('imagined / subjective 不记疑', async () => {
  const root = await mkdtemp(join(tmpdir(), 'reckon-no-doubt-'))
  try {
    const touch = await reckonText('王语嫣', '你刚才抱了我', NOW, { root, home: TEMP_HOME })
    assert.equal(touch.claims.length, 1)
    assert.equal(touch.claims[0].kind, 'imagined')
    assert.equal(touch.verdicts[0].state, 'not_checkable')
    assert.equal(touch.doubts.length, 0)
    const guess = await reckonText('王语嫣', '我猜他喜欢我', NOW, { root, home: TEMP_HOME })
    assert.equal(guess.claims[0].kind, 'subjective')
    assert.equal(guess.verdicts[0].state, 'not_checkable')
    assert.equal(guess.doubts.length, 0)
    const rows = await readTrace(root, '王语嫣', 24 * 30, NOW + 3600_000)
    assert.equal(rows.filter(row => row.kind === 'doubt').length, 0)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('反思素材：近 24h 最多 3 条 doubt，一句原文', () => {
  const rows = [1, 2, 3, 4].map((n) => ({
    at: NOW - n * 60_000, kind: 'doubt', summary: `对不上：第${n}条`,
  }))
  const line = doubtMaterial(rows, NOW)
  assert.match(line, /^这一阵有这几处对不上：/)
  assert.equal(line.split('；').length, 3)
  assert.ok(!line.includes('第4条'))
  assert.equal(doubtMaterial(rows, NOW + 48 * 3600_000), '')
  assert.equal(doubtMaterial([{ at: NOW, kind: 'speak', summary: '普通的话' }], NOW), '')
})

test('接线（源码）：speakInPlace 异步对账；reflectNow 摆素材；不改提示词段', async () => {
  const index = await readFile(join(ROOT, 'src', 'index.ts'), 'utf8')
  assert.match(index, /void reckonText\(entityId, clean, Date\.now\(\)\)/)
  assert.ok(index.includes('world.check entity='))
  assert.ok(index.includes('claims=${result.claims.length} doubts=${result.doubts.length}'))
  assert.ok(index.includes('doubtMaterial(traces, now)'))
  /** 提示词段数没动（62 / 80）——doubt 只进反思素材，不进正文。 */
  assert.equal(SELF_PARTS.length, 62)
  assert.equal(CONTEXT_PARTS.length, 80)
  assert.ok(!index.includes("id: 'aboutHim'"))
})

test('help：服务端只写一条 heard trace，不改 fall/home/饭水', async () => {
  const index = await readFile(join(ROOT, 'src', 'index.ts'), 'utf8')
  const start = index.indexOf("path: '/copilot/world/room/help'")
  assert.ok(start >= 0)
  const end = index.indexOf('const offPlaces', start)
  assert.ok(end > start)
  const route = index.slice(start, end)
  assert.ok(route.includes("kind: 'heard'"))
  assert.ok(route.includes('他喊了我一声：「撑住，起来。」'))
  assert.ok(route.includes("const line = '你喊了她一声——她听见了。'"))
  assert.ok(route.includes('{ ok: true, line, target: whoever }'))
  for (const forbidden of ['writeLife(', 'writeHome(', 'satisfy(', 'isSpoiled(', 'REVIVE_HUNGER', 'REVIVE_THIRST', 'fall:']) {
    assert.ok(!route.includes(forbidden), `help 路由不该有 ${forbidden}`)
  }
})

test('UI：两个屋子页的按钮都改叫「喊她一声」，id / data 属性保留', async () => {
  const roomChat = await readFile(join(ROOT, 'src', 'client', 'RoomChat.jsx'), 'utf8')
  const worldPage = await readFile(join(ROOT, 'src', 'world-page.ts'), 'utf8')
  assert.ok(roomChat.includes('喊她一声'))
  assert.ok(roomChat.includes('data-ui-copilot="room-help"'))
  assert.match(roomChat, />\s*喊她一声\s*<\/button>/)
  assert.ok(!/>\s*搭把手\s*</.test(roomChat))
  assert.ok(worldPage.includes('>喊她一声<'))
  assert.ok(worldPage.includes('id="room-help"'))
  assert.ok(!/>\s*搭把手\s*</.test(worldPage))
  assert.ok(!roomChat.includes('没扶起来'))
  assert.ok(!worldPage.includes('没扶起来'))
})

test('小件：数字解析与时间窗', () => {
  assert.equal(parseCount('5'), 5)
  assert.equal(parseCount('五'), 5)
  assert.equal(parseCount('十五'), 15)
  assert.equal(parseCount('二十'), 20)
  const today = whenWindow('今天', NOW)
  const yesterday = whenWindow('昨天', NOW)
  assert.ok(today.from <= NOW && NOW < today.to)
  assert.equal(yesterday.to, today.from)
})
