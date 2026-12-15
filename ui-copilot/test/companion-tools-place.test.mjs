/**
 * **工具那一层：她手里那只手，说出来的话得跟她做的是一回事。**
 *
 * 为什么要单独测工具层（不是重复 I-03）：
 * 踩过（2026-11-22）：`execute` 返回了 `closed: true`，但 schema 是
 * `additionalProperties: false` 且没声明它——校验直接把结果判成错，
 * 她收到 `"value.closed" is not a declared property`，然后**把平台报错当成事实
 * 写进了日记**："那只手不听话，报的是 value.closed…"。
 *
 * 所以这里不只测逻辑，还**真的调那只手**、真的过一遍 `output.render`：
 * schema 与实现不同步，这一组会红。
 */
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { registerCompanionTools } from '../lib/companion-tools.js'
import { EMPTY_LIFE, writeLife } from '../lib/companion-life.js'
import { presenceOf, readPresence } from '../lib/companion-place.js'

/** 造一只"她"：屋子、里子、工具，全在临时目录里。 */
const makeHer = async (options) => {
  const root = await mkdtemp(join(tmpdir(), 'tools-'))
  const tools = new Map()
  const ctx = { tools: { register: def => { tools.set(def.name, def); return () => {} } } }
  const deps = { roster: async () => ['妲己'], root: () => root, entityOf: async () => '妲己' }
  registerCompanionTools(ctx, deps)
  /**
   * **世界现在有门了。**
   *
   * 二十处场所都挂着 unlock（先听说、再看见、最后进得去）。
   * 这里直接把她已经走到过的那几趟写上——不然茶楼在她眼里根本不存在，
   * 这一组测的就不是"出门"而是"找不到地方"了。
   */
  await mkdir(join(root, '妲己'), { recursive: true })
  await writeFile(join(root, '妲己', 'progress.json'), JSON.stringify({
    visits: { doorstep: 3, corridor: 2, lobby: 2, street: 3 },
    heard: ['茶楼'],
  }), 'utf8')
  const base = EMPTY_LIFE('妲己', options.now)
  await writeLife(root, {
    ...base,
    awaitingSince: options.liveTalk ? options.now - 90_000 : 0,
  })
  return { root, go: tools.get('go_out'), done: () => rm(root, { recursive: true, force: true }) }
}

const at = hour => new Date(`2026-11-24T${String(hour).padStart(2, '0')}:00:00+08:00`).getTime()

test('工具层：正在说话时出门 → 还没动身，渲染里说得清楚', async t => {
  const now = at(19)
  t.mock.timers.enable({ apis: ['Date'], now })
  const her = await makeHer({ now, liveTalk: true })
  try {
    const out = await her.go.execute(
      { place: '茶楼', why: '去听个热闹', minutes: 45 },
      { agent: { id: 'a' } },
    )
    assert.equal(out.deferred, true, '刚说完话就出门，必须是"还没动身"')
    assert.ok(out.departAt > now)

    /** 读位置：这一秒她还在屋里。 */
    assert.equal(presenceOf(await readPresence(her.root), '妲己', now + 1_000).place, 'room')

    const rendered = her.go.output.render({}, out).map(row => row.text).join('\n')
    assert.match(rendered, /动身|还在屋里/, `她得知道自己还没走：${rendered}`)
    assert.ok(!rendered.includes('你到了'), '还没到，不能说"你到了"')
  } finally {
    await her.done()
  }
})

test('工具层：没人说话时出门 → 当场就走，不凭空多等三分钟', async t => {
  const now = at(19)
  t.mock.timers.enable({ apis: ['Date'], now })
  const her = await makeHer({ now, liveTalk: false })
  try {
    const out = await her.go.execute(
      { place: '茶楼', why: '去听个热闹', minutes: 45 },
      { agent: { id: 'a' } },
    )
    assert.equal(out.deferred ?? false, false)
    /**
     * **出门不再是瞬移（2026-12-13 23:5x）。**
     *
     * 老板："去打水的路上能被看到。"
     * 所以刚动身那一下，她**还在路上**（`place` 仍算出发地），
     * 走完那 6 分钟才落到 `teahouse`。契约变了，测试跟着变——
     * 否则"路上"这件事永远测不出来。
     */
    const walking = presenceOf(await readPresence(her.root), '妲己', now + 1_000)
    assert.equal(walking.place, 'room', '刚出门那一秒，人还在这条街上')
    const arrived = presenceOf(await readPresence(her.root), '妲己', now + 7 * 60_000)
    assert.equal(arrived.place, 'teahouse', '走完那段路就到了')
    const rendered = her.go.output.render({}, out).map(row => row.text).join('\n')
    assert.match(rendered, /你到了/)
  } finally {
    await her.done()
  }
})

test('工具层：夜里去，门就是关着——渲染与 schema 必须对得上', async t => {
  const now = at(22)
  t.mock.timers.enable({ apis: ['Date'], now })
  const her = await makeHer({ now, liveTalk: false })
  try {
    const out = await her.go.execute(
      { place: '茶楼', why: '去听个热闹', minutes: 45 },
      { agent: { id: 'a' } },
    )
    assert.equal(out.closed, true)
    /** 门关着就不许有一条"她在里面"的记录。 */
    assert.equal(presenceOf(await readPresence(her.root), '妲己', now).place, 'room')
    const rendered = her.go.output.render({}, out).map(row => row.text).join('\n')
    assert.match(rendered, /门关着/)
  } finally {
    await her.done()
  }
})
