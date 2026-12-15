import assert from 'node:assert/strict'
import { test } from 'node:test'

import { renderBudgetCard } from '../lib/render.js'

const base = {
  previousTotal: 10_000,
  total: 25_000,
  used: 6_000,
  reserved: 1_000,
  available: 18_000,
  reservePerCall: 20_000,
  singleNode: true,
  writeRoles: ['admin'],
}

test('the budget card carries all three mandatory consequences', () => {
  const text = renderBudgetCard(base)

  assert.match(text, /写入配置会让预算组件重载一次/, '重载会发生')
  assert.match(text, /在途的调用，会先按上限预扣/, '在途按最大值预扣')
  assert.match(text, /可以退，走已上线的 reconcile 工具/, '可退款走 reconcile')
  assert.match(text, /从 10000 改成 25000（\+15000）/)
  assert.match(text, /还能用 18000/)
  assert.match(text, /只读预览，文件没有改动/)
})

test('when the new cap cannot pay one call, the card says everyone is rejected', () => {
  const text = renderBudgetCard({
    ...base,
    total: 6_500,
    available: 6_500 - 6_000 - 1_000,
  })
  assert.match(text, /不足以支付一次调用/)
  assert.match(text, /所有会话都会被拒绝/)
  assert.match(text, /这个额度连一次预扣都付不起/)
})

test('a sharded deployment gets a refusal, not a global-looking button', () => {
  const text = renderBudgetCard({ ...base, singleNode: false })
  assert.match(text, /这个我不改/)
  assert.match(text, /只影响本节点那一份额度/)
  assert.equal(text.includes('确认写入'), false, 'no write button on a refusal')
})
