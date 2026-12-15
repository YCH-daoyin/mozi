/**
 * 她留在世界上的东西。
 *
 * 老板 19:46："和世界模型的入口只是一个被动的感受吗？没有改造世界的入口吗？"
 *
 * 这组测试守三层里的前两层：
 * ① 持久痕迹：留的东西一直在，不会自己消失
 * ② 他者可见：桌上抬手就看得见（但内容要拿起纸来读）
 */
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { leaveNote, objectsLine, readObjects } from '../lib/companion-objects.js'

const NOW = new Date('2026-11-25T19:50:00+08:00').getTime()

const fresh = async () => {
  const root = await mkdtemp(join(tmpdir(), 'obj-'))
  return { root, done: () => rm(root, { recursive: true, force: true }) }
}

test('留一张字条：它会一直在那儿', async () => {
  const { root, done } = await fresh()
  try {
    const result = await leaveNote(root, { by: '王语嫣', place: 'room', text: '水缸里的水是凉的。', at: NOW })
    assert.equal(result.ok, true)
    const rows = await readObjects(root)
    assert.equal(rows.length, 1)
    assert.equal(rows[0].text, '水缸里的水是凉的。')
    assert.equal(rows[0].by, '王语嫣')
  } finally {
    await done()
  }
})

test('空话留不下（没写就是没写）', async () => {
  const { root, done } = await fresh()
  try {
    const result = await leaveNote(root, { by: '王语嫣', place: 'room', text: '   ', at: NOW })
    assert.equal(result.ok, false)
    assert.equal((await readObjects(root)).length, 0)
  } finally {
    await done()
  }
})

test('不许在同一处反复堆：六小时内同一个人只一张', async () => {
  const { root, done } = await fresh()
  try {
    await leaveNote(root, { by: '王语嫣', place: 'room', text: '第一张', at: NOW })
    const second = await leaveNote(root, { by: '王语嫣', place: 'room', text: '第二张', at: NOW + 60_000 })
    assert.equal(second.ok, false)
    assert.equal((await readObjects(root)).length, 1)
  } finally {
    await done()
  }
})

test('过了六小时可以再留一张', async () => {
  const { root, done } = await fresh()
  try {
    await leaveNote(root, { by: '王语嫣', place: 'room', text: '第一张', at: NOW })
    const later = await leaveNote(root, { by: '王语嫣', place: 'room', text: '第二张', at: NOW + 7 * 3600_000 })
    assert.equal(later.ok, true)
    assert.equal((await readObjects(root)).length, 2)
  } finally {
    await done()
  }
})

test('桌上只报形态，不报内容（读得自己拿起纸来）', async () => {
  const { root, done } = await fresh()
  try {
    await leaveNote(root, { by: '王语嫣', place: 'room', text: '今天想把窗纸糊上。', at: NOW })
    const line = await objectsLine(root, 'room', NOW + 60_000)
    assert.match(line, /桌上/)
    assert.match(line, /一张纸/)
    assert.doesNotMatch(line, /糊上/, '内容不该直接出现在"抬眼看见"里')
  } finally {
    await done()
  }
})

test('纸会旧：七天以后字糊了（她很久没回来，外面看得见）', async () => {
  const { root, done } = await fresh()
  try {
    await leaveNote(root, { by: '王语嫣', place: 'room', text: '等着。', at: NOW })
    const fresh7 = await objectsLine(root, 'room', NOW + 8 * 86_400_000)
    assert.match(fresh7, /糊|脆/)
  } finally {
    await done()
  }
})

test('别处的纸不在这儿：桌上只算这个房间', async () => {
  const { root, done } = await fresh()
  try {
    await leaveNote(root, { by: '王语嫣', place: 'teahouse', text: '给掌柜的留个话', at: NOW })
    assert.equal(await objectsLine(root, 'room', NOW), '')
  } finally {
    await done()
  }
})
