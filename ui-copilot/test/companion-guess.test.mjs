/**
 * **拿不准的时候：平台只递三样，策略归她。**
 *
 * 老板 2026-12-13 21:31：
 *   "用户的话语里面没有明确指代的时候，如何从最近的聊天记录里猜……
 *    一种是猜到之后不管对错就顺着这个往下说，直到被用户发现牛头不对马嘴时候打断；
 *    另一种是猜到之后跟用户确认……这两种行为都合理，只是不同性格人可能采取的策略不一样。"
 *
 * 这一组测试钉的是**通用性**，不是某个人：
 * - 段里只出现"哪件 / 多确定 / 凭哪句"，没有"你该问""你该接"；
 * - 把握高低只改措辞（像是 / 可能是 / 也说不准），不改动作；
 * - 三条线（不赌细节、赌错能认、不确定不装确定）在段里；
 * - 没有 guess 就一个字都不给（不占位、不写"没有猜测"）。
 */
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { buildSelf, loadSelfData } from '../lib/companion-self.js'

const NOW = new Date('2026-12-13T21:30:00+08:00').getTime()

const fresh = async () => {
  const root = await mkdtemp(join(tmpdir(), 'guess-'))
  return { root, done: () => rm(root, { recursive: true, force: true }) }
}

const build = async (root, guess, name = '某人') => {
  const data = await loadSelfData(root, name, NOW)
  return buildSelf({
    name,
    now: NOW,
    mode: 'room',
    place: { id: 'home-x', name: '某间屋' },
    present: [],
    heard: '你还记不记得咱俩之前那件事',
    coordText: '',
    officerBlock: '',
    nowBlock: '',
    guess,
    atHome: true,
  }, data)
}

test('有 guess：只给哪件/多确定/凭哪句，不给"该怎么办"', async () => {
  const { root, done } = await fresh()
  try {
    const parts = await build(root, {
      what: '他说的那件带酒的事',
      confidence: 0.6,
      evidence: '你还记得我上次说的事吗',
    })
    const part = parts.find(row => row.id === 'now.guess')
    assert.ok(part !== undefined, '应该有 now.guess 段')
    assert.match(part.text, /可能是：他说的那件带酒的事/)
    assert.match(part.text, /凭的是他这句：「你还记得我上次说的事吗」/)
    /** 策略不能由平台写死。 */
    assert.doesNotMatch(part.text, /你应该问|建议回问|先问她一句/)
    /** 三条线要在。 */
    assert.match(part.text, /别把猜的说成记得的/)
    assert.match(part.text, /别替他编那件事里的细节/)
    assert.match(part.text, /被说穿了就当场认/)
  } finally {
    await done()
  }
})

test('把握高低只改措辞，不改动作', async () => {
  const { root, done } = await fresh()
  try {
    const high = (await build(root, { what: '那件带酒的事', confidence: 0.9, evidence: '上次那事' }))
      .find(row => row.id === 'now.guess')
    const low = (await build(root, { what: '那件带酒的事', confidence: 0.2, evidence: '上次那事' }))
      .find(row => row.id === 'now.guess')
    assert.match(high.text, /像是：/)
    assert.match(low.text, /也说不准，可能是：/)
    /**
     * 高低两版**后面那三行必须一样**——把握不该改变"该问还是该接"，
     * 它只改变她读到的那句话有多可靠。
     */
    const tail = text => text.split('\n').slice(2).join('\n')
    assert.equal(tail(high.text), tail(low.text))
  } finally {
    await done()
  }
})

test('没有 guess：一个字都不给（不占位）', async () => {
  const { root, done } = await fresh()
  try {
    const parts = await build(root, undefined)
    assert.equal(parts.find(row => row.id === 'now.guess'), undefined)
  } finally {
    await done()
  }
})
