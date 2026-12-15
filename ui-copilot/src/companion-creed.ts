/**
 * **她认下的那几句话。**
 *
 * 为什么要有这一层（2026-11-25 凌晨，老板一句一句抠出来的结论）：
 *
 *   一、性格、说话风格、习惯**都不是输入**——它们是三观在某些处境下的样子。
 *       我们过去把"结果"当"输入"写进人设（voice 一段、never 六条、examples 十四段），
 *       于是她只能"演一个人"，演出来就是机械。
 *   二、三观**不是我们写的标签**（"唯物主义者""清高"），是她从自己的历史里总结出的那几句。
 *   三、所以：**前传由人造，总结由她自己下笔。** 平台只提供纸和笔。
 *   四、三观会变：被顶一次记一笔，磨到一定程度，**她自己改那一句**。
 *
 * 这个模块只管"存、读、记被顶、判该不该改"，不管怎么用（那是拼提示词的事）。
 * 不替她写一个字——`text` 只能由她自己的反思写进来。
 */
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

/**
 * **五格，但分两种来路**（2026-12-13）。
 *
 * 老板："首先让 llm 从小传里确认自我画像（我对我的确认、我对世界的确认、我对他人的确认），
 * 生活经验对三观的改变是有的但是是缓慢的，**人的当下来源于历史和当下，当下只是增量**。"
 *
 * - **底色**（`from: 'backstory'`）：`self` / `world` / `others`——读她的小传长出来的，稳定、缓慢。
 * - **增量**（`from: 'lived'`）：`value` / `life`——日子磨出来的，补充，不是替代。
 *
 * 分开存不是洁癖：拼提示词时要分开写（"你一直是这么看的" vs "你后来慢慢改的"），
 * 否则她分不清哪句是根、哪句是这几天的天气。
 */
export type CreedKey = 'self' | 'world' | 'others' | 'value' | 'life'

export const CREED_KEYS: readonly CreedKey[] = ['self', 'world', 'others', 'value', 'life']

/** 提示词里的说法——比字段名更像人话。 */
export const CREED_LABEL: Readonly<Record<CreedKey, string>> = {
  self: '你是个什么人',
  world: '世上是怎么回事',
  others: '人是怎么回事',
  value: '什么更要紧',
  life: '人该怎么活',
}

export interface CreedLine {
  readonly key: CreedKey
  /** 她自己写下的那一句。**平台不代笔**。 */
  readonly text: string
  /** 什么时候认下的（或最后一次改的）。 */
  readonly at: number
  /** 被顶过几次。 */
  readonly hits: number
  /** 松到什么程度（0..1）。到 `REWRITE_AT` 就该她自己改写了。 */
  readonly drift: number
  /**
   * 这一句从哪来。
   *
   * - `backstory`：读她自己的小传长出来的底色（**只写一次**，之后跟着她慢慢变）
   * - `lived`：日子磨出来的增量（不写就是它，兼容旧数据）
   */
  readonly from?: 'backstory' | 'lived'
}

/** 一颗钉子被顶松的阈值：到了这里，她自己会想改那句话。 */
export const REWRITE_AT = 0.5

/** 每被顶一次松多少。五次就到阈值——**不是一次就翻**，一次就翻的是墙头草。 */
export const DRIFT_PER_HIT = 0.12

export interface Creed {
  readonly lines: readonly CreedLine[]
  /**
   * **换下来的旧句子。**
   *
   * 老板 2026-12-13："生活经验对三观的改变是有的但是是缓慢的。"
   * 三观会被换，但**换掉的不删**——"她以前是这么想的"本身就是她的一部分，切脉要查得到。
   * 这个字段必须解析：写回时不认识它，就等于历史被一层层抹掉。
   */
  readonly retired?: readonly CreedLine[]
  /**
   * 她这一生的账本重算到哪儿了（用来判"该不该再算一次"）。
   *
   * - `count`：上次重算时 `life-events.ndjson` 有多少条；
   * - `rebuiltAt`：上次重算的时刻。
   *
   * 两个都要：只看时间会在她毫无新经历时白算一遍，只看条数会一天改三回。
   */
  readonly life?: { readonly count: number; readonly rebuiltAt: number }
  /** 她的前传在哪儿（只记路径，内容归人造）。 */
  readonly backstoryPath?: string
}

export const EMPTY_CREED: Creed = { lines: [] }

/** 存哪儿：每个实体一份，跟 life.json 同级。 */
export function creedPath(root: string, entityId: string): string {
  return join(root, entityId, 'creed.json')
}

/**
 * 读她认下的那几句。
 *
 * **读不到就是空**——空着不是错误，是"她还没想明白"。
 * 空的时候提示词里一个字都不注入，绝不替她编三句填上。
 *
 * @param root - 陪伴型根目录。
 * @param entityId - 谁。
 * @returns 三观（可能是空的）。
 */
export async function readCreed(root: string, entityId: string): Promise<Creed> {
  try {
    const raw = JSON.parse(await readFile(creedPath(root, entityId), 'utf8')) as {
      lines?: unknown
      retired?: unknown
      life?: unknown
      backstoryPath?: unknown
    }
    /**
     * 一行 → 一个 CreedLine。坏行（key 不认识 / text 空）**跳过，不抛**：
     * 三观是她最要紧的那几句话，为一行脏数据让整份读不出来，等于让她失忆。
     */
    const parseLines = (rows: unknown): CreedLine[] => {
      const out: CreedLine[] = []
      for (const row of Array.isArray(rows) ? rows : []) {
        const item = row as Partial<CreedLine>
        if (typeof item.key !== 'string' || !CREED_KEYS.includes(item.key as CreedKey)) continue
        if (typeof item.text !== 'string' || item.text.trim() === '') continue
        out.push({
          key: item.key as CreedKey,
          text: item.text.trim().slice(0, 120),
          at: typeof item.at === 'number' ? item.at : 0,
          hits: typeof item.hits === 'number' ? Math.max(0, Math.round(item.hits)) : 0,
          drift: typeof item.drift === 'number' ? Math.min(1, Math.max(0, item.drift)) : 0,
          ...item.from === 'backstory' || item.from === 'lived' ? { from: item.from } : {},
        })
      }
      return out
    }
    const lines = parseLines(raw.lines)
    /** 换下来的旧句子要读回来，否则下次写回会把历史抹掉。 */
    const retired = parseLines(raw.retired)
    const life = raw.life !== null && typeof raw.life === 'object'
      ? {
        count: typeof (raw.life as { count?: unknown }).count === 'number'
          ? Math.max(0, Math.round((raw.life as { count: number }).count))
          : 0,
        rebuiltAt: typeof (raw.life as { rebuiltAt?: unknown }).rebuiltAt === 'number'
          ? (raw.life as { rebuiltAt: number }).rebuiltAt
          : 0,
      }
      : undefined
    return {
      lines,
      ...retired.length > 0 ? { retired } : {},
      ...life !== undefined ? { life } : {},
      ...typeof raw.backstoryPath === 'string' ? { backstoryPath: raw.backstoryPath } : {},
    }
  } catch {
    return EMPTY_CREED
  }
}

/**
 * 落盘（**原子写**）。
 *
 * 2026-12-13：三观现在会被定期重算，写坏了就是"她突然不记得自己是谁"。
 * 先写 `.tmp` 再 `rename`——同一文件系统里 rename 是原子的，
 * 断电或并发时读到的要么是旧的完整文件，要么是新的完整文件，不会是半截 JSON。
 */
export async function writeCreed(root: string, entityId: string, creed: Creed): Promise<void> {
  await mkdir(join(root, entityId), { recursive: true })
  const target = creedPath(root, entityId)
  const temp = `${target}.tmp`
  await writeFile(temp, JSON.stringify(creed, null, 2), 'utf8')
  await rename(temp, target)
}

/**
 * 把三观翻成提示词。
 *
 * 三条原则：
 * 一、**空着就不注入**——宁可这一轮没有三观，也不要平台替她编；
 * 二、**用她自己的话**，一个字不改；
 * 三、最后一句告诉她"你可以改，但要你自己改"——这是她保持活的东西的唯一凭据。
 *
 * @param creed - 读出来的三观。
 * @returns 一段提示词；空三观返回空字符串。
 */
export function creedPrompt(creed: Creed): string {
  if (creed.lines.length === 0) return ''
  /**
   * **底色和增量分开写**（2026-12-13）。
   *
   * 底色是她从小传里认出来的（"你一直是这么看的"），
   * 增量是日子磨出来的（"你后来慢慢改的"）。
   * 混在一起写，她分不清哪句是根、哪句是这几天的天气——
   * 而人心里是分得清的：有些话是"我一直这么活"，有些是"我最近才这么想"。
   */
  const pick = (from: 'backstory' | 'lived'): string[] => CREED_KEYS
    .map(key => {
      const row = creed.lines.find(item => item.key === key && (item.from ?? 'lived') === from)
      return row === undefined ? '' : `- ${CREED_LABEL[key]}：${row.text}`
    })
    .filter(row => row !== '')

  const base = pick('backstory')
  const lived = pick('lived')
  if (base.length === 0 && lived.length === 0) return ''
  return [
    ...base.length === 0 ? [] : [
      '【你一直是这么看事的】',
      ...base,
      '（这些是从你过来的那些年里长出来的。哪天觉得不对了——**你可以改，但要你自己改**。）',
    ],
    ...lived.length === 0 ? [] : [
      '【后来你慢慢改了的】',
      ...lived,
      '（这些是最近的。它们能改上面那几条，但要慢——**一次被顶不算数**。）',
    ],
  ].join('\n')
}

/**
 * 记一次"被顶"。
 *
 * 为什么记而不改：一次被顶就改口，那不是人，是墙头草。
 * 人是一边被顶、一边还那么活，直到某天自己撑不住了——那时候是**她自己**改写那条。
 *
 * @param creed - 原样。
 * @param key - 被顶的是哪一条。
 * @returns 新的三观（不可变，原对象不动）。
 */
export function recordHit(creed: Creed, key: CreedKey): Creed {
  return {
    ...creed,
    lines: creed.lines.map(row => row.key !== key
      ? row
      : {
          ...row,
          hits: row.hits + 1,
          drift: Math.min(1, Number((row.drift + DRIFT_PER_HIT).toFixed(2))),
        }),
  }
}

/**
 * 现在有没有哪一条松到该改写了。
 *
 * @param creed - 三观。
 * @returns 该改写的那一条；没有就是 undefined。
 */
export function needsRewrite(creed: Creed): CreedLine | undefined {
  return creed.lines.find(row => row.drift >= REWRITE_AT)
}

/**
 * 她说了一句新的，替换掉旧的那条（**只有她自己能调**）。
 *
 * @param creed - 原样。
 * @param key - 改哪一条。
 * @param text - 她新写的那一句。
 * @param now - 现在。
 * @returns 新的三观；drift 与 hits 归零（她重新认了一次）。
 */
export function reviseLine(creed: Creed, key: CreedKey, text: string, now: number): Creed {
  const clean = text.trim().slice(0, 120)
  if (clean === '') return creed
  const exists = creed.lines.some(row => row.key === key)
  const next: CreedLine = { key, text: clean, at: now, hits: 0, drift: 0 }
  return {
    ...creed,
    lines: exists
      ? creed.lines.map(row => (row.key === key ? next : row))
      : [...creed.lines, next],
  }
}
