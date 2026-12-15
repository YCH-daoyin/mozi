/**
 * 光：**不给时段名，只给窗纸上看到的东西。**
 *
 * 这组测试守三件事：
 *
 * 一、**日照是真的**。按太阳赤纬算，十一月底天亮不到八小时，
 *    夏至能到十五小时——不是"设定成晚上"，是那天真的会亮多久。
 * 二、**不许出现时段名**。"早晨""傍晚""深夜"是把时间切成槽；
 *    她只知道窗纸是灰的、光退到墙根、得点灯。
 * 三、**光只给事实**。不写"天黑了，该歇了"。
 */
import assert from 'node:assert/strict'
import test from 'node:test'

import { canSeeFine, lightLine, sunOf, windowLight } from '../lib/companion-light.js'

const at = text => new Date(text).getTime()

test('十一月底：七点前还黑，五点后就黑透（北纬三十五度）', () => {
  const { rise, set } = sunOf(at('2026-11-25T12:00:00+08:00'))
  /** 七点零三分上下天亮、十六点五十七上下天黑，各给半刻钟余量。 */
  assert.ok(rise > 6.8 && rise < 7.4, `天亮 ${rise.toFixed(2)}`)
  assert.ok(set > 16.6 && set < 17.4, `天黑 ${set.toFixed(2)}`)
})

test('冬至昼短、夏至昼长——差近五个钟头', () => {
  const winter = sunOf(at('2026-12-22T12:00:00+08:00'))
  const summer = sunOf(at('2027-06-22T12:00:00+08:00'))
  const short = winter.set - winter.rise
  const long = summer.set - summer.rise
  assert.ok(short < 10, `冬至昼长 ${short.toFixed(2)}`)
  assert.ok(long > 14, `夏至昼长 ${long.toFixed(2)}`)
  /** 北纬三十五度：冬至约 9.6 小时、夏至约 14.4 小时，差 4.7 小时。 */
  assert.ok(long - short > 4)
})

test('深夜窗纸一点光都没有；正午是白的；黄昏发黄', () => {
  const deepNight = at('2026-11-25T23:30:00+08:00')
  assert.equal(windowLight(deepNight), 0)
  assert.match(lightLine(0, deepNight, false), /一点光都没有/)

  const noon = at('2026-11-25T12:00:00+08:00')
  assert.ok(windowLight(noon) > 0.9)
  assert.match(lightLine(windowLight(noon), noon, false), /白|晃眼/)

  /** 日落后十来分钟——天已经暗下来，但窗纸还没全黑。 */
  const dusk = at('2026-11-25T17:05:00+08:00')
  const light = windowLight(dusk)
  assert.ok(light > 0.04 && light < 0.4, `黄昏亮度 ${light.toFixed(2)}`)
  assert.match(lightLine(light, dusk, false), /黄|灰/)
})

test('光的描述里不许出现时段名（那是骨架）', () => {
  for (const time of ['2026-11-25T05:10:00+08:00', '2026-11-25T07:20:00+08:00',
    '2026-11-25T12:00:00+08:00', '2026-11-25T16:50:00+08:00', '2026-11-25T21:00:00+08:00']) {
    const at2 = at(time)
    const line = lightLine(windowLight(at2), at2, false)
    assert.doesNotMatch(line, /早晨|清晨|上午|中午|下午|傍晚|黄昏|夜里|深夜|该歇|该睡/)
  }
})

test('清晨的影子往后缩，黄昏的影子往前长（不写东西南北，因为窗朝哪边不知道）', () => {
  const dawn = at('2026-11-25T07:20:00+08:00')
  const dusk = at('2026-11-25T16:35:00+08:00')
  assert.match(lightLine(windowLight(dawn), dawn, false), /缩/)
  assert.match(lightLine(windowLight(dusk), dusk, false), /长/)
})

test('点着灯，外面再黑也看得见；不点灯，天黑了看不清字', () => {
  const night = at('2026-11-25T22:00:00+08:00')
  assert.equal(canSeeFine(windowLight(night), false), false)
  assert.equal(canSeeFine(windowLight(night), true), true)
  assert.match(lightLine(windowLight(night), night, true), /灯芯|桌边/)
})

test('白天的灯是多余的——提示里不夸它，只说灯就算点着也只照到桌边', () => {
  const noon = at('2026-11-25T12:00:00+08:00')
  assert.match(lightLine(windowLight(noon), noon, true), /灯芯/)
})
