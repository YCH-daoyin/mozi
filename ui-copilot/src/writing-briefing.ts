/**
 * **开写之前，先把该看的摆在她面前。**
 *
 * 2026-12-03。这一天下来建了几张表：结构、时间线、引用索引、承诺。
 * 但有一个更实际的问题——**她不会主动去查**。
 * 她拿到"写下一节"这句话，会直接动笔，而不是先读三张表。
 *
 * 所以给她一个动作：`before_write`。调用一次，返回五样东西：
 * 1. 上一节的末段（接着写，不是另起一段）
 * 2. 上一节的时间（这一节该往哪天走）
 * 3. 这一回排到哪儿了、这一回还有几节没写
 * 4. 悬着没兑现的扣子（这一节该不该收一个）
 * 5. 还没处理的批注
 *
 * 它**不给建议**，只摆事实。排法是她的事。
 *
 * 为什么不自动塞进系统提示：那样每一轮都在，她就不当回事了；
 * 而且"开写前"是一个动作，不是一个状态。动作该由她发起。
 *
 * @module ui-copilot/writing-briefing
 */

import type { PgChannel, PgMissing } from './writing-store.js'
import { decayMood } from './writing-context.js'

interface ToolsFace {
  register(tool: {
    name: string
    description: string
    parameters: Record<string, unknown>
    output: { schema: unknown; render: (args: unknown, value: unknown) => unknown[] }
    execute: (args: unknown, exec: unknown) => Promise<unknown>
  }): void
}

export interface BriefingDeps {
  readonly pgOf: () => PgChannel | PgMissing
}

/** 上一节末段截多长：够看清停在哪个字上，又不至于把上下文撑爆。 */
const TAIL_CHARS = 220

export function registerBriefingTools(ctx: { tools: ToolsFace }, deps: BriefingDeps): void {
  const needPg = (what: string): PgChannel => {
    const pg = deps.pgOf()
    if (!pg.ready) throw new Error(`${what}：${pg.why}`)
    return pg
  }

  ctx.tools.register({
    name: 'before_write',
    description: '开写一节之前先调它：上一节停在哪儿、上一节是第几天、这一回排到第几节、'
      + '哪些扣子还悬着、有哪些批注没处理。**只摆事实，不给建议。**',
    parameters: {
      novel: { type: 'string', required: true, description: '作品 id。' },
    },
    output: {
      schema: {
        type: 'object', additionalProperties: false,
        required: ['ok'],
        properties: {
          ok: { type: 'boolean' },
          lastChapter: { type: 'number' },
          lastTail: { type: 'string' },
          lastDay: { type: 'number' },
          /**
           * **`lastDate` 必须在这里声明。**
           *
           * 踩过（2026-12-06 02:0x）：加了"农历日期"字段，忘了在 schema 里写。
           * 这一层是 `additionalProperties: false`，整条返回被判无效，
           * 她看到的是 `value.lastDate is not a declared property`——一个字都拿不到。
           *
           * 同一天里这是第三次：`promise_list.span`、`entity_trace.hits`、现在这个。
           * 加字段时没有东西逼我同步 schema，只有运行时会响。
           */
          lastDate: { type: 'string' },
          daysSince: { type: 'number' },
          nextJie: { type: 'number' },
          /** 章节号（全书第几个正文文件）。`nextJie` 是回内节序，两者不同。 */
          nextChapter: { type: 'number' },
          huiNow: { type: 'string' },
          jieName: { type: 'string' },
          hooks: { type: 'array', items: { type: 'string' } },
          openNotes: { type: 'array', items: { type: 'string' } },
          /**
           * **以下五组是 2026-12-06 加的八栏里的前六栏。**
           *
           * 一条总原则：**删掉它，这一节会写错吗？会 → 必给。**
           * 所以只给"这一节用得上"的——在场的人、这一天、这一件要办的事。
           */
          /** 【一】来意。`brief_write` 记的，讨论完就有。 */
          briefIntent: { type: 'string' },
          briefWhy: { type: 'string' },
          briefNotThis: { type: 'string' },
          briefQuote: { type: 'string' },
          /** 【三】近三节（按节取，不按天——同一天三节时按天取会看到三行同一天）。 */
          recent: {
            type: 'array',
            items: {
              type: 'object', additionalProperties: false,
              required: ['chapter'],
              properties: {
                chapter: { type: 'number' }, day: { type: 'number' },
                dateText: { type: 'string' }, jieTitle: { type: 'string' },
                gap: { type: 'number' },
              },
            },
          },
          /** 【四】上一节末尾原文（5–10 段，不是摘要——摘要会丢语气）。 */
          lastTailLong: { type: 'string' },
          /** 【五】在场人物：画像三条 + 情绪一条。 */
          people: {
            type: 'array',
            items: {
              type: 'object', additionalProperties: false,
              required: ['name'],
              properties: {
                name: { type: 'string' },
                focus: { type: 'string' }, fear: { type: 'string' },
                speech: { type: 'string' },
                moodFace: { type: 'string' }, moodWhy: { type: 'string' },
                moodNote: { type: 'string' },
                moodEvent: { type: 'string' }, moodAction: { type: 'string' },
              },
            },
          },
          /** 【六】这一节可能碰到的物件及归属。 */
          props: {
            type: 'array',
            items: {
              type: 'object', additionalProperties: false,
              required: ['name'],
              properties: {
                name: { type: 'string' }, holder: { type: 'string' },
                note: { type: 'string' }, condition: { type: 'string' },
                fromChapter: { type: 'number' },
              },
            },
          },
        },
      },
      render: (_a: unknown, v: unknown) => {
        const b = v as {
          lastChapter?: number; lastTail?: string; lastDay?: number
          lastDate?: string; daysSince?: number
          nextJie?: number; nextChapter?: number; huiNow?: string; jieName?: string
          hooks?: string[]; openNotes?: string[]
          briefIntent?: string; briefWhy?: string; briefNotThis?: string; briefQuote?: string
          recent?: { chapter: number; day?: number; dateText: string; jieTitle: string; gap?: number }[]
          lastTailLong?: string
          people?: { name: string; focus: string; fear: string; speech: string
            moodFace: string; moodWhy: string; moodNote: string
            moodEvent: string; moodAction: string }[]
          props?: { name: string; holder: string; note: string; condition: string; fromChapter?: number }[]
        }
        const out: string[] = []

        /**
         * **八栏，上限 1500 字。**
         *
         * 一条总原则：删掉它，这一节会写错吗？会 → 必给。
         *
         * 顺序是刻意的：**目的在最前，约束在后**。
         * 她先要知道"这一节写什么"，再知道"不能写错什么"。
         */
        out.push(`# 【一】这一节写什么`)
        if (b.briefIntent !== undefined && b.briefIntent !== '') {
          out.push(`　写：${b.briefIntent}`)
          if (b.briefWhy !== undefined && b.briefWhy !== '') out.push(`　为什么：${b.briefWhy}`)
          if (b.briefNotThis !== undefined && b.briefNotThis !== '') {
            out.push(`　**不写**：${b.briefNotThis}`)
          } else {
            out.push('　⚠ 没记「不写什么」——排除项不记，这一节最容易塞进别的戏。')
          }
          if (b.briefQuote !== undefined && b.briefQuote !== '') out.push(`　他的原话：「${b.briefQuote}」`)
        } else {
          out.push('　⚠ **还没记来意。**跟作者讨论完，先调 `brief_write` 记一条——')
          out.push('　　「写什么」能从节名推，**「不写什么」只有讨论里有**。')
        }

        out.push('')
        out.push(`# 【二】我在哪`)
        const where: string[] = []
        if (b.huiNow !== undefined && b.huiNow !== '') where.push(b.huiNow)
        if (b.nextChapter !== undefined && b.nextChapter > 0) {
          const titled = b.jieName !== undefined && b.jieName !== '' ? `「${b.jieName}」` : '（**节名还没定——先定名**）'
          where.push(`这一节：全书第 ${String(b.nextChapter)} 节　${titled}`)
        }
        /**
         * **上一节的日子必须标明"上一节"。**
         *
         * 踩过（2026-12-06 15:2x，她指出）：这一行原来只写「第 71 天　八月初一」，
         * 没说是哪一节的日子。它其实是**上一节**的，而这一节（中秋）该是第 85 天、八月十五。
         * **她要是照这一格填 timeline_write，中秋那一节就成了八月初一，后面全歪**——
         * 而且 timeline_check 查不出来，它只查倒错，不查"这一节该是哪天"。
         *
         * 数字对、归属没写清，是最容易误用的一种错。
         */
        if (b.lastDay !== undefined) {
          where.push(`上一节：第 ${String(b.lastDay)} 天`
            + `${b.lastDate === undefined || b.lastDate === '' ? '（农历未填）' : `　${b.lastDate}`}`)
        }
        if (b.daysSince !== undefined && b.daysSince > 0) {
          where.push(`距上一节 ${String(b.daysSince)} 天${b.daysSince >= 10 ? `　⚠ 隔这么久，开头要有一句话交代` : ''}`)
        } else {
          where.push('这一节的日子：**待填**（写之前先定——别把上一节的日子当这一节的）')
        }
        out.push(...where.map(w => `　${w}`))

        const recent = b.recent ?? []
        if (recent.length > 0) {
          out.push('')
          out.push(`# 【三】近三节（按节取，不按天）`)
          for (const r of recent) {
            out.push(`　节${String(r.chapter)}　第${r.day === undefined ? '?' : String(r.day)}天`
              + `${r.dateText === '' ? '' : `　${r.dateText}`}`
              + `${r.jieTitle === '' ? '' : `　「${r.jieTitle}」`}`
              + `${r.gap === undefined ? '' : `　← 距上一节 ${String(r.gap)} 天`}`)
          }
        }

        if (b.lastTailLong !== undefined && b.lastTailLong !== '') {
          out.push('')
          out.push(`# 【四】上一节末段（原文，接语气用）`)
          out.push(b.lastTailLong.split('\n\n').map(t => `　${t}`).join('\n\n'))
        }

        const people = b.people ?? []
        if (people.length > 0) {
          out.push('')
          out.push(`# 【五】在场的人`)
          for (const p of people) {
            out.push(`　**${p.name}**`)
            if (p.focus !== '') out.push(`　　最在乎：${p.focus}`)
            if (p.fear !== '') out.push(`　　最怕：${p.fear}`)
            if (p.speech !== '') out.push(`　　说话：${p.speech}`)
            if (p.moodFace !== '') {
              out.push(`　　情绪${p.moodFace}${p.moodNote === '' ? '' : `　（${p.moodNote}）`}`)
              if (p.moodEvent !== '') out.push(`　　　因：${p.moodEvent}`)
              if (p.moodAction !== '') out.push(`　　　所以做了：${p.moodAction}`)
              if (p.moodEvent === '' && p.moodAction === '') {
                out.push('　　　⚠ 这条情绪没记因果——补一次 mood_write（event / action），不然它会挂错地方。')
              }
            }
          }
        }

        const props = b.props ?? []
        if (props.length > 0) {
          out.push('')
          out.push(`# 【六】会用到的物件`)
          for (const it of props) {
            out.push(`　**${it.name}**`
              + `${it.fromChapter === undefined ? '' : `（节${String(it.fromChapter)}）`}`
              + `${it.holder === '' ? '' : `　现在在：${it.holder}`}`)
            if (it.condition !== '') out.push(`　　状态：${it.condition}`)
          }
        }

        /**
         * **扣子只给最近三条。**
         *
         * 2026-12-06：她拿到的是 29 条全列。这一节最多用 2 条，其余 27 条是噪声——
         * 噪声的代价不是占字，是**她会学会跳着看**。
         */
        const hooks = b.hooks ?? []
        out.push('')
        out.push(`# 【七】该收的扣子（最近三条，全的用 promise_list 查）`)
        if (hooks.length === 0) {
          out.push('　没有悬着的扣子。')
        } else {
          for (const h of hooks.slice(-3)) out.push(`　· ${h}`)
          if (hooks.length > 3) out.push(`　（还有 ${String(hooks.length - 3)} 条更早的，没列）`)
        }

        const notes = b.openNotes ?? []
        if (notes.length > 0) {
          out.push('')
          out.push(`# 【附】没处理的批注 / 要重看的事实`)
          for (const n of notes.slice(0, 4)) out.push(`　· ${n}`)
        }

        out.push('')
        out.push(`# 【八】这一节的大动词`)
        out.push('　**______**（你填：这一节只做一件事，那件事是什么）')
        out.push('　　填不上就先别写——填不上说明这一节还没想清楚，去问作者。')

        return [{ type: 'text', text: out.join('\n') }]
      },
    },
    async execute(args: unknown): Promise<unknown> {
      const novel = String((args as { novel?: unknown })?.novel ?? '').trim()
      if (novel === '') throw new Error('novel 必须给')
      const pg = needPg('取不了这轮该看的东西')

      const chapters = await pg.query(
        'select distinct chapter from paragraph where novel_id = $1 order by chapter desc limit 1', [novel])
      const lastChapter = chapters[0] === undefined ? 0 : Number(chapters[0].chapter)

      let lastTail = ''
      let lastDay: number | undefined
      let lastDate = ''
      let daysSince: number | undefined
      if (lastChapter > 0) {
        const tail = await pg.query(
          'select text from paragraph where novel_id = $1 and chapter = $2 order by seq desc limit 1', [novel, lastChapter])
        const t = String(tail[0]?.text ?? '').replace(/\s+/g, ' ').trim()
        lastTail = t.length > TAIL_CHARS ? t.slice(0, TAIL_CHARS) : t
        const dayRow = await pg.query(
          'select day, date_text from timeline where novel_id = $1 and chapter = $2', [novel, lastChapter])
        const day = dayRow[0]?.day
        if (day !== null && day !== undefined) lastDay = Number(day)
        /** 农历日期：绝对坐标。没有它就只剩"第几天"，看不出月份错乱。 */
        lastDate = String(dayRow[0]?.date_text ?? '')
      }

      /**
       * 这一回排到第几节。
       *
       * 两处踩过的坑（2026-12-03，司墨当场发现）：
       * 1. **列名大小写**：PG 会把 `as maxJie` 折成 `maxjie`，读 `row.maxJie` 拿到 undefined，
       *    `Number(undefined ?? 0)` 变成 0——于是"已 0 节，下一节第 1 节"。别名必须加引号。
       * 2. **回目只存在一行**：`structure_write` 写回目时挂在某一节（通常第一节）上，
       *    其余行是空串。取"最后一节"那一行读回目，永远读到空。
       *    所以要按回号反查：这一回里**第一个非空**的回目。
       */
      const meta = await pg.query(
        `select m.hui_no, m.volume_no,
                (select max(x.jie_no) from chapter_meta x
                  where x.novel_id = m.novel_id and x.hui_no = m.hui_no) as "maxJie",
                (select x2.hui_title from chapter_meta x2
                  where x2.novel_id = m.novel_id and x2.hui_no = m.hui_no and x2.hui_title <> ''
                  order by x2.chapter limit 1) as "huiTitle"
           from chapter_meta m where m.novel_id = $1 order by m.chapter desc limit 1`, [novel])
      /**
       * **两个号，不能混。**
       *
       * - `nextChapter`：**章节号**（全书第几个正文文件）——查表、查时间线都用它。
       * - `nextJie`：**回内节序**（这一回的第几节）——只用来跟人说话（"这一回第 9 节"）。
       *
       * 踩过（2026-12-06 14:4x，她当场指出）：我把 `nextJie` 当章节号去查，
       * 于是【二】显示"这一节：第 9 节「有名无分」"——「有名无分」是**第 3 回第 1 节**的旧名，
       * 【三】近三节也读成了节 7、8、9，brief 也读不到（我插在 chapter 30）。
       * **一个人写稿写到第 30 节，我给她的是第 9 节的世界。**
       */
      const nextChapter = lastChapter + 1
      let nextJie = nextChapter
      /**
       * **回号不猜。**
       *
       * 踩过（2026-12-06 15:1x，她指出）：第 5 回已经 8 节，下一节该是第 6 回第 1 节，
       * 但这里取的是"最后一节所在回"（第 5 回），于是报"第5回，已 8 节"，
       * 紧接着又说"这一回第 9 节"——**自相矛盾：第 5 回只有 8 节。**
       *
       * 回号该由 `structure_write` 定（那是作者的决定，不是平台的推断）。
       * 所以这里只报**上一回**的实况，不替下一节认回。
       */
      let huiNow = ''
      if (meta[0] !== undefined) {
        const huiNo = meta[0].hui_no === null || meta[0].hui_no === undefined ? null : Number(meta[0].hui_no)
        const title = String(meta[0].huiTitle ?? '')
        const maxJie = Number(meta[0].maxJie ?? 0)
        nextJie = maxJie + 1
        if (huiNo !== null) {
          huiNow = `上一回：第${String(huiNo)}回${title === '' ? '（回目待拟）' : `「${title}」`}，共 ${String(maxJie)} 节`
        }
      }

      /**
       * **这一节如果已经填了天数，顺手算一下隔了几天。**
       *
       * 放在 nextJie 算出来之后——它是"下一节"的号，
       * 而天数差是拿"下一节的天"减"上一节的天"。
       * 没填就不算（那一节还没开始写，天数本来就没有）。
       */
      {
        const curRow = await pg.query(
          'select day from timeline where novel_id = $1 and chapter = $2', [novel, nextChapter])
        const curDay = curRow[0]?.day
        if (curDay !== null && curDay !== undefined && lastDay !== undefined) {
          daysSince = Number(curDay) - lastDay
        }
      }

      /** 悬着的扣子：结构里记过的 hook，加上第五节之前还没收的。 */
      const hookRows = await pg.query(
        `select chapter, hook from chapter_meta
          where novel_id = $1 and hook <> '' order by chapter`, [novel])
      const hooks = [...hookRows].map(row => `节${String(row.chapter)}：${String(row.hook ?? '')}`)
      /** 批注与"要重看"合在一起报，因为对作者来说它们是同一件事：还没处理。 */
      const openNotes: string[] = []

      /**
       * **悬着的扣子**（2026-12-03）。比 `chapter_meta.hook` 更准：
       * hook 是"这一节末尾留了什么"，promise 是"埋了之后还没收"——
       * 后者才会跨节累积。悬过 3 节的单独标出来。
       */
      const promiseRows = await pg.query(
        `select id, raised_chapter, what, paid_chapter,
                ($2::int - raised_chapter) as span
           from promise where novel_id = $1 and status = 'open'
          order by raised_chapter`, [novel, lastChapter])
      for (const row of promiseRows) {
        const span = Number(row.span ?? 0)
        hooks.push(`节${String(row.raised_chapter)} 埋「${String(row.what ?? '')}」`
          + (span >= 3 ? `——已悬 ${span} 节` : ''))
      }
      /** 上一节改过之后可能不成立的事实。 */
      const staleRows = await pg.query(
        `select entity, attr, value, from_chapter from fact
          where novel_id = $1 and stale order by from_chapter`, [novel])
      for (const row of staleRows) {
        openNotes.push(`要重看：${String(row.entity)}·${String(row.attr)} = ${String(row.value)}`
          + `（第 ${String(row.from_chapter)} 节起）——那之后有改动`)
      }

      const noteRows = await pg.query(
        `select chapter, text from note
          where novel_id = $1 and status = 'open' order by created_at desc limit 5`, [novel])
      for (const row of noteRows) {
        openNotes.push(`节${String(row.chapter ?? '?')}：${String(row.text ?? '').slice(0, 70)}`)
      }

      /**
       * 【一】来意——`brief_write` 记的。
       *
       * 这一栏最要紧：前面所有查询给的都是**约束**，只有它给**目的**。
       * 没有它，中秋斗酒只能写成一场比赛；有了它，才知道那是"一夜惊梦"。
       */
      let briefIntent = ''
      let briefWhy = ''
      let briefNotThis = ''
      let briefQuote = ''
      {
        const row = await pg.query(
          'select intent, why, not_this, source_quote from brief where novel_id = $1 and chapter = $2',
          [novel, nextChapter]).catch(() => [] as readonly Record<string, unknown>[])
        briefIntent = String(row[0]?.intent ?? '')
        briefWhy = String(row[0]?.why ?? '')
        briefNotThis = String(row[0]?.not_this ?? '')
        briefQuote = String(row[0]?.source_quote ?? '')
      }

      /**
       * 【三】近三节——**按节取，不按天取**。
       *
       * 老板 2026-12-06 纠正的：全书有四处"多节同一天"（第3天两节、第23天三节、
       * 第24天两节、第49天三节）。按天取，有四次会读到三行同一天，看不出间隔。
       * 而她要写的单位是**节**，取数单位必须跟写作单位一致。
       */
      const recent: { chapter: number; day?: number; dateText: string; jieTitle: string; gap?: number }[] = []
      {
        const rows = await pg.query(
          `select t.chapter, t.day, t.date_text, coalesce(m.jie_title, '') as jieTitle
             from timeline t left join chapter_meta m
               on m.novel_id = t.novel_id and m.chapter = t.chapter
            where t.novel_id = $1 and t.chapter <= $2
            order by t.chapter desc limit 3`, [novel, nextChapter]).catch(() => [] as readonly Record<string, unknown>[])
        const asc = [...rows].reverse()
        let prevDay: number | undefined
        for (const row of asc) {
          const day = row.day === null || row.day === undefined ? undefined : Number(row.day)
          recent.push({
            chapter: Number(row.chapter),
            ...(day === undefined ? {} : { day }),
            dateText: String(row.date_text ?? ''),
            jieTitle: String(row.jieTitle ?? ''),
            ...(day === undefined || prevDay === undefined ? {} : { gap: day - prevDay }),
          })
          if (day !== undefined) prevDay = day
        }
      }

      /**
       * 【四】上一节末尾原文 8 段——**不是摘要**。
       *
       * 给"停在：…院里那棵石榴已经红了"一句，她接不上语气。
       * 下一节要和上一节**接节奏**：上一节是收，下一节就不能炸。
       */
      let lastTailLong = ''
      if (lastChapter > 0) {
        const rows = await pg.query(
          'select text from paragraph where novel_id = $1 and chapter = $2 order by seq desc limit 8',
          [novel, lastChapter]).catch(() => [] as readonly Record<string, unknown>[])
        lastTailLong = [...rows].reverse().map(row => String(row.text ?? '').trim()).filter(t => t !== '').join('\n\n')
      }

      /**
       * 【五】在场人物：画像三条 + 情绪一条。
       *
       * 名单从上一节的 `timeline.who` 取——那是她自己记的"谁在场"。
       * 画像从 `setting` 取（attr = focus / fear / speech），
       * 情绪从 `mood` 取最近一条，**并按天数衰减**：
       * 怒会转冷，怕会转防，亏欠会转淡。47 天后的王翠花不是"怒"，是"冷"。
       */
      const people: {
        name: string; focus: string; fear: string; speech: string
        moodFace: string; moodWhy: string; moodNote: string
        moodEvent: string; moodAction: string
      }[] = []
      {
        const whoRow = lastChapter > 0
          ? await pg.query('select who, day from timeline where novel_id = $1 and chapter = $2', [novel, lastChapter])
            .catch(() => [] as readonly Record<string, unknown>[])
          : []
        const whoRaw = String(whoRow[0]?.who ?? '')
        const baseDay = whoRow[0]?.day === null || whoRow[0]?.day === undefined ? undefined : Number(whoRow[0]?.day)
        /**
         * **名单要按"这一节的在场者"取，不是"上一节的"。**
         *
         * 踩过（2026-12-06 15:4x）：中秋那一节的在场者是萧定邦、张二飘、南一飘、田瑛，
         * 可我给的是上一节（第 29 节）那批人——**田瑛根本不在名单里，而她是这一节的主角。**
         *
         * 所以优先读 `brief.cast_text`（她记来意时顺手写下的这一节在场者）；
         * 没有才退回上一节的 `who`。
         */
        const castRow = await pg.query(
          'select cast_text from brief where novel_id = $1 and chapter = $2', [novel, nextChapter])
          .catch(() => [] as readonly Record<string, unknown>[])
        const castRaw = String(castRow[0]?.cast_text ?? '')
        const names = (castRaw !== '' ? castRaw : whoRaw).split(/[，,、+\s]+/)
          .map(n => n.trim())
          .filter(n => n !== '' && n.length <= 10 && !/^(全部|众人|都有|无)$/.test(n))
        /**
         * **不截断。**
         *
         * 踩过（2026-12-06 15:4x，她指出）：上一节在场九个，我只给六个，
         * 张二飘、王翠花、冯空空全被切掉——而这一节要写的就是张二飘。
         * **"少给"和"给错"一样坏**：她写的时候还得自己去翻。
         */
        for (const name of [...new Set(names)].slice(0, 12)) {
          /** 画像三条：setting 里按 subject 取。 */
          const attrs = await pg.query(
            `select attr, value from setting
              where novel_id = $1 and subject = $2 and attr in ('focus','fear','speech')
              order by chapter_from desc`, [novel, name]).catch(() => [] as readonly Record<string, unknown>[])
          const pick = (key: string): string => {
            const hit = attrs.find(row => String(row.attr) === key)
            return String(hit?.value ?? '')
          }
          /** 情绪：最近一条（不限本章），按天数衰减。 */
          const moodRow = await pg.query(
            `select chapter, target, face, level, why, event, action from mood
              where novel_id = $1 and person = $2 and chapter <= $3
              order by chapter desc limit 1`, [novel, name, lastChapter])
            .catch(() => [] as readonly Record<string, unknown>[])
          let moodFace = ''
          let moodWhy = ''
          let moodNote = ''
          let moodEvent = ''
          let moodAction = ''
          if (moodRow[0] !== undefined) {
            const face = String(moodRow[0].face ?? '')
            const level = Number(moodRow[0].level ?? 3)
            const moodChapter = Number(moodRow[0].chapter ?? 0)
            const moodDayRow = await pg.query(
              'select day from timeline where novel_id = $1 and chapter = $2', [novel, moodChapter])
              .catch(() => [] as readonly Record<string, unknown>[])
            const moodDay = moodDayRow[0]?.day === null || moodDayRow[0]?.day === undefined
              ? undefined : Number(moodDayRow[0]?.day)
            const days = moodDay === undefined || baseDay === undefined ? 0 : baseDay - moodDay
            const decayed = decayMood(face, level, days)
            const target = String(moodRow[0].target ?? '')
            moodFace = `${target === '' ? '' : `对${target}：`}${decayed.face === '' ? '—' : decayed.face}`
              + `${String(decayed.level)}/5`
            moodWhy = String(moodRow[0].why ?? '')
            moodEvent = String(moodRow[0].event ?? '')
            moodAction = String(moodRow[0].action ?? '')
            moodNote = `${days > 0 ? `距上次记情绪 ${String(days)} 天` : '同一天'}`
              + `${decayed.note === '' ? '' : `，${decayed.note}`}`
          }
          people.push({
            name, focus: pick('focus'), fear: pick('fear'), speech: pick('speech'),
            moodFace, moodWhy, moodNote, moodEvent, moodAction,
          })
        }
      }

      /**
       * 【六】物件——顺带把 `prop` 表读出来（这张表一直空着）。
       *
       * 判据：只给"这件东西有人拿着"的，不给全部。
       * 因为物件只有在**换手**的时候才起作用（铃从胡女到南一飘到井台）。
       */
      /**
       * 【六】物件——**按"这一节在场的人持有"取，不是按时间乱给。**
       *
       * 踩过（2026-12-06 15:5x，她指出）：【六】给的是别的作品那两样（"一对布""地契"），
       * 跟中秋一点关系没有。原因是我按 `updated_at desc limit 6` 取全库，
       * 而这张表里只有别的作品的条目。
       *
       * 现在的判据：**这一节在场的人手里有什么**。
       * 物件只有在"换手"或"要拿出来用"的时候才起作用——
       * 铃从胡女到南一飘到井台，碗从有痕到无痕，都是这样。
       */
      const props: { name: string; holder: string; note: string; condition: string; fromChapter?: number }[] = []
      {
        const castRow = await pg.query(
          'select cast_text from brief where novel_id = $1 and chapter = $2', [novel, nextChapter])
          .catch(() => [] as readonly Record<string, unknown>[])
        const castNames = String(castRow[0]?.cast_text ?? '')
          .split(/[，,、\s]+/).map(n => n.trim()).filter(n => n !== '')
        const seen = new Set<string>()
        const push = (row: Record<string, unknown>): void => {
          const id = String(row.what ?? '')
          if (id === '' || seen.has(id)) return
          seen.add(id)
          props.push({
            name: id,
            holder: String(row.holder ?? ''),
            note: String(row.note ?? '').slice(0, 90),
            condition: String(row.condition ?? ''),
            ...(row.from_chapter === null || row.from_chapter === undefined
              ? {} : { fromChapter: Number(row.from_chapter) }),
          })
        }
        /** 1) 在场的人持有的物件 */
        if (castNames.length > 0) {
          /**
           * **参数从 $2 起，别留空号。**
           *
           * 踩过（2026-12-06 16:0x，她指出：【六】给的五样都不对，铃反而没出来）：
           * 我把 `nextChapter` 当 $2 传进去，可 SQL 里根本没用到 $2——
           * PG 推不出它的类型，整条报错，被 `.catch(() => [])` 静默吞掉，
           * 于是永远走"补最近几样"那条退路。
           *
           * **`.catch(() => [])` 这种写法会把"报错"变成"没数据"，两件事必须分开。**
           * 这条查询现在不 catch：查不出来就让它报出来。
           */
          const conds = castNames.map((_, i) => `holder like $${String(i + 2)}`).join(' or ')
          const held = await pg.query(
            `select what, holder, note, condition, from_chapter from prop
              where novel_id = $1 and what <> '' and (${conds})
              order by from_chapter desc nulls last limit 8`,
            [novel, ...castNames.map(n => `%${n}%`)])
          for (const row of held) push(row)
        }
        /** 2) 不够就补最近换过手的几样（换了手 = 可能要用） */
        if (props.length < 5) {
          const recent = await pg.query(
            `select what, holder, note, condition, from_chapter from prop
              where novel_id = $1 and what <> '' order by from_chapter desc nulls last limit 6`,
            [novel]).catch(() => [] as readonly Record<string, unknown>[])
          for (const row of recent) push(row)
        }
      }

      /** 【二】下一节的节名（没有就是空——空着本身就是提醒：先想好这一节叫什么）。 */
      const jieNameRow = await pg.query(
        'select jie_title from chapter_meta where novel_id = $1 and chapter = $2', [novel, nextChapter])
        .catch(() => [] as readonly Record<string, unknown>[])
      const jieName = String(jieNameRow[0]?.jie_title ?? '')

      return {
        ok: true,
        lastChapter,
        lastTail,
        ...(lastDay === undefined ? {} : { lastDay }),
        ...(lastDate === '' ? {} : { lastDate }),
        ...(daysSince === undefined || daysSince < 0 ? {} : { daysSince }),
        ...(jieName === '' ? {} : { jieName }),
        ...(briefIntent === '' ? {} : { briefIntent }),
        ...(briefWhy === '' ? {} : { briefWhy }),
        ...(briefNotThis === '' ? {} : { briefNotThis }),
        ...(briefQuote === '' ? {} : { briefQuote }),
        ...(recent.length === 0 ? {} : { recent }),
        ...(lastTailLong === '' ? {} : { lastTailLong }),
        ...(people.length === 0 ? {} : { people }),
        ...(props.length === 0 ? {} : { props }),
        nextJie,
        nextChapter,
        huiNow,
        hooks,
        openNotes,
      }
    },
  })
}
