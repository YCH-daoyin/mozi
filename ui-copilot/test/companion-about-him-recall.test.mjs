/**
 * **§49′ 好奇与关心——召回版**（2026-12-18）。
 *
 * §49 那版（常驻段 future.aboutHim + 入口 + 一排门）已作废撤回；
 * 改成：**记忆官（元 LLM 点菜）的菜单里加一菜「关于他」**——
 * 面对他时，哪怕只是寒暄，也可以只为「想起一件关于他的事」去翻一条；
 * 结果照旧落 `past.memory`，不许再加提示词段。
 */
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'

import { SELF_PARTS } from '../lib/companion-self.js'
import { CONTEXT_PARTS } from '../lib/context-map.js'

const ROOT = join(fileURLToPath(new URL('.', import.meta.url)), '..')

test('AR-01 记忆官菜单加了一菜「关于他」：寒暄也能只为想起他的事翻一条；给了查询形状', async () => {
  const source = await readFile(join(ROOT, 'src', 'index.ts'), 'utf8')
  assert.match(source, /\*\*关于他\*\*（不是第五个库/, '记忆官提示词里要有「关于他」这条菜')
  assert.match(source, /也可以为了「想起一件关于他的事」而 `need=true`/, '寒暄/接话也可以为了想起他而 need=true')
  assert.match(source, /"query":"他的名字 做什么 近况"/, '给一条事实库查询的示例')
  assert.match(source, /"query":"他最近说过的事"/, '给一条原话库查询的示例')
  assert.match(source, /翻到的那件她可以选择不提/, '翻到了提不提是她的事（不派任务）')
})

test('AR-02 不再往她的提示词里加段：§49 的常驻段已撤，段数回 62 / 80', () => {
  assert.equal(SELF_PARTS.some(row => row.id === 'future.aboutHim'), false, 'future.aboutHim 段要撤掉')
  assert.equal(SELF_PARTS.length, 62, 'SELF_PARTS 回到 62')
  assert.equal(CONTEXT_PARTS.some(row => row.id === 'future.aboutHim'), false)
  assert.equal(CONTEXT_PARTS.length, 80, 'CONTEXT_PARTS 回到 80')
})
