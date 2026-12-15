/** P3（2026-12-15 15:46）：配方账 / 教训账。 */
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

test('workshop-recipes：记 craft/lesson、按关键词查、工具可读可记', async () => {
  const fakeHome = await mkdtemp(join(tmpdir(), 'recipes-home-'))
  const prevHome = process.env.HOME
  process.env.HOME = fakeHome
  try {
    const mod = await import(`../lib/workshop-recipes.js?home=${encodeURIComponent(fakeHome)}`)
    const { recordRecipe, readRecipes, searchRecipes } = mod
    await recordRecipe({ kind: 'craft', want: '查合同的助手', orderId: 'order-1', outcome: 'ok', layers: { packs: ['files'] } })
    await recordRecipe({ kind: 'lesson', want: '查合同的助手', outcome: 'failed', note: '忘了给 files 包' })
    assert.equal((await readRecipes()).length, 2)
    const hits = await searchRecipes('合同', 'lesson')
    assert.equal(hits.length, 1)
    assert.equal(hits[0].note, '忘了给 files 包')
    const toolMod = await import(`../lib/workshop-recipe-tool.js?home=${encodeURIComponent(fakeHome)}`)
    const defs = new Map()
    toolMod.registerWorkshopRecipeTool({ tools: { register: d => { defs.set(d.name, d); return () => {} } } })
    const listed = await defs.get('workshop_recipe').execute({ keyword: '合同' })
    assert.equal(listed.entries.length, 2)
    const added = await defs.get('workshop_recipe').execute({ note: '下次先确认 hand packs', want: '合同' })
    assert.equal(added.entries.length, 1)
    assert.equal((await readRecipes()).length, 3)
  } finally {
    process.env.HOME = prevHome
    await rm(fakeHome, { recursive: true, force: true })
  }
})

test('skillCandidates：同类做法（purpose+packs 相同）出现 ≥2 次才成候选', async () => {
  const fakeHome = await mkdtemp(join(tmpdir(), 'recipes-cand-'))
  const prevHome = process.env.HOME
  process.env.HOME = fakeHome
  try {
    const mod = await import(`../lib/workshop-recipes.js?home=${encodeURIComponent(fakeHome)}`)
    const { recordRecipe, skillCandidates, readRecipesSync } = mod
    await recordRecipe({ kind: 'craft', want: '查合同的助手 A', outcome: 'ok', layers: { purpose: 'work', packs: ['files'] } })
    await recordRecipe({ kind: 'craft', want: '查合同的助手 B', outcome: 'ok', layers: { purpose: 'work', packs: ['files'] } })
    await recordRecipe({ kind: 'craft', want: '上网助手', outcome: 'ok', layers: { purpose: 'work', packs: ['web'] } })
    const cands = skillCandidates()
    assert.equal(cands.length, 1)
    assert.equal(cands[0].count, 2)
    assert.deepEqual(cands[0].packs, ['files'])
    assert.ok(readRecipesSync().length >= 3)
  } finally {
    process.env.HOME = prevHome
    await rm(fakeHome, { recursive: true, force: true })
  }
})
