/**
 * 动作册：**一张表，一个执行器。**
 *
 * 老板 18:26："我觉得应该统一的 MCP 在册的工具或者动作不够。"
 *
 * 这组测试守三件事：
 *
 * 一、**名字就是她的话**。"舀水喝"不是 drink——她用不着学英文枚举。
 * 二、**缺什么说缺什么**，不返回"操作失败"。
 * 三、**说了要做 ≠ 做了**。她说了要打水、结果没动，
 *    下一轮把她自己的话摆回来——不催，也不替她做。
 */
import assert from 'node:assert/strict'
import test from 'node:test'

import {
  ACTIONS,
  actionCatalogue,
  actionNamed,
  actionsAt,
  actionsPrompt,
  intentionsOf,
  intentPrompt,
} from '../lib/companion-actions.js'

const NOW = new Date('2026-11-25T18:30:00+08:00').getTime()

test('动作册不是十来个，是够过日子的那些（至少二十条）', () => {
  assert.ok(ACTIONS.length >= 20, `实际 ${ACTIONS.length}`)
  const names = ACTIONS.map(row => row.name)
  for (const name of ['舀水喝', '做饭', '解手', '烧水洗澡', '洗脸', '梳头', '点灯', '打水', '买米']) {
    assert.ok(names.includes(name), `缺 ${name}`)
  }
})

test('用她的话就能认出来（不用英文枚举）', () => {
  assert.equal(actionNamed('舀水喝')?.id, 'drink')
  assert.equal(actionNamed('drink')?.id, 'drink')
  assert.equal(actionNamed('我去打水')?.id, 'draw')
  assert.equal(actionNamed('把灯点上')?.id, 'light')
})

test('认不出来就认不出来——宁可让她说清，也别猜错', () => {
  assert.equal(actionNamed('跳个舞'), undefined)
  assert.equal(actionNamed(''), undefined)
})

test('同一个词里有更长的动作名时，取长的（"买米"不能认成别的）', () => {
  assert.equal(actionNamed('买米')?.id, 'buyRice')
  assert.equal(actionNamed('买柴')?.id, 'buyWood')
})

test('哪儿能做：屋里能做饭，铺子里能买米，井台上能打水', () => {
  const home = actionsAt('room').map(row => row.id)
  assert.ok(home.includes('cook'))
  assert.equal(home.includes('buyRice'), false)

  const grain = actionsAt('grain').map(row => row.id)
  assert.ok(grain.includes('buyRice'))
  assert.equal(grain.includes('cook'), false)

  /**
   * **2026-11-27 19:0x：打水从楼道挪到井台。**
   *
   * 楼道里"没人应声"——一个人提水，水不产生任何社会关系。
   * 井台是公共场所：去一趟要见人、要排队、要等前面那只桶。
   */
  const corridor = actionsAt('corridor').map(row => row.id)
  assert.equal(corridor.includes('draw'), false, '楼道里不该再打水')
  const well = actionsAt('well').map(row => row.id)
  /**
   * **井台能打水，也能刻一句。**
   *
   * 原来断言"井台只有打水"，可井台是这院里唯一的公共场所——
   * 公共场所最要紧的那件事是**说话**（砖上刻一句，见 `companion-board`）。
   * 只准打水，等于把这个院子里的"公共"抽空了。
   */
  assert.ok(well.includes('draw'), '井台能打水')
  assert.ok(well.includes('postWord'), '井台能刻一句话')
})

test('提示词里的动作不写"你可以"，只列她一向会做的', () => {
  const text = actionsPrompt('room')
  assert.doesNotMatch(text, /你可以|建议|需要|应该/)
  assert.match(text, /做饭/)
})

test('她说"我去打水了" → 认得出那是打水', () => {
  const hit = intentionsOf('我下楼打水，你别等我。')
  assert.equal(hit.length, 1)
  assert.equal(hit[0].id, 'draw')
})

test('她只是说"我知道水从哪来" → 不算说了要做', () => {
  assert.equal(intentionsOf('水我提得动，水房不远。').length, 0)
})

test('说了要打水、三分钟没动 → 先不提（她可能正在做）', () => {
  const rows = [{ at: NOW - 60_000, kind: 'intent', payload: { id: 'draw', name: '打水' } }]
  assert.equal(intentPrompt(rows, NOW), '')
})

test('说了要打水、过了半小时还没动 → 把她自己的话摆回来', () => {
  const rows = [{ at: NOW - 30 * 60_000, kind: 'intent', payload: { id: 'draw', name: '打水' } }]
  const text = intentPrompt(rows, NOW)
  assert.match(text, /刚才说要打水/)
  assert.match(text, /还没动/)
  assert.doesNotMatch(text, /该去|应该|快去/)
})

test('做成了就不再提（做完的事不该被追问）', () => {
  const rows = [
    { at: NOW - 40 * 60_000, kind: 'intent', payload: { id: 'draw', name: '打水' } },
    { at: NOW - 20 * 60_000, kind: 'act_done', payload: { id: 'draw' } },
  ]
  assert.equal(intentPrompt(rows, NOW), '')
})

test('试过没成 → 说清是没成（换法子，不是指责）', () => {
  const rows = [
    { at: NOW - 40 * 60_000, kind: 'intent', payload: { id: 'cook', name: '做饭' } },
    { at: NOW - 30 * 60_000, kind: 'act_failed', payload: { id: 'cook' } },
  ]
  const text = intentPrompt(rows, NOW)
  assert.match(text, /试了，没成/)
  assert.match(text, /换个法子/)
})

test('两小时以前说要做的，不再提（那是旧账）', () => {
  const rows = [{ at: NOW - 3 * 3600_000, kind: 'intent', payload: { id: 'draw', name: '打水' } }]
  assert.equal(intentPrompt(rows, NOW), '')
})

/**
 * **动作跟工具最实在的一条区别：工具没有时间，动作有。**
 *
 * `read` 一个文件一瞬间，读十次一样快；做一顿饭要半个钟头，
 * 那半个钟头里她做不了别的。这是"过日子"和"调接口"的分界线。
 */
test('长事有耗时（做饭半小时、洗澡四十分钟），抬手的事没有', () => {
  const byId = id => ACTIONS.find(row => row.id === id)
  assert.equal(byId('cook').minutes, 30)
  assert.equal(byId('bathe').minutes, 40)
  assert.equal(byId('wash').minutes, 25)
  assert.equal(byId('drink').minutes, 1)
  assert.equal(byId('light').minutes, 1)
})

test('每条动作都标了耗时（没标的就当抬手的事，也要说清）', () => {
  for (const row of ACTIONS) {
    assert.ok(typeof row.minutes === 'number', `${row.id} 缺 minutes`)
  }
})

/* ------------------------------------------------------------------ *
 * 动作清单必须从表里长出来
 *
 * 2026-11-27 12:3x：`act` 的 description 是手写的，一直没列"买个炊饼"。
 * 她在食摊前饿到 1.00，手上却没有那件事，只能"说"买了饼。
 * ------------------------------------------------------------------ */
test('A-CAT 每一个动作都要在清单里——漏一个，她就不知道自己能做',
  () => {
    const text = actionCatalogue()
    for (const action of ACTIONS) {
      if (action.name === undefined) continue
      assert.ok(text.includes(action.name), `动作「${action.name}」没进清单：她一开口就漏了它`)
    }
  })

test('A-CAT2 买饼、照镜子、糊窗纸这些曾经漏过的，现在必须在', () => {
  const text = actionCatalogue()
  for (const name of ['买个炊饼', '照镜子', '糊窗纸', '在澡堂洗澡', '接抄书的活']) {
    assert.ok(text.includes(name), `「${name}」还是漏的`)
  }
})

test('A-CAT3 她买一个饼，真能压饿', () => {
  const cake = ACTIONS.find(row => row.id === 'buyCake')
  assert.ok(cake !== undefined)
  assert.deepEqual([...(cake.eases ?? [])].sort(), ['hunger', 'thirst'], '饼要顶饿，汤要解渴')
})
