/**
 * **成员档案：她对面站着的人是谁。**
 *
 * 2026-12-14 井台那场：黄蓉把李师师称作"他"。
 * 查下来不是模型笨——提示词里只有名字和原话，**没有一个字说她是个女人**。
 *
 * 这一组测试钉四件事：
 * 一、性别从角色包读，**读得到就用，读不到就不猜**；
 * 二、没档案的人只给名字，并且明说"别替他定性别"；
 * 三、进屋说话时这一段真的进了她的提示词（不再只是 `speakInPlace` 末尾一句）；
 * 四、她自己不在"屋里的人"名单里（她不会把自己当旁人）。
 */
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import {
  acquaintanceLine,
  activeGuests,
  advanceGuests,
  ageWord,
  blankMember,
  ensureGuests,
  groupPronoun,
  guestMember,
  guestsAt,
  guestStopAt,
  knownPrompt,
  meetGuests,
  memberLine,
  memberOf,
  membersOf,
  peoplePrompt,
  pronounOf,
  readGuests,
  seedGuests,
  GUEST_REVISIT_GAP_MS,
  withGuestPresence,
  writeGuests,
} from '../lib/companion-members.js'
import { buildSelf, loadSelfData } from '../lib/companion-self.js'
import { readEdges } from '../lib/companion-edges.js'
import { readLife } from '../lib/companion-life.js'
import { readPresence, writePresence } from '../lib/companion-place.js'
import { readWorldEvents } from '../lib/companion-world-log.js'

const NOW = new Date('2026-12-14T16:00:00+08:00').getTime()

test('性别从角色包读：李师师是女的，别人该说"她"', async () => {
  const member = await memberOf('李师师')
  assert.ok(member !== undefined, '角色包里有李师师')
  assert.equal(member.gender, '女')
  assert.equal(member.pronoun, '她')
  assert.equal(member.age, 24)
  assert.equal(member.hand, '嗓子')
  /** 称谓也是事实：她的示例对话里客人就叫"李姑娘"。 */
  assert.equal(member.called, '李姑娘')
})

test('性别是"男"就用"他"，不是一律"她"', async () => {
  const member = await memberOf('欧阳克')
  assert.ok(member !== undefined)
  assert.equal(member.pronoun, '他')
})

test('没有角色包的人：返回 undefined，不编一份档案', async () => {
  /** 作坊里的岗位没有角色包——他们在世界里，但没有册。 */
  assert.equal(await memberOf('剪辑'), undefined)
  assert.equal(await memberOf(''), undefined)
})

test('一批人里，没档案的按"只有名字"补上（在场是事实，不许抹掉）', async () => {
  const rows = await membersOf(['李师师', '剪辑', ''])
  assert.equal(rows.length, 2, '空名字要跳过')
  assert.equal(rows[0].pronoun, '她')
  assert.equal(rows[1].name, '剪辑')
  assert.equal(rows[1].gender, '')
  assert.equal(rows[1].pronoun, '')
})

test('档案写成话：只写册上有的，一个形容词都不加', () => {
  const line = memberLine({
    name: '李师师', gender: '女', pronoun: '她', called: '李姑娘', hand: '嗓子', age: 24,
  })
  assert.equal(line, '- 李师师（女，二十四岁，嗓子）：旁人叫她「李姑娘」；说到她用「她」。')
  /** 没有性别的人，句子里不出现"她/他"。 */
  const blank = memberLine(blankMember('剪辑'))
  assert.equal(blank, '- 剪辑')
})

test('提示词里明说：没登记的人别替他定性别', () => {
  const text = peoplePrompt([blankMember('剪辑'), blankMember('美术')])
  assert.match(text, /档案上没有登记/)
  assert.match(text, /别替他们定性别/)
  /** 只有名字的人，不许被写成"女/男"。 */
  assert.doesNotMatch(text, /剪辑（[男女]/)
})

test('没人就没有这一段（不占位、不写"暂无"）', () => {
  assert.equal(peoplePrompt([]), '')
})

test('复数代词按档案来：两个女人是"她们"，一个人是"她"', async () => {
  const rows = await membersOf(['黄蓉', '李师师'])
  assert.equal(groupPronoun(rows), '她们')
  /** 混着没登记的人，用中文的默认"他们"。 */
  assert.equal(groupPronoun([...rows, blankMember('剪辑')]), '他们')
  /**
   * 屋里只有一个人：不许说"她们"。
   * 实测第一版就写了"这屋里还有 黄蓉，她们听得见"——听着像闹鬼。
   */
  assert.equal(groupPronoun([rows[0]]), '她')
  assert.equal(groupPronoun([blankMember('剪辑')]), '他们')
})

test('岁数写成话里能念的样子', () => {
  assert.equal(ageWord(24), '二十四岁')
  assert.equal(ageWord(19), '十九岁')
  assert.equal(ageWord(10), '十岁')
  assert.equal(ageWord(30), '三十岁')
  assert.equal(ageWord(0), '')
})

test('性别 → 代词：不认识的性别不猜', () => {
  assert.equal(pronounOf('女'), '她')
  assert.equal(pronounOf('男'), '他')
  assert.equal(pronounOf(''), '')
  assert.equal(pronounOf('其他'), '')
})

test('屋里说话：这一段真进了她的提示词，且她自己不在名单里', async () => {
  const root = await mkdtemp(join(tmpdir(), 'members-'))
  try {
    const data = await loadSelfData(root, '李师师', NOW)
    const parts = buildSelf({
      name: '李师师',
      now: NOW,
      mode: 'room',
      place: { id: 'home-lishishi', name: '自己的屋' },
      /** 名录里连她自己一起塞进来——她不该把自己当旁人。 */
      present: await membersOf(['李师师', '黄蓉', '剪辑']),
      heard: '这半张桌空了一晚上',
      coordText: '',
      officerBlock: '',
      nowBlock: '',
      atHome: true,
    }, data)
    const part = parts.find(row => row.id === 'now.people')
    assert.ok(part !== undefined, '应该有 now.people 段')
    assert.match(part.text, /【这屋里的人】/)
    assert.match(part.text, /- 黄蓉（女，十九岁）：说到她用「她」。/)
    /** 她自己不能在名单里。 */
    assert.doesNotMatch(part.text, /李师师/)
    /** 没档案的人只给名字。 */
    assert.match(part.text, /- 剪辑/)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('屋里只有他：没有 now.people 段', async () => {
  const root = await mkdtemp(join(tmpdir(), 'members-empty-'))
  try {
    const data = await loadSelfData(root, '李师师', NOW)
    const parts = buildSelf({
      name: '李师师',
      now: NOW,
      mode: 'room',
      place: { id: 'home-lishishi', name: '自己的屋' },
      present: [],
      heard: '睡了吗',
      coordText: '',
      officerBlock: '',
      nowBlock: '',
      atHome: true,
    }, data)
    assert.equal(parts.find(row => row.id === 'now.people'), undefined)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('往来写成账：见过几回、谁先开口——不许出现"朋友/熟人/亲近"', async () => {
  const member = await memberOf('李师师')
  const row = {
    member,
    firstAt: NOW - 30 * 86_400_000,
    lastAt: NOW - 3 * 3_600_000,
    count: 8,
    letters: 2,
    talks: 6,
    lastFrom: '我',
  }
  const line = acquaintanceLine(row, NOW, '我')
  assert.match(line, /^- 李师师（女，二十四岁，嗓子），旁人叫她「李姑娘」/)
  assert.match(line, /当面说过 6 回、通过 2 封信/)
  assert.match(line, /最近一回：3 个钟头前/)
  assert.match(line, /上回是你先开的口/)
  /** 界线：平台不替她算亲疏。 */
  assert.doesNotMatch(line, /朋友|熟人|亲近|要好/)
  /** 对方先开口时按性别说"她"。 */
  assert.match(acquaintanceLine({ ...row, lastFrom: '李师师' }, NOW, '我'), /上回是她先开的口/)
})

test('认得的人：只给账；心里空时才说"想说话就去找"，且不点名找谁', async () => {
  const member = await memberOf('黄蓉')
  const rows = [{ member, firstAt: NOW - 1_000, lastAt: NOW - 60_000, count: 3, letters: 0, talks: 3, lastFrom: '黄蓉' }]
  const plain = knownPrompt(rows, NOW, '我')
  assert.match(plain, /【你认得的人】/)
  assert.match(plain, /算不算朋友，你心里自有数/)
  assert.doesNotMatch(plain, /send_to/)

  const lonely = knownPrompt(rows, NOW, '我', { lonely: true, canLetter: true })
  /** 标题不跟着空不空改：井台那一场屋里有人，标题却写"屋里空"，第一句就是假的。 */
  assert.match(lonely, /【你认得的人】/)
  assert.doesNotMatch(lonely, /屋里空/)
  assert.match(lonely, /send_to/)
  /** 不点名该找谁——那是她的选择。 */
  assert.doesNotMatch(lonely, /给黄蓉写|找黄蓉/)
})

test('屋里说话：想找人也不提留话那只手（她手上没有它）', async () => {
  const member = await memberOf('黄蓉')
  const rows = [{ member, firstAt: NOW - 1_000, lastAt: NOW - 60_000, count: 3, letters: 0, talks: 3, lastFrom: '黄蓉' }]
  const inRoom = knownPrompt(rows, NOW, '我', { lonely: true, canLetter: false })
  assert.doesNotMatch(inRoom, /send_to/)
  assert.match(inRoom, /这会儿你们在一处/)
})

test('没有任何往来：这一段一个字都不给', () => {
  assert.equal(knownPrompt([], NOW, '我'), '')
})

test('认得的人只列了前几条：明说总数与没列出来的那几位', async () => {
  const member = await memberOf('黄蓉')
  const rows = [{ member, firstAt: NOW - 1_000, lastAt: NOW - 60_000, count: 3, letters: 0, talks: 3, lastFrom: '黄蓉' }]

  const partial = knownPrompt(rows, NOW, '我', { total: 6 })
  assert.match(partial, /这里只列了最近有来往的 1 位/)
  assert.match(partial, /跟你有过来往的一共 6 位/)
  assert.match(partial, /另外 5 位没列出来/)
  /** 别把窗口当全图：不许写"一共就这 1 位"。 */
  assert.doesNotMatch(partial, /一共就这/ )

  /** 全量都在列时，不许多一句废话。 */
  assert.doesNotMatch(knownPrompt(rows, NOW, '我', { total: 1 }), /没列出来/)
  /** 没传 total 的老调用（测试/旁路）保持原样。 */
  assert.doesNotMatch(knownPrompt(rows, NOW, '我'), /没列出来/)
})

test('buildSelf 把总人数交给 knownPrompt：窗口外还有人，会明说', async () => {
  const root = await mkdtemp(join(tmpdir(), 'members-total-'))
  try {
    const data = await loadSelfData(root, '李师师', NOW)
    const member = await memberOf('黄蓉')
    const row = {
      member,
      firstAt: NOW - 1_000,
      lastAt: NOW - 60_000,
      count: 3,
      letters: 0,
      talks: 3,
      lastFrom: '黄蓉',
    }
    const parts = buildSelf({
      name: '李师师',
      now: NOW,
      mode: 'room',
      place: { id: 'home-lishishi', name: '自己的屋' },
      present: [],
      acquaintances: [row],
      acquaintancesTotal: 6,
      heard: '在吗',
      coordText: '',
      officerBlock: '',
      nowBlock: '',
      atHome: true,
    }, data)
    const part = parts.find(row => row.id === 'past.acquaintances')
    assert.ok(part !== undefined, '应该有 past.acquaintances 段')
    assert.match(part.text, /一共 6 位/)
    assert.match(part.text, /另外 5 位没列出来/)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('对面不是老板：不摆"你跟他"那一档，也不写老板的坐标', async () => {
  const root = await mkdtemp(join(tmpdir(), 'members-counterpart-'))
  try {
    const data = await loadSelfData(root, '金镶玉', NOW)
    const base = {
      name: '金镶玉',
      now: NOW,
      mode: 'room',
      place: { id: 'well', name: '井台' },
      present: await membersOf(['李师师']),
      heard: '镶玉姐，你那坛子底下还压着我一张契不？',
      coordText: '',
      officerBlock: '',
      nowBlock: '',
      atHome: false,
    }
    /** 跟老板说话：有【你跟他】。 */
    const withOwner = buildSelf(base, data)
    assert.ok(withOwner.some(row => row.id === 'past.relation'), '跟他说话时该有关系档')
    /**
     * 跟别的成员说话：不摆关系档。
     * 实测（2026-12-14 17:4x）把老板的坐标当成了对面，金镶玉答"我叫赵甲"。
     */
    const withMate = buildSelf({ ...base, counterpart: await memberOf('李师师') }, data)
    assert.equal(withMate.find(row => row.id === 'past.relation'), undefined)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('信上写清谁写的、什么时候写的（否则她只能从字里猜）', async () => {
  const root = await mkdtemp(join(tmpdir(), 'members-letter-'))
  try {
    const data = await loadSelfData(root, '李师师', NOW)
    data.letters = [{
      id: 1, from: '黄蓉', to: '李师师', at: NOW - 40 * 60_000,
      text: '你上回说的那家书铺我去瞧了。', intent: 'ask', readAt: 0, repliedAt: 0,
    }]
    const parts = buildSelf({
      name: '李师师',
      now: NOW,
      mode: 'room',
      place: { id: 'home-lishishi', name: '自己的屋' },
      present: [],
      heard: '在吗',
      coordText: '',
      officerBlock: '',
      nowBlock: '',
      atHome: true,
    }, data)
    const part = parts.find(row => row.id === 'now.letter')
    assert.ok(part !== undefined, '应该有 now.letter 段')
    assert.match(part.text, /- 黄蓉，\d{2}:\d{2}：「你上回说的那家书铺我去瞧了。」（这是在问你一件事）/)
    /** 实话：写的人不知道她读没读——别让她以为对方在等她当场回。 */
    assert.match(part.text, /写的人不知道你读没读/)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('认得的人里带上她自己那一半：档位、她说过的那句话', async () => {
  const member = await memberFor()
  const row = {
    member,
    firstAt: NOW - 30 * 86_400_000,
    lastAt: NOW - 2 * 3_600_000,
    count: 40, letters: 3, talks: 37, lastFrom: '黄蓉',
    stage: 'familiar',
    note: '她约我晌午后的茶楼坐坐，我就提早到了。',
    regard: 0.4,
  }
  const line = acquaintanceLine(row, NOW, '李师师')
  assert.match(line, /你们算「熟了」/)
  assert.match(line, /你心里对她：她约我晌午后的茶楼坐坐，我就提早到了。/)
  /** 有她自己的原话，就不用档位词顶替。 */
  assert.doesNotMatch(line, /还算认可/)

  /** 只有看法、没有原话：按词说，不摆数字。 */
  const onlyRegard = acquaintanceLine({ ...row, note: undefined, regard: -0.5 }, NOW, '李师师')
  assert.match(onlyRegard, /你心里对她：留着三分防备/)
  assert.doesNotMatch(onlyRegard, /-0\.5/)

  /** 什么都还没有：一句都不编。 */
  const bare = acquaintanceLine({ ...row, stage: undefined, note: undefined, regard: undefined }, NOW, '李师师')
  assert.doesNotMatch(bare, /你们算|你心里/)
})

test('账本读崩了要留痕：坏文件记一笔，本来没有的不出声', async () => {
  const root = await mkdtemp(join(tmpdir(), 'selfdata-failed-'))
  try {
    /** 一、本来就没有这些账：安静。 */
    const quiet = await loadSelfData(root, '李师师', NOW)
    assert.deepEqual(quiet.failed, [], `本来没有的账不许报：${JSON.stringify(quiet.failed)}`)

    /** 二、坏 JSON / 坏行：要留痕，带账名、文件名和错话。 */
    await mkdir(join(root, '李师师'), { recursive: true })
    await writeFile(join(root, '李师师', 'home.json'), '{ 不是 JSON', 'utf8')
    await writeFile(join(root, '李师师', 'skills.jsonl'), '{"id":"a","name":"算账"}\n坏行\n', 'utf8')
    const broken = await loadSelfData(root, '李师师', NOW)
    const accounts = broken.failed.map(row => row.account)
    assert.ok(accounts.includes('home'), `坏掉的 home.json 要留痕：${JSON.stringify(accounts)}`)
    assert.ok(accounts.includes('skills'), 'skills.jsonl 里坏行要留痕')
    const home = broken.failed.find(row => row.account === 'home')
    assert.ok(home !== undefined)
    assert.match(home.file, /home\.json$/)
    assert.match(home.detail, /解析失败/)

    /** 三、正常的账照常读，且一个字都不报。 */
    await writeFile(join(root, '李师师', 'home.json'), JSON.stringify({ water: 2, rice: 3, firewood: 4 }), 'utf8')
    await writeFile(join(root, '李师师', 'skills.jsonl'), '{"id":"a","name":"算账"}\n', 'utf8')
    const healthy = await loadSelfData(root, '李师师', NOW)
    assert.deepEqual(healthy.failed, [], '正常的文件不许报')
    assert.equal(healthy.skills.length, 1)
    assert.equal(healthy.home.water, 2)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

/** 取一个档案（这里只关心性别代词）。 */
async function memberFor() {
  const member = await memberOf('黄蓉')
  assert.ok(member !== undefined)
  return member
}

/* ------------------------------------------------------------------ *
 * 第四步 · 陌生人（外客 / 初识，2026-12-16）
 * ------------------------------------------------------------------ */

test('第四步·陌生人：外客真的存在——有名有姓有去处，有自己的事，窗口一过就不在', async () => {
  const seeded = seedGuests(NOW)
  assert.ok(seeded.length >= 1, '世界里得有真的外客，不能只有一条规则')
  for (const guest of seeded) {
    assert.ok(guest.name !== '' && guest.place !== '', '外客要有名字、有去处')
    assert.ok(guest.from !== '' && guest.errand !== '', '外客有自己的来处和要办的事（操心的判据）')
  }
  const root = await mkdtemp(join(tmpdir(), 'guests-'))
  try {
    const first = await ensureGuests(root, NOW)
    assert.equal(first.length, seeded.length)
    const again = await readGuests(root)
    assert.deepEqual(again, first, '头一回放进去以后，再读不许重放')
    const here = guestsAt(again, 'teahouse', NOW)
    assert.ok(here.length >= 1, '此刻茶楼里该有位外客')
    assert.ok(activeGuests(again, NOW + 60_000).length >= 1)
    assert.equal(activeGuests(again, NOW + 100 * 24 * 3_600_000).length, 0, '窗口过了就不在场所里了')
    /** 手写一份空账时要能读回来（坏行跳过，不编）。 */
    await writeGuests(root, [{ id: 'x', name: '某人', gender: '男', age: 30, hand: '', from: '', errand: '', place: 'street', since: NOW, until: 0 }])
    const simple = await readGuests(root)
    assert.equal(simple.length, 1)
    assert.equal(simple[0].name, '某人')
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('外客并进 presence：同处的人才看得见，走了就不在；不写回原表', () => {
  const guests = seedGuests(NOW)
  const resident = { 黄蓉: { place: 'teahouse', since: NOW, why: '', until: 0, from: 'room' } }
  const merged = withGuestPresence(resident, guests, NOW)
  assert.equal(merged['黄蓉'].place, 'teahouse')
  const shen = guests.find(guest => guest.name === '沈姑')
  assert.ok(shen !== undefined)
  assert.equal(merged[shen.name]?.place, shen.place)
  const later = withGuestPresence(resident, guests, NOW + 100 * 24 * 3_600_000)
  assert.equal(later[shen.name], undefined, '走了就不在')
  assert.deepEqual(Object.keys(resident), ['黄蓉'], '不许改原来那份 presence')
})

test('初识变成一段关系：同处一屋就记一条"见过一面"的边，她心里落"还生"档', async () => {
  const root = await mkdtemp(join(tmpdir(), 'guests-meet-'))
  try {
    const guests = seedGuests(NOW)
    const shen = guests.find(guest => guest.place === 'teahouse')
    assert.ok(shen !== undefined)
    await writePresence(root, { 黄蓉: { place: shen.place, since: NOW, why: '', until: 0, from: 'room' } })
    const met = await meetGuests(root, guests, ['黄蓉'], NOW)
    assert.ok(met.some(row => row.who === '黄蓉' && row.guest === shen.name && row.first === true))
    const edges = await readEdges(root)
    const edge = edges.find(row => (row.a === '黄蓉' && row.b === shen.name) || (row.a === shen.name && row.b === '黄蓉'))
    assert.ok(edge !== undefined, '初识要在客观账上有一条边')
    assert.equal(edge.firstAt, NOW)
    assert.equal(edge.count, 0, '还没说过话')
    assert.equal(edge.talks, 0)
    assert.equal(edge.letters, 0)
    const life = await readLife(root, '黄蓉', NOW)
    assert.equal(life.relations[shen.name]?.stage, 'stranger', '心里那一份落在还生档')
    assert.equal(life.relations[shen.name]?.since, NOW)
    /** 第二回不再改（初识只有一次），账上也只有这一条边。 */
    const again = await meetGuests(root, guests, ['黄蓉'], NOW + 60_000)
    assert.ok(!again.some(row => row.first))
    assert.equal((await readEdges(root)).length, 1)
    /** 没同处的人不算见过。 */
    const other = await meetGuests(root, guests, ['李师师'], NOW)
    assert.ok(!other.some(row => row.who === '李师师' && row.first))
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('只见面没说话：账上不写"0 回"，写"见过一面，还没说过话"', () => {
  const shen = seedGuests(NOW).find(guest => guest.place === 'teahouse')
  assert.ok(shen !== undefined)
  const member = guestMember(shen)
  const line = acquaintanceLine({
    member, firstAt: NOW - 5 * 60_000, lastAt: NOW - 5 * 60_000,
    count: 0, letters: 0, talks: 0, lastFrom: '',
  }, NOW, '黄蓉')
  assert.match(line, /见过一面，还没说过话/)
  assert.doesNotMatch(line, /来往过 0 回|上回是/)
  assert.match(line, /沈姑/)
  assert.match(line, /从府城来/)
  const people = peoplePrompt([{ ...member, unmet: true }])
  assert.match(people, /从府城来/)
  assert.match(people, /来办的事/)
  assert.match(people, /你还没跟这人打过交道/)
})

test('她的提示词里真的看见外客：在场名单有档案，认得的人那张账有初识', async () => {
  const root = await mkdtemp(join(tmpdir(), 'guests-prompt-'))
  try {
    const guests = seedGuests(NOW)
    const shen = guests.find(guest => guest.place === 'teahouse')
    assert.ok(shen !== undefined)
    const data = await loadSelfData(root, '李师师', NOW)
    const member = guestMember(shen)
    const parts = buildSelf({
      name: '李师师', now: NOW, mode: 'room',
      place: { id: 'teahouse', name: '茶楼' },
      present: [member],
      acquaintances: [{
        member, firstAt: NOW - 60_000, lastAt: NOW - 60_000,
        count: 0, letters: 0, talks: 0, lastFrom: '',
      }],
      heard: '这位是？', coordText: '', officerBlock: '', nowBlock: '', atHome: false,
    }, data)
    const people = parts.find(row => row.id === 'now.people')
    assert.ok(people !== undefined, 'now.people 段该在')
    assert.match(people.text, /沈姑/)
    assert.match(people.text, /从府城来/)
    const acq = parts.find(row => row.id === 'past.acquaintances')
    assert.ok(acq !== undefined, 'past.acquaintances 段该在')
    assert.match(acq.text, /见过一面，还没说过话/)
    /** 账只摆到这个人的来处与事，不替她下"算什么"的结论。 */
    assert.doesNotMatch(acq.text, /你们算「亲近」|你们算「熟了」/)
    /** presence 没被这次 buildSelf 改动（它只读）。 */
    assert.deepEqual(await readPresence(root), {})
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})


test('外客自己走动：按 plan 走 → 到点走 → 隔 12h 再来（再访）', async () => {
  const root = await mkdtemp(join(tmpdir(), 'guests-walk-'))
  try {
    const guests = seedGuests(NOW)
    const liu = guests.find(guest => guest.name === '柳三')
    assert.ok(liu?.plan !== undefined && liu.plan.length > 0, '柳三这一趟有走法')
    /** 街 25 → 布庄 90 → 街 30 → 渡口 240（分钟） */
    assert.equal(guestStopAt(liu, NOW + 10 * 60_000)?.place, 'street')
    assert.equal(guestStopAt(liu, NOW + 30 * 60_000)?.place, 'cloth')
    assert.equal(guestStopAt(liu, NOW + 130 * 60_000)?.place, 'street')
    assert.equal(guestStopAt(liu, NOW + 200 * 60_000)?.place, 'ferry')

    await writeGuests(root, guests)
    let rows = await advanceGuests(root, NOW + 40 * 60_000)
    assert.equal(rows.find(guest => guest.name === '柳三').place, 'cloth', '走到布庄就该在布庄')

    /** 到 until：走（并排下一趟）。 */
    const until = liu.until
    rows = await advanceGuests(root, until + 1000)
    const after = rows.find(guest => guest.name === '柳三')
    assert.equal(after.since, until + GUEST_REVISIT_GAP_MS, '下一趟 since = until + 12h')
    assert.equal(after.place, 'street', '下一趟从第一站开始')
    assert.ok(activeGuests(rows, until + 1000).every(guest => guest.name !== '柳三'), '刚走，不在场')
    assert.ok(activeGuests(rows, until + GUEST_REVISIT_GAP_MS + 1000).some(guest => guest.name === '柳三'), '到点儿再访')
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})


test('外客到站做自己的事：到布庄那一刻记一条 deal（他自己的那件事）', async () => {
  const root = await mkdtemp(join(tmpdir(), 'guests-deal-'))
  try {
    await writeGuests(root, seedGuests(NOW))
    /** 柳三 25 分后从街到布庄 */
    await advanceGuests(root, NOW + 30 * 60_000)
    const events = await readWorldEvents(root)
    assert.ok(events.some(row => row.kind === 'deal' && row.who === '柳三' && row.place === 'cloth' && /交割/.test(row.what)),
      '到布庄该记一条 deal：柳三把干菌子交割了')
    assert.ok(!events.some(row => row.kind === 'deal' && row.who === '沈姑'), '沈姑 30 分时还没到布庄（40 分后才走）')
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
