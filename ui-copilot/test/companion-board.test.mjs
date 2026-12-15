/**
 * **街口那块砖：公共的话。**
 *
 * 2026-11-28 14:07 老板："设立一个讨论区或者论坛，社会上的人来讨论公共治理，
 * 这样逼着这些 agent 不能不辩论发表意见，但是这个怎么设计我还没想好。"
 *
 * 这一组守三条（都来自基座，不来自产品直觉）：
 * - **平台不出题**：板上只有活人说的话，没有"请讨论"；
 * - **逼是后果**：不写"你必须表态"，沉默的代价由那个世界的规矩承担；
 * - **及物**：刻上去的话别人读得到；一句没人接，世界对它的回应就是"没有回应"。
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { boardPrompt, postToBoard, readBoard } from '../lib/companion-board.js'

const fresh = async () => {
  const root = await mkdtemp(join(tmpdir(), 'board-'))
  return { root, done: () => rm(root, { recursive: true, force: true }) }
}

test('刻一句就真留在砖上（及物）', async () => {
  const { root, done } = await fresh()
  try {
    const wrote = await postToBoard(root, { who: '王语嫣', place: 'well', text: '井台的桶，谁提上来的谁倒回去。', at: 1_000 })
    assert.equal(wrote.ok, true)
    assert.match(wrote.line, /刻下/)
    const rows = await readBoard(root)
    assert.equal(rows.length, 1)
    assert.equal(rows[0].who, '王语嫣')
    assert.equal(rows[0].text, '井台的桶，谁提上来的谁倒回去。')
  } finally {
    await done()
  }
})

test('一个字也没刻的，刻不上去', async () => {
  const { root, done } = await fresh()
  try {
    const wrote = await postToBoard(root, { who: '阿箬', place: 'well', text: '   ', at: 1 })
    assert.equal(wrote.ok, false)
    assert.equal((await readBoard(root)).length, 0)
  } finally {
    await done()
  }
})

test('新的在前，旧的会被挤掉（砖就这么大）', async () => {
  const { root, done } = await fresh()
  try {
    for (let i = 0; i < 45; i += 1) {
      await postToBoard(root, { who: '阿箬', place: 'well', text: `第 ${i} 句`, at: 1_000 + i })
    }
    const rows = await readBoard(root, 100)
    assert.equal(rows.length, 40, '砖上只留四十条')
    assert.equal(rows[0].text, '第 44 句', '最新的在最上面')
    assert.ok(!rows.some(row => row.text === '第 0 句'), '最早的被挤掉了')
  } finally {
    await done()
  }
})

test('提示词只给别人的话，且不带一句"你怎么看"', async () => {
  const { root, done } = await fresh()
  try {
    await postToBoard(root, { who: '金镶玉', place: 'well', text: '水是我不收钱的，可桶得自己倒。', at: Date.now() - 60_000 })
    await postToBoard(root, { who: '王语嫣', place: 'well', text: '我自己说的那句。', at: Date.now() - 30_000 })
    const text = await boardPrompt(root, '王语嫣')
    assert.match(text, /金镶玉/)
    assert.match(text, /桶得自己倒/)
    assert.ok(!text.includes('我自己说的那句'), '自己刚刻的不念给自己听')
    /**
     * **平台不许催她表态。**
     * "你怎么看""请发表意见"——那是出题，一出题讨论就变成答题。
     */
    assert.ok(!/你怎么看|请发表|你怎么想|说说你的看法/.test(text), '平台不出题')
  } finally {
    await done()
  }
})

test('板上空的就一个字不说（不编一句"暂无讨论"）', async () => {
  const { root, done } = await fresh()
  try {
    assert.equal(await boardPrompt(root, '王语嫣'), '')
  } finally {
    await done()
  }
})

test('坏行跳过：一块砖上有一行看不清，不该让整面砖都读不出来', async () => {
  const { root, done } = await fresh()
  try {
    const { writeFile, mkdir } = await import('node:fs/promises')
    await mkdir(join(root, 'world'), { recursive: true })
    await writeFile(join(root, 'world', 'board.jsonl'), [
      JSON.stringify({ at: 2, who: '阿箬', place: 'well', text: '好的一行' }),
      '这不是 JSON',
      '',
    ].join('\n'), 'utf8')
    const rows = await readBoard(root)
    assert.equal(rows.length, 1)
    assert.equal(rows[0].text, '好的一行')
  } finally {
    await done()
  }
})
