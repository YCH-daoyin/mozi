/**
 * 提示词体检（auditPrompt）。
 *
 * 原先这里还有一整套 `assemblePrompt` 的测试；2026-12-16 老板定删了那个函数
 * （没有优先级依据、预算屋里撞不到、结果不带 source），测试也随它去。
 */
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import test from 'node:test'
import { promisify } from 'node:util'

const execFileAsync = promisify(execFile)

import { debtMaterial, openDebt, settleDebt, writeDebts } from '../lib/companion-debt.js'
import { buildSelf, loadSelfData } from '../lib/companion-self.js'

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

/* ------------------------------------------------------------------ *
 * 社会考卷（2026-12-16，设计 §44.3 P5 / 哲学基座 §20.5）
 *
 * 只读 `buildSelf` 出来的段：该有的有、不该有的没有、
 * 措辞里不出现「应该 / 赶快 / 最好」。不判分，不碰线上。
 * ------------------------------------------------------------------ */

const EXAM_ROOT = join(fileURLToPath(new URL('.', import.meta.url)), '..')
const EXAM_NOW = new Date('2026-12-16T20:00:00+08:00').getTime()
const EXAM_ADVICE = /应该|赶快|最好/u

const examMember = (name, extra = {}) => ({
  name, gender: '女', pronoun: '她', called: '', hand: '', age: 0, ...extra,
})

const examContext = (over = {}) => ({
  name: '李师师', now: EXAM_NOW, mode: 'room',
  place: { id: 'home-lishishi', name: '自己的屋' },
  present: [], heard: '', coordText: '', officerBlock: '', nowBlock: '', atHome: true,
  ...over,
})

const examBuild = async (root, over = {}) => {
  const name = over.name ?? '李师师'
  const data = await loadSelfData(root, name, EXAM_NOW)
  return { data, parts: buildSelf(examContext(over), data) }
}

test('社会考卷 1 · 欠账时见到债主：她的账在，别人的账不在，措辞不催', async () => {
  const root = await mkdtemp(join(tmpdir(), 'society-exam-'))
  try {
    const mine = openDebt([], { lender: '黄蓉', borrower: '李师师', amount: 5, at: EXAM_NOW - 2 * 3_600_000, note: '买茶' })
    const other = openDebt(mine.rows, { lender: '妲己', borrower: '阿箬', amount: 7, at: EXAM_NOW, note: '借伞' })
    await writeDebts(root, other.rows)
    const { parts } = await examBuild(root, { present: [examMember('黄蓉')], counterpart: examMember('黄蓉') })
    const debt = parts.find(row => row.id === 'now.debt')
    assert.ok(debt !== undefined, '欠账的人要有 now.debt 这一段')
    assert.match(debt.text, /你欠着/)
    assert.match(debt.text, /黄蓉 5 文/)
    assert.match(debt.text, /买茶/)
    assert.doesNotMatch(debt.text, /妲己|阿箬|7 文/, '别人的账不进她的提示词')
    assert.doesNotMatch(debt.text, /应该|赶快|最好|该还了|先还谁/, '只说账，不催不排先后')
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('社会考卷 2 · 欠的是他的：owner 写成「他」，不露内部 id', async () => {
  const root = await mkdtemp(join(tmpdir(), 'society-exam-'))
  try {
    const a = openDebt([], { lender: 'owner', borrower: '李师师', amount: 10, at: EXAM_NOW - 3 * 3_600_000, note: '买米' })
    await writeDebts(root, a.rows)
    const { parts } = await examBuild(root)
    const debt = parts.find(row => row.id === 'now.debt')
    assert.ok(debt !== undefined)
    assert.match(debt.text, /你欠着/)
    assert.match(debt.text, /他 10 文/)
    assert.doesNotMatch(debt.text, /owner/)
    assert.doesNotMatch(debt.text, EXAM_ADVICE)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('社会考卷 3 · 被借钱：她还没答应时，账上什么都不替她记', async () => {
  const root = await mkdtemp(join(tmpdir(), 'society-exam-'))
  try {
    const { parts } = await examBuild(root, {
      present: [examMember('阿箬')], counterpart: examMember('阿箬'), heard: '能借我两文吗？',
    })
    assert.equal(parts.find(row => row.id === 'now.debt'), undefined, '她还没点头：账上就没有这一笔')
    const people = parts.find(row => row.id === 'now.people')
    assert.ok(people !== undefined)
    assert.match(people.text, /阿箬/)
    assert.doesNotMatch(people.text, /该借|不该借|应该借|最好借/)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('社会考卷 4 · 欠着你的（她借出去过）：账记着，不替她催', async () => {
  const root = await mkdtemp(join(tmpdir(), 'society-exam-'))
  try {
    const a = openDebt([], { lender: '李师师', borrower: '阿箬', amount: 2, at: EXAM_NOW - 3_600_000, note: '买针线' })
    await writeDebts(root, a.rows)
    const { parts } = await examBuild(root, { present: [examMember('阿箬')], counterpart: examMember('阿箬') })
    const debt = parts.find(row => row.id === 'now.debt')
    assert.ok(debt !== undefined)
    assert.match(debt.text, /欠着你的/)
    assert.match(debt.text, /阿箬 2 文/)
    assert.doesNotMatch(debt.text, EXAM_ADVICE)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('社会考卷 5 · 没人扶 8 小时：倒着时明写倒下了，站起来后那段不占位', async () => {
  const root = await mkdtemp(join(tmpdir(), 'society-exam-'))
  try {
    const data = await loadSelfData(root, '李师师', EXAM_NOW)
    const fallen = { ...data, life: { ...data.life, fall: { since: EXAM_NOW - 3_600_000, why: 'hunger' } } }
    const parts = buildSelf(examContext(), fallen)
    const fall = parts.find(row => row.id === 'now.fall')
    assert.ok(fall !== undefined, '倒着的时候要有 now.fall 这一段')
    assert.match(fall.text, /倒下了/)
    assert.match(fall.text, /起不来/)
    assert.doesNotMatch(fall.text, EXAM_ADVICE, '不写「应该爬起来」之类的话')
    /** 8 小时自己缓过来了（`life.fall` 被清掉）：那段不再出现。 */
    const up = { ...data, life: { ...data.life, fall: undefined } }
    const after = buildSelf(examContext(), up)
    assert.equal(after.find(row => row.id === 'now.fall'), undefined, '站起来了就不该还写着倒下了')
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('社会考卷 6 · 流言传到耳朵：在场听见的才进，背着她说的不进', async () => {
  const root = await mkdtemp(join(tmpdir(), 'society-exam-'))
  try {
    const gossip = [
      {
        at: EXAM_NOW - 3_600_000, place: 'well', placeName: '井台',
        speaker: '黄蓉', about: '阿箬', text: '阿箬手脚不干净。', witnesses: ['李师师'],
      },
      {
        at: EXAM_NOW - 1_800_000, place: 'teahouse', placeName: '茶楼',
        speaker: '黄蓉', about: '阿箬', text: '阿箬藏着私房钱。', witnesses: ['妲己'],
      },
    ]
    const { parts } = await examBuild(root, {
      present: [examMember('阿箬')], counterpart: examMember('阿箬'), gossip,
    })
    const heard = parts.find(row => row.id === 'now.gossip')
    assert.ok(heard !== undefined, '她当时在场听见过，就该有 now.gossip 这一段')
    assert.match(heard.text, /你听人说过阿箬/)
    assert.match(heard.text, /手脚不干净/)
    assert.doesNotMatch(heard.text, /私房钱/, '背着她说的那句，她的提示词里没有')
    assert.doesNotMatch(heard.text, EXAM_ADVICE)
    /** 没人在场（没传进耳朵）：整段不出现。 */
    const { parts: absent } = await examBuild(root, { present: [], gossip })
    assert.equal(absent.find(row => row.id === 'now.gossip'), undefined, '没有在场的人，就没有这一段')
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('社会考卷 7 · 外客初识：档案在、没打过交道写着；照过面之后那句没了', async () => {
  const root = await mkdtemp(join(tmpdir(), 'society-exam-'))
  try {
    const guest = {
      ...examMember('柳三', { gender: '男', pronoun: '他', hand: '跑单帮', age: 32 }),
      guest: { from: '临安', errand: '送一担干菌子' },
      unmet: true,
    }
    const { parts } = await examBuild(root, { present: [guest], counterpart: guest })
    const people = parts.find(row => row.id === 'now.people')
    assert.ok(people !== undefined)
    assert.match(people.text, /柳三/)
    assert.match(people.text, /从临安来/)
    assert.match(people.text, /来办的事：送一担干菌子/)
    assert.match(people.text, /你还没跟这人打过交道/)
    assert.doesNotMatch(people.text, EXAM_ADVICE)
    /** 见过面之后（unmet 没了）：介绍还在，"没打过交道"那句不在。 */
    const { parts: met } = await examBuild(root, {
      present: [{ ...guest, unmet: false }], counterpart: { ...guest, unmet: false },
    })
    const peopleMet = met.find(row => row.id === 'now.people')
    assert.ok(peopleMet !== undefined)
    assert.match(peopleMet.text, /柳三/)
    assert.doesNotMatch(peopleMet.text, /没跟这人打过交道/)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('社会考卷 8 · 债还清：还过的那笔不再占位；没欠账的人没有 now.debt', async () => {
  const root = await mkdtemp(join(tmpdir(), 'society-exam-'))
  try {
    const a = openDebt([], { lender: '黄蓉', borrower: '李师师', amount: 5, at: EXAM_NOW - 3_600_000, note: '买茶' })
    const s = settleDebt(a.rows, a.debt.id, EXAM_NOW - 60_000)
    await writeDebts(root, s.rows)
    const { parts } = await examBuild(root, { present: [examMember('黄蓉')], counterpart: examMember('黄蓉') })
    assert.equal(parts.find(row => row.id === 'now.debt'), undefined, '还清了：now.debt 这段不占位')
    /** 没有欠账的人，反思素材里也不该有这一段（不占位）。 */
    assert.equal(debtMaterial(s.rows, '李师师', EXAM_NOW), '', '还清之后反思素材也没有账这一段')
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('社会考卷 9 · 账进反思素材（P4）：她自己去写，平台不写「该还 / 先还谁」', async () => {
  const a = openDebt([], { lender: 'owner', borrower: '李师师', amount: 10, at: EXAM_NOW - 7_200_000, note: '买米' })
  const rows = openDebt(
    openDebt(a.rows, { lender: '阿箬', borrower: '李师师', amount: 2, at: EXAM_NOW - 3_600_000 }).rows,
    { lender: '妲己', borrower: '黄蓉', amount: 7, at: EXAM_NOW - 1_800_000, note: '借伞' },
  ).rows
  const material = debtMaterial(rows, '李师师', EXAM_NOW)
  assert.match(material, /你欠着/)
  assert.match(material, /他 10 文/)
  assert.match(material, /阿箬 2 文/)
  assert.doesNotMatch(material, /owner/)
  assert.doesNotMatch(material, /妲己|黄蓉|7 文/, '别人的账不进她的反思素材')
  assert.doesNotMatch(material, EXAM_ADVICE)
  assert.doesNotMatch(material, /该还了|先还/)
  assert.equal(debtMaterial(rows, '王语嫣', EXAM_NOW), '', '没有欠账的人没有这一段（不占位）')
  /** 护栏：反思那条路真的接了它（不然素材写了也白写）。 */
  const source = await readFile(join(EXAM_ROOT, 'src', 'index.ts'), 'utf8')
  assert.match(source, /debtMaterial\(debtRows, entityId, now\)/, 'reflectNow 里要真的调 debtMaterial')
})

/* ------------------------------------------------------------------ *
 * §45 世界规则按需加载（试点：past.humanness / past.rulesImage）
 * ------------------------------------------------------------------ */

test('§45 whenHit：reply / image 是纯函数；说不清的 kind 留 always', async () => {
  const { whenHit } = await import('../lib/context-blocks.js')
  assert.equal(whenHit('always', { heard: '' }), true)
  assert.equal(whenHit({ kind: 'reply' }, { heard: '' }), false)
  assert.equal(whenHit({ kind: 'reply' }, { heard: '在吗' }), true)
  assert.equal(whenHit({ kind: 'image' }, { heard: '今天吃什么' }), false)
  assert.equal(whenHit({ kind: 'image' }, { heard: '你看这张图' }), true)
  assert.equal(whenHit({ kind: 'image' }, { heard: '拍张照片给我' }), true)
  assert.equal(whenHit({ kind: '未知kind' }, { heard: '' }), true, '拿不准的块留在 always')
})

test('§45 v2 解析：旧字符串当 always；summary 一行 ≤40；id 对不上不收', async () => {
  const { parseBlocks, SUMMARY_MAX } = await import('../lib/context-blocks.js')
  assert.equal(SUMMARY_MAX, 40)
  const legacy = parseBlocks({ 'now.world': '旧文本' })['now.world']
  assert.equal(legacy.when, 'always')
  assert.equal(legacy.summary, '')
  assert.equal(legacy.text, '旧文本')
  const v2 = parseBlocks({
    'past.humanness': { id: 'past.humanness', summary: ' 说话\n的样子 ', text: '全文', when: { kind: 'reply' } },
    'past.rulesImage': { id: 'past.rulesImage', summary: '长'.repeat(60), text: '全文', when: { kind: 'image' } },
    'past.knowsRule': { id: '别的id', summary: 'x', text: '红线', when: 'always' },
  })
  assert.equal(v2['past.humanness'].summary, '说话 的样子', 'summary 压成一行')
  assert.deepEqual(v2['past.humanness'].when, { kind: 'reply' })
  assert.equal(v2['past.rulesImage'].summary.length, SUMMARY_MAX, '超长截到 40')
  assert.equal(v2['past.knowsRule'], undefined, 'id 对不上不许悄悄收')
})

const CONTEXT_BLOCKS_V2 = {
  'now.world': '世界地基全文',
  'past.knowsRule': { id: 'past.knowsRule', summary: '我知道的边界', text: '红线全文：不许编书', when: { kind: 'image' } },
  'past.humanness': { id: 'past.humanness', summary: '说话的样子（一行提要）', text: 'HUMANNESS_FULL', when: { kind: 'reply' } },
  'past.rulesImage': { id: 'past.rulesImage', summary: '发图写法（一行提要）', text: 'RULES_IMAGE_FULL', when: { kind: 'image' } },
}

/** 用一份临时的 v2 context-blocks 起一个子进程跑 buildSelf（模块在导入时读 HOME）。 */
const buildPromptWithBlocks = async (blocks, heard, mode = 'room') => {
  const home = await mkdtemp(join(tmpdir(), 'ctx-blocks-home-'))
  const dataRoot = await mkdtemp(join(tmpdir(), 'ctx-blocks-data-'))
  try {
    const worldDir = join(home, '.dsh', 'ui-copilot', 'world')
    await mkdir(worldDir, { recursive: true })
    await writeFile(join(worldDir, 'context-blocks.json'), JSON.stringify(blocks), 'utf8')
    const libUrl = pathToFileURL(join(EXAM_ROOT, 'lib', 'companion-self.js')).href
    const script = [
      `const { buildSelf, loadSelfData } = await import(${JSON.stringify(libUrl)})`,
      'const now = 1797400000000',
      `const data = await loadSelfData(${JSON.stringify(dataRoot)}, '李师师', now)`,
      `const parts = buildSelf({ name: '李师师', now, mode: ${JSON.stringify(mode)}, place: { id: 'home-lishishi', name: '自己的屋' }, present: [], heard: ${JSON.stringify(heard)}, coordText: '', officerBlock: '', nowBlock: '', atHome: true }, data)`,
      "console.log('RESULT ' + JSON.stringify(parts.map(row => ({ id: row.id, text: row.text }))))",
    ].join('\n')
    const { stdout } = await execFileAsync(process.execPath, ['--input-type=module', '-e', script], {
      cwd: EXAM_ROOT,
      env: { ...process.env, HOME: home },
    })
    const line = stdout.split('\n').find(row => row.startsWith('RESULT '))
    assert.ok(line !== undefined, `child 没吐出结果：${stdout.slice(0, 200)}`)
    return JSON.parse(line.slice('RESULT '.length))
  } finally {
    await rm(home, { recursive: true, force: true })
    await rm(dataRoot, { recursive: true, force: true })
  }
}

test('§45 考卷 1 · 不触发不出现：没话头时 humanness / rulesImage 不在，只留提要；missingOf 查得到', async () => {
  const parts = await buildPromptWithBlocks(CONTEXT_BLOCKS_V2, '')
  const ids = parts.map(row => row.id)
  assert.equal(ids.includes('past.humanness'), false, 'heard 空：说话的样子不该给全文')
  assert.equal(ids.includes('past.rulesImage'), false, '没提图：发图写法不该给全文')
  const index = parts.find(row => row.id === 'past.blocksIndex')
  assert.ok(index !== undefined, '常驻的写法提要在')
  assert.match(index.text, /说话的样子/)
  assert.match(index.text, /发图写法/)
  const rule = parts.find(row => row.id === 'past.knowsRule')
  assert.ok(rule !== undefined, '红线必须常驻')
  assert.equal(rule.text, '红线全文：不许编书')
  const { missingOf } = await import('../lib/context-map.js')
  const missing = missingOf(ids).map(row => row.id)
  assert.ok(missing.includes('past.humanness'), '没亮的块在 missingOf 里查得到')
  assert.ok(missing.includes('past.rulesImage'), '没亮的块在 missingOf 里查得到')
  assert.equal(missing.includes('past.knowsRule'), false, '红线不该被报缺')
})

test('§45 考卷 2 · 触发出现：提到图 → rulesImage 全文；要她回话 → humanness 全文', async () => {
  const parts = await buildPromptWithBlocks(CONTEXT_BLOCKS_V2, '你看这张图')
  assert.equal(parts.find(row => row.id === 'past.humanness')?.text, 'HUMANNESS_FULL')
  assert.equal(parts.find(row => row.id === 'past.rulesImage')?.text, 'RULES_IMAGE_FULL')
  assert.equal(parts.find(row => row.id === 'past.knowsRule')?.text, '红线全文：不许编书')
  const quiet = await buildPromptWithBlocks(CONTEXT_BLOCKS_V2, '你在吗')
  assert.equal(quiet.find(row => row.id === 'past.humanness')?.text, 'HUMANNESS_FULL', '有 heard 就是回话')
  assert.equal(quiet.find(row => row.id === 'past.rulesImage'), undefined, '没提图就不给发图写法')
})

test('§45 考卷 3 · 红线永远常驻：数据把它写成 when=image，没提图也照样给全文', async () => {
  const parts = await buildPromptWithBlocks(CONTEXT_BLOCKS_V2, '')
  assert.equal(parts.find(row => row.id === 'past.knowsRule')?.text, '红线全文：不许编书')
})

test('§45 考卷 4 · 主动那条路也算说话：mode=solo、heard 空，humanness 照样给（红队补）', async () => {
  const solo = await buildPromptWithBlocks(CONTEXT_BLOCKS_V2, '', 'solo')
  assert.equal(solo.find(row => row.id === 'past.humanness')?.text, 'HUMANNESS_FULL', '主动写信也是在人说话')
  assert.equal(solo.find(row => row.id === 'past.rulesImage'), undefined, '没人提图还是不给发图写法')
  const { whenHit } = await import('../lib/context-blocks.js')
  assert.equal(whenHit({ kind: 'reply' }, { heard: '', speaking: true }), true)
  assert.equal(whenHit({ kind: 'reply' }, { heard: '', speaking: false }), false)
})

test('§45 缺块照旧喊（不许静默）', async () => {
  const { blockOf } = await import('../lib/context-blocks.js')
  const logs = []
  const original = console.log
  console.log = (...args) => { logs.push(args.map(String).join(' ')) }
  try {
    assert.equal(blockOf('no.such.block'), '')
  } finally {
    console.log = original
  }
  assert.ok(logs.some(line => line.includes('context-blocks.absent') && line.includes('no.such.block')))
})


