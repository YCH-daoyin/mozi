/**
 * 「你的手」单测：这是"他知道自己能不能做"的唯一依据。
 *
 * 判据（老板定的）：嘴不能比手大。空白名单是**明确答案**，不是"还没配"。
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { denialsPrompt, handsPrompt, limitsPrompt } from '../lib/limits.js'

test('没有手：明说只能说话，并要求"做不到就说做不到"', () => {
  const text = handsPrompt([])
  assert.match(text, /只有嘴，没有手/)
  assert.match(text, /直接说做不到/)
  assert.match(text, /不要答应/)
})

test('有手：写能力不写工具 id', () => {
  const text = handsPrompt(['working_directory'])
  assert.match(text, /读写你工作目录里的文件/)
  assert.doesNotMatch(text, /working_directory/, '不该把工具 id 甩给模型')
})

test('未知工具原样保留（不瞎编能力）', () => {
  assert.match(handsPrompt(['weird_tool']), /weird_tool/)
})

test('被拦过：写原话，不写"你要反省"这类台词', () => {
  const text = denialsPrompt(['专家「律师」没有 bash 的权限'])
  assert.match(text, /没有 bash 的权限/)
  assert.doesNotMatch(text, /反省/)
})

test('没被拦过：不占上下文', () => {
  assert.equal(denialsPrompt([]), '')
})

test('只带最近几条（避免把上下文顶爆）', () => {
  const many = Array.from({ length: 9 }, (_, index) => `拦下-${index}`)
  const text = denialsPrompt(many, 3)
  assert.match(text, /拦下-8/)
  assert.doesNotMatch(text, /拦下-0/)
})

test('拼起来：手在前，亏在后', () => {
  const text = limitsPrompt(['team_task_list'], ['被拦过一次'])
  assert.ok(text.indexOf('你的手') < text.indexOf('被当场拦下'))
})
