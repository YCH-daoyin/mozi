/**
 * 工作台要显示的东西：**全部来自库，一条假的都不留。**
 *
 * 为什么单独一个文件（2026-11-30）：
 * 原来的 `writing-page.ts` 是静态原型，里面写着"第三十七回""王熙凤在第 12 回说过
 * 我从不去后院"——那些是编的，作者一看就知道是假的，于是页面没有任何用处。
 *
 * 这次只做**只读**。理由：现在库里就 1 条设定、2 条批注、2 条提议，
 * 可操作的按钮（接受/否决）等"对话里能跑通一次完整闭环"之后再做——
 * 否则按钮调什么、按错了怎么撤，都还没想清。
 *
 * 但只读版的**取舍已经很明确了**：右栏第一屏是**"在等你什么"**，
 * 不是"检查结果"。因为检查器还没跑过任何真章，摆一堆空栏不如摆一件真事。
 *
 * @module ui-copilot/writing-desk
 */

import type { PgChannel, PgMissing } from './writing-store.js'

export interface DeskChapterRow {
  /** 归属到第几卷/第几回/该回第几节。没归回的是 null。 */
  readonly volumeNo: number | null
  readonly huiNo: number | null
  readonly jieNo: number | null
  readonly huiTitle: string
  /** 节题。「满座」「对账」——目录上显示的是它，不是"第 N 节"。 */
  readonly jieTitle: string
  readonly chapter: number
  readonly paragraphs: number
  readonly chars: number
}

export interface DeskParagraph {
  readonly seq: number
  /** 有未处理的批注指着这一段 */
  readonly noted: boolean
  /** 有待定的提议指着这一段 */
  readonly proposed: boolean
  readonly text: string
}

export interface DeskProposal {
  readonly id: string
  readonly kind: string
  readonly rationale: string
  readonly anchor: string
  readonly createdAt: number
  /**
   * **按下去之前得先看见要写什么。**
   *
   * 落盘按钮是"确认已发生的事实"，不是"确认你提过一条"。
   * 卡上只有理由没有正文，作者按的就是一张空头支票——
   * 所以这里把 payload.text 的头几百字带上来。
   */
  readonly preview: string
  /** replace（替换 anchor 段）/ append（接章末）/ insert（插在锚点段之后）/ 其它 kind 为空 */
  readonly mode: string
  /**
   * **改前是什么。**
   *
   * 只给新文字，作者按的就是一张空头支票——他没法判断"这一改到底是补一句
   * 还是把整段换掉"。有原文在，对照才成立；没有原文（新建章），这里是空串。
   */
  readonly before: string
}

export interface DeskNote {
  readonly id: string
  readonly kind: string
  readonly anchor: string
  readonly text: string
  readonly suggestion: string
}

export interface DeskSetting {
  readonly subject: string
  readonly attr: string
  readonly value: string
  readonly from: number
  readonly to: number | null
  readonly sourceRef: string
}

export interface DeskReject {
  readonly kind: string
  readonly rationale: string
  readonly reason: string
  readonly decidedAt: number
}

export interface DeskData {
  readonly ok: boolean
  readonly why: string
  readonly novel: string
  readonly chapter: number
  readonly chapters: readonly DeskChapterRow[]
  readonly paragraphs: readonly DeskParagraph[]
  readonly proposals: readonly DeskProposal[]
  readonly notes: readonly DeskNote[]
  readonly settings: readonly DeskSetting[]
  readonly rejects: readonly DeskReject[]
  /** 全章净字数——与 `chapter_read` 同口径，不含段间空行 */
  readonly chars: number
}

const empty = (why: string): DeskData => ({
  ok: false, why, novel: '', chapter: 0,
  chapters: [], paragraphs: [], proposals: [], notes: [], settings: [], rejects: [], chars: 0,
})

/** 有提议指向这一段吗——用来在正文里标出来。 */
const anchorHit = (
  chapter: number,
  from: number | null,
  to: number | null,
  seq: number,
): boolean => {
  if (chapter !== 0 && from !== null) {
    // 由调用方保证 chapter 匹配；这里只比段区间
    const lo = from
    const hi = to === null ? from : to
    return seq >= lo && seq <= hi
  }
  return false
}

/** 从 payload 里取"要写进正文的那段字"的预览。取不到就是空。 */
const previewOf = (raw: unknown): string => {
  const payload = (typeof raw === 'string'
    ? ((): Record<string, unknown> => { try { return JSON.parse(raw) as Record<string, unknown> } catch { return {} } })()
    : (raw ?? {})) as Record<string, unknown>
  const text = String(payload.text ?? '').trim()
  if (text === '') return ''
  return text.length > 600 ? `${text.slice(0, 600)}……` : text
}

const modeOf = (raw: unknown): string => {
  const payload = (typeof raw === 'string'
    ? ((): Record<string, unknown> => { try { return JSON.parse(raw) as Record<string, unknown> } catch { return {} } })()
    : (raw ?? {})) as Record<string, unknown>
  return String(payload.mode ?? '')
}

export async function loadWritingDesk(
  pg: PgChannel | PgMissing,
  novelWanted: string,
  chapterWanted: number,
): Promise<DeskData> {
  if (!pg.ready) return empty(pg.why)

  // 一件作品都没入库时，说清楚，不要给一个空白页面。
  const novels = await pg.query(
    'select distinct novel_id from paragraph order by novel_id')
  if (novels.length === 0) {
    return empty('还没有任何作品入库。先让司墨跑一次 chapter_sync。')
  }
  const known = [...novels].map(row => String(row.novel_id ?? ''))
  const novel = novelWanted !== '' && known.includes(novelWanted)
    ? novelWanted
    : known[0] ?? ''

  /**
   * **章节要带上归属**（2026-12-03）。
   *
   * 库里已经有卷/回/节三层（`chapter_meta`），而页面还按"第N章"平铺——
   * 作者看到的是"两章"，司墨脑子里是"第一回的两节"，两边对不上。
   */
  const chapterRows = await pg.query(
    `select p.chapter, count(*) as n, sum(length(p.text)) as chars,
            m.volume_no, m.hui_no, m.jie_no, m.hui_title, m.jie_title
       from paragraph p
       left join chapter_meta m on m.novel_id = p.novel_id and m.chapter = p.chapter
      where p.novel_id = $1
      group by p.chapter, m.volume_no, m.hui_no, m.jie_no, m.hui_title, m.jie_title
      order by p.chapter`, [novel])
  const chapters: DeskChapterRow[] = [...chapterRows].map(row => ({
    chapter: Number(row.chapter),
    paragraphs: Number(row.n ?? 0),
    chars: Number(row.chars ?? 0),
    volumeNo: row.volume_no === null || row.volume_no === undefined ? null : Number(row.volume_no),
    huiNo: row.hui_no === null || row.hui_no === undefined ? null : Number(row.hui_no),
    jieNo: row.jie_no === null || row.jie_no === undefined ? null : Number(row.jie_no),
    huiTitle: String(row.hui_title ?? ''),
    jieTitle: String(row.jie_title ?? ''),
  }))

  /**
   * **默认看最后一章，不是第一章**（2026-12-03 修）。
   *
   * 踩过：她刚落盘第 2 章，作者按完，中间还是第 1 章——
   * 因为这里写的是 `chapters[0]`，永远回到开头。
   * 写作是往前写的，落地之后该看见的正是刚写完的那一章。
   */
  const chapter = chapterWanted >= 1 && chapters.some(row => row.chapter === chapterWanted)
    ? chapterWanted
    : chapters[chapters.length - 1]?.chapter ?? 0

  const paraRows = chapter === 0
    ? []
    : await pg.query(
      `select seq, text from paragraph
        where novel_id = $1 and chapter = $2 order by seq`, [novel, chapter])

  const propRows = await pg.query(
    `select id, kind, rationale, anchor_chapter, anchor_para_from, anchor_para_to, created_at, payload
       from proposal where novel_id = $1 and status = 'proposed'
      order by created_at desc`, [novel])
  const noteRows = await pg.query(
    `select id, kind, chapter, para_from, para_to, text, suggestion
       from note where novel_id = $1 and status = 'open'
      order by created_at desc`, [novel])
  const settingRows = await pg.query(
    `select subject, attr, value, chapter_from, chapter_to, source_ref
       from setting where novel_id = $1
      order by chapter_from, subject`, [novel])
  const rejectRows = await pg.query(
    `select kind, rationale, decided_reason, decided_at
       from proposal
      where novel_id = $1 and status = 'rejected'
      order by decided_at desc nulls last limit 20`, [novel])

  const proposals: DeskProposal[] = []
  for (const row of propRows) {
    const chNo = row.anchor_chapter === null || row.anchor_chapter === undefined ? null : Number(row.anchor_chapter)
    const fromNo = row.anchor_para_from === null || row.anchor_para_from === undefined ? null : Number(row.anchor_para_from)
    const toNo = row.anchor_para_to === null || row.anchor_para_to === undefined ? null : Number(row.anchor_para_to)
    /**
     * **卡片上要写清「第几回第几节」。**
     *
     * 踩过（2026-12-03）：只写「第1节段38–39」，而书里现在有两回了——
     * 第一回有第1节，第二回也有第1节。作者看卡片分不清她说的是哪一处，
     * 只能回去翻。文件号（anchor_chapter）对她、对作者都不是书的语言。
     */
    const meta = chapters.find(row => row.chapter === chNo)
    const ch = chNo === null
      ? ''
      : (meta !== undefined && meta.huiNo !== null
        ? `第${String(meta.huiNo)}回第${String(meta.jieNo ?? 1)}节`
          + `${meta.jieTitle === '' ? '' : `「${meta.jieTitle}」`}`
        : `第${String(chNo)}份`)
    const from = fromNo === null ? '' : `段${String(fromNo)}`
    const to = toNo === null ? '' : `–${String(toNo)}`
    const mode = modeOf(row.payload)

    /**
     * 把"要改的那几段原文"取出来。insert 只取锚点那一段（改动范围就是它后面）；
     * replace 取 from–to。取不到就是空——新建章本来没有旧文。
     */
    let before = ''
    if (chNo !== null && fromNo !== null && String(row.kind ?? '') === 'patch') {
      const hi = mode === 'insert' ? fromNo : (toNo ?? fromNo)
      const olds = await pg.query(
        `select text from paragraph
          where novel_id = $1 and chapter = $2 and seq between $3 and $4
          order by seq`, [novel, chNo, fromNo, hi])
      before = [...olds].map(r => String(r.text ?? '')).join('\n\n')
      if (before.length > 600) before = `${before.slice(0, 600)}……`
    }

    proposals.push({
      id: String(row.id ?? ''),
      kind: String(row.kind ?? ''),
      rationale: String(row.rationale ?? ''),
      anchor: `${ch}${from}${to}`,
      createdAt: Number(row.created_at ?? 0),
      preview: previewOf(row.payload),
      mode,
      before,
    })
  }

  const notes: DeskNote[] = [...noteRows].map(row => {
    const ch = row.chapter === null || row.chapter === undefined ? '' : `第${String(row.chapter)}章`
    const from = row.para_from === null || row.para_from === undefined ? '' : `段${String(row.para_from)}`
    const to = row.para_to === null || row.para_to === undefined ? '' : `–${String(row.para_to)}`
    return {
      id: String(row.id ?? ''),
      kind: String(row.kind ?? ''),
      anchor: `${ch}${from}${to}`,
      text: String(row.text ?? ''),
      suggestion: row.suggestion === null || row.suggestion === undefined ? '' : String(row.suggestion),
    }
  })

  const settings: DeskSetting[] = [...settingRows].map(row => ({
    subject: String(row.subject ?? ''),
    attr: String(row.attr ?? ''),
    value: String(row.value ?? ''),
    from: Number(row.chapter_from ?? 0),
    to: row.chapter_to === null || row.chapter_to === undefined ? null : Number(row.chapter_to),
    sourceRef: String(row.source_ref ?? ''),
  }))

  const rejects: DeskReject[] = [...rejectRows].map(row => ({
    kind: String(row.kind ?? ''),
    rationale: String(row.rationale ?? ''),
    reason: row.decided_reason === null || row.decided_reason === undefined ? '' : String(row.decided_reason),
    decidedAt: Number(row.decided_at ?? 0),
  }))

  const paragraphs: DeskParagraph[] = [...paraRows].map(row => {
    const seq = Number(row.seq ?? 0)
    return {
      seq,
      text: String(row.text ?? ''),
      noted: [...noteRows].some(n =>
        Number(n.chapter ?? -1) === chapter
        && seq >= Number(n.para_from ?? -1)
        && seq <= Number(n.para_to ?? n.para_from ?? -1)),
      proposed: [...propRows].some(p =>
        Number(p.anchor_chapter ?? -1) === chapter
        && seq >= Number(p.anchor_para_from ?? -1)
        && seq <= Number(p.anchor_para_to ?? p.anchor_para_from ?? -1)),
    }
  })

  const chars = paragraphs.reduce((sum, para) => sum + para.text.length, 0)
  void anchorHit

  return {
    ok: true, why: '', novel, chapter,
    chapters, paragraphs, proposals, notes, settings, rejects, chars,
  }
}
