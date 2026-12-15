/**
 * P1（2026-12-15 15:40）：鲁班短期状态层。
 * 钉三件事：key 白名单；TTL 到期自动不返回；按人（who）分开不串台。
 */
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

test('shop-memo：白名单、TTL、按人隔离', async () => {
  const fakeHome = await mkdtemp(join(tmpdir(), 'memo-home-'))
  const prevHome = process.env.HOME
  process.env.HOME = fakeHome
  try {
    const mod = await import(`../lib/shop-memo.js?home=${encodeURIComponent(fakeHome)}`)
    const { readMemos, writeMemo, MEMO_KEYS } = mod
    assert.deepEqual([...MEMO_KEYS], ['current_task', 'pending_question', 'recent_event'])
    const now = Date.now()
    const bad = await writeMemo('owner', 'boss_private', '不该能记', undefined, now)
    assert.equal(bad.ok, false)
    const ok = await writeMemo('owner', 'pending_question', '要问老板预算上限', undefined, now)
    assert.equal(ok.ok, true)
    assert.equal((await readMemos('owner', now)).pending_question.summary, '要问老板预算上限')
    assert.equal((await readMemos('other', now)).pending_question, undefined)
    assert.equal((await readMemos('owner', now + 25 * 3_600_000)).pending_question, undefined)
    await writeMemo('owner', 'pending_question', '', undefined, now)
    assert.equal((await readMemos('owner', now)).pending_question, undefined)
  } finally {
    process.env.HOME = prevHome
    await rm(fakeHome, { recursive: true, force: true })
  }
})
