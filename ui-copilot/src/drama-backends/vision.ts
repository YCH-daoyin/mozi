/**
 * **真会看画面的后端：用 deepseek-flash 当 VLM。**
 *
 * 为什么是它而不是另买一家（2026-11-23 查证）：
 * `GET /models` 返回的 `deepseek-flash` 里 `input_modalities` 含 `image`，
 * 实测发一张图过去，它答"这张图里只有一片纯色的紫红色背景"——
 * 而那张图确实是 demo 出的纯色块。**它在看，不是说漂亮话。**
 *
 * 所以打分这一环**不用额外花钱**。只有出图要花钱。
 *
 * ## 它替换的是哪一段
 *
 * 只替换 `score()`。`image()` / `video()` 还是留给生成后端——
 * 这一层只管"看一眼，说好不好"，不管"造出来"。
 *
 * 所以它是**混血**的用法：
 * ```
 * const backend = await visionScorer(demoBackend(), { apiKey })
 * ```
 * 出图用 demo（暂时），打分用真眼睛。
 *
 * @module ui-copilot/drama-backends/vision
 */

import { execFile } from 'node:child_process'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import type { GeneratorBackend, ScoreSpec } from './types.js'

const run = promisify(execFile)

/** 打分要问的四个维度。跟 `WEIGHTS` 的 key 一一对应。 */
export const DIMENSIONS = ['identity', 'semantic', 'temporal', 'audiovisual'] as const

/** 一个维度问一句话。**问法要具体**——问"好不好"它只会给场面话。 */
const ASK: Record<(typeof DIMENSIONS)[number], string> = {
  identity: '画面里的人，跟参考图里的是不是同一个人（脸、发型、衣裳、年龄）。没有参考图或画面里没人，就答 na。',
  semantic: '画面对不对得上这句话描述的事。别评价拍得好不好，只说"做没做到"。',
  /**
   * **连续性只判"不该变的"，不判"该变的"。**
   *
   * 2026-11-24 02:10 踩到：原来写的是"画风、光线、景别接不接得上"，太笼统——
   * VLM 把"她从坐姿变站姿、书从翻开变合上"也当成"接不上"，
   * 可**那些正是剧情要求的**。于是第 3 镜（站起来）永远拿 0 分，
   * 而这跟连续性没关系。
   *
   * 现在把判据钉死成四样，并且明说**姿态和动作不算**。
   */
  temporal: [
    '这一段跟上一段接不接得上。**只判这四样**：',
    '- 光从哪边来、什么色调',
    '- 景别（近/中/远）',
    '- 人在画面里的位置（偏左/居中/偏右）',
    '- 衣着、发型、配饰',
    '**姿态和动作不算**——上一段坐着、这一段站起来，是剧情，不是错。',
    '没给上一段就答 na。',
  ].join('\n'),
  audiovisual: '这一镜的节奏放不放得下它要说的那句话（话长画面短就是放不下）。没有台词就答 na。',
}

/** 抽一帧。视频和图片都走这一步——**VLM 要的是帧，不是文件**。 */
async function grabFrame(file: string, ffmpeg = 'ffmpeg'): Promise<string | null> {
  const dir = await mkdtemp(join(tmpdir(), 'drama-frame-'))
  const out = join(dir, 'f.png')
  try {
    /** 图片直接转一次（顺带统一格式）；视频在 0.5 秒处抽一帧。 */
    const isImage = /\.(png|jpe?g|webp)$/i.test(file)
    if (isImage) {
      await run(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-i', file, '-frames:v', '1', '-y', out])
    } else {
      await run(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-ss', '0.5', '-i', file, '-frames:v', '1', '-y', out])
    }
    return await readFile(out).then(buffer => buffer.toString('base64'))
  } catch {
    return null
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => undefined)
  }
}

/** 一次问一个维度。 */
async function askOne(options: {
  readonly apiKey: string
  readonly baseUrl: string
  readonly model: string
  readonly dimension: (typeof DIMENSIONS)[number]
  /** 期望（剧本那一行）。 */
  readonly expect: string
  /** 实际（抽出来的帧，base64）。 */
  readonly frame: string
  /** 参考图（定妆图），base64。 */
  readonly reference?: string | undefined
  readonly timeoutMs: number
}): Promise<{ score: number; why: string }> {
  /**
   * **temporal（连续性）不吃"这一镜本来要的"。**
   *
   * 2026-11-24 02:12 踩到：`expect` 一直是剧本那一行，对 identity / semantic 是对的，
   * 对 temporal 是**误导**——它要判的是"跟上一镜接不接"，不是"像不像剧本"。
   *
   * 于是模型收到两条互相打架的信息（"看这两张接不接"+"这一镜该是合上书"），
   * 判成了"像不像剧本"。同一张图，我直接问是"接得上"，走这条链路是 0 分。
   *
   * 连续性不需要文字描述：**图自己说明一切。**
   */
  const wantsScript = options.dimension !== 'temporal'
  /**
   * **连续性：第一张是上一镜。**
   *
   * `ASK.temporal` 里写的是"第一张是上一段"，所以这里把两张图**换一下顺序**——
   * 调用方传的是「参考图在前、候选在后」，而连续性要的是「上一镜在前」。
   * 换序比改提示词稳：提示词写两套容易漂，顺序只有一个地方定。
   */
  const isTemporal = options.dimension === 'temporal' && options.reference !== undefined
  const first = isTemporal ? options.reference! : options.frame
  const second = isTemporal ? options.frame : options.reference

  const parts: unknown[] = [
    {
      type: 'text',
      text: wantsScript
        ? `${ASK[options.dimension]}\n\n这一镜本来要的：${options.expect.slice(0, 400)}`
        : ASK[options.dimension],
    },
    { type: 'image_url', image_url: { url: `data:image/png;base64,${first}` } },
  ]
  if (second !== undefined) {
    parts.push({
      type: 'text',
      text: isTemporal ? '这一镜（第二张）：' : '参考图（该长成这样）：',
    })
    parts.push({ type: 'image_url', image_url: { url: `data:image/png;base64,${second}` } })
  }
  parts.push({
    type: 'text',
    text: '只回一个 JSON：{"score":0到1之间的小数,"why":"一句话说依据"}。'
      + '看不出来就给 na，写成 {"score":null,"why":"..."}。别夸，别圆场。',
  })

  const response = await fetch(`${options.baseUrl}/chat/completions`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${options.apiKey}` },
    body: JSON.stringify({
      model: options.model,
      messages: [{ role: 'user', content: parts }],
      /**
       * **token 要给够。**
       *
       * 踩过：第一次给 200，`completion_tokens` 全是 `reasoning_tokens`，
       * 正文一个字没出来（`content` 是空串）。它不是没看，是话被截在思考里。
       */
      max_tokens: 1500,
      temperature: 0,
    }),
    signal: AbortSignal.timeout(options.timeoutMs),
  })
  if (!response.ok) return { score: -1, why: `打分失败 HTTP ${response.status}` }
  const body = await response.json() as { choices?: { message?: { content?: string } }[] }
  const text = body.choices?.[0]?.message?.content ?? ''
  /** 它有时会在 JSON 外面包一层话，所以抓第一个花括号。 */
  const hit = /\{[\s\S]*\}/.exec(text)
  if (hit === null) return { score: -1, why: `它没给 JSON：${text.slice(0, 80)}` }
  try {
    const parsed = JSON.parse(hit[0]) as { score?: unknown; why?: unknown }
    const score = parsed.score
    const why = typeof parsed.why === 'string' ? parsed.why : ''
    /**
     * **`null` 有两种意思，必须分开。**
     *
     * 实测（2026-11-23 20:00）：拿 demo 出的纯色块去问 semantic，它答
     * `{"score":null,"why":"图片是纯紫色色块，无任何人物、动作或场景信息，无法核对描述。"}`
     *
     * 这句是**对的判断**——那张图确实废了。所以这里是 `0`，不是失败。
     * 而"这一维不适用"（比如没给上一段就问接不接得上）才是"没测到"，
     * 那种不该拉低总分，也不该拉高。用 `na` 前缀分开。
     *
     * 混在一起的后果：`-1` 被拉进加权，一个纯色块能算出 0.36 的总分，
     * 看着像"拍得不好"，其实是"根本没拍"。
     */
    if (score === null) {
      const said = why === '' ? '它说看不出来' : why
      const notApplicable = /^\s*(na|n\/a|不适用)/i.test(said)
      return { score: notApplicable ? -1 : 0, why: said }
    }
    if (typeof score !== 'number' || !Number.isFinite(score)) return { score: -1, why }
    return { score: Math.max(0, Math.min(1, score)), why }
  } catch {
    return { score: -1, why: `JSON 读不动：${hit[0].slice(0, 60)}` }
  }
}

/** `visionScorer` 的选项。 */
export interface VisionOptions {
  readonly apiKey: string
  /** 默认 `https://api.deepseek.com`。 */
  readonly baseUrl?: string
  /** 默认 `deepseek-flash`。 */
  readonly model?: string
  /** 每个维度一次调用，慢；默认 90 秒。 */
  readonly timeoutMs?: number
}

/**
 * 给一个后端装上**真眼睛**。
 *
 * 只换 `score()`，`image`/`video`/`speak` 原样透传。
 * 这样出图暂时还用 demo、打分已经是真的——**两件事可以分开推进**。
 *
 * @param inner - 生成后端（出图出片那一半）。
 * @param options - 视觉模型的钥匙。
 */
export function visionScorer(inner: GeneratorBackend, options: VisionOptions): GeneratorBackend {
  const baseUrl = options.baseUrl ?? 'https://api.deepseek.com'
  const model = options.model ?? 'deepseek-flash'
  const timeoutMs = options.timeoutMs ?? 90_000

  return {
    ...inner,
    /** **id 要变**：账本上得看得出这一条是谁打的。 */
    id: `${inner.id}+vision`,
    async score(spec: ScoreSpec): Promise<number> {
      const frame = await grabFrame(spec.b)
      if (frame === null) return -1
      /** `a` 是"该长什么样"（描述或文件），`b` 是"实际是什么"（文件）。 */
      const reference = /\.(png|jpe?g|webp)$/i.test(spec.a) ? await grabFrame(spec.a) : undefined
      const asked = await askOne({
        apiKey: options.apiKey,
        baseUrl,
        model,
        dimension: spec.kind,
        expect: spec.a,
        frame,
        reference: reference ?? undefined,
        timeoutMs,
      })
      if (asked.score < 0) return -1
      return asked.score
    },
  }
}
