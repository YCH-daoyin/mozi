/**
 * **她翻到过的那几页字。**
 *
 * 这组测试守的是老板今天那两句：
 *
 *   17:49 "可是我问她红楼梦，她说读过，这就是悖论啊，本质上她还是在演。实际上她啥都知道。"
 *   18:19 "那么你觉得在她们这个世界里，知识的天花板在哪里？"
 *
 * 所以守四件事：
 *
 * 一、**翻到的是具体的一页**，而且顺着读：第 1 页、第 2 页……
 * 二、**书是有限的，会读光**。翻完就是翻完，不会又长出新的——
 *    永远翻得完等于永远翻不完，等于没有天花板。
 * 三、**只记她真翻过的**：同一页不记两条，旧的不无限堆。
 * 四、**清单外的书，提示词里一个字都不给**——她的"读过"必须有来处。
 */
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import {
  BOOKS,
  KNOWS_RULE,
  LEAF_WHERE,
  commitPage,
  leafAt,
  readTexts,
  rememberLeaf,
  seenIn,
  textsPrompt,
  turnPage,
  writeTexts,
} from '../lib/companion-texts.js'

const DAY = '2026-11-27'
const NOW = new Date('2026-11-27T20:00:00+08:00').getTime()

test('T-1 三处地方各有各的纸，页从第 1 页起，不前不后', () => {
  for (const where of LEAF_WHERE) {
    const leaf = leafAt(where, 0, DAY)
    assert.ok(leaf !== undefined, `${where} 第一页必须存在`)
    assert.equal(leaf.where, where)
    assert.ok(BOOKS[where][0].pages.includes(leaf.line))
    if (where !== 'street') assert.equal(leaf.page, 1)
  }
})

test('T-2 顺着读：第 1 页 → 第 2 页 → 第 3 页，页页不同', () => {
  const pages = [0, 1, 2].map(seen => leafAt('home', seen, DAY))
  assert.deepEqual(pages.map(leaf => leaf.page), [1, 2, 3])
  assert.equal(new Set(pages.map(leaf => leaf.line)).size, 3, '三页不该是同一句话')
})

test('T-3 书是有限的：翻到末页就没了，不会又长出新页', () => {
  const total = BOOKS.home[0].pages.length
  const last = leafAt('home', total - 1, DAY)
  assert.equal(last.page, total)
  assert.equal(leafAt('home', total, DAY), undefined, '翻完了就是翻完了')
  assert.equal(leafAt('home', total + 5, DAY), undefined, '翻过头也不会冒出第 99 页')
})

test('T-4 街上的告示天天换：不是进度，也不算读完', () => {
  for (const day of ['2026-11-20', '2026-11-21', '2026-11-22']) {
    const leaf = leafAt('street', 99, day)
    assert.ok(leaf !== undefined, '告示永远有——这世界每天在往外贴东西')
    assert.equal(leaf.page, 0, '告示不是书，没有页码')
  }
  assert.equal(seenIn([{ id: 'street:x', where: 'street', line: 'x', at: 1 }], 'street'), 0)
})

test('T-5 同一页不记两条：她来回翻同一页，那是同一页', () => {
  const leaf = leafAt('home', 0, DAY)
  let list = []
  for (let index = 0; index < 5; index += 1) {
    list = rememberLeaf(list, leaf, 1000 + index)
  }
  assert.equal(list.length, 1)
  assert.equal(list[0].at, 1004)
  assert.equal(list[0].page, 1, '页码跟着记，才知道她读到哪儿了')
})

test('T-6 旧页不会无限堆，最多留十二条', () => {
  let list = []
  for (let index = 0; index < 40; index += 1) {
    list = rememberLeaf(list, { id: `x:${index}`, where: 'home', book: 'x', page: index, total: 99, line: `第${index}页` }, index * 1000)
  }
  assert.equal(list.length, 12)
  assert.ok(list[0].at > list[list.length - 1].at, '新的在前')
})

test('T-7 没翻过任何字，就不注入——平台不替她编一页', () => {
  assert.equal(textsPrompt([], 0), '')
})

test('T-8 翻过的页按"今天/昨天"说人话，带上第几页，原文一个字不改', () => {
  const first = leafAt('home', 0, DAY)
  const second = leafAt('home', 1, DAY)
  const text = textsPrompt(
    [
      { id: first.id, where: 'home', line: first.line, at: NOW - 2 * 3600_000, page: 1 },
      { id: second.id, where: 'home', line: second.line, at: NOW - 30 * 3600_000, page: 2 },
    ],
    NOW,
  )
  assert.ok(text.includes('【你翻到过的那几页 · 只有这些】'))
  assert.ok(text.includes('今天'))
  assert.ok(text.includes('昨天'))
  assert.ok(text.includes('第1页，'))
  assert.ok(text.includes(first.line), '原样给出，不换词、不解释')
})

test('T-9 翻书是一次往前推：turnPage 算下一页，翻完了有话说', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-texts-'))
  try {
    const entity = 'demo'
    const first = await turnPage(root, entity, NOW)
    assert.equal(first.leaf.page, 1)
    assert.ok(first.line.includes('翻到第1页'))
    await commitPage(root, entity, first.kept, first.leaf, NOW)

    const second = await turnPage(root, entity, NOW)
    assert.equal(second.leaf.page, 2, '翻过一次，下次就是第二页')

    /** 一口气翻完，最后一句应当是"翻完了"，不是报错。 */
    let page = second
    let guard = 0
    while (page.leaf !== undefined && guard < 50) {
      await commitPage(root, entity, page.kept, page.leaf, NOW)
      page = await turnPage(root, entity, NOW)
      guard += 1
    }
    assert.equal(page.leaf, undefined)
    assert.ok(page.line.includes('翻完了'), '读完了是结局，不是失败')
    assert.ok(page.line.includes(BOOKS.home[0].name))
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('T-10 落盘能读回来；没有这份账就当没翻过', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-texts-'))
  try {
    assert.deepEqual(await readTexts(root, '王语嫣'), [])
    const leaf = leafAt('library', 0, DAY)
    await writeTexts(root, '王语嫣', rememberLeaf([], leaf, 1234))
    const back = await readTexts(root, '王语嫣')
    assert.equal(back.length, 1)
    assert.equal(back[0].line, leaf.line)
    assert.equal(back[0].page, 1)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

/**
 * **规矩这一段是拦人的地方，所以逐条守。**
 *
 * 缺一条，她就又能"把一本书讲完整"——那是说书人，不是她。
 */
test('T-11 "我知道"的规矩：引话要有来处、名儿不等于内容、不许讲完整', () => {
  assert.ok(KNOWS_RULE.includes('上面列了几页'), '凭据就是列出来的那几页')
  assert.ok(KNOWS_RULE.includes('只听过一个名儿'), '听过名儿 ≠ 读过')
  assert.ok(KNOWS_RULE.includes('没碰过'), '没碰过就说没碰过')
  assert.ok(KNOWS_RULE.includes('别把一本书讲完整'), '讲完整的是说书人')
  assert.ok(KNOWS_RULE.includes('记不全就说记不全'), '磨损是曾在的本相')
  assert.ok(KNOWS_RULE.includes('书不在了'), '背得一字不差 = 书还在手上 = 不可能')
})
