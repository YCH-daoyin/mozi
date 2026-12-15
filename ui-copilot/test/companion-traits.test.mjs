/**
 * **底子：哪些天生、哪些能练、哪些永远学不会。**
 *
 * 老板三句：除了智商，情商呢？神经质呢？还有别的吗？要不要安排？
 * 这一组守四条：
 *   一、**不做智商总分**——wit 只表示"调用底座的效率"，不表示智力上限；
 *   二、**不做情商总分**——EI 与大五共线，重复计分；但 `empathy`（读人）要独立；
 *   三、**数值不进台词**——她绝不许说"我很聪明"；
 *   四、**允许真的学不会**——handiness 低的人，手上的活永远到不了"会"。
 */
import assert from 'node:assert/strict'
import test from 'node:test'

import {
  PLAIN_TRAITS,
  learningCost,
  neverMastered,
  traitsPrompt,
} from '../lib/companion-traits.js'

/** 王语嫣：看遍武学，一掌也不会打。 */
const WANG = {
  temperament: { openness: 0.8, conscientiousness: 0.7, extraversion: 0.3, agreeableness: 0.5, neuroticism: 0.6, honesty: 0.9 },
  ability: { wit: 0.85, handiness: 0.15, empathy: 0.85 },
}

/** 黄蓉：聪明且手上极强。 */
const HUANG = {
  temperament: { openness: 0.85, conscientiousness: 0.6, extraversion: 0.8, agreeableness: 0.6, neuroticism: 0.3, honesty: 0.6 },
  ability: { wit: 0.9, handiness: 0.85, empathy: 0.8 },
}

/** 一个迟钝的人。 */
const DULL = {
  temperament: { openness: 0.3, conscientiousness: 0.4, extraversion: 0.4, agreeableness: 0.5, neuroticism: 0.5, honesty: 0.5 },
  ability: { wit: 0.3, handiness: 0.5, empathy: 0.4 },
}

test('T-01 学得快慢由底子算，不是写死的常数', () => {
  assert.equal(learningCost(WANG, 'cognitive'), 2, '王语嫣看一遍就该会')
  assert.equal(learningCost(DULL, 'cognitive'), 4, '迟钝的人要多试两次')
  assert.equal(learningCost(HUANG, 'manual'), 2, '黄蓉手上功夫好，两次就够')
  assert.ok(learningCost(WANG, 'manual') >= 5, '王语嫣手上的活要试五遍')
})

test('T-02 允许真的学不会：handiness 太低，手上的活永远到不了"会"', () => {
  assert.equal(neverMastered(WANG, 'manual'), true, '她读遍武学，一掌也不会打——这是命门，不是 bug')
  assert.equal(neverMastered(WANG, 'cognitive'), false, '认知类她学得极快')
  assert.equal(neverMastered(HUANG, 'manual'), false)
})

test('T-03 累和乱会让她学得更慢（这不是设定，是常识）', () => {
  const calm = learningCost(WANG, 'cognitive')
  assert.equal(learningCost(WANG, 'cognitive', { fatigue: 0.8 }), calm + 1)
  assert.equal(learningCost(WANG, 'cognitive', { upset: 0.9 }), calm + 1)
  /** 又累又乱最多加两次，不叠加成天文数字。 */
  assert.ok(learningCost(WANG, 'cognitive', { fatigue: 0.9, upset: 0.9 }) <= 6)
})

test('T-04 数值绝不允许进台词：不许说"你很聪明/你脾气急"', () => {
  for (const traits of [WANG, HUANG, DULL, PLAIN_TRAITS]) {
    const text = traitsPrompt(traits, {})
    for (const word of ['聪明', '智商', '情商', 'wit', 'handiness', '0.85', '0.15', '值']) {
      assert.ok(!text.includes(word), `提示词里出现了「${word}」——那就变成设定在说话`)
    }
  }
})

test('T-05 她能被给的，只有"她自己能察觉"的三件事', () => {
  /** 心里乱的时候，读书进不去——她自己知道。 */
  assert.match(traitsPrompt(WANG, { upset: 0.9 }), /要看好几遍/)
  /** 手上笨——她自己也认。 */
  assert.match(traitsPrompt(WANG, {}), /怎么弄都不利索/)
  /** 读人准——她常先听出别人要什么。 */
  assert.match(traitsPrompt(WANG, {}), /先听出他真正要什么/)
  /** 中不溜的人，什么都不说（别硬凑）。 */
  assert.equal(traitsPrompt(PLAIN_TRAITS, {}), '')
})
