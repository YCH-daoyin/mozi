/**
 * **短剧流水线：只做三件事——验、记、推。**
 *
 * 不生成内容。内容由六个 agent 各自写文件，这里只干：
 * 1. **验**：这一环交出来的东西，够不够下一环用（`checkStory` / `checkShots` / 数文件）
 * 2. **记**：每镜几个候选、挑的是哪个、得了多少分、接受没有（`run.json`）
 * 3. **推**：验收过了就进下一环，没过就停在原地并说清卡在哪
 *
 * 为什么这么分（外面怎么做的）：
 * DramaAgent 也是"脚本编排 + 模型只负责生成"，ChatDev 把每一步的输入输出钉死。
 * 反过来的做法——让 agent 自己说"我做完了"——已经在 SEMAP 里被量过：
 * 多 agent 失败里最大一类就是 **verification 缺位**。
 *
 * **所以这里的规矩是：谁写的文件谁负责，但"合格不合格"由代码说。**
 *
 * @module ui-copilot/drama-pipeline
 */

import { mkdir, readFile, writeFile, access } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import {
  checkStory,
  checkShots,
  checkCoverage,
  missingAssets,
  type CastEntry,
  type DramaShot,
  type Story,
} from './drama.js'
import { demoBackend, probeSeconds, type GeneratorBackend } from './drama-backend.js'

/** 流水线的八个阶段，按顺序。 */
export const STAGES = ['plan', 'cast', 'board', 'art', 'shoot', 'select', 'repair', 'compose'] as const
export type Stage = typeof STAGES[number]

/**
 * 一镜的观测：**评估员实际看到了什么**，不是剧本想要什么。
 *
 * 为什么这一栏必须有（照 DramaAgent，arXiv 2610.00097 抄的）：
 * 它的账本里写着 `observed_summary`，注释是
 * "Observations, not the desired script, drive the accepted story state."
 *
 * 差在哪：传剧本，第二场就照着"应该发生什么"走；传观测，才照着"真的发生了什么"走。
 * **这两者差之毫厘，十集之后是完全不同的片子。**
 */
export interface Observation {
  readonly shot: string
  /** 这一段实际拍成了什么样（一句话）。 */
  readonly saw: string
  readonly score: number
  readonly accepted: boolean
}

/** 任务状态。用来筛选、重试、以及"重启之后这些哪些没跑完"。 */
export type RunState = 'idle' | 'running' | 'paused' | 'failed' | 'done'

/** 一镜的结果账。 */
export interface ShotResult {
  /** 候选文件（相对项目目录）。 */
  readonly cands: readonly string[]
  /** 挑中的那个；还没挑就是空串。 */
  readonly picked: string
  /** 四维 + 加权总分。 */
  readonly scores: Readonly<Record<string, number>>
  /** 总分。 */
  readonly total: number
  /** 过没过 0.80 的线。没过也允许往下走，但要记下来。 */
  readonly accepted: boolean
  /** 修了几轮。 */
  readonly repairs: number
  /** 为什么没过——写给下一轮修复的人看，不是写给老板看。 */
  readonly why: string
  /** 实际观测摘要。下一镜读它，不读剧本。 */
  readonly saw: string
}

/**
 * `run.json`：进度账本。**只由平台写，agent 不碰。**
 *
 * `progress` 和 `state` 是照 MoneyPrinterTurbo（145k star）补的：
 * 它的 `BaseState` 里 `update_task(task_id, state, progress=0, **kwargs)`
 * 把进度当成**一等公民**，还有分页和 `list_task_ids` 供启动恢复。
 *
 * 我们原来只有 `stage`，回答不了"这一部跑到百分之几了"——
 * 而人最想知道的恰恰是这个。
 */
export interface DramaRun {
  readonly id: string
  readonly stage: Stage
  /** 0-100。**不是"跑到哪算哪"，是算得出来的数。** */
  readonly progress: number
  readonly state: RunState
  /** 每个镜头 id → 结果。 */
  readonly shots: Readonly<Record<string, ShotResult>>
  /** 每镜实际观测到的。下一镜读它。 */
  readonly observations: readonly Observation[]
  /**
   * **账本：每一次动手花的钱和时间。**
   *
   * 为什么它必须落在项目里，而不是我嘴里：
   * 一集 45 镜靠人记必然记错，而"这集花了多少"是唯一能拿来定价的数。
   * 只追加不改写——**改过的账不叫账。**
   */
  readonly ledger?: readonly LedgerEntry[]
  readonly updatedAt: number
}

/** 一笔开销。出镜、重拍、合成各记一笔。 */
export interface LedgerEntry {
  /** 记给谁：`s03` / `compose` / `pick`。 */
  readonly what: string
  /** 做了什么：`video` / `image` / `score` / `compose` / `pick`。 */
  readonly kind: string
  /** 谁干的：后端 id（`seedance+vision` / `demo` / `ffmpeg`）。 */
  readonly by: string
  /** 花了多少 token。纯本地工序记 0。 */
  readonly tokens: number
  /** 墙钟毫秒。**这才是产能的真数字**——tokens 只说明花了多少钱，不说明等了多久。 */
  readonly ms: number
  readonly ok: boolean
  readonly note?: string
  readonly at: number
}

/** 四维权重。取自 DramaAgent 论文默认值，别自己拍——这组数是他们调过的。 */
export const WEIGHTS = {
  identity: 0.35,
  semantic: 0.30,
  temporal: 0.20,
  audiovisual: 0.15,
} as const

/** 过线标准。同样取自 DramaAgent。 */
export const ACCEPT_AT = 0.8

/** 一个项目在磁盘上的样子。 */
export interface ProjectFiles {
  readonly dir: string
  readonly brief: string
  readonly story?: Story | undefined
  readonly cast?: CastEntry[] | undefined
  readonly shots?: DramaShot[] | undefined
  readonly run: DramaRun
  /** 已有资产的相对路径（`assets/` 下）。 */
  readonly have: string[]
}

async function exists(path: string): Promise<boolean> {
  try {
    await access(path)
    return true
  } catch {
    return false
  }
}

async function readJson<T>(path: string): Promise<T | undefined> {
  try {
    return JSON.parse(await readFile(path, 'utf8')) as T
  } catch {
    return undefined
  }
}

/**
 * 把一个项目从磁盘读回来。
 *
 * **读不到的文件就是 `undefined`，不当成错。** 因为"还没写"是流水线的正常状态：
 * 刚开工时除了 brief 什么都没有。把它当错，第一次跑就红一片。
 */
export async function loadProject(dir: string): Promise<ProjectFiles> {
  const root = resolve(dir)
  await mkdir(join(root, 'assets'), { recursive: true })
  const brief = await readFile(join(root, 'brief.md'), 'utf8').catch(() => '')
  const story = await readJson<Story>(join(root, 'story.json'))
  const cast = await readJson<CastEntry[]>(join(root, 'cast.json'))
  const shots = await readJson<DramaShot[]>(join(root, 'shots.json'))
  const stored = await readJson<DramaRun>(join(root, 'run.json'))
  /**
   * **账本会升级，得能吃旧账。**
   *
   * 加 `progress` / `state` / `observations` 之前写下的 run.json 没有这三样，
   * 直接 `stored ?? 默认` 会让它们变 `undefined`——页面上就是一片空白，
   * 而磁盘上的账其实是好的。
   *
   * 所以用"默认值铺底、旧账覆盖"：旧账有的用旧的，没有的用默认。
   * `id` 和 `shots` 不能被默认值盖掉，`updatedAt` 也一样。
   */
  const fallback = {
    id: root.split('/').pop() ?? 'drama',
    stage: 'plan' as Stage,
    progress: 0,
    state: 'idle' as const,
    shots: {},
    observations: [] as readonly Observation[],
    updatedAt: Date.now(),
  }
  const run: DramaRun = stored === undefined ? fallback : { ...fallback, ...stored }
  const have = await listAssets(root)
  return { dir: root, brief, story, cast, shots, run, have }
}

/** 列出 `assets/` 下已有的文件（相对 `assets/`）。 */
async function listAssets(root: string): Promise<string[]> {
  const { readdir } = await import('node:fs/promises')
  const out: string[] = []
  const walk = async (rel: string): Promise<void> => {
    const items = await readdir(join(root, 'assets', rel), { withFileTypes: true }).catch(() => [])
    for (const item of items) {
      const next = rel === '' ? item.name : `${rel}/${item.name}`
      if (item.isDirectory()) await walk(next)
      else out.push(next)
    }
  }
  await walk('')
  return out.sort()
}

/**
 * 算出现在真正该干哪一环，以及卡在哪。
 *
 * **不看 `run.json` 里写的 stage，从头数一遍。**
 * 为什么：账本会撒谎——agent 可能退回去改了 `story.json`，也可能有人手删了文件。
 * 每轮重数一次，多花几毫秒，少一次"半夜发现拍了个空"。
 *
 * `blocked` 和 `warn` 的区别是**能不能往下走**：
 * - `blocked` 非空 = 走不了（下游没有它就没法开工）
 * - `warn` 非空 = 能走，但会出问题（"病人"这个角还没人演，脸会飘）
 *
 * 为什么不全算成 blocked：**"没定妆图"是一种合法的生产模式**，不是错误。
 * DramaAgent 里 `reference` 也是可选的——不给就纯文生视频，代价只是脸不固定。
 * 把它当错误拦下来，等于禁止拍"只拍手和背影"的镜头。
 *
 * @param files - 读回来的项目。
 * @returns `stage` 是能走到的最远一环；`blocked` 挡住它；`warn` 是走得了但得知道的事。
 */
export function audit(files: ProjectFiles): { stage: Stage; blocked: string[]; warn: string[]; progress: number } {
  const warn: string[] = []
  /**
   * 说得出"跑到百分之几"。
   *
   * 照 MoneyPrinterTurbo 的做法（它的 `update_task(task_id, state, progress)`）：
   * 进度跟状态一样是一等公民。我们原来只有 stage，
   * 而人最想知道的是"还有多少"。
   */
  const at = (...args: [Stage, string[], string[]?]): { stage: Stage; blocked: string[]; warn: string[]; progress: number } => {
    const [stage, blocked, extraWarn] = args
    const base: Record<Stage, number> = {
      plan: 5, cast: 12, board: 25, art: 40, shoot: 55, select: 70, repair: 85, compose: 95,
    }
    return { stage, blocked, warn: extraWarn ?? warn, progress: base[stage] }
  }
  if (files.brief.trim() === '') {
    return at('plan', ['没有 brief.md（用户那句话没落下来）'])
  }
  if (files.story === undefined) return at('plan', ['没有 story.json（编剧还没交）'])
  const storyIssues = checkStory(files.story)
  if (storyIssues.length > 0) return at('plan', storyIssues)

  if (files.cast === undefined) return at('cast', ['没有 cast.json（制片还没选角）'])
  /**
   * **只拦"一个都没选"。**
   *
   * 部分角色空着是常态：老板还没挑人、或者这一版压根不拍他的正脸。
   * 拦下来等于逼他先捏个演员出来，可那个演员没人要演。
   * 空着的那几个，到美术那一环会变成 `warn`。
   */
  if (files.cast.length > 0 && files.cast.every(entry => entry.actor.trim() === '')) {
    return at('cast', ['一个演员都还没选'])
  }

  if (files.shots === undefined) return at('board', ['没有 shots.json（分镜还没交）'])
  const shotIssues = checkShots(files.shots, files.cast)
  if (shotIssues.length > 0) return at('board', shotIssues)
  /** 剧本里的台词有没有全部落进镜头表。两个文件各自都对，也可能漏。 */
  const uncovered = checkCoverage(files.story, files.shots)
  if (uncovered.length > 0) return at('board', uncovered)

  const missing = missingAssets(files.shots, files.cast, files.have)
  /** `（还没选演员）X` 是美术干不了的那一半——它归选角，不归美术。 */
  const uncast = missing.filter(one => one.startsWith('（还没选演员）'))
  const lacks = missing.filter(one => !one.startsWith('（还没选演员）'))
  warn.push(...uncast.map(one => one.replace('（还没选演员）', '「') + '」还没人演，这一版拍他的时候脸不会固定'))
  if (lacks.length > 0) return at('art', lacks.map(one => `缺资产：${one}`))

  /** 到这儿镜头表定了。往下看每一镜有没有候选。 */
  const noCand = files.shots.filter(shot => (files.run.shots[shot.id]?.cands.length ?? 0) === 0)
  if (noCand.length > 0) {
    return at('shoot', noCand.map(shot => `${shot.id}：还没出候选`))
  }

  const noPick = files.shots.filter(shot => (files.run.shots[shot.id]?.picked ?? '') === '')
  if (noPick.length > 0) {
    return at('select', noPick.map(shot => `${shot.id}：有候选但还没挑`))
  }

  /** 挑完了，但可能有没达标的——那要进修复。`keep_best` 记过账的不再拦。 */
  const lowScore = files.shots.filter(shot => {
    const result = files.run.shots[shot.id]
    return result !== undefined && !result.accepted && result.repairs === 0
  })
  if (lowScore.length > 0) {
    return at('repair', lowScore.map(shot => {
      const result = files.run.shots[shot.id]!
      return `${shot.id}：${result.total.toFixed(2)} 分，差在哪——${result.why}`
    }))
  }

  return { stage: 'compose', blocked: [], warn, progress: 95 }
}

/** 写回 `run.json`。**原子写**：先落临时文件再改名，断电不会留半个账本。 */
export async function saveRun(files: ProjectFiles, patch: Partial<DramaRun>): Promise<DramaRun> {
  const next: DramaRun = { ...files.run, ...patch, updatedAt: Date.now() }
  const path = join(files.dir, 'run.json')
  await mkdir(dirname(path), { recursive: true })
  const tmp = `${path}.tmp`
  await writeFile(tmp, `${JSON.stringify(next, null, 2)}\n`, 'utf8')
  const { rename } = await import('node:fs/promises')
  await rename(tmp, path)
  return next
}

/** 打分用的上下文：这一镜、上一镜、资产清单。 */
export interface ScoreContext {
  readonly shot: DramaShot
  readonly prev?: DramaShot | undefined
  /**
   * **上一镜挑中的那张**（不是剧本，是实际拍成的样子）。
   *
   * 有了它，"接不接得上"才能让 VLM 真的看——而不是只看时长对不对。
   * 这是 DramaAgent 那句 "observations, not the desired script" 的落点：
   * **连续性靠的是上一镜实际的样子，不是上一镜本该的样子。**
   */
  readonly prevFrame?: string | undefined
  /** 首帧图（定妆图或场景图）的绝对路径。 */
  readonly firstFrame?: string | undefined
  /** 候选文件绝对路径。 */
  readonly cand: string
  /** 候选的实际时长（量出来的）。 */
  readonly measured: number
}

/**
 * 给一个候选打分。
 *
 * **能算的绝不问模型。** 四条里有三条是纯计算：
 * - `identity`：首帧图在不在（在 = 脸有据可依；不在 = 这条根本没法判同一个人）
 * - `temporal`：量出来的时长跟要的差多少
 * - `audiovisual`：这一镜放不放得下它的台词
 *
 * 只有 `semantic` 真要"看画面像不像剧本"，那才交给后端。
 * 第一版连 `semantic` 也先用结构判（action 写了没有、镜头表里这一镜的信息全不全），
 * **因为 demo 后端出的是纯色片，拿去问模型"像不像"只会得到一个随机数。**
 */
export async function scoreCandidate(
  backend: GeneratorBackend,
  ctx: ScoreContext,
): Promise<{ scores: Record<string, number>; total: number; why: string; saw: string }> {
  const scores: Record<string, number> = {}

  /**
   * **不拍脸的镜头，identity 不参与打分。**
   *
   * 踩过（2026-11-23 19:40，制片指出的）：poc 里「病人」三镜，
   * 分镜明写「脸在画外」，可打分器照样算 identity——首帧图不存在，
   * 于是固定 0.20，总分固定 0.66，**这一镜永远过不了线，因为它没有脸可比。**
   *
   * 所以 `face === false` 时把 identity 的权重**按比例分给另外三维**，
   * 而不是给它记 0。记 0 等于"这一镜拍砸了"，可它没砸，它只是不拍脸。
   */
  const noFace = ctx.shot.face === false
  const hasFrame = ctx.firstFrame !== undefined && (await exists(ctx.firstFrame))
  /**
   * **identity 要真看脸，不能靠"有没有参考图"判。**
   *
   * 2026-11-24 02:05 查出来的：三镜九张，identity 全是 0.92——
   * 因为原来是这么算的：
   *
   *   firstFrame 存在 ? 0.92 : 0.2
   *
   * **那不是"像不像"，那是"有没有给参考图"。** 于是"脸漂了"这件事永远抓不到，
   * 而"一镜三候选挑一张"也就失去了意义（三张的 identity 一样）。
   *
   * 现在：有真眼睛（非 demo 后端）就让它看两张图，判是不是同一个人。
   *
   * demo 后端保持原样（它的 score 是常数），**不因为接了 VLM 就把占位逻辑也改了**。
   */
  if (noFace) scores.identity = 1
  else if (!hasFrame) scores.identity = 0.2
  else if (backend.id === 'demo') scores.identity = 0.92
  else {
    const said = await backend.score({ kind: 'identity', a: ctx.firstFrame!, b: ctx.cand })
    scores.identity = said < 0 ? -1 : said
  }

  scores.semantic = await backend.score({
    kind: 'semantic',
    a: ctx.shot.action,
    b: ctx.cand,
  })

  /**
   * **连续性 = 时长对得上 × 接得上上一镜。**
   *
   * 原来只算前一半（量时长）。那一半是对的——时长确实该量。
   * 但"接不接得上"没判：上一镜的灯在左边，这一镜跑到右边，时长照样对。
   *
   * 现在两样都算，**取低的那个**：有一个不对就算不对。
   * 没有上一镜的帧（第一镜，或者 demo 后端）就只算时长。
   */
  const drift = Math.abs(ctx.measured - ctx.shot.dur)
  const byTime = drift <= 0.5 ? 1 : Math.max(0, 1 - (drift - 0.5) / Math.max(1, ctx.shot.dur))
  if (ctx.prevFrame !== undefined && backend.id !== 'demo') {
    const joinable = await backend.score({ kind: 'temporal', a: ctx.prevFrame, b: ctx.cand })
    scores.temporal = joinable < 0 ? byTime : Math.min(byTime, joinable)
  } else {
    scores.temporal = byTime
  }

  /** 音画：有台词就要放得下，放不下就是配音会撞到下一镜。 */
  if (ctx.shot.line === undefined) {
    scores.audiovisual = 0.9
  } else {
    const need = [...ctx.shot.line.text].length / 4.5
    scores.audiovisual = need <= ctx.shot.dur ? 0.9 : Math.max(0.2, 0.9 - (need - ctx.shot.dur) / 3)
  }

  /**
   * 加权时把不参与的那一维的权重**摊给其他维**，不是简单跳过。
   * 跳过会让总分上限变成 0.65，那这一镜永远达不到 0.80。
   */
  /**
   * **"没测到"的维度不参与加权，"做砸了"的才按 0 算。**
   *
   * 打分器用负数表示"这一维没测到"（比如后端挂了、或问了不适用的问题）。
   * 要是把负数也拉进加权，一个没测到的维度会把总分砸成负的——
   * 那是把"不知道"当成了"很差"。
   *
   * 一维都没测到的时候，总分返回 -1，让上层知道"这次没结果"，不是"这次零分"。
   *
   * **注意：这条分支现在触发不到。** 四维里只有 `semantic` 会问后端，
   * 另外三维由代码算（首帧在不在 / 时长对不对 / 台词放不放得下）。
   * 留着是给将来 identity 也接 VLM 的那天——**防御可以，别假装它现在有用。**
   */
  const keys = Object.keys(WEIGHTS) as (keyof typeof WEIGHTS)[]
  const active = keys.filter(key => !(noFace && key === 'identity') && (scores[key] ?? -1) >= 0)
  if (active.length === 0) {
    return { scores, total: -1, why: '四维一个都没测到', saw: '（这一镜没测到——打分没回来）' }
  }
  const weightSum = active.reduce((sum, key) => sum + WEIGHTS[key], 0)
  const total = active.reduce((sum, key) => sum + (scores[key] ?? 0) * (WEIGHTS[key] / weightSum), 0)

  /** 差在哪——按**扣分最多**的那一维说，因为修复一次只修一维。 */
  const weakest = (Object.keys(WEIGHTS) as (keyof typeof WEIGHTS)[])
    .map(key => ({ key, loss: (1 - (scores[key] ?? 0)) * WEIGHTS[key] }))
    .sort((a, b) => b.loss - a.loss)[0]
  const why = weakest === undefined || weakest.loss < 0.01
    ? '没有明显短板'
    : `${weakest.key} 最弱（${(scores[weakest.key] ?? 0).toFixed(2)}）`

  /**
   * **观测摘要：这一段实际拍成了什么样。**
   *
   * 下一镜读的是这一行，不是剧本那一行——DramaAgent 的原话：
   * "Observations, not the desired script, drive the accepted story state."
   *
   * 但这里必须诚实：**`demo` 后端出的是纯色占位，它没有真的"看"过画面。**
   * 所以它给的摘要要写明"没看"，不能编一句"画面里她侧身站着"糊弄过去。
   * 假观测比没有观测更糟——下一镜会照着假的东西接。
   */
  const saw = backend.id === 'demo'
    ? `（占位后端，没有真看画面）${ctx.measured.toFixed(1)} 秒，四维加权 ${total.toFixed(2)}`
    : `实际 ${ctx.measured.toFixed(1)} 秒，四维加权 ${total.toFixed(2)}，${why}`

  return { scores, total, why, saw }
}

/**
 * 从每镜的账里摘出观测。
 *
 * 为什么要提出来：**`saveRun` 是"铺在旧账上"，不是"改几个字段"。**
 * 漏带一次 `observations`，它就整栏被覆盖成空——
 * 2026-11-23 19:25 就是这样：循环里每镜都写了，最后收尾那次没带，
 * 重跑完一看「观测 0 条」，而磁盘上每镜的 `saw` 都在。
 */
function observationsOf(results: Readonly<Record<string, ShotResult>>): Observation[] {
  return Object.entries(results).map(([id, row]) => ({
    shot: id,
    saw: row.saw,
    score: row.total,
    accepted: row.accepted,
  }))
}

/**
 * 出候选并挑一个：`shoot` + `select` 两环的机器部分。
 *
 * 一镜出 3 个候选（DramaAgent 的默认），挑总分最高的。
 * 为什么是 3 不是 1：图生视频同一句提示词两次出来的东西差很多，
 * **出 1 个等于把运气当结果。** 3 个是"能看出差别"和"钱不烧太快"的折中。
 *
 * @param files - 项目。
 * @param backend - 生成后端。
 * @param sceneImageOf - 给场景找底图的回调（美术出的图）。
 * @param perShot - 每镜几个候选。
 */
export async function shootAndSelect(
  files: ProjectFiles,
  backend: GeneratorBackend,
  sceneImageOf: (shot: DramaShot) => string | undefined,
  perShot = 3,
): Promise<DramaRun> {
  if (files.shots === undefined) return files.run
  const shots = files.shots
  const results: Record<string, ShotResult> = { ...files.run.shots }
  for (const [index, shot] of shots.entries()) {
    const candDir = join(files.dir, 'cands', shot.id)
    await mkdir(candDir, { recursive: true })
    /**
     * **开镜就先记一笔。**
     *
     * 出三个候选要好几秒，中途看一眼页面如果还是上一镜的账，
     * 那就等于没有进度——最想看的恰恰是"它有没有在动"。
     * 所以先写 `running` + 当前百分比，再干活。
     */
    await saveRun(files, {
      stage: 'shoot',
      state: 'running',
      progress: Math.round(50 + 37 * (index / Math.max(1, shots.length))),
      shots: results,
    })
    /**
     * **回调说给了，文件说没有——以文件为准。**
     *
     * 踩过（2026-11-23 跑 PoC）："病人"这一角没演员，也就没有定妆图，
     * 但 `sceneImageOf` 按 `cast[0]` 拼了个路径交上来。
     * ffmpeg 拿着一个不存在的首帧直接 `Error opening input`，整条流水线在那炸掉。
     *
     * 而这件事本来**不是错**：没定妆图就走纯文生视频，`audit` 已经把它记成 `warn` 了。
     * 错在"信了路径，没问文件"。所以这里查一次 `exists`。
     */
    const hinted = sceneImageOf(shot)
    const firstFrame = hinted !== undefined && (await exists(hinted)) ? hinted : undefined
    /**
     * **串行传的不是剧本，是上一镜「实际拍成了什么样」。**
     *
     * DramaAgent（arXiv 2610.00097）的账本原话：
     * "Observations, not the desired script, drive the accepted story state."
     *
     * 差在哪：传剧本，这一镜就照着"应该发生什么"接；传观测，才照着"真的发生了什么"接。
     * 传剧本看着也对——第一场、第二场都对，**到第十场才发现人物已经跑偏了**，
     * 因为每一场都在接"想让它发生的事"，不是接"已经发生的事"。
     *
     * 第一镜没有上一镜，就不带这一句。**不编一个假的前情。**
     */
    const prev = index > 0 ? shots[index - 1] : undefined
    const prevSaw = prev === undefined ? '' : (results[prev.id]?.saw ?? '')
    /** 上一镜**挑中的那张**——连续性要拿它比，不是拿剧本比。 */
    const prevPicked = prev === undefined ? '' : (results[prev.id]?.picked ?? '')
    const prevFrame = prevPicked === '' ? undefined : join(files.dir, prevPicked)
    const prompt = prevSaw === ''
      ? `${shot.size}｜${shot.motion}｜${shot.action}`
      : `${shot.size}｜${shot.motion}｜${shot.action}\n上一镜拍成：${prevSaw}`
    const cands: string[] = []
    for (let i = 0; i < perShot; i += 1) {
      const out = join(candDir, `c${i + 1}.mp4`)
      await backend.video({
        prompt,
        firstFrame,
        seconds: shot.dur,
        out,
      })
      cands.push(out.slice(files.dir.length + 1))
    }
    let best: { path: string; total: number; scores: Record<string, number>; why: string; saw: string } | undefined
    for (const cand of cands) {
      const abs = join(files.dir, cand)
      const measured = await probeSeconds(abs)
      const scored = await scoreCandidate(backend, {
        shot,
        prev: shots[index - 1],
        prevFrame,
        firstFrame,
        cand: abs,
        measured,
      })
      if (best === undefined || scored.total > best.total) {
        best = { path: cand, ...scored }
      }
    }
    if (best === undefined) continue
    const picked = join(files.dir, 'picked')
    await mkdir(picked, { recursive: true })
    const pickedRel = `picked/${shot.id}.mp4`
    const { copyFile } = await import('node:fs/promises')
    await copyFile(join(files.dir, best.path), join(files.dir, pickedRel))
    results[shot.id] = {
      cands,
      picked: pickedRel,
      scores: best.scores,
      total: best.total,
      accepted: best.total >= ACCEPT_AT,
      repairs: results[shot.id]?.repairs ?? 0,
      why: best.why,
      saw: best.saw,
    }
    /**
     * 每出一镜就存一次，**并且算进度**。
     *
     * 为什么不是全跑完再存：一口气跑十镜要几分钟，
     * 中途看一眼页面全是旧的，等于没有账。MPT 的 `update_task(progress=)` 就是这个意思。
     */
    const done = Object.keys(results).length
    await saveRun(files, {
      stage: 'select',
      state: 'running',
      progress: Math.round(50 + 37 * (done / Math.max(1, shots.length))),
      shots: results,
      observations: observationsOf(results),
    })
  }
  return saveRun(files, {
    stage: 'compose',
    state: 'running',
    progress: 92,
    shots: results,
    observations: observationsOf(results),
  })
}

/**
 * 拼接成片。
 *
 * 用 concat demuxer + 实时编码，不用 `-c copy`：
 * 因为来源可能是不同分辨率的候选，`copy` 会在接缝处花屏或直接失败。
 * **多花几十秒，换"一定能出片"。**
 *
 * @returns 成片的绝对路径。
 */
export async function compose(files: ProjectFiles, ffmpeg = 'ffmpeg'): Promise<string> {
  if (files.shots === undefined) throw new Error('还没有镜头表，没法拼')
  const { mkdtemp, writeFile } = await import('node:fs/promises')
  const { tmpdir } = await import('node:os')
  const { execFile } = await import('node:child_process')
  const { promisify } = await import('node:util')
  const runFfmpeg = promisify(execFile)

  const outDir = join(files.dir, 'out')
  await mkdir(outDir, { recursive: true })
  const listDir = await mkdtemp(join(tmpdir(), 'drama-'))
  const listFile = join(listDir, 'list.txt')
  const lines: string[] = []
  for (const shot of files.shots) {
    const rel = files.run.shots[shot.id]?.picked ?? ''
    if (rel === '') throw new Error(`${shot.id} 还没挑候选，不能拼`)
    lines.push(`file '${join(files.dir, rel)}'`)
  }
  await writeFile(listFile, `${lines.join('\n')}\n`, 'utf8')
  const final = join(outDir, 'final.mp4')
  await runFfmpeg(ffmpeg, [
    '-hide_banner', '-loglevel', 'error',
    '-f', 'concat', '-safe', '0', '-i', listFile,
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-r', '24', '-y', final,
  ])
  await saveRun(files, { stage: 'compose', state: 'done', progress: 100 })
  return final
}

/**
 * 一条命令跑到底（`demo` 用）。
 *
 * **只在演示和测试里用。** 真项目要一环一环过人的眼——
 * 一次跑完等于把六个岗位的判断全交给机器。
 */
export async function runDemo(
  dir: string,
  /**
   * 谁来出图出片。不传就是 `demo`（纯色占位，不花钱）。
   *
   * **为什么要留这个口子**：2026-11-23 晚上接方舟时定的——
   * 流程代码一行不该为好后端改。`demo` 验流程、真后端验画面，
   * 两者跑的是同一个 `shootAndSelect`。
   */
  backend: GeneratorBackend = demoBackend(),
): Promise<{ final: string; seconds: number }> {
  const files = await loadProject(dir)
  const { stage, blocked } = audit(files)
  /**
   * `repair` 允许重跑：**重跑本身就是修复的第一种做法**（换后端、换参数、改提示词后再来一遍）。
   * 只拦"还没到拍摄"的那几环——那些重跑一百遍也拍不出东西。
   */
  if (stage !== 'shoot' && stage !== 'select' && stage !== 'repair' && stage !== 'compose') {
    throw new Error(`卡在 ${stage}：${blocked.slice(0, 3).join('；')}`)
  }
  const sceneImageOf = (shot: DramaShot): string | undefined => {
    const first = shot.cast[0]
    if (first === undefined) return undefined
    const path = join(files.dir, 'assets', 'characters', first, 'front.png')
    return path
  }
  const after = await shootAndSelect({ ...files, run: files.run }, backend, sceneImageOf)
  const final = await compose({ ...files, run: after })
  const seconds = await probeSeconds(final)
  return { final, seconds }
}
