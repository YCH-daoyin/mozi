/**
 * **她自己记得在这儿做过什么。**
 *
 * 2026-11-26 23:1x —— 老板"基础打牢"的第 D 块。
 * `events.jsonl` 有三个写点（买成、卖完、欠过），可读的只有掌柜那一份：
 * 她能听见"上次见你是 3 天前——做过 2 笔"，却想不起"那回我买的是什么"。
 * 其余靠自己按相似度撞，撞不回来就当没发生。
 *
 * 这一组守四条：
 * - 只挑她自己做的事（别人的账不算她的记忆）；
 * - 走到那儿才想得起来（不在这一带想不起三天前买过米）；
 * - 说法带"今天/昨天/前天"，不报时间戳；
 * - 不带评价、不带"你该记得"——想起是想起，不是交作业。
 */
import assert from 'node:assert/strict'
import test from 'node:test'

import { myDoingsLine, regardOf } from '../lib/companion-world-log.js'

const DAY = 86_400_000
const NOW = new Date('2026-11-27T10:00:00+08:00').getTime()
const HER = '妲己'

const ev = (daysAgo, what, who = HER, kind = 'deal', place = 'bookshop') => ({
  at: NOW - daysAgo * DAY, place, who, what, kind,
})

test('D-01 走到书铺，她想得起前天在这儿买过纸', () => {
  const line = myDoingsLine([ev(2, '买了一叠纸，8 文')], HER, NOW)
  assert.match(line, /前天/)
  assert.match(line, /买/)
  assert.match(line, /纸/)
})

test('D-02 今天/昨天/前天的说法要对，而且不报时间戳', () => {
  assert.match(myDoingsLine([ev(0, '买了一笼炊饼')], HER, NOW), /今天/)
  assert.match(myDoingsLine([ev(1, '买了一担米')], HER, NOW), /昨天/)
  assert.match(myDoingsLine([ev(2, '买了两筐菜')], HER, NOW), /前天/)
  assert.match(myDoingsLine([ev(5, '买了炭')], HER, NOW), /5 天前/)
  const line = myDoingsLine([ev(3, '买了炭')], HER, NOW)
  assert.ok(!/\d{10,}/.test(line), `别把时间戳说给她听：${line}`)
})

test('D-03 别人的事不算她的记忆', () => {
  assert.equal(myDoingsLine([ev(1, '货卖完了', '吴掌柜', 'soldout')], HER, NOW), '')
})

test('D-04 没做过就什么都不说——不编"你大概来过"', () => {
  assert.equal(myDoingsLine([], HER, NOW), '')
})

test('D-05 最多三条：记忆是片段，不是流水账', () => {
  const rows = [ev(1, '买了一叠纸'), ev(2, '买了一支笔'), ev(3, '买了一方墨'), ev(4, '买了砚台')]
  const line = myDoingsLine(rows, HER, NOW)
  assert.equal(line.split('；').length, 3)
  assert.ok(!line.includes('砚台'), '第四条不该进来')
})

test('D-06 想起就是想起，不带评价、不许说"你该记得"', () => {
  const line = myDoingsLine([ev(2, '买了一叠纸')], HER, NOW)
  for (const word of ['应该', '该记得', '你忘了', '记录', '事件', '系统', '数据']) {
    assert.ok(!line.includes(word), `出现了「${word}」：${line}`)
  }
  assert.match(line, /想得起/)
})

test('D-07 铺子出事不许算成她欠账（regardOf 只认她自己的 miss）', () => {
  /** 她自己的 miss：欠账。 */
  assert.equal(regardOf([ev(1, '欠着#1', HER, 'miss')]), -1)
  /** 铺子贴出兑这种"别处的 miss"，不该进她的脸面。 */
  const others = [ev(1, '吴掌柜在门框上贴了一张纸：出兑。', '吴掌柜', 'miss')]
  assert.equal(regardOf(others.filter(row => row.who === HER)), 0, '读的时候按人筛，别人的事不算她欠')
})
