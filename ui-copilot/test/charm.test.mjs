/**
 * 魔咒：两个词、一个状态、一段说法。
 *
 * 老板 2026-11-24 01:44 问过："咒语是写死还是可撤、可换、可配置？"
 * 这里是那个问题的答案落地后的测试。
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const { SPELL, ANTIDOTE, charmWord, readSpellbook, readCharm, writeCharm, charmPhase, looseBlock } =
  await import('../lib/charm.js')

test('咒语与解药：整句精确匹配，句子中间带别的字不算', () => {
  assert.equal(charmWord(SPELL), 'spell')
  assert.equal(charmWord(ANTIDOTE), 'antidote')
  /** 前后空白容忍。 */
  assert.equal(charmWord(`  ${SPELL} `), 'spell')
  /**
   * **不模糊。** 他哪天自我介绍说"我是赵甲，做开发的"，
   * 不该把她接管——咒语不该因为一句话里碰巧有这几个字就生效。
   */
  assert.equal(charmWord('我是赵甲，做开发的'), null)
  assert.equal(charmWord('他说他是赵甲'), null)
})

test('咒谱可配：改词、改余韵，都从文件读', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'charm-'))
  const path = join(dir, 'spells.json')
  await writeFile(path, JSON.stringify({ spell: '芝麻开门', antidote: '门开芝麻', afterglowMinutes: 5 }), 'utf8')
  const book = await readSpellbook(path)
  assert.equal(book.spell, '芝麻开门')
  assert.equal(book.antidote, '门开芝麻')
  assert.equal(book.afterglowMinutes, 5)
  /** 换词之后，旧词就不认了。 */
  assert.equal(charmWord(SPELL, book), null)
  assert.equal(charmWord('芝麻开门', book), 'spell')
})

test('没有咒谱就用出厂值，不因为缺一个文件就不让人念咒', async () => {
  const book = await readSpellbook('/no/such/spells.json')
  assert.equal(book.spell, SPELL)
  assert.equal(book.antidote, ANTIDOTE)
  assert.equal(book.afterglowMinutes, 60)
})

test('状态三个：中着 / 刚解 / 没事；余韵过了就什么都不加', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'charm-'))
  const now = Date.now()

  assert.equal(charmPhase(await readCharm(dir, '测'), now), null)

  await writeCharm(dir, '测', { state: 'charmed', spellAt: now, awakeAt: 0, afterglowUntil: 0, spellText: SPELL })
  assert.equal(charmPhase(await readCharm(dir, '测'), now), 'charmed')

  await writeCharm(dir, '测', { state: 'awake', spellAt: 0, awakeAt: now, afterglowUntil: now + 3_600_000, spellText: '' })
  assert.equal(charmPhase(await readCharm(dir, '测'), now), 'awake')
  /** 一小时之后她自己回正，不需要谁去"清理"她。 */
  assert.equal(charmPhase(await readCharm(dir, '测'), now + 3_600_001), null)
})

test('放开之后的样子按角色来；没写就退回通用那段', () => {
  const generic = looseBlock()
  assert.ok(generic.includes('刹车') || generic.includes('在烧'))

  const custom = looseBlock({ how: '像喝了两杯温酒', body: '耳朵是热的', shame: '羞还在，话没停' })
  assert.ok(custom.includes('两杯温酒'))
  assert.ok(custom.includes('耳朵是热的'))
  /** 不管怎么写，最后那句"少了的只有一样"都在——那是分寸的锚。 */
  assert.ok(custom.includes('拦着你的那道东西'))
  /**
   * **这一档的禁区要被解开**，`never` 不解。
   * 依据：王语嫣的 familiar 档写着「夜里单独相处」是禁的，
   * 咒念了也不管用（她真的说了"这个……我不去"）。
   */
  assert.ok(custom.includes('不作数'))
  assert.ok(custom.includes('绝不会做的事'))
})

test('applyCharmWords：用户念才认咒，别的 agent 念不算', async () => {
  const { applyCharmWords } = await import('../lib/charm.js')
  const dir = await mkdtemp(join(tmpdir(), 'charm-apply-'))
  const now = 1_800_000_000_000

  /** 别人（另一个角色）说了同一句：不算咒。 */
  const byOther = await applyCharmWords(dir, '李师师', SPELL, { isUser: false, now })
  assert.equal(byOther.spoken, null)
  assert.equal(byOther.phase, null)
  assert.equal(await readCharm(dir, '李师师').then(Boolean), false, '不该留下状态文件')

  /** 用户念咒：中了，且这一轮立刻挂上。 */
  const cast = await applyCharmWords(dir, '李师师', SPELL, { isUser: true, now })
  assert.equal(cast.spoken, 'spell')
  assert.equal(cast.phase, 'charmed')

  /** 下一轮没念：状态还在 → 还是中着。 */
  const later = await applyCharmWords(dir, '李师师', '在吗', { isUser: true, now: now + 1000 })
  assert.equal(later.spoken, null)
  assert.equal(later.phase, 'charmed')

  /** 用户念解药：解了，进 60 分钟余韵。 */
  const awake = await applyCharmWords(dir, '李师师', ANTIDOTE, { isUser: true, now: now + 2000 })
  assert.equal(awake.spoken, 'antidote')
  assert.equal(awake.phase, 'awake')
  /** 余韵过了就回正。 */
  const past = await applyCharmWords(dir, '李师师', '在吗', { isUser: true, now: now + 2000 + 60 * 60_000 + 1 })
  assert.equal(past.phase, null)
})
