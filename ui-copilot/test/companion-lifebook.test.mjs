/**
 * **她这一生的账本**（life-events）与"定期从一生重算三观"。
 *
 * 老板 2026-12-13 定的形状：
 *   "这个人物小传是要自动生长的，也就是当下发生的有意义的历史会被追加进入这个小传，
 *    然后定期统一的从小传生成三观，这才是健康的。"
 * 以及一句要求：**"你要保证这个机制是可靠的。"**
 *
 * 所以这一组测试不打人情牌，只钉可靠性：
 * - 幂等：同一件事判两次，账本只长一条；
 * - 冷写：解释腔进不来，**被挡的原样交回去**（不许默默吃掉）；
 * - 坏行：一行写坏不该让她整个一生读不出来；
 * - 条件：没新事不算、没满 7 天不算、首次要算；
 * - 写回：`from:'lived'` 一位不动，旧底色进 `retired`（历史不许被抹）；
 * - 原子：写坏半截不许发生（临时文件 + rename）。
 */
import assert from 'node:assert/strict'
import { mkdtemp, readFile, writeFile, mkdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import {
  CREED_COOLDOWN_MS,
  appendLifeEvents,
  isColdFact,
  lifeEventsPath,
  readLifeEvents,
  rebuildCreed,
  refOf,
} from '../lib/companion-lifebook.js'
import { readCreed, writeCreed } from '../lib/companion-creed.js'

const NOW = new Date('2026-12-13T20:00:00+08:00').getTime()
const DAY = 24 * 60 * 60 * 1000

const fresh = async () => {
  const root = await mkdtemp(join(tmpdir(), 'lifebook-'))
  return { root, done: () => rm(root, { recursive: true, force: true }) }
}

/** 造一个角色包：只有小传，够 rebuild 用。 */
const packOf = async (root, backstory = '我从小在姑苏长大，见惯了他练剑。') => {
  const dir = join(root, 'pack')
  await mkdir(dir, { recursive: true })
  await writeFile(join(dir, 'backstory.md'), backstory, 'utf8')
  return dir
}

test('冷写：事实进得来，解释挡得住', () => {
  assert.equal(isColdFact('把窗纸糊上了，手冻得发僵'), true)
  assert.equal(isColdFact('去食摊吃了一碗热的，汤里放了葱'), true)
  /* 解释腔：心得、总结、"我终于明白了"——这些不是"发生了什么"。 */
  assert.equal(isColdFact('我终于明白干活要靠自己'), false)
  assert.equal(isColdFact('我学会了先动手再想'), false)
  assert.equal(isColdFact('这世上的事都得自己扛，我这才想通'), false)
  /* 长度：太短不是事，太长不是一句话。 */
  assert.equal(isColdFact('烧水'), false)
  assert.equal(isColdFact('一'.repeat(80)), false)
})

test('幂等键：同内容同 ref，不同内容不同 ref', () => {
  const a = refOf('life', 1797000000000, '把窗纸糊上了')
  const b = refOf('life', 1797000000000, '把窗纸糊上了')
  const c = refOf('life', 1797000000000, '把书翻到第三页')
  assert.equal(a, b)
  assert.notEqual(a, c)
  assert.ok(a.length > 0 && a.length <= 12)
})

test('追加：同一批写两次，第二次一条不入', async () => {
  const { root, done } = await fresh()
  try {
    const rows = [
      { ref: refOf('life', NOW, '把窗纸糊上了，手冻得发僵'), at: NOW, what: '把窗纸糊上了，手冻得发僵', why: '那天风大' },
      { ref: refOf('life', NOW, '去食摊吃了一碗热的'), at: NOW, what: '去食摊吃了一碗热的', why: '第一次自己去' },
    ]
    const first = await appendLifeEvents(root, '王语嫣', rows)
    assert.equal(first.added, 2)
    const second = await appendLifeEvents(root, '王语嫣', rows)
    assert.equal(second.added, 0)
    assert.equal(second.duplicate, 2)
    const events = await readLifeEvents(root, '王语嫣')
    assert.equal(events.length, 2)
  } finally {
    await done()
  }
})

test('被冷写挡下的，原样交回去（不许默默吃掉）', async () => {
  const { root, done } = await fresh()
  try {
    const result = await appendLifeEvents(root, '王语嫣', [
      { ref: 'x1', at: NOW, what: '我终于明白了靠自己最稳', why: '想通了' },
    ])
    assert.equal(result.added, 0)
    assert.equal(result.rejected.length, 1)
    assert.match(result.rejected[0].what, /终于明白/)
  } finally {
    await done()
  }
})

test('坏行跳过：一行写坏不许让她整个一生读不出来', async () => {
  const { root, done } = await fresh()
  try {
    await mkdir(join(root, '王语嫣'), { recursive: true })
    const good = JSON.stringify({ ref: 'a', at: NOW, what: '把书翻到第三页，字都认得', why: '看进去了' })
    await writeFile(lifeEventsPath(root, '王语嫣'), `{坏掉的一行\n${good}\n\n`, 'utf8')
    const events = await readLifeEvents(root, '王语嫣')
    assert.equal(events.length, 1)
    assert.equal(events[0].ref, 'a')
  } finally {
    await done()
  }
})

test('读回来按时间升序：她的一生要有先后', async () => {
  const { root, done } = await fresh()
  try {
    await appendLifeEvents(root, '王语嫣', [
      { ref: 'late', at: NOW + DAY, what: '后天做的事，写在前面', why: '' },
      { ref: 'early', at: NOW, what: '今天做的事，写在后面', why: '' },
    ])
    const events = await readLifeEvents(root, '王语嫣')
    assert.deepEqual(events.map(row => row.ref), ['early', 'late'])
  } finally {
    await done()
  }
})

test('重算：没有账本就不算', async () => {
  const { root, done } = await fresh()
  try {
    const packDir = await packOf(root)
    let called = 0
    const result = await rebuildCreed({
      root, name: '王语嫣', packDir, at: NOW,
      generate: async () => { called += 1; return '{}' },
    })
    assert.equal(result.rebuilt, false)
    assert.equal(result.why, 'no-events')
    assert.equal(called, 0)
  } finally {
    await done()
  }
})

test('重算：首次就认，且只动底色那组，lived 一位不动', async () => {
  const { root, done } = await fresh()
  try {
    const packDir = await packOf(root)
    await appendLifeEvents(root, '王语嫣', [
      { ref: 'e1', at: NOW - DAY, what: '把窗纸糊上了，手冻得发僵', why: '风大' },
    ])
    /* 先有两条生活里磨出来的增量：重算不许碰它们。 */
    await writeCreed(root, '王语嫣', {
      lines: [
        { key: 'value', text: '手里有件熟事做着，人就稳', at: NOW - 3 * DAY, hits: 0, drift: 0, from: 'lived' },
        { key: 'life', text: '想要什么，先自己动手', at: NOW - 2 * DAY, hits: 0, drift: 0, from: 'lived' },
      ],
    })
    const result = await rebuildCreed({
      root, name: '王语嫣', packDir, at: NOW,
      generate: async () => JSON.stringify({
        self: '我是个说不出口的人',
        world: '世上的事都得自己走过去',
        others: '别人问什么，我未必答得上',
      }),
    })
    assert.equal(result.rebuilt, true)
    const creed = await readCreed(root, '王语嫣')
    const backstory = creed.lines.filter(row => row.from === 'backstory')
    const lived = creed.lines.filter(row => row.from === 'lived')
    assert.equal(backstory.length, 3)
    assert.equal(lived.length, 2)
    assert.equal(creed.life?.count, 1)
    assert.equal(creed.life?.rebuiltAt, NOW)
  } finally {
    await done()
  }
})

test('重算：没有新事不算，冷却期内不算，过了冷却且有事才算', async () => {
  const { root, done } = await fresh()
  try {
    const packDir = await packOf(root)
    await appendLifeEvents(root, '王语嫣', [
      { ref: 'e1', at: NOW - 10 * DAY, what: '把窗纸糊上了，手冻得发僵', why: '' },
      { ref: 'e2', at: NOW - 9 * DAY, what: '去食摊吃了一碗热的', why: '' },
    ])
    /* 让 generate 按调用次数返回不同的三格，好区分"算过几次"。 */
    let round = 0
    const generate = async () => {
      round += 1
      return JSON.stringify({ self: `第${round}版`, world: 'w', others: 'o' })
    }
    await writeCreed(root, '王语嫣', {
      lines: [{ key: 'self', text: '第一版', at: NOW - 20 * DAY, hits: 0, drift: 0, from: 'backstory' }],
      life: { count: 1, rebuiltAt: NOW - 2 * DAY },
    })
    const cooling = await rebuildCreed({ root, name: '王语嫣', packDir, at: NOW, generate })
    assert.equal(cooling.rebuilt, false)
    assert.equal(cooling.why, 'cooling')

    /* 加一件新事，但还在冷却里——仍不算。 */
    await appendLifeEvents(root, '王语嫣', [
      { ref: 'e3', at: NOW, what: '照着灯把字抄了半页', why: '' },
    ])
    const stillCooling = await rebuildCreed({ root, name: '王语嫣', packDir, at: NOW, generate })
    assert.equal(stillCooling.rebuilt, false)
    assert.equal(stillCooling.why, 'cooling')

    /* 过了冷却期：算，且旧底色进了 retired。 */
    const later = NOW + CREED_COOLDOWN_MS + 1000
    const rebuilt = await rebuildCreed({ root, name: '王语嫣', packDir, at: later, generate })
    assert.equal(rebuilt.rebuilt, true)
    const creed = await readCreed(root, '王语嫣')
    assert.equal(creed.retired?.length, 1)
    assert.equal(creed.retired?.[0].text, '第一版')

    /* 再算一次：没有新事，就不该再动。 */
    const again = await rebuildCreed({ root, name: '王语嫣', packDir, at: later + CREED_COOLDOWN_MS + 1000, generate })
    assert.equal(again.rebuilt, false)
    assert.equal(again.why, 'nothing-new')
  } finally {
    await done()
  }
})

test('落盘是原子的：文件永远是完整 JSON，retired 读得回来', async () => {
  const { root, done } = await fresh()
  try {
    await writeCreed(root, '王语嫣', {
      lines: [{ key: 'self', text: '看穿一个人之后就很难再喜欢他', at: NOW, hits: 0, drift: 0, from: 'backstory' }],
      retired: [{ key: 'self', text: '以前那句', at: NOW - DAY, hits: 0, drift: 0, from: 'backstory' }],
      life: { count: 3, rebuiltAt: NOW },
    })
    const raw = await readFile(join(root, '王语嫣', 'creed.json'), 'utf8')
    assert.doesNotThrow(() => JSON.parse(raw))
    const creed = await readCreed(root, '王语嫣')
    assert.equal(creed.retired?.length, 1)
    assert.equal(creed.life?.count, 3)
  } finally {
    await done()
  }
})
