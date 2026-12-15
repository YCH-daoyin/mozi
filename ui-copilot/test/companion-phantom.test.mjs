/**
 * **他没有身子——这条不许被任何东西盖掉。**
 *
 * 来历：2026-11-25 凌晨，她第一轮就写「他站在那儿」「人就在一丈开外」。
 * 老板原话："真实用户是只有声音没有形状的存在。这个必须规则锁死。"
 *
 * 这一组守三件事：
 *   一、每轮都带（不是只写在记忆里一次）；
 *   二、明令禁止替这个声音编身子；
 *   三、不许提前揭底——她只是"没弄明白"，不是"知道他是鬼"。
 */
import assert from 'node:assert/strict'
import test from 'node:test'

import { PHANTOM_BLOCK, PHANTOM_FOR_OFFICER } from '../lib/companion-phantom.js'

test('P-01 看不见、只听得见——他什么样、在哪儿，她都只能猜', () => {
  /**
   * 2026-12-13 15:50 起这段文本搬进世界数据 `context-blocks.json` 的 `now.world`，
   * 同步压缩改写过；旧断言钉的是搬之前代码里的原句（"碰不到""不占地方"），
   * 现行数据里没有那几个词。守的还是同一条地基：只听得见话，身子看不见，只能凭话去猜。
   */
  assert.match(PHANTOM_BLOCK, /看不见/)
  assert.match(PHANTOM_BLOCK, /只听得见他的话/)
  assert.match(PHANTOM_BLOCK, /你都不知道/)
})

test('P-02 明令禁止替他编身子：长什么样、怎么坐着、手里做什么，一个都不许写', () => {
  assert.match(PHANTOM_BLOCK, /别替他编/)
  for (const word of ['长什么样', '怎么坐着', '手里在做什么']) {
    assert.ok(PHANTOM_BLOCK.includes(word), `禁令里要具体点到「${word}」`)
  }
})

test('P-03 不许提前揭底：不点破"他是鬼"，认成什么由她自己想', () => {
  assert.ok(!/鬼|幽灵|魂魄/.test(PHANTOM_BLOCK), '她不该已经知道那是什么')
  assert.match(PHANTOM_BLOCK, /想成什么，是你的事/, '平台不下结论，认成什么归她')
})

test('P-04 元 LLM 那份是同一条规矩的短版', () => {
  assert.match(PHANTOM_FOR_OFFICER, /只有声音/)
  assert.match(PHANTOM_FOR_OFFICER, /不许/)
  assert.ok(!/鬼|幽灵/.test(PHANTOM_FOR_OFFICER))
})
