/**
 * **三观：她自己认下的那几句。**
 *
 * 这一组守四件事，每一件今晚都吵过：
 *   一、**平台不代笔**——空着就空着，绝不替她编三句填上；
 *   二、**一次被顶不改口**——要磨到阈值，因为一次就翻的是墙头草；
 *   三、**改必须是她改**——替换那条时计数归零，等于她重新认了一次；
 *   四、**原样注入**——她写的字，提示词里一个字不改。
 */
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import {
  DRIFT_PER_HIT,
  EMPTY_CREED,
  REWRITE_AT,
  creedPrompt,
  needsRewrite,
  readCreed,
  recordHit,
  reviseLine,
  writeCreed,
} from '../lib/companion-creed.js'

const withRoot = async () => {
  const root = await mkdtemp(join(tmpdir(), 'creed-'))
  return { root, done: () => rm(root, { recursive: true, force: true }) }
}

const SAMPLE = {
  lines: [
    { key: 'world', text: '没有鬼，只有还没弄明白的事。', at: 1, hits: 0, drift: 0 },
    { key: 'value', text: '我是谁，只有我自己说了算。', at: 1, hits: 0, drift: 0 },
    { key: 'life', text: '人活着是为了弄明白。', at: 1, hits: 0, drift: 0 },
  ],
}

test('C-01 空着就是空着：三观没写出来，提示词里一个字都不许有', () => {
  assert.equal(creedPrompt(EMPTY_CREED), '', '平台替她编三观，等于又回到"我们设定她"')
})

test('C-02 她写的字原样进提示词，一个字不改', () => {
  const text = creedPrompt(SAMPLE)
  assert.match(text, /没有鬼，只有还没弄明白的事。/)
  assert.match(text, /我是谁，只有我自己说了算。/)
  assert.match(text, /人活着是为了弄明白。/)
  /** 顺序固定：世界 → 什么更要紧 → 怎么活。 */
  assert.ok(text.indexOf('世界是怎么回事') < text.indexOf('什么更要紧'))
  assert.ok(text.indexOf('什么更要紧') < text.indexOf('人该怎么活'))
})

test('C-03 明说"你可以改，但要你自己改"——这是她活的凭据', () => {
  /**
   * 2026-12-13 起三观分成「底色」与「增量」两段：
   * "你可以改，但要你自己改"挂在底色（`from: 'backstory'`）那一段上；
   * `SAMPLE` 没写 `from`，按增量算，所以这里单独给一份底色。
   * 增量那条提醒的是"能改上面那几条，但要慢——一次被顶不算数"。
   */
  const base = creedPrompt({ lines: SAMPLE.lines.map(row => ({ ...row, from: 'backstory' })) })
  assert.match(base, /你可以改，但要你自己改/)
  const lived = creedPrompt(SAMPLE)
  assert.match(lived, /一次被顶不算数/)
})

test('C-04 被顶一次不改口：一次就翻的人是墙头草', () => {
  const once = recordHit(SAMPLE, 'value')
  assert.equal(once.lines[1].hits, 1)
  assert.equal(once.lines[1].text, SAMPLE.lines[1].text, '被顶不改字')
  assert.ok(once.lines[1].drift < REWRITE_AT, '一次被顶远没到该改写的地步')
  /** 别的两条不受牵连。 */
  assert.equal(once.lines[0].hits, 0)
})

test('C-05 磨到阈值才该改写，且 drift 不许超过 1', () => {
  let creed = SAMPLE
  const times = Math.ceil(REWRITE_AT / DRIFT_PER_HIT)
  for (let index = 0; index < times + 8; index += 1) creed = recordHit(creed, 'value')
  assert.ok(creed.lines[1].drift <= 1, 'drift 越界了')
  assert.equal(creed.lines[1].drift, 1)
  const loose = needsRewrite(creed)
  assert.equal(loose?.key, 'value')
})

test('C-06 她自己改一句：新字生效，计数归零（等于重新认了一次）', () => {
  const old = recordHit(recordHit(SAMPLE, 'value'), 'value')
  const next = reviseLine(old, 'value', '我说了也不算——他们听不见。', 2)
  const line = next.lines.find(row => row.key === 'value')
  assert.equal(line.text, '我说了也不算——他们听不见。')
  assert.equal(line.hits, 0)
  assert.equal(line.drift, 0)
  assert.match(creedPrompt(next), /他们听不见/)
})

test('C-06 空话不许写进三观——她改写时也不能交白卷', () => {
  const next = reviseLine(SAMPLE, 'world', '   ', 2)
  assert.equal(next.lines[0].text, SAMPLE.lines[0].text, '空白替换会把她的三观抹掉')
})

test('C-07 存读一致；坏文件当空，不抛', async () => {
  const { root, done } = await withRoot()
  try {
    await writeCreed(root, '甲', SAMPLE)
    const back = await readCreed(root, '甲')
    assert.deepEqual(back.lines.map(row => row.text), SAMPLE.lines.map(row => row.text))

    /** 没写过的人：空。 */
    assert.deepEqual((await readCreed(root, '乙')).lines, [])

    /** 写坏了：也当空，不能让她整轮说不出话。 */
    const { writeFile, mkdir } = await import('node:fs/promises')
    await mkdir(join(root, '丙'), { recursive: true })
    await writeFile(join(root, '丙', 'creed.json'), '{坏了', 'utf8')
    assert.deepEqual((await readCreed(root, '丙')).lines, [])
  } finally {
    await done()
  }
})

test('C-07 缺字段的老文件：能读的都读进来，坏的丢掉', async () => {
  const { root, done } = await withRoot()
  try {
    const { writeFile, mkdir } = await import('node:fs/promises')
    await mkdir(join(root, '丁'), { recursive: true })
    await writeFile(join(root, '丁', 'creed.json'), JSON.stringify({
      lines: [
        { key: 'world', text: '没有鬼。' },
        { key: '乱写的', text: '这条不算。' },
        { key: 'life', text: '' },
      ],
    }), 'utf8')
    const creed = await readCreed(root, '丁')
    assert.equal(creed.lines.length, 1, '认不出的键和空句子都要丢掉')
    assert.equal(creed.lines[0].hits, 0, '缺计数就从 0 起，不许 NaN')
    assert.equal(creed.lines[0].drift, 0)
  } finally {
    await done()
  }
})
