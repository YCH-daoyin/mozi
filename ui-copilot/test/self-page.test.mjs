/**
 * 自我页（/copilot/self，2026-12-17）：把 self_state.json 摊开给人看——revision、规矩、每次改、时间线。
 * 只读页：不写、不编。
 */
import assert from 'node:assert/strict'
import test from 'node:test'

import { readSelfView, selfPageHtml, selfViewFrom } from '../lib/self-page.js'

const sample = {
  tables: {
    selves: {
      'self:main': {
        selfId: 'self:main', revision: 1, hash: 'abcdef0123456789abcdef',
        updatedAt: 1797484000000,
        heuristics: [{ id: 'h1', text: '先看清楚再开口', since: 1797484000000, evidence: ['evt-1'] }],
        revisions: [{ revision: 1, parentRevision: 0, at: 1797484000000, why: '从尝试里学到的', hashBefore: 'aaaa1111', hashAfter: 'bbbb2222', patch: [{ op: 'add', target: 'heuristics', text: '先看清楚再开口' }] }],
        events: [
          { id: 'e1', at: 1797484000000, kind: 'action', summary: '工具 self_get 完成' },
          { id: 'e2', at: 1797484001000, kind: 'denied', summary: '改 tools 被拒：field is not in the editable whitelist' },
        ],
      },
    },
  },
}

test('自我页：读 self_state.json 的形状（selfId/revision/hash/规矩/修订/时间线）', () => {
  const v = selfViewFrom(sample)
  assert.equal(v.selfId, 'self:main')
  assert.equal(v.revision, 1)
  assert.equal(v.heuristics[0].text, '先看清楚再开口')
  assert.equal(v.revisions[0].why, '从尝试里学到的')
  assert.equal(v.events.length, 2)
  assert.equal(selfViewFrom(null), null, '没有就 null，不编')
})

test('自我页：页面把 revision、规矩、why、被拦都摊出来；没有本子就说「还没有」', () => {
  const html = selfPageHtml(selfViewFrom(sample))
  assert.match(html, /self:main/)
  assert.match(html, /revision <b>1<\/b>/)
  assert.match(html, /先看清楚再开口/)
  assert.match(html, /从尝试里学到的/)
  assert.match(html, /被拦/)
  assert.match(html, /tools 被拒/)
  assert.match(html, /只读/)
  assert.match(selfPageHtml(null), /还没有这份本子/)
})

test('自我页：readSelfView 读不到文件 → null（不炸）', async () => {
  const v = await readSelfView('self:main', '/nonexistent/self_state.json')
  assert.equal(v, null)
})

test('自我页：自动卷子的前后数字要摆出来', () => {
  const html = selfPageHtml(selfViewFrom(sample), [
    { at: 1797484000000, revision: 3, heuristics: 1, passed: 21, total: 21 },
    { at: 1797483000000, revision: 2, heuristics: 0, passed: 19, total: 21 },
  ])
  assert.match(html, /自动跑的卷子/)
  assert.match(html, /21\/21/)
  assert.match(html, /19\/21/)
  assert.match(selfPageHtml(selfViewFrom(sample)), /还没跑过/)
})
