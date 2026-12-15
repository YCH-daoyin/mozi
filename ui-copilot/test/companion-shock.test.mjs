/**
 * **世界只给事实，不给解释；身体先动，她再决定。**
 *
 * 这一组守三件事：
 *   一、每次探到的事实里**不许有解释**（"这是数字世界"之类一出现，世界就揭底了）；
 *   二、看第二遍：惊吓降三成，**但不可解只降一点**——人能习惯响声，不能习惯怪事；
 *   三、身体只做加法与夹逼，不许越界（心率 45..160）。
 */
import assert from 'node:assert/strict'
import test from 'node:test'

import { PROBES, applyWorldShock, probeOf } from '../lib/companion-shock.js'

test('S-01 六样都能碰，事实里不许有解释', () => {
  for (const probe of PROBES) {
    const result = probeOf(probe, false)
    assert.ok(result.fact.length > 8, `${probe} 的事实太短`)
    for (const word of ['数字', '程序', '虚拟', '系统', '模拟', 'AI', '应该是', '因为']) {
      assert.ok(!result.fact.includes(word), `${probe} 的事实里出现了「${word}」——世界揭底了`)
    }
  }
})

test('S-02 门最狠：最不可解、且"卡住"', () => {
  const door = probeOf('door', false)
  assert.ok(door.inexplicable >= 0.85)
  assert.equal(door.stuck, true)
  /** 比茶重得多。 */
  assert.ok(door.body.cortisol > probeOf('tea', false).body.cortisol)
})

test('S-03 看第二遍：受惊降，不可解几乎不降', () => {
  const first = probeOf('mirror', false)
  const again = probeOf('mirror', true)
  assert.ok(again.body.cortisol < first.body.cortisol, '第二遍不该一样吓人')
  assert.ok(again.body.cortisol > first.body.cortisol * 0.5, '但也不该完全习惯')
  assert.ok(again.inexplicable >= 0.6, '镜子会慢半拍这件事，看几遍都还是说不通')
})

test('S-04 书：认得字，读不成句——给一点多巴胺（认得出），但不可解仍高', () => {
  const book = probeOf('book', false)
  assert.ok(book.body.dopamine > 0, '认得出字是有快感的')
  assert.ok(book.inexplicable >= 0.7)
  assert.match(book.fact, /认得每一个字/)
})

test('S-05 身体只做加法与夹逼：心率不许越界，激素不许超 1', () => {
  const base = { hr: 66, arousal: 0.1, hormones: { cortisol: 0.95, norepinephrine: 0.9, dopamine: 0.2 } }
  const after = applyWorldShock(base, probeOf('door', false).body)
  assert.ok(after.hormones.cortisol <= 1)
  assert.ok(after.hormones.norepinephrine <= 1)
  assert.ok(after.hr > 66)
  /** 极端情况也不许越界。 */
  const wild = applyWorldShock({ hr: 159, arousal: 0.99, hormones: {} }, probeOf('door', false).body)
  assert.equal(wild.hr, 160)
  assert.equal(wild.arousal, 1)
})

test('S-06 世界不会自己把"她该怎么反应"塞进来', () => {
  for (const probe of PROBES) {
    const fact = probeOf(probe, false).fact
    for (const word of ['我害怕', '我该', '我应该', '吓得', '心里发慌']) {
      assert.ok(!fact.includes(word), `${probe} 的事实里出现了反应判断「${word}」`)
    }
  }
})

test('S-07 同一块砖，三种弄法三种结果——这是她"学会用"的全部秘密', () => {
  const tap = probeOf('brick', false, 'tap')
  const hold = probeOf('brick', false, 'hold')
  const swipe = probeOf('brick', false, 'swipe')
  assert.notEqual(tap.fact, hold.fact)
  assert.notEqual(tap.fact, swipe.fact)
  /** 划出来最有价值：两行字说的不是一回事——这就是"闲谈"的入口。 */
  assert.match(swipe.fact, /不是一回事/)
  assert.ok(swipe.inexplicable > hold.inexplicable, '划一下比按住更让人不明白')
  assert.ok(swipe.body.dopamine > 0, '换出新东西是有快感的——她才会一直试')
})

test('S-08 别的物件不因弄法而变（世界不撒谎）', () => {
  for (const probe of ['mirror', 'door', 'tea', 'book', 'window']) {
    assert.equal(probeOf(probe, false, 'tap').fact, probeOf(probe, false, 'swipe').fact)
  }
})
