/** P4：限域自进化（改自己里间手面；门禁 + 版本 + 回滚 + 生效）。 */
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

test('workshop-tune：只许动里间可选工具，禁止关店里的手，可回滚，生效到手面', async () => {
  const fakeHome = await mkdtemp(join(tmpdir(), 'tune-home-'))
  const prevHome = process.env.HOME
  process.env.HOME = fakeHome
  try {
    const mod = await import(`../lib/workshop-tune.js?home=${encodeURIComponent(fakeHome)}`)
    const { setTune, rollbackTune, readTuneSync, effectiveShopkeeperTools } = mod
    const bad1 = await setTune(['bash'])
    assert.equal(bad1.ok, false)
    const bad2 = await setTune(['shop_point'])
    assert.equal(bad2.ok, false)
    const base = ['shop_point', 'workshop_recipe', 'workshop_draft']
    const ok = await setTune(['workshop_recipe'])
    assert.equal(ok.ok, true)
    assert.equal(ok.state.version, 1)
    assert.deepEqual([...effectiveShopkeeperTools(base)], ['shop_point', 'workshop_draft'])
    await setTune([])
    assert.equal(readTuneSync().version, 2)
    assert.deepEqual([...effectiveShopkeeperTools(base)], base)
    const rb = await rollbackTune()
    assert.equal(rb.ok, true)
    assert.deepEqual([...effectiveShopkeeperTools(base)], ['shop_point', 'workshop_draft'])
  } finally {
    process.env.HOME = prevHome
    await rm(fakeHome, { recursive: true, force: true })
  }
})
