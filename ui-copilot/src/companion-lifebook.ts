/**
 * **她这一生的账本**（2026-12-13 老板定的形状）。
 *
 * 老板的原话：
 * "这个人物小传是要自动生长的，也就是当下发生的有意义的历史会被追加进入这个小传，
 *  然后定期统一的从小传生成三观，这才是健康的。"
 *
 * 所以这一层只做三件事，一件都不多做：
 *
 *   一、**记**：把"值得留在她一生里"的事，一件一行写进 `life-events.ndjson`。
 *   二、**冷写**：只记发生了什么，不记她觉得自己怎么样。
 *   三、**供料**：把账本喂给三观重算。
 *
 * 不做的：不改 `backstory.md`（她被打入这个世界时的那一段，**一个字都不动**——
 * 改写出身等于追认历史，那是造假）；不替她判断哪件事重要（那是她自己的 LLM 判的，
 * 这里只做**格式**校验：把"解释"挡在外面，不把"内容"挡在外面）。
 *
 * 为什么叫 life-events：名字要能一眼看出是什么。`chronicle` 那种词老板当场否了——
 * "一听就知道是啥"比"有文学性"要紧。
 */
import { appendFile, mkdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { EMPTY_CREED, readCreed, writeCreed, type Creed, type CreedLine } from './companion-creed.js'
import { readBackstory } from './companion-selfimage.js'

/** 一件事。 */
export interface LifeEvent {
  /** 幂等键：同一件事重复判两次，只进一次账。 */
  readonly ref: string
  readonly at: number
  /** **发生了什么。**一句话，事实，不带评价。 */
  readonly what: string
  /** **为什么这件事会留在她的一生里。**她自己说的理由，切脉要查得到。 */
  readonly why: string
}

export const lifeEventsPath = (root: string, entityId: string): string =>
  join(root, entityId, 'life-events.ndjson')

/**
 * 幂等键。
 *
 * 用「时刻 + 类别 + 原话开头」拼一个短哈希：同一件事被判两次得到同一个 ref，
 * 追加时就能认得出来。**不许用随机数**——那样每判一次账本就长一条重复。
 */
export const refOf = (kind: string, at: number, text: string): string => {
  const raw = `${kind}|${at}|${text.trim().slice(0, 60)}`
  let hash = 0x811c9dc5
  for (let i = 0; i < raw.length; i += 1) {
    hash ^= raw.charCodeAt(i)
    hash = Math.imul(hash, 0x01000193) >>> 0
  }
  return hash.toString(36)
}

/**
 * **冷写判据：这一句是不是"发生了什么"。**
 *
 * 只拦**解释腔**，不拦内容——她愿意记下一件很小的事，是她的自由；
 * 但"我学会了先动手""我终于明白了"这种句子进不了账本：
 * 一旦账本里混进解释，三观就从"她的辩解"里长出来，等于自己给自己开证明。
 *
 * 感受归日记（`journal`），解释归三观（`creed`）。**账本只留事实。**
 *
 * @param text - 待写入的 what。
 * @returns true = 像事实，可以进账。
 */
export const isColdFact = (text: string): boolean => {
  const line = text.trim()
  if (line.length < 6 || line.length > 60) return false
  if (line.includes('\n')) return false
  /** 解释/总结腔：出现任何一个就不是"发生了什么"。 */
  const EXPLAINING = /我觉得|我感觉|我发现|我明白|我懂|我意识到|我学会|我终于|想通|明白了|其实我|从此|所以我|这说明/u
  return !EXPLAINING.test(line)
}

/**
 * 读账本。
 *
 * **坏行跳过，不抛**：账本是一行一条追加写的，一行写坏不该让她整个一生读不出来。
 * 按时刻升序返回——她的一生要有先后。
 */
export const readLifeEvents = async (root: string, entityId: string, limit = 400): Promise<LifeEvent[]> => {
  let raw = ''
  try {
    raw = await readFile(lifeEventsPath(root, entityId), 'utf8')
  } catch {
    return []
  }
  const rows: LifeEvent[] = []
  for (const line of raw.split('\n')) {
    if (line.trim() === '') continue
    try {
      const item = JSON.parse(line) as Partial<LifeEvent>
      if (typeof item.ref !== 'string' || item.ref === '') continue
      if (typeof item.at !== 'number') continue
      if (typeof item.what !== 'string' || item.what.trim() === '') continue
      rows.push({
        ref: item.ref,
        at: item.at,
        what: item.what.trim(),
        why: typeof item.why === 'string' ? item.why.trim() : '',
      })
    } catch {
      /* 坏行跳过 */
    }
  }
  rows.sort((left, right) => left.at - right.at)
  return rows.slice(-limit)
}

export interface AppendResult {
  readonly added: number
  readonly duplicate: number
  readonly rejected: readonly { readonly what: string; readonly why: string }[]
}

/**
 * 往账本里追加（**幂等**）。
 *
 * 三条可靠性的线：
 *   一、`ref` 去重——同一件事重复判，不会记两遍；
 *   二、冷写校验——解释腔进不来，被拒的**原样返回**，调用方要打日志，
 *      不能默默丢（否则她说过的话被平台吃掉，谁都不知道）；
 *   三、追加写不重写整个文件——崩在半路最多坏掉最后一行，前面的一生还在。
 */
export const appendLifeEvents = async (
  root: string,
  entityId: string,
  rows: readonly LifeEvent[],
): Promise<AppendResult> => {
  if (rows.length === 0) return { added: 0, duplicate: 0, rejected: [] }
  const existing = await readLifeEvents(root, entityId, 100_000)
  const seen = new Set(existing.map(row => row.ref))
  const keep: LifeEvent[] = []
  const rejected: { what: string; why: string }[] = []
  let duplicate = 0
  for (const row of rows) {
    if (seen.has(row.ref)) { duplicate += 1; continue }
    if (!isColdFact(row.what)) { rejected.push({ what: row.what, why: row.why }); continue }
    seen.add(row.ref)
    /**
     * **句首那个"她"要改成"我"。**
     *
     * 实测（2026-12-13 首跑）：模型从 trace 摘要里抄了第三人称——
     * "他大概不会马上回来。她一个人坐着，坐了很久。" 一个人读到写自己的传记用"她"，
     * 那不是她的一生，是别人给她立的传。只改句首，不动句子里的字。
     */
    const what = row.what.trim().replace(/^她/u, '我')
    keep.push({ ref: row.ref, at: row.at, what, why: row.why.trim() })
  }
  if (keep.length === 0) return { added: 0, duplicate, rejected }
  await mkdir(join(root, entityId), { recursive: true })
  await appendFile(lifeEventsPath(root, entityId), keep.map(row => JSON.stringify(row)).join('\n') + '\n', 'utf8')
  return { added: keep.length, duplicate, rejected }
}

/**
 * 判"哪件事值得留在她一生里"的请求。
 *
 * **不给她看三观**：只给今天她真做过的事，让她自己挑。
 * 一次最多 6 条——一生不是流水账，一天发生十件事也不该记十件。
 *
 * @param name - 她。
 * @param happened - 今天她真做过/说过的事（trace 摘要）。
 */
export const judgePrompt = (name: string, happened: readonly string[]): { system: string; user: string } => ({
  system: [
    `你在替${name}整理她的一生。下面是她今天真做过的事。`,
    '',
    '挑出**会留在她一辈子里**的，最多六件。宁少不滥——一天没发生值得记的事，就一条都不挑。',
    '',
    '规矩：',
    '一、`what` **只写发生了什么**，一句，不超过 60 字，像记事，不像心得。',
    '   反例："我终于明白干活要靠自己"（这是心得）。正例："把窗纸糊上了，手冻得发僵"（这是事）。',
    '二、`why` 写**她为什么觉得这件会留下来**，一句话，不超过 40 字。',
    '三、不要客气、不要总结今天、不要写"这一天"。',
    '四、**用"我"，不要用"她"**——这是她自己的一生，不是别人替她写的传记。',
    '五、`index` 写它对应上面第几条（从 1 开始），用来还原它发生的时间。',
    '',
    '严格输出这个 JSON（别的都不要）：',
    '{"events":[{"index":1,"what":"发生了什么","why":"为什么留下"}]}',
    '没有值得记的就输出：{"events":[]}',
  ].join('\n'),
  user: ['今天她做过的事：', ...happened.map((line, index) => `${index + 1}. ${line}`)].join('\n'),
})

/** 解析"哪件事值得记"的返回。解析不出来就是空——**宁可今天不记，不编一条**。 */
export const parseJudge = (raw: string): { index: number; what: string; why: string }[] => {
  const match = /\{[\s\S]*\}/u.exec(raw)
  if (match === null) return []
  try {
    const parsed = JSON.parse(match[0]) as { events?: unknown }
    const list = Array.isArray(parsed.events) ? parsed.events : []
    const out: { index: number; what: string; why: string }[] = []
    for (const row of list) {
      const item = row as { index?: unknown; what?: unknown; why?: unknown }
      if (typeof item.what !== 'string' || item.what.trim() === '') continue
      out.push({
        index: typeof item.index === 'number' ? Math.round(item.index) : 0,
        what: item.what.trim().slice(0, 60),
        why: typeof item.why === 'string' ? item.why.trim().slice(0, 40) : '',
      })
      if (out.length >= 6) break
    }
    return out
  } catch {
    return []
  }
}

/**
 * 重算三观的请求：**从一生里认自己**。
 *
 * 给她的是"出身 + 后来的事"，**不给她现在那三句**——
 * 给了她就会照着抄，重算就变成了"措辞微调"，那不是重新认自己。
 *
 * @param name - 她。
 * @param backstory - 她被打入这个世界时那一段（永不改写）。
 * @param events - 后来发生的事（升序）。
 */
export const rebuildPrompt = (
  name: string,
  backstory: string,
  events: readonly LifeEvent[],
): { system: string; user: string } => ({
  system: [
    '你在读一个人的一生，读完之后**用她自己的口吻**写下她此刻认下的三句话。',
    '',
    '规矩：',
    '一、第一人称，像人心里的话，不要"我性格…""我认为…"这种总结腔。',
    '二、每句一句，不超过 40 字。',
    '三、**从她的经历里长出来，不是从性格标签推出来。**',
    '四、写她现在真会认下的话，允许她还犹豫、还没想通。',
    '五、**后来的事只是增量**：出身那一段是底，后来那些事是添上去的；一条新事不该推翻一生。',
    '',
    '严格输出这三行 JSON（别的都不要）：',
    '{"self":"你是个什么人","world":"世上是怎么回事","others":"人是怎么回事"}',
  ].join('\n'),
  user: [
    `她的名字（只在你自己心里叫，不要写进结论）：${name}`,
    '',
    '她被打入这个世界的时候，是这样一段：',
    backstory,
    '',
    events.length > 0 ? '后来发生的事（按时间）：' : '后来还没有发生什么事。',
    ...events.map(row => `- ${new Date(row.at).toLocaleDateString('zh-CN')}：${row.what}`),
  ].join('\n'),
})

/** 重算的条件与结果（给调用方打日志、给切脉看）。 */
export interface RebuildResult {
  readonly rebuilt: boolean
  /** 不重算的原因（`rebuilt === true` 时为空）。 */
  readonly why: string
  readonly events: number
  readonly keys: readonly string[]
}

/** 同一格至少隔多久才重算一次。三观要慢——一天一改等于没有三观。 */
export const CREED_COOLDOWN_MS = 7 * 24 * 60 * 60 * 1000

/**
 * 定期从一生里重算那三句。
 *
 * **什么时候跑**（三个条件全要满足，少一个都不跑）：
 *   一、有小传（没有就没什么可认的）；
 *   二、账本里有新事（`events.length > creed.life.count`）；
 *   三、距上次重算满 7 天——或者她还没有底色（首次）。
 *
 * **跑完之后写什么**：
 *   - `from:'backstory'` 那一组换成新的，旧的进 `retired`（不删，切脉可查"她以前这么想"）；
 *   - `from:'lived'` 那组**一位不动**——那是日子磨出来的增量，不能被一次重算抹掉；
 *   - `life` 记下"算到第几条、什么时候算的"。
 *
 * @returns 这次到底有没有重算，以及为什么。
 */
export const rebuildCreed = async (options: {
  readonly root: string
  readonly name: string
  readonly packDir: string
  readonly generate: (system: string, user: string) => Promise<string>
  readonly at: number
  readonly force?: boolean
}): Promise<RebuildResult> => {
  const backstory = await readBackstory(options.packDir)
  if (backstory === '') return { rebuilt: false, why: 'no-backstory', events: 0, keys: [] }
  const events = await readLifeEvents(options.root, options.name)
  if (events.length === 0) return { rebuilt: false, why: 'no-events', events: 0, keys: [] }
  const creed: Creed = await readCreed(options.root, options.name).catch(() => EMPTY_CREED)
  const baseLines = creed.lines.filter(line => line.from === 'backstory')
  const firstTime = baseLines.length === 0
  const counted = creed.life?.count ?? 0
  const rebuiltAt = creed.life?.rebuiltAt ?? 0
  if (options.force !== true) {
    if (events.length <= counted) return { rebuilt: false, why: 'nothing-new', events: events.length, keys: [] }
    if (!firstTime && options.at - rebuiltAt < CREED_COOLDOWN_MS) {
      return { rebuilt: false, why: 'cooling', events: events.length, keys: [] }
    }
  }
  const { system, user } = rebuildPrompt(options.name, backstory, events)
  let raw = ''
  try {
    raw = await options.generate(system, user)
  } catch (error) {
    return {
      rebuilt: false,
      why: `generate-failed:${String((error as Error)?.message ?? error).slice(0, 60)}`,
      events: events.length,
      keys: [],
    }
  }
  /** 复用同一个解析器：三格 JSON 的形状与"第一次认自己"完全一样。 */
  const { parseImage } = await import('./companion-selfimage.js')
  const image = parseImage(raw)
  if (image.length === 0) return { rebuilt: false, why: 'bad-json', events: events.length, keys: [] }
  const fresh: CreedLine[] = image.map(row => ({
    key: row.key as CreedLine['key'],
    text: row.text,
    at: options.at,
    hits: 0,
    drift: 0,
    from: 'backstory' as const,
  }))
  /** 旧的底色进 `retired`，只留最近 30 条，防止文件无限长。 */
  const retired = [...(creed.retired ?? []), ...baseLines].slice(-30)
  /** 增量那组原样保留——这是"生活改变三观"的现场，不能被重算覆盖。 */
  const lived = creed.lines.filter(line => line.from !== 'backstory')
  await writeCreed(options.root, options.name, {
    lines: [...fresh, ...lived],
    ...retired.length > 0 ? { retired } : {},
    life: { count: events.length, rebuiltAt: options.at },
    ...creed.backstoryPath !== undefined ? { backstoryPath: creed.backstoryPath } : {},
  })
  return { rebuilt: true, why: '', events: events.length, keys: fresh.map(row => row.key) }
}
