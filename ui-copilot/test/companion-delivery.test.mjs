/**
 * **演法：把"有没有感情"变成可数的规则。**
 *
 * 来历（2026-11-24 半夜）：DS 的合成没有情感参数、没有语速、只有两把嗓子，
 * 老板听完说"没有节奏、没有情感"。查下来根因不是音质——
 * 是她 6–8 秒的话里**一次不换气**，而真人有两次换气、一次迟疑。
 *
 * 所以这一组守的不是"听起来好不好"，是**规则有没有真的变**：
 * 心里堵的人句子要更短、停顿要更长；急的人要更碎、先喊人。
 * 这些数变了，声音才会变；这些数不变，写多少"要有感情"都没用。
 */
import assert from 'node:assert/strict'
import test from 'node:test'

import { deliveryPrompt, planSpeech, styleOf } from '../lib/companion-delivery.js'
import { speechOnly } from '../lib/companion-voice.js'

const calm = { pleasure: 0.1, arousal: 0.3, dominance: 0.5, stage: 'familiar' }
const hurt = { pleasure: -0.45, arousal: 0.3, dominance: 0.4, stage: 'familiar' }
const urgent = { pleasure: 0.0, arousal: 0.8, dominance: 0.5, stage: 'familiar' }
const warm = { pleasure: 0.5, arousal: 0.3, dominance: 0.5, stage: 'close' }
const touched = { pleasure: 0.2, arousal: 0.4, dominance: 0.3, stage: 'close', line: 0.7 }

test('D-01 心里堵：句子更短、停顿更长、允许说半句', () => {
  const now = styleOf(calm)
  const sad = styleOf(hurt)
  assert.ok(sad.maxSentence < now.maxSentence, '堵着的人不该说长句')
  assert.ok(sad.pauseMs > now.pauseMs, '停顿必须更长，否则"堵"听不出来')
  assert.equal(sad.fragments, true)
  assert.match(sad.why, /堵/)
})

test('D-01 急：更碎、不停、先喊人', () => {
  const fast = styleOf(urgent)
  assert.ok(fast.maxSentence <= 12, '急着的人说不了长句')
  assert.ok(fast.pauseMs <= 300, '急的时候不该有那么长的停顿')
  assert.equal(fast.openWith, 'call', '急的人先喊一声')
  assert.equal(fast.ellipsisMax, 0, '急的时候拖不动省略号')
})

test('D-01 边界被碰压过一切——而且是"短而硬"，不是"软下去"', () => {
  const both = styleOf({ ...urgent, ...hurt, line: 0.8 })
  assert.match(both.why, /边界被碰/)
  /**
   * 踩过（2026-11-24 23:43，王语嫣）：这一档原来给两个省略号 + 700ms 停顿，
   * 在亲密场合听起来是撒娇和喘，"被冒犯"演成了"更黏人"。
   * 所以这里守三条：不拖音（无省略号）、话短、但每句是断开的。
   */
  assert.equal(both.ellipsisMax, 0, '被冒犯时不拖长音')
  assert.ok(both.maxSentence <= 20)
  assert.ok(both.pauseMs >= 500, '每句之间要断开——但不能靠拖音')
})

test('D-01 又急又堵：短句连着压，不许一句一停', () => {
  const churn = styleOf({ pleasure: -0.76, arousal: 1, dominance: 0.17, stage: 'close' })
  assert.match(churn.why, /又急又堵/)
  assert.ok(churn.pauseMs <= 300, '这种状态下停顿必须短，否则读起来像逐句蹦')
  assert.equal(churn.ellipsisMax, 0)
})

test('D-02 不许一句一行——那是电报，不是说话', () => {
  const text = deliveryPrompt(styleOf(calm))
  assert.match(text, /不要一句一行/)
})

test('D-01 亲近且心里松：句子可以长，留一个省略号', () => {
  const soft = styleOf(warm)
  assert.ok(soft.maxSentence > styleOf(calm).maxSentence)
  assert.equal(soft.ellipsisMax, 1)
  assert.equal(soft.openWith, 'call')
})

test('D-02 提示词给的是数，不是形容词', () => {
  const text = deliveryPrompt(styleOf(hurt))
  assert.match(text, /一句最多 \d+ 个字/, '必须给具体字数')
  assert.match(text, /「……」最多 \d 处/)
  assert.ok(!/有感情|深情|温柔地|充满/.test(text), '写"有感情"等于没写，她做不到这种指令')
  assert.match(text, /不写动作/, '旁白要再拦一道：念出来是字幕音')
})

test('D-03 切块：最多 3 块，拼回去不许丢字', () => {
  const long = '赵，你今儿怎么才来。我给你留了半盏茶。凉了两回，我又热了两回。'
    + '你也不说一声。我还当你今晚不来了。灯芯剪了三回，火苗一跳一跳的。'
  const blocks = planSpeech(long, styleOf(calm))
  assert.ok(blocks.length >= 2, '这么长的话必须能插一处停顿')
  assert.ok(blocks.length <= 3, '块太多等于每句都重新起一次合成，首音会被拖垮')
  assert.equal(blocks.map(row => row.text).join(''), speechOnly(long), '切块丢了字')
  assert.equal(blocks.at(-1).pauseAfterMs, 0, '最后一块后面不该再空等')
  for (const block of blocks.slice(0, -1)) assert.equal(block.pauseAfterMs, styleOf(calm).pauseMs)
})

test('D-03 短话不切：一句就是一块，别为了插停顿把话掰断', () => {
  const blocks = planSpeech('赵，来了。', styleOf(calm))
  assert.equal(blocks.length, 1)
  assert.equal(blocks[0].pauseAfterMs, 0)
})

test('D-03 只有旁白就没有声音——不许为了"有反应"合成一段空气', () => {
  assert.deepEqual(planSpeech('（只是站着，没说话）', styleOf(calm)), [])
  assert.deepEqual(planSpeech('', styleOf(calm)), [])
})

test('D-03 堵的时候块更短、停顿更长：同一段话，两种状态切出来不一样', () => {
  const long = '赵，你今儿怎么才来。我给你留了半盏茶。凉了两回，我又热了两回。你也不说一声。'
  const sad = planSpeech(long, styleOf(hurt))
  const normal = planSpeech(long, styleOf(calm))
  assert.ok(sad.map(row => row.text).join('').length === normal.map(row => row.text).join('').length)
  /** 停顿时长必须真的不一样——这是"演法"落到音频上的唯一证据。 */
  assert.notEqual(sad[0].pauseAfterMs, normal[0].pauseAfterMs)
  assert.ok(sad[0].pauseAfterMs > normal[0].pauseAfterMs)
})
