/**
 * **债的手**（2026-12-16）：借点钱 / 还钱 —— 真调 `act` 那只手，不只看纯函数。
 */
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { registerCompanionTools } from '../lib/companion-tools.js'
import { EMPTY_LIFE, writeLife } from '../lib/companion-life.js'
import { readDebts } from '../lib/companion-debt.js'
import { readPurse, writePurse } from '../lib/companion-money.js'

const NOW = new Date('2026-12-16T15:00:00+08:00').getTime()

const setup = async () => {
  const root = await mkdtemp(join(tmpdir(), 'debt-tool-'))
  const tools = new Map()
  const ctx = { tools: { register: def => { tools.set(def.name, def); return () => {} } } }
  const deps = { roster: async () => ['妲己', '黄蓉'], root: () => root, entityOf: async () => '妲己' }
  registerCompanionTools(ctx, deps)
  await writeLife(root, EMPTY_LIFE('妲己', NOW))
  await mkdir(join(root, '妲己'), { recursive: true })
  await mkdir(join(root, '黄蓉'), { recursive: true })
  await writePurse(root, '妲己', { silver: 0, bits: 0, coins: 0, debt: [], updatedAt: NOW })
  await writePurse(root, '黄蓉', { silver: 0, bits: 0, coins: 50, debt: [], updatedAt: NOW })
  return { root, act: tools.get('act'), done: () => rm(root, { recursive: true, force: true }) }
}

test('借点钱：同处有人兜里够 → 转 10 文、记一笔债、两边钱袋对得上', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: NOW })
  const her = await setup()
  try {
    const out = await her.act.execute({ what: '开口借点钱' }, { agent: { id: 'a' } })
    assert.equal(out.ok, true, JSON.stringify(out))
    assert.match(String(out.line ?? ''), /借了 10 文/)
    const debts = await readDebts(her.root)
    assert.equal(debts.length, 1)
    assert.equal(debts[0].lender, '黄蓉')
    assert.equal(debts[0].borrower, '妲己')
    assert.equal(debts[0].amount, 10)
    assert.equal(debts[0].repaidAt, 0)
    assert.equal((await readPurse(her.root, '妲己', NOW)).coins, 10)
    assert.equal((await readPurse(her.root, '黄蓉', NOW)).coins, 40)
  } finally {
    await her.done()
  }
})

test('还钱：欠着、兜里够 → 那一笔还清，钱转回去', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: NOW })
  const her = await setup()
  try {
    await her.act.execute({ what: '开口借点钱' }, { agent: { id: 'a' } })
    const out = await her.act.execute({ what: '还钱' }, { agent: { id: 'a' } })
    assert.equal(out.ok, true, JSON.stringify(out))
    const debts = await readDebts(her.root)
    assert.ok(debts[0].repaidAt > 0, '还清了 repaidAt 该记上')
    assert.equal((await readPurse(her.root, '妲己', NOW)).coins, 0)
    assert.equal((await readPurse(her.root, '黄蓉', NOW)).coins, 50)
  } finally {
    await her.done()
  }
})

test('不欠着时还钱 → 直说没欠，不编一笔', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: NOW })
  const her = await setup()
  try {
    await assert.rejects(async () => her.act.execute({ what: '还钱' }, { agent: { id: 'a' } }), /没欠着/)
  } finally {
    await her.done()
  }
})
