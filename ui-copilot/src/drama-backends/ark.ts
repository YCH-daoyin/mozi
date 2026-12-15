/**
 * **火山方舟（字节）：真出图的那个后端。**
 *
 * 为什么选它（2026-11-23 查证，不是拍脑袋）：
 *
 * 1. **多图参考 2–10 张**——我们的"串行传观测"要把上一镜实际的帧喂给下一镜，
 *    别家大多只收 1 张。
 * 2. **图和视频同一家同一个 key**——这个账号下有 7 个 Seedance 视频模型，
 *    以后接视频不用再注册一次。
 * 3. 单图生图（定妆图 → 这一镜）正好对上工序。
 *
 * 模型 ID 是查 `GET /api/v3/models` 拿的，**不是猜的**：
 * 我一开始猜 `doubao-seedream-5-0-pro-250428`（自己编的日期），报 NotFound；
 * 真 ID 是 `doubao-seedream-5-0-pro-260628`。
 *
 * **以后不猜 ID，先拿列表。**
 *
 * @module ui-copilot/drama-backends/ark
 */

import { execFile } from 'node:child_process'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { promisify } from 'node:util'
import type { GeneratorBackend, ImageSpec } from './types.js'

const run = promisify(execFile)

/** 方舟的默认端点（北京区）。 */
export const ARK_BASE = 'https://ark.cn-beijing.volces.com/api/v3'

/** 默认模型。**查过 `/models` 才写的这个 ID。** */
export const ARK_IMAGE_MODEL = 'doubao-seedream-5-0-pro-260628'

/** `arkBackend` 的选项。 */
export interface ArkOptions {
  readonly apiKey: string
  readonly baseUrl?: string
  readonly model?: string
  /** 视频模型；空就是没有，退回静帧视频。 */
  readonly videoModel?: string | undefined
  /** 出图是异步的，默认等 240 秒。 */
  readonly timeoutMs?: number
}

/** 方舟返回的一段。 */
interface ArkImageResponse {
  readonly data?: readonly { readonly url?: string; readonly b64_json?: string }[]
  readonly usage?: { readonly generated_images?: number }
  readonly error?: { readonly code?: string; readonly message?: string }
}

/**
 * 从方舟要一张图，落到 `out`。
 *
 * 为什么要下载而不是存 URL：**URL 会过期**（通常 24 小时），
 * 而我们的定妆图要全片复用、还要进账本被反复引用。
 * 存不住的地址等于没存。
 */
async function generate(options: {
  readonly apiKey: string
  readonly baseUrl: string
  readonly model: string
  readonly prompt: string
  /** 参考图（定妆图）的绝对路径。给了就是"图生图"。 */
  readonly reference?: string | undefined
  readonly out: string
  readonly timeoutMs: number
}): Promise<void> {
  const body: Record<string, unknown> = {
    model: options.model,
    prompt: options.prompt,
    /** 竖幅：短剧走手机。方舟按总像素算，1024×1536 在允许区间内。 */
    size: '1024x1536',
    response_format: 'url',
    watermark: false,
  }
  if (options.reference !== undefined) {
    /**
     * **参考图走 base64，不走 URL。**
     *
     * 本地文件没有公网地址；方舟虽然收 data URI，但要求格式小写
     * （文档原话：`data:image/<图片格式>;base64,<...>`，`<图片格式>` 需小写）。
     */
    try {
      const buffer = await readFile(options.reference)
      const ext = /\.jpe?g$/i.test(options.reference) ? 'jpeg' : 'png'
      body.image = `data:image/${ext};base64,${buffer.toString('base64')}`
    } catch {
      /** 参考图读不到就退成纯文生图——**不编一张假参考蒙混过去**。 */
    }
  }

  const response = await fetch(`${options.baseUrl}/images/generations`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${options.apiKey}` },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(options.timeoutMs),
  })
  const parsed = await response.json() as ArkImageResponse
  if (parsed.error !== undefined) {
    /**
     * 错误要原样带出来。
     *
     * 踩过（2026-11-23 20:12）：`SetLimitExceeded`（安全体验模式的限额）和
     * `ModelNotOpen`（没开通）长得都像"出图失败"，但处理方式完全不同——
     * 一个去控制台关限额，一个去控制台开通。吞掉 code 就没法查。
     */
    throw new Error(`方舟出图失败 ${parsed.error.code ?? '?'}：${parsed.error.message ?? ''}`)
  }
  const first = parsed.data?.[0]
  if (first === undefined) throw new Error('方舟没回图')

  await mkdir(dirname(options.out), { recursive: true })
  if (typeof first.b64_json === 'string') {
    await writeFile(options.out, Buffer.from(first.b64_json, 'base64'))
    return
  }
  if (typeof first.url !== 'string') throw new Error('方舟回了个既没 url 也没 b64 的东西')
  /**
   * **下载要重试。**
   *
   * 2026-11-24 02:01 踩到：图已经生成好了（第一张还打了 0.93 分），
   * 下载时 `getaddrinfo ENOTFOUND ark-acg-cn-beijing.tos-cn-beijing.volces.com`——
   * 网络抖了一下，**整批跑就断在这一张上**，前面的分全白打。
   *
   * 图在对方服务器上已经出好了，重试就能拿到。**不要因为一次抖动丢掉已经付过钱的图。**
   */
  let last: unknown = null
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    try {
      const image = await fetch(first.url, { signal: AbortSignal.timeout(options.timeoutMs) })
      if (!image.ok) throw new Error(`HTTP ${image.status}`)
      await writeFile(options.out, Buffer.from(await image.arrayBuffer()))
      return
    } catch (error) {
      last = error
      if (attempt < 3) await new Promise(done => setTimeout(done, 1_500 * attempt))
    }
  }
  throw new Error(`图下不下来（试了 3 次）：${String(last).slice(0, 120)}`)
}

/**
 * 真出图的后端。
 *
 * **只实现了 `image()`。** `video()` / `speak()` 先透传给一个占位实现——
 * 因为现在要验的是"图真不真"，视频那一步等图稳了再说。
 * 这不是偷懒，是**一次只验一件事**。
 *
 * @param options - 钥匙与模型。
 * @param fallbackVideo - 视频/配音暂时用谁（通常是 demo）。
 */
export function arkBackend(
  options: ArkOptions,
  fallbackVideo: { video: GeneratorBackend['video']; speak: GeneratorBackend['speak'] },
): GeneratorBackend {
  const baseUrl = options.baseUrl ?? ARK_BASE
  const model = options.model ?? ARK_IMAGE_MODEL
  const timeoutMs = options.timeoutMs ?? 240_000

  return {
    id: 'ark',
    async image(spec: ImageSpec): Promise<void> {
      await generate({
        apiKey: options.apiKey,
        baseUrl,
        model,
        prompt: spec.prompt,
        reference: spec.ref,
        out: spec.out,
        timeoutMs,
      })
    },
    video: fallbackVideo.video,
    speak: fallbackVideo.speak,
    /** 打分不归它——那是 `visionScorer` 的事。这里返回 -1 表示"没测到"。 */
    async score() {
      return -1
    },
  }
}

/**
 * 读 `~/.dsh/ui-copilot/ark.env`。
 *
 * 为什么要这个而不只用环境变量：**环境变量重启就没了。**
 * 老板 20:09 的原话："最好把 key 环境变量弄好，别一重启又没有了。"
 *
 * 返回 `undefined` 表示没配——**不编一个空 key 出来**。
 */
export async function readArkEnv(path: string): Promise<ArkOptions | undefined> {
  try {
    const text = await readFile(path, 'utf8')
    const rows = new Map<string, string>()
    for (const line of text.split('\n')) {
      const at = line.indexOf('=')
      if (at <= 0) continue
      const key = line.slice(0, at).trim()
      /** 允许 `export ` 前缀和引号——手写文件什么样都得认。 */
      const value = line.slice(at + 1).trim().replace(/^['"]|['"]$/g, '')
      if (key !== '' && value !== '') rows.set(key.replace(/^export\s+/, ''), value)
    }
    const apiKey = rows.get('ARK_API_KEY')
    if (apiKey === undefined) return undefined
    const model = rows.get('SEEDREAM_MODEL')
    /**
     * **视频模型也从这里读。**
     *
     * 2026-11-24 02:23 踩到：`pick.ts` 读的是 `process.env.SEEDANCE_MODEL`，
     * 而用户把它写进了 `ark.env` **文件**——于是 `backendFor()` 一直报 `ark+vision`，
     * **视频那一档根本没接上**。
     *
     * 一个文件里的东西，就从一个地方读。环境变量只作兜底。
     */
    const videoModel = rows.get('SEEDANCE_MODEL') ?? (process.env.SEEDANCE_MODEL ?? '')
    return {
      apiKey,
      ...model === undefined ? {} : { model },
      ...videoModel === '' ? {} : { videoModel },
    }
  } catch {
    return undefined
  }
}

/** 探一下 key 通不通（不出图，只拿模型列表）。**几分钱都不花。** */
export async function probeArk(apiKey: string, baseUrl = ARK_BASE): Promise<{ ok: boolean; models: string[] }> {
  try {
    const response = await fetch(`${baseUrl}/models`, {
      headers: { authorization: `Bearer ${apiKey}` },
      signal: AbortSignal.timeout(30_000),
    })
    if (!response.ok) return { ok: false, models: [] }
    const body = await response.json() as { data?: { id?: string }[] }
    return { ok: true, models: (body.data ?? []).map(row => row.id ?? '').filter(id => id !== '') }
  } catch {
    return { ok: false, models: [] }
  }
}

/** 量一张图的尺寸（用 ffprobe，图也是"媒体"）。 */
export async function probeImage(file: string, ffprobe = 'ffprobe'): Promise<{ width: number; height: number }> {
  const { stdout } = await run(ffprobe, [
    '-v', 'error', '-select_streams', 'v:0',
    '-show_entries', 'stream=width,height', '-of', 'csv=p=0', file,
  ])
  const [width, height] = stdout.trim().split(',').map(Number)
  return { width: width ?? 0, height: height ?? 0 }
}
