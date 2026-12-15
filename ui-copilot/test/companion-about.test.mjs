/**
 * **一句话，她自己定义。**
 *
 * 这一组守三条，每一条都是老板凌晨否掉一版设计换来的：
 *   一、**没有档位**——平台不许把关系归成"第几档"；
 *   二、**空着就空着**——她还没想明白，就不该有这句话；
 *   三、**原样放回**——她写的字，一个字不改地摆在她眼前。
 */
import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile, mkdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { ABOUT_MAX, aboutPrompt, readAbout, writeAbout } from '../lib/companion-about.js'

const withRoot = async () => {
  const root = await mkdtemp(join(tmpdir(), 'about-'))
  return { root, done: () => rm(root, { recursive: true, force: true }) }
}

test('A-01 空着就空着：没写过的那个人，提示词里一个字都没有', async () => {
  const { root, done } = await withRoot()
  try {
    assert.equal(await readAbout(root, '甲', 'owner'), '')
    assert.equal(aboutPrompt(''), '')
  } finally {
    await done()
  }
})

test('A-02 她写的原样放回，不带档位、不带"可以/不要"', async () => {
  const { root, done } = await withRoot()
  try {
    const line = '这人见过几回，说话客气，可我不觉得他真想听我说什么。'
    await writeAbout(root, '甲', 'owner', line, 1)
    const back = await readAbout(root, '甲', 'owner')
    assert.equal(back, line)
    const text = aboutPrompt(back)
    assert.ok(text.includes(line))
    assert.ok(!/档|可以|不要/.test(text), '平台不许把关系写成档位或动作清单')
  } finally {
    await done()
  }
})

test('A-03 空白不会擦掉旧句；太长会截断（怕她在提示词里写小作文）', async () => {
  const { root, done } = await withRoot()
  try {
    await writeAbout(root, '乙', 'owner', '还算能说话。', 1)
    await writeAbout(root, '乙', 'owner', '   ', 2)
    assert.equal(await readAbout(root, '乙', 'owner'), '还算能说话。')

    await writeAbout(root, '乙', 'owner', '字'.repeat(200), 3)
    assert.equal((await readAbout(root, '乙', 'owner')).length, ABOUT_MAX)
  } finally {
    await done()
  }
})

test('A-04 读坏了当没写过，不抛', async () => {
  const { root, done } = await withRoot()
  try {
    await mkdir(join(root, '丙', 'about'), { recursive: true })
    await writeFile(join(root, '丙', 'about', 'owner.json'), '{坏了', 'utf8')
    assert.equal(await readAbout(root, '丙', 'owner'), '')
  } finally {
    await done()
  }
})
