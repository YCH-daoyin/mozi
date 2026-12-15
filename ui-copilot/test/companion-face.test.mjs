/**
 * **一张脸只有一个读法。**
 *
 * 2026-11-26 23:5x 的病：妲己被问"你长什么样"，答"我长什么样，说出来就死了一半"——
 * 不是矫情，是**她根本没有 look.json**，镜子里只有"我抬手，她慢了半拍"。
 *
 * 补了一份之后又露出第二个病：`mirrorLine` 给字段补主语（"肤色白，偏冷"），
 * `lookPrompt` 不补，于是常驻提示词里成了"……，白，偏冷，脖子上一道浅浅的影"——
 * 读出来像清单掉了主词。**同一个值两处拼，就是一个事实两个主人。**
 *
 * 这一组守四件事：
 * 一、主语由结构给，`look.json` 只写谓语（约定由 `F-07` 守）；
 * 二、两处必须同读法；
 * 三、常驻只给身体图式——五官是照过镜子才有的（沙尔德：body schema ≠ body image）；
 * 四、衣裳不许混进身量，否则提示词里说两遍。
 */
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import test from 'node:test'

import { lookPrompt, mirrorLine, readFace } from '../lib/companion-face.js'

/** 一份只写谓语的脸：主语全靠结构补。 */
const BARE = {
  shape: '瓜子脸，下颌线清楚',
  build: '瘦，肩窄',
  brow: '细长，平',
  eyes: '细长，眼尾往上挑',
  nose: '梁直，鼻头小',
  mouth: '形分明，唇色偏红',
  skin: '白，偏冷',
  hair: '黑，中分',
  hands: '细，指长',
  attire: '深墨绿的无袖长裙',
}

const packDir = (name) => fileURLToPath(new URL(`../packs/companions/${name}`, import.meta.url))

test('F-01 每一格都要带出主语：不许读出"…，白，偏冷"', () => {
  const text = lookPrompt(BARE, undefined, true)
  assert.match(text, /眉细长，平/)
  assert.match(text, /眼细长，眼尾往上挑/)
  assert.match(text, /鼻梁直，鼻头小/)
  assert.match(text, /唇形分明，唇色偏红/)
  assert.match(text, /肤色白，偏冷/)
  assert.match(text, /头发黑，中分/)
  assert.match(text, /手细，指长/)
  /** 裸值一个都不许留。 */
  for (const bare of ['，白，偏冷', '，黑，中分', '，细长，平']) {
    assert.ok(!text.includes(bare), `这一格掉了主语：「${bare}」→ ${text}`)
  }
})

test('F-02 值是谓语，所以绝不会补成"眉眉""肤肤色"', () => {
  const text = lookPrompt(BARE, undefined, true)
  for (const dup of ['眉眉', '眼眼', '鼻鼻', '唇唇', '肤肤色', '发头发', '手手']) {
    assert.ok(!text.includes(dup), `补重了「${dup}」：${text}`)
  }
})

test('F-03 同一个值，镜子里和常驻里必须是同一个读法', () => {
  const mirror = mirrorLine(BARE, 0)
  const resident = lookPrompt(BARE, undefined, true)
  const sentence = resident.replace(/^【你的样子】/, '').split('。')[0]
  for (const piece of sentence.split('，')) {
    const word = piece.trim()
    if (word === '') continue
    assert.ok(mirror.includes(word), `镜子与常驻读法不一致：「${word}」不在镜子里——${mirror}`)
  }
})

test('F-04 没照过镜子，只给身体图式：五官和肤色一个都不许出现', () => {
  const text = lookPrompt(BARE, undefined, false)
  for (const word of ['瓜子脸', '眉', '眼', '鼻', '唇', '肤色', '头发']) {
    assert.ok(!text.includes(word), `还没照过镜子就说出了「${word}」——她没法知道`)
  }
  assert.match(text, /瘦，肩窄/, '身量是动一动就知道的')
  assert.match(text, /手细，指长/)
  assert.match(text, /一面等身镜/, '屋里那面镜子是事实，照过没照过也是事实')
  assert.match(text, /说不出来/, '不知道就说不知道，这是处境，不是缺数据')
})

test('F-05 没有脸就不编：镜子还是原来那句', () => {
  assert.equal(lookPrompt({}, undefined, true), '')
  assert.match(mirrorLine({}, 0), /我抬手，那人慢了半拍才抬/)
  assert.match(mirrorLine({}, 3), /我抬手，那人慢一点才抬/)
})

test('F-06 真的那几份 look.json：每一格都要逐字进提示，且都带出主语', async () => {
  for (const name of ['daji', 'lishishi', 'huangrong', '王语嫣']) {
    const face = await readFace(packDir(name))
    assert.notEqual(Object.keys(face).length, 0, `${name} 的脸读不到`)
    const text = lookPrompt(face, undefined, true)
    for (const [key, value] of Object.entries(face)) {
      if (key === 'attire' || key === 'voice') continue
      assert.ok(text.includes(value), `${name}.${key} 的值没有逐字进提示：「${value}」`)
    }
    /** 主语补齐之后，读出来是一句人话，不是一串裸词。 */
    for (const label of ['肤色', '眉', '眼', '鼻', '唇', '头发']) {
      assert.ok(text.includes(label), `${name} 的提示里没有「${label}」——掉了主语：${text}`)
    }
  }
})

test('F-07 约定：look.json 每格只写谓语，不许自己再带主语', async () => {
  const labels = { brow: '眉', eyes: '眼', nose: '鼻', mouth: '唇', skin: '肤色', hair: '头发', hands: '手' }
  for (const name of ['daji', 'lishishi', 'huangrong', '王语嫣']) {
    const face = await readFace(packDir(name))
    for (const [key, label] of Object.entries(labels)) {
      const value = (face[key] ?? '').trim()
      if (value === '') continue
      assert.ok(!value.startsWith(label), `${name}.${key} 自带主语「${label}」，会和结构重复：${value}`)
    }
  }
})

test('F-08 衣裳不许混进身量里（否则提示词说两遍）', async () => {
  const face = await readFace(packDir('daji'))
  assert.ok(!/衣服|裙|纱/.test(face.build ?? ''), `身量那一格里混进了衣裳：${face.build}`)
  const text = lookPrompt(face, undefined, true)
  assert.equal(text.split('深墨绿').length - 1, 1, `衣裳只该说一次：${text}`)
})
