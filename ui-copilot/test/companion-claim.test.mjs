/**
 * **账上没有的，不许记进仓库。**
 *
 * 2026-11-27 00:0x：她 act 的是"从街回来"，嘴上说"照了镜子"，日记也写了
 * "回来照了一回镜子。镜子里的人瘦，下巴尖，眉浓"。
 * 她不但说了没发生的事，还把它写进了长期记忆。
 *
 * 这一组守的边界很窄，但必须硬：
 * - 只判"她声称做过的、世界上有痕迹可查的动作"（现在只有照镜子一条）；
 * - 心里怎么想、身上什么感觉，一个字都不管；
 * - 只是提到镜子（"屋里那面镜子"）不算做过，不许误伤；
 * - 提示她的话必须是人话，不许带一个平台字。
 */
import assert from 'node:assert/strict'
import test from 'node:test'

import { claimGate, missingClaims } from '../lib/companion-claim.js'

const NOW = 1795703072000

/** 她 act 了照镜子。 */
const ACTED = [{ at: NOW, kind: 'act_done', summary: '我在镜前站住。', payload: { id: 'lookMirror' } }]
/** 她伸手看了那面镜。 */
const EXAMINED = [{ at: NOW, kind: 'world', summary: '看了镜子：镜里那个人抬手慢半拍', payload: { probe: 'mirror' } }]
/** 今天只做了这一件事。 */
const NOTHING = [{ at: NOW, kind: 'act_done', summary: '从街回来', payload: { id: 'comeBack' } }]

test('C-01 没照过却写"照了镜子"，拦下来', () => {
  const gate = claimGate('回来照了一回镜子。镜子里的人瘦，下巴尖，眉浓。', NOTHING)
  assert.notEqual(gate, '', '账上没有，就得拦')
  assert.match(gate, /没走到那面镜子前过/)
  assert.match(gate, /先动手做了/, '要告诉她怎么办，不是只说不许')
})

test('C-02 真的照过就放行：act 照镜子', () => {
  assert.equal(claimGate('照了镜子。镜子里那个人抬手慢半拍。', ACTED), '')
})

test('C-03 伸手看那面镜也算照过', () => {
  assert.equal(claimGate('我对着镜子看了一眼。', EXAMINED), '')
})

test('C-04 只是提到镜子，不算声称做过——不许误伤', () => {
  for (const line of [
    '屋里墙边立着一面镜子，我一直没走近。',
    '那面镜子搁在那儿，落了一层灰。',
    '我想去照镜子，走到一半又回来了。',
  ]) {
    assert.equal(claimGate(line, NOTHING), '', `误伤了：「${line}」`)
  }
})

test('C-05 心里的事一个字都不管', () => {
  for (const line of [
    '我坐在床上，想起他说的那句话，心里堵。',
    '手是凉的，米缸见底了。',
    '我怕他下回不来了。',
  ]) {
    assert.deepEqual(missingClaims(line, NOTHING), [], `不该管：「${line}」`)
  }
})

test('C-06 说法有好几种，都得认出来', () => {
  for (const line of ['我照了镜子。', '我对镜自照。', '镜子里那个人不像我。', '我在镜前站住。']) {
    assert.equal(missingClaims(line, NOTHING).length, 1, `没认出来：「${line}」`)
  }
})

test('C-07 说的是哪一天的账，由调用方按天筛；筛过就认筛过的', () => {
  const yesterday = [{ at: NOW - 26 * 3_600_000, kind: 'act_done', summary: '照镜子', payload: { id: 'lookMirror' } }]
  /** 只传今天：昨天照过，今天照样算没照。 */
  assert.notEqual(claimGate('我照了镜子。', []), '')
  /** 传昨天的账：认。 */
  assert.equal(claimGate('我照了镜子。', yesterday), '')
})

test('C-08 提示的话里不许有一个平台字', () => {
  const gate = claimGate('照了镜子。', NOTHING)
  for (const word of ['act', 'trace', 'payload', 'JSON', '系统', '数据', '状态', '字段', '记录', '触发', '工具']) {
    assert.ok(!gate.includes(word), `出现了平台字「${word}」：${gate}`)
  }
})

test('C-09 空话不拦（她只写了两个字也别啰嗦）', () => {
  assert.equal(claimGate('', NOTHING), '')
  assert.equal(claimGate('   ', NOTHING), '')
})

/* ------------------------------------------------------------------ *
 * 第二格：吃了没吃
 *
 * 2026-11-27 12:0x：七个人中午饿醒，五个写"在街边食摊吃了一碗热汤面"。
 * 食摊卖的是炊饼和不要钱的热汤，世上没有面；账上一条 deal 都没有。
 * ------------------------------------------------------------------ */

const BOUGHT_CAKE = [{ at: NOW, kind: 'act_done', summary: '买个炊饼', payload: { id: 'buyCake' } }]
const COOKED = [{ at: NOW, kind: 'act_done', summary: '做饭', payload: { id: 'cook' } }]

test('M-01 没吃过却说"吃了一碗热汤面"，拦下来', () => {
  const gate = claimGate('晌午去食摊，吃了一碗热汤面，烫得直吸气。', NOTHING)
  assert.notEqual(gate, '', '账上没有，就得拦')
  assert.match(gate, /还没在哪儿吃到过东西/)
})

test('M-02 真买过饼、真做过饭，就放行', () => {
  for (const rows of [BOUGHT_CAKE, COOKED]) {
    assert.equal(claimGate('晌午买了一碗热汤面吃。', rows), '')
  }
})

test('M-03 "想喝碗汤"不算吃过', () => {
  assert.equal(claimGate('我想喝碗热汤。', NOTHING), '')
})

test('M-04 "屋里没水喝"不算吃过——别冤枉人', () => {
  for (const line of ['屋里没水喝，喉咙干得发紧。', '缸里刮不出水，瓢底蹭着缸壁响。']) {
    assert.equal(claimGate(line, NOTHING), '', `误伤了：「${line}」`)
  }
})

test('M-05 喝粥、喝茶、要了点心，都算在"吃过没有"这一格里', () => {
  for (const line of ['早上煮了一碗粥。', '在茶楼喝了一壶茶。', '要了一盘点心。']) {
    assert.equal(missingClaims(line, NOTHING).length, 1, `没认出来：「${line}」`)
  }
})
