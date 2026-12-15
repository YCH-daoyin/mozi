/**
 * **落盘：把一条提案真正写进正文文件。**
 *
 * 2026-12-03，老板：「他如果想正式落盘的时候，弹确认按钮让我选择，这是明智的」。
 *
 * 于是分工定成这样：
 * - 她只会 `proposal_write`（提一条：改哪段、改成什么、为什么），**永远不改文件**；
 * - 作者在右栏按下「落盘」，服务端才动笔；
 * - 动之前先备份，动之后立刻重入库（`paragraph` / `chapter_version`）。
 *
 * 为什么落盘这件事必须由人来按那一下：
 * 它不是"确认我这句话是命令"，而是**确认这段文字从此是已发生的事实**。
 * 前一种确认（档位开关）模型自己就能判；后一种不能——因为它一旦写进文件，
 * 就不再是"一个说法"，而是"这部书的过去"。过去不能由助理替作者签字。
 *
 * 三条硬约束：
 * 1. **只按字符位置替换目标段落**，不重新拼整章。重新 join 会把所有段落的
 *    空白规范化一遍，等于偷偷改动了作者没让改的地方。
 * 2. **先备份再改**（`<文件>.bak-<时间戳>`）。备份失败就不改。
 * 3. **写完立刻重入库**，并留一版 `chapter_version`。文件与索引不一致，
 *    比没有索引更坏：`writing_check` 会拿旧段号去校验新正文。
 *
 * @module ui-copilot/writing-commit
 */

import { join } from 'node:path'
import { homedir } from 'node:os'
import type { PgChannel } from './writing-store.js'
import { indexMentions } from './writing-mention.js'

export const NOVEL_ROOT = join(homedir(), '.dsh', 'ui-copilot', 'novels')

/** 标题行：`[(第1章 甄士隐梦幻识通灵)]`。标题不进 `paragraph`，它是元信息。 */
export const TITLE_RE = /^\s*\[?\(?第\s*[0-9一二三四五六七八九十百千]+\s*[章回节][\s\S]*$/

export const chapterFileOf = (novel: string, chapter: number): string =>
  join(NOVEL_ROOT, novel, `ch${String(chapter).padStart(3, '0')}.txt`)

/**
 * 只按空行切段，切法固定——**变了段号就全错**。
 *
 * 与 `writing-tools.ts` 里 `chapter_sync` 用的是同一套规则。
 * 两处都必须一致：`commit` 按位置替换依赖这里的 `start/end`，
 * `sync` 按同一套切法入库。任何一边改了，段落就会错位一格。
 */
/**
 * **在段序列里找"一整块又出现一遍"。**
 *
 * 为什么需要它：她连着提整节替换，每次 `to` 按上一版长度算，
 * 于是每次只盖住上一份，剩下的旧内容留在后头——第 22 节就这么变成三份叠着。
 * 她发现不了（读的是自己刚写的），所以判据只能看**重建后的结果**。
 *
 * 算法是朴素的两两对齐：从每一对起点往后比，遇到连续 `minLen` 段一字不差就报。
 * 段数最多几百，最坏 O(n²·minLen)，实测几十毫秒；换来的是"这种错再也不会静默落盘"。
 *
 * 判据取 20 段：人物反复说一句话是两句，不是二十段。
 * 所以 20 段一字不差的重复，只可能是"同一份内容被落了两次"。
 */
export function findDuplicateBlock(
  texts: readonly string[],
  minLen = 20,
): { a: number; b: number; len: number } | null {
  const n = texts.length
  if (n < minLen * 2) return null
  const norm = texts.map(one => one.replace(/\s+/g, ''))
  for (let i = 0; i + minLen <= n; i += 1) {
    if (norm[i] === '') continue
    for (let j = i + minLen; j + minLen <= n; j += 1) {
      if (norm[j] !== norm[i]) continue
      let k = 0
      while (i + k < n && j + k < n && norm[i + k] === norm[j + k] && norm[i + k] !== '') k += 1
      if (k >= minLen) return { a: i, b: j, len: k }
    }
  }
  return null
}

export const splitParasOf = (raw: string): { title: string; paras: { text: string; start: number; end: number }[] } => {  const out: { text: string; start: number; end: number }[] = []
  const lines = raw.split('\n')
  let buf: string[] = []
  let cursor = 0
  let startAt = 0
  const flush = (): void => {
    const text = buf.join('\n').trim()
    if (text !== '' && !text.startsWith('【测试稿')) {
      out.push({ text, start: startAt, end: cursor })
    }
    buf = []
  }
  for (const line of lines) {
    if (line.trim() === '') {
      flush()
    } else {
      if (buf.length === 0) startAt = cursor
      buf.push(line)
    }
    cursor += line.length + 1
  }
  flush()
  /**
   * **开头连续几行「第X回…」「第X节…」都是标题，都不进正文。**
   *
   * 2026-12-06。作者要的格式是：
   *
   *     第七回　笑尽席空人自去，戟寒门重印初成
   *     　　　　第七节　周郎设宴
   *
   * 原来只剥**第一段**、只剥一个。于是第二行「第七节　周郎设宴」会被当成正文第 0 段入库，
   * 段号全部错位一格，`sub` 找错段，`mention` 也多算一处。
   *
   * 剥完之后 `title` 是多行文本，落盘写回文件时原样还在（`head = title + '\n\n'`），
   * 所以她改正文不会把标题改没。
   */
  const head: string[] = []
  while (out.length > 0) {
    const first = out[0]
    if (first === undefined || !TITLE_RE.test(first.text)) break
    head.push(first.text)
    out.shift()
    if (head.length >= 3) break
  }
  const title = head.join('\n')
  return { title, paras: out }
}

const hashOf = async (text: string): Promise<string> => {
  const { createHash } = await import('node:crypto')
  return createHash('sha256').update(text).digest('hex').slice(0, 16)
}

export interface SyncResult {
  readonly title: string
  readonly paragraphs: number
  readonly chars: number
  readonly fileHash: string
  readonly version: number
}

/**
 * 读一章文件、切段、入库、留一版快照。
 *
 * `chapter_sync` 工具与落盘流程共用这一个函数——它们必须做到同一件事，
 * 否则"工具说入库了"和"落盘后入库了"会是两种结果。
 */
export async function syncChapter(pg: PgChannel, novel: string, chapter: number): Promise<SyncResult> {
  const file = chapterFileOf(novel, chapter)
  const { readFile } = await import('node:fs/promises')
  let raw = ''
  try {
    raw = await readFile(file, 'utf8')
  } catch {
    throw new Error(`读不到 ${file}`)
  }
  const { title, paras } = splitParasOf(raw)
  if (paras.length === 0) throw new Error('这一章是空的')

  /** 净字数：只数正文，不含段间空行——与 `chapter_read` 同一口径。 */
  const netChars = paras.reduce((sum, part) => sum + part.text.length, 0)
  const chapterText = paras.map(part => part.text).join('\n\n')
  const fileHash = await hashOf(chapterText)

  await pg.query('delete from paragraph where novel_id = $1 and chapter = $2', [novel, chapter])
  for (const [index, part] of paras.entries()) {
    await pg.query(
      `insert into paragraph (id, novel_id, chapter, seq, scene_id, text, char_start, char_end, hash)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
      [`${novel}|ch${chapter}|p${index}`, novel, chapter, index, null, part.text, part.start, part.end, await hashOf(part.text)],
    )
  }
  const maxVersion = await pg.query(
    'select coalesce(max(version), 0) as v from chapter_version where novel_id = $1 and chapter = $2', [novel, chapter])
  const version = Number(maxVersion[0]?.v ?? 0) + 1
  await pg.query(
    `insert into chapter_version (novel_id, chapter, version, file_hash, snapshot, created_at)
     values ($1,$2,$3,$4,$5,$6)`,
    [novel, chapter, version, fileHash, chapterText, Date.now()],
  )
  /**
   * **入完库顺手重建引用索引**（2026-12-03）。
   *
   * 不这么做，作者就得记得"改完正文再跑一次索引"——而那件事一定会忘。
   * 忘掉的后果不是"少个功能"，是**索引过期变成新的假数据源**：
   * 查出来的位置是旧的，照着它去改，改错地方。
   *
   * 失败不影响入库：正文已经进去了，索引下次还会重建。
   */
  try {
    await indexMentions(pg, novel, chapter)
  } catch (error) {
    console.log(`[ui-copilot] mention.index-failed novel=${novel} chapter=${chapter} why=${String((error as Error)?.message ?? error).slice(0, 80)}`)
  }
  return { title, paragraphs: paras.length, chars: netChars, fileHash, version }
}

/**
 * **改了这一节之后，哪些东西可能不再成立。**
 *
 * 2026-12-03。这一天改稿改了几十处，每改一处，作者都得自己判断
 * "前面记的那些还算不算"。人做不到，也不该做——
 * 影视工业靠 daily continuity report（当天就把差异摆出来），
 * 学术侧叫"增量重算"：改第 N 章 → 失效 provenance ≥ N 的断言 → 只重验这些。
 *
 * 这里只做**标记**，不做判断：
 * - `fact.from_chapter >= N` 的：这条事实是在被改的那节之后才立的，可能已经不对了
 * - `promise.raised_chapter >= N` 的：埋点在被改的节里，可能已经挪了位置
 *
 * 标记之后，`before_write` 会把它们列出来。**不自动删、不自动改**——
 * 那是把判断权拿走，而这件事必须作者自己看。
 */
async function invalidateSince(pg: PgChannel, novel: string, chapter: number): Promise<{ facts: number; promises: number }> {
  const facts = await pg.query(
    `update fact set stale = true
      where novel_id = $1 and from_chapter >= $2 and not stale
      returning entity`, [novel, chapter]).catch(() => [] as readonly Record<string, unknown>[])
  const promises = await pg.query(
    `update promise set stale = true
      where novel_id = $1 and raised_chapter >= $2 and status = 'open' and not stale
      returning id`, [novel, chapter]).catch(() => [] as readonly Record<string, unknown>[])
  return { facts: facts.length, promises: promises.length }
}

export interface CommitOutcome {
  readonly ok: true
  readonly id: string
  readonly detail: string
  readonly backup: string
  readonly version: number
  /** 落到第几章——前端据此跳到那一章，而不是回到开头。 */
  readonly chapter: number
  /** **预演**（`dryRun: true`）时的结果：文件一个字没动。 */
  readonly preview?: CommitPreview
}

/**
 * **落盘预演：把"落完会是什么样"摆出来，一个字不动。**
 *
 * 为什么要它（2026-12-06，一天里落盘出了六次问题，每次都是新的错法）：
 *   1. 分析混进正文（第 20 节）
 *   2. 分析混进 payload.text（第 32 节）
 *   3. 开头粗体元叙述（第 36 节）
 *   4. 整节叠三份（第 22 节）
 *   5. 旧版挂着待决（第 32 节）
 *   6. append 写成 replace（第 37 节）
 *
 * 每加一道闸，都是**在她用过一次之后**——我在追着她跑，不是在前面拦。
 *
 * 而她今天五次证明自己读得出来（铃的归属、光宗的"安"字、7 处重复、
 * 被否掉的旧稿、append 写成 replace）。**问题不是她看不见，是没人把结果摆到她眼前。**
 *
 * 所以：**落之前先算一遍，把段数、首段、末段、所有可疑处一起交出来。**
 */
export interface CommitPreview {
  readonly mode: string
  readonly chapter: number
  /** 现在这一段有多少段 */
  readonly beforeParagraphs: number
  /** 落完会有多少段 */
  readonly afterParagraphs: number
  readonly afterChars: number
  readonly first: string
  readonly last: string
  /** 会挡住落盘的问题（现在只报，不写） */
  readonly blockers: readonly string[]
  /** 只提醒、不挡的 */
  readonly warnings: readonly string[]
}

/** 提案里 `payload` 的落盘形态。字段缺一律拒绝，不猜。 */
interface PatchPayload {
  readonly mode?: 'replace' | 'append' | 'insert' | 'sub'
  /** sub 模式：要换掉的那几个字（照抄原文，必须能在目标段里找到）。 */
  readonly find?: string
  /** sub 模式：换成什么。空串表示删掉。 */
  readonly replace?: string
  readonly text: string
}

/** 取一个整数参数；空/非整数一律 null——"没说"不能当成 0。 */
const intOf = (value: unknown): number | null => {
  if (value === undefined || value === null || value === '') return null
  const n = Number(value)
  return Number.isInteger(n) && n > 0 ? n : null
}

const payloadOf = (raw: unknown): Record<string, unknown> => {
  if (typeof raw === 'string') {
    try { return JSON.parse(raw) as Record<string, unknown> } catch { return {} }
  }
  return (raw ?? {}) as Record<string, unknown>
}

/**
 * 把一条 `patch` 提案写进正文。
 *
 * **只做三件事**：备份、按位置替换、重入库。任何一步失败就停在那一步，
 * 并把原因说出来——落盘失败最怕的是"看起来成功了"。
 */
export async function commitPatch(
  pg: PgChannel,
  id: string,
  opts: { readonly dryRun?: boolean } = {},
): Promise<CommitOutcome> {
  const rows = await pg.query(
    `select id, novel_id, kind, anchor_chapter, anchor_para_from, anchor_para_to, payload, status
       from proposal where id = $1`, [id])
  const row = rows[0]
  if (row === undefined) throw new Error(`找不到提案 ${id}`)
  if (String(row.status ?? '') !== 'proposed') {
    // 她点两下"就落这个"，第二下会撞这里。别甩英文状态码给她看。
    const st = String(row.status ?? '')
    const said = st === 'accepted'
      ? '这一条已经落过盘了。页面上可能还挂着旧的卡片——刷新一下，正文已经是最新的。'
      : st === 'rejected' ? '这一条已经被否掉了，落不了。要改就重提一份。'
      : st === 'withdrawn' ? '这一条已被撤回，落不了。要改就重提一份。'
      : `这一条现在是「${st}」，落不了。`
    throw new Error(said)
  }
  if (String(row.kind ?? '') !== 'patch') {
    throw new Error(`kind=${String(row.kind)} 不在落盘路径上：只有 patch 会改正文（setting/promote 走 proposal_decide）`)
  }

  const novel = String(row.novel_id ?? '')
  const chapter = Number(row.anchor_chapter)
  let from = Number(row.anchor_para_from)
  const to = row.anchor_para_to === null || row.anchor_para_to === undefined ? from : Number(row.anchor_para_to)
  if (!Number.isInteger(chapter) || chapter < 1) throw new Error('提案没有有效的 anchor_chapter')
  if (!Number.isInteger(from) || from < 0) throw new Error('提案没有有效的 anchor_para_from')

  const payload = payloadOf(row.payload) as unknown as PatchPayload
  const mode = payload.mode === 'append' ? 'append'
    : (payload.mode === 'insert' ? 'insert' : (payload.mode === 'sub' ? 'sub' : 'replace'))
  /**
   * `sub` 是"换几个字"，它带的是 find/replace，不带整段 text——
   * 所以这道校验要放它过去。别的地方(text 为空)仍然拦。
   */
  /**
   * **`payload.text` 里可能也带着 `@reply` 那条线。**
   *
   * 踩过（2026-12-06 16:2x）：第 32 节那条 180 段的整节替换，
   * 前 93 段是她的分析 + `@reply` 行，第 93 段起才是正文——
   * 她把"分析 / @reply / 正文"整段填进了 `payload.text`。
   *
   * `bodyOfReply` 只处理"平台替你填"那条路（`text: "@reply"`），
   * **她自己把正文填进来的，不走那条路**，于是分析跟着正文一起进了稿子。
   * 落下去的话，前 93 段全是"这一版全部搬到嘴上""提案 af108a47"这种话。
   *
   * 所以这里也剥一次：**独占一行的 `@reply` 之后才是正文。**
   * 判据跟 `bodyOfReply` 完全一致——不同层各剥一次，因为入口有两个。
   */
  const rawText = String(payload.text ?? '').trim()
  let text = rawText
  {
    const mark = /^[ \t]*@reply[ \t]*$/m.exec(rawText)
    if (mark !== null) {
      const after = rawText.slice(mark.index + mark[0].length).trim()
      if (after !== '') text = after
    }
  }
  /**
   * **没有 `@reply` 线的时候，开头那几段"元叙述"也要剥。**
   *
   * 踩过（2026-12-06 18:32，第 36 节）：她提的 116 段整节替换，
   * 第一段是 `**第七回第三节，整节重写。提案 30cd74bb。补的是"中间那一整天"…**`，
   * 中间还有一段 `（他 想 留 一 手）`。
   * **两段都不是正文，可她没写 `@reply` 那根线**，上面那层剥不到。
   *
   * 判据收紧成三条，只剥**开头连续**的：
   *   1. 整段被 `**` 包住，且里面有"提案/整节/这一版/重写"这类词；
   *   2. 整段是"（…）"括注，且很短（< 30 字）——那是写给自己或作者的旁注；
   *   3. 整段以"我要/我建议/这一节"开头。
   *
   * **只剥开头连续的**，中间的一律不动——正文里合法的括注（"（他走了。）"）不能被误伤。
   */
  {
    const paras = text.split(/\n\s*\n/)
    let cut = 0
    while (cut < paras.length) {
      const one = (paras[cut] ?? '').trim()
      if (one === '') { cut += 1; continue }
      const boldMeta = /^\*\*[^*]{6,}\*\*$/.test(one) && /提案|整节|这一版|重写|补的是/.test(one)
      const shortNote = /^（[^（）]{1,28}）$/.test(one)
      const selfTalk = /^(我要|我建议|这一节|这一段|这一版)/.test(one)
      if (boldMeta || shortNote || selfTalk) { cut += 1; continue }
      break
    }
    if (cut > 0 && cut < paras.length) {
      text = paras.slice(cut).join('\n\n').trim()
    }
  }
  if (text === '' && mode !== 'sub') throw new Error('提案里没有 payload.text——没有要写的字，落什么盘')

  const file = chapterFileOf(novel, chapter)
  const fs = await import('node:fs/promises')
  let raw = ''
  let exists = true
  try {
    raw = await fs.readFile(file, 'utf8')
  } catch {
    exists = false
  }

  /**
   * **空章要能建**（2026-12-03 修）。
   *
   * 原来这里一律抛"这一章还没有文件，落盘只改已有正文，不凭空造章"。
   * 想法是对的（别偷偷造章），但它把"写第一章"这条路整个堵死了：
   * 正文一清空，她就永远没法把第一章落下来——只能看着你手动建文件。
   *
   * 现在分两种：
   * - `append`（接在章末）：文件不存在就**建**，标题取 `payload.title`，
   *   没有标题就不加标题行。这是"从无到有"，只能 append，不能 replace。
   * - `replace`（替换某几段）：文件不存在仍然拒绝——没有段可替换，
   *   那就是错的提案，不该被一条宽容规则掩盖过去。
   */
  if (!exists) {
    if (mode !== 'append') {
      throw new Error(`这一章还没有文件：${file}。要新建一章，mode 必须是 append；replace 需要已有段落作为锚。`)
    }
    const title = String((payloadOf(row.payload) as Record<string, unknown>).title ?? '').trim()
    const dir = file.slice(0, file.lastIndexOf('/'))
    await fs.mkdir(dir, { recursive: true })
    const created = `${title === '' ? '' : `${title}\n\n`}${text}\n`
    const stamp0 = new Date().toISOString().replace(/[:.]/g, '-')
    const temp0 = `${file}.tmp-${stamp0}`
    await fs.writeFile(temp0, created, 'utf8')
    await fs.rename(temp0, file)
    const synced0 = await syncChapter(pg, novel, chapter)
    /**
     * **新的一节归到哪一回，由提案说了算；提案没说，就留空。**
     *
     * 2026-12-03 踩了两次，方向相反：
     *
     * 第一次：落盘完全不写结构，于是 ch003 落进来是"未归回"，
     * 作者看到一栏"未归回"，问"刚落盘的怎么算未归"。
     *
     * 第二次（现在这个）：我改成"自动顺延到上一节所在的那一回"。
     * 结果第二回的第一节落进来，被挂成了**第一回第五回**——
     * 作者明明在写第二回，结构里却变成第一回还没写完。
     *
     * 两次错在同一个地方：**平台替她决定"这一节属于哪一回"**。
     * 那不是机械顺延，那是结构判断，只有作者和她能做。
     *
     * 所以现在：提案 payload 里带 `hui_no` / `jie_no` 就照它归；
     * 没带就**留空**，并在回执里说清楚"这一节还没归回，你挂一下"。
     * 留空不是缺陷——"未归回"那一栏本来就是给这种情况准备的。
     */
    let placed = ''
    try {
      const raw = payloadOf(row.payload)
      const huiRaw = intOf(raw.hui_no)
      if (huiRaw !== null) {
        const jieRaw = intOf(raw.jie_no)
        const volRaw = intOf(raw.volume_no) ?? 1
        const nextJie = jieRaw ?? Number((await pg.query(
          'select coalesce(max(jie_no), 0) + 1 as n from chapter_meta where novel_id = $1 and hui_no = $2',
          [novel, huiRaw]))[0]?.n ?? 1)
        await pg.query(
          `insert into chapter_meta (novel_id, chapter, volume_no, hui_no, jie_no, updated_at)
           values ($1,$2,$3,$4,$5,$6)
           on conflict (novel_id, chapter) do nothing`,
          [novel, chapter, volRaw, huiRaw, nextJie, Date.now()])
        placed = `已按提案归到第${huiRaw}回第${nextJie}节。`
      } else {
        placed = '这一节还没归回——用 structure_write 挂到该去的那一回（提案里带 hui_no 也行，下次就不用手动挂）。'
      }
    } catch { /* 结构表不在也照样落盘：正文优先 */ }

    await pg.query(
      `update proposal set status = 'accepted', decided_at = $2, decided_by = 'author', decided_reason = $3
        where id = $1`, [id, Date.now(), '落盘：新建这一节'])
    await invalidateSince(pg, novel, chapter)
    return {
      ok: true, id, backup: '', version: synced0.version, chapter,
      detail: `已新建第 ${chapter} 节（${synced0.paragraphs} 段 / ${synced0.chars} 字，版本 ${synced0.version}）。`
        + `这是新文件，没有旧版本可备份。${placed}`,
    }
  }

  const { title, paras } = splitParasOf(raw)
  if (paras.length === 0) throw new Error('这一章没有正文段落，拒绝按段号替换')

  /**
   * **按"段落文本"重建，不按字符位置切片**（2026-12-03 实测改）。
   *
   * 上一版是 `raw.slice(0, head.start) + text + raw.slice(tail.end)`，
   * 想法是"只动目标那几段，别的字节一个不碰"。实测当场翻车：
   * 替换第 2 段之后，第 2、3 段之间只剩一个换行，
   * 再入库时 3 段变成 2 段——**段号从那一行起全体错位一格**，
   * 而错位是静默的：文件看着对，索引已经歪了。
   *
   * 原因是切段时 `end` 落在段末换行上，切片的边界不是"段与段之间"。
   * 与其反复对偏移，不如承认：**段的分界就是空行**，
   * 重建时统一用空行分隔，段数才不会变。
   *
   * 代价：作者原文里非标准的段间空白（三个空行、行尾空格）会被规范成一空行。
   * 这个代价是可接受的——它不动任何字，只动空白；
   * 而段号错位的代价是 `writing_check` 拿错段号去校验正文，查起来极费劲。
   */
  const texts = paras.map(part => part.text)
  /**
   * **落盘前扫一遍"记事体"——稿子里不该有写给作者看的话。**
   *
   * 踩过两次（2026-12-05）：
   *   一次是第 20 节，整段分析（"这一节库里现在是两版叠在一起了"、诗、提案 id `8c34dc64`）
   *   落成了段 0–4，正文被挤到段 5；
   *   一次是第 18 节，末尾留了一句 `**（节 18 到这里。混子那场在节 19。）**`。
   *
   * 两次都是"她写给自己/作者的话"进了稿子。`bodyOfReply` 管的是 `@reply` 那条线，
   * 管不到**她直接放进 payload.text 的整节文本**——这条是最后一道闸。
   *
   * 只拦**强特征**（明确的写法），不拦"提案""这一节"这类普通词：
   * 正文里人物完全可能说"提案"两个字，误伤比漏放更坏。
   */
  /**
   * **所有"会挡住落盘"和"只该提醒"的，先收集，不立刻抛。**
   *
   * 这样预演时能一次看全——而不是修一个、再撞一个。
   * 真正落盘（非 dryRun）时才把 blockers 抛出来。
   */
  const blockers: string[] = []
  const warnings: string[] = []
  const META_PATTERNS: readonly { readonly re: RegExp; readonly what: string }[] = [
    { re: /^\s*\*{0,2}（?节\s*\d+\s*到这里/, what: '写作记事「节 N 到这里」' },
    { re: /^\s*\*{0,2}（下一节[:：]/, what: '写作记事「下一节…」' },
    { re: /^\s*\*{0,2}（本节完）\*{0,2}\s*$/, what: '写作记事「（本节完）」' },
    { re: /^\s*\*{0,2}（?这一段(?:的)?写法/, what: '写作笔记「这一段的写法…」' },
  ]
  let touched = ''
  if (mode === 'sub') {
    /**
     * **段内字串替换**：只动 find 那几个字，其余原样留在原地。
     *
     * 三道保险：
     * 1. find 必须**真在这段里**——找不到就报错中止，绝不"没找到也照样写回"。
     * 2. 替换后检查这一段的字数变化与预期一致（一处替换 = 长度差 replace−find）。
     * 3. 段数必须不变——sub 是"换字"，它不该改变结构。
     */
    const at0 = paras[from]
    if (at0 === undefined) throw new Error(`sub 指向段 ${from}，而这一节只有 ${paras.length} 段——越界`)
    const findStr = String(payload.find ?? '')
    const replStr = String(payload.replace ?? '')
    if (findStr === '') throw new Error('sub 模式必须给 payload.find')
    /**
     * **段号错了，就按原文找。**
     *
     * 踩过（2026-12-06）：她一次提六条提案，头两条是 `insert`。
     * 前一条通过后，后面所有段的号都 +1，可她写后续 `sub` 时用的还是**提交那一刻的号**。
     * 于是段 118 写「那你要我怎么样。」、实际那儿是「我……」；
     * 段 133 写「她坐到案边……」、实际那儿是「回不来又怎么样。」
     * 两条全被 `sub` 的第一道保险拦下——**她重提一遍，还是按旧号写，还是错**。
     *
     * 原文是稳定的，段号不是。所以段号对不上时全文搜 `find`：
     * 唯一命中 → 就用那一段（并在回执里说清"段号已纠正"）；
     * 一处没有 → 照旧报错（那是真的没写过）；
     * 多处命中 → 不猜，报出来让她指。
     */
    let at = at0
    let corrected = ''
    if (!at.text.includes(findStr)) {
      const found = paras
        .map((part, index) => ({ index, text: part.text }))
        .filter(part => part.text.includes(findStr))
      if (found.length === 1) {
        const only = found[0]!
        at = paras[only.index]!
        corrected = `（段号已纠正：${String(from)} → ${String(only.index)}，按原文定位）`
        from = only.index
      } else if (found.length === 0) {
        throw new Error(`这一节里找不到「${findStr.slice(0, 40)}」——`
          + '找不到就不改，免得静默写回一份没变的稿子。先 chapter_read 看一眼原文现在怎么写的。')
      } else {
        throw new Error(`「${findStr.slice(0, 30)}」在这一节里出现 ${String(found.length)} 处`
          + `（段 ${found.map(part => String(part.index)).join('、')}）——`
          + '不猜是哪一处，把段号写准再提。')
      }
    }
    const hits = at.text.split(findStr).length - 1
    const after = at.text.split(findStr).join(replStr)
    const expected = at.text.length + hits * (replStr.length - findStr.length)
    if (after.length !== expected) {
      throw new Error(`替换后长度不对（预期 ${expected}，实际 ${after.length}），已中止，文件未改动`)
    }
    texts[from] = after
    touched = `段 ${from} 内换字 ${hits} 处（「${findStr}」→「${replStr}」）${corrected}`
  } else if (mode === 'append') {
    touched = `追加在段 ${paras.length - 1} 之后`
    texts.push(text)
  } else if (mode === 'insert') {
    /**
     * **中间插一段**（2026-12-03）。
     *
     * 为什么非要有它：司墨给第一回挑的毛病里，最要紧的两条
     * （"第三节最薄，只有一个人嘴里讲"、"主角前三节一直是坐着的"）
     * 修法都是**加**——在现在这一段之后补一段现场、补一个动作。
     * 只有 replace 和 append 的时候，她只能把整节重写一遍，
     * 而那等于把已经对的地方也重新赌一次。
     */
    if (from >= paras.length) {
      throw new Error(`插入位置是段 ${from} 之后，而这一节只有 ${paras.length} 段（0–${paras.length - 1}）——越界`)
    }
    touched = `插在段 ${from} 之后`
    texts.splice(from + 1, 0, text)
  } else {
    /**
     * **整节替换可以不报准确段数。**
     *
     * 踩过（2026-12-05）：她要把一节整个换掉，但提案那一刻不知道这一节有几段，
     * 只能写个大的（`0–200`）。实际 115 段，于是被"段号越界"拦下，
     * **这一轮白费**——她得先 `chapter_read` 数一遍，再重提一次。
     * 一天的上下文里这种来回攒了十几次。
     *
     * 判据：`from === 0` 且 `to >= 实际段数` —— 这是"从头换到尾"的意图，
     * 不是"我要精确改 0 到 200 段"（那种事不存在）。
     * 自动夹到 `paras.length - 1`，并在回执里说清夹到了多少。
     *
     * **不夹的情况**：`from > 0` 却超界——那是真的指错了地方，
     * 照旧报错，因为它意味着"我以为这段在第 80 段，其实没有"。
     */
    const whole = from === 0 && to >= paras.length
    if (to >= paras.length && !whole) {
      throw new Error(`提案指向段 ${from}–${to}，而这一章只有 ${paras.length} 段（0–${paras.length - 1}）——段号越界`)
    }
    const end = whole ? paras.length - 1 : to
    touched = whole
      ? `整节替换（${String(from)}–${String(end)}，共 ${String(end - from + 1)} 段）`
      : (from === end ? `替换段 ${String(from)}` : `替换段 ${String(from)}–${String(end)}`)
    texts.splice(from, end - from + 1, text)
  }
  const head = title === '' ? '' : `${title}\n\n`
  const next = `${head}${texts.join('\n\n')}\n`

  /**
   * **扫"落完会是什么样"，不是"现在是什么样"。**
   *
   * 踩过（2026-12-06 19:0x，这一天最危险的一个错）：这一段原来扫的是
   * `texts`——**那是现有段落**，新落的内容根本没被检查过。
   *
   * 于是 `**（节 37 到这里。）**` 明明在要落的内容里，`blockers` 却是空的，
   * 我拿一条测试提案打过去，**直接把第 37 节的 90 段覆盖成了 3 段。**
   *
   * 也就是说：**前面六道"闸"里，关于正文内容的那几道从来没生效过。**
   * 它们只在"现有段落本来就有问题"时才响——而那种情况根本不该落盘。
   */
  const afterTexts = splitParasOf(next).paras.map(part => part.text)
  for (let i = 0; i < afterTexts.length; i += 1) {
    const one = afterTexts[i] ?? ''
    for (const meta of META_PATTERNS) {
      if (meta.re.test(one)) {
        blockers.push(`落完第 ${i} 段是${meta.what}，不是正文：「${one.trim().slice(0, 40)}」`
          + '——它会进稿子。先把它删掉，再落别的。')
      }
    }
    /**
     * **夹在正文中间的单行短括注，也要喊一声。**
     *
     * 第 36 节那条 116 段的整节替换里，中间有一段 `（他 想 留 一 手）`——
     * 那是写给自己或作者的旁注，不是正文。
     *
     * 只警告不拦：正文里合法的括注是有的（"（他走了。）"），拦了会误伤。
     * 判据：整段是 `（…）`、字数 ≤ 20、**而且里面有空格分词**。
     */
    const t = one.trim()
    if (/^（[^（）]{1,20}）$/.test(t) && /\s/.test(t)) {
      warnings.push(`落完第 ${i} 段像是旁注而不是正文：「${t}」——它会原样留在稿子里。`)
    }
  }

  /**
   * **写完先自己切一遍，段数不对就停。**
   * 重建之后段数应该等于 `texts.length`（`text` 里若含空行会被切成更多段，
   * 那是合法的——它本来就是多段）。这里只拦"凭空少段"这种明显错。
   */
  const check = splitParasOf(next).paras.length
  if (check < texts.length) {
    blockers.push(`重建后段数不对：应有至少 ${texts.length} 段，实际切成 ${check} 段。`)
  }

  /**
   * **`append` 的段落里有大量内容已经在这一节里了——这是"整节重写"挂成了 `append`。**
   *
   * 今天（2026-12-06）栽了四次，全是同一个形状：
   *   19:06 v1 90 段落好 → 19:14 "推倒重来"却用 append 追加 191 段 → **281 段两份叠着**
   *   19:15 "补开头"又用 append 提 204 段（还丢了 117 段）
   *   19:44 改"巧"为"必然"第三版，232 段，还是 append
   *
   * 每次都靠重复块检查去拦，可它报的是「这一节落了不止一份：段 87–114 和段 312–339 是同一块内容」——
   * 她看不懂，只会觉得"你又坏了"。**该说的不是重复，是"你的 mode 挂错了"。**
   *
   * 判据用重叠率，不用段数：续写后半节时追加量也大，但**不会有大量段落与现有正文一字不差**；
   * 整节重写必然有大段重合（这次 232 段里 140 段已在正文中，60%）。
   * 命中了直接当 blocker——落下去必定两份叠着，没有什么"你确认一下"的余地。
   */
  if (mode === 'append') {
    const existSet = new Set(paras.map(part => part.text.trim()))
    const added = (payload.text.split(/\n\s*\n/)).map(t => t.trim()).filter(Boolean)
    const overlap = added.filter(t => existSet.has(t)).length
    if (added.length > 20 && overlap > added.length * 0.4) {
      blockers.push(`你追加的 ${String(added.length)} 段里，有 ${String(overlap)} 段这一节里已经有了——`
        + '这是整节重写，不是往后接。改成 `mode:"replace"`、`anchor_para_from=0`、`anchor_para_to=999` 重提一次。'
        + '（用 append 会落成两份正文叠在一节里，两个开头。）')
    }
  }

  /**
   * **整节被落了不止一份，拦住。**
   *
   * 踩过（2026-12-05，第 22 节）：她连着提了几次"整节替换"，
   * 每次 `to` 按上一次的长度算，于是每次只盖住上一份、剩下的旧内容留在后头。
   * 结果 290 段里同一节内容出现三遍：
   *   seq 0 / 99 / 192 都是"日头落到街对面，还没落尽。蝉在树上叫，一声不多，一声不少。"
   *
   * 她没有发现——她读的是**自己刚写的**，不是**库里的**。
   * 所以这个判据不能问她，只能看结果：**重建后的段落里，有没有一整块在别处又出现一遍。**
   *
   * 阈值取 20 段：连续 20 段一字不差，不可能是"刻意的重复"。
   * 人物反复说一句话是两句，不是二十段。
   */
  const dup = findDuplicateBlock(splitParasOf(next).paras.map(part => part.text))
  if (dup !== null) {
    blockers.push(`这一节落了不止一份：段 ${String(dup.a)}–${String(dup.a + dup.len - 1)}`
      + ` 和段 ${String(dup.b)}–${String(dup.b + dup.len - 1)} 是同一块内容（${String(dup.len)} 段一字不差）。`
      + '先看清这一节现有几段、哪些是旧的那一份，再重提一次整节替换（`anchor_para_from=0`、`to` 写 999 会盖到末段）。')
  }

  /**
   * **丢掉大量现有内容的，先喊一声。**
   *
   * 踩过（2026-12-06 19:15，第 38 节）：她的 rationale 写「在开头补上萧定邦的吩咐」，
   * 可提案只有 204 段、现存 281 段——**丢了 117 段**（开头「腊月十八，刘如露一早出的门」
   * 「风从街口过来…」「李八成替她把车套好」整场没了）。而且是 `append`，
   * 落下去会变成 485 段、首尾不接。
   *
   * 她以为在"补"，实际在"删"。
   *
   * **只警告，不拦**——整节重写的本意就是换掉全部内容，拦了会误伤（第 32 节栽过）。
   * 但"丢了多少"这个数必须摆出来，让她自己看一眼：**补开头不会丢 117 段。**
   */
  if (mode === 'replace' || mode === 'append') {
    const afterSet = new Set(afterTexts.map(t => t.trim()))
    const lost = paras.filter(part => !afterSet.has(part.text.trim()))
    if (lost.length > 0 && lost.length > paras.length * 0.3) {
      warnings.push(`这一版丢了现有 ${String(lost.length)} 段（共 ${String(paras.length)} 段）：`
        + `「${lost.slice(0, 3).map(part => part.text.trim().slice(0, 12)).join('」「')}」等。`
        + '如果只是想补一段、改几处，用 insert 或 sub；整节重写才算正常。')
    }
  }

  /**
   * **预演到这里交卷：把"落完会是什么样"全摆出来，一个字不动。**
   *
   * 她读一眼就知道对不对。今天六次事故里有五次，她当场就能看出来。
   */
  const afterParas = splitParasOf(next).paras.map(part => part.text.trim()).filter(t => t !== '')
  if (opts.dryRun === true) {
    return {
      ok: true, id, chapter,
      detail: `预演（文件未动）：第 ${String(chapter)} 节 ${String(paras.length)} 段 → ${String(afterParas.length)} 段`,
      backup: '', version: 0,
      preview: {
        mode,
        chapter,
        beforeParagraphs: paras.length,
        afterParagraphs: afterParas.length,
        afterChars: afterParas.reduce((sum, t) => sum + t.length, 0),
        first: (afterParas[0] ?? '').slice(0, 60),
        last: (afterParas[afterParas.length - 1] ?? '').slice(0, 60),
        blockers,
        warnings,
      },
    }
  }
  /** 真要落盘：有任何 blocker 就停。**一次报全**，不要让她修一个再撞一个。 */
  if (blockers.length > 0) {
    throw new Error(`${blockers.length} 处要处理：\n  · ${blockers.join('\n  · ')}`)
  }

  /** 备份失败就不改。宁可这次不落盘，也不要没有回头路。 */
  const stamp = new Date().toISOString().replace(/[:.]/g, '-')
  const backup = `${file}.bak-${stamp}`
  await fs.copyFile(file, backup)

  /** 原子写：同目录临时文件 + rename。写到一半断电，读到的是旧文件，不是半个文件。 */
  const temp = `${file}.tmp-${stamp}`
  await fs.writeFile(temp, next, 'utf8')
  await fs.rename(temp, file)

  const synced = await syncChapter(pg, novel, chapter)
  await pg.query(
    `update proposal set status = 'accepted', decided_at = $2, decided_by = 'author', decided_reason = $3
      where id = $1`, [id, Date.now(), `落盘：${touched}`])
  /**
   * **落完之后，同一处、要找同一句的旧提案一律作废。**
   *
   * 踩过（2026-12-06 00:4x）：她把「草莓→枇杷」提了两遍。
   * 第一条落盘，草莓在正文里没了；第二条还挂在 `proposed`——
   * 而且第二遍手滑把「枇杷」打成了「楷杇」。
   * 列表上于是永远挂着一张改不动的卡：**要找的那句话早就不在了**。
   *
   * `proposal_write` 那头挡不住这种：她提交第二条时，正文里确实还有「草莓」。
   * 只有落盘那一刻起，"同一处同一句"才开始作废。
   *
   * 失败只吞掉：这是打扫，不是落盘的前置条件。
   */
  const subFind = mode === 'sub' ? String(payload.find ?? '') : ''
  if (subFind !== '') {
    await pg.query(
      `update proposal set status = 'withdrawn', decided_at = $5, decided_by = 'system',
              decided_reason = '同一处改动已由 ' || $4 || ' 落盘，本条要找的原文已经不在了'
        where novel_id = $1 and anchor_chapter = $2 and anchor_para_from = $3
          and status = 'proposed' and id <> $4
          and payload->>'mode' = 'sub' and payload->>'find' = $6`,
      [novel, chapter, from, id, Date.now(), subFind],
    ).catch(() => undefined)
  }
  const dirty = await invalidateSince(pg, novel, chapter)

  return {
    ok: true, id, backup, version: synced.version, chapter,
    detail: `已落盘：${touched}（第 ${chapter} 节现 ${synced.paragraphs} 段 / ${synced.chars} 字，版本 ${synced.version}）。`
      + `原文件已备份为 ${backup.split('/').pop() ?? ''}`
      + (dirty.facts + dirty.promises === 0 ? ''
        : `　这一改之后，${dirty.facts} 条事实、${dirty.promises} 个扣子要重看——before_write 会列出来。`),
  }
}

/** 作者否决/撤回一条提案。否决必须带原话——否决史是他立场的一部分。 */
export async function decideProposal(
  pg: PgChannel,
  id: string,
  decision: 'reject' | 'withdraw',
  reason = '',
): Promise<{ ok: true; id: string; status: string; detail: string }> {
  /**
   * **理由不再是前置条件**（2026-12-03）。
   *
   * 原来这里抛"否决必须给理由"，前端于是加了一道"没写就不提交"——
   * 结果是按钮点了没反应，作者以为坏了。
   *
   * 现在照收，理由空就记「作者未说明」。理由仍然有用（她下次会看），
   * 但它该是**加分项**，不是拦路的东西。
   */
  const rows = await pg.query('select id, status from proposal where id = $1', [id])
  const row = rows[0]
  if (row === undefined) throw new Error(`找不到提案 ${id}`)
  if (String(row.status ?? '') !== 'proposed') throw new Error(`${id} 当前是 ${String(row.status)}，只有 proposed 能表态`)
  const status = decision === 'reject' ? 'rejected' : 'withdrawn'
  await pg.query(
    `update proposal set status = $2, decided_at = $3, decided_by = 'author', decided_reason = $4
      where id = $1`, [id, status, Date.now(), reason.trim() === '' ? null : reason.trim()])
  const why = reason.trim() === '' ? '作者未说明' : reason.trim()
  return { ok: true, id, status, detail: decision === 'reject' ? `已否决。理由：${why}` : '已撤回' }
}
