/**
 * 记忆怎么给模型看：**事实卡，不是流水账**。
 *
 * 上一版是把几条记忆拼成一句"你记得老板的事：A；B；C"。问题不在少，
 * 在于**没有分量和出处**：
 * - 模型不知道这条是三天前的一句牢骚，还是反复提过的心结；
 * - 不知道是"他说过的事实"，还是"他随口开的玩笑"；
 * - 于是只能平铺复述，或者干脆不敢提。
 *
 * 这里只做一件事：把一条记忆写成一张卡——**内容 + 类型 + 多久以前 + 提过几次 + 当时的语气**。
 * 平台只给事实，不给结论（"这条该不该提"仍然是模型的事）。
 *
 * @module ui-copilot/memory-format
 */

/** 一条记忆里、写卡需要的字段（与 provider 的 MemoryRecord 兼容）。 */
export interface CardSource {
  readonly text: string
  readonly kind?: string
  readonly at?: number
  readonly importance?: number
  readonly recallCount?: number
  readonly lastMentionedAt?: number
  /** 写入时的情绪（PAD 的 v 值表示松紧/正负）；没有就不写。 */
  readonly affect?: { readonly pad?: { readonly v?: number }; readonly intensity?: number } | undefined
}

const KIND_ZH: Readonly<Record<string, string>> = {
  fact: '事实',
  preference: '偏好',
  episode: '他讲过的事',
}

/**
 * 多久以前，用人的说法。
 *
 * 不写"3 天前"这种精确到天的假精确：一周以上就该说"上周""上个月"，
 * 否则模型会拿"17 天前"当具体日程去引用。
 * @param ageMs - 距今多久。
 * @returns 人话。
 */
export function whenZh(ageMs: number): string {
  const hours = ageMs / 3_600_000
  if (hours < 1) return '刚才'
  if (hours < 24) return `${Math.floor(hours)} 小时前`
  const days = Math.floor(hours / 24)
  if (days === 1) return '昨天'
  if (days < 7) return `${days} 天前`
  if (days < 30) return `${Math.floor(days / 7)} 周前`
  if (days < 365) return `${Math.floor(days / 30)} 个月前`
  return `${Math.floor(days / 365)} 年前`
}

/**
 * 当时的语气：只用"松/紧"两档，不编具体情绪词。
 *
 * 有强度才写；没有 AffectiveRecord 就不猜——**空着比编一个词好**。
 * @param affect - 写入时的情绪。
 * @returns 人话或空串。
 */
function toneZh(affect: CardSource['affect']): string {
  const v = affect?.pad?.v
  const intensity = affect?.intensity
  if (typeof v !== 'number' || typeof intensity !== 'number' || intensity < 0.3) return ''
  return v >= 0.15 ? '当时语气：轻松' : v <= -0.15 ? '当时语气：不太好' : ''
}

/**
 * 把一条记忆写成一张卡。
 * @param row - 记忆。
 * @param now - 现在（判定"多久以前"）。
 * @returns 一行卡片文本。
 */
export function memoryCard(row: CardSource, now: number): string {
  const kind = KIND_ZH[row.kind ?? ''] ?? ''
  const age = typeof row.at === 'number' ? whenZh(Math.max(0, now - row.at)) : ''
  const times = typeof row.recallCount === 'number' && row.recallCount > 0 ? `提过 ${row.recallCount} 次` : ''
  const tone = toneZh(row.affect)
  const tags = [kind, age, times, tone].filter(part => part !== '')
  return tags.length === 0 ? `· ${row.text}` : `· ${row.text}（${tags.join('｜')}）`
}

/**
 * 把一批记忆写成一段**给模型看**的说明。
 *
 * 开头的两句话是规矩，不是装饰：
 * - "不是让你复述"——防它把卡念一遍；
 * - "分量轻的别主动翻"——防它拿三个月前的一句牢骚压人。
 *
 * @param rows - 记忆（已按重要度/时效排好）。
 * @param now - 现在。
 * @returns 一段中文；没有记忆时返回空串（不占上下文）。
 */
export function memorySection(rows: readonly CardSource[], now: number): string {
  if (rows.length === 0) return ''
  const cards = rows.map(row => memoryCard(row, now))
  return [
    '你记得下面这些（是**底**，不是台词）：',
    ...cards,
    '',
    '用法：能自然带出来就带一句，别逐条复述；时间久、分量轻的，别主动翻。',
    '不确定的事就说记不清——不要把卡片编成故事。',
  ].join('\n')
}
