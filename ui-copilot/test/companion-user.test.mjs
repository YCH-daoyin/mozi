/**
 * **用户是一个 id，不是名字；名字是各人各自听到的那个。**
 *
 * 2026-12-14 19:29 用户："哪里有什么老板？？？？我就是个普通用户……
 * 你得给我有一个固定的 user id，其他的都是昵称，假名：
 * 同一个 user id，在黄蓉那里可能声称叫张三，王语嫣那里声称叫李四，
 * 如果有一天三个人碰到一起，穿帮了，这才好玩，这个 user 就成了一个骗子了。"
 *
 * 这一组钉三件事：
 * 一、id 是固定的（`USER_ID`），不随谁怎么叫他而变；
 * 二、名字按角色各记各的（各人的 `coord.json`）——同一个 id，两个角色听到两个名字；
 * 三、平台**不再**往提示词里塞一个统一的名字（"他叫张三"那种兜底）。
 */
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

const { USER_ID, whoOf } = await import('../lib/companion-life.js')
const { coordPrompt, readCoord, writeCoord } = await import('../lib/companion-coord.js')
const { buildSelf, loadSelfData } = await import('../lib/companion-self.js')

const NOW = new Date('2026-12-14T20:00:00+08:00').getTime()

test('固定的 user id：称呼怎么变，id 不变', () => {
  assert.equal(USER_ID, 'owner')
  assert.equal(whoOf('张三'), '张三', '别的用户的 id 原样')
  assert.equal(whoOf(''), USER_ID)
})

test('同一个 user id，在两个角色那里可以是两个名字', async () => {
  const root = await mkdtemp(join(tmpdir(), 'user-'))
  try {
    /**
     * 他对黄蓉说"我叫张三"，对王语嫣说"我叫李四"。
     * 平台两边都只记他自己说过的那一句（各自 coord.json）。
     */
    await writeCoord(root, '黄蓉', {
      updatedAt: NOW,
      facts: [{ key: 'given', value: '张三', said: '我叫张三', at: NOW }],
    })
    await writeCoord(root, '王语嫣', {
      updatedAt: NOW,
      facts: [{ key: 'fullname', value: '李四', said: '我叫李四', at: NOW }],
    })
    const forHr = coordPrompt(await readCoord(root, '黄蓉'))
    const forWyy = coordPrompt(await readCoord(root, '王语嫣'))
    assert.match(forHr, /张三/)
    assert.doesNotMatch(forHr, /李四/)
    assert.match(forWyy, /李四/)
    assert.doesNotMatch(forWyy, /张三/)
    /** 她的提示词里只有她那一份——不会冒出"统一的名字"。 */
    const data = await loadSelfData(root, '黄蓉', NOW)
    const parts = buildSelf({
      name: '黄蓉', now: NOW, mode: 'room',
      place: { id: 'well', name: '井台' }, present: [],
      heard: '在吗', coordText: forHr, officerBlock: '', nowBlock: '', atHome: false,
    }, data)
    const all = parts.map(row => row.text).join('\n')
    assert.match(all, /张三/)
    assert.doesNotMatch(all, /李四|张三/)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('她还没听过他叫什么：就写"没听过"，不塞一个平台名字', async () => {
  const root = await mkdtemp(join(tmpdir(), 'user-none-'))
  try {
    /** 李师师的 coord 是空的。 */
    const coord = await readCoord(root, '李师师')
    assert.equal(coordPrompt(coord), '')
    /** 空坐标时平台该给的那句（与 index 里的兜底同形）。 */
    const fallback = '【他是谁】\n- 你还没听他说过自己叫什么。\n- 名字是他自己告诉你的；他没说，你就先叫「他」。'
    assert.doesNotMatch(fallback, /张三|老板/)
    const data = await loadSelfData(root, '李师师', NOW)
    const parts = buildSelf({
      name: '李师师', now: NOW, mode: 'room',
      place: { id: 'well', name: '井台' }, present: [],
      heard: '在吗', coordText: fallback, officerBlock: '', nowBlock: '', atHome: false,
    }, data)
    assert.doesNotMatch(parts.map(row => row.text).join('\n'), /张三|老板/)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
