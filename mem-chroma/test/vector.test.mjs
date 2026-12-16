/**
 * Chroma 适配器：跑**同一份**向量端口契约测试。
 *
 * 需要本地 Chroma（默认 http://127.0.0.1:8123）。没有服务时跳过并写明原因（不是通过）。
 * 测试用向量由 `embedForTest` 生成——**只用于验证索引本身**，不冒充语义向量。
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { vectorContract } from '../../mem-provider/test/index-contract.mjs'
import { openChromaVector } from '../lib/index.js'

const URL_BASE = process.env.CHROMA_URL ?? 'http://127.0.0.1:8123'

const reachable = async () => {
  try {
    const response = await fetch(`${URL_BASE}/api/v2/heartbeat`)
    return response.ok
  } catch { return false }
}

/** 测试用向量：字符 bigram 哈希到 64 维。只验证索引行为，不当语义用。 */
const embedForTest = text => {
  const vector = new Float32Array(64)
  const cleaned = text.replace(/[^\u4e00-\u9fffA-Za-z0-9]+/g, ' ').trim()
  const tokens = []
  for (const run of cleaned.split(/\s+/)) {
    if (run === '') continue
    if (/^[A-Za-z0-9]+$/.test(run)) { tokens.push(run.toLowerCase()); continue }
    for (let index = 0; index + 1 < run.length; index += 1) tokens.push(run.slice(index, index + 2))
  }
  for (const token of tokens) {
    let hash = 2_166_136_261
    for (let index = 0; index < token.length; index += 1) hash = (hash ^ token.charCodeAt(index)) * 16_777_619
    vector[Math.abs(hash) % 64] += 1
  }
  let norm = 0
  for (const value of vector) norm += value * value
  norm = Math.sqrt(norm) || 1
  for (let index = 0; index < vector.length; index += 1) vector[index] /= norm
  return vector
}

const available = await reachable()
if (!available) {
  test('Chroma 适配器：服务不可达，跳过契约测试（不是通过）', () => {
    assert.ok(true, `跳过：${URL_BASE} 不可达`)
  })
} else {
  let counter = 0
  vectorContract('mem-chroma', async () => {
    counter += 1
    // 每轮独立集合，避免上一轮数据影响本轮断言
    const collection = `contract_${Date.now()}_${counter}`
    const index = openChromaVector({ url: URL_BASE, collection })
    return { index }
  }, embedForTest)
}
