/**
 * **提示词里要有「她此刻在做什么」**（2026-12-17 17:04 老板定，红队复核）。
 *
 * 王语嫣屋里那一轮（16:42）：trace 里 16:42:26 真有一条 `act_done「舀水喝」`，
 * 后台读得到（`doingOf`，界面上的"她在做什么"就是它），提示词里却没有——
 * 她手里只有"饿、黏、灶凉"，被问"忙什么"只能答"没忙什么"。
 *
 * 这一组守三件：
 * - 有 act_done 时，提示词带一行「你刚…」；没有就一个字都不编；超 6 小时不报；
 * - 屋里清单里便桶空着也报（原来 waste < 0.5 就查无此桶）；
 * - 记忆官规则写死了"now 不写行为/动作/说不说得出来"，并带反例。
 */
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'

import { buildSelf, loadSelfData } from '../lib/companion-self.js'
import { homePrompt, seedHome } from '../lib/companion-home.js'

const ROOT = join(fileURLToPath(new URL('.', import.meta.url)), '..')
const NOW = new Date('2026-12-16T16:50:00+08:00').getTime()

const roomCtx = (over = {}) => ({
  name: '王语嫣', now: NOW, mode: 'room',
  place: { id: 'home-王语嫣', name: '自己的屋' },
  present: [], heard: '忙什么呢？', coordText: '', officerBlock: '', nowBlock: '', atHome: true,
  ...over,
})

test('提示词带「你刚…」：最近一条 act_done 进 now.doing；没有不编、超 6 小时不报', async () => {
  const root = await mkdtemp(join(tmpdir(), 'doing-prompt-'))
  try {
    const data = await loadSelfData(root, '王语嫣', NOW)
    const act = { at: NOW - 8 * 60_000, kind: 'act_done', summary: '舀水喝：舀了半瓢凉水喝下去' }
    const parts = buildSelf(roomCtx(), { ...data, trace: [act] })
    const doing = parts.find(row => row.id === 'now.doing')
    assert.ok(doing !== undefined, '有 act_done，提示词里就该有 now.doing 这一段')
    assert.match(doing.text, /你刚/)
    assert.match(doing.text, /舀了半瓢凉水喝下去/)
    const none = buildSelf(roomCtx(), { ...data, trace: [] })
    assert.equal(none.find(row => row.id === 'now.doing'), undefined, '没有 act_done 就不许编一条')
    const stale = buildSelf(roomCtx(), { ...data, trace: [{ ...act, at: NOW - 7 * 3_600_000 }] })
    assert.equal(stale.find(row => row.id === 'now.doing'), undefined, '超过 6 小时的旧动作不报')
    /** `self_act` 不算（那是"要不要动手"的念头，多数是"没动手"的空转）。 */
    const selfAct = buildSelf(roomCtx(), { ...data, trace: [{ at: NOW - 60_000, kind: 'self_act', summary: '做饭' }] })
    assert.equal(selfAct.find(row => row.id === 'now.doing'), undefined)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('屋里清单：waste < 0.5 也报便桶（空着 / 才铺了个底）', () => {
  const stock = { ...seedHome(NOW), water: 30, rice: 12, firewood: 12 }
  const empty = homePrompt({ ...stock, waste: 0 })
  assert.match(empty, /便桶：刚倒过，空着/)
  const thin = homePrompt({ ...stock, waste: 0.3 })
  assert.match(thin, /便桶：才铺了个底/)
  const half = homePrompt({ ...stock, waste: 0.6 })
  assert.match(half, /便桶：半桶了/)
})

test('记忆官规则写死了禁令：now 不写行为/动作/说不说得出来，并带反例', async () => {
  const source = await readFile(join(ROOT, 'src', 'index.ts'), 'utf8')
  assert.match(source, /不许写她的行为\/动作/)
  assert.match(source, /说不说得出来/)
  assert.match(source, /话到嘴边先卡住了/)
})
