/**
 * **本事：试过 → 练过 → 会了，且不是谁都能"会"。**
 *
 * 这一组守四条：
 *   一、**次数由底子算**（王语嫣认知类两次就会）；
 *   二、**永远学不会的要真的挡住**（她手上功夫 0.15，练到手也算不上"会"）；
 *   三、**内化后压成一句**，最多五条——多了她就开始念手册；
 *   四、**每一次都有出处**（哪几次试出来的），否则就是我们塞给她的。
 */
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { MASTERED_LIMIT, noteTry, readSkills, skillsPrompt } from '../lib/companion-skill.js'

const WANG = {
  temperament: { openness: 0.8, conscientiousness: 0.7, extraversion: 0.3, agreeableness: 0.5, neuroticism: 0.6, honesty: 0.9 },
  ability: { wit: 0.85, handiness: 0.15, empathy: 0.85 },
}

const withRoot = async () => {
  const root = await mkdtemp(join(tmpdir(), 'skill-'))
  return { root, done: () => rm(root, { recursive: true, force: true }) }
}

test('K-01 第一次只是"试过"，不进提示词的"会"', async () => {
  const { root, done } = await withRoot()
  try {
    const { skill } = await noteTry(root, '甲', { id: 'examine:brick', name: '开那块砖', kind: 'cognitive', ok: true, at: 1 }, WANG)
    assert.equal(skill.level, 'tried')
    const prompt = skillsPrompt(await readSkills(root, '甲'))
    assert.ok(!prompt.includes('你已经会的'), '试一次就写"你会"，那是假的')
  } finally {
    await done()
  }
})

test('K-02 王语嫣认知类两次就会（wit 0.85 → 成本 2）', async () => {
  const { root, done } = await withRoot()
  try {
    await noteTry(root, '乙', { id: 'examine:brick', name: '开那块砖', kind: 'cognitive', ok: true, at: 1 }, WANG)
    const second = await noteTry(root, '乙', { id: 'examine:brick', name: '开那块砖', kind: 'cognitive', ok: true, at: 2 }, WANG)
    assert.equal(second.skill.level, 'mastered')
    assert.equal(second.justMastered, true)
    const prompt = skillsPrompt(await readSkills(root, '乙'))
    assert.match(prompt, /你已经会的/)
    assert.match(prompt, /开那块砖/)
  } finally {
    await done()
  }
})

test('K-03 手上功夫 0.15：练一辈子也成不了"会"', async () => {
  const { root, done } = await withRoot()
  try {
    let mastered = false
    for (let at = 1; at <= 12; at += 1) {
      const result = await noteTry(root, '丙', { id: 'steady:tea', name: '端稳一盏茶', kind: 'manual', ok: true, at }, WANG)
      mastered = mastered || result.justMastered
    }
    assert.equal(mastered, false, '她被写成"会端茶"就不是王语嫣了')
    const prompt = skillsPrompt(await readSkills(root, '丙'))
    assert.match(prompt, /你在学的/)
    assert.ok(!prompt.includes('你已经会的'))
  } finally {
    await done()
  }
})

test('K-04 失败也算试过，但不算"会"——而且失败会留着', async () => {
  const { root, done } = await withRoot()
  try {
    for (let at = 1; at <= 4; at += 1) {
      await noteTry(root, '丁', { id: 'examine:brick', name: '开那块砖', kind: 'cognitive', ok: false, at }, WANG)
    }
    const [skill] = await readSkills(root, '丁')
    assert.equal(skill.tries, 4)
    assert.equal(skill.wins, 0)
    assert.equal(skill.level, 'tried')
  } finally {
    await done()
  }
})

test('K-05 最多五条"会"——多了就成操作手册了', async () => {
  const { root, done } = await withRoot()
  try {
    for (let index = 0; index < 8; index += 1) {
      for (let at = 1; at <= 2; at += 1) {
        await noteTry(root, '戊', { id: `skill:${index}`, name: `本事${index}`, kind: 'cognitive', ok: true, at: index * 10 + at }, WANG)
      }
    }
    const prompt = skillsPrompt(await readSkills(root, '戊'))
    const count = prompt.split('\n').filter(line => line.startsWith('- ')).length
    assert.ok(count <= MASTERED_LIMIT + 3, `条目太多（${count}）——她会开始念手册`)
  } finally {
    await done()
  }
})

test('K-06 每次都有出处：哪几次试出来的', async () => {
  const { root, done } = await withRoot()
  try {
    await noteTry(root, '己', { id: 'examine:brick', name: '开那块砖', kind: 'cognitive', ok: true, at: 111 }, WANG)
    await noteTry(root, '己', { id: 'examine:brick', name: '开那块砖', kind: 'cognitive', ok: true, at: 222 }, WANG)
    const [skill] = await readSkills(root, '己')
    assert.deepEqual([...skill.from], ['111', '222'])
  } finally {
    await done()
  }
})
