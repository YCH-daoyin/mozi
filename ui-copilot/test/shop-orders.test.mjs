/**
 * P0（2026-12-15 15:35）：鲁班的单子 → 后厂。
 * 钉两件事：改状态只动指定那张单；单号不存在返回 false，不新建。
 */
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, writeFile, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

test('markOrder：只改指定单的状态，不存在的单返回 false', async () => {
  const fakeHome = await mkdtemp(join(tmpdir(), 'orders-home-'))
  const prevHome = process.env.HOME
  process.env.HOME = fakeHome
  try {
    const dir = join(fakeHome, '.dsh', 'ui-copilot')
    await mkdir(dir, { recursive: true })
    const seed = [
      { id: 'order-a', user: 'owner', want: '要个查合同的', at: 1, status: 'draft' },
      { id: 'order-b', want: '要个写周报的', at: 2, status: 'draft' },
    ]
    await writeFile(join(dir, 'orders.json'), JSON.stringify(seed), 'utf8')
    const mod = await import(`../lib/shop-tools.js?home=${encodeURIComponent(fakeHome)}`)
    const { markOrder, readOrders } = mod
    assert.equal(await markOrder('order-a', 'done'), true)
    const rows = await readOrders()
    assert.equal(rows.find(row => row.id === 'order-a').status, 'done')
    assert.equal(rows.find(row => row.id === 'order-b').status, 'draft')
    assert.equal(await markOrder('no-such', 'done'), false)
    const after = JSON.parse(await readFile(join(dir, 'orders.json'), 'utf8'))
    assert.equal(after.length, 2)
    assert.equal(after.find(row => row.id === 'order-a').want, '要个查合同的')
  } finally {
    process.env.HOME = prevHome
    await rm(fakeHome, { recursive: true, force: true })
  }
})
