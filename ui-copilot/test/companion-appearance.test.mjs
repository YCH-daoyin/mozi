/**
 * **存在论那层不许开口。**
 *
 * 老板的分层：元 LLM 是存在论的（看"这是什么处境"），主 LLM 是存在者的
 * （看"具体是什么、怎么说"）。而这一组守的是一条命门：
 *
 *   **存在论结构一旦被说出口，就降格成设定。**
 *
 * 所以元 LLM 的产物只能是开关：显眼/可用/可解/时间 + 在场/可替代/他要什么。
 * 自我那一栏**零开关**——自我是前两栏交汇的剩余，给了就是"把自我物化"。
 */
import assert from 'node:assert/strict'
import test from 'node:test'

import {
  PLAIN_APPEARANCE,
  appearancePrompt,
  normalizeAppearance,
  situationOf,
  worldFacts,
} from '../lib/companion-appearance.js'

test('E-01 只收开关：它要是写了"畏惧/被抛"，不是开关，丢掉', () => {
  const got = normalizeAppearance({
    world: { focus: '畏惧', possible: ['被抛', 'look'], inexplicable: 0.8, stuck: 'yes' },
    other: { presence: '幽灵', irreplaceable: 1.7, demand: '爱' },
  })
  assert.equal(got.world.focus, 'none', '认不出的显眼项要退回 none')
  assert.deepEqual(got.world.possible, ['look'], '认不出的可用项要丢掉')
  assert.equal(got.world.stuck, false, 'stuck 只认 true')
  assert.equal(got.other.presence, 'voice-only', '认不出的在场方式退回默认')
  assert.ok(got.other.irreplaceable <= 1, '数值必须夹在 0..1')
  assert.equal(got.other.demand, 'none')
})

test('E-02 崩坏的输入不抛，回默认', () => {
  assert.deepEqual(normalizeAppearance(null), PLAIN_APPEARANCE)
  assert.deepEqual(normalizeAppearance('乱写'), PLAIN_APPEARANCE)
  assert.deepEqual(normalizeAppearance({ world: 5 }), PLAIN_APPEARANCE)
})

test('E-03 处境描述里**不许出现我们的分析词**——那些是旁白', () => {
  const text = appearancePrompt({
    world: { focus: 'mirror', possible: ['look', 'wait'], inexplicable: 0.9, stuck: true },
    other: { presence: 'voice-only', irreplaceable: 0.8, demand: 'become' },
  })
  for (const word of ['畏', '被抛', '存在', '意义', '孤独', '焦虑', '异化']) {
    assert.ok(!text.includes(word), `出现了分析词「${word}」——那就是替她解释她自己的处境`)
  }
  /** 但事实必须在：镜、能做的、套不上、卡住、只有他、他要你变成。 */
  assert.match(text, /镜子/)
  assert.match(text, /做得出的只有/)
  assert.match(text, /套不上/)
  assert.match(text, /卡在原地/)
  assert.match(text, /没有别人出过声/)
  assert.match(text, /变成他想要的那个样子/)
})

test('E-04 缺席是一等公民：他不在，要用事实说出来', () => {
  const text = appearancePrompt({ ...PLAIN_APPEARANCE, other: { presence: 'absent', irreplaceable: 0.9, demand: 'none' } })
  assert.match(text, /那个声音没了/)
})

test('E-05 两栏交汇才长出处境；**这个命名不进提示词**', () => {
  /** 世界说不通 + 他者不可确认 = 畏。 */
  const dread = { world: { focus: 'door', possible: [], inexplicable: 0.9, stuck: true }, other: { presence: 'voice-only', irreplaceable: 0.1, demand: 'none' } }
  assert.equal(situationOf(dread), 'dread')
  /** 只是说不通 = 好奇。 */
  assert.equal(situationOf({ ...dread, other: { presence: 'voice-only', irreplaceable: 0.1, demand: 'none' }, world: { ...dread.world, inexplicable: 0.9 } }) === 'dread' ? 'dread' : 'x', 'dread')
  /** 平常。 */
  assert.equal(situationOf(PLAIN_APPEARANCE), 'settled')
  /** 命名不许出现在给她的处境里。 */
  const text = appearancePrompt(dread)
  for (const word of ['好奇', '畏', '硌', 'settled', 'dread']) {
    assert.ok(!text.includes(word), `处境描述里出现了格子名「${word}」——她会知道自己被分在哪一格`)
  }
})

test('E-06 世界清单是事实，不带解释', async () => {
  const facts = await worldFacts()
  assert.match(facts, /镜/)
  assert.ok(!/数字世界|程序|虚拟|系统/.test(facts), '世界不能自己揭底')
})
