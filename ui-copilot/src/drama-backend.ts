/**
 * 生成后端：**把"要一张图/一段视频/一句话的声音"和"谁来做"分开。**
 *
 * 实现在 `drama-backends/` 里，一家一个文件（照 MoneyPrinterTurbo 的组织方式）：
 * - `types.ts`  契约（`GeneratorBackend`、`probeSeconds`）
 * - `demo.ts`   用 ffmpeg 造占位（不花钱，也不下载权重）
 *
 * 为什么还留这个文件：`drama-pipeline.ts` 和测试都引用 `./drama-backend.js`，
 * 拆目录时**不动引用**，这里只做转出。接口没变，调用方就不用知道目录改了。
 *
 * @module ui-copilot/drama-backend
 */

export { demoBackend, probeSeconds } from './drama-backends/index.js'
export type {
  GeneratorBackend,
  ImageSpec,
  ScoreSpec,
  SpeakSpec,
  VideoSpec,
} from './drama-backends/index.js'
