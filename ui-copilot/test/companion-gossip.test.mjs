/**
 * **流言：谁在谁面前说了谁。**
 *
 * 2026-12-15 13:44 "继续"（`docs/社会状态与计划.md` 第二步：公共记忆 / 流言）。
 *
 * 钉四件事：
 * 一、只记**说出口**的（名字出现在原话里）；不替谁广播心里的想法；
 * 二、**只给听见的人**——不在场的人，她提示词里没有这一条；
 * 三、原话照抄（不改写），只截长；
 * 四、听来的话只摆出来，不替她判断信不信、要不要提。
 */
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import {
  gossipPrompt,
  mentionedIn,
  noteGossipFrom,
  readGossip,
} from '../lib/companion-gossip.js'
import { buildSelf, loadSelfData } from '../lib/companion-self.js'

const NOW = new Date('2026-12-15T13:40:00+08:00').getTime()
const NAMES = ['黄蓉', '李师师', '王语嫣', '妲己']

test('提到谁：名字在话里算（不包含说话人自己）', () => {
  assert.deepEqual(mentionedIn('李师师昨天没来井台', NAMES, '黄蓉'), ['李师师'])
  assert.deepEqual(mentionedIn('黄蓉自己说的', NAMES, '黄蓉'), [])
  assert.deepEqual(mentionedIn('今天天气好', NAMES, '黄蓉'), [])
})

test('记下来：说话人、被说的人、原话、听见的人（不含被说的那人）', async () => {
  const root = await mkdtemp(join(tmpdir(), 'gossip-'))
  try {
    const n = await noteGossipFrom(root, {
      at: NOW, place: 'well', placeName: '井台', speaker: '黄蓉',
      text: '李师师昨天没来井台，不知道是不是病了。',
      names: NAMES, witnesses: ['李师师', '王语嫣', '黄蓉'],
    })
    assert.equal(n, 1)
    const rows = await readGossip(root)
    assert.equal(rows.length, 1)
    assert.equal(rows[0].speaker, '黄蓉')
    assert.equal(rows[0].about, '李师师')
    /** 被说的本人不算"听见的人"——不能拿在场当借口把话送到她眼前。 */
    assert.deepEqual(rows[0].witnesses, ['王语嫣'])
    assert.equal(rows[0].text, '李师师昨天没来井台，不知道是不是病了。')

    /** 没提到人就不记。 */
    const none = await noteGossipFrom(root, {
      at: NOW, place: 'well', speaker: '黄蓉', text: '今天天气好', names: NAMES, witnesses: [],
    })
    assert.equal(none, 0)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('提示词里只给她当时在场听见的', async () => {
  const root = await mkdtemp(join(tmpdir(), 'gossip-prompt-'))
  try {
    await noteGossipFrom(root, {
      at: NOW - 3_600_000, place: 'well', placeName: '井台', speaker: '黄蓉',
      text: '李师师昨天没来井台。', names: NAMES, witnesses: ['王语嫣', '妲己'],
    })
    const rows = await readGossip(root)
    const seen = gossipPrompt(rows, '王语嫣', '李师师', NOW)
    assert.match(seen, /【你听人说过她】/)
    assert.match(seen, /黄蓉在井台说/)
    assert.match(seen, /李师师昨天没来井台/)
    assert.match(seen, /不是当着她的/)
    /** 当时不在场的人没听见。 */
    assert.equal(gossipPrompt(rows, '妲己', '李师师', NOW) === '', false, '妲己在场，她也听见了')
    assert.equal(gossipPrompt(rows, '阿箬', '李师师', NOW), '')
    /** 本人不给她看"别人背后怎么说你"。 */
    assert.equal(gossipPrompt(rows, '李师师', '李师师', NOW), '')
    /** 听的那位不是别人。 */
    assert.equal(gossipPrompt(rows, '黄蓉', '李师师', NOW), '')
    /** 过期（7 天前）就不给了。 */
    assert.equal(gossipPrompt(rows, '王语嫣', '李师师', NOW + 8 * 24 * 3_600_000), '')
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('buildSelf：对面是别的成员、且她听过，才有那一段', async () => {
  const root = await mkdtemp(join(tmpdir(), 'gossip-self-'))
  try {
    const data = await loadSelfData(root, '王语嫣', NOW)
    const rows = [{
      at: NOW - 3_600_000, place: 'well', placeName: '井台', speaker: '黄蓉',
      about: '李师师', text: '李师师昨天没来井台。', witnesses: ['王语嫣'],
    }]
    const base = {
      name: '王语嫣', now: NOW, mode: 'room', place: { id: 'well', name: '井台' },
      present: [], heard: '在吗', coordText: '', officerBlock: '', nowBlock: '', atHome: false,
    }
    const withMate = buildSelf({
      ...base,
      counterpart: { name: '李师师', gender: '女', pronoun: '她', called: '李姑娘', hand: '嗓子', age: 24 },
      gossip: rows,
    }, data)
    const part = withMate.find(row => row.id === 'now.gossip')
    assert.ok(part !== undefined, '应该有 now.gossip 段')
    assert.match(part.text, /【你听人说过李师师】/)
    assert.match(part.text, /黄蓉在井台说/)
    /** 没对面（跟老板说话）且屋里没别人，就没有这一段。 */
    const withOwner = buildSelf(base, data)
    assert.equal(withOwner.find(row => row.id === 'now.gossip'), undefined)
    /** 14:00 声誉：没跟她说话，但在场——只要她听过，就在名单里写着。 */
    const withBystander = buildSelf({
      ...base,
      present: [{ name: '李师师', gender: '女', pronoun: '她', called: '李姑娘', hand: '嗓子', age: 24 }],
      gossip: rows,
    }, data)
    const byPart = withBystander.find(row => row.id === 'now.gossip')
    assert.ok(byPart !== undefined, '在场的人被说过，她也该看见')
    assert.match(byPart.text, /【你听人说过李师师】/)
    assert.match(byPart.text, /黄蓉在井台说/)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('转述链：听 A 说过 C，后来自己又提起 C → 记上家 A、第 1 手；再转一手 hand=2', async () => {
  const root = await mkdtemp(join(tmpdir(), 'gossip-chain-'))
  try {
    await noteGossipFrom(root, {
      at: NOW - 3 * 3_600_000, place: 'well', placeName: '井台', speaker: '黄蓉',
      text: '李师师昨天没来井台。', names: NAMES, witnesses: ['王语嫣'],
    })
    await noteGossipFrom(root, {
      at: NOW - 2 * 3_600_000, place: 'teahouse', placeName: '茶楼', speaker: '王语嫣',
      text: '听黄蓉说，李师师昨天没来井台。', names: NAMES, witnesses: ['妲己'],
    })
    let rows = await readGossip(root)
    /** 这句里也提到了黄蓉——要找的是"说李师师"的那一条。 */
    const second = rows.find(row => row.speaker === '王语嫣' && row.about === '李师师')
    assert.ok(second !== undefined)
    assert.equal(second.from, '黄蓉')
    assert.equal(second.hand, 1)

    /** 第二手：妲己听见了王语嫣的转述，又对别的人说起。 */
    await noteGossipFrom(root, {
      at: NOW - 1 * 3_600_000, place: 'market', placeName: '集市', speaker: '妲己',
      text: '李师师的事，我是听王语嫣说的。', names: NAMES, witnesses: ['阿箬'],
    })
    rows = await readGossip(root)
    const third = rows.find(row => row.speaker === '妲己' && row.about === '李师师')
    assert.ok(third !== undefined)
    assert.equal(third.from, '王语嫣')
    assert.equal(third.hand, 2)

    /** 提示里标明上家与手数。 */
    const text = gossipPrompt(rows, '阿箬', '李师师', NOW)
    assert.match(text, /听王语嫣说的/)
    assert.match(text, /转了 2 手/)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
