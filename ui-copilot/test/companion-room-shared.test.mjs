/**
 * **同处一室：共享话语，不共享座位表。**
 *
 * 来历（2026-11-24 19:19 茶馆，黄蓉 × 欧阳克）：两个人各自一个模型、
 * 同一个话筒，谁也不知道对方坐哪，于是演出一场好戏——
 * 她说「这半张桌空了一晚上，人影都没一个」，他说「这半张桌就是我占着的那半张」。
 * 老板当场插进去闹了一场，还骂了欧阳克一句"孙子"。
 *
 * 这场戏是**涌现**出来的，不是写出来的。所以这里的断言有两条方向相反的：
 *
 *   I-04 正向：**说过的话必须共享**。谁在屋里说话，另一个人的上下文里得有。
 *        （这一条原先成立——欧阳克能引用黄蓉 90 秒前的原话，证据在案。）
 *   I-05 反向：**座位表不许共享**。平台要是贴一张"在座：黄蓉、欧阳克"，
 *        那场分歧就没了，戏也就没了。守住"不修"和守住"能用"一样重要。
 */
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { readRoom, roomPrompt, sayInRoom } from '../lib/companion-room.js'

const fresh = async () => {
  const root = await mkdtemp(join(tmpdir(), 'room-'))
  return { root, done: () => rm(root, { recursive: true, force: true }) }
}

test('I-04 两个人各说一句，彼此的上下文里都有对方那句', async () => {
  const { root, done } = await fresh()
  try {
    const now = Date.now()
    await sayInRoom(root, 'teahouse', { who: '黄蓉', text: '这屋里值钱的就是这点人声。', at: now, kind: 'say' })
    await sayInRoom(root, 'teahouse', { who: '欧阳克', text: '她嫌火太凶，我嫌火不稳。', at: now + 5_000, kind: 'say' })

    const log = await readRoom(root, 'teahouse', 10)
    const hers = roomPrompt(log, '黄蓉')
    const his = roomPrompt(log, '欧阳克')

    assert.ok(hers.includes('我嫌火不稳'), '她得看得见欧阳克刚说的那句')
    assert.ok(his.includes('值钱的就是这点人声'), '他也得看得见她那句')
    /** 自己的话写成"你"，别人的话写名字——这是她的视角，不是上帝视角。 */
    assert.match(hers, /你：这屋里值钱的就是这点人声/)
    assert.match(hers, /欧阳克：她嫌火太凶/)
  } finally {
    await done()
  }
})

test('I-05 反向守卫：平台不贴座位表——谁在这儿，让她自己从话里认', async () => {
  const { root, done } = await fresh()
  try {
    await sayInRoom(root, 'teahouse', { who: '黄蓉', text: '人不少。', at: Date.now(), kind: 'say' })
    const text = roomPrompt(await readRoom(root, 'teahouse', 10), '黄蓉')
    /** 座位表长这样：在座、同桌、谁坐在哪边。一句都不许有。 */
    assert.ok(!/在座|座位|谁坐在|同桌的是/.test(text), `不许出现座位表：${text}`)
    /** 但"这件事得由你自己推"必须写明——她原先不知道这该由自己推，才把人读没了。 */
    assert.match(text, /从话里认/)
  } finally {
    await done()
  }
})

test('I-04 屋里的话带钟点：接话要接得上"刚才"，不是"刚才那一下"', async () => {
  const { root, done } = await fresh()
  try {
    const at = new Date('2026-11-24T19:19:04+08:00').getTime()
    await sayInRoom(root, 'teahouse', { who: '欧阳克', text: '人多好啊。', at, kind: 'say' })
    const text = roomPrompt(await readRoom(root, 'teahouse', 10), '黄蓉')
    assert.match(text, /19:19 欧阳克：人多好啊/)
  } finally {
    await done()
  }
})
