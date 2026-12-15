/**
 * **隔空说话的三件小事：时延、回合、回条。**
 *
 * 2026-12-14 18:0x 老板问："agent 之间对话能隔空对话吗？还是必须形式上同时在场？"
 * 查下来的答案是：说话必须同场；异地只有"留话"。而留话当时有三处不合算理——
 * 信瞬移、来回接不上、写的人不知道对方读没读。这三条就是这一组测试钉的东西。
 */
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import {
  deliveredOnly,
  inboxPrompt,
  isDelivered,
  MAIL_MS,
  threadOf,
} from '../lib/companion-inbox.js'
import { buildSelf, loadSelfData } from '../lib/companion-self.js'

const NOW = new Date('2026-12-14T18:30:00+08:00').getTime()

const letter = (over = {}) => ({
  id: 1, from: '黄蓉', to: '李师师', at: NOW - 60_000,
  text: '你上回说的那家书铺我去瞧了。', intent: 'ask', readAt: 0, repliedAt: 0,
  ...over,
})

test('一封信在路上要走一趟路（MAIL_MS），不是瞬移', () => {
  assert.equal(MAIL_MS, 6 * 60_000)
  const onTheWay = letter({ at: NOW, deliverAt: NOW + MAIL_MS })
  assert.equal(isDelivered(onTheWay, NOW), false, '刚发出，还在路上')
  assert.equal(isDelivered(onTheWay, NOW + MAIL_MS), true, '一趟路的工夫，到手上')
  /** 旧数据没有 deliverAt：按写信时刻算，照旧即达。 */
  assert.equal(isDelivered(letter(), NOW), true)
})

test('路上的信不摆到眼前：inboxPrompt 只给送到了的', () => {
  const onTheWay = letter({ id: 2, text: '还没到的一句话', deliverAt: NOW + 60_000 })
  const text = inboxPrompt([letter(), onTheWay], NOW)
  assert.match(text, /你上回说的那家书铺/)
  assert.doesNotMatch(text, /还没到的一句话/)
})

test('回条不算"有人给你留了话"', () => {
  const receipt = letter({ id: 3, kind: 'receipt', text: '', from: '黄蓉' })
  assert.equal(inboxPrompt([receipt], NOW), '')
})

test('送到手的信：抬头写清谁、什么时候、是不是回她', async () => {
  const root = await mkdtemp(join(tmpdir(), 'post-'))
  try {
    const data = await loadSelfData(root, '李师师', NOW)
    data.letters = [
      letter({ id: 1, at: NOW - 40 * 60_000, deliverAt: NOW - 39 * 60_000, replyTo: 7 }),
      letter({ id: 2, text: '还在路上的一句', at: NOW, deliverAt: NOW + 60_000 }),
    ]
    const parts = buildSelf({
      name: '李师师', now: NOW, mode: 'room',
      place: { id: 'home-lishishi', name: '自己的屋' },
      present: [], heard: '在吗', coordText: '', officerBlock: '', nowBlock: '', atHome: true,
    }, data)
    const part = parts.find(row => row.id === 'now.letter')
    assert.ok(part !== undefined)
    assert.match(part.text, /- 黄蓉，17:50：「你上回说的那家书铺我去瞧了。」（这是在问你一件事）（这是回你上一封的）/)
    assert.doesNotMatch(part.text, /还在路上的一句/)
    /** 实话：写的人不知道她读没读。 */
    assert.match(part.text, /写的人不知道你读没读/)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('回条：你写出去的话，有人取走了（不用回）', async () => {
  const root = await mkdtemp(join(tmpdir(), 'post-receipt-'))
  try {
    const data = await loadSelfData(root, '黄蓉', NOW)
    data.letters = [{
      id: 5, from: '李师师', to: '黄蓉', at: NOW - 10 * 60_000, text: '',
      intent: 'answer', readAt: 0, repliedAt: 0, deliverAt: NOW - 5 * 60_000, kind: 'receipt',
      thread: 'th-huangrong-lishishi-1',
    }]
    const parts = buildSelf({
      name: '黄蓉', now: NOW, mode: 'solo',
      place: { id: 'home-huangrong', name: '自己的屋' },
      present: [], heard: '', coordText: '', officerBlock: '', nowBlock: '', atHome: true,
    }, data)
    const part = parts.find(row => row.id === 'now.letterReceipt')
    assert.ok(part !== undefined, '应该有回条段')
    assert.match(part.text, /- 李师师，\d{2}:\d{2} 取了（回条，不用回）。/)
    /** 回条不是来信，不许出现在"有人给你留了话"里。 */
    assert.equal(parts.find(row => row.id === 'now.letter'), undefined)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('同一串话认得出是同一串（thread）', () => {
  const first = letter({ thread: 'th-a-b-1' })
  assert.equal(threadOf(first), 'th-a-b-1')
  /** 老数据没 thread：按"谁写给谁、从哪一刻起"兜一个，也稳定。 */
  assert.equal(threadOf(letter()), `th-黄蓉-李师师-${NOW - 60_000}`)
})

test('deliveredOnly 只留送到手的', () => {
  const rows = [letter(), letter({ id: 2, deliverAt: NOW + 1 })]
  assert.equal(deliveredOnly(rows, NOW).length, 1)
})

test('回条：走一趟路回来，一串话只给一张，发给老板的不发', async () => {
  const { queueReceipt, readInbox, writeInbox } = await import('../lib/companion-inbox.js')
  const root = await mkdtemp(join(tmpdir(), 'post-receipt2-'))
  try {
    const row = letter({ id: 9, at: NOW - 60_000, deliverAt: NOW - 30_000, thread: 'th-hr-lss-9' })
    await writeInbox(root, '李师师', [row])
    assert.equal(await queueReceipt(root, '李师师', row, NOW), true, '第一张回条写出去')
    const box = await readInbox(root, '黄蓉')
    assert.equal(box.length, 1)
    assert.equal(box[0].kind, 'receipt')
    assert.equal(box[0].from, '李师师')
    /** 回条也要走一趟路才到写的人手上。 */
    assert.equal(box[0].deliverAt, NOW + 6 * 60_000)
    /** 同一串话不重复发。 */
    assert.equal(await queueReceipt(root, '李师师', row, NOW + 1), false)
    /** 老板不发回条（他那边是面板）。 */
    const fromOwner = letter({ id: 10, from: 'owner' })
    assert.equal(await queueReceipt(root, '李师师', fromOwner, NOW), false)
    /** 回条自己不会再生回条。 */
    const receipt = letter({ id: 11, kind: 'receipt' })
    assert.equal(await queueReceipt(root, '李师师', receipt, NOW), false)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
