/**
 * **让她出声。**
 *
 * 这一层只做"文字 → 一段段音频"，**不管说话内容**（那是 agent 的事）、
 * 也不管什么时候该说（那是主动性与闸门的事）。三件事分开，才能各自测。
 *
 * 为什么按句合、并发预取：
 *  - 豆包/edge 的单次调用是"一句一次"，一句 150 字要等 1.5–2.5 秒才出声。
 *  - 切成 6 句、并发预取 2 句，第一句出来就能播，后面基本接得上。
 *  - 这不是为了省时间，是为了**第一声来得早**——人等你回话，等的是"她开口"，不是"她说完"。
 *
 * 引擎现在是 edge-tts（免费，`~/…/tools/ttsenv`），跟短剧配音同一套环境。
 * 换豆包只换 `synthSentence` 这一处，上面的切句、并发、推送一概不动。
 */
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { copyFile, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { groupSentences, splitSentences } from './companion-voice.js'
import { toolsRoot, type VoiceProfile } from './drama-dub.js'


/**
 * 没配过音色的人用哪一把嗓子。
 *
 * 这不是"人设"，只是**第一版占位**：等声音复刻上线，这张表会被换掉。
 * 但表必须存在——不能因为没配过音色就让她变成哑巴。
 */
export const DEFAULT_COMPANION_VOICES: Readonly<Record<string, VoiceProfile>> = {
  李师师: { voice: 'zh-CN-XiaoxiaoNeural', pitch: '-6Hz', rate: '-4%' },
  妲己: { voice: 'zh-CN-XiaoyiNeural', pitch: '-18Hz', rate: '+0%' },
  王语嫣: { voice: 'zh-CN-TW-HsiaoChenNeural', pitch: '+0Hz', rate: '+6%' },
  黄蓉: { voice: 'zh-CN-XiaoxiaoNeural', pitch: '+4Hz', rate: '+8%' },
  杨玉环: { voice: 'zh-CN-XiaoxiaoNeural', pitch: '+2Hz', rate: '-8%' },
  欧阳克: { voice: 'zh-CN-YunxiNeural', pitch: '-4Hz', rate: '-2%' },
}

/** 一个实体配过的音色存在这儿（跟短剧的 `voices.json` 同一个结构，便于以后互用）。 */
export function companionVoicePath(root: string, entityId: string): string {
  return join(root, entityId, 'voice.json')
}

/**
 * 她这把嗓子。
 *
 * 顺序：她自己目录里的 `voice.json` > 默认表 > 一个中性女声。
 * **读坏了不许抛**：声音是锦上添花，不能因为一个坏 JSON 让她整轮说不出话。
 *
 * @param root - 陪伴型根目录。
 * @param entityId - 谁。
 * @returns 音色档。
 */
export async function companionVoiceOf(root: string, entityId: string): Promise<VoiceProfile> {
  try {
    const raw = JSON.parse(await readFile(companionVoicePath(root, entityId), 'utf8')) as Partial<VoiceProfile>
    if (typeof raw.voice === 'string' && raw.voice !== '') {
      return {
        voice: raw.voice,
        pitch: typeof raw.pitch === 'string' ? raw.pitch : '+0Hz',
        rate: typeof raw.rate === 'string' ? raw.rate : '+0%',
        ...typeof raw.why === 'string' ? { why: raw.why } : {},
      }
    }
  } catch { /* 没配过就用默认 */ }
  return DEFAULT_COMPANION_VOICES[entityId] ?? { voice: 'zh-CN-XiaoxiaoNeural', pitch: '+0Hz', rate: '+0%' }
}

/**
 * **常驻的合成工人。**
 *
 * 踩过（2026-11-24 首次实测）：一句就起一个 `python -m edge_tts` 进程，
 * 6 个字的"姚，来了。"也要 **2988ms** —— 时间全花在 import 和冷启动上。
 * 人等你开口，等的不是"她说完"。
 *
 * 改成常驻：进程起一次，任务走 stdin、结果走 stdout（协议见 `scripts/tts-worker.py`）。
 * 启动成本只在第一轮付一次，之后每句只剩合成本身。
 */
interface TtsJob {
  readonly id: string
  readonly text: string
  readonly voice: string
  readonly pitch: string
  readonly rate: string
  readonly out: string
}

let worker: ChildProcessWithoutNullStreams | undefined
let workerScript = ''
let workerBuffer = ''
const pendingJobs = new Map<string, {
  readonly resolve: (value: number) => void
  readonly reject: (error: Error) => void
  readonly timer: NodeJS.Timeout
}>()

/** 仓库里的脚本拷一份到工具目录（那边才是运行时该放东西的地方）。 */
async function ensureWorkerScript(): Promise<string> {
  if (workerScript !== '') return workerScript
  const target = join(toolsRoot(), 'tts-worker.py')
  const here = dirname(fileURLToPath(import.meta.url))
  const candidates = [
    join(here, '..', 'scripts', 'tts-worker.py'),
    join(here, '..', '..', 'scripts', 'tts-worker.py'),
  ]
  let source = ''
  for (const path of candidates) {
    try {
      source = await readFile(path, 'utf8')
      break
    } catch { /* 试下一个 */ }
  }
  if (source !== '') await copyFile(candidates.find(() => true)!, target).catch(() => undefined)
  const exists = source !== '' || await readFile(target, 'utf8').then(() => true).catch(() => false)
  if (!exists) throw new Error(`缺 TTS 工人脚本：${target}`)
  workerScript = target
  return target
}

/** 起（或复用）那个工人；它死了就重起一个，并把挂着的任务全部收口。 */
async function ensureWorker(): Promise<ChildProcessWithoutNullStreams> {
  if (worker !== undefined && worker.exitCode === null) return worker
  const script = await ensureWorkerScript()
  const child = spawn(join(toolsRoot(), 'ttsenv', 'bin', 'python'), ['-u', script], {
    stdio: ['pipe', 'pipe', 'pipe'],
  })
  child.stdout.setEncoding('utf8')
  child.stderr.setEncoding('utf8')
  child.stdout.on('data', (chunk: string) => {
    workerBuffer += chunk
    const lines = workerBuffer.split('\n')
    workerBuffer = lines.pop() ?? ''
    for (const line of lines) {
      const trimmed = line.trim()
      if (trimmed === '') continue
      let reply: { id?: string; ok?: boolean; ms?: number; err?: string }
      try {
        reply = JSON.parse(trimmed) as typeof reply
      } catch {
        continue
      }
      const slot = reply.id === undefined ? undefined : pendingJobs.get(reply.id)
      if (slot === undefined) continue
      clearTimeout(slot.timer)
      pendingJobs.delete(reply.id!)
      if (reply.ok === true) slot.resolve(reply.ms ?? 0)
      else slot.reject(new Error(reply.err ?? '合成失败'))
    }
  })
  child.stderr.on('data', (chunk: string) => {
    const text = chunk.trim()
    if (text !== '') console.log(`[ui-copilot] tts-worker.stderr ${text.slice(0, 200)}`)
  })
  child.on('exit', (code) => {
    /** 工人走了：这一轮还等着的任务全部快速失败，别让人干等 25 秒超时。 */
    for (const [id, slot] of pendingJobs) {
      clearTimeout(slot.timer)
      slot.reject(new Error(`合成工人退出了（code=${String(code)}）`))
      pendingJobs.delete(id)
    }
    if (worker === child) worker = undefined
    console.log(`[ui-copilot] tts-worker.exit code=${String(code)}`)
  })
  worker = child
  return child
}

/**
 * 合成一句。
 *
 * @param text - 这一句（已经切好、已经去掉旁白）。
 * @param profile - 音色。
 * @param out - 落哪个文件。
 * @returns 花了多少毫秒。
 */
async function synthSentence(text: string, profile: VoiceProfile, out: string, id: string): Promise<number> {
  const child = await ensureWorker()
  return await new Promise<number>((resolve, reject) => {
    const timer = setTimeout(() => {
      pendingJobs.delete(id)
      reject(new Error('合成超时（25s）'))
    }, 25_000)
    pendingJobs.set(id, { resolve, reject, timer })
    const job: TtsJob = {
      id, text, out,
      voice: profile.voice,
      pitch: profile.pitch,
      rate: profile.rate,
    }
    child.stdin.write(`${JSON.stringify(job)}\n`)
  })
}

let seq = 0

export interface SpokenPiece {
  readonly index: number
  readonly text: string
  /** mp3 字节。 */
  readonly audio: Buffer
}

/**
 * 一段文字 → 按顺序吐出一段段音频。
 *
 * 并发 2：一句在合成，下一句已经在路上。再多没有意义（edge-tts 是外部进程，
 * 开太多只会互相抢 CPU，而我们是单机）。
 *
 * @param text - 她的整段回复（旁白会被去掉）。
 * @param profile - 音色。
 * @param onPiece - 每合成好一句就叫一次（**按原顺序**，不是按完成顺序）。
 * @returns 一共几句、多少字。
 */
export async function speakText(
  text: string,
  profile: VoiceProfile,
  onPiece: (piece: SpokenPiece) => Promise<void> | void,
): Promise<{ sentences: number; chars: number }> {
  /**
   * 切成几块送合成——**不是按句**。
   *
   * edge-tts 每次调用有 1.2–1.7 秒的固定开销（握手，不是合成），
   * 4 句就是 4 次，总时间比整段还长（实测 4.2s vs 2.5s）。
   * 攒到 100 字一块，一段回复通常只剩 1–2 次调用。
   *
   * 等换成豆包的**真流式**，这里改成逐句送、且能边收边播，首音才真正压到 0.3 秒级。
   */
  const sentences = groupSentences(splitSentences(text), 100)
  const dir = join(tmpdir(), `mozhi-voice-${process.pid}-${Date.now()}-${seq++}`)
  await mkdir(dir, { recursive: true })
  let chars = 0
  /**
   * 预取窗口：算好前两句，第一句好了就推，下一句接着算。
   * 失败也要收口（返回空 buffer），否则 await 会挂住整条流——
   * 一句话坏了不该让整段声音没有。
   */
  const pending = new Map<number, Promise<Buffer>>()
  const start = (index: number): void => {
    const sentence = sentences[index]
    if (sentence === undefined || pending.has(index)) return
    chars += sentence.replace(/\s/g, '').length
    const out = join(dir, `${String(index).padStart(3, '0')}.mp3`)
    /**
     * 一句失败要**自己再试一次**再报错。
     *
     * 踩过：对面（edge 的朗读接口）会突然限流，第 4 句卡 25 秒。
     * 这种失败是偶发的，重试一次多半就过；而"整段里少一句"比"整段没有"好得多。
     */
    const once = (): Promise<number> => synthSentence(sentence, profile, out, String(index))
    pending.set(index, once()
      .catch(() => once())
      .then(() => readFile(out))
      .catch(error => {
        console.log(`[ui-copilot] voice.failed index=${index} detail=${String((error as Error)?.message ?? error).slice(0, 120)}`)
        return Buffer.alloc(0)
      }))
  }
  start(0)
  start(1)
  try {
    for (let index = 0; index < sentences.length; index += 1) {
      const audio = await pending.get(index)!
      start(index + 2)
      if (audio.length === 0) continue
      await onPiece({ index, text: sentences[index] ?? '', audio })
    }
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => undefined)
  }
  return { sentences: sentences.length, chars }
}

/** 把一段音频落盘（冒烟自测、离线导出用）。 */
export async function savePiece(dir: string, index: number, audio: Buffer): Promise<string> {
  const path = join(dir, `${String(index).padStart(2, '0')}.mp3`)
  await mkdir(dirname(path), { recursive: true })
  await writeFile(path, audio)
  return path
}

/** 陪伴型数据根目录（跟 `COMPANION_LIFE_ROOT` 同一个地方，这里不重复定义常量）。 */
export const companionRoot = (): string => join(homedir(), '.dsh', 'ui-copilot', 'companions')

/**
 * **DeepSeek 的流式合成（WebSocket）。**
 *
 * 为什么用它当主力（2026-11-24 实测，同一个 key，没开新账号）：
 *   - 它**边合成边返回**：首帧 1.58s、音频 8.16s，也就是说第一声之后还在继续出；
 *   - edge-tts 是"整段合成完才给"，首音 2.2–5.7s 且抖动；
 *   - 但它**没有情感开关**（官方：不支持语速控制），全部音色只有 stella / tide 两把。
 *
 * 所以情感不指望引擎：语气从我们的情绪账和文本本身来，引擎只负责"像人一样出声"。
 *
 * 认证走**子协议**（`Sec-WebSocket-Protocol: tts, bearer.<key>`）——
 * 浏览器/Node 内置的 WebSocket 不允许自定义 Header，这条是唯一不引依赖的路。
 */
export interface DeepSeekVoice {
  /** 音色：stella（女）/ tide（男）。没有别的。 */
  readonly voiceId: 'stella' | 'tide'
}

/** 采样率：官方 pcm 是 16bit 单声道 24kHz，客户端要按这个重建。 */
export const DEEPSEEK_PCM_RATE = 24_000

/** 一个 PCM 帧（原始 16bit 小端）。 */
export type PcmFrame = Buffer

/**
 * 把一段话喂给 DS 的流式合成，收到一帧就交出去一帧。
 *
 * 三个"必须"：
 * 一、**必须分块发文本**：整段一次发出去，等于放弃了"边发边合"的意义；
 *    这里按句切，第一句先发，让对面立刻开始出声。
 * 二、**必须发 finish_text**：不发，对面会一直等，最后靠 60 秒空闲超时收场。
 * 三、**必须处理 finish 事件里的 code**：`success` 之外都是失败（内容被拦、
 *    输入超时、服务错误），失败要能退化到别的引擎，而不是静默无声。
 *
 * @param input - 见参数说明。
 * @returns 一共多少字节、多少帧。
 */
export async function speakDeepSeek(
  input: {
    readonly text: string
    readonly apiKey: string
    readonly voice: DeepSeekVoice
    /** 每收到一帧 PCM 就叫一次。**别在这上面做阻塞的事**。 */
    readonly onPcm: (frame: PcmFrame) => void
    /** 连接与整段的上限（毫秒）。DS 单会话最长 30 分钟，我们不需要那么久。 */
    readonly timeoutMs?: number
  },
): Promise<{ bytes: number; frames: number; finish: string }> {
  const { text, apiKey, voice } = input
  const chunks = splitSentences(text)
  if (chunks.length === 0) return { bytes: 0, frames: 0, finish: 'empty' }
  const url = `wss://api.deepseek.com/v1/tools/tts?voice_id=${voice.voiceId}&format=pcm`
  /**
   * 认证两选一：Header 或子协议。Node 内置 WebSocket 传不了 Header，
   * 所以用 `['tts', 'bearer.<key>']` 这两个子协议——官方文档明确支持这一种。
   */
  /**
   * 2026-12-15 20:50 修：DeepSeek TTS 的 WS 现在要 `Authorization: Bearer <key>` 头
   * （只用子协议 `bearer.<key>` 会 401 missing key → 握手失败“WebSocket 出错”）。
   * Node 24 的 WebSocket 支持 { protocols, headers }；老的 ['tts', bearer] 保留兼容。
   */
  const socket = new (WebSocket as unknown as new (url: string, options: { protocols?: string[]; headers?: Record<string, string> }) => WebSocket)(
    url,
    { protocols: ['tts'], headers: { Authorization: `Bearer ${apiKey}` } },
  )
  socket.binaryType = 'arraybuffer'
  let bytes = 0
  let frames = 0
  let finish = 'unknown'
  const timeoutMs = input.timeoutMs ?? 60_000
  return await new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      try { socket.close() } catch { /* 已经关了 */ }
      reject(new Error(`合成超时（${timeoutMs}ms）`))
    }, timeoutMs)
    const done = (error?: Error): void => {
      clearTimeout(timer)
      if (error !== undefined) reject(error)
      else resolve({ bytes, frames, finish })
    }
    socket.onopen = () => {
      /**
       * 分块发：前两句先走，剩下的跟在后面。
       * 这不是 "分别合成"，是**同一段话分几次灌进同一个会话**——对面按顺序读。
       */
      for (const chunk of chunks) socket.send(JSON.stringify({ event: 'text', text: chunk }))
      socket.send(JSON.stringify({ event: 'finish_text' }))
    }
    socket.onmessage = (event: MessageEvent) => {
      if (typeof event.data === 'string') {
        let payload: { event?: string; code?: string; message?: string } = {}
        try { payload = JSON.parse(event.data) as typeof payload } catch { return }
        if (payload.event === 'finish') {
          finish = payload.code ?? 'unknown'
          /** `success` 之外都是失败：内容被拦、输入超时、服务错误。 */
          done(payload.code === 'success' ? undefined : new Error(`${finish}: ${payload.message ?? ''}`))
        }
        return
      }
      const frame = Buffer.from(event.data as ArrayBuffer)
      if (frame.length === 0) return
      bytes += frame.length
      frames += 1
      input.onPcm(frame)
    }
    socket.onerror = () => done(new Error('WebSocket 出错'))
    socket.onclose = () => {
      /** 已收到 finish 的话这里已经是空操作；没收到就按失败收口，别让调用方干等。 */
      if (finish === 'unknown') done(new Error('连接提前关闭'))
      else done(finish === 'success' ? undefined : new Error(finish))
    }
  })
}

/** 引擎配置存在这儿：换引擎、换嗓子、放 key，都不用改代码。 */
export function voiceEnginePath(): string {
  return join(homedir(), '.dsh', 'ui-copilot', 'voice-engine.json')
}

export interface VoiceEngineConfig {
  /** `deepseek` 走 WS 流式；`edge` 走免费占位。 */
  readonly engine: 'deepseek' | 'edge'
  /** DS 的音色，只有 stella / tide。 */
  readonly voiceId: 'stella' | 'tide'
  /** 没配就用环境变量。 */
  readonly apiKey: string
  /** 这些人是男声（DS 只有两把嗓子，先按这个分）。 */
  readonly maleVoices: readonly string[]
}

/**
 * 读引擎配置。
 *
 * 优先级：环境变量 `DEEPSEEK_API_KEY` > 配置文件里的 `apiKey`。
 * 都没配就**退回 edge**——声音是锦上添花，不能因为没配 key 让她整轮不出声。
 */
export async function voiceEngineOf(): Promise<VoiceEngineConfig> {
  let file: Partial<VoiceEngineConfig> = {}
  try {
    file = JSON.parse(await readFile(voiceEnginePath(), 'utf8')) as Partial<VoiceEngineConfig>
  } catch { /* 没配过 */ }
  const apiKey = process.env.DEEPSEEK_API_KEY ?? (typeof file.apiKey === 'string' ? file.apiKey : '')
  const engine = file.engine === 'edge' || apiKey === '' ? 'edge' : 'deepseek'
  return {
    engine,
    voiceId: file.voiceId === 'tide' ? 'tide' : 'stella',
    apiKey,
    maleVoices: Array.isArray(file.maleVoices) ? file.maleVoices.filter(row => typeof row === 'string') : ['欧阳克'],
  }
}

/**
 * 这个人用哪把嗓子。
 *
 * DS 只有 stella（女）/ tide（男）两把。先按性别分——**撞声是已知代价**，
 * 四个人女声共用一个音色，等声音复刻上线才各自一把。
 *
 * @param config - 引擎配置。
 * @param name - 谁。
 * @returns `stella` 或 `tide`。
 */
export function voiceIdFor(config: VoiceEngineConfig, name: string): 'stella' | 'tide' {
  return config.maleVoices.includes(name) ? 'tide' : config.voiceId
}
