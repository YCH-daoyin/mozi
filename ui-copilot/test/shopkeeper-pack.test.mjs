/**
 * 掌柜业务包：**人设决定他不能干什么，上下文决定他不能编什么**。
 *
 * 这两件事都不是平台该写的判断，但它们可以被断言：
 * 没手、不许编、闲聊必须引回店里、只推一步。
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { SHOPKEEPER_PACK } from '../lib/packs/shopkeeper.js'

const persona = SHOPKEEPER_PACK.persona

test('职责写死了：教玩法、给人、开单、报实情', () => {
  assert.match(persona, /教玩法/)
  assert.match(persona, /店面/)
  assert.match(persona, /后厂/)
  assert.match(persona, /shop_point/)
  assert.match(persona, /shop_order/)
})

test('禁令都在（AI 自述 / 承诺做不到的事 / 编造 / 自称记不住）', () => {
  assert.match(persona, /不许自称 AI/)
  assert.match(persona, /不许承诺做不到的事/)
  assert.match(persona, /不许编造/)
  assert.match(persona, /不许说自己记不住/)
})

test('闲聊允许跑题，但要找落点带回来（不是硬转）', () => {
  assert.match(persona, /允许\*\*跑题\*\*/)
  assert.match(persona, /具体的落点/)
  assert.match(persona, /三四轮里提一次店/)
})

test('出路必须指向店里的人或后厂，不能是"我来办"（他没手）', () => {
  assert.match(persona, /我来办/)
  assert.match(persona, /指给人或开单交后厂/)
})

test('节奏写死了：一轮一步、两个选项、刚说完私事可以先不推销', () => {
  assert.match(persona, /一轮只推进一步/)
  assert.match(persona, /两个选项/)
  assert.match(persona, /这一轮不推销也行/)
})

test('上下文：货架为空时明说空，不许提不存在的人', () => {
  const text = SHOPKEEPER_PACK.context({ section: 'store', shelf: [], workshop: { roles: 3, engines: 5 } })
  assert.match(text, /货架上现在是空的/)
  assert.match(text, /只能去后厂造/)
})

test('上下文：有货架就按实情列，并写清谁没有手', () => {
  const text = SHOPKEEPER_PACK.context({
    section: 'store',
    shelf: [{ name: '财务审计', role: 'finance-audit', hands: 1 }, { name: '陪伴助理', role: 'companion', hands: 0 }],
    workshop: { roles: 3, engines: 5 },
  })
  assert.match(text, /货架上摆着 2 件成品/)
  assert.match(text, /财务审计：finance-audit（有 1 样本事）/)
  assert.match(text, /陪伴助理：companion（只会说话）/)
})

test('上下文：数字只能按实情说', () => {
  const text = SHOPKEEPER_PACK.context({ section: 'factory', shelf: [], workshop: { roles: 3, engines: 5 } })
  assert.match(text, /3 个岗位 × 5 种记忆引擎/)
  assert.match(text, /只能按上面这些说/)
})

test('记忆：想起什么就说什么，想起空就说没想起（不许编）', () => {
  const none = SHOPKEEPER_PACK.context({ section: 'store', shelf: [], workshop: { roles: 3, engines: 2 }, memories: [] })
  assert.match(none, /没想起什么/)
  const some = SHOPKEEPER_PACK.context({
    section: 'store', shelf: [], workshop: { roles: 3, engines: 2 },
    memories: ['老板叫老赵，做化工产线数据', '老板脾气急，别绕弯'],
  })
  assert.match(some, /你记得下面这些/)
  assert.match(some, /老赵/)
})

test('人设禁"我记不住"：有记忆却自称记不住，是最伤的一种', () => {
  assert.match(persona, /不许说自己记不住/)
  assert.match(persona, /你记得下面这些/)
})

test('场合判断交给提示词：三种场合的规则必须写在 system prompt 里', () => {
  // 平台不替模型写台词；平台的责任是把"什么时候该干什么"写清楚
  assert.match(persona, /先判断他这句话是哪种/)
  assert.match(persona, /寒暄\/问姓名\/聊天气/)
  assert.match(persona, /要办事（找人、要人、问进度、问价钱、要多久）/)
  assert.match(persona, /不许硬转/)
  assert.match(persona, /并且用工具真的做/)
})

test('上下文：知道聊到第几轮、推荐过谁、界面上能点什么', () => {
  const text = SHOPKEEPER_PACK.context({
    section: 'store', shelf: [], workshop: { roles: 3, engines: 2 },
    rapport: { turn: 2, today: 3, total: 9, recommended: ['财务审计'] },
    pointers: ['左栏：掌柜 / 黄蓉 / 律师'],
  })
  assert.match(text, /第 2 轮/)
  assert.match(text, /推荐过：财务审计/)
  assert.match(text, /刚开场/)
  assert.match(text, /界面上现在能点/)
})

test('手册（活的 README）：进了上下文，并且明说"照它讲、不许超出"', () => {
  const withManual = SHOPKEEPER_PACK.context({
    section: 'store', shelf: [], workshop: { roles: 3, engines: 2 },
    handbook: '# 一句话\n这是个造人的店。',
  })
  assert.match(withManual, /本项目的手册/)
  assert.match(withManual, /不许超出/)
  assert.match(withManual, /这是个造人的店/)

  // 没有手册：宁可说没记着，不许自由发挥
  const without = SHOPKEEPER_PACK.context({ section: 'store', shelf: [], workshop: { roles: 3, engines: 2 } })
  assert.match(without, /没记着/)
  assert.match(without, /别自由发挥/)
})

test('对结果负责：在办的单子必须摆在他眼前', () => {
  const text = SHOPKEEPER_PACK.context({
    section: 'store', shelf: [], workshop: { roles: 3, engines: 2 },
    pendingOrders: [{ id: 'order-1', want: '盯冷链报表', status: 'draft', hours: 0.5 }],
  })
  assert.match(text, /没结的事/)
  assert.match(text, /order-1/)
  assert.match(text, /盯冷链报表/)
  const none = SHOPKEEPER_PACK.context({ section: 'store', shelf: [], workshop: { roles: 3, engines: 2 } })
  assert.match(none, /没有还没结的单子/)
})

test('灵魂是目的，不是小传：职权与"有下文"必须写在里面', async () => {
  const { readFile } = await import('node:fs/promises')
  const soul = await readFile(new URL('../../docs/soul-shopkeeper.md', import.meta.url), 'utf8')
  assert.match(soul, /掌柜/)
  assert.match(soul, /办成了没有|有下文/)
  assert.match(soul, /知道全店的事/)
  assert.match(soul, /能安排/)
  assert.match(soul, /对结果负责/)
})
