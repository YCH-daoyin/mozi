/**
 * 向量化适配器：Ollama 上的 **bge-m3**（1024 维，多语种）。
 *
 * 为什么必须是真模型：哈希词袋只能算"字面像"，同义改写的句子（"很难过" vs "心情不好"）
 * 一个字都不重合就查不到。真向量才谈得上语义召回。
 *
 * @module @mozhi/mem-embed-ollama
 */

/** 连接与模型参数。 */
export interface OllamaEmbedOptions {
  /** 例如 `http://127.0.0.1:11434` */
  readonly url: string
  /** 默认 `bge-m3`。 */
  readonly model?: string
  /** 单次请求超时（毫秒），默认 30s。 */
  readonly timeoutMs?: number
  /** 期望维度；给了就在返回后校验，不匹配直接抛错（不许静默用错维度）。 */
  readonly dim?: number
}

/** 向量化端口（召回层只依赖它）。 */
export interface Embedder {
  readonly dim: number | undefined
  embed(texts: readonly string[]): Promise<Float32Array[]>
}

/**
 * 建一个 Ollama 向量化器。
 * @param options - 连接与模型参数。
 * @returns 实现 `Embedder` 的适配器。
 */
export function openOllamaEmbedder(options: OllamaEmbedOptions): Embedder {
  const base = options.url.replace(/\/$/, '')
  const model = options.model ?? 'bge-m3'
  const timeoutMs = options.timeoutMs ?? 30_000

  return {
    dim: options.dim,
    async embed(texts) {
      if (texts.length === 0) return []
      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(), timeoutMs)
      try {
        const response = await fetch(`${base}/api/embed`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ model, input: [...texts] }),
          signal: controller.signal,
        })
        if (!response.ok) {
          throw new Error(`ollama embed → ${response.status}: ${(await response.text()).slice(0, 200)}`)
        }
        const body = await response.json() as { embeddings?: number[][] }
        const rows = body.embeddings
        if (!Array.isArray(rows) || rows.length !== texts.length) {
          throw new Error(`ollama embed: 期望 ${texts.length} 条向量，实际 ${rows?.length ?? 0}`)
        }
        const vectors = rows.map(row => Float32Array.from(row))
        if (options.dim !== undefined) {
          const actual = vectors[0]?.length ?? 0
          if (actual !== options.dim) throw new Error(`ollama embed: 维度 ${actual} 与期望 ${options.dim} 不符`)
        }
        return vectors
      } finally {
        clearTimeout(timer)
      }
    },
  }
}
