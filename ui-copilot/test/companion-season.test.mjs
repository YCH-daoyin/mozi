/**
 * 天冷这件事：日历就是推手。
 *
 * 这组测试守三件事：
 *
 * 一、**冷不扣血**。冷的产物是一句话（"手指僵"），不是一个正在掉的数字。
 *    出去看的结论很一致：惩罚一旦即时、可见、致命，读者就只剩"喂饭"一个动作。
 * 二、**冷是环境，不是任务**。天气只给事实，不写"建议添衣"。
 * 三、**季节按真实日历走**。她过的是冬天，不是"第 47 周"。
 */
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { coldLine, coldOf, commonDayOf, commonPrompt, isMarketDay, skyOf, skyPrompt, termOnDay, termToday, warmthOf } from '../lib/companion-season.js'
import { buildSelf, loadSelfData } from '../lib/companion-self.js'
import { ensureCommonEvent, readWorldEvents } from '../lib/companion-world-log.js'

const at = text => new Date(text).getTime()

test('十一月下旬是小雪，外面已经冷了；七月不冷', () => {
  const lateNov = skyOf(at('2026-11-25T17:00:00+08:00'))
  assert.equal(lateNov.term, '小雪')
  assert.ok(lateNov.chill >= 0.4)
  const july = skyOf(at('2026-07-25T17:00:00+08:00'))
  assert.equal(july.chill, 0)
})

test('越往冬至越冷（冬三月是斜的，不是平的）', () => {
  const nov = skyOf(at('2026-11-25T12:00:00+08:00')).chill
  const dec = skyOf(at('2026-12-15T12:00:00+08:00')).chill
  const jan = skyOf(at('2027-01-15T12:00:00+08:00')).chill
  assert.ok(dec > nov, `${dec} 应大于 ${nov}`)
  assert.ok(jan >= dec, `${jan} 应不小于 ${dec}`)
})

test('一身单衣、屋里没炭、十一月下旬 → 差两成暖（凉，但还过得去）', () => {
  const sky = skyOf(at('2026-11-25T17:00:00+08:00'))
  const warmth = warmthOf({ coat: 0, burning: false })
  const cold = coldOf(sky.chill, warmth)
  assert.ok(cold > 0.1 && cold < 0.35, `实际 ${cold.toFixed(2)}`)
  assert.match(coldLine(cold), /风|脚/)
})

test('冬至、单衣、没炭 → 屋里待不住', () => {
  const sky = skyOf(at('2026-12-25T17:00:00+08:00'))
  const cold = coldOf(sky.chill, warmthOf({ coat: 0, burning: false }))
  assert.ok(cold > 0.5)
  assert.match(coldLine(cold), /待不住|白/)
})

test('棉袄 + 一盆炭 → 冬至也不冷了', () => {
  const sky = skyOf(at('2026-12-25T17:00:00+08:00'))
  const cold = coldOf(sky.chill, warmthOf({ coat: 2, burning: true }))
  assert.equal(coldLine(cold), '')
})

test('不冷就一个字不说（天气不当播报）', () => {
  const sky = skyOf(at('2026-07-25T12:00:00+08:00'))
  assert.equal(skyPrompt(sky, coldOf(sky.chill, warmthOf({ coat: 0, burning: false }))), '')
})

test('不冷但入冬该点一句节气（她得知道是什么时候了）', () => {
  const sky = skyOf(at('2026-12-10T12:00:00+08:00'))
  const text = skyPrompt(sky, coldOf(sky.chill, warmthOf({ coat: 2, burning: true })))
  assert.match(text, /大雪|冬至/)
  assert.doesNotMatch(text, /冷|凉|僵/)
})

test('天气的提示里不许出现建议（"该添衣""去买炭"）', () => {
  const sky = skyOf(at('2026-12-25T17:00:00+08:00'))
  const text = skyPrompt(sky, coldOf(sky.chill, warmthOf({ coat: 0, burning: false })))
  assert.doesNotMatch(text, /添衣|买炭|应该|赶紧|记得/)
})

/* ------------------------------------------------------------------ *
 * 共同时刻：今天城里发生了什么（全城同一句，按日期算）
 * ------------------------------------------------------------------ */

/** 用本地时间构造某天中午，避开时区把日期挪到前一天。 */
const localNoon = (year, month, day) => new Date(year, month - 1, day, 12, 0, 0, 0).getTime()

test('共同时刻：同一天问多少遍、什么时候问，都是同一句', () => {
  const morning = new Date(2026, 11, 16, 5, 30).getTime()
  const night = new Date(2026, 11, 16, 23, 10).getTime()
  const a = commonDayOf(morning)
  const b = commonDayOf(night)
  assert.equal(a.day, '2026-12-16')
  assert.equal(b.day, '2026-12-16')
  assert.equal(a.text, b.text, '同一天里不可以两样')
  assert.equal(a.weather, b.weather)
  assert.equal(a.term, '大雪')
  assert.equal(a.festival, '', '12-16 不是交节那天')
  assert.equal(a.market, false)
  assert.equal(a.at, new Date(2026, 11, 16, 0, 0, 0, 0).getTime())
  assert.equal(commonPrompt(a), `【今天城里】\n${a.text}`)
  assert.match(a.text, /大雪/)
  assert.doesNotMatch(a.text, /添衣|买炭|应该|赶紧|记得/, '只摆事实，不给建议')
})

test('共同时刻：跨天就换一条（日期键、市集都变）', () => {
  const day16 = commonDayOf(localNoon(2026, 12, 16))
  const day20 = commonDayOf(localNoon(2026, 12, 20))
  assert.notEqual(day16.day, day20.day)
  assert.equal(day16.market, false)
  assert.equal(day20.market, true)
  assert.match(day20.text, /逢五设市/)
  assert.doesNotMatch(day16.text, /逢五设市|赶集/)
  assert.notEqual(day16.text, day20.text)
  /** 大雪天不会下雨（天气与寒意对齐）。 */
  assert.ok(['晴', '阴', '雪'].includes(day16.weather), `大雪天不该下雨：${day16.weather}`)
})

test('市日判据只有一处：isMarketDay 对月界、年界、二月、三十一号都对', () => {
  assert.equal(isMarketDay('2026-12-05'), true)
  assert.equal(isMarketDay('2026-12-15'), true)
  assert.equal(isMarketDay('2026-12-30'), true)
  assert.equal(isMarketDay('2026-12-31'), false, '31 号不逢五')
  assert.equal(isMarketDay('2026-12-16'), false)
  assert.equal(isMarketDay('2027-01-01'), false)
  assert.equal(isMarketDay('2026-02-15'), true)
  assert.equal(isMarketDay('2026-02-28'), false)
  assert.equal(isMarketDay('2024-02-29'), false)
  assert.equal(isMarketDay('2026-13-05'), false, '不是日期键的不认')
  /** commonDayOf 的 market 必须跟 isMarketDay 同一个答案（不许两套算法）。 */
  for (const [year, month, day] of [[2026, 12, 20], [2026, 12, 16], [2026, 12, 31], [2027, 1, 5], [2026, 2, 15]]) {
    const common = commonDayOf(new Date(year, month - 1, day, 12).getTime())
    assert.equal(common.market, isMarketDay(common.day), `${common.day} 的两套判据打架`)
  }
  const dec31 = commonDayOf(new Date(2026, 11, 31, 12).getTime())
  const jan1 = commonDayOf(new Date(2027, 0, 1, 12).getTime())
  assert.equal(dec31.day, '2026-12-31')
  assert.equal(jan1.day, '2027-01-01', '跨年不串到 12 月 31')
  assert.notEqual(dec31.text, jan1.text)
})

test('节令实感：交节当天有风俗句，别的日子没有，没配的节气不硬编', () => {
  const solstice = commonDayOf(new Date(2026, 11, 22, 12).getTime())
  assert.equal(solstice.festival, '冬至')
  assert.equal(solstice.term, '冬至')
  assert.ok(solstice.festivalText.length > 0)
  assert.match(solstice.festivalText, /饺子|汤圆/)
  assert.match(solstice.text, /饺子|汤圆/)
  /** 同一天里早问晚问都是同一句。 */
  const morning = commonDayOf(new Date(2026, 11, 22, 6).getTime())
  const night = commonDayOf(new Date(2026, 11, 22, 23).getTime())
  assert.equal(morning.text, night.text)
  assert.equal(morning.text, solstice.text)

  /** 前一天不是交节：一个字不提。 */
  const eve = commonDayOf(new Date(2026, 11, 21, 12).getTime())
  assert.equal(eve.festival, '')
  assert.equal(eve.festivalText, '')
  assert.doesNotMatch(eve.text, /饺子|汤圆|春饼|青团/)

  /** 没配风俗的节气（小寒）：只报节气名，不硬编吃食。 */
  const xiaohan = commonDayOf(new Date(2027, 0, 6, 12).getTime())
  assert.equal(xiaohan.festival, '小寒')
  assert.equal(xiaohan.festivalText, '')
  assert.match(xiaohan.text, /今天是小寒/)
  assert.doesNotMatch(xiaohan.text, /饺子|汤圆|春饼|青团/)
})

test('节令判据的边界：跨月、跨年只认那一天', () => {
  assert.equal(termOnDay('2026-12-22'), '冬至')
  assert.equal(termOnDay('2026-12-21'), '')
  assert.equal(termOnDay('2026-12-31'), '')
  assert.equal(termOnDay('2027-01-01'), '')
  assert.equal(termOnDay('2027-01-06'), '小寒')
  assert.equal(termOnDay('2026-02-04'), '立春')
  assert.equal(termOnDay('2026-02-05'), '')
  assert.equal(termToday(new Date(2027, 0, 6, 0, 5).getTime()), '小寒')
  assert.equal(termToday(new Date(2027, 0, 5, 23, 55).getTime()), '')
  const dec = commonDayOf(new Date(2026, 11, 31, 12).getTime())
  const jan = commonDayOf(new Date(2027, 0, 1, 12).getTime())
  assert.equal(dec.day, '2026-12-31')
  assert.equal(jan.day, '2027-01-01')
  assert.equal(dec.festival, '')
  assert.equal(jan.festival, '')
})

test('共同时刻：写到 events.jsonl，同一天只写一条（幂等）', async () => {
  const root = await mkdtemp(join(tmpdir(), 'common-'))
  try {
    const day = localNoon(2026, 12, 16)
    await ensureCommonEvent(root, new Date(2026, 11, 16, 8).getTime())
    await ensureCommonEvent(root, day)
    const rows = (await readWorldEvents(root)).filter(row => row.kind === 'common')
    assert.equal(rows.length, 1, '同一天不许写两条')
    assert.equal(rows[0].day, '2026-12-16')
    assert.equal(typeof rows[0].at, 'number')
    assert.equal(rows[0].text, commonDayOf(day).text)
    assert.equal(rows[0].what, rows[0].text, 'what 留着给现成的读法')
    const file = await readFile(join(root, 'world', 'events.jsonl'), 'utf8')
    assert.equal(file.trim().split('\n').length, 1)

    await ensureCommonEvent(root, localNoon(2026, 12, 20))
    const after = (await readWorldEvents(root)).filter(row => row.kind === 'common')
    assert.equal(after.length, 2, '换一天再写一条')
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('共同时刻：屋里/独处/私聊的 buildSelf 拿到同一段 now.common', async () => {
  const root = await mkdtemp(join(tmpdir(), 'common-self-'))
  try {
    const now = localNoon(2026, 12, 16)
    const data = await loadSelfData(root, '李师师', now)
    const base = {
      name: '李师师',
      now,
      place: { id: 'home-lishishi', name: '自己的屋' },
      present: [],
      heard: '在吗',
      coordText: '',
      officerBlock: '',
      nowBlock: '',
      atHome: true,
    }
    const texts = ['room', 'solo', 'private'].map(mode => {
      const parts = buildSelf({ ...base, mode }, data)
      const part = parts.find(row => row.id === 'now.common')
      assert.ok(part !== undefined, `${mode} 少了 now.common`)
      assert.match(part.text, /【今天城里】/)
      return part.text
    })
    assert.equal(new Set(texts).size, 1, '三种场合看到的是同一条')
    assert.equal(texts[0], commonPrompt(commonDayOf(now)))
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
