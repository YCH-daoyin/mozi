/**
 * 经济的地基：一本双向账。
 *
 * 老板 21:28："你得把经济系统当个整体模型来建模，这根人体系统建模一样重要。"
 *
 * 这组测试守三件事：
 * ① **两边同时改**（不许一笔钱只出现在一边）
 * ② **不许透支**（唯一例外是世界边界 outside）
 * ③ **内部守恒**（不平就报，不自动改平）
 */
import assert from 'node:assert/strict'
import test from 'node:test'

import { EMPTY_LEDGER, auditLedger, trailOf, transfer } from '../lib/companion-ledger.js'

const NOW = new Date('2026-11-25T21:30:00+08:00').getTime()

const open = (balances) => ({ ...EMPTY_LEDGER, accounts: { ...balances } })
const go = (ledger, from, to, amount, kind = 'buy') =>
  transfer(ledger, { from, to, amount, kind, memo: 'test', at: NOW })

test('一笔钱两边同时改：她付 18 文，她少 18、米铺多 18', () => {
  const before = open({ her: 100, 'shop:grain': 50 })
  const result = go(before, 'her', 'shop:grain', 18)
  assert.equal(result.ok, true)
  assert.equal(result.ledger.accounts.her, 82)
  assert.equal(result.ledger.accounts['shop:grain'], 68)
})

test('不许透支：只有 10 文的人付不出 18 文', () => {
  const result = go(open({ her: 10, 'shop:grain': 50 }), 'her', 'shop:grain', 18)
  assert.equal(result.ok, false)
  assert.match(String(result.why), /付不出/)
  /** 失败不改账。 */
  assert.equal(result.ledger.accounts.her, 10)
})

test('世界边界可以无限付（客人、进货的另一头）', () => {
  const result = go(open({ her: 0, 'shop:teahouse': 0 }), 'outside', 'shop:teahouse', 999, 'walkin')
  assert.equal(result.ok, true)
  assert.equal(result.ledger.accounts['outside'], -999)
})

test('内部守恒：不平就报，不自动改平', () => {
  const ledger = open({ her: 100, 'shop:grain': 50 })
  const found = auditLedger(ledger, { opening: 200 })
  assert.ok(found.some(row => row.code === 'not-conserved'))
  /** 报告完，账一个数都不变。 */
  assert.equal(ledger.accounts.her, 100)
})

test('守恒成立的时候不吵', () => {
  const ledger = open({ her: 100, 'shop:grain': 100 })
  assert.deepEqual(auditLedger(ledger, { opening: 200 }), [])
})

test('铺子只出不进：报它会倒', () => {
  let ledger = open({ her: 0, 'shop:grain': 100 })
  for (let i = 0; i < 8; i += 1) ledger = go(ledger, 'shop:grain', 'outside', 10, 'import').ledger
  const found = auditLedger(ledger, { opening: 100 })
  assert.ok(found.some(row => row.code === 'shop-dying'))
})

test('钱的来路查得到：谁进谁出、什么性质', () => {
  let ledger = open({ her: 0, 'shop:grain': 100 })
  ledger = go(ledger, 'shop:grain', 'her', 30, 'wage').ledger
  const trail = trailOf(ledger, 'her')
  assert.match(trail, /进 30/)
  assert.match(trail, /wage/)
})

/**
 * **世界跟外面的钱怎么走。**
 *
 * 这三道流不做，加多少工钱都是空转：
 * - 没有进货，铺子只进不出，永远不会倒；
 * - 没有外人来买，她的支出就是铺子的亏损（零和）；
 * - 没有房租，铺子不用交租，压力是假的。
 */
test('日结：进货、客人、房租三笔都记上，且一天只结一次', async () => {
  const { settleEconomy, readLedger } = await import('../lib/companion-ledger.js')
  const { mkdtemp, rm } = await import('node:fs/promises')
  const { tmpdir } = await import('node:os')
  const { join } = await import('node:path')
  const root = await mkdtemp(join(tmpdir(), 'ledger-'))
  try {
    const first = await settleEconomy(root, NOW)
    assert.equal(first.settled, true)
    assert.ok(first.entries > 10, `实际 ${first.entries}`)

    const again = await settleEconomy(root, NOW + 60_000)
    assert.equal(again.settled, false, '同一天不许结两次')

    const ledger = await readLedger(root)
    /** 米铺挣到了钱（有外人来买）。 */
    assert.ok((ledger.accounts['shop:grain'] ?? 0) > 0)
    /** 世界边界是负的（净流出：进货和房租大于客人）。 */
    assert.ok((ledger.accounts.outside ?? 0) < 0)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('开店的底本从世界外来，不许凭空生钱', async () => {
  const { settleEconomy, readLedger } = await import('../lib/companion-ledger.js')
  const { mkdtemp, rm } = await import('node:fs/promises')
  const { tmpdir } = await import('node:os')
  const { join } = await import('node:path')
  const root = await mkdtemp(join(tmpdir(), 'ledger-'))
  try {
    await settleEconomy(root, NOW)
    const ledger = await readLedger(root)
    const seed = ledger.entries.filter(row => row.memo === '开店的底本')
    assert.ok(seed.length > 5, '每个铺子都有一笔底本')
    /** 底本是从 outside 来的，不是凭空设的数。 */
    for (const row of seed) assert.equal(row.from, 'outside')
    /** 钱铺的底本更高（它要铰银子，钱箱里得压着几千文）。 */
    const gold = seed.find(row => row.to === 'shop:goldsmith')
    assert.ok((gold?.amount ?? 0) >= 1000, `金银铺底本 ${gold?.amount}`)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
