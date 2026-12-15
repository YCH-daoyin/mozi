/** P1（2026-12-15 15:42）：里间规格草稿：只落盘、不发货。 */
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

test('workshop-draft：草稿落盘 + 工具校验空需求', async () => {
  const fakeHome = await mkdtemp(join(tmpdir(), 'draft-home-'))
  const prevHome = process.env.HOME
  process.env.HOME = fakeHome
  try {
    const mod = await import(`../lib/workshop-drafts.js?home=${encodeURIComponent(fakeHome)}`)
    const { saveDraft, readDrafts } = mod
    const draft = await saveDraft({ orderId: 'order-x', want: '要个查合同的', must: ['会看条款'], layers: { identity: { name: '合同助手' }, hands: { packs: ['files'] }, skill: { skills: [] } }, notes: '先给人看' })
    assert.match(draft.id, /^draft-/)
    assert.equal(draft.status, 'draft')
    const rows = await readDrafts()
    assert.equal(rows.length, 1)
    assert.equal(rows[0].want, '要个查合同的')
    assert.deepEqual(rows[0].must, ['会看条款'])

    const toolMod = await import(`../lib/workshop-draft-tool.js?home=${encodeURIComponent(fakeHome)}`)
    const defs = new Map()
    toolMod.registerWorkshopDraftTool({ tools: { register: d => { defs.set(d.name, d); return () => {} } } })
    const res = await defs.get('workshop_draft').execute({ want: '要个写周报的', layers: {} })
    assert.equal(res.ok, true)
    await assert.rejects(() => defs.get('workshop_draft').execute({ want: '  ', layers: {} }), /需求原话/)
    assert.equal((await readDrafts()).length, 2)
  } finally {
    process.env.HOME = prevHome
    await rm(fakeHome, { recursive: true, force: true })
  }
})
