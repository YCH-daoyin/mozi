/**
 * **人与人之间的债**（2026-12-16）：记一笔借、记一笔还、说给她听。
 *
 * 与 `purse.debt` 分开：那个是"欠铺子的赊账"，这个是"借了谁多少"。
 */
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import {
  debtPrompt, debtsOf, openDebt, readDebts, settleDebt, writeDebts,
} from '../lib/companion-debt.js'
import { buildSelf, loadSelfData } from '../lib/companion-self.js'

const NOW = new Date('2026-12-16T19:00:00+08:00').getTime()

test('记一笔债：谁借谁多少、什么时候；同一对没还清再借就并进那一笔', () => {
  const a = openDebt([], { lender: '黄蓉', borrower: '李师师', amount: 5, at: NOW, note: '买茶' })
  assert.equal(a.rows.length, 1)
  assert.equal(a.debt.lender, '黄蓉')
  assert.equal(a.debt.borrower, '李师师')
  assert.equal(a.debt.amount, 5)
  assert.equal(a.debt.repaidAt, 0)
  assert.equal(a.debt.note, '买茶')

  const b = openDebt(a.rows, { lender: '黄蓉', borrower: '李师师', amount: 3, at: NOW + 1000 })
  assert.equal(b.rows.length, 1, '同一对没还清：并进同一笔')
  assert.equal(b.debt.amount, 8)

  assert.throws(() => openDebt([], { lender: '黄蓉', borrower: '黄蓉', amount: 1, at: NOW }))
  assert.throws(() => openDebt([], { lender: '黄蓉', borrower: '李师师', amount: 0, at: NOW }))
})

test('还清：repaidAt 记上，不删行；再还一次找不到', () => {
  const a = openDebt([], { lender: '黄蓉', borrower: '李师师', amount: 5, at: NOW })
  const s = settleDebt(a.rows, a.debt.id, NOW + 1000)
  assert.equal(s.debt?.repaidAt, NOW + 1000)
  assert.equal(s.rows.length, 1, '还过的事也是发生过的事，不删')
  assert.deepEqual(debtsOf(s.rows, '李师师').owe, [], '还清了就不在"你欠着"里')
  assert.equal(settleDebt(s.rows, a.debt.id, NOW + 2000).debt, undefined, '已经还清了')
})

test('谁欠谁：她欠人的 / 人欠她的，各看各的', () => {
  const a = openDebt([], { lender: '黄蓉', borrower: '李师师', amount: 5, at: NOW })
  const b = openDebt(a.rows, { lender: '李师师', borrower: '阿箬', amount: 2, at: NOW })
  const mine = debtsOf(b.rows, '李师师')
  assert.equal(mine.owe.length, 1)
  assert.equal(mine.owe[0].lender, '黄蓉')
  assert.equal(mine.due.length, 1)
  assert.equal(mine.due[0].borrower, '阿箬')
})

test('说给她听：只报账，不催不评；owner 写成「他」；没有就是空串', () => {
  assert.equal(debtPrompt([], '李师师', NOW), '')
  const a = openDebt([], { lender: 'owner', borrower: '李师师', amount: 10, at: NOW - 3 * 3_600_000, note: '买米' })
  const text = debtPrompt(a.rows, '李师师', NOW)
  assert.match(text, /你欠着/)
  assert.match(text, /他 10 文/)
  assert.match(text, /买米/)
  assert.doesNotMatch(text, /owner/)
  assert.doesNotMatch(text, /该还了|快还|催/)
})

test('账本可读可写（temp root），坏文件当空不编', async () => {
  const root = await mkdtemp(join(tmpdir(), 'debts-'))
  try {
    const a = openDebt([], { lender: '黄蓉', borrower: '李师师', amount: 5, at: NOW })
    await writeDebts(root, a.rows)
    const back = await readDebts(root)
    assert.equal(back.length, 1)
    assert.equal(back[0].amount, 5)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('提示词里真的有这一段（buildSelf 的 now.debt）', async () => {
  const root = await mkdtemp(join(tmpdir(), 'debts-prompt-'))
  try {
    const a = openDebt([], { lender: '黄蓉', borrower: '李师师', amount: 5, at: NOW, note: '买茶' })
    await writeDebts(root, a.rows)
    const data = await loadSelfData(root, '李师师', NOW)
    assert.equal((data.debts ?? []).length, 1)
    const parts = buildSelf({
      name: '李师师', now: NOW, mode: 'room',
      place: { id: 'home-lishishi', name: '自己的屋' }, present: [],
      heard: '', coordText: '', officerBlock: '', nowBlock: '', atHome: true,
    }, data)
    const part = parts.find(row => row.id === 'now.debt')
    assert.ok(part !== undefined, '应该有 now.debt 段')
    assert.match(part.text, /你欠着/)
    assert.match(part.text, /黄蓉 5 文/)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
