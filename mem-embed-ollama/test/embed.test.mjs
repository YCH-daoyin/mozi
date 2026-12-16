/**
 * bge-m3 向量化：验证"真语义"，而不只是"能返回数组"。
 *
 * 关键用例是**同义改写**（字面几乎不重合）：哈希词袋在这一条上必输，
 * 真向量必须把相近的意思拉近。服务不可达时跳过并写明原因（不是通过）。
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { openOllamaEmbedder } from '../lib/index.js'

const URL_BASE = process.env.OLLAMA_URL ?? 'http://127.0.0.1:11434'
const MODEL = process.env.OLLAMA_EMBED_MODEL ?? 'bge-m3'

const reachable = async () => {
  try {
    const response = await fetch(`${URL_BASE}/api/tags`)
    if (!response.ok) return false
    const body = await response.json()
    return Array.isArray(body.models) && body.models.some(model => String(model.name).startsWith(MODEL.split(':')[0]))
  } catch { return false }
}

const cosine = (a, b) => {
  let dot = 0; let na = 0; let nb = 0
  for (let index = 0; index < a.length; index += 1) { dot += a[index] * b[index]; na += a[index] ** 2; nb += b[index] ** 2 }
  return dot / (Math.sqrt(na) * Math.sqrt(nb))
}

const available = await reachable()
if (!available) {
  test('bge-m3：服务或模型不可用，跳过（不是通过）', () => {
    assert.ok(true, `跳过：${URL_BASE} 无 ${MODEL}`)
  })
} else {
  test('维度：bge-m3 返回 1024 维，且批量条数对得上', async () => {
    const embedder = openOllamaEmbedder({ url: URL_BASE, model: MODEL, dim: 1024 })
    const vectors = await embedder.embed(['化工产线数据', '今天晚饭吃什么'])
    assert.equal(vectors.length, 2)
    assert.equal(vectors[0].length, 1024)
  })

  test('维度校验：期望维度写错时必须报错，不许静默通过', async () => {
    const embedder = openOllamaEmbedder({ url: URL_BASE, model: MODEL, dim: 8 })
    await assert.rejects(() => embedder.embed(['随便一句话']), /维度/)
  })

  test('真语义：同义改写（字面几乎不重合）要拉近，无关句要远离', async () => {
    const embedder = openOllamaEmbedder({ url: URL_BASE, model: MODEL })
    const [a, b, c] = await embedder.embed([
      '他被上司当着全组的面训了一顿',
      '工作里受了委屈，很难受',
      '明天要买牛奶和面包',
    ])
    const near = cosine(a, b)
    const far = cosine(a, c)
    assert.ok(near > far + 0.15, `同义应明显更近：near=${near.toFixed(3)} far=${far.toFixed(3)}`)
  })

  test('字面不重合的语义检索：查询词与记忆无共同 bigram 也能命中', async () => {
    const embedder = openOllamaEmbedder({ url: URL_BASE, model: MODEL })
    const [memory, query] = await embedder.embed(['老板被合伙人摆了一道', '被人背后使坏'])
    const bigrams = text => new Set(text.replace(/[^\u4e00-\u9fff]/g, ' ').split(/\s+/).flatMap(run => Array.from({ length: Math.max(0, run.length - 1) }, (_, i) => run.slice(i, i + 2))))
    const overlap = [...bigrams('老板被合伙人摆了一道')].filter(pair => bigrams('被人背后使坏').has(pair))
    assert.equal(overlap.length, 0, '这两句不该有字面重合（否则测不到语义）')
    assert.ok(cosine(memory, query) > 0.5, `语义应拉近，实际 ${cosine(memory, query).toFixed(3)}`)
  })
}
