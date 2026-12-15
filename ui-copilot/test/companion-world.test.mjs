/**
 * 世界可见性：**你不知道别人的柜子里有什么。**
 *
 * 踩过：白毫在欧阳克抽屉里，黄蓉从没听人说过，却张口就是"白毫倒是有一罐，
 * 在欧阳克手上"。数据没错，可这不是常识——真人闻不到别人柜子里的茶。
 * 她那句"我不开这个口"的分寸，是建在一个她不该有的上帝视角上。
 *
 * 从那天起，世界只按四件事放行：在她手上、无主、她经手过、她听说过。
 * "是熟人的"**不算**——熟不等于进过他家门。
 */
import assert from 'node:assert/strict'
import test from 'node:test'

import { visibleTo, worldPrompt } from '../lib/companion-world.js'

const NOW = new Date('2026-11-21T10:00:00+08:00').getTime()

/** 黄蓉的世界：白毫在欧阳克手上（她从没经手），另有一件搁在世上谁都能拿。 */
const world = () => ([
  {
    id: 'baihao',
    name: '一罐白毫',
    note: '锡罐，约四两。',
    owner: '欧阳克',
    qty: 1,
    madeAt: NOW,
    history: [{ at: NOW, from: 'world', to: '欧阳克', note: '自己带上来的' }],
  },
  {
    id: 'oldfan',
    name: '一把旧扇',
    note: '竹骨折扇，扇面磨白了。',
    owner: 'world',
    qty: 1,
    madeAt: NOW,
    history: [{ at: NOW, from: 'world', to: 'world', note: '原先就搁在这' }],
  },
  {
    id: 'needle',
    name: '一包绣针',
    note: '牛皮纸包着十根。',
    owner: '黄蓉',
    qty: 1,
    madeAt: NOW,
    history: [{ at: NOW, from: 'world', to: '黄蓉', note: '自己买的' }],
  },
])

test('别人柜子里的东西看不见——没经手、没听说就是看不见', () => {
  const seen = visibleTo(world(), { who: '黄蓉', knownIds: [] })
  assert.deepEqual(seen.map(row => row.id), ['oldfan', 'needle'])
})

test('自己手上的、无主的，都看得见', () => {
  const seen = visibleTo(world(), { who: '黄蓉' })
  assert.ok(seen.some(row => row.id === 'needle'))
  assert.ok(seen.some(row => row.id === 'oldfan'))
})

test('听说过（自己说过、或信里提到过）就看得见', () => {
  const seen = visibleTo(world(), { who: '黄蓉', knownIds: ['baihao'] })
  assert.ok(seen.some(row => row.id === 'baihao'))
})

test('给出去的东西仍然看得见，而且知道他手上还有', () => {
  const rows = world().map(row => (row.id === 'needle'
    ? { ...row, owner: '欧阳克', history: [...row.history, { at: NOW + 1, from: '黄蓉', to: '欧阳克', note: '给他' }] }
    : row))
  const seen = visibleTo(rows, { who: '黄蓉', knownIds: [] })
  assert.ok(seen.some(row => row.id === 'needle'))
})

test('"是熟人的"不算一条——熟悉的欧阳克手上的茶，照样看不见', () => {
  const seen = visibleTo(world(), { who: '黄蓉', knownIds: [] })
  assert.ok(!seen.some(row => row.id === 'baihao'), '熟不等于进过他家门')
})

test('一件都看不见时，提示词是空串（不硬凑一段）', () => {
  const empty = world().filter(row => row.id === 'baihao')
  assert.equal(worldPrompt(empty, { who: '黄蓉', knownIds: [] }), '')
})

test('提示词只说她知道的，且不报总数', () => {
  const text = worldPrompt(world(), { who: '黄蓉', knownIds: [] })
  /**
   * 断言的是**意图**不是标题字符串。
   *
   * 踩过（2026-11-24）：这条曾经写死 `【你知道的东西】`，后来标题改成
   * `【世上有什么】`，测试红了一个多星期也没人管——红着的门等于没有门。
   * 标题以后还会改，但"她只知道手上这点东西、而且不告诉她一共有多少"不会变。
   */
  assert.match(text, /【[^】]*】/, '得有个分节标题')
  assert.match(text, /有什么|知道/, '标题得说清这是"她知道的那些"，不是全部')
  assert.ok(text.includes('一把旧扇'))
  assert.ok(!text.includes('白毫'), '没听说的那件不能出现')
  assert.ok(!/共\s*\d+\s*件/.test(text), '不报总数——那本身也是上帝视角')
})

test('去量词：账本写"一罐白毫"，她说"白毫"也得算听过', async () => {
  const { bareName } = await import('../lib/companion-world.js')
  assert.equal(bareName('一罐白毫'), '白毫')
  assert.equal(bareName('一把旧扇'), '旧扇')
  assert.equal(bareName('白毫'), '白毫')
})

test('did 标记：取出自报动作，标记本身不许漏到她的话里', async () => {
  const { takeDid } = await import('../lib/companion-life.js')
  const one = takeDid('先灌口热的，压压再说。\n<!--did:倒了碗热水喝下去-->')
  assert.equal(one.what, '倒了碗热水喝下去')
  assert.ok(!one.text.includes('<!--'))
  assert.equal(one.text, '先灌口热的，压压再说。')
})

test('did 标记：空标记、太短的都不算（那是填表，不是做事）', async () => {
  const { takeDid } = await import('../lib/companion-life.js')
  assert.equal(takeDid('嗯。\n<!--did:-->').what, '')
  assert.equal(takeDid('嗯。\n<!--did:水-->').what, '')
  assert.equal(takeDid('嗯。').what, '')
})
