import assert from 'node:assert/strict'
import { test } from 'node:test'

import { commandLabel, roleLabel, toolLabel } from '../lib/vocab.js'
import { covers, insertionPoint } from '../lib/plan.js'

test('a role keeps its declared business name', () => {
  assert.equal(roleLabel('ops', '运维人员'), '运维人员')
  assert.equal(roleLabel('ops', '  '), 'ops（未命名角色）', 'blank is not a name')
  assert.equal(roleLabel('ops', undefined), 'ops（未命名角色）')
  assert.equal(roleLabel(undefined, undefined), '没有绑定身份的人')
})

test('a known tool becomes an action, an unknown one keeps its name', () => {
  assert.equal(toolLabel('bash'), '执行命令')
  assert.equal(toolLabel('write'), '写文件')
  assert.equal(toolLabel('plc_write'), '执行「plc_write」时', 'never paraphrased')
  assert.equal(toolLabel('mcp_*'), '使用匹配 mcp_* 的工具')
  assert.equal(toolLabel('*'), '使用任何工具')
})

test('a command is translated only when its meaning is actually known', () => {
  assert.equal(commandLabel('\\brm\\s+-[a-zA-Z]*[rf]'), '删除文件')
  assert.equal(commandLabel('^\\s*(sudo|su)\\b'), '用管理员身份执行')
  assert.equal(commandLabel('(?i)some_vendor_thing'), undefined, 'unknown stays unknown')
})

test('covers(): wide covers wide, wide covers narrow, narrow does not cover wide', () => {
  assert.equal(covers('*', '*'), true, 'wide over wide')
  assert.equal(covers('*', 'bash'), true, 'wide over narrow')
  assert.equal(covers('mcp_*', 'mcp_read'), true, 'glob over literal')
  assert.equal(covers('bash', '*'), false, 'narrow does not cover wide')
  assert.equal(covers('bash', 'shell'), false, 'different literals')
  assert.equal(covers('mcp_?', 'mcp_a'), true, '? spans one character')
  assert.equal(covers('mcp_?', 'mcp_ab'), false, '? does not span two')
})

test('insertionPoint puts a new rule in front of the rule that would shadow it', () => {
  const list = [
    { tool: 'read', decision: 'allow' },
    { tool: 'bash', decision: 'ask' },
  ]
  // A narrower deny for bash must sit before the existing ask, or it never runs.
  assert.equal(insertionPoint(list, { tool: 'bash', decision: 'deny' }), 1)
  assert.equal(insertionPoint(list, { tool: 'write', decision: 'deny' }), 2, 'no shadow → append')
  assert.equal(insertionPoint(list, { tool: 'mcp_x', decision: 'deny' }), 2)
})
