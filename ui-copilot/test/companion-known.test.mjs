/**
 * 信息视野闸门（设计 §44.3 P1，2026-12-17）。
 *
 * 判据一句话：**没有凭据 = 不知道**。凭据只有四类（witness / account / edge / said），
 * 都是账上现成写着的——不猜"她应该知道"。
 */
import assert from 'node:assert/strict'
import test from 'node:test'

import { edgesOf } from '../lib/companion-edges.js'
import { debtsOf } from '../lib/companion-debt.js'
import { gossipPrompt } from '../lib/companion-gossip.js'
import { groundOf, knownBy } from '../lib/companion-known.js'

const NOW = new Date('2026-12-17T10:00:00+08:00').getTime()

test('闸门 · 流言：她当时在场（witnesses 含她）才知道；她自己说的也知道；只列了别人就不知道', () => {
  const entry = { at: NOW, place: 'teahouse', placeName: '茶楼', speaker: '李师师', about: '黄蓉', text: '她今天心不在焉。', witnesses: ['妲己'] }
  assert.equal(knownBy({ kind: 'gossip', entry }, '妲己'), true, '在场听见了')
  assert.deepEqual(groundOf({ kind: 'gossip', entry }, '妲己'), ['witness'])
  assert.equal(knownBy({ kind: 'gossip', entry }, '阿箬'), false, '不在场就是没听见')
  assert.equal(knownBy({ kind: 'gossip', entry: { ...entry, witnesses: [] } }, '李师师'), true, '那句话本来就是她自己说的')
  assert.deepEqual(groundOf({ kind: 'gossip', entry: { ...entry, witnesses: [] } }, '李师师'), ['said'])
})

test('闸门 · 债：账上有她（借出或借入）才看得见；别人的账一条都不进', () => {
  const mine = { id: 'd1', lender: '黄蓉', borrower: '李师师', amount: 5, at: NOW, repaidAt: 0 }
  const other = { id: 'd2', lender: '妲己', borrower: '阿箬', amount: 7, at: NOW, repaidAt: 0 }
  assert.equal(knownBy({ kind: 'debt', record: mine }, '李师师'), true)
  assert.equal(knownBy({ kind: 'debt', record: mine }, '黄蓉'), true, '借出的一方也在账上')
  assert.equal(knownBy({ kind: 'debt', record: other }, '李师师'), false)
  assert.deepEqual(groundOf({ kind: 'debt', record: mine }, '李师师'), ['account'])
  const view = debtsOf([mine, other], '李师师')
  assert.deepEqual(view.owe.map(row => row.id), ['d1'])
  assert.deepEqual(view.due, [], '别人的账不出现在她的债里')
})

test('闸门 · 边：一头是她才看得见这条边；别人的边不算', () => {
  const mine = { a: '李师师', b: '黄蓉', firstAt: NOW, lastAt: NOW, count: 2, lastFrom: '李师师', letters: 0, talks: 2 }
  const other = { a: '阿箬', b: '妲己', firstAt: NOW, lastAt: NOW, count: 9, lastFrom: '阿箬', letters: 0, talks: 9 }
  assert.equal(knownBy({ kind: 'edge', edge: mine }, '李师师'), true)
  assert.equal(knownBy({ kind: 'edge', edge: other }, '李师师'), false)
  assert.deepEqual(groundOf({ kind: 'edge', edge: mine }, '黄蓉'), ['edge'])
  assert.deepEqual(edgesOf([mine, other], '李师师').map(row => row.b), ['黄蓉'])
})

test('闸门 · 物件：她说过、信里提到的名字才算知道（全名 / 去量词 / id 都认）', () => {
  const thing = { id: 't1', name: '一罐梅子', note: '蜜渍的', owner: 'world', qty: 1, madeAt: NOW, history: [] }
  assert.equal(knownBy({ kind: 'thing', thing, said: '我见过一罐梅子' }, '李师师'), true, '全名')
  assert.equal(knownBy({ kind: 'thing', thing, said: '那梅子酸甜的' }, '李师师'), true, '去量词的名字')
  assert.equal(knownBy({ kind: 'thing', thing, said: '说起 t1' }, '李师师'), true, 'id')
  assert.equal(knownBy({ kind: 'thing', thing, said: '今天天气不错' }, '李师师'), false, '没提过就是不知道')
  assert.deepEqual(groundOf({ kind: 'thing', thing, said: '一罐梅子' }, '李师师'), ['said'])
})

test('闸门 · 谁都不是（空 who）= 什么都不知道；四类都默认拒', () => {
  const entry = { at: NOW, place: 'teahouse', speaker: '李师师', about: '黄蓉', text: 'x', witnesses: ['李师师'] }
  assert.equal(knownBy({ kind: 'gossip', entry }, ''), false)
  assert.equal(knownBy({ kind: 'debt', record: { id: 'd', lender: 'a', borrower: 'b', amount: 1, at: NOW, repaidAt: 0 } }, ''), false)
  assert.equal(knownBy({ kind: 'edge', edge: { a: 'a', b: 'b', firstAt: NOW, lastAt: NOW, count: 1, lastFrom: 'a', letters: 0, talks: 1 } }, ''), false)
  assert.equal(knownBy({ kind: 'thing', thing: { id: 't', name: 'x', note: '', owner: 'world', qty: 1, madeAt: NOW, history: [] }, said: 'x' }, ''), false)
})

test('闸门接在提示词口上：GossipPrompt 只给她在场听见的（不在场的那条不进段）', () => {
  const rows = [
    { at: NOW - 3600_000, place: 'teahouse', placeName: '茶楼', speaker: '李师师', about: '黄蓉', text: '黄蓉今天心不在焉。', witnesses: ['妲己'] },
    { at: NOW - 1800_000, place: 'teahouse', placeName: '茶楼', speaker: '妲己', about: '黄蓉', text: '黄蓉昨儿在街上摔了一跤。', witnesses: ['阿箬'] },
  ]
  const heard = gossipPrompt(rows, '阿箬', '黄蓉', NOW)
  assert.match(heard, /摔了一跤/, '她在场听见了的那条要在')
  assert.doesNotMatch(heard, /心不在焉/, '她不在场的那条不许出现')
})
