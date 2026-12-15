import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { checkRules, liftRule, makeRule, readRules, rulePrompt, settleRules } from '../lib/companion-rule.js'

/**
 * 这几个用例都来自 2026-11-24 那场真事：
 * 李师师答应"把嗳换成赵"，第一句就违约，26 句里破 7 句，
 * 还拿"我是改不了的"当理由。**拿她的原话当样本，改坏了立刻知道。**
 */

const rule = {
  id: 'r1', text: '以后开口先叫他「赵」，那个「嗳」不用了', kind: 'address',
  forbid: ['嗳'], prefer: ['赵'], madeAt: Date.now(), broken: 0, streak: 0, best: 0, state: 'active',
}

test('她说漏了：命中就改回去', () => {
  const hits = checkRules('嗳，这话问得，倒像拿一根线来试我松不松。', [rule])
  assert.equal(hits.length, 1)
  assert.equal(hits[0].token, '嗳')
  assert.ok(hits[0].fixed.startsWith('赵，这话问得'))
})

test('引号里的那个字不算"用了它"', () => {
  /** 她在**提这个词**，不是在用它——一刀替换会把意思改掉。 */
  const hits = checkRules('这么唤你，比「嗳」近，近得我有时候倒不敢常叫。', [rule])
  assert.equal(hits.length, 0)
})

test('守住了就记一句，破了就归零', () => {
  const once = settleRules([{ ...rule, streak: 5, best: 5 }], [], Date.now())
  assert.equal(once[0].streak, 6)
  assert.equal(once[0].best, 6)
  const broke = settleRules([{ ...rule, streak: 5, best: 5 }], checkRules('嗳。', [rule]))
  assert.equal(broke[0].streak, 0)
  assert.equal(broke[0].broken, 1)
  assert.equal(broke[0].best, 5, '历史最好成绩不该被抹掉')
})

test('注入最多三条，破了的那条排前面', () => {
  const rows = Array.from({ length: 5 }, (_, i) => ({
    ...rule, id: `r${i}`, text: `第 ${i} 条`, lastBrokenAt: i * 1000,
  }))
  const text = rulePrompt(rows)
  assert.equal(text.split('\n').filter(line => line.startsWith('- ')).length, 3)
  assert.ok(text.includes('第 4 条'), '最近破过的那条要在里面')
  assert.ok(!text.includes('第 0 条'), '最旧、最没破过的那条排不进前三')
})

test('同一句不重复立；解了就退出注入', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'rule-'))
  const once = await makeRule(dir, '李师师', { text: '别用那个字', kind: 'phrase', forbid: ['嗳'], prefer: ['赵'] })
  assert.equal(once.length, 1)
  const twice = await makeRule(dir, '李师师', { text: '别用那个字', kind: 'phrase', forbid: ['嗳'], prefer: ['赵'] })
  assert.equal(twice.length, 1, '同一句不该记成两条')
  const lifted = liftRule(twice, twice[0].id)
  assert.ok(!rulePrompt(lifted).includes('别用那个字'), '解除了就不再压着她')
  await makeRule(dir, '李师师', { text: '解除之后可以再立一次', kind: 'manner', forbid: [] })
  assert.equal((await readRules(dir, '李师师')).length, 2)
})

test('替换之后不会连着叫两遍', () => {
  /** 她的原句是「嗳……赵，累不累」，换完不许成「赵…… 赵，累不累」。 */
  const folded = checkRules('嗳……  赵，累不累。', [rule])[0].fixed
  assert.equal(folded, '赵，累不累。')
  assert.equal(checkRules('嗳嗳，你别急。', [rule])[0].fixed, '赵，你别急。')
  /** 中间隔了话的重复是"叫两遍"，不许动它。 */
  assert.equal(checkRules('赵，你听我说，赵。这话我只说一回。', [rule]).length, 0)
})
