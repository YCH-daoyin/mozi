/**
 * `demo` 后端：用 ffmpeg 造**真的文件**。
 *
 * 为什么不是"返回一个假路径"就完事：
 * 因为下游会去读它——拼接要 ffmpeg 真能解、时长要对得上、ffprobe 要量得出来。
 * **假路径会在拼接那一步炸，炸在半夜。** 造真的文件，哪怕内容是纯色。
 *
 * 为什么这个后端值得单独占一个文件：
 * 它让整条链在**没有一分钱、没有一张权重**的情况下跑通，也能写测试。
 * 这是从 DramaAgent（arXiv 2610.00097）抄的，它也有一个 `demo` backend。
 *
 * @module ui-copilot/drama-backends/demo
 */

import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import type { GeneratorBackend } from './types.js'

const run = promisify(execFile)

/**
 * 把任意字符串变成一个稳定的深色。
 *
 * 为什么要按内容算：同一个 prompt 每次出同一个颜色，测试才能断言；
 * 不同 prompt 颜色不同，人一眼能看出"这几镜不是同一张占位图"。
 */
function tint(seed: string): string {
  let hash = 0
  for (const ch of seed) hash = (hash * 31 + ch.codePointAt(0)!) % 0xffffff
  const r = 32 + ((hash >> 16) & 0x7f)
  const g = 32 + ((hash >> 8) & 0x7f)
  const b = 32 + (hash & 0x7f)
  return `0x${r.toString(16).padStart(2, '0')}${g.toString(16).padStart(2, '0')}${b.toString(16).padStart(2, '0')}`
}

/**
 * @param ffmpeg - ffmpeg 可执行文件（默认走 PATH）。
 */
export function demoBackend(ffmpeg = 'ffmpeg'): GeneratorBackend {
  return {
    id: 'demo',

    async image(spec) {
      /**
       * 竖屏 720×1280：短剧走手机，横的画幅在手机上两头黑边。
       * 一帧就够——图是一张，不是一段。
       */
      await run(ffmpeg, [
        '-hide_banner', '-loglevel', 'error',
        '-f', 'lavfi', '-i', `color=c=${tint(spec.prompt)}:s=720x1280`,
        '-frames:v', '1', '-y', spec.out,
      ])
    },

    async video(spec) {
      const src = spec.firstFrame ?? ''
      const seconds = Math.max(0.5, spec.seconds)
      if (src !== '') {
        /** 有首帧就把它拉成一段——这样"这一镜用的哪张图"在成片里看得出来。 */
        await run(ffmpeg, [
          '-hide_banner', '-loglevel', 'error',
          '-loop', '1', '-i', src,
          '-t', String(seconds), '-r', '24',
          '-vf', 'scale=720:1280:force_original_aspect_ratio=decrease,pad=720:1280:(ow-iw)/2:(oh-ih)/2',
          '-pix_fmt', 'yuv420p', '-c:v', 'libx264', '-y', spec.out,
        ])
        return
      }
      await run(ffmpeg, [
        '-hide_banner', '-loglevel', 'error',
        '-f', 'lavfi', '-i', `color=c=${tint(spec.prompt)}:s=720x1280:d=${seconds}:r=24`,
        '-pix_fmt', 'yuv420p', '-c:v', 'libx264', '-y', spec.out,
      ])
    },

    async speak(spec) {
      /**
       * 不念字，出一段**时长对得上**的静音音轨。
       * 为什么不是正弦波：一堆正弦波叠在一起像警报，听着比静音难受；
       * 而占位音的作用只是"这段时间被占住了"，静音正好。
       */
      const seconds = Math.max(0.3, [...spec.text].length / 4.5)
      await run(ffmpeg, [
        '-hide_banner', '-loglevel', 'error',
        '-f', 'lavfi', '-i', `anullsrc=r=44100:cl=mono:d=${seconds.toFixed(2)}`,
        '-y', spec.out,
      ])
    },

    /** 固定 0.85：过 0.80 的线，但不高到没余地——这样修复分支也能被测到。 */
    async score() {
      return 0.85
    },
  }
}
