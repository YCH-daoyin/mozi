/**
 * 生成后端的**接口**。
 *
 * 为什么拆成目录：MoneyPrinterTurbo（145k star，今天还在推）的做法是
 * **一家服务商一个文件**——`infistar_video.py` / `volcengine_seedance.py` /
 * `metaso_minimax.py`……一家挂了改一家，不牵连。
 *
 * 我们原来全塞在 `drama-backend.ts` 一个文件里，只有一个 `demo`。
 * 接第二家的时候，那个文件会长成什么都干不了的怪物。
 *
 * **这一层只放契约，不放实现。** 实现各自在自己的文件里。
 *
 * @module ui-copilot/drama-backends/types
 */

import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

const run = promisify(execFile)

/** 出一张图。 */
export interface ImageSpec {
  /** 画什么。 */
  readonly prompt: string
  /** 参考图（定妆图）：给了就要尽量像它。 */
  readonly ref?: string | undefined
  /** 落到哪个绝对路径。 */
  readonly out: string
}

/** 一段视频出完之后的回执。**token 数是从服务商回包里拿的，不是估的。** */
export interface VideoDone {
  readonly tokens?: number
}

/** 出一段视频。 */
export interface VideoSpec {
  /** 这一镜要发生什么。 */
  readonly prompt: string
  /** 首帧图（定妆图或上一场的成片）。 */
  readonly firstFrame?: string | undefined
  /** 几秒。 */
  readonly seconds: number
  readonly out: string
  /**
   * **草稿模式**：先出 480p 便宜的，挑完再对那一张出正式分辨率。
   *
   * 只有支持的服务商认这个（现在只有 Seedance 2.5）。不认的忽略。
   */
  readonly draft?: boolean | undefined
}

/** 出一段声音。 */
export interface SpeakSpec {
  readonly text: string
  readonly voice: string
  readonly out: string
}

/** 打分。 */
export interface ScoreSpec {
  readonly kind: 'identity' | 'semantic' | 'temporal' | 'audiovisual'
  /** 比的两边（文件路径或描述）。 */
  readonly a: string
  readonly b: string
}

/**
 * 一个生成后端。**流程只认这个接口，不认具体是谁。**
 *
 * `id` 要能被写进账本——出问题时第一个要查的就是"这条片子是谁出的"。
 */
export interface GeneratorBackend {
  readonly id: string
  image(spec: ImageSpec): Promise<void>
  video(spec: VideoSpec): Promise<VideoDone | void>
  speak(spec: SpeakSpec): Promise<void>
  /** 返回 0..1；1 表示完全对得上。 */
  score(spec: ScoreSpec): Promise<number>
}

/**
 * 量一段视频的真实时长（秒）。
 *
 * 为什么不信任自己写的 `seconds`：文件可能只出了一半就被掐了。
 * **验收要量，不要信账。** 账是本子，量是秤。
 */
export async function probeSeconds(file: string, ffprobe = 'ffprobe'): Promise<number> {
  const { stdout } = await run(ffprobe, [
    '-v', 'error',
    '-show_entries', 'format=duration',
    '-of', 'default=noprint_wrappers=1:nokey=1',
    file,
  ])
  const value = Number.parseFloat(stdout.trim())
  return Number.isFinite(value) ? value : 0
}
