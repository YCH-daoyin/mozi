/**
 * **她这把嗓子从哪儿来。**
 *
 * 这一组守的是"没配过音色也得能出声"：声音是锦上添花，
 * 一个坏 JSON、一个没配过的新人，都不该让她整轮说不出话。
 */
import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { DEFAULT_COMPANION_VOICES, companionVoiceOf, companionVoicePath } from '../lib/companion-tts.js'

const fresh = async () => {
  const root = await mkdtemp(join(tmpdir(), 'voice-profile-'))
  return { root, done: () => rm(root, { recursive: true, force: true }) }
}

test('没配过音色的人用默认那把嗓子——不能因为没配就变哑巴', async () => {
  const { root, done } = await fresh()
  try {
    const voice = await companionVoiceOf(root, '李师师')
    assert.deepEqual(voice, DEFAULT_COMPANION_VOICES['李师师'])
  } finally {
    await done()
  }
})

test('配过就用她自己的：voice.json 覆盖默认，缺的字段补默认值', async () => {
  const { root, done } = await fresh()
  try {
    await rm(join(root, '妲己'), { recursive: true, force: true })
    const { mkdir } = await import('node:fs/promises')
    await mkdir(join(root, '妲己'), { recursive: true })
    await writeFile(companionVoicePath(root, '妲己'), JSON.stringify({ voice: 'zh-CN-XiaoyiNeural', rate: '+12%' }), 'utf8')
    const voice = await companionVoiceOf(root, '妲己')
    assert.equal(voice.voice, 'zh-CN-XiaoyiNeural')
    assert.equal(voice.rate, '+12%')
    assert.equal(voice.pitch, '+0Hz', '没写的字段要给默认值，不能让下游拿到 undefined')
  } finally {
    await done()
  }
})

test('坏文件不许抛：读不出来就退回默认，她照样能说话', async () => {
  const { root, done } = await fresh()
  try {
    const { mkdir } = await import('node:fs/promises')
    await mkdir(join(root, '黄蓉'), { recursive: true })
    await writeFile(companionVoicePath(root, '黄蓉'), '{这不是 json', 'utf8')
    const voice = await companionVoiceOf(root, '黄蓉')
    assert.equal(voice.voice, DEFAULT_COMPANION_VOICES['黄蓉'].voice)
  } finally {
    await done()
  }
})

test('没登记过的人也有中性嗓子兜底——新人第一天就能出声', async () => {
  const { root, done } = await fresh()
  try {
    const voice = await companionVoiceOf(root, '某个新来的')
    assert.equal(typeof voice.voice, 'string')
    assert.notEqual(voice.voice, '')
  } finally {
    await done()
  }
})
