/**
 * **Seedance：图生视频。**
 *
 * 跟出图（Seedream）不同，视频是**异步任务**：
 *
 * ```
 * POST /contents/generations/tasks   → { id }
 * GET  /contents/generations/tasks/{id}  → { status, content: { video_url } }
 * ```
 *
 * 所以这一层要**提交 + 轮询**，比出图多一层状态机。
 *
 * ## 一个必须写对的地方
 *
 * 视频生成慢（几十秒到几分钟），轮询要有**上限**和**退避**：
 * - 一开始 2 秒问一次（早期状态变得快）
 * - 后面拉长到 5 秒（后期基本在等渲染）
 * - 总超时 10 分钟——超过就报错，**不无限等**
 *
 * ## 已经验过的（2026-11-24 02:21，2.5 跑通一次）
 *
 * ```json
 * {
 *   "status": "succeeded",
 *   "content": { "video_url": "..." },
 *   "resolution": "720p", "ratio": "9:16", "duration": 10,
 *   "framespersecond": 24, "generate_audio": true, "draft": false,
 *   "usage": { "completion_tokens": 216900 }
 * }
 * ```
 *
 * 三条验证结果：
 * 1. **`content.video_url` 的读法是对的**
 * 2. **计费公式对上了**：10 × 720 × 1280 × 24 / 1024 = 216,000，实际 216,900（误差 0.4%）
 *    **720p 每秒约 21,600 tokens**
 * 3. **它默认带音频**（`generate_audio: true`）——但那是拟音，不是台词，
 *    所以这里默认关掉：**台词是演员说的，不该让视频模型自己编声音**
 *
 * @module ui-copilot/drama-backends/seedance
 */

import { mkdir, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { ARK_BASE } from './ark.js'
import type { GeneratorBackend, VideoDone, VideoSpec } from './types.js'

/** 默认视频模型。`2-0` 是主力，画质和稳定性折中。 */
export const SEEDANCE_MODEL = 'doubao-seedance-2-0-260128'

/** `seedanceBackend` 的选项。 */
export interface SeedanceOptions {
  readonly apiKey: string
  readonly baseUrl?: string
  readonly model?: string
  /** 总超时（毫秒），默认 10 分钟。**超过就报错，不无限等。** */
  readonly timeoutMs?: number
}

/** 方舟的任务返回。 */
interface TaskBody {
  readonly id?: string
  readonly status?: string
  readonly content?: { readonly video_url?: string }
  readonly usage?: { readonly total_tokens?: number }
  readonly error?: { readonly code?: string; readonly message?: string }
}

/** 一次提交的结果；失败会带着方舟原始错误码。 */
async function submit(options: {
  apiKey: string
  baseUrl: string
  model: string
  prompt: string
  firstFrame?: string | undefined
  seconds: number
  draft?: boolean | undefined
  audio?: boolean | undefined
}): Promise<string> {
  const content: unknown[] = [{ type: 'text', text: options.prompt }]
  if (options.firstFrame !== undefined) {
    /**
     * 首帧走 base64 data URI：**本地文件没有公网地址**。
     *
     * 视频模型对图片格式的要求跟出图不同（有的只收 jpg/png），
     * 这里只按扩展名猜，猜错会报参数错——**报错要原样带出去**。
     */
    const { readFile } = await import('node:fs/promises')
    const buffer = await readFile(options.firstFrame)
    const ext = /\.jpe?g$/i.test(options.firstFrame) ? 'jpeg' : 'png'
    content.push({
      type: 'image_url',
      image_url: { url: `data:image/${ext};base64,${buffer.toString('base64')}` },
      /** 这一张是首帧，不是参考图。 */
      role: 'first_frame',
    })
  }

  const response = await fetch(`${options.baseUrl}/contents/generations/tasks`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${options.apiKey}` },
    body: JSON.stringify({
      model: options.model,
      content,
      /** 时长。**方舟默认给 10 秒**（02:21 实测），所以要显式传。 */
      duration: Math.max(1, Math.round(options.seconds)),
      /**
       * **草稿模式**：先出 480p，看行了再对那一张出正式分辨率。
       *
       * 依据（官方计费页）：*"Seedance 2.5 样片（Draft）模式包含两步任务，
       * Step 1 生成 Draft 视频按 480p 计费；Step 2 基于 Draft 生成正式视频按目标分辨率计费"*。
       *
       * 我们用得上——本来就"一镜三候选挑一张"，**草稿挑完只对挑中的出正式版**。
       */
      draft: options.draft === true,
      /**
       * **不让它生成音频。**
       *
       * 它默认是 `true`（实测），但生成的是拟音/环境音，**不是台词**。
       * 台词由演员说、由 TTS 出，音轨我们自己对上——**两套声音混在一起就毁了。**
       */
      generate_audio: options.audio === true,
    }),
    signal: AbortSignal.timeout(120_000),
  })
  const body = await response.json() as TaskBody
  if (body.error !== undefined) {
    throw new Error(`Seedance 提交失败 ${body.error.code ?? '?'}：${body.error.message ?? ''}`)
  }
  if (typeof body.id !== 'string' || body.id === '') throw new Error('Seedance 没回任务 id')
  return body.id
}

/** 轮询到出片。 */
async function poll(options: {
  apiKey: string
  baseUrl: string
  id: string
  timeoutMs: number
}): Promise<{ url: string; tokens: number }> {
  const startedAt = Date.now()
  let wait = 2_000
  for (;;) {
    if (Date.now() - startedAt > options.timeoutMs) {
      throw new Error(`Seedance 超时（${Math.round(options.timeoutMs / 60_000)} 分钟）：${options.id}`)
    }
    await new Promise(done => setTimeout(done, wait))
    /** 早期状态变得快，后期基本在等渲染——退避到 5 秒就够。 */
    wait = Math.min(5_000, wait + 1_000)

    const response = await fetch(`${options.baseUrl}/contents/generations/tasks/${options.id}`, {
      headers: { authorization: `Bearer ${options.apiKey}` },
      signal: AbortSignal.timeout(60_000),
    })
    const body = await response.json() as TaskBody
    if (body.error !== undefined) {
      throw new Error(`Seedance 查询失败 ${body.error.code ?? '?'}：${body.error.message ?? ''}`)
    }
    const status = body.status ?? ''
    if (status === 'succeeded' || status === 'success') {
      const url = body.content?.video_url
      if (typeof url !== 'string' || url === '') throw new Error('Seedance 说成了，但没给 video_url')
      /** 用量从回包里读。**读不到就是 0，不编一个数**。 */
      const tokens = typeof body.usage?.total_tokens === 'number' ? body.usage.total_tokens : 0
      return { url, tokens }
    }
    if (status === 'failed' || status === 'cancelled') {
      throw new Error(`Seedance 任务${status}：${options.id}`)
    }
  }
}

/**
 * 一个只出视频的后端。
 *
 * `image()` / `speak()` 透传给调用方给的兜底实现——
 * **这一层只管"图变视频"这一件事**。
 *
 * @param options - 钥匙与模型。
 * @param fallback - 出图和配音暂时用谁（通常是 ark + demo）。
 */
export function seedanceBackend(
  options: SeedanceOptions,
  fallback: Pick<GeneratorBackend, 'image' | 'speak'>,
): GeneratorBackend {
  const baseUrl = options.baseUrl ?? ARK_BASE
  const model = options.model ?? SEEDANCE_MODEL
  const timeoutMs = options.timeoutMs ?? 10 * 60_000

  return {
    id: 'seedance',
    image: fallback.image,
    speak: fallback.speak,
    /** 打分不归它——那是 `visionScorer` 的事。 */
    async score() {
      return -1
    },
    async video(spec: VideoSpec): Promise<VideoDone> {
      const id = await submit({
        apiKey: options.apiKey,
        baseUrl,
        model,
        prompt: spec.prompt,
        firstFrame: spec.firstFrame,
        seconds: spec.seconds,
        draft: spec.draft,
      })
      const { url, tokens } = await poll({ apiKey: options.apiKey, baseUrl, id, timeoutMs })

      /** 下载要重试：图那一步踩过 DNS 抖动，视频文件更大更不能因为一次失败丢掉。 */
      let last: unknown = null
      for (let attempt = 1; attempt <= 3; attempt += 1) {
        try {
          const video = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) })
          if (!video.ok) throw new Error(`HTTP ${video.status}`)
          await mkdir(dirname(spec.out), { recursive: true })
          await writeFile(spec.out, Buffer.from(await video.arrayBuffer()))
          return { tokens }
        } catch (error) {
          last = error
          if (attempt < 3) await new Promise(done => setTimeout(done, 2_000 * attempt))
        }
      }
      throw new Error(`视频下不下来（试了 3 次）：${String(last).slice(0, 120)}`)
    },
  }
}
