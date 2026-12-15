/**
 * 底线：不是本事，是别做错。
 *
 * 这一组防的是"把常识当武功"——那三条已经降级到这里，
 * 每个 agent 都带，不再占"武功"那个位置。
 */
import assert from 'node:assert/strict'
import test from 'node:test'

import { baselinePrompt } from '../lib/limits.js'

test('底线里有那三条：问清、说结果、不编', () => {
  const text = baselinePrompt()
  assert.match(text, /先问那一项/)
  assert.match(text, /先说结果，再说证据/)
  assert.match(text, /不要为了显得记性好而编/)
})

test('底线自称"不是本事"，不冒充武功', () => {
  assert.match(baselinePrompt(), /不是本事/)
  assert.doesNotMatch(baselinePrompt(), /武功|招式|手法/)
})
