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

/**
 * 页面内联脚本**真的跑一遍**（2026-12-16 21:1x 事故）。
 *
 * 老板："web 上关系网那个页面被她搞坏了" —— 实情：`showHome()` 在 `pull()` 之前先跑一次，
 * 那时 `data` 还是 `null`，读 `data.guests` 抛 TypeError，整段脚本断在「正在打开……」。
 * 只 assert 字符串里有没有"外客"抓不到这种错 —— 这里用一个假 DOM + 假 fetch 把它真跑一遍。
 */
const runScript = async (payload) => {
  const html = socialPageHtml()
  const m = /<script>([\s\S]*)<\/script>/.exec(html)
  assert.ok(m, '页面里得有内联 <script>')
  const els = new Map()
  const mkEl = (tag) => {
    const el = {
      tag, children: [], attrs: {}, dataset: {}, className: '', textContent: '',
      get firstChild() { return this.children[0] ?? null },
      appendChild(c) { this.children.push(c); return c },
      removeChild(c) { const i = this.children.indexOf(c); if (i >= 0) this.children.splice(i, 1) },
      setAttribute(k, v) { this.attrs[k] = String(v) },
      addEventListener() {},
    }
    return el
  }
  for (const id of ['graph', 'detail', 'sub']) els.set(id, mkEl(id))
  const document = {
    getElementById: (id) => els.get(id) ?? null,
    createElement: (tag) => mkEl(tag),
    createElementNS: (_ns, tag) => mkEl(tag),
    createTextNode: (t) => ({ tag: '#text', textContent: t, children: [] }),
  }
  const payloadPromise = Promise.resolve(payload)
  const fetch = () => Promise.resolve({ json: () => payloadPromise })
  const setInterval = () => 0
  // eslint-disable-next-line no-new-func
  new Function('document', 'fetch', 'setInterval', m[1])(document, fetch, setInterval)
  await new Promise((r) => setTimeout(r, 20))
  return els
}

test('关系网页：首屏 data 还没到时不许崩（showHome 里的外客段要判空），数据到了外客要出得来', async () => {
  const html = socialPageHtml()
  const m = /<script>([\s\S]*)<\/script>/.exec(html)
  assert.match(m[1], /data !== null && data\.guests/, '读 data 前必须判空（首屏 showHome 在 pull 之前）')
  const els = await runScript({
    ok: true, now: 1797426718260, user: { id: 'owner', label: '用户' },
    people: [{ name: '李师师', place: 'teahouse', placeName: '茶楼', forUser: '他' }],
    edges: [], views: {}, gossip: [],
    guests: [{ name: '沈姑', age: 27, gender: '女', hand: '绣活', from: '府城', errand: '寻绣庄的活计', place: 'teahouse', placeName: '茶楼', metBy: ['李师师'] }],
  })
  const texts = []
  const walk = (n) => { if (n.textContent) texts.push(n.textContent); (n.children ?? []).forEach(walk) }
  walk(els.get('detail'))
  const all = texts.join('\n')
  assert.match(all, /此刻在城里的外客（1 位）/, '数据到了，首页要刷出外客块')
  assert.match(all, /沈姑/, '外客名字要在')
  assert.match(els.get('sub').textContent, /外客 1 位在城里/)
  assert.ok(els.get('graph').children.length > 0, '图画出来了（不是停在"正在打开……"）')
})
