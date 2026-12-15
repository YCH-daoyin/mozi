/**
 * 状态进库：整块换、原子、能查曲线。
 *
 * 以前 life.json / body.json 是"写临时文件再改名"——不会写断，但没有事务，
 * 也没法回答"她这一周情绪怎么走的"。这里锁三件事：
 * 写进去能读回来、重复写是替换不是追加、每个状态点都落成一条采样。
 */
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { EMPTY_LIFE, readLife, writeLife } from '../lib/companion-life.js'
import { emptyBody, readBody, writeBody } from '../lib/companion-body.js'
import { emotionCurve, stateDb } from '../lib/companion-store.js'
import { stateStoreFile } from '../lib/companion-life.js'

const NOW = 1_800_000_000_000

test('里子写一次读回来还是那一份（含关系、情绪、模式）', async () => {
  const root = await mkdtemp(join(tmpdir(), 'st-'))
  const base = EMPTY_LIFE('probe', NOW)
  const life = {
    ...base,
    emotion: { now: { pleasure: 0.4, arousal: 0.2, dominance: 0.1 }, mood: base.emotion.mood },
    patterns: [{ when: '被归类', then: '笑着记着', at: NOW, cited: [1, 2] }],
  }
  await writeLife(root, life)
  const back = await readLife(root, 'probe', NOW)
  assert.equal(back.emotion.now.pleasure, 0.4)
  assert.equal(back.patterns.length, 1)
  assert.equal(back.patterns[0].when, '被归类')
  await rm(root, { recursive: true, force: true })
})

test('重复写是替换，不是追加（一行一个实体）', async () => {
  const root = await mkdtemp(join(tmpdir(), 'st-'))
  const base = EMPTY_LIFE('probe', NOW)
  await writeLife(root, { ...base, patience: 0.3 })
  await writeLife(root, { ...base, patience: 0.9 })
  const back = await readLife(root, 'probe', NOW)
  assert.equal(back.patience, 0.9, '后写的要盖掉先写的')
  const db = stateDb(stateStoreFile(root, 'probe'))
  const rows = db.prepare('SELECT COUNT(*) AS n FROM life_state WHERE entity = ?').get('probe')
  assert.equal(rows.n, 1, '库里只能有一行')
  await rm(root, { recursive: true, force: true })
})

test('身体也能整块存取（激素、位置、衣着都不能丢）', async () => {
  const root = await mkdtemp(join(tmpdir(), 'st-'))
  const body = emptyBody('probe', NOW)
  await writeBody(root, {
    ...body,
    hormones: { ...body.hormones, cortisol: 0.77 },
    pose: { ...body.pose, handsAt: 'neck', distance: 0.25 },
    clothing: { ...body.clothing, buttonsClosed: 3 },
  })
  const back = await readBody(root, 'probe', NOW)
  assert.equal(back.hormones.cortisol, 0.77)
  assert.equal(back.pose.handsAt, 'neck')
  assert.equal(back.clothing.buttonsClosed, 3)
  await rm(root, { recursive: true, force: true })
})

test('每次写状态都落一个情绪采样点，曲线才画得出来', async () => {
  const root = await mkdtemp(join(tmpdir(), 'st-'))
  const base = EMPTY_LIFE('probe', NOW)
  await writeLife(root, { ...base, updatedAt: NOW })
  await writeLife(root, {
    ...base,
    updatedAt: NOW + 60_000,
    emotion: { now: { pleasure: -0.6, arousal: 0.3, dominance: -0.2 }, mood: base.emotion.mood },
  })
  const db = stateDb(stateStoreFile(root, 'probe'))
  const curve = emotionCurve(db, 'probe', NOW - 1, NOW + 120_000)
  assert.equal(curve.length, 2, '两个状态点')
  assert.equal(curve[1].pleasure, -0.6)
  assert.ok(curve[1].at > curve[0].at, '按时间正序')
  await rm(root, { recursive: true, force: true })
})
