/**
 * **挑一个后端：配好了就用真的，没配好就用占位。**
 *
 * 为什么要这一层：流水线不该知道"今天有没有钱"。
 * 它只喊 `backendFor()`，拿到的要么是纯 ffmpeg 的 demo，
 * 要么是方舟出图 + 真眼睛打分——**流程代码一行不改**。
 *
 * 判定顺序（每一步都要能单独解释清楚为什么退回去）：
 *
 * 1. `~/.dsh/ui-copilot/ark.env` 读不出 key → **demo**
 *    （不是错，是还没配）
 * 2. 读得出 key，但环境里没有 VLM 的 key → **ark 出图 + 占位视频，打分退回结构判**
 *    （图是真的，分是半真的）
 * 3. 两个都有 → **ark 出图 + VLM 打分**
 *
 * ## 为什么打分用 deepseek 而不另买
 *
 * 2026-11-23 查证：`deepseek-flash` 的 `input_modalities` 含 `image`，
 * 发一张纯色块过去它答"这张图里只有一片纯色的紫红色背景"——**它在看**。
 *
 * @module ui-copilot/drama-backends/pick
 */

import { homedir } from 'node:os'
import { join } from 'node:path'
import { arkBackend, readArkEnv } from './ark.js'
import { seedanceBackend } from './seedance.js'
import { demoBackend } from './demo.js'
import type { GeneratorBackend } from './types.js'
import { visionScorer } from './vision.js'

/** 默认的 ark.env 位置。 */
export function defaultArkEnvPath(): string {
  return join(homedir(), '.dsh', 'ui-copilot', 'ark.env')
}

/** 挑后端的结果：**连"为什么是这个"一起给**，不然出错没法查。 */
export interface PickedBackend {
  readonly backend: GeneratorBackend
  /** 人话说明现在用的是哪一档。 */
  readonly note: string
  /** 这是不是真的能出图（还是纯色占位）。 */
  readonly realImage: boolean
  /** 打分是不是真看画面。 */
  readonly realScore: boolean
}

/** 选项。省略时按默认位置和环境变量找。 */
export interface PickOptions {
  readonly arkEnvPath?: string
  /** 视觉模型的 key；省略时读 `API_KEY`。 */
  readonly visionKey?: string
  readonly visionBaseUrl?: string
  readonly visionModel?: string
}

/**
 * 挑一个后端。
 *
 * @returns 后端 + 一句说明它是什么档次。
 */
export async function backendFor(options: PickOptions = {}): Promise<PickedBackend> {
  const demo = demoBackend()
  const ark = await readArkEnv(options.arkEnvPath ?? defaultArkEnvPath())
  const visionKey = options.visionKey ?? process.env.API_KEY ?? ''

  if (ark === undefined) {
    /**
     * 没有方舟的 key：**连占位视频都不带真眼睛**。
     *
     * 为什么不给 demo 也套 visionScorer：那会拿一张纯色块去问"像不像阿箬"，
     * 得到一堆"看不出来"。**看着像在验，其实什么都没验。**
     */
    return { backend: demo, note: '占位后端（没配 ark.env）——画面是纯色，分数是常数', realImage: false, realScore: false }
  }

  const arkOnly = arkBackend(ark, demo)
  /**
   * **有视觉模型（`SEEDANCE_MODEL`）就用它出视频，没有就退回静帧视频。**
   *
   * 用环境变量当开关，而不是去试一次 API：试一次要花钱、还可能被风控。
   * **用户自己知道开没开——他说开了就设上，没开就别设。**
   */
  /** 优先用 ark.env 里那一行；环境变量只作兜底。 */
  const videoModel = ark.videoModel ?? process.env.SEEDANCE_MODEL ?? ''
  const generating = videoModel === ''
    ? arkOnly
    : seedanceBackend({ apiKey: ark.apiKey, model: videoModel }, arkOnly)

  if (visionKey === '') {
    return {
      backend: generating,
      note: '方舟出图 + 占位视频；打分退回结构判（没配视觉模型的 key）',
      realImage: true,
      realScore: false,
    }
  }

  return {
    backend: visionScorer(generating, {
      apiKey: visionKey,
      ...options.visionBaseUrl === undefined ? {} : { baseUrl: options.visionBaseUrl },
      ...options.visionModel === undefined ? {} : { model: options.visionModel },
    }),
    note: '方舟出图 + 真眼睛打分（deepseek-flash 当 VLM）',
    realImage: true,
    realScore: true,
  }
}
