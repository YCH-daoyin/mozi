/**
 * 武功库：每一门都必须说清"什么时候用"，且要的手是真的。
 *
 * 这一组防的是"花架子"：只写口号不写用法的，等于没教。
 */
import assert from 'node:assert/strict'
import test from 'node:test'

import { PLATFORM_SKILLS, SKILLS, skillById, skillsPrompt } from '../lib/skills.js'

test('每门武功都有：何时用 / 怎么做 / 不该做什么', () => {
  for (const skill of SKILLS) {
    assert.ok(skill.when.length > 10, `${skill.id} 缺"什么时候用"`)
    assert.ok(skill.how.length > 20, `${skill.id} 缺"怎么做"`)
    assert.ok(skill.dont.length > 5, `${skill.id} 缺"不该做什么"`)
  }
})

/**
 * 平台不再提供"武功"：常识类的规矩降级进底线（limits.ts）。
 * 这里只验"导入的手艺"这一条路——空就是空，不假装有。
 */
test('平台不再给"武功"：那三门常识已经降级为底线', () => {
  assert.equal(PLATFORM_SKILLS.length, 0)
})

test('武功列表里一门常识都不剩（只可能有导入的手艺）', () => {
  for (const skill of SKILLS) {
    assert.notEqual(skill.id, 'intake-before-acting')
    assert.notEqual(skill.id, 'report-what-happened')
    assert.notEqual(skill.id, 'memory-before-answering')
  }
})

test('一门都没选就不占上下文', () => {
  assert.equal(skillsPrompt([]), '')
})

test('未知 id 不编一门出来', () => {
  assert.equal(skillById('not-a-skill'), undefined)
  assert.equal(skillsPrompt(['not-a-skill']), '')
})
