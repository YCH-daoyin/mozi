/**
 * 剧组的骨架测试。
 *
 * 测的不是"生成得好不好看"（那没法用断言测），
 * 测的是**下游能不能照它干活**：镜号会不会串、角色在不在名单里、
 * 一镜是不是太长、还缺哪些定妆图。
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'

const { checkShots, totalSeconds, missingAssets, SHOT_SIZES } = await import('../lib/drama.js')

/** 一份最小的、合规的演员表。 */
const cast = [
  { role: '阿箬', actor: '阿箬', note: '药铺的姑娘', look: '青布衫，手上有药渍' },
  { role: '病人', actor: '', note: '还没选演员', look: '四十上下，咳' },
]

/** 一个合规的镜头。 */
const goodShot = {
  id: 's01-01',
  scene: 's01',
  cast: ['阿箬'],
  size: 'medium',
  motion: '固定',
  dur: 4,
  action: '她把药碾子放下，去掩窗',
}

test('景别只有这五档——多了没人记得住', () => {
  assert.deepEqual([...SHOT_SIZES], ['extreme-wide', 'wide', 'medium', 'close', 'extreme-close'])
})

test('合规的镜头表不报错', () => {
  assert.deepEqual(checkShots([goodShot], cast), [])
})

test('画面里有不在演员表的人 → 美术不知道该出谁的定妆图', () => {
  const issues = checkShots([{ ...goodShot, cast: ['阿箬', '路人甲'] }], cast)
  assert.ok(issues.some(row => row.includes('路人甲') && row.includes('不在演员表里')))
})

test('镜号重复 → 引用会串', () => {
  const issues = checkShots([goodShot, { ...goodShot, action: '另一件事' }], cast)
  assert.ok(issues.some(row => row.includes('镜号重复')))
})

test('一镜超过 6 秒 → 图生视频一段装不下，要拆', () => {
  const issues = checkShots([{ ...goodShot, dur: 9 }], cast)
  assert.ok(issues.some(row => row.includes('太长')))
})

test('没写画面里发生什么 → 视频组不知道拍什么', () => {
  const issues = checkShots([{ ...goodShot, action: '  ' }], cast)
  assert.ok(issues.some(row => row.includes('没写画面里发生什么')))
})

test('台词的人不在画面里 → 配音不知道谁念', () => {
  const issues = checkShots([{ ...goodShot, line: { who: '病人', text: '没事' } }], cast)
  assert.ok(issues.some(row => row.includes('台词') && row.includes('不在画面里')))
})

test('总时长是加起来的——先看数，再决定拍多长', () => {
  assert.equal(totalSeconds([goodShot, { ...goodShot, id: 's01-02', dur: 3 }]), 7)
  assert.equal(totalSeconds([]), 0)
})

test('缺的定妆图能数出来——美术的验收标准不是"我说做完了"', () => {
  const missing = missingAssets([goodShot], cast, [])
  assert.deepEqual(missing, ['characters/阿箬/front.png'])
  /** 已经有就不缺。 */
  assert.deepEqual(missingAssets([goodShot], cast, ['characters/阿箬/front.png']), [])
  /** **没选演员的角色，报的是"还没选演员"，不是"缺定妆图"。** */
  const withPatient = [{ ...goodShot, id: 's01-02', cast: ['病人'] }]
  const needs = missingAssets(withPatient, cast, [])
  assert.ok(needs.some(row => row.includes('还没选演员') && row.includes('病人')))
  assert.ok(!needs.some(row => row.includes('characters/病人')))
  /** 没上镜的角色不该被要定妆图（省一笔钱）。 */
  assert.deepEqual(missingAssets([goodShot], cast, ['characters/阿箬/front.png']).length, 0)
})
