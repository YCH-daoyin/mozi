import assert from 'node:assert/strict'
import { test } from 'node:test'

import { resolveConfig } from '../lib/index.js'

test('an empty configuration resolves to the documented defaults', () => {
  const config = resolveConfig({})
  assert.equal(config.enabled, true)
  /**
   * 默认模型是**当前线上跑的这一个**（2026-11-24：deepseek-chat → deepseek-flash）。
   * 这条断言红过一阵子没人管，就是因为当年把"文档里的默认值"当成常量抄了下来；
   * 现在改成一个明确的事实：空配置必须落到跟运行时一致的模型上。
   */
  assert.equal(config.model, 'deepseek-flash')
  assert.equal(config.backupKeep, 5, 'five policy backups by default')
  assert.equal(config.budgetEntryId, 'tenant-budget')
  assert.deepEqual(config.writeRoles, ['admin'])
  assert.equal(config.reloadTimeoutMs, 5_000)
  assert.equal(config.reloadPollMs, 100)
})

test('a partial configuration keeps what it was given and fills the rest', () => {
  const config = resolveConfig({ model: 'deepseek-flash', writeRoles: ['admin', 'secops'] })
  assert.equal(config.model, 'deepseek-flash')
  assert.deepEqual(config.writeRoles, ['admin', 'secops'])
  assert.equal(config.provider, 'deepseek-official', 'default still applied')
})

test('a value the schema rejects fails fast with the field named', () => {
  assert.throws(() => resolveConfig({ timeoutMs: 'soon' }), /ui-copilot: invalid configuration/)
  assert.throws(() => resolveConfig({ model: 42 }), /ui-copilot: invalid configuration/)
})

test('undefined is treated as an empty configuration, not a crash', () => {
  assert.equal(resolveConfig(undefined).enabled, true)
})
