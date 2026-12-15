/**
 * 后端目录的入口。
 *
 * **一家服务商一个文件**（照 MoneyPrinterTurbo 的组织方式）：
 * 现在只有 `demo`；接真模型时在这里加 `dashscope` / `jimeng` / `keling`，
 * 流程代码一行不改。
 *
 * @module ui-copilot/drama-backends
 */

export { demoBackend } from './demo.js'
export { visionScorer, DIMENSIONS } from './vision.js'
export { arkBackend, readArkEnv, probeArk, probeImage, ARK_BASE, ARK_IMAGE_MODEL } from './ark.js'
export { seedanceBackend, SEEDANCE_MODEL } from './seedance.js'
export type { SeedanceOptions } from './seedance.js'
export { backendFor, defaultArkEnvPath } from './pick.js'
export type { PickedBackend, PickOptions } from './pick.js'
export type { ArkOptions } from './ark.js'
export type { VisionOptions } from './vision.js'
export { probeSeconds } from './types.js'
export type { GeneratorBackend, ImageSpec, ScoreSpec, SpeakSpec, VideoSpec } from './types.js'
