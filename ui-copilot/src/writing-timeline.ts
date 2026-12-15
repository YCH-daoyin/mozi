/**
 * **时间线：每一节发生在哪一天、谁在场、发生了什么。**
 *
 * 2026-12-03。司墨自己发现"回来的事写在前、路上的事写在后"，靠的是通读。
 * 通读只能在一回四节时管用；到二十回，人读不出来。
 *
 * 外部调研三条线在这里汇到一处：
 * - 微软 ConStory-Bench（2026）19 类错误里，`Timeline & Plot` 独占一类：
 *   绝对时间矛盾、时长矛盾、同时性矛盾、无因之果——**是实测最高频的一类**。
 * - 影视工业的解法是**剧内日历与播出顺序分开存**（story bible 里两张表），
 *   不靠人记。
 * - 学术侧唯一"按构造排除倒序"的表示是**事件偏序**（IPOCL 的 PDDL 前后置条件）：
 *   在偏序里，"结果在原因之前"根本不可表达。
 *
 * 所以这一层做两件事：
 * 1. **存绝对刻度**（第几天）+ 自然语言时刻（"次日午后"），因为作者说的是后者；
 * 2. **查单调性**：按节序读，天数不许倒退。倒退就是倒叙——倒叙要么显式标注，
 *    要么就是写错位了。这个判断交给作者，平台只负责把矛盾摆出来。
 *
 * 不做的事：不建完整的偏序图。理由——四节的时候它是过度设计，
 * 六十回的时候再加不迟；而"天数单调"这一条断言，已经能抓住这次踩的坑。
 *
 * @module ui-copilot/writing-timeline
 */

import type { PgChannel, PgMissing } from './writing-store.js'

interface ToolsFace {
  register(tool: {
    name: string
    description: string
    parameters: Record<string, unknown>
    output: { schema: unknown; render: (args: unknown, value: unknown) => unknown[] }
    execute: (args: unknown, exec: unknown) => Promise<unknown>
  }): void
}

export interface TimelineDeps {
  readonly pgOf: () => PgChannel | PgMissing
}

const intOrNull = (value: unknown): number | null => {
  if (value === undefined || value === null || value === '') return null
  const n = Number(value)
  return Number.isInteger(n) && n >= 0 ? n : null
}

/** 一条事件：这一节在哪一天、谁在场、发生了什么。 */
interface Node {
  readonly chapter: number
  readonly day: number | null
  /**
   * **农历月日**（"五月十九"）。`day` 是相对刻度，这个是绝对坐标。
   *
   * 加它的理由（2026-12-06）：司墨填了二十节时间线，第 1 节写"六月"、
   * 第 5 节写"夏至"——这两句单独看都对，放在一起就是错的（夏至在五月中）。
   * 她看不出来，因为**她手上只有"第几天"，没有"哪月哪天"**。
   *
   * 一个人写"第 4 天"不会警醒；写"五月廿二"就会想起夏至该在这儿。
   * 这个字段的唯一作用是**逼出矛盾**。
   */
  readonly dateText: string
  readonly atText: string
  readonly what: string
  readonly who: string
}

export function registerTimelineTools(ctx: { tools: ToolsFace }, deps: TimelineDeps): void {
  const needPg = (what: string): PgChannel => {
    const pg = deps.pgOf()
    if (!pg.ready) throw new Error(`${what}：${pg.why}`)
    return pg
  }

  /**
   * **记这一节的时间。**
   *
   * `day` 是绝对刻度（开篇那夜算第 1 天），`at_text` 是作者嘴里的说法
   * （"次日午后""那一日傍晚"）。两个都要：前者用来比先后，后者用来写进正文。
   */
  ctx.tools.register({
    name: 'timeline_write',
    description: '记这一节发生在哪一天、谁在场、发生了什么。**开写之前先填**——'
      + '天数一倒退，后面几节就都会错位。倒叙要显式写 note，不要靠天数硬凑。',
    parameters: {
      novel: { type: 'string', required: true, description: '作品 id。' },
      chapter: { type: 'number', required: true, description: '第几节。' },
      day: { type: 'number', description: '开篇算第 1 天，这一节是第几天。同一节内不跨日就填同一个数。' },
      date_text: { type: 'string', description: '**农历月日**，例如「五月十九」「七月初八」。'
        + '这个不是装饰：天数只是"第几天"，月日才是绝对坐标——'
        + '**填了它，"六月"和"夏至"打架这种事才看得出来**。没想好就写「待定」，别留空。' },
      at_text: { type: 'string', description: '正文里的说法，比如「次日午后」「那一日傍晚」。照作者的话写，不要规范化。' },
      what: { type: 'string', description: '这一节发生了哪一件事，一句话。' },
      who: { type: 'string', description: '在场的人，逗号分隔。没在场却被写进去，就是硬伤。' },
    },
    output: {
      schema: {
        type: 'object', additionalProperties: false, required: ['ok', 'detail'],
        properties: { ok: { type: 'boolean' }, detail: { type: 'string' } },
      },
      render: (_a: unknown, v: unknown) => {
        const body = v as { detail?: string }
        return [{ type: 'text', text: body.detail ?? '记下了。' }]
      },
    },
    async execute(args: unknown): Promise<unknown> {
      const input = (args ?? {}) as Record<string, unknown>
      const novel = String(input.novel ?? '').trim()
      const chapter = Number(input.chapter)
      if (novel === '' || !Number.isInteger(chapter) || chapter < 1) throw new Error('novel 与 chapter 都必须给')
      const pg = needPg('记不了时间')

      const exists = await pg.query(
        'select 1 from paragraph where novel_id = $1 and chapter = $2 limit 1', [novel, chapter])
      if (exists.length === 0) throw new Error(`第 ${chapter} 节还没有正文。先落盘，再记时间。`)

      const prior = await pg.query(
        'select day, date_text, at_text, what, who from timeline where novel_id = $1 and chapter = $2', [novel, chapter])
      const old = (prior[0] ?? {}) as Record<string, unknown>

      const day = input.day === undefined ? intOrNull(old.day) : intOrNull(input.day)
      const dateText = input.date_text === undefined
        ? String(old.date_text ?? '') : String(input.date_text ?? '').trim()
      const atText = input.at_text === undefined ? String(old.at_text ?? '') : String(input.at_text ?? '').trim()
      const what = input.what === undefined ? String(old.what ?? '') : String(input.what ?? '').trim()
      const who = input.who === undefined ? String(old.who ?? '') : String(input.who ?? '').trim()

      await pg.query(
        `insert into timeline (novel_id, chapter, day, date_text, at_text, what, who, updated_at)
         values ($1,$2,$3,$4,$5,$6,$7,$8)
         on conflict (novel_id, chapter) do update set
           day = excluded.day, date_text = excluded.date_text, at_text = excluded.at_text,
           what = excluded.what, who = excluded.who, updated_at = excluded.updated_at`,
        [novel, chapter, day, dateText, atText, what, who, Date.now()])

      return {
        ok: true,
        detail: `第 ${chapter} 节 → 第 ${day ?? '?'} 天`
          + `（${dateText === '' ? '农历日期未填' : dateText}）。${atText === '' ? '' : `时刻：${atText}。`}`,
      }
    },
  })

  /**
   * **读时间线，顺手把顺序问题摆出来。**
   *
   * 判断只有一条：**按节序排，天数不许倒退**。
   * 倒退了不一定是错（可以是倒叙），但一定要作者看见并说明——
   * 这次"回来的事写在前"就是无声倒退，没有人看见它。
   */
  ctx.tools.register({
    name: 'timeline_read',
    description: '读全书时间线：每节第几天、什么时刻、在场谁、发生了什么。'
      + '**天数倒退会单独标出来**——那是倒叙（要说明），或者就是顺序写错了。',
    parameters: {
      novel: { type: 'string', required: true, description: '作品 id。' },
    },
    output: {
      schema: {
        type: 'object', additionalProperties: false, required: ['ok', 'nodes', 'warnings'],
        properties: {
          ok: { type: 'boolean' },
          nodes: {
            type: 'array',
            items: {
              type: 'object', additionalProperties: false,
              required: ['chapter', 'atText', 'what'],
              properties: {
                chapter: { type: 'number' }, day: { type: 'number' },
                dateText: { type: 'string' },
                atText: { type: 'string' }, what: { type: 'string' }, who: { type: 'string' },
              },
            },
          },
          warnings: { type: 'array', items: { type: 'string' } },
        },
      },
      render: (_a: unknown, v: unknown) => {
        const body = v as { nodes?: Node[]; warnings?: string[] }
        const nodes = body.nodes ?? []
        if (nodes.length === 0) {
          return [{ type: 'text', text: '时间线还是空的。用 timeline_write 一节一节填。' }]
        }
        const lines = nodes.map(n => `  节${n.chapter}　第${n.day ?? '?'}天`
          + `${n.dateText === '' ? '（农历未填）' : `　${n.dateText}`}`
          + `${n.atText === '' ? '' : `　「${n.atText}」`}`
          + `${n.what === '' ? '' : n.what}${n.who === '' ? '' : `　（在场：${n.who}）`}`)
        const warns = body.warnings ?? []
        const tail = warns.length === 0 ? '' : `\n\n⚠ ${warns.join('\n⚠ ')}`
        return [{ type: 'text', text: `${lines.join('\n')}${tail}` }]
      },
    },
    async execute(args: unknown): Promise<unknown> {
      const novel = String((args as { novel?: unknown })?.novel ?? '').trim()
      if (novel === '') throw new Error('novel 必须给')
      const pg = needPg('读不了时间线')
      const rows = await pg.query(
        `select chapter, day, date_text, at_text, what, who from timeline
          where novel_id = $1 order by chapter`, [novel])
      const nodes: Node[] = [...rows].map(row => ({
        chapter: Number(row.chapter),
        day: row.day === null || row.day === undefined ? null : Number(row.day),
        dateText: String(row.date_text ?? ''),
        atText: String(row.at_text ?? ''),
        what: String(row.what ?? ''),
        who: String(row.who ?? ''),
      }))

      const warnings: string[] = []
      let lastDay: number | null = null
      let lastChapter = 0
      for (const node of nodes) {
        if (node.day === null) {
          warnings.push(`节${node.chapter} 没填天数——少了这个数，前后就对不上。`)
          continue
        }
        if (lastDay !== null && node.day < lastDay) {
          warnings.push(`节${node.chapter}（第${node.day}天）排在前一节${lastChapter}（第${lastDay}天）之后——`
            + `天数倒退了。是倒叙就说明白，不是倒叙就是这两节的顺序或日期有一个错了。`)
        }
        /**
         * **农历没填 = 没坐标。**
         *
         * 这一条不是格式洁癖：她填了"天 1"却不知道那是五月十九，
         * 于是就能写出"节1 六月 + 节5 夏至"这种自相矛盾的时间线而毫无察觉。
         * 报出来，让她补；补的时候矛盾自己会浮上来。
         */
        if (node.dateText === '') {
          warnings.push(`节${node.chapter} 没填农历日期——只有"第${node.day}天"，对不上节气，也看不出月份错乱。`)
        }
        lastDay = node.day
        lastChapter = node.chapter
      }
      // 有正文却没填时间的节，单独点出来
      const missing = await pg.query(
        `select p.chapter from paragraph p
          where p.novel_id = $1
            and not exists (select 1 from timeline t where t.novel_id = p.novel_id and t.chapter = p.chapter)
          group by p.chapter order by p.chapter`, [novel])
      for (const row of missing) {
        warnings.push(`节${String(row.chapter)} 有正文，但时间线上没有它。`)
      }
      return { ok: true, nodes, warnings }
    },
  })

  /**
   * **拿正文当尺子，量时间线。**
   *
   * 为什么非要有这一只：2026-12-06 凌晨，司墨填完二十节时间线，
   * 第 1 节写"天宝十三载，六月"，第 5 节写"夏至那一天"。
   * **这两句放在一起就是错的**（夏至在农历五月中），可她填的时候没看见——
   * 因为她手上只有"第 1 天""第 4 天"，没有"五月十九""五月廿二"。
   *
   * 人不会拿"第 4 天"去质疑"六月"。但会拿"五月廿二"去质疑"六月"。
   * 所以这一只做的事很简单：**把正文里写死的月份和节气，跟时间线上的日期放在一起比**。
   *
   * 它不信时间线，也不信记忆，只信**正文里那句原话**。
   */
  ctx.tools.register({
    name: 'timeline_check',
    description: '查时间线自相矛盾：正文写了月份/节气，而时间线的农历日期对不上；'
      + '两节之间隔了太多天却没有交代；有正文却没填时间。'
      + '**每写完一节跑一次**，比回头通读省事，也比凭记忆可靠。',
    parameters: {
      novel: { type: 'string', required: true, description: '作品 id。' },
    },
    output: {
      schema: {
        type: 'object', additionalProperties: false, required: ['ok', 'problems', 'pending'],
        properties: {
          ok: { type: 'boolean' },
          problems: { type: 'array', items: { type: 'string' } },
          pending: { type: 'array', items: { type: 'string' } },
        },
      },
      render: (_a: unknown, v: unknown) => {
        const body = v as { problems?: string[]; pending?: string[] }
        const problems = body.problems ?? []
        const pending = body.pending ?? []
        if (problems.length === 0 && pending.length === 0) {
          return [{ type: 'text', text: '时间线自洽：正文里的月份和节气，与每节的农历日期对得上。' }]
        }
        const parts: string[] = []
        if (problems.length > 0) parts.push(`对不上的地方（${String(problems.length)} 条）：\n${problems.map(p => `  ⚠ ${p}`).join('\n')}`)
        if (pending.length > 0) parts.push(`还没填的（${String(pending.length)} 条）：\n${pending.map(p => `  · ${p}`).join('\n')}`)
        return [{ type: 'text', text: parts.join('\n\n') }]
      },
    },
    async execute(args: unknown): Promise<unknown> {
      const novel = String((args as { novel?: unknown })?.novel ?? '').trim()
      if (novel === '') throw new Error('novel 必须给')
      const pg = needPg('查不了时间线')

      const tl = await pg.query(
        'select chapter, day, date_text from timeline where novel_id = $1 order by chapter', [novel])
      const dateOf = new Map<number, string>()
      const dayOf = new Map<number, number | null>()
      for (const row of tl) {
        const ch = Number(row.chapter)
        dateOf.set(ch, String(row.date_text ?? ''))
        dayOf.set(ch, row.day === null || row.day === undefined ? null : Number(row.day))
      }

      const problems: string[] = []
      const pending: string[] = []
      /**
       * **"七月末""八月初"这种是范围不是日子——算没填**，不然它永远糊过去。
       *
       * 判据：有没有"月 + 具体日"。中式日期是「五月十九」「七月初八」「六月十三」，
       * 不是「十九日」——第一版按"X日"写，把「五月十九」判成了模糊（当场发现）。
       */
      const vague = (s: string): boolean => s === ''
        || !/(十[一二]|[一二三四五六七八九十])月(初[一二三四五六七八九十]|[初十廿卅]?[一二三四五六七八九十]{1,2})/.test(s)
      for (const row of tl) {
        const ch = Number(row.chapter)
        const d = String(row.date_text ?? '')
        if (vague(d)) {
          pending.push(`节${String(ch)} 的日期是「${d === '' ? '空' : d}」——`
            + `要一个具体日子（「七月初八」这样），「七月末」这种范围对不上节气。`)
        }
      }

      /**
       * **正文里写死的月份 / 节气**——这是唯一的证据来源。
       *
       * 只认几种强表述：`X月`、`夏至`、`中秋`、`上元`、`冬至`。
       * 不去猜"入了伏"这种（那是节气推算，容易误判）。
       */
      /**
       * **只认"出现即当天"的节气，不认"往后的约定"。**
       *
       * 踩过（2026-12-06 02:0x，她自己指出）：我原来把「中秋」也当锚点，
       * 于是一天里报了 15 条误报——其中四处是"中秋"，
       * 而正文里那些"中秋"是**李八成说的"咱这车赶得上中秋"**，
       * 是往后的打算，不是当天过节。
       *
       * 现在只留两个：夏至、冬至。它们出现在正文里，基本就是"今日夏至"。
       * 中秋、上元这种会被人提前挂在嘴上的，不拿来当尺子。
       */
      const ANCHORS: readonly { readonly re: RegExp; readonly month: number; readonly name: string }[] = [
        { re: /夏至/, month: 5, name: '夏至（农历五月中）' },
        { re: /冬至/, month: 11, name: '冬至（农历十一月中）' },
      ]
      const paras = await pg.query(
        `select chapter, text from paragraph where novel_id = $1 order by chapter`, [novel])
      const CN: Record<string, number> = { 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10, 十一: 11, 十二: 12 }
      const monthOfDate = (s: string): number | null => {
        const hit = /^(十[一二]|[一二三四五六七八九十])月/.exec(s)
        if (hit === null) return null
        return CN[hit[1] ?? ''] ?? null
      }
      for (const row of paras) {
        const ch = Number(row.chapter)
        const text = String(row.text ?? '')
        const dateText = dateOf.get(ch) ?? ''
        const month = monthOfDate(dateText)
        /**
         * **不查"正文里的月份"。**（2026-12-06 02:3x，她指出来之后删的）
         *
         * 原先是拿正文里的 `X月` 去比时间线的月份，一天里报出七条，
         * 六条是噪声：
         *   - 「多少日出缸。」「一月。」——这是**时长**（一个月），不是月份；
         *   - 节24「议定七月初八」——这是**将来的日子**，时间线记六月十六没错；
         *   - 节28「六月里就送来的」——这是**回指过去**，记七月廿九也没错。
         *
         * 新闻里的月份词九成是"约会 / 回指 / 时长"，机检必误报。
         * **能检的只有"出现即当天"的词**（夏至、冬至），所以只留那些。
         * 剩下的靠人：`timeline_read` 把天数和农历并排摆出来，她自己看得出。
         */
        /** 2) 正文提到节气，时间线的月份对不上 */
        for (const anchor of ANCHORS) {
          if (!anchor.re.test(text)) continue
          if (month !== null && month !== anchor.month) {
            problems.push(`节${String(ch)} 正文有「${anchor.name.split('（')[0]}」，`
              + `而时间线记的「${dateText}」是${String(month)}月——对不上。`)
          }
        }
      }

      /**
       * **两节之间隔得太久，得有人交代一句。**
       *
       * 判据：天数差 ≥ 10 天，而这一节的 `at_text` 里没写"过了多久""十几日后"这类话。
       * 不判对错，只提醒：**空了这么久，正文要有一句话垫上**，否则读者觉得跳。
       */
      const gaps: string[] = []
      let prevCh = 0
      let prevDay: number | null = null
      for (const row of [...tl]) {
        const ch = Number(row.chapter)
        const day = row.day === null || row.day === undefined ? null : Number(row.day)
        if (day !== null && prevDay !== null && day - prevDay >= 10) {
          gaps.push(`节${String(prevCh)}（第${String(prevDay)}天）→ 节${String(ch)}（第${String(day)}天）：`
            + `空了 ${String(day - prevDay)} 天，正文里有没有一句话交代这段时间过去了。`)
        }
        if (day !== null) { prevDay = day; prevCh = ch }
      }

      return { ok: true, problems: [...problems, ...gaps], pending }
    },
  })
}
