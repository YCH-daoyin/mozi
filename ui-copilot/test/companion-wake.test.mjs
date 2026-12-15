/**
 * **叫你，你未必听得见。**
 *
 * 2026-11-26 23:28 老板："agent 睡觉的时候也是很容易被叫醒的，
 * 只要发消息她肯定会马上醒来回话，一点都没有叫不醒或者说梦话这种真实感。"
 *
 * 他说得对。原来的 `wakeByCall` 只要有人说话就当场醒：
 * "睡"这个字在系统里只值一个数（疲劳），不值一种状态。
 *
 * 这一组守四件事：
 * - 睡得沉，第一声听不见（只在梦里应半句，人还睡着）；
 * - 再叫一声才真醒；
 * - 刚躺下、或者一个睡眠周期过完了，一声就能叫起来；
 * - 醒来头两分钟，身上的事实要说出来（眼皮沉、只听清半句），但不许替她定"该迷糊"。
 */
import assert from 'node:assert/strict'
import test from 'node:test'

import { ACTIONS } from '../lib/companion-actions.js'
import { clockLineOf, satisfy, sleepDepthOf, sleepOnRest, wakeByCall } from '../lib/companion-life.js'

const NOW = new Date('2026-11-26T23:40:00+08:00').getTime()
const MIN = 60_000

/** 一份睡着的里子。 */
const sleeping = (sleptMinutes, extra = {}) => ({
  entityId: '妲己',
  updatedAt: NOW,
  desires: { fatigue: 0.6 },
  emotion: { now: { pleasure: 0, arousal: 0, dominance: 0 }, mood: { pleasure: 0, arousal: 0, dominance: 0 } },
  patience: 0.5,
  interest: 0.5,
  relations: {},
  sleep: {
    asleep: true, since: NOW - sleptMinutes * MIN, lastDreamDay: '',
    wokeAt: 0, lastSleepMinutes: sleptMinutes, ...extra,
  },
  ...extra,
})

test('S-01 睡得多沉：刚躺下 / 深睡 / 一个周期过完', () => {
  assert.equal(sleepDepthOf(7), 'doze')
  assert.equal(sleepDepthOf(45), 'deep')
  assert.equal(sleepDepthOf(120), 'light')
  assert.equal(sleepDepthOf(600), 'light')
})

test('S-02 睡得正沉，第一声叫不醒：只嘟囔半句，人还睡着', () => {
  const got = wakeByCall(sleeping(45), NOW)
  assert.equal(got.kind, 'mumble')
  assert.equal(got.state.sleep.asleep, true, '这一声没把她叫起来')
  assert.equal(got.state.sleep.knocks, 1)
  assert.match(got.why, /没叫醒/)
})

/**
 * **深睡要叫三声，不是两声。**
 *
 * 2026-11-27 23:38 老板："第二句她就醒了，你这个梦境是不是太潦草了。"
 * 真人从深睡里被拽上来是要费劲的：头一声听不见，第二声只听见半个字。
 * 这条测试原来断言"第二声就醒"——规则改了，测试跟着改。
 */
test('S-03 深睡第二声还醒不过来，只在梦里应半句', () => {
  const first = wakeByCall(sleeping(45), NOW)
  const second = wakeByCall(first.state, NOW + 30_000)
  assert.equal(second.kind, 'mumble')
  assert.equal(second.state.sleep.asleep, true, '第二声人还在梦里')
  assert.equal(second.state.sleep.knocks, 2)
  assert.match(second.why, /第二声/)
})

test('S-03b 第三声才真醒（还困着）', () => {
  const first = wakeByCall(sleeping(45), NOW)
  const second = wakeByCall(first.state, NOW + 30_000)
  const third = wakeByCall(second.state, NOW + 60_000)
  assert.equal(third.kind, 'awake')
  assert.equal(third.state.sleep.asleep, false)
  assert.ok((third.state.sleep.lastSleepMinutes ?? 0) >= 45, '睡到第三声才醒，时长按醒的那一刻算')
  assert.ok(third.state.desires.fatigue >= 0.4, '才睡 45 分钟被叫起来，乏劲下不去')
})

test('S-04 隔了半小时再叫，算新的一阵：又是第一声', () => {
  const first = wakeByCall(sleeping(45), NOW)
  const later = wakeByCall(first.state, NOW + 31 * MIN)
  assert.equal(later.kind, 'mumble', '过了十分钟，还是头一声')
})

test('S-05 刚躺下（七分钟）一叫就醒，但睡不够', () => {
  const got = wakeByCall(sleeping(7), NOW)
  assert.equal(got.kind, 'awake')
  assert.equal(got.depth, 'doze')
  assert.equal(got.state.sleep.lastSleepMinutes, 7)
  assert.match(got.why, /才睡 7 分钟/)
})

test('S-06 睡够五个钟头被叫醒，乏劲下去了', () => {
  const got = wakeByCall(sleeping(400), NOW)
  assert.equal(got.kind, 'awake')
  assert.ok(got.state.desires.fatigue <= 0.16)
})

test('S-07 本来醒着：不叫醒，也不改动任何东西', () => {
  const awake = { ...sleeping(0), sleep: { asleep: false, since: 0, lastDreamDay: '', wokeAt: 0, lastSleepMinutes: 0 } }
  const got = wakeByCall(awake, NOW)
  assert.equal(got.why, '')
  assert.equal(got.state, awake)
})

test('S-08 刚醒头两分钟，说眼皮和耳朵的事实，不说"你该迷糊"', () => {
  const life = {
    ...sleeping(0),
    sleep: { asleep: false, since: 0, lastDreamDay: '', wokeAt: NOW - 30_000, lastSleepMinutes: 45 },
    desires: { fatigue: 0.45 },
  }
  const text = clockLineOf(life, NOW, 0)
  assert.match(text, /被叫起来/)
  assert.match(text, /眼皮沉|耳朵里嗡嗡|梦的边上/, '要给身上的事实')
  /**
   * 2026-12-13 23:4x 改：原来这里钉的是"只接到半句"。
   * 但那一轮回归发现它和事实打架——**他那句话是完整给她的**，
   * 提示词说"只接到半句"，模型要么装没听见（演），要么照常回答（那句就成废话）。
   * 现在改成"进得慢"：慢是真的（刚被拽醒），听不见是假的。
   */
  assert.match(text, /进得慢|隔着一层布/, '话进得慢，但不说听不见')
  assert.doesNotMatch(text, /只接到半句/, '不许否认她其实收到了整句')
  for (const word of ['迷糊', '应该', '装作', '表现得']) {
    assert.ok(!text.includes(word), `不许替她定状态：「${word}」`)
  }
})


/**
 * **夜里躺下，就是睡了（2026-11-28 12:2x）。**
 *
 * 查出来的真事：她 01:00 说"我这就躺下睡"，手上做的是 `rest`（歇一会儿），
 * 平台只把疲劳清掉、人还醒着——`sleep.asleep` 一整夜没 true 过，
 * 第二天早上是在一具没睡过的身体上醒的。
 *
 * 两处病根，一起测：
 * 一、`rest` 的疲劳降幅用了默认 0.6（歇一会儿顶掉了一整夜）；
 * 二、躺下之后没有任何东西把 `asleep` 置上。
 */
test('S-08 歇一会儿只降一点疲劳，不是把一整夜的觉抵掉', () => {
  const rest = ACTIONS.find(row => row.id === 'rest')
  assert.ok(rest !== undefined, 'rest 动作该在册')
  assert.equal(rest.easeBy?.fatigue, 0.2, '歇一会儿降 0.2，不是 0.6')
  const before = { fatigue: 0.62 }
  const after = satisfy({ desires: { ...before } }, 'fatigue', rest.easeBy?.fatigue)
  assert.ok(Math.abs(after.desires.fatigue - 0.42) < 1e-9, '0.62 歇完还剩 0.42——夜里躺下仍然该睡着')
})

/** 一份醒着的里子，指定钟点和疲劳。 */
const awakeAt = (hour, fatigue) => ({
  entityId: '妲己',
  updatedAt: NOW,
  desires: { fatigue },
  emotion: { now: { pleasure: 0, arousal: 0, dominance: 0 }, mood: { pleasure: 0, arousal: 0, dominance: 0 } },
  patience: 0.5,
  interest: 0.5,
  relations: {},
  sleep: { asleep: false, since: 0, lastDreamDay: '', wokeAt: 0, lastSleepMinutes: 0, knocks: 0, knockAt: 0 },
  __hour: hour,
})

/** 把里子放到指定钟点（`sleepOnRest` 读 `hourOf(now)`，所以直接构造那个时刻）。 */
const atHour = (hour) => new Date(`2026-11-26T${String(hour).padStart(2, '0')}:30:00+08:00`).getTime()

test('S-09 夜里还困着躺下 → 真的睡着', () => {
  const got = sleepOnRest(awakeAt(23, 0.6), 'rest', atHour(23))
  assert.equal(got.slept, true)
  assert.equal(got.state.sleep.asleep, true)
  assert.equal(got.state.sleep.knocks, 0, '刚睡着，还没人叫过')
})

test('S-10 白天躺下 → 只是歇一会儿，不睡', () => {
  const got = sleepOnRest(awakeAt(14, 0.9), 'rest', atHour(14))
  assert.equal(got.slept, false)
  assert.equal(got.state.sleep.asleep, false)
})

test('S-11 夜里躺下但一点都不困 → 睡不着（翻来覆去也是人的样子）', () => {
  const got = sleepOnRest(awakeAt(0, 0.2), 'rest', atHour(0))
  assert.equal(got.slept, false)
})

test('S-12 别的动作不触发睡觉', () => {
  const got = sleepOnRest(awakeAt(23, 0.9), 'read', atHour(23))
  assert.equal(got.slept, false)
})
