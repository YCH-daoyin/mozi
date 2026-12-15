/**
 * "这句话是谁跟她说的" —— 2026-11-23 23:15 加的地基。
 *
 * 不先有这一层，`heart`（她心里那个人）无处可挂，
 * 多用户时两个人的话会被记成一个人说的。
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const { OWNER_HANDLE, USER_ID, whoOf, appendTrace, readTraceBy, readTrace } = await import('../lib/companion-life.js')

test('whoOf：随机的 guest / 空 / owner / 老昵称都归到用户的 id', () => {
  /**
   * 2026-12-14 19:29 用户："哪里有什么老板？？？？……你得给我有一个固定的 user id,
   * 其他的都是昵称，假名。"
   *
   * 所以归一返回的是**固定 id**（不是名字）——名字可以有好几个，
   * 同一个 id 在黄蓉那里叫张三、王语嫣那里叫李四，都是同一个人。
   */
  assert.equal(whoOf(''), USER_ID)
  assert.equal(whoOf(undefined), USER_ID)
  assert.equal(whoOf('owner'), USER_ID)
  assert.equal(whoOf('guest-uxdu8p'), USER_ID)
  /** 老数据里那个名字（以前被当成"用户的名字"到处写）也归到同一个 id。 */
  assert.equal(whoOf(OWNER_HANDLE), USER_ID)
  /** 别的 user id 要原样用——那时候才分得开人。 */
  assert.equal(whoOf('u-2'), 'u-2')
})

test('跟人有关的痕迹自动带上 who，她自己的不挂', async () => {
  const root = await mkdtemp(join(tmpdir(), 'who-'))
  const now = Date.now()
  await appendTrace(root, '测', { at: now, kind: 'heard', summary: '她听到一句' })
  await appendTrace(root, '测', { at: now + 1, kind: 'speak', summary: '她回了一句' })
  await appendTrace(root, '测', { at: now + 2, kind: 'swallowed', summary: '她咽下半句' })
  /** 她自己的事：心跳、情绪、做梦——挂"跟谁"是错的。 */
  await appendTrace(root, '测', { at: now + 3, kind: 'body', summary: 'hr=58' })
  await appendTrace(root, '测', { at: now + 4, kind: 'emotion', summary: '情绪 p=0.2' })
  await appendTrace(root, '测', { at: now + 5, kind: 'dream', summary: '梦见桃花' })

  const rows = await readTrace(root, '测', 24, now + 10_000)
  const byKind = Object.fromEntries(rows.map(row => [row.kind, row.who]))
  assert.equal(byKind.heard, USER_ID)
  assert.equal(byKind.speak, USER_ID)
  assert.equal(byKind.swallowed, USER_ID)
  assert.equal(byKind.body, undefined)
  assert.equal(byKind.emotion, undefined)
  assert.equal(byKind.dream, undefined)
})

test('readTraceBy 只取那个人的', async () => {
  const root = await mkdtemp(join(tmpdir(), 'who-'))
  const now = Date.now()
  await appendTrace(root, '测', { at: now, kind: 'heard', summary: '主人说的' })
  /** 将来第二个人：显式传 who。 */
  await appendTrace(root, '测', { at: now + 1, kind: 'heard', summary: '别人说的', who: '张三' })

  /** 按 id 查，读到的也包含历史别名写下的旧行。 */
  const mine = await readTraceBy(root, '测', USER_ID, 24, now + 5_000)
  const his = await readTraceBy(root, '测', '张三', 24, now + 5_000)
  assert.deepEqual(mine.map(row => row.summary), ['主人说的'])
  assert.deepEqual(his.map(row => row.summary), ['别人说的'])
})
