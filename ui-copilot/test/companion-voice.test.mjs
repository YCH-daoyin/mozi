/**
 * 口癖统计的口径：**"出现过"和"起头"是两件事**。
 *
 * 踩过：她把"哟"当起句的招牌（连着四句"哟，……"），
 * 平台却提醒她"你老拿「得」起头（7 次）"——而那七次"得"全在
 * "经得住""猜得快""递得跟"这种补语里，一次都没起过头。
 * 说法和数据对不上，她照着改也没得改，只会更乱。
 *
 * 所以分两份记：`recentFillers`（出现几次，用于"嘴边常挂"）、
 * `recentHeads`（每轮的真正起头，用于"老拿它起头"）。
 */
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { readLife, selfStateText } from '../lib/companion-life.js'

const DAY = new Date('2026-11-21T10:00:00+08:00').getTime()

const withStyle = async (style) => {
  const root = await mkdtemp(join(tmpdir(), 'voice-'))
  const life = await readLife(root, '黄蓉', DAY)
  return { life: { ...life, style: { ...life.style, ...style } }, done: () => rm(root, { recursive: true, force: true }) }
}

test('连着三句"哟"起头 → 会提醒"老拿「哟」起头"', async () => {
  const { life, done } = await withStyle({ recentHeads: ['哟', '哟', '哟'], recentFillers: ['哟', '哟', '哟'] })
  try {
    const text = selfStateText(life, DAY)
    assert.match(text, /老拿「哟」起头（3 次了）/)
  } finally {
    await done()
  }
})

test('"得"出现七次但一次没起头 → 不许说它起头', async () => {
  const { life, done } = await withStyle({
    recentHeads: ['', '', '', ''],
    recentFillers: ['得', '得', '得', '得', '得', '得', '得'],
  })
  try {
    const text = selfStateText(life, DAY)
    assert.ok(!text.includes('「得」起头'), '出现次数不能当成起头次数')
    assert.ok(!text.includes('老拿'))
  } finally {
    await done()
  }
})

test('旧数据没有 recentHeads 也不崩（按空窗口算）', async () => {
  const { life, done } = await withStyle({ recentHeads: undefined, recentFillers: ['哟', '哟', '哟', '哟'] })
  try {
    const text = selfStateText(life, DAY)
    assert.ok(!text.includes('起头'))
  } finally {
    await done()
  }
})
