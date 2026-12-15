/**
 * **她主动开口，这一句必须是对他说的。**
 *
 * 这一组不是"例子测试"，是**不变量测试**：不测"她这次说了什么"，
 * 测"什么样的话永远不许进主动队列"。
 *
 * 来历（2026-11-24 晚，老板当场抓的）：
 *   李师师两次沉默追问，进队列的是
 *     「[起身，拨了拨灯芯，把灯挪近半寸] 罢了……这戏本子翻来翻去，也没个新鲜的。」
 *   妲己一次从茶馆"抬头补一句"，进队列的是
 *     「（抬眼又看了看）还坐着呢。……一张没出去，也不收摊。我在这儿站了一炷香了。」
 *   两处都是**自言自语**：没有第二人称、没有话口，他收到也没法接。
 *   当时 623 条测试全绿——因为没有任何一条问过"这句话该对谁说"。
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'

import {
  PROBE_LIMIT,
  addressInSpeech,
  checkAddressedToHim,
  parseTo,
  pickProactive,
  probeSystemPrompt,
} from '../lib/companion-proactive.js'

/** 线上真实抓到的两条坏样本——一个字都不许改。 */
const BAD_LISHISHI = '[起身，拨了拨灯芯，把灯挪近半寸] 罢了……这戏本子翻来翻去，也没个新鲜的。'
const BAD_DAJI = '（抬眼又看了看）还坐着呢。……一张没出去，也不收摊。我在这儿站了一炷香了。'

/** 合格的四种：招呼、挂念、带着事情来、追一句。 */
const GOOD = [
  '你今儿怎么没声了',
  '这会儿你在做什么',
  '我跑了三趟市集都白跑，你陪我说句话',
  '赵，灯芯我剪过了，你那边还亮着么',
]

test('I-01 真实坏样本一条都不许过：动作、旁白、独白全是拒的理由', () => {
  for (const bad of [BAD_LISHISHI, BAD_DAJI]) {
    const verdict = checkAddressedToHim(bad)
    assert.equal(verdict.ok, false, `这条该被拒：${bad}`)
    assert.notEqual(verdict.why, '', '拒了必须说清理由，理由要能进日志')
  }
})

test('I-01 合格的四种都过：招呼、挂念、带着事情来、追一句', () => {
  for (const good of GOOD) {
    const verdict = checkAddressedToHim(good)
    assert.equal(verdict.ok, true, `这条该过，却被拒了（${verdict.why}）：${good}`)
  }
})

test('I-01 没指向他的句子过不了——"你"是这条线，不是风格问题', () => {
  assert.equal(checkAddressedToHim('灯芯长了，火苗一跳一跳的。').ok, false)
  assert.equal(checkAddressedToHim('市集去得晚，摊子都收了。').ok, false)
  /** 带了称谓也算指向他（她自己怎么叫他，是她的事）。 */
  assert.equal(checkAddressedToHim('赵，还没睡么', { address: ['赵'] }).ok, true)
})

test('I-01 超长要拒，而且说得出超了多少——不许静默截断', () => {
  const long = `你${'啊'.repeat(PROBE_LIMIT)}`
  const verdict = checkAddressedToHim(long)
  assert.equal(verdict.ok, false)
  assert.match(verdict.why, new RegExp(String(PROBE_LIMIT)))
})

test('I-02 平台标记：写给他 / 写给自己，必须自报，且标记本身不许漏到她的话里', () => {
  const him = parseTo('你还没睡么\n<!--to:him-->')
  assert.equal(him.to, 'him')
  assert.equal(him.text, '你还没睡么')
  assert.ok(!him.text.includes('to:'), '标记不能留在正文里')

  const self = parseTo('灯芯长了。\n<!--to:self-->')
  assert.equal(self.to, 'self', '她自报是心里话，就不许进队列')
  assert.ok(!self.text.includes('to:'))

  const none = parseTo('你还没睡么')
  assert.equal(none.to, undefined, '没自报就当没说清——调用方自己去校验')
})

test('I-02 只有 him 才入队；self 和没标的一律不进', () => {
  const picked = pickProactive([
    '灯芯长了。\n<!--to:self-->',
    '差不多该熄灯了。',
    '你还没忙完么\n<!--to:him-->',
  ])
  assert.equal(picked.text, '你还没忙完么', '前两条都不该被选中')

  const none = pickProactive(['灯芯长了。\n<!--to:self-->', '市集散了。'])
  assert.equal(none, null, '一条合格都没有时，宁可不说')
})

test('I-01 拒掉的那条要留原因，事后能分清"她不想说"和"她说了不该说的"', () => {
  const picked = pickProactive([BAD_LISHISHI, ...GOOD])
  assert.equal(picked.text, GOOD[0])
  assert.equal(picked.rejected.length, 1)
  assert.equal(picked.rejected[0].text, BAD_LISHISHI)
  assert.notEqual(picked.rejected[0].why, '')
})

test('称呼从她自己上一句里认，不替她猜——她只喊一声"赵"也算指向他', () => {
  assert.deepEqual(addressInSpeech('赵，今儿这盏茶我沏得不好。'), ['赵'])
  assert.deepEqual(addressInSpeech('把杯子往你那边推了推'), [])
  assert.deepEqual(addressInSpeech(''), [])
  /** 她上一句是"赵"，这一句只喊"赵"也过。 */
  const verdict = checkAddressedToHim('赵，还没睡么', { address: addressInSpeech('赵，今儿这盏茶我沏得不好。') })
  assert.equal(verdict.ok, true)
})

test('提示词得把三件事说死：对他说、不许动作、接上一句', () => {
  const system = probeSystemPrompt({
    base: '你是李师师。',
    state: '心里有点闷。',
    lastSaid: '赵，今儿这盏茶我沏得不好。',
    minutes: 57,
    today: ['出门去市集（想看看新鲜的，约 60 分钟）'],
  })
  assert.match(system, /你是李师师/, '人设要在最前面，不能被规矩挤掉')
  assert.match(system, /对他说的|对他说/, '必须点明这句是说给他听的')
  assert.match(system, /不许写动作|不要写动作/, '必须禁动作旁白')
  assert.ok(system.includes('赵，今儿这盏茶我沏得不好'), '上一句原文要摆进来，否则接不上')
  assert.ok(system.includes('市集'), '今天做过的要摆进来——由头在她自己手上')
  assert.match(system, /57/, '等了多久要说，这是"要不要开口"的依据')
  assert.match(system, /\[不说\]/, '她有权不说，而且这个权利要写出来')
})
