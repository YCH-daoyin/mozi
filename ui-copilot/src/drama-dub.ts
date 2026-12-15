/**
 * **台词变成声音，声音驱动嘴。**
 *
 * 这两步原来都在平台外面（我手动跑 edge-tts 和 dub-shot.sh），
 * 结果是"说话镜"永远比别的镜贵一等、也慢一等——换了人接手就断。
 * 这个模块把它们变成两个函数，`run` 里直接调。
 *
 * 三条纪律：
 * - **工具缺了就明说**：找不到 tts 环境或 wav2lip 权重，返回 `{ok:false, why}`，
 *   由上层写进账本。**不假装配音成功。**
 * - **音色从磁盘读**：`voices.json`（项目里一份、全局一份），改音色不用改代码。
 * - **对口型用固定脸框**：镜头锁死时固定框比逐帧检测稳（踩过，会抖）。
 *
 * @module ui-copilot/drama-dub
 */

import { access, mkdir, readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

const run = promisify(execFile)

/** 一个音色档。**三个参数就是"这个人说话的样子"**：音高、语速、谁的声音。 */
export interface VoiceProfile {
  readonly voice: string
  /** 例如 `-6Hz`。edge-tts 只认 `+NHz` / `-NHz` 这种写法。 */
  readonly pitch: string
  /** 例如 `-12%`。 */
  readonly rate: string
  /** 为什么这么配——给下一个人看的，不是给机器看的。 */
  readonly why?: string
}

/**
 * 默认三个人的音色。
 *
 * 依据是**量出来的**，不是听出来的：同一句话合成四档，测基频与有声时长，
 * 挑"三个人互相听得出是三个人"的那一组。李师师 209Hz 最慢、妲己 276Hz 上挑、
 * 王语嫣用软语底子收着说。
 */
export const DEFAULT_VOICES: Readonly<Record<string, VoiceProfile>> = {
  李师师: { voice: 'zh-CN-XiaoxiaoNeural', pitch: '-6Hz', rate: '-12%', why: '温暖、语速最慢；句子长而软' },
  妲己: { voice: 'zh-CN-XiaoyiNeural', pitch: '-18Hz', rate: '-6%', why: '轻，但压下去；她的话短一半' },
  王语嫣: { voice: 'zh-TW-HsiaoChenNeural', pitch: '+0Hz', rate: '-4%', why: '软语底子，唇齿轻' },
}

/** 工具在哪。**都放在一个地方，重装不会散。** */
export function toolsRoot(): string {
  return join(homedir(), '.dsh', 'ui-copilot', 'tools')
}

async function exists(path: string): Promise<boolean> {
  try {
    await access(path)
    return true
  } catch {
    return false
  }
}

/** 读一份 `voices.json`；读不到就是空。 */
async function readVoices(path: string): Promise<Record<string, VoiceProfile>> {
  try {
    const parsed = JSON.parse(await readFile(path, 'utf8')) as Record<string, unknown>
    const out: Record<string, VoiceProfile> = {}
    for (const [name, value] of Object.entries(parsed)) {
      if (value === null || typeof value !== 'object') continue
      const row = value as Partial<VoiceProfile>
      if (typeof row.voice !== 'string') continue
      out[name] = {
        voice: row.voice,
        pitch: typeof row.pitch === 'string' ? row.pitch : '+0Hz',
        rate: typeof row.rate === 'string' ? row.rate : '+0%',
        ...typeof row.why === 'string' ? { why: row.why } : {},
      }
    }
    return out
  } catch {
    return {}
  }
}

/** 音色表：默认 ← 全局 ← 项目。后面覆盖前面。 */
export async function voicesFor(projectDir: string): Promise<Record<string, VoiceProfile>> {
  const global = await readVoices(join(homedir(), '.dsh', 'ui-copilot', 'voices.json'))
  const local = await readVoices(join(projectDir, 'assets', 'voice', 'voices.json'))
  return { ...DEFAULT_VOICES, ...global, ...local }
}

/** 结果：成功给文件，失败给原因。**不抛**——上层要记账。 */
export interface StepResult {
  readonly ok: boolean
  readonly why: string
  readonly ms: number
}

/**
 * 合成一句台词。
 *
 * 用的是 `python -m edge_tts` 而不是那个 console script：
 * 后者 shebang 写死了绝对路径，环境一挪就断（今天挪了一次，验证过）。
 */
export async function synthLine(options: {
  readonly text: string
  readonly who: string
  readonly out: string
  readonly projectDir: string
}): Promise<StepResult> {
  const startedAt = Date.now()
  const py = join(toolsRoot(), 'ttsenv', 'bin', 'python')
  if (!(await exists(py))) {
    return { ok: false, why: `缺 TTS 环境：${py}（跑一次 tools 的安装脚本）`, ms: 0 }
  }
  const profiles = await voicesFor(options.projectDir)
  const profile = profiles[options.who] ?? { voice: 'zh-CN-XiaoxiaoNeural', pitch: '+0Hz', rate: '+0%' }
  await mkdir(dirname(options.out), { recursive: true })
  const mp3 = `${options.out}.mp3`
  try {
    await run(py, [
      '-m', 'edge_tts',
      '--voice', profile.voice,
      `--pitch=${profile.pitch}`,
      `--rate=${profile.rate}`,
      '--text', options.text,
      '--write-media', mp3,
    ], { timeout: 60_000 })
    /**
     * 转成 48k 单声道 wav：wav2lip 只吃 16k 会自己重采样，但**ffmpeg 那条链路统一 48k**，
     * 免得两处采样率对不上时听出"变调"。
     */
    await run('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-i', mp3,
      '-ar', '48000', '-ac', '1', options.out], { timeout: 60_000 })
    return { ok: true, why: `${profile.voice} ${profile.pitch}/${profile.rate}`, ms: Date.now() - startedAt }
  } catch (error) {
    return { ok: false, why: `TTS 失败：${String(error).slice(0, 200)}`, ms: Date.now() - startedAt }
  }
}

/**
 * 给一段画面配口型。
 *
 * 脸框不给就交给 `dub-shot.sh` 自己检（Haar 检一次、固定下来）。
 */
export async function dubClip(options: {
  readonly video: string
  readonly audio: string
  readonly out: string
  /** `y1 y2 x1 x2`。给了就不再检测。 */
  readonly box?: string
}): Promise<StepResult> {
  const startedAt = Date.now()
  const script = join(toolsRoot(), 'dub-shot.sh')
  if (!(await exists(script))) {
    return { ok: false, why: `缺口型工具：${script}`, ms: 0 }
  }
  try {
    /**
     * `-Length`：台词比画面短是常态（4 秒镜头、1.8 秒台词），
     * 补静音到画面长度，wav2lip 才会按画面长度出片，不会只出 1.8 秒。
     */
    await run(script, [options.video, options.audio, options.out, ...options.box === undefined ? [] : [options.box]], {
      timeout: 10 * 60_000,
      env: { ...process.env, PATH: `${join(toolsRoot(), 'pyenv', 'bin')}:${process.env.PATH ?? ''}` },
    })
    return { ok: true, why: 'wav2lip', ms: Date.now() - startedAt }
  } catch (error) {
    return { ok: false, why: `口型失败：${String(error).slice(0, 200)}`, ms: Date.now() - startedAt }
  }
}

/**
 * 把几句台词按镜头起点铺成一条音轨。
 *
 * 为什么不用一条现成的 BGM 混：**平台不知道哪天有音乐**。
 * 先做"台词 + 同长度的静音"，至少保证"人有声音"；音乐是加分项，
 * 交给项目里的 `assets/voice/mix.wav`（有人做了就用它，没有就用这条）。
 */
export async function buildVoiceTrack(options: {
  readonly lines: readonly { readonly at: number; readonly file: string }[]
  readonly seconds: number
  readonly out: string
}): Promise<StepResult> {
  const startedAt = Date.now()
  const total = Math.max(0.5, options.seconds)
  if (options.lines.length === 0) {
    return { ok: false, why: '这一集没有台词', ms: 0 }
  }
  const args: string[] = ['-hide_banner', '-loglevel', 'error', '-y']
  for (const line of options.lines) args.push('-i', line.file)
  const filters = options.lines.map((line, i) =>
    `[${i}:a]aresample=48000,aformat=channel_layouts=stereo,adelay=${Math.round(line.at * 1000)}|${Math.round(line.at * 1000)}[a${i}]`)
  const pads = options.lines.map((_, i) => `[a${i}]`)
  filters.push(`${pads.join('')}amix=inputs=${options.lines.length}:duration=longest:normalize=0[mix]`)
  filters.push(`[mix]apad=whole_dur=${total},atrim=0:${total}[out]`)
  args.push('-filter_complex', filters.join(';'), '-map', '[out]', '-ar', '48000', '-ac', '2', options.out)
  try {
    await run('ffmpeg', args, { timeout: 120_000 })
    return { ok: true, why: `${options.lines.length} 句`, ms: Date.now() - startedAt }
  } catch (error) {
    return { ok: false, why: `拼音轨失败：${String(error).slice(0, 200)}`, ms: Date.now() - startedAt }
  }
}
