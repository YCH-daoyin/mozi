/**
 * Prompt-text tests: what the human actually reads in the approval dialog.
 * The audit `reason` stays raw; only this text is localized.
 */

import assert from 'node:assert/strict'
import { test } from 'node:test'

import { DEFAULT_PROMPT, buildDisplayReason, describeOperation } from '../lib/prompt.js'

/** One execution object shaped like the pipeline's `ToolExecution`. */
function exec(tool, args) {
  return { callId: 'c1', name: tool, arguments: args, agent: { id: 's' }, token: Symbol('t'), signal: new AbortController().signal }
}

test('describes a shell call by its command', () => {
  assert.equal(describeOperation(exec('bash', { description: 'x', command: 'touch test.txt' })), 'touch test.txt')
})

test('describes a file call by its target path', () => {
  assert.equal(describeOperation(exec('write', { path: '/tmp/report.md', content: 'x' })), '/tmp/report.md')
  assert.equal(describeOperation(exec('read', { file_path: '/etc/hosts' })), '/etc/hosts')
})

test('lists multiple target paths', () => {
  assert.equal(describeOperation(exec('apply_patch', { paths: ['/a', '/b'] })), '/a, /b')
})

test('falls back to the tool name when nothing describes the action', () => {
  assert.equal(describeOperation(exec('weather', { city: 'Beijing' })), 'weather')
  assert.equal(describeOperation(exec('bash', { command: '   ' })), 'bash')
  assert.equal(describeOperation(exec('bash', 'not-an-object')), 'bash')
})

test('collapses newlines and clips long operations', () => {
  const multiline = describeOperation(exec('bash', { command: 'echo a\necho b' }))
  assert.equal(multiline, 'echo a echo b')

  const long = describeOperation(exec('bash', { command: 'x'.repeat(500) }))
  assert.equal(long.length, 161, '160 chars plus the ellipsis')
  assert.ok(long.endsWith('…'))
})

test('the default template names the operation in both languages', () => {
  const text = buildDisplayReason(DEFAULT_PROMPT, undefined, 'bash', 'rm -rf /tmp/build')
  assert.equal(text.en, 'High-risk operation detected: rm -rf /tmp/build (tool: bash). Allow this execution?')
  assert.equal(text.zh, '检测到高危操作：rm -rf /tmp/build（工具：bash），是否允许本次执行？')
})

test('a rule-level displayReason overrides the template verbatim', () => {
  const custom = { en: 'Delete the build cache?', zh: '要清空构建缓存吗？', ja: 'ビルドキャッシュを削除しますか？' }
  const text = buildDisplayReason(DEFAULT_PROMPT, custom, 'bash', 'rm -rf /tmp/build')
  assert.equal(text, custom, 'the rule author decides the wording')
})

test('a custom template still receives the operation and tool', () => {
  const text = buildDisplayReason({ en: 'Allow {tool} to run {operation}?', zh: '允许 {tool} 执行 {operation} 吗？' }, undefined, 'bash', 'ls')
  assert.equal(text.en, 'Allow bash to run ls?')
  assert.equal(text.zh, '允许 bash 执行 ls 吗？')
})
