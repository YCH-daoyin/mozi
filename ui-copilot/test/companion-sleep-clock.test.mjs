/**
 * 她的钟、她的睡、她被人叫醒。
 *
 * 2026-11-26 13:28 老板："睡眠应该跟我们真实世界一个时区。"
 *
 * 查出来的三件事，都在这一组里钉住：
 * 一、**钟不能读宿主机时区**。以前到处是 `new Date(now).getHours()`，
 *     这台机器是 CST 所以看着对，换台 UTC 的机器她就下午三点上床。
 * 二、**睡觉不该看他闭不闭嘴**。原来"二十分钟内说过话就不睡"，
 *     结果他从凌晨说到中午，她一直不睡，最后在正午一点昏睡过去。
 * 三、**叫醒得真的叫**。`expert/say` 原本不看 `asleep`——
 *     账上写着睡着，她照样一句接一句回话，提示词还说"你本来睡着了"。
 */
import assert from 'node:assert/strict'
import test from 'node:test'

import { COMPANION_TIME_ZONE, chineseDateOf, clockOf, dayOf, hourOf } from '../lib/companion-clock.js'
import { EMPTY_LIFE, clockLineOf, markAimDone, sleepVerdict, wakeByCall, withAim } from '../lib/companion-life.js'

const NOW = 1_800_000_000_000
const birth = () => EMPTY_LIFE('wyy', NOW)

/* ------------------------------------------------------------------ *
 * 一、时区
 * ------------------------------------------------------------------ */

test('钟钉在真实世界的时区上，不读宿主机', () => {
  assert.equal(COMPANION_TIME_ZONE, 'Asia/Shanghai', '默认该是他的钟')
  /** 2026-11-26 05:28:41Z = 北京时间 13:28。 */
  const at = Date.parse('2026-11-26T05:28:41Z')
  assert.equal(hourOf(at), 13)
  assert.equal(clockOf(at), '13:28')
})

test('跨日按她的时区算，不按 UTC', () => {
  /** 2026-11-26 20:00Z = 北京时间 11-27 04:00。 */
  const at = Date.parse('2026-11-26T20:00:00Z')
  assert.equal(dayOf(at), '2026-11-27')
  assert.equal(hourOf(at), 4)
})

test('午夜是 0 点，不是 24 点', () => {
  /** 北京时间 11-26 00:10。 */
  const at = Date.parse('2026-11-25T16:10:00Z')
  assert.equal(hourOf(at), 0)
  assert.equal(clockOf(at), '00:10')
})

/* ------------------------------------------------------------------ *
 * 二、睡觉
 * ------------------------------------------------------------------ */

test('夜里累过线就睡，他在不在说都一样', () => {
  const tired = { ...birth(), desires: { ...birth().desires, fatigue: 0.5 } }
  assert.equal(sleepVerdict(tired, 0, NOW).toggle, 'sleep')
  assert.equal(sleepVerdict(tired, 23, NOW).toggle, 'sleep')
})

test('白天累过线也不上床（除非真撑不住了）', () => {
  const tired = { ...birth(), desires: { ...birth().desires, fatigue: 0.5 } }
  assert.equal(sleepVerdict(tired, 13, NOW).toggle, null, '下午一点不该睡')
  const broken = { ...birth(), desires: { ...birth().desires, fatigue: 0.9 } }
  assert.equal(sleepVerdict(broken, 13, NOW).toggle, 'sleep', '熬到 0.9 就躺下了，不分白天黑夜')
})

test('刚被叫醒不会立刻又睡（否则一夜翻十几次）', () => {
  const woke = {
    ...birth(),
    desires: { ...birth().desires, fatigue: 0.5 },
    sleep: { asleep: false, since: 0, lastDreamDay: '', wokeAt: NOW - 5 * 60_000 },
  }
  assert.equal(sleepVerdict(woke, 0, NOW).toggle, null, '五分钟前刚叫醒，不该马上又睡')
  const exhausted = { ...woke, desires: { ...woke.desires, fatigue: 0.9 } }
  assert.equal(sleepVerdict(exhausted, 0, NOW).toggle, 'sleep', '真累崩了照样睡')
})

test('睡够了天亮就醒', () => {
  const slept = {
    ...birth(),
    /** 睡着的人乏劲会被睡下去，但没到"自己醒"的那条线（0.25 以下）。 */
    desires: { ...birth().desires, fatigue: 0.4 },
    sleep: { asleep: true, since: NOW - 7 * 3_600_000, lastDreamDay: '', wokeAt: 0 },
  }
  assert.equal(sleepVerdict(slept, 8, NOW).toggle, 'wake')
  assert.equal(sleepVerdict(slept, 3, NOW).toggle, null, '睡到一半，三点不该醒')
})

/* ------------------------------------------------------------------ *
 * 三、被叫醒
 * ------------------------------------------------------------------ */

test('睡着的人被叫醒：状态清掉，记下醒的时刻', () => {
  const sleeping = {
    ...birth(),
    desires: { ...birth().desires, fatigue: 0 },
    sleep: { asleep: true, since: NOW - 2 * 3_600_000, lastDreamDay: '', wokeAt: 0 },
  }
  const woken = wakeByCall(sleeping, NOW)
  assert.equal(woken.state.sleep.asleep, false)
  assert.equal(woken.state.sleep.since, 0)
  assert.equal(woken.state.sleep.wokeAt, NOW)
  assert.match(woken.why, /才睡 2\.0 小时/)
})

test('只睡两小时被叫醒，醒来是难受的（疲劳不归零）', () => {
  const sleeping = {
    ...birth(),
    desires: { ...birth().desires, fatigue: 0 },
    sleep: { asleep: true, since: NOW - 2 * 3_600_000, lastDreamDay: '', wokeAt: 0 },
  }
  assert.equal(wakeByCall(sleeping, NOW).state.desires.fatigue, 0.45)
})

test('睡够六个小时被叫醒，人是清爽的', () => {
  const sleeping = {
    ...birth(),
    desires: { ...birth().desires, fatigue: 0 },
    sleep: { asleep: true, since: NOW - 6 * 3_600_000, lastDreamDay: '', wokeAt: 0 },
  }
  assert.equal(wakeByCall(sleeping, NOW).state.desires.fatigue, 0.15)
})

test('本来就醒着，叫醒什么都不改', () => {
  const awake = birth()
  const same = wakeByCall(awake, NOW)
  assert.equal(same.state, awake, '同一个对象，不做无谓复制')
  assert.equal(same.why, '')
})

/* ------------------------------------------------------------------ *
 * 四、时间对齐：她读到的"现在"必须是真的
 * ------------------------------------------------------------------ */

test('认识一天出头，不许说成"这几天"', () => {
  /**
   * **别用 Date.now() 构造"十八个钟头前"。**
   *
   * 踩过（2026-11-26 18:05）：这条测试早上是绿的，晚上红了——
   * 因为"现在减十八小时"落在同一天（0 点）还是前一天，取决于几点跑。
   * 时间相关的夹具要用固定时刻，不然测试自己会随时间变质。
   */
  /**
   * 用 25 个钟头，不是 18：18:05 减 18 小时落在**同一天**（0 点），
   * 走的是"今天才认识"那条分支。要测"跨天但不到两天"，就得真跨过去。
   */
  const now = Date.parse('2026-11-26T18:05:00+08:00')
  const base = EMPTY_LIFE('wyy', now - 25 * 3_600_000)
  const line = clockLineOf(base, now)
  assert.match(line, /还没满两天/, `该说不到两天：${line}`)
  assert.doesNotMatch(line, /认识 \d+ 天/, '十八个小时不能说成好几天')
})

test('刚认识不到一个钟头，就说不满一个钟头', () => {
  const now = Date.now()
  const base = EMPTY_LIFE('wyy', now - 20 * 60_000)
  assert.match(clockLineOf(base, now), /不到一个钟头/)
})

test('午觉被叫醒，说出睡了多久、几点醒的', () => {
  const now = Date.now()
  const base = EMPTY_LIFE('wyy', now - 18 * 3_600_000)
  const woken = {
    ...base,
    sleep: { asleep: false, since: 0, lastDreamDay: '', wokeAt: now - 10 * 60_000, lastSleepMinutes: 18 },
  }
  const line = clockLineOf(woken, now)
  assert.match(line, /被叫起来/)
  assert.match(line, /只睡了 18 分钟/)
  assert.match(line, /到现在 10 分钟/)
})

test('时间那一行一定带钟点（她以前得靠猜，猜出"中午好"）', () => {
  const now = Date.now()
  const lines = clockLineOf(EMPTY_LIFE('wyy', now - 3_600_000), now).split('\n')
  assert.match(lines[0] ?? '', /了。$/, lines[0])
  assert.match(lines[1] ?? '', /\d+ 点 \d+ 分/, '钟点要在（她要对表）')
})

/* ------------------------------------------------------------------ *
 * 五、纪年与她手里的尺
 * ------------------------------------------------------------------ */

test('日子按她的历法说，不用"星期"（宋人没有这个词）', () => {
  const now = Date.now()
  const lines = clockLineOf(EMPTY_LIFE('wyy', now - 3_600_000), now).split('\n')
  /**
   * 2026-11-26 用基座做 code review 后改过顺序：**先给时段感，再给可查的钟点**。
   * 钟点是流俗时间（派生出来的），不该做第一句的主语。
   */
  assert.match(lines[0] ?? '', /^(后半夜|清早|上午|晌午|下午|傍晚|夜里|深夜)了。$/, lines[0])
  assert.doesNotMatch(lines[0] ?? '', /星期/, '不许给宋人"星期四"')
  assert.match(lines[1] ?? '', /砖上写着：[甲乙丙丁戊己庚辛壬癸][子丑寅卯辰巳午未申酉戌亥]年.+\d+ 点 \d+ 分/, lines[1])
  assert.match(lines[1] ?? '', /\d{4} 年 \d+ 月 \d+ 日/, '砖上的机器历也要对上')
})

test('上一句话隔了十分钟，就说十分钟（不能变成"好几天"）', () => {
  const now = Date.now()
  const line = clockLineOf(EMPTY_LIFE('wyy', now - 18 * 3_600_000), now, 'owner', now - 10 * 60_000)
  assert.match(line, /上一句话是 10 分钟前说的/)
})

test('上一句话在昨儿夜里，就说明是几个钟头前', () => {
  const now = Date.now()
  const line = clockLineOf(EMPTY_LIFE('wyy', now - 18 * 3_600_000), now, 'owner', now - 5 * 3_600_000)
  assert.match(line, /上一句话是 5\.0 个钟头前/)
})

test('砖上写着她认得的纪年写法', () => {
  /** 2026-11-26 13:37 北京时间。 */
  const at = Date.parse('2026-11-26T05:37:00Z')
  assert.equal(chineseDateOf(at), '二〇二六年十一月二十六日')
  assert.equal(clockOf(at), '13:37')
})

/* ------------------------------------------------------------------ *
 * 她自己认下的事，办成了要销
 *
 * 2026-11-27 16:2x 拿新基座（§13.3）审出来：aims 只增不销，
 * 三条满了互相挤，做成了也没记号。
 * ------------------------------------------------------------------ */
test('AIM-1 她说办成了，那一件就销掉（不再催她）', () => {
  const base = EMPTY_LIFE
  const withTwo = withAim(withAim(base,
    '想给自己弄一碗热的东西吃，不再拿凉茶对付', NOW), '想在茶楼坐下来，正经叫一碟热的', NOW)
  const after = markAimDone(withTwo, '想给自己弄一碗热的东西吃', NOW + 1000)
  const live = (after.aims ?? []).filter(row => (row.doneAt ?? 0) === 0)
  assert.equal(live.length, 1, '办成一件，剩一件')
  assert.match(live[0].text, /茶楼/)
})

test('AIM-2 她说的那一件对不上，就一件也不许销', () => {
  const base = withAim(EMPTY_LIFE, '想在茶楼坐下来，正经叫一碟热的', NOW)
  const after = markAimDone(base, '想去城外看河', NOW + 1000)
  assert.equal((after.aims ?? []).filter(row => (row.doneAt ?? 0) === 0).length, 1)
})

test('AIM-3 办成过的不会被再销一次，也不会复活', () => {
  const base = withAim(EMPTY_LIFE, '想把门外这条街走一遍', NOW)
  const once = markAimDone(base, '想把门外这条街走一遍', NOW + 1000)
  const twice = markAimDone(once, '想把门外这条街走一遍', NOW + 2000)
  const row = (twice.aims ?? [])[0]
  assert.equal(row.doneAt, NOW + 1000, '销账的时刻不许被改写')
})
