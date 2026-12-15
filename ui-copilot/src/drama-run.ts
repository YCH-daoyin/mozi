/**
 * **把"工序"变成平台会自己做的事。**
 *
 * 这一层之前不存在：分镜表有了、后端有了、打分有了，但**没有一个人/一个按钮
 * 把它跑起来**——每次都是我在 bash 里敲。于是页面上看得到状态，却点不动；
 * 成本记在我嘴里，不记在项目里。这个文件就是把这两件事补上。
 *
 * 三件事，对应三个按钮：
 * 1. `runShots`——拍（一镜或整集），出候选、打分、挑一个、记一笔账
 * 2. `pickCandidate`——换（人不满意机器挑的那张，手点）
 * 3. `composeEpisode`——剪（统一画布、拼接、混音、烧字幕）
 *
 * 三条纪律：
 * - **每一笔都进账本**（tokens 与墙钟毫秒），因为"一集多少钱、多少小时"是产品问题，不是日志
 * - **每干完一件事就落盘**（`saveRun`），页面随时刷新都能看到真进度
 * - **失败不吞**：哪一镜、哪一步、什么错，原样写进账本与 `run.json`
 *
 * @module ui-copilot/drama-run
 */

import { access, copyFile, mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import {
  ACCEPT_AT,
  audit,
  loadProject,
  saveRun,
  scoreCandidate,
  type DramaRun,
  type LedgerEntry,
  type ShotResult,
} from './drama-pipeline.js'
import { probeSeconds } from './drama-backend.js'
import { buildVoiceTrack, dubClip, synthLine } from './drama-dub.js'
import type { GeneratorBackend, VideoDone } from './drama-backends/types.js'

/** 同步调一次外部命令（ffmpeg）。**这里只用它做"补静音"这种一步活。** */
const execFileAsync = async (cmd: string, args: readonly string[]): Promise<{ stdout: string }> => {
  const { execFile } = await import('node:child_process')
  const { promisify } = await import('node:util')
  const run = promisify(execFile)
  return run(cmd, args as string[], { timeout: 120_000 })
}

async function exists(path: string): Promise<boolean> {
  try {
    await access(path)
    return true
  } catch {
    return false
  }
}

/** 往账本上追加一笔。**只追加，不改写。** */
function appendLedger(run: DramaRun, entry: LedgerEntry): LedgerEntry[] {
  return [...(run.ledger ?? []), entry]
}

/** 账本汇总：一共多少 token、多少机器时间、花了多少笔。 */
export interface LedgerSummary {
  readonly entries: readonly LedgerEntry[]
  readonly tokens: number
  readonly ms: number
  readonly failed: number
  /** 按镜头的 token 合计，页面上按镜排序用。 */
  readonly byShot: Readonly<Record<string, number>>
}

/** 算总账。 */
export function summarizeLedger(entries: readonly LedgerEntry[]): LedgerSummary {
  const byShot: Record<string, number> = {}
  let tokens = 0
  let ms = 0
  let failed = 0
  for (const one of entries) {
    tokens += one.tokens
    ms += one.ms
    if (!one.ok) failed += 1
    byShot[one.what] = (byShot[one.what] ?? 0) + one.tokens
  }
  return { entries, tokens, ms, failed, byShot }
}

/**
 * **一镜 4 秒视频要多少 token。**
 *
 * 不是估的：种子（Seedance 2.5）回包里 `usage.total_tokens` 实测
 * 720p 4 秒 = 87,708、480p 草稿 4 秒 = 39,862。**预算闸门靠这两个数说话。**
 */
export const UNIT_TOKENS = { full: 87_708, draft: 39_862 } as const

/** 项目预算（`budget.json`）。没有就是没上限——**没上限不等于没成本，只是没人管**。 */
export interface Budget {
  /** 单次"开拍"最多花多少 token。 */
  readonly maxTokensPerRun?: number
  /** 这一部累计最多花多少。 */
  readonly maxTokensTotal?: number
  /** 为什么这么定，给人看的。 */
  readonly why?: string
}

/** 读预算：读不到就是没上限。 */
export async function readBudget(projectDir: string): Promise<Budget> {
  try {
    const parsed = JSON.parse(await readFile(join(projectDir, 'budget.json'), 'utf8')) as Record<string, unknown>
    return {
      ...typeof parsed.maxTokensPerRun === 'number' ? { maxTokensPerRun: parsed.maxTokensPerRun } : {},
      ...typeof parsed.maxTokensTotal === 'number' ? { maxTokensTotal: parsed.maxTokensTotal } : {},
      ...typeof parsed.why === 'string' ? { why: parsed.why } : {},
    }
  } catch {
    return {}
  }
}

/**
 * 同一个项目的写操作排队。
 *
 * **并发拍片时 `saveRun` 是"铺在旧账上"**，两个 worker 同时写会把对方的镜头结果盖掉。
 * 用一把按项目路径的锁把它们串起来：算可以并行，记账必须串行。
 */
const writeLocks = new Map<string, Promise<unknown>>()

async function withLock<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const prev = writeLocks.get(key) ?? Promise.resolve()
  const next = prev.then(fn, fn)
  writeLocks.set(key, next.catch(() => undefined))
  return next
}

/** 拍一集/一镜的选项。 */
export interface RunOptions {
  /** 只拍这一镜；省略就拍"还没有挑中候选"的全部。 */
  readonly shot?: string
  /** 每镜几个候选。默认 1——**真实例子里每多一个候选就多一份钱**。 */
  readonly perShot?: number
  /** 草稿模式（480p 便宜货），只有支持的服务商认。 */
  readonly draft?: boolean
  /** 已经挑过的也重拍。 */
  readonly force?: boolean
  /** 并发几路。默认 2——再多容易被服务商限流，而且账本会打架。 */
  readonly concurrency?: number
  /** 有台词的镜要不要顺手配音配口型。默认要。 */
  readonly dub?: boolean
  /** 这一次最多花多少 token；不给就用 budget.json 的。 */
  readonly maxTokens?: number
  /** 换一个后端（测试用 demo，线上不传）。 */
  readonly backend?: GeneratorBackend
}

/** 拍一轮的结果。 */
export interface RunReport {
  readonly run: DramaRun
  readonly note: string
  readonly ran: readonly string[]
  readonly skipped: readonly string[]
  readonly tokens: number
  readonly ms: number
  /** 预算不够、中途停下来的原因；空串表示没停。 */
  readonly stopped: string
}

/** 简单并发池：**只并行"算"，不并行"记账"**。 */
async function pool<T>(items: readonly T[], size: number, worker: (item: T, index: number) => Promise<void>): Promise<void> {
  const width = Math.max(1, Math.min(4, size))
  let cursor = 0
  const runners = Array.from({ length: Math.min(width, items.length) }, async () => {
    for (;;) {
      const index = cursor
      cursor += 1
      if (index >= items.length) return
      await worker(items[index]!, index)
    }
  })
  await Promise.all(runners)
}

/**
 * 开拍前先算一遍：**要花多少、上限多少、会不会超**。
 *
 * 为什么单独抽出来：预算超了的时候，用户必须**立刻**看到"要花多少、上限多少"，
 * 而不是点了按钮等十秒再从日志里找到一个 failed。
 */
export interface Preflight {
  readonly ok: boolean
  readonly why: string
  readonly shots: number
  readonly estimate: number
  readonly spent: number
  readonly cap?: number
}

export async function preflightRun(dir: string, options: RunOptions = {}): Promise<Preflight> {
  const files = await loadProject(dir)
  const shots = files.shots ?? []
  const perShot = Math.max(1, Math.min(3, options.perShot ?? 1))
  const targets = options.shot === undefined
    ? shots.filter(shot => options.force === true || (files.run.shots[shot.id]?.picked ?? '') === '')
    : shots.filter(shot => shot.id === options.shot)
  const unit = options.draft === true ? UNIT_TOKENS.draft : UNIT_TOKENS.full
  const estimate = targets.length * perShot * unit
  const spent = summarizeLedger(files.run.ledger ?? []).tokens
  const budget = await readBudget(dir)
  const perRunCap = options.maxTokens ?? budget.maxTokensPerRun
  if (perRunCap !== undefined && estimate > perRunCap) {
    return { ok: false, why: `这一次要花约 ${estimate} tokens，超过单次上限 ${perRunCap}`, shots: targets.length, estimate, spent, cap: perRunCap }
  }
  if (budget.maxTokensTotal !== undefined && spent + estimate > budget.maxTokensTotal) {
    return { ok: false, why: `这一部已花 ${spent}，再加这一次 ${estimate} 会超过总上限 ${budget.maxTokensTotal}`, shots: targets.length, estimate, spent, cap: budget.maxTokensTotal }
  }
  return { ok: true, why: '', shots: targets.length, estimate, spent, ...budget.maxTokensTotal === undefined ? {} : { cap: budget.maxTokensTotal } }
}

/**
 * 拍一轮。
 *
 * 与 `shootAndSelect` 的差别（不是重复造轮子，是需求不一样）：
 * - 按钮按镜点，不该顺带把别的镜也拍了（钱是老板的）
 * - 要记账（tokens + 墙钟），因为"一集多少钱"是产品问题
 * - 有台词的镜顺手配音配口型（`dub`），否则"说话镜"永远比别的镜贵一等
 * - 并发拍，但**记账串行**（同一份 run.json 不能被两个 worker 各写一遍）
 * - **预算闸门**：超了就不开拍，或者拍到一半停下来说明原因
 */
export async function runShots(dir: string, options: RunOptions = {}): Promise<RunReport> {
  let files = await loadProject(dir)
  if (files.shots === undefined) throw new Error('没有 shots.json（分镜还没交）')
  if (files.cast === undefined) throw new Error('没有 cast.json（还没选角）')
  const verdict = audit(files)
  if (!['shoot', 'select', 'repair', 'compose'].includes(verdict.stage)) {
    throw new Error(`卡在 ${verdict.stage}：${verdict.blocked.slice(0, 3).join('；')}`)
  }

  const shots = files.shots
  const perShot = Math.max(1, Math.min(3, options.perShot ?? 1))
  const backend = options.backend
  if (backend === undefined) throw new Error('没给后端（路由必须显式挑一个）')

  const targets = options.shot === undefined
    ? shots.filter(shot => options.force === true || (files.run.shots[shot.id]?.picked ?? '') === '')
    : shots.filter(shot => shot.id === options.shot)
  if (targets.length === 0) {
    const settled = await saveRun(files, { state: 'idle', progress: verdict.progress, stage: verdict.stage })
    return { run: settled, note: '没有要拍的镜（都拍过了）', ran: [], skipped: shots.map(s => s.id), tokens: 0, ms: 0, stopped: '' }
  }

  /** 预算闸门：**先算再做，不是做完了发现超了。** */
  const budget = await readBudget(dir)
  const unit = options.draft === true ? UNIT_TOKENS.draft : UNIT_TOKENS.full
  const estimate = targets.length * perShot * unit
  const spentSoFar = summarizeLedger(files.run.ledger ?? []).tokens
  const perRunCap = options.maxTokens ?? budget.maxTokensPerRun
  if (perRunCap !== undefined && estimate > perRunCap) {
    throw new Error(`这一次要花约 ${estimate} tokens，超过单次上限 ${perRunCap}（budget.json）。`
      + `要么改镜头范围，要么改预算。`)
  }
  if (budget.maxTokensTotal !== undefined && spentSoFar + estimate > budget.maxTokensTotal) {
    throw new Error(`这一部已花 ${spentSoFar}，再加这一次的 ${estimate} 会超过总上限 ${budget.maxTokensTotal}。`)
  }

  const ran: string[] = []
  let tokensTotal = 0
  let msTotal = 0
  let stopReason = ''

  await pool(targets, options.concurrency ?? 2, async shot => {
    if (stopReason !== '') return
    /** 拍到一半也可能超总预算——**每一镜开工前再算一次**。 */
    if (budget.maxTokensTotal !== undefined && spentSoFar + tokensTotal + perShot * unit > budget.maxTokensTotal) {
      stopReason = `总预算 ${budget.maxTokensTotal} 用完（已花 ${spentSoFar + tokensTotal}），剩下的镜没拍`
      return
    }

    const candDir = join(dir, 'cands', shot.id)
    await mkdir(candDir, { recursive: true })
    const castName = shot.cast[0]
    const frameCandidates = castName === undefined ? [] : [
      join(dir, 'assets', 'characters', castName, 'front.png'),
      join(dir, 'assets', 'scenes', shot.scene, 'day.png'),
      join(dir, 'assets', 'scenes', shot.scene, 'night.png'),
    ]
    let firstFrame: string | undefined
    for (const path of frameCandidates) {
      if (await exists(path)) { firstFrame = path; break }
    }

    const prevIndex = shots.findIndex(one => one.id === shot.id) - 1
    const prevShot = prevIndex >= 0 ? shots[prevIndex] : undefined
    const prevSaw = prevShot === undefined ? '' : (files.run.shots[prevShot.id]?.saw ?? '')
    const prompt = prevSaw === ''
      ? `${shot.size}｜${shot.motion}｜${shot.action}`
      : `${shot.size}｜${shot.motion}｜${shot.action}\n上一镜拍成：${prevSaw}`

    const cands: string[] = []
    let shotTokens = 0
    let shotMs = 0
    for (let i = 0; i < perShot; i += 1) {
      const out = join(candDir, `c${i + 1}.mp4`)
      const startedAt = Date.now()
      let done: VideoDone | void = undefined
      let failure = ''
      try {
        done = await backend.video({
          prompt, firstFrame, seconds: shot.dur, out,
          ...options.draft === undefined ? {} : { draft: options.draft },
        })
      } catch (error) {
        failure = String(error).slice(0, 300)
      }
      const ms = Date.now() - startedAt
      const tokens = (done as VideoDone | undefined)?.tokens ?? 0
      shotTokens += tokens
      shotMs += ms
      await withLock(dir, async () => {
        const current = await loadProject(dir)
        await saveRun(current, { ledger: appendLedger(current.run, {
          what: shot.id, kind: 'video', by: backend.id, tokens, ms, ok: failure === '', at: Date.now(),
          ...failure === '' ? {} : { note: failure },
        }) })
      })
      if (failure !== '') throw new Error(`${shot.id} 出片失败：${failure}`)
      cands.push(out.slice(dir.length + 1))
    }

    let best: { path: string; total: number; scores: Record<string, number>; why: string; saw: string } | undefined
    for (const cand of cands) {
      const abs = join(dir, cand)
      const measured = await probeSeconds(abs)
      const scored = await scoreCandidate(backend, { shot, prev: prevShot, firstFrame, cand: abs, measured })
      if (best === undefined || scored.total > best.total) best = { path: cand, ...scored }
    }
    if (best === undefined) throw new Error(`${shot.id} 一个候选都没打上分`)

    await mkdir(join(dir, 'picked'), { recursive: true })
    const pickedRel = `picked/${shot.id}.mp4`
    await copyFile(join(dir, best.path), join(dir, pickedRel))

    /**
     * **有台词就顺手配音 + 对口型。**
     *
     * 为什么放在这里而不是另开一个"配音"按钮：说话镜和别的镜的区别只是
     * "多两步"，不该让操作的人每次都记得点第二次。失败了也记账，片子照样能用。
     */
    if (options.dub !== false && shot.line !== undefined) {
      const wavRaw = join(dir, 'assets', 'voice', `${shot.id}.wav`)
      const said = await synthLine({ text: shot.line.text, who: shot.line.who, out: wavRaw, projectDir: dir })
      await withLock(dir, async () => {
        const current = await loadProject(dir)
        await saveRun(current, { ledger: appendLedger(current.run, {
          what: shot.id, kind: 'tts', by: 'edge-tts', tokens: 0, ms: said.ms, ok: said.ok,
          note: said.why, at: Date.now(),
        }) })
      })
      if (said.ok) {
        /** 台词通常比画面短：补静音到画面长度，wav2lip 才会按画面长度出片。 */
        const wavPad = join(dir, 'assets', 'voice', `${shot.id}-pad.wav`)
        try {
          await execFileAsync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-i', wavRaw,
            '-af', `apad=whole_dur=${Math.max(0.5, shot.dur)}`, '-ar', '48000', '-ac', '1', wavPad])
          const dubbed = join(dir, 'picked', `${shot.id}-dub.mp4`)
          const lip = await dubClip({ video: join(dir, pickedRel), audio: wavPad, out: dubbed })
          await withLock(dir, async () => {
            const current = await loadProject(dir)
            await saveRun(current, { ledger: appendLedger(current.run, {
              what: shot.id, kind: 'dub', by: 'wav2lip(cpu)', tokens: 0, ms: lip.ms, ok: lip.ok,
              note: lip.why, at: Date.now(),
            }) })
          })
          if (lip.ok) await copyFile(dubbed, join(dir, pickedRel))
        } catch (error) {
          await withLock(dir, async () => {
            const current = await loadProject(dir)
            await saveRun(current, { ledger: appendLedger(current.run, {
              what: shot.id, kind: 'dub', by: 'wav2lip(cpu)', tokens: 0, ms: 0, ok: false,
              note: String(error).slice(0, 200), at: Date.now(),
            }) })
          })
        }
      }
    }

    /** 记账串行：读最新的、合并、写回。**不能拿循环开始时的快照覆盖。** */
    await withLock(dir, async () => {
      const current = await loadProject(dir)
      const results: Record<string, ShotResult> = {
        ...current.run.shots,
        [shot.id]: {
          cands,
          picked: pickedRel,
          scores: best.scores,
          total: best.total,
          accepted: best.total >= ACCEPT_AT,
          repairs: (current.run.shots[shot.id]?.repairs ?? 0) + (options.force === true ? 1 : 0),
          why: best.why,
          saw: best.saw,
        },
      }
      const observations = Object.entries(results).map(([id, row]) => ({
        shot: id, saw: row.saw, score: row.total, accepted: row.accepted,
      }))
      const after = audit({ ...current, run: { ...current.run, shots: results } })
      await saveRun(current, {
        stage: after.stage, state: 'running', progress: after.progress, shots: results, observations,
      })
    })
    ran.push(shot.id)
    tokensTotal += shotTokens
    msTotal += shotMs
  })

  files = await loadProject(dir)
  const after = audit(files)
  const finalRun = await saveRun(files, {
    stage: after.stage,
    state: stopReason === '' ? 'idle' : 'paused',
    progress: after.progress,
  })
  return {
    run: finalRun,
    note: `拍了 ${ran.length} 镜，${tokensTotal} tokens，${(msTotal / 1000).toFixed(0)} 秒`
      + (stopReason === '' ? '' : `；中途停：${stopReason}`),
    ran,
    skipped: shots.filter(shot => !ran.includes(shot.id)).map(shot => shot.id),
    tokens: tokensTotal,
    ms: msTotal,
    stopped: stopReason,
  }
}

/**
 * 人手动挑一个候选。
 *
 * 为什么要有这个：机器挑的是"加权分最高的"，但**分高不等于好看**——
 * 表情差一点、手歪一点，分数看不出来，眼睛看得出来。
 */
export async function pickCandidate(dir: string, shotId: string, candRel: string): Promise<DramaRun> {
  const files = await loadProject(dir)
  if (files.shots === undefined) throw new Error('没有 shots.json')
  const shot = files.shots.find(one => one.id === shotId)
  if (shot === undefined) throw new Error(`没有这一镜：${shotId}`)
  const row = files.run.shots[shotId]
  if (row === undefined) throw new Error(`${shotId} 还没拍过，没有候选可挑`)
  const normalized = candRel.startsWith('cands/') ? candRel : `cands/${shotId}/${candRel.replace(/^.*\//, '')}`
  if (!(await exists(join(files.dir, normalized)))) throw new Error(`找不到这个候选：${normalized}`)

  await mkdir(join(files.dir, 'picked'), { recursive: true })
  const pickedRel = `picked/${shotId}.mp4`
  await copyFile(join(files.dir, normalized), join(files.dir, pickedRel))

  const results: Record<string, ShotResult> = {
    ...files.run.shots,
    [shotId]: { ...row, picked: pickedRel, cands: row.cands.length > 0 ? row.cands : [normalized] },
  }
  const after = audit({ ...files, run: { ...files.run, shots: results } })
  return saveRun(files, {
    shots: results,
    stage: after.stage,
    progress: after.progress,
    state: 'idle',
    ledger: appendLedger(files.run, {
      what: shotId, kind: 'pick', by: 'human', tokens: 0, ms: 0, ok: true,
      note: `改挑 ${normalized}`, at: Date.now(),
    }),
  })
}

/**
 * 单独给某一镜重配音 + 重对口型。
 *
 * 为什么要单独一条：**"词写错了"和"脸拍砸了"是两件事。**
 * 改一句台词不该把 8.8 万 tokens 的镜头重拍一遍。
 */
export async function dubShot(dir: string, shotId: string): Promise<{ ok: boolean; why: string; ms: number }> {
  const files = await loadProject(dir)
  const shot = files.shots?.find(one => one.id === shotId)
  if (shot === undefined) throw new Error(`没有这一镜：${shotId}`)
  if (shot.line === undefined) throw new Error(`${shotId} 没有台词，不需要配音`)
  const pickedRel = files.run.shots[shotId]?.picked ?? ''
  if (pickedRel === '') throw new Error(`${shotId} 还没拍过，没有画面可配`)
  const startedAt = Date.now()

  const wavRaw = join(dir, 'assets', 'voice', `${shotId}.wav`)
  const said = await synthLine({ text: shot.line.text, who: shot.line.who, out: wavRaw, projectDir: dir })
  await withLock(dir, async () => {
    const current = await loadProject(dir)
    await saveRun(current, { ledger: appendLedger(current.run, {
      what: shotId, kind: 'tts', by: 'edge-tts', tokens: 0, ms: said.ms, ok: said.ok, note: said.why, at: Date.now(),
    }) })
  })
  if (!said.ok) return { ok: false, why: said.why, ms: Date.now() - startedAt }

  const wavPad = join(dir, 'assets', 'voice', `${shotId}-pad.wav`)
  await execFileAsync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-i', wavRaw,
    '-af', `apad=whole_dur=${Math.max(0.5, shot.dur)}`, '-ar', '48000', '-ac', '1', wavPad])
  const dubbed = join(dir, 'picked', `${shotId}-dub.mp4`)
  const lip = await dubClip({ video: join(dir, pickedRel), audio: wavPad, out: dubbed })
  await withLock(dir, async () => {
    const current = await loadProject(dir)
    await saveRun(current, { ledger: appendLedger(current.run, {
      what: shotId, kind: 'dub', by: 'wav2lip(cpu)', tokens: 0, ms: lip.ms, ok: lip.ok, note: lip.why, at: Date.now(),
    }) })
  })
  if (lip.ok) await copyFile(dubbed, join(dir, pickedRel))
  return { ok: lip.ok, why: lip.why, ms: Date.now() - startedAt }
}

/** 剪片选项。 */
export interface ComposeOptions {
  /** 目标画布。默认竖屏 720×1080。 */
  readonly width?: number
  readonly height?: number
  /** 烧字幕。默认真——台词在字幕里是短剧的常态。 */
  readonly subtitles?: boolean
  /** 音轨（项目内相对路径）。省略时自动找 `assets/voice/mix.wav`。 */
  readonly audio?: string
  readonly ffmpeg?: string
}

/** 剪完的结果。 */
export interface ComposeReport {
  readonly final: string
  readonly seconds: number
  readonly frames: number
  readonly ms: number
}

/**
 * 剪成片：统一画布 → 拼接 → 混音 → 烧字幕。
 *
 * 为什么要统一画布：来源可能是 480p 草稿、720p 正式、甚至静帧生成的片子，
 * 尺寸不一致时 `concat -c copy` 会在接缝处花屏。**重编码几十秒，换"一定出得来"。**
 */
export async function composeEpisode(dir: string, options: ComposeOptions = {}): Promise<ComposeReport> {
  const { execFile } = await import('node:child_process')
  const { promisify } = await import('node:util')
  const { mkdtemp } = await import('node:fs/promises')
  const { tmpdir } = await import('node:os')
  const runFfmpeg = promisify(execFile)
  const ffmpeg = options.ffmpeg ?? 'ffmpeg'
  const width = options.width ?? 720
  const height = options.height ?? 1080

  const files = await loadProject(dir)
  if (files.shots === undefined || files.shots.length === 0) throw new Error('没有镜头表，剪不了')
  const startedAt = Date.now()

  const tmp = await mkdtemp(join(tmpdir(), 'drama-cut-'))
  const parts: string[] = []
  /** 每一镜在成片里的起点（秒），算字幕时间用。 */
  const starts: number[] = []
  let cursor = 0

  for (const [index, shot] of files.shots.entries()) {
    const rel = files.run.shots[shot.id]?.picked ?? ''
    if (rel === '') throw new Error(`${shot.id} 还没挑中，剪不了`)
    const src = join(files.dir, rel)
    if (!(await exists(src))) throw new Error(`${shot.id} 的挑中文件不在了：${rel}`)
    const out = join(tmp, `p${String(index).padStart(2, '0')}.mp4`)
    const frames = Math.max(1, Math.round(shot.dur * 24))
    await runFfmpeg(ffmpeg, [
      '-hide_banner', '-loglevel', 'error', '-y',
      '-i', src,
      '-vf', `tpad=stop_mode=clone:stop_duration=1,scale=${width}:${height}:force_original_aspect_ratio=decrease,`
        + `pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2:color=black,setsar=1,fps=24`,
      '-frames:v', String(frames),
      '-c:v', 'libx264', '-crf', '18', '-preset', 'medium', '-pix_fmt', 'yuv420p', '-an', out,
    ])
    parts.push(out)
    starts.push(cursor)
    cursor += shot.dur
  }

  const listFile = join(tmp, 'list.txt')
  await writeFile(listFile, `${parts.map(one => `file '${one}'`).join('\n')}\n`, 'utf8')
  const silent = join(tmp, 'silent.mp4')
  await runFfmpeg(ffmpeg, [
    '-hide_banner', '-loglevel', 'error', '-y',
    '-f', 'concat', '-safe', '0', '-i', listFile,
    '-c:v', 'libx264', '-crf', '18', '-pix_fmt', 'yuv420p', '-an', silent,
  ])

  /**
   * 音轨：显式给的 → `assets/voice/mix.wav`（有人做了音乐就用它）→
   * **用每句台词的 wav 现拼一条**（`dub` 那一步已经把每句存成 `assets/voice/<镜号>.wav`）。
   * 三样都没有就无声——**不编一条假音轨**。
   */
  let audioRel = options.audio ?? (await exists(join(files.dir, 'assets', 'voice', 'mix.wav')) ? 'assets/voice/mix.wav' : '')
  if (audioRel === '') {
    const lines: { at: number; file: string }[] = []
    for (const [index, shot] of files.shots.entries()) {
      if (shot.line === undefined) continue
      const wav = join(files.dir, 'assets', 'voice', `${shot.id}.wav`)
      if (await exists(wav)) lines.push({ at: starts[index]!, file: wav })
    }
    if (lines.length > 0) {
      const built = join(files.dir, 'assets', 'voice', 'mix-auto.wav')
      const made = await buildVoiceTrack({ lines, seconds: cursor, out: built })
      if (made.ok) audioRel = 'assets/voice/mix-auto.wav'
    }
  }
  const audioAbs = audioRel === '' ? '' : join(files.dir, audioRel)
  const withAudio = join(tmp, 'with-audio.mp4')
  if (audioAbs !== '' && await exists(audioAbs)) {
    await runFfmpeg(ffmpeg, [
      '-hide_banner', '-loglevel', 'error', '-y',
      '-i', silent, '-i', audioAbs,
      '-c:v', 'copy', '-c:a', 'aac', '-b:a', '192k', '-shortest', withAudio,
    ])
  } else {
    await copyFile(silent, withAudio)
  }

  const outDir = join(files.dir, 'out')
  await mkdir(outDir, { recursive: true })
  const final = join(outDir, 'final.mp4')

  /** 字幕：每句台词落在它自己那一镜里。**只烧有台词的镜。** */
  const font = '/usr/share/fonts/opentype/noto/NotoSansCJK-Bold.ttc'
  const drawTexts: string[] = []
  if (options.subtitles !== false && await exists(font)) {
    for (const [index, shot] of files.shots.entries()) {
      if (shot.line === undefined) continue
      const from = starts[index]! + 0.3
      const to = starts[index]! + Math.max(0.6, shot.dur - 0.2)
      const text = shot.line.text.replace(/[':\\]/g, ' ')
      drawTexts.push(
        `drawtext=fontfile=${font}:text='${text}':fontcolor=white:fontsize=34:`
        + `box=1:boxcolor=black@0.45:boxborderw=12:x=(w-text_w)/2:y=h-140:enable='between(t,${from.toFixed(2)},${to.toFixed(2)})'`,
      )
    }
  }
  if (drawTexts.length === 0) {
    await copyFile(withAudio, final)
  } else {
    await runFfmpeg(ffmpeg, [
      '-hide_banner', '-loglevel', 'error', '-y',
      '-i', withAudio, '-vf', drawTexts.join(','),
      '-c:v', 'libx264', '-crf', '18', '-pix_fmt', 'yuv420p', '-c:a', 'copy', final,
    ])
  }

  const seconds = await probeSeconds(final)
  const ms = Date.now() - startedAt
  const frames = Math.round(seconds * 24)
  const after = audit(await loadProject(dir))
  await saveRun(files, {
    stage: 'compose',
    state: 'done',
    progress: 100,
    ledger: appendLedger(files.run, {
      what: 'compose', kind: 'compose', by: 'ffmpeg', tokens: 0, ms, ok: true,
      note: `${width}×${height} · ${parts.length} 镜 · 字幕${drawTexts.length} 句 · 音轨${audioAbs === '' ? '无' : '有'}`, at: Date.now(),
    }),
  })
  void after
  return { final, seconds, frames, ms }
}

/** 读一份账本（页面用）。 */
export async function readLedger(dir: string): Promise<LedgerSummary & { run: DramaRun }> {
  const files = await loadProject(dir)
  return { ...summarizeLedger(files.run.ledger ?? []), run: files.run }
}

/** 把外部已经做好的片子登记进 `picked/`，让平台知道"这一镜有了"。 */
export async function adoptClip(dir: string, shotId: string, sourceAbs: string): Promise<DramaRun> {
  const files = await loadProject(dir)
  if (files.shots === undefined) throw new Error('没有 shots.json')
  if (!(await exists(sourceAbs))) throw new Error(`找不到文件：${sourceAbs}`)
  await mkdir(join(files.dir, 'picked'), { recursive: true })
  const pickedRel = `picked/${shotId}.mp4`
  await copyFile(sourceAbs, join(files.dir, pickedRel))
  const results: Record<string, ShotResult> = {
    ...files.run.shots,
    [shotId]: {
      cands: [`picked/${shotId}.mp4`],
      picked: pickedRel,
      scores: files.run.shots[shotId]?.scores ?? {},
      total: files.run.shots[shotId]?.total ?? -1,
      accepted: true,
      repairs: files.run.shots[shotId]?.repairs ?? 0,
      why: '人工验收（没走机器四维）',
      saw: '人工验收：看过片子，接受这一镜',
    },
  }
  const after = audit({ ...files, run: { ...files.run, shots: results } })
  return saveRun(files, { shots: results, stage: after.stage, progress: after.progress })
}

/** 读 run.json 原始文本（页面上"账本"那一栏要原始的）。 */
export async function readRunJson(dir: string): Promise<string> {
  return readFile(join(dir, 'run.json'), 'utf8')
}
