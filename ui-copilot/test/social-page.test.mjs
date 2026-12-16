/**
 * 关系网页（/copilot/social）要有「外客」那一块（第四步 · 陌生人，2026-12-16）。
 *
 * 外客有数据、有提示词之后，页面上看不见 → 老板在 web 上一眼看不到"此刻城里有谁"。
 */
import assert from 'node:assert/strict'
import test from 'node:test'

import { socialPageHtml } from '../lib/social-page.js'

test('关系网页：有外客块（此刻在城里的外客 + 谁照过面）', () => {
  const html = socialPageHtml()
  assert.match(html, /此刻在城里的外客/)
  assert.match(html, /已照过面/)
  assert.match(html, /来办的事/)
  assert.match(html, /外客 " \+ guestCount \+ " 位在城里/)
})
