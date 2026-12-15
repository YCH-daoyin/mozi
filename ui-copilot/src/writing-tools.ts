/**
 * 司墨的「手」：写作这条线上的工具。
 *
 * 第一版只有 `writing_check` 一只。为什么先做它：
 * 它**不需要模型**——查库、比对、出结论。人立起来之后，
 * 立刻就能验证"库里的话算不算得清"，而不用先等文本生成跑通。
 *
 * 检查器契约（`司墨-检查器契约.md`）三条硬规矩：
 * 1. **不打分**（score 会把"可疑"变成"73 分"，人就去看分数不看证据了）；
 * 2. **不给建议**（建议是写手的事，检查器只许举证）；
 * 3. **没查就说没查**（`unchecked` + 原因，不装成 pass）。
 *
 * @module ui-copilot/writing-tools
 */


import type { GraphChannel, GraphMissing, PgChannel, PgMissing } from './writing-store.js'
import { registerProposalTools } from './writing-proposals.js'
import { registerStructureTools } from './writing-structure.js'
import { registerTimelineTools } from './writing-timeline.js'
import { registerContextTools } from './writing-context.js'
import { registerBriefingTools } from './writing-briefing.js'
import { registerTermTools } from './writing-terms.js'
import { registerPromiseTools } from './writing-promise.js'
import { registerClassicTools } from './writing-classic.js'
import { syncChapter } from './writing-commit.js'
import { registerMaterialTools } from './writing-material.js'
import { registerWebTools } from './web-lookup.js'

/** 一条证据：指向正文里能点开的地方。 */
export interface CheckRef {
  readonly ref: string
  readonly excerpt: string
}

/** 一类检查的结论。 */
export interface CheckResult {
  readonly kind: 'timeline' | 'setting' | 'foreshadow' | 'belief' | 'contract'
  readonly status: 'pass' | 'fail' | 'unchecked' | 'empty'
  readonly detail: string
  readonly refs: readonly CheckRef[]
}

export interface WritingToolDeps {
  readonly pg: PgChannel | PgMissing
  readonly graph: GraphChannel | GraphMissing
}

interface ToolsFace {
  register(tool: {
    name: string
    description: string
    parameters: Record<string, unknown>
    output: { schema: unknown; render: (args: unknown, value: unknown) => unknown[] }
    execute: (args: unknown, exec: unknown) => Promise<unknown>
  }): void
}

/** 把错误翻成"没查成"，永不抛到模型面前当幻觉素材。 */
function unchecked(kind: CheckResult['kind'], why: string): CheckResult {
  return { kind, status: 'unchecked', detail: why, refs: [] }
}

export function registerWritingTools(ctx: { tools: ToolsFace }, deps: WritingToolDeps): void {
  /**
   * **每次现取，绝不解构。**
   *
   * 通道是异步初始化的：注册时 `openPg()` 还在握手，deps 里是 `ready:false` 的占位。
   * 第一版写 `const { pg, graph } = deps`，等于把那个占位钉死在闭包里——
   * 后面日志明明打印了 `pg=ok graph=ok`，工具却一直报"尚未初始化"。
   * 实测踩到：司墨回答说"读不到 PG：尚未初始化"，而服务端日志说通了。
   *
   * getter 每读一次都走一遍，才会看见后来连上的那个。
   */
  const pgOf = (): WritingToolDeps['pg'] => deps.pg
  const graphOf = (): WritingToolDeps['graph'] => deps.graph

  /**
   * 找这部书是哪一本。
   *
   * 第一版只有一本，允许不传；将来多本时必须传——
   * 所以这里**不猜**：传了就用，没传就问清楚有几本。
   */
  const resolveNovel = async (asked: string): Promise<{ novel: string } | { error: string }> => {
    if (asked !== '') return { novel: asked }
    const pg = pgOf()
    if (!pg.ready) return { error: `没指定作品，且读不到 PG：${pg.why}` }
    const rows = await pg.query('select distinct novel_id from setting order by novel_id limit 5')
    const names = rows.map(row => String(row.novel_id ?? '')).filter(name => name !== '')
    if (names.length === 1) return { novel: names[0] ?? '' }
    if (names.length === 0) return { error: '库里还没有任何作品（setting 表是空的）。先立龙骨再检查。' }
    return { error: `库里有 ${names.length} 部作品（${names.join('、')}），请指明 novel。` }
  }

  ctx.tools.register({
    name: 'writing_check',
    description: '跑一章的硬检查：设定冲突、伏笔过期、契约兑现、时间线。'
      + '只举证、不打分、不给建议。查不了的会明说"未检查"和原因，不会装作通过。',
    parameters: {
      novel: { type: 'string', description: '作品 id。库里只有一部时可以省略。' },
      chapter: { type: 'number', required: true, description: '第几章（整数）。' },
      checks: {
        type: 'array',
        description: '只跑这几类：setting / foreshadow / contract / timeline。不传就全跑。',
        items: { type: 'string' },
      },
    },
    output: {
      schema: {
        type: 'object', additionalProperties: false,
        required: ['ok', 'novel', 'chapter', 'results'],
        properties: {
          ok: { type: 'boolean' },
          novel: { type: 'string' },
          chapter: { type: 'number' },
          results: {
            type: 'array',
            items: {
              type: 'object', additionalProperties: false,
              required: ['kind', 'status', 'detail'],
              properties: {
                kind: { type: 'string' },
                status: { type: 'string' },
                detail: { type: 'string' },
                refs: { type: 'array', items: { type: 'object' } },
              },
            },
          },
        },
      },
      render: (_args: unknown, value: unknown) => {
        const body = value as { results?: CheckResult[] }
        const rows = (body.results ?? []).map(row => `[${row.status}] ${row.kind}：${row.detail}`)
        return [{ type: 'text', text: rows.length === 0 ? '没有可检查的内容' : rows.join('\n') }]
      },
    },
    async execute(args: unknown): Promise<unknown> {
      const input = (args ?? {}) as { novel?: unknown; chapter?: unknown; checks?: unknown }
      const chapter = Number(input.chapter)
      if (!Number.isInteger(chapter) || chapter < 1) throw new Error('chapter 必须是 ≥1 的整数')
      const picks = Array.isArray(input.checks) && input.checks.length > 0
        ? new Set(input.checks.filter((item): item is string => typeof item === 'string'))
        : undefined

      const found = await resolveNovel(typeof input.novel === 'string' ? input.novel.trim() : '')
      /** 一次取，本函数内所有检查共用；narrow 也才有效。 */
      const pg = pgOf()
      const graph = graphOf()
      if ('error' in found) throw new Error(found.error)
      const novel = found.novel

      const results: CheckResult[] = []
      const want = (kind: CheckResult['kind']): boolean => picks === undefined || picks.has(kind)

      // ---- setting：同一属性在这一章有两个生效值 = 打架 ----
      if (want('setting')) {
        if (!pg.ready) {
          results.push(unchecked('setting', `未检查：${pg.why}`))
        } else {
          const rows = await pg.query(
            `select subject, attr, count(*)::int as n, string_agg(value, ' / ' order by value) as values
               from setting
              where novel_id = $1
                and chapter_from <= $2 and (chapter_to is null or chapter_to >= $2)
              group by subject, attr
             having count(*) > 1
              order by subject, attr`,
            [novel, chapter],
          )
          if (rows.length > 0) {
            results.push({
              kind: 'setting', status: 'fail',
              detail: `${rows.length} 处属性在第 ${chapter} 章同时成立两个值`,
              refs: rows.map(row => ({
                ref: `${String(row.subject ?? '')}·${String(row.attr ?? '')}`,
                excerpt: String(row.values ?? ''),
              })),
            })
          } else {
            const any = await pg.query(
              'select count(*)::int as n from setting where novel_id = $1', [novel])
            const total = Number(any[0]?.n ?? 0)
            results.push({
              kind: 'setting',
              status: total === 0 ? 'empty' : 'pass',
              detail: total === 0
                ? '这一部书还没有录入任何设定（setting 表为空），所以没有可比的'
                : `第 ${chapter} 章生效的设定没有互相矛盾`,
              refs: [],
            })
          }
        }
      }

      // ---- contract：这一章承诺推进的线/伏笔/认知，有没有兑现 ----
      if (want('contract')) {
        if (!pg.ready) {
          results.push(unchecked('contract', `未检查：${pg.why}`))
        } else {
          const rows = await pg.query(
            `select checks, note, fulfilled from chapter_contract
              where novel_id = $1 and chapter = $2 limit 1`, [novel, chapter])
          const row = rows[0]
          if (row === undefined) {
            results.push({ kind: 'contract', status: 'empty', detail: `第 ${chapter} 章没有立契约`, refs: [] })
          } else if (row.fulfilled === true) {
            results.push({ kind: 'contract', status: 'pass', detail: '契约已标记兑现', refs: [] })
          } else {
            const checks = Array.isArray(row.checks) ? row.checks as { thread?: string; foreshadow?: string; belief?: string }[] : []
            results.push({
              kind: 'contract', status: checks.length === 0 ? 'empty' : 'fail',
              detail: checks.length === 0 ? '这一章有契约但没有 checks（只有 note）' : `契约 ${checks.length} 条未标记兑现`,
              refs: checks.map((item, index) => ({
                ref: `契约#${index + 1}`,
                excerpt: item.thread !== undefined ? `线 ${item.thread}` : item.foreshadow !== undefined ? `伏笔 ${item.foreshadow}` : `认知 ${item.belief ?? ''}`,
              })),
            })
          }
        }
      }

      // ---- foreshadow：到期未收 ----
      if (want('foreshadow')) {
        if (!graph.ready) {
          results.push(unchecked('foreshadow', `未检查：${graph.why}`))
        } else {
          const rows = await graph.run(
            `match (f:NovelForeshadow {novel: $novel})
              where f.status = 'open' and f.due_ch is not null and f.due_ch <= $chapter
              return f.id as id, f.name as name, f.due_ch as due
              order by f.due_ch`, { novel, chapter })
          if (rows.length > 0) {
            results.push({
              kind: 'foreshadow', status: 'fail',
              detail: `${rows.length} 条伏笔已到期（≤${chapter} 章）还没收`,
              refs: rows.map(row => ({ ref: `伏笔 ${String(row.id ?? '')}`, excerpt: `${String(row.name ?? '')}（应在第 ${String(row.due ?? '?')} 章前收）` })),
            })
          } else {
            results.push({ kind: 'foreshadow', status: 'pass', detail: '没有到期的未收伏笔', refs: [] })
          }
        }
      }

      // ---- timeline：同一章里同一个人同时出现在两处 ----
      if (want('timeline')) {
        if (!graph.ready) {
          results.push(unchecked('timeline', `未检查：${graph.why}`))
        } else {
          const rows = await graph.run(
            `match (p:NovelPerson)-[:APPEARS_IN]->(s:NovelScene {novel: $novel})
              where s.chapter = $chapter
              with p, collect(distinct s.id) as scenes
              where size(scenes) > 1
              return p.id as id, p.name as name, scenes`, { novel, chapter })
          if (rows.length > 0) {
            results.push({
              kind: 'timeline', status: 'fail',
              detail: `${rows.length} 人在第 ${chapter} 章同时出现在多处（需确认是不是分身/隔空/先后场）`,
              refs: rows.map(row => ({ ref: `人物 ${String(row.name ?? row.id ?? '')}`, excerpt: (Array.isArray(row.scenes) ? row.scenes.join(' / ') : '') })),
            })
          } else {
            results.push({ kind: 'timeline', status: 'pass', detail: '没有同一人同时出现在两处的情况', refs: [] })
          }
        }
      }

      return { ok: true, novel, chapter, results }
    },
  })

  /**
   * **记一条设定**（2026-11-30）。
   *
   * 没有这支笔，`setting` 表永远是空的，setting 检查就永远只能报 empty——
   * 上一轮实测就是这样：司墨查完说"表里一条都没有，查不出冲突"。
   * 它能翻账本，没有笔。
   *
   * 三个决定：
   *
   * 1. **改设定不是 UPDATE，是"封上旧的、开一条新的"**。
   *    她从第 11 章搬走了，1–10 章她还是住在原来那儿——
   *    直接覆盖会把前十章的正文全写错。所以新值写入时，
   *    自动把同一 subject+attr 上一条的 chapter_to 封在第 N−1 章。
   *
   * 2. **`chapter_to` 不传就是"至今有效"**，与文档 §2.1 的 NULL 语义一致。
   *
   * 3. **不删、不改历史**。写错了用 `retract` 把区间收窄，不删行——
   *    删掉就再也无法回答"当时为什么这么记"。
   */
  ctx.tools.register({
    name: 'setting_write',
    description: '记一条设定：谁（或什么）的哪个属性，从第几章起是什么值。'
      + '改设定时不要覆盖旧的——新值从第 N 章生效，旧值自动被封到第 N−1 章。'
      + '这是给书里的事实记账，不是写正文。',
    parameters: {
      novel: { type: 'string', required: true, description: '作品 id（同一部书前后必须完全一致）。' },
      kind: { type: 'string', required: true, description: 'person（人物）/ world（世界规则、地理）/ term（专名、称谓）。' },
      subject: { type: 'string', required: true, description: '说的是谁/什么，例如「林黛玉」「贾府」「英莲」。' },
      attr: { type: 'string', required: true, description: '哪个属性，例如「住处」「年龄」「父亲」「是否在世」。' },
      value: { type: 'string', required: true, description: '这一章起是什么值，照原文写，不要自己加工。' },
      chapter_from: { type: 'number', required: true, description: '从第几章起生效（≥1）。' },
      chapter_to: { type: 'number', description: '到第几章为止（含）。不传 = 至今有效。' },
      source_ref: { type: 'string', description: '出自正文哪一段，格式 ch<章>-p<段>，例如 ch3-p2。' + '**从正文里抄来的必须填，而且该段要真实存在（先 chapter_sync）**；'
        + '作者当面定下、正文里还没写到的不填（人名、字号、小名、谁退股这类），系统记为「作者定的」。' },
    },
    output: {
      schema: {
        type: 'object', additionalProperties: false,
        required: ['ok', 'id', 'sealed'],
        properties: {
          ok: { type: 'boolean' },
          id: { type: 'string' },
          sealed: { type: 'number' },
          detail: { type: 'string' },
        },
      },
      render: (_args: unknown, value: unknown) => {
        const body = value as { sealed?: number; detail?: string }
        return [{ type: 'text', text: (body.detail ?? '已记下') + ((body.sealed ?? 0) > 0 ? `（封住旧记录 ${body.sealed} 条）` : '') }]
      },
    },
    async execute(args: unknown): Promise<unknown> {
      const input = (args ?? {}) as Record<string, unknown>
      const novel = String(input.novel ?? '').trim()
      const kind = String(input.kind ?? '').trim()
      const subject = String(input.subject ?? '').trim()
      const attr = String(input.attr ?? '').trim()
      const value = String(input.value ?? '').trim()
      const from = Number(input.chapter_from)
      const to = input.chapter_to === undefined || input.chapter_to === null || input.chapter_to === ''
        ? null : Number(input.chapter_to)
      const ref = typeof input.source_ref === 'string' ? input.source_ref.trim() : ''
      // **没读过的稿，凭什么记它的设定。**
      // 出处必填，且必须是 ch<章>-p<段>，否则"抄录"没法查证——
      // 司墨一旦把没写的当写了，检查器就会拿假数据去校验正文，
      // 结果是假失败（TD-11 的同一类错：假数据比没数据更坏）。
      /**
       * **两种来源，不能混。**
       *
       * 踩过（2026-12-02）：这里原来要求 source_ref 必填、且该段必须在 paragraph 表里存在。
       * 而 chapter_sync 几乎没跑过，于是每一次 setting_write 都被「这一段不存在」拒掉——
       * 六次调用，表里零条。司墨写正文时手上没有任何人物档案，只能靠上下文记
       * 十个名字、字号、小名、谁退股；上下文一压，全乱，用户看到的就是「颠三倒四」。
       *
       * 根子是把两种东西混成了一种：
       *   provenance='text'   从正文里抄出来的事实 —— 必须指得回真实段落
       *   provenance='author' 作者当面定下、正文还没写的 —— 人名、字号、小名、谁离场
       * 后者不必有正文出处，作者说了就算；前者不许瞎指，否则假数据会去校验真正文。
       */
      const provenance = ref === '' ? 'author' : 'text'
      const refMatch = ref === '' ? null : /^ch(\d+)-p(\d+)$/.exec(ref)

      if (novel === '' || subject === '' || attr === '' || value === '') throw new Error('novel / subject / attr / value 都不能空')
      if (!['person', 'world', 'term'].includes(kind)) throw new Error('kind 只能是 person / world / term')
      if (!Number.isInteger(from) || from < 1) throw new Error('chapter_from 必须是 ≥1 的整数')
      if (to !== null && (!Number.isInteger(to) || to < from)) throw new Error('chapter_to 必须 ≥ chapter_from')

      const pg = pgOf()
      if (!pg.ready) throw new Error(`记不了：${pg.why}`)

      if (provenance === 'text') {
        if (refMatch === null) {
          throw new Error(`source_ref 格式不对：「${ref}」。要写成 ch<章>-p<段>，例如 ch3-p2；`
            + `作者当面定下的不填这一项。`)
        }
        const refChapter = Number(refMatch[1])
        const refPara = Number(refMatch[2])
        const where = await pg.query(
          'select 1 from paragraph where novel_id = $1 and chapter = $2 and seq = $3',
          [novel, refChapter, refPara])
        if (where.length === 0) {
          throw new Error(`第 ${refChapter} 章第 ${refPara} 段不存在——`
            + `这一章要么没入库（先跑 chapter_sync），要么段号越界。`
            + `记设定必须能指回真实存在的一段正文。`)
        }
      }

      const id = `${novel}|${kind}|${subject}|${attr}|${from}`
      /**
       * **封旧值 + 写新值，必须是同一条语句**（2026-12-03 修）。
       *
       * 原来是两条 SQL：先 `update` 把上一条封在 `from-1`，再 `insert` 新的。
       * 中间没有事务，连接一断/约束一冲突，结果就是：
       * **旧值已经封死，新值没写进去**——那一格在库里变成"第 N 章之后没有任何值"，
       * 而正文里明明写着。这比没记更坏，因为它看起来像记了。
       *
       * 现在整条走一个 CTE：三个子句在同一个快照里执行，要么都成，要么都不成。
       *
       * 顺带修掉一个靠巧合才没炸的洞：
       * 原来 `revision_log = setting.revision_log || $10::jsonb`，
       * 而 `$10` 在"不是修正"时是 `null`——`jsonb || NULL` 等于 `NULL`，
       * 历史会被清空。改成在 SQL 里直接取旧行（`setting.value`），
       * 不再由 JS 猜"是不是修正"。
       */
      const done = await pg.query(
        `with sealed as (
           update setting set chapter_to = $1
            where novel_id = $2 and subject = $3 and attr = $4
              and chapter_to is null and chapter_from < $5
            returning id
         ), prior as (
           select id from setting where id = $6
         ), saved as (
           insert into setting (id, novel_id, kind, subject, attr, value, chapter_from, chapter_to, source_ref, revision_log, provenance)
           values ($6::text, $2::text, $11::text, $3::text, $4::text, $8::text, $5::int, $9::int, $7::text, '[]'::jsonb, $10::text)
           on conflict (id) do update set
             revision_log = setting.revision_log || jsonb_build_array(jsonb_build_object(
               'at', (extract(epoch from now()) * 1000)::bigint,
               'oldValue', setting.value,
               'oldSourceRef', setting.source_ref,
               'newValue', excluded.value)),
             value = excluded.value,
             chapter_to = excluded.chapter_to,
             source_ref = excluded.source_ref,
             provenance = excluded.provenance
           returning id
         )
         select (select count(*) from sealed) as sealed,
                (select count(*) from prior) as prior`,
        /**
         * **占位符与参数必须一一对应。**
         *
         * 踩过（2026-12-03）：原来数组里 `ref` 传了两遍（$7 和 $10），
         * 而 SQL 只用了 $10，$7 一次没出现——PG 于是报
         * `could not determine data type of parameter $7`，
         * 四次 setting_write 全废，而她看到的只是"记不了"。
         *
         * 现在 $1–$11 每个都出现在 SQL 里：$7 是 source_ref，$10 是 provenance，$11 是 kind。
         */
        [from - 1, novel, subject, attr, from, id, ref === '' ? null : ref, value, to, provenance, kind],
      )
      const sealedCount = Number(done[0]?.sealed ?? 0)
      const isCorrection = Number(done[0]?.prior ?? 0) > 0
      const detail = `${subject}·${attr} = ${value}（第 ${from} 章起${to === null ? '，至今' : `，至第 ${to} 章`}）`
      return {
        ok: true, id, sealed: sealedCount,
        detail: isCorrection ? `${detail}（修正了同一章的同一条，旧值已留痕）` : detail,
      }
    },
  })

  /**
   * **查知识库：别人怎么处理过这个问题**（2026-11-30）。
   *
   * 与 `writing_check` 的区别是根本性的：
   * 检查器查的是"**你这本书有没有打自己的脸**"（硬事实，能判对错）；
   * 知识库给的是"**别人在同类问题上试过哪几种做法**"（参照，不判对错）。
   * 混在一起用，就会拿别人的写法来判自己的书——那是审美的越界。
   *
   * 三条规矩（`docs/司墨-知识库检索设计.md`）：
   *
   * 1. **按站位分组，不按作品列表**。作者要的是"我能让他站哪儿"，
   *    不是"谁写过这个"。按作品列，四条就只是四个例子。
   *
   * 2. **已经定了站位时，把别的站位排在前面**。
   *    作者定了"同情"，他要的不是再听一遍同情，是"还能不能敬畏/旁观/警惕"。
   *    同构的做法他多半已经想过了。
   *
   * 3. **情境不对就不返回**。宁可说"没有符合情境的证据"，也不给相似度分数——
   *    一给分数，人就去看分数不看内容了。
   */
  const STANCE_LABEL: Record<string, string> = {
    sympathy: '同情', awe: '敬畏', detached: '旁观', wariness: '警惕',
    affection: '亲昵', distance: '疏离',
    /** 反例专用：把位置定得太死，人物变成剧本上的角色 */
    foreseen: '早已注定',
  }

  /**
   * **只切 3 字，不切 2 字、也不叠 4 字。**
   *
   * 踩过（2026-12-01 实测）：原来 2/3/4 字全切，而「一个」「的人」这类 2 字片段
   * 在 302 条 phrase 里到处都是，于是同一句 intent 命中 **245 条**——
   * 召回 100%，等于没筛；正确那条还和其它几条并列为 6 分，排不出先后。
   *
   * 只留 3 字：实测「3+4 字」和「只 3 字」命中的条目、第一名、分差**完全一致**，
   * 而 4 字单独用会漏（三个样例只命中 1/3/5 条）。叠着切反而有副作用：
   * 每个 4 字片段都把自己的 3 字前缀再算一遍，等于给长匹配重复加分。
   */
  const chunksOf = (text: string): string[] => {
    const out = new Set<string>()
    for (let i = 0; i + 3 <= text.length; i += 1) {
      const chunk = text.slice(i, i + 3)
      if (chunk.trim() !== '') out.add(chunk)
    }
    return [...out]
  }

  ctx.tools.register({
    name: 'knowledge_recall',
    description: '查知识库：这一类的写作问题，别人试过哪几种做法。'
      + '按"把读者按在哪"分组，每组带具体做法和后果。'
      + '这是参照，不是你书里的事实——不要拿它当依据去判作者的书对不对。',
    parameters: {
      intent: { type: 'string', required: true, description: '你要解决什么问题，用动词短语说，例如「主角出场想让人同情」。不要只写名词如「主角出场方式」。' },
      stance: { type: 'string', description: '你已经定下的站位（sympathy/awe/detached/wariness）。传了它，返回会先把**其他**站位排在前面。' },
      scene: { type: 'string', description: '场景类型过滤，填**类型名**而不是剧情动作：楔子 / 宴游 / 告别 / 争执。'
        + '不要传"出场""相遇"这种动作词——库里没有这种场景名，传了就一条都筛不出来。不确定就别传。' },
      relation: { type: 'string', description: '关系模式过滤，例如 陌生人进豪门 / 主仆。不确定就别传。' },
    },
    output: {
      schema: {
        type: 'object', additionalProperties: false,
        required: ['ok', 'found', 'functions', 'more'],
        properties: {
          ok: { type: 'boolean' },
          found: { type: 'number' },
          /**
           * **还有几类相关做法没列出来。**
           *
           * 加上它是因为：只给前 5 条本身是对的（给 30 条等于没给），
           * 但**不告诉她被截断**，她会把"这 5 条"当成"库里只有这些"，
           * 然后照着有限几条硬写。数字在这里是"库比你以为的多"的凭据。
           */
          more: { type: 'number', description: '库里另有几类相关做法没列出来；>0 时可以再问一次或缩小说法' },
          functions: {
            type: 'array',
            items: {
              type: 'object', additionalProperties: false,
              required: ['phrase', 'question', 'evidence'],
              properties: {
                phrase: { type: 'string' },
                question: { type: 'string' },
                note: { type: 'string' },
                evidence: {
                  type: 'array',
                  items: {
                    type: 'object', additionalProperties: false,
                    required: ['work', 'para', 'stance', 'device', 'effect'],
                    properties: {
                      work: { type: 'string' }, para: { type: 'string' },
                      stance: { type: 'string' }, role: { type: 'string' },
                      device: { type: 'string' }, effect: { type: 'string' },
                    },
                  },
                },
              },
            },
          },
        },
      },
      render: (_args: unknown, value: unknown) => {
        const body = value as { found?: number; more?: number; functions?: { phrase: string; question: string; evidence: { work: string; para: string; stance: string; role?: string; device: string; effect: string }[] }[] }
        const lines: string[] = []
        for (const fn of body.functions ?? []) {
          lines.push(`功能：${fn.phrase}`)
          const note = (fn as { note?: string }).note
          if (note !== undefined) lines.push(`  ⚠ ${note}`)
          for (const row of fn.evidence) {
            const counter = row.role === 'counter'
            lines.push(`  ${counter ? '✗ 反例' : '✓'}〔${STANCE_LABEL[row.stance] ?? row.stance}〕${row.work} ${row.para}`)
            lines.push(`    怎么做的：${row.device}`)
            lines.push(`    读到后面：${row.effect}`)
          }
        }
        /**
         * **截断要说出来。**
         *
         * 只列前几条是为了不塞爆上下文，但不说"还有"就等于告诉她"库里就这么多"。
         * 她据此判断"这个写法没人写过"，比不知道更糟。
         */
        const more = typeof body.more === 'number' ? body.more : 0
        if (lines.length === 0) return [{ type: 'text', text: '知识库里没有对得上的做法' }]
        if (more > 0) lines.push(`\n（库里另有 ${more} 类相关做法没列出来。要的话把 intent 说得具体些，或者直接说"还有哪些"。）`)
        return [{ type: 'text', text: lines.join('\n') }]
      },
    },
    async execute(args: unknown): Promise<unknown> {
      const input = (args ?? {}) as { intent?: unknown; stance?: unknown; scene?: unknown; relation?: unknown }
      const intent = typeof input.intent === 'string' ? input.intent.trim() : ''
      if (intent === '') throw new Error('intent 不能空：你要解决什么问题？用动词短语说')
      const chosen = typeof input.stance === 'string' && input.stance !== '' ? input.stance : undefined
      const scene = typeof input.scene === 'string' && input.scene !== '' ? input.scene : undefined
      const relation = typeof input.relation === 'string' && input.relation !== '' ? input.relation : undefined

      const graph = graphOf()
      if (!graph.ready) throw new Error(`查不了知识库：${graph.why}`)

      const all = await graph.run('match (f:KbFunction) return f.id as id, f.phrase as phrase, f.question as question')
      if (all.length === 0) return { ok: true, found: 0, functions: [] }

      const pieces = chunksOf(intent)
      const haystacks = all.map(row => `${String(row.phrase ?? '')}${String(row.question ?? '')}`)
      /**
       * **先算 df，再打分。**
       *
       * 踩过（同一天，交叉审查指出）：df 若放到内层循环里现算，就是
       * 302 条 × 约 30 个片段 × 302 次遍历 ≈ 500 万次 includes，
       * 同步跑在 event loop 上要卡 0.5~2 秒。预算一次只要 1.8 万次。
       *
       * IDF：越常见的片段越不值钱；片段长一点，说明问题一点（长度权）。
       * df 至少是 1（当前这条自己就算一次），所以恒有 log((N+1)/(df+1)) ≥ 0，不会出负分或除零。
       */
      const dfOf = new Map<string, number>()
      for (const chunk of pieces) {
        dfOf.set(chunk, haystacks.reduce((acc, item) => acc + (item.includes(chunk) ? 1 : 0), 0))
      }
      const scored = all.map((row, index) => {
        const haystack = haystacks[index] ?? ''
        let score = 0
        for (const chunk of pieces) {
          if (!haystack.includes(chunk)) continue
          score += (chunk.length - 1) * (Math.log((all.length + 1) / ((dfOf.get(chunk) ?? 0) + 1)) + 1)
        }
        return { row, score }
      })
      /**
       * **只给前几条，但 `found` 报的是全库命中数。**
       *
       * 踩过：原来只要 score>0 就全给，一句 intent 能带回两百多个功能——
       * 塞进上下文等于没塞，每条后面还要再查一遍证据，白花几百毫秒。
       *
       * 但截断必须**说出来**：`found` 是"库里有几类对这题"，不是"给了你几条"。
       * 两个数混成一个，她会以为库里就这么多，然后照着有限的三条硬写。
       */
      const TOP = 5
      // 只有一条功能时不看命中：库里就这一条，命中失败也该给出来
      const ranked = all.length === 1
        ? all.map(row => ({ row, score: 1 }))
        : scored.filter(item => item.score > 0).sort((a, b) => b.score - a.score)
      /**
       * **先多取几个候选，等过滤完再截。**
       *
       * 踩过（2026-12-01 交叉审查指出）：原来直接 slice(0,5) 再逐条查证据，
       * 于是 scene/relation 过滤只作用在这 5 条上——真正对得上的那一类如果排第 6，
       * 连被查证据的机会都没有，最后照旧回"库里没有对得上的做法"，
       * 而那正是本文件下面那段 2026-11-30 注释里记过的坑，换了个入口重现。
       *
       * 传了过滤条件时放宽到三倍候选；没传就按 5 个取，省查询。
       */
      const hasFilter = scene !== undefined || relation !== undefined
      const candidateLimit = hasFilter ? TOP * 3 : TOP
      const picked = ranked.slice(0, candidateLimit).map(item => item.row) as Record<string, unknown>[]
      if (picked.length === 0) return { ok: true, found: 0, functions: [], more: 0 }

      const functions = []
      for (const fn of picked) {
        const rows = await graph.run(
          `match (w:KbWork)-[:HAS_INSTANCE]->(i:KbInstance)-[e:EXHIBITS]->(f:KbFunction {id: $fid})
           return w.title as work, i.para as para, e.device as device, e.effect as effect,
                  e.stance as stance, e.scene as scene, e.relation as relation, e.role as role`,
          { fid: String(fn.id ?? '') },
        )
        const kept = rows.filter(row => {
          if (scene !== undefined && !String(row.scene ?? '').includes(scene)) return false
          if (relation !== undefined && !String(row.relation ?? '').includes(relation)) return false
          return true
        })
        /**
         * **过滤后为空、但库里有东西时，把未过滤的给出来并说清原因**（2026-11-30）。
         *
         * 实测踩到：司墨把"出场"当成场景类型传进来，而库里的场景是"楔子"，
         * 于是 4 条全被滤掉，它回答说"知识库里没有对得上的做法"——
         * 库里有，是我的过滤把它藏了。**静默返回空，等于骗它库里没货。**
         */
        let note: string | undefined
        let final: readonly Readonly<Record<string, unknown>>[] = kept
        if (kept.length === 0 && rows.length > 0) {
          final = rows
          /**
           * 措辞必须说清"全部"指的是**这一个功能下的**，不是全库（2026-11-30）。
           * 实测踩到：司墨把它读成"全库只有 1 条记录"，然后据此判断"库很空"——
           * 库里有 13 个功能 17 处证据，它只看到一个功能的 1 条。
           */
          note = `功能「${String(fn.phrase ?? '')}」下按 scene=${scene ?? ''} relation=${relation ?? ''} `
            + `过滤后一条都不剩；以下是**这个功能未过滤的 ${rows.length} 条**（不是全库）。`
            + `可能你传的不是场景类型名。`
        }
        if (final.length === 0) continue

        // 差异优先：已选站位排最后
        const order = [...new Set(final.map(row => String(row.stance ?? '')))]
        const sorted = chosen === undefined
          ? order
          : [...order.filter(stance => stance !== chosen), ...order.filter(stance => stance === chosen)]
        const evidence = sorted.flatMap(stance => final.filter(row => String(row.stance ?? '') === stance))

        functions.push({
          phrase: String(fn.phrase ?? ''),
          question: String(fn.question ?? ''),
          ...(note === undefined ? {} : { note }),
          evidence: evidence.map(row => ({
            work: String(row.work ?? ''), para: String(row.para ?? ''),
            stance: String(row.stance ?? ''),
            role: String(row.role ?? 'support'),
            device: String(row.device ?? ''), effect: String(row.effect ?? ''),
          })),
        })
      }

      /**
       * **列出前几条，但把"还有多少没列"一起说。**
       *
       * `found` 是列出来的这几条下的证据数（老语义，不动）；
       * `more` 是**命中的功能类数减去列出的功能类数**，回答"库比你以为的大多少"。
       * 两个数字分工不同，别混着读。
       */
      const listed = functions.slice(0, TOP)
      return {
        ok: true,
        found: listed.reduce((sum, fn) => sum + fn.evidence.length, 0),
        functions: listed,
        more: Math.max(0, ranked.length - listed.length),
      }
    },
  })

  /**
   * **读一章正文**（2026-11-30，按基座重做）。
   *
   * 基座《数据模型 v2》§2.2 定的是**正文双写**：文件是原文，PG 是索引
   * （段号、字符位置、哈希）。
   *
   * 第一版我绕开了索引——直接从文件读、自己按空行切段。那是错的：
   * 1. 切法没有记录，下次某个工具再用不同切法，段号就对不上了
   * 2. 没有哈希，文件改了也不知道
   * 3. **“上一段”没法查**——只能在内存里找，跨章就断了
   *
   * 所以改成：**先 `chapter_sync` 把这一章入库，再按 seq 读**。
   * “上一段”就是 `seq - 1`，一个 SQL 的事。
   */
  /**
   * 正文根目录、标题正则、切段规则、文件路径——**全部搬到 `writing-commit.ts`**。
   *
   * 理由是落盘：写完文件必须立刻按同一套规则重入库。两处各留一份，
   * 迟早在某个细节上分叉（比如标题行算不算段），段号就会错位一格。
   */

  /** 可验证的结构数字。全部数得出来，没有一条是判断。 */
  const structureOf = (paras: readonly string[]) => {
    const chars = paras.reduce((sum, part) => sum + part.length, 0)
    const dialogueParas = paras.filter(part => part.includes('“') || part.includes('"')).length
    const sentences = paras.flatMap(part => part.split(/[。！？；]/)).map(part => part.trim()).filter(part => part !== '')
    const avgSentence = sentences.length === 0 ? 0 : Math.round(chars / sentences.length * 10) / 10
    const lens = paras.map(part => part.length).sort((a, b) => a - b)
    return {
      paragraphs: paras.length,
      chars,
      avgPara: paras.length === 0 ? 0 : Math.round(chars / paras.length),
      dialogueParas,
      dialogueRatio: paras.length === 0 ? 0 : Math.round(dialogueParas / paras.length * 100),
      sentences: sentences.length,
      avgSentence,
      shortest: lens[0] ?? 0,
      longest: lens[lens.length - 1] ?? 0,
    }
  }

  /**
   * 把一章正文写进 PG 索引（双写的“索引”那一半）。
   *
   * 重复跑是安全的：同一章先删后插，段号以这一次为准。
   * 同时写 `chapter_version`（文件哈希 + 整章快照），
   * 这样“文件改了没”有据可查——基座 §2.2 要求哈希对不上就报警。
   */
  ctx.tools.register({
    name: 'chapter_sync',
    description: '把一章正文入库：切段、记字符位置与哈希、写段落索引和版本。'
      + '读稿之前先跑这一步；文件改过之后也要重跑。重复跑是安全的。',
    parameters: {
      novel: { type: 'string', required: true, description: '作品 id（对应 novels/<id>/chNNN.txt）。' },
      chapter: { type: 'number', required: true, description: '第几章（整数）。' },
    },
    output: {
      schema: {
        type: 'object', additionalProperties: false,
        required: ['ok', 'novel', 'chapter', 'title', 'paragraphs', 'chars', 'fileHash'],
        properties: {
          ok: { type: 'boolean' }, novel: { type: 'string' }, chapter: { type: 'number' },
          title: { type: 'string' },
          paragraphs: { type: 'number' }, chars: { type: 'number' }, fileHash: { type: 'string' },
        },
      },
      render: (_args: unknown, value: unknown) => {
        const body = value as { title?: string; paragraphs?: number; chars?: number; fileHash?: string }
        const head = body.title ? `${body.title}` : '（无标题行）'
        return [{ type: 'text', text: `${head}\n已入库：${body.paragraphs ?? 0} 段正文 / ${body.chars ?? 0} 字（净字数，不含空行）/ 文件哈希 ${body.fileHash ?? ''}` }]
      },
    },
    async execute(args: unknown): Promise<unknown> {
      const input = (args ?? {}) as { novel?: unknown; chapter?: unknown }
      const novel = typeof input.novel === 'string' ? input.novel.trim() : ''
      const chapter = Number(input.chapter)
      if (novel === '' || !Number.isInteger(chapter) || chapter < 1) throw new Error('novel 与 chapter（≥1 的整数）都必须给')
      const pg = pgOf()
      if (!pg.ready) throw new Error(`入库不了：${pg.why}`)

      /**
       * **切段入库只有一份实现**（2026-12-03）。
       *
       * 落盘（`writing-commit.ts`）写完文件也要立刻入库。两处各写一份，
       * 迟早会分叉：一边按空行切、一边按别的方式切，段号就会错位一格，
       * 而 `writing_check` 会拿错位的段号去校验正文——那种错查起来极费劲。
       */
      const done = await syncChapter(pg, novel, chapter)
      return {
        ok: true, novel, chapter, title: done.title,
        paragraphs: done.paragraphs, chars: done.chars, fileHash: done.fileHash,
      }
    },
  })

  /**
   * **读一章（按索引读）**。
   *
   * 与 `chapter_sync` 分工：那个是入库，这个是读。
   * 读之前没入库会直接说“未入库”，不装作读到了。
   *
   * `withNeighbors` 是基座给的能力：段落有 `seq`，所以“上一段/下一段”
   * 就是一个范围查询，不用额外发明接口。
   */
  ctx.tools.register({
    name: 'chapter_read',
    description: '按段落索引读一章（先用 chapter_sync 入库）。'
      + '同时给结构数字（段数/字数/对话占比/句长）。withNeighbors 为 true 时，'
      + '把这一章之前和之后的几段也带上来，方便接上下文。',
    parameters: {
      novel: { type: 'string', required: true, description: '作品 id。' },
      chapter: { type: 'number', required: true, description: '第几章（整数）。' },
      offset: { type: 'number', description: '从第几段开始（0 起）。默认 0。' },
      limit: { type: 'number', description: '读几段。默认 12，最多 40。' },
      withNeighbors: { type: 'boolean', description: '是否带上相邻章的几段（默认 false）。' },
    },
    output: {
      schema: {
        type: 'object', additionalProperties: false,
        required: ['ok', 'novel', 'chapter', 'structure', 'paragraphs'],
        properties: {
          ok: { type: 'boolean' }, novel: { type: 'string' }, chapter: { type: 'number' },
          structure: {
            type: 'object', additionalProperties: false,
            required: ['paragraphs', 'chars', 'avgPara', 'dialogueParas', 'dialogueRatio', 'sentences', 'avgSentence'],
            properties: {
              paragraphs: { type: 'number' }, chars: { type: 'number' }, avgPara: { type: 'number' },
              dialogueParas: { type: 'number' }, dialogueRatio: { type: 'number' },
              sentences: { type: 'number' }, avgSentence: { type: 'number' },
              shortest: { type: 'number' }, longest: { type: 'number' },
            },
          },
          paragraphs: {
            type: 'array',
            items: {
              type: 'object', additionalProperties: false,
              required: ['seq', 'text'],
              properties: { seq: { type: 'number' }, text: { type: 'string' } },
            },
          },
          before: { type: 'array', items: { type: 'object' } },
          after: { type: 'array', items: { type: 'object' } },
        },
      },
      render: (_args: unknown, value: unknown) => {
        const body = value as {
          structure?: Record<string, number>
          paragraphs?: { seq: number; text: string }[]
          before?: { chapter: number; seq: number; text: string }[]
          after?: { chapter: number; seq: number; text: string }[]
        }
        const st = body.structure ?? {}
        const lines = [
          `全章 ${st.paragraphs ?? 0} 段 / ${st.chars ?? 0} 字 / 平均每段 ${st.avgPara ?? 0} 字`,
          `含对话的段落 ${st.dialogueParas ?? 0} 段（${st.dialogueRatio ?? 0}%）/ ${st.sentences ?? 0} 句 / 平均句长 ${st.avgSentence ?? 0} 字`,
          `最短段 ${st.shortest ?? 0} 字 / 最长段 ${st.longest ?? 0} 字`,
        ]
        if ((body.before ?? []).length > 0) {
          lines.push('', '— 前一章末尾 —')
          for (const row of body.before ?? []) lines.push(`[${row.chapter}:${row.seq}] ${row.text}`)
        }
        lines.push('')
        for (const row of body.paragraphs ?? []) lines.push(`[${row.seq}] ${row.text}`)
        if ((body.after ?? []).length > 0) {
          lines.push('', '— 后一章开头 —')
          for (const row of body.after ?? []) lines.push(`[${row.chapter}:${row.seq}] ${row.text}`)
        }
        return [{ type: 'text', text: lines.join('\n') }]
      },
    },
    async execute(args: unknown): Promise<unknown> {
      const input = (args ?? {}) as { novel?: unknown; chapter?: unknown; offset?: unknown; limit?: unknown; withNeighbors?: unknown }
      const novel = typeof input.novel === 'string' ? input.novel.trim() : ''
      const chapter = Number(input.chapter)
      const offset = Number.isInteger(Number(input.offset)) ? Math.max(0, Number(input.offset)) : 0
      const limit = Number.isInteger(Number(input.limit)) && Number(input.limit) > 0 ? Math.min(40, Number(input.limit)) : 12
      if (novel === '' || !Number.isInteger(chapter) || chapter < 1) throw new Error('novel 与 chapter（≥1 的整数）都必须给')

      const pg = pgOf()
      if (!pg.ready) throw new Error(`读不了：${pg.why}`)

      const rows = await pg.query(
        'select seq, text from paragraph where novel_id = $1 and chapter = $2 order by seq', [novel, chapter])
      if (rows.length === 0) {
        throw new Error(`第 ${chapter} 章还没入库。先跑 chapter_sync（novel=${novel}, chapter=${chapter}）`)
      }

      const all: string[] = []
      for (const row of rows) all.push(String(row.text ?? ''))

      const before: { chapter: number; seq: number; text: string }[] = []
      const after: { chapter: number; seq: number; text: string }[] = []
      if (input.withNeighbors === true) {
        const prevRows = await pg.query(
          'select chapter, seq, text from paragraph where novel_id = $1 and chapter < $2 order by chapter desc, seq desc limit 3',
          [novel, chapter])
        const prev: { chapter: number; seq: number; text: string }[] = []
        for (const row of prevRows) prev.push({ chapter: Number(row.chapter), seq: Number(row.seq), text: String(row.text ?? '') })
        before.push(...prev.reverse())
        const nextRows = await pg.query(
          'select chapter, seq, text from paragraph where novel_id = $1 and chapter > $2 order by chapter asc, seq asc limit 3',
          [novel, chapter])
        for (const row of nextRows) after.push({ chapter: Number(row.chapter), seq: Number(row.seq), text: String(row.text ?? '') })
      }

      return {
        ok: true,
        novel,
        chapter,
        structure: structureOf(all),
        paragraphs: rows.slice(offset, offset + limit).map(row => ({ seq: Number(row.seq), text: String(row.text ?? '') })),
        ...(before.length === 0 ? {} : { before }),
        ...(after.length === 0 ? {} : { after }),
      }
    },
  })

  // ══════════════════════════════════════════════════════════════
  // 工作记忆（workshop）：作者还**没写进正文**的话
  // ══════════════════════════════════════════════════════════════
  //
  // 为什么要单独一套（2026-11-30 定）：
  //
  // `setting` 问的是"这条设定从第几章到第几章为真"，它**有章节区间**。
  // 而"我想让黛玉这时候其实已经知道"这句话没有章节——它还没发生。
  // 硬塞进 setting，`chapter_from` 只能填个假数，检查器就会拿"计划"
  // 去校验正文，正文当然对不上，于是**假失败**。
  //
  // 判据一条：**这句话能不能被已落盘的正文证伪？**
  // 能，且已经写进正文 → `setting`（canon，严格，进检查器）
  // 还没写、或只是"我想""也许" → `workshop`（允许矛盾，允许被推翻，不进检查器）
  //
  // 两套之间必须有**晋升**动作：workshop 的决定一旦写进正文，
  // 就得升成 canon，否则两套永远不通——那是另一个"表建了不用"。

  const WORKSHOP_KINDS = ['person', 'world', 'term', 'intent'] as const
  // 注：`intent` 不能升成 `setting`（打算不是事实）。这条规则现在由
  // `proposal_decide` 在落地时把关——晋升不再由本模块直接写库。

  /**
   * 记一条工作记忆：作者还没写进正文的想法、筹划、待定方案。
   *
   * 与 `setting_write` 的区别**不是**"正式/随便"，是**有没有章节**。
   */
  ctx.tools.register({
    name: 'workshop_write',
    description: '记一条工作记忆：作者聊天时说的、还没写进正文的想法或打算。'
      + '它不进检查器、不要求自洽、可以被后面的想法推翻。'
      + '已经写进正文的事实请用 setting_write，不要用这个。',
    parameters: {
      novel: { type: 'string', required: true, description: '作品 id。' },
      kind: { type: 'string', required: true, description: 'person / world / term / intent（intent = 情节打算，不能升成设定）。' },
      subject: { type: 'string', required: true, description: '说的是谁/什么。' },
      attr: { type: 'string', required: true, description: '哪个方面，例如「结局打算」「住处」「要不要让她知道」。' },
      value: { type: 'string', required: true, description: '作者的原话，**尽量照抄，不要替他加工**。' },
      said_by: { type: 'string', description: '谁说的：author（默认）/ simo。' },
      source_ref: { type: 'string', description: '哪次对话/哪个场景里说的。' },
    },
    output: {
      schema: {
        type: 'object', additionalProperties: false, required: ['ok', 'id'],
        properties: { ok: { type: 'boolean' }, id: { type: 'string' }, detail: { type: 'string' } },
      },
      render: (_args: unknown, value: unknown) => {
        const body = value as { detail?: string }
        return [{ type: 'text', text: body.detail ?? '已记下' }]
      },
    },
    async execute(args: unknown): Promise<unknown> {
      const input = (args ?? {}) as Record<string, unknown>
      const novel = String(input.novel ?? '').trim()
      const kind = String(input.kind ?? '').trim()
      const subject = String(input.subject ?? '').trim()
      const attr = String(input.attr ?? '').trim()
      const value = String(input.value ?? '').trim()
      if (novel === '' || subject === '' || attr === '' || value === '') {
        throw new Error('novel / subject / attr / value 都必须给')
      }
      if (!(WORKSHOP_KINDS as readonly string[]).includes(kind)) {
        throw new Error(`kind 只能是 ${WORKSHOP_KINDS.join(' / ')}，收到的是「${kind}」`)
      }
      const saidBy = String(input.said_by ?? 'author').trim() || 'author'
      const ref = typeof input.source_ref === 'string' ? input.source_ref.trim() : ''
      const pg = pgOf()
      if (!pg.ready) throw new Error(`记不下：${pg.why}`)

      const { randomUUID } = await import('node:crypto')
      const id = `w|${novel}|${randomUUID().slice(0, 8)}`
      await pg.query(
        `insert into workshop (id, novel_id, kind, subject, attr, value, said_by, asserted_at, source_ref, status)
         values ($1,$2,$3,$4,$5,$6,$7,$8,$9,'active')`,
        [id, novel, kind, subject, attr, value, saidBy, Date.now(), ref === '' ? null : ref],
      )
      return { ok: true, id, detail: `已记下工作记忆：${subject}·${attr} = 「${value}」（${kind}）` }
    },
  })

  /**
   * 让一条工作记忆失效：被后来的想法取代，或者作者不要了。
   *
   * **不删**——推翻也是历史，"为什么不要了"比"不要了"有用。
   */
  ctx.tools.register({
    name: 'workshop_settle',
    description: '让一条工作记忆失效：被新想法取代（superseded）或作者决定不要了（dropped）。'
      + '不删除，只改状态——推翻过什么是作者立场的一部分。',
    parameters: {
      id: { type: 'string', required: true, description: 'workshop_write 返回的 id。' },
      status: { type: 'string', required: true, description: 'superseded（被取代）/ dropped（不要了）。' },
      superseded_by: { type: 'string', description: '被哪条取代（status=superseded 时必填，填新的那条 id）。' },
    },
    output: {
      schema: {
        type: 'object', additionalProperties: false, required: ['ok', 'id', 'status'],
        properties: { ok: { type: 'boolean' }, id: { type: 'string' }, status: { type: 'string' }, detail: { type: 'string' } },
      },
      render: (_args: unknown, value: unknown) => {
        const body = value as { detail?: string }
        return [{ type: 'text', text: body.detail ?? '已处理' }]
      },
    },
    async execute(args: unknown): Promise<unknown> {
      const input = (args ?? {}) as Record<string, unknown>
      const id = String(input.id ?? '').trim()
      const status = String(input.status ?? '').trim()
      if (id === '') throw new Error('id 必须给')
      if (status !== 'superseded' && status !== 'dropped') throw new Error('status 只能是 superseded / dropped')
      const by = typeof input.superseded_by === 'string' ? input.superseded_by.trim() : ''
      if (status === 'superseded' && by === '') throw new Error('superseded 时必须给 superseded_by（被哪条取代）')

      const pg = pgOf()
      if (!pg.ready) throw new Error(`改不了：${pg.why}`)
      const hit = await pg.query('select id, status from workshop where id = $1', [id])
      const current = hit[0]
      if (current === undefined) throw new Error(`找不到工作记忆 ${id}`)
      const nowStatus = String(current.status ?? '')
      if (nowStatus !== 'active') throw new Error(`${id} 当前状态是 ${nowStatus}，不是 active，不再改`)

      await pg.query(
        'update workshop set status = $2, superseded_by = $3 where id = $1',
        [id, status, status === 'superseded' ? by : null],
      )
      return { ok: true, id, status, detail: `已标记 ${id} 为 ${status}` }
    },
  })

  /**
   * 读工作记忆。**默认只读 active**——被推翻的默认不返回，
   * 但传 `includeSettled` 能看到"当初想的是什么、为什么不要了"。
   *
   * 返回时标注来源，作者一眼能分"正文里的事实"和"上次聊天说的"。
   */
  ctx.tools.register({
    name: 'workshop_recall',
    description: '查工作记忆（还没写进正文的想法/打算）。默认只返回当前有效的；'
      + 'includeSettled 为 true 时连被推翻的一起给，方便看演变。',
    parameters: {
      novel: { type: 'string', required: true, description: '作品 id。' },
      subject: { type: 'string', description: '按谁/什么过滤。' },
      attr: { type: 'string', description: '按哪个方面过滤。' },
      includeSettled: { type: 'boolean', description: '是否包含已被推翻/作废/晋升的条目（默认 false）。' },
      limit: { type: 'number', description: '最多几条，默认 20，最多 50。' },
    },
    output: {
      schema: {
        type: 'object', additionalProperties: false, required: ['ok', 'items'],
        properties: {
          ok: { type: 'boolean' },
          items: {
            type: 'array',
            items: {
              type: 'object', additionalProperties: false,
              required: ['id', 'kind', 'subject', 'attr', 'value', 'status'],
              properties: {
                id: { type: 'string' }, kind: { type: 'string' }, subject: { type: 'string' },
                attr: { type: 'string' }, value: { type: 'string' }, status: { type: 'string' },
                saidBy: { type: 'string' }, promotedTo: { type: 'string' }, supersededBy: { type: 'string' },
              },
            },
          },
        },
      },
      render: (_args: unknown, value: unknown) => {
        const body = value as { items?: { kind: string; subject: string; attr: string; value: string; status: string; saidBy?: string }[] }
        const items = body.items ?? []
        if (items.length === 0) return [{ type: 'text', text: '没有相关的工作记忆。' }]
        const mark: Record<string, string> = {
          active: '有效', superseded: '已被取代', promoted: '已晋升成设定', dropped: '作者不要了',
        }
        return [{
          type: 'text',
          text: items.map(i => `[${mark[i.status] ?? i.status}] ${i.subject}·${i.attr}：${i.value}`
            + `${i.saidBy === 'simo' ? '（我说的）' : ''}`).join('\n'),
        }]
      },
    },
    async execute(args: unknown): Promise<unknown> {
      const input = (args ?? {}) as Record<string, unknown>
      const novel = String(input.novel ?? '').trim()
      if (novel === '') throw new Error('novel 必须给')
      const subject = typeof input.subject === 'string' ? input.subject.trim() : ''
      const attr = typeof input.attr === 'string' ? input.attr.trim() : ''
      const limit = Number.isInteger(Number(input.limit)) && Number(input.limit) > 0 ? Math.min(50, Number(input.limit)) : 20
      const includeSettled = input.includeSettled === true

      const pg = pgOf()
      if (!pg.ready) throw new Error(`查不了：${pg.why}`)

      const where: string[] = ['novel_id = $1']
      const params: unknown[] = [novel]
      if (subject !== '') { params.push(subject); where.push(`subject = $${params.length}`) }
      if (attr !== '') { params.push(attr); where.push(`attr = $${params.length}`) }
      if (!includeSettled) where.push(`status = 'active'`)
      params.push(limit)

      const rows = await pg.query(
        `select id, kind, subject, attr, value, status, said_by, promoted_to, superseded_by
           from workshop where ${where.join(' and ')}
          order by asserted_at desc limit $${params.length}`, params)

      return {
        ok: true,
        items: rows.map(row => ({
          id: String(row.id ?? ''), kind: String(row.kind ?? ''),
          subject: String(row.subject ?? ''), attr: String(row.attr ?? ''),
          value: String(row.value ?? ''), status: String(row.status ?? ''),
          saidBy: String(row.said_by ?? ''),
          ...(row.promoted_to === null || row.promoted_to === undefined ? {} : { promotedTo: String(row.promoted_to) }),
          ...(row.superseded_by === null || row.superseded_by === undefined ? {} : { supersededBy: String(row.superseded_by) }),
        })),
      }
    },
  })


  /**
   * **一组注册失败，不能带着后面一起死。**
   *
   * 踩过（2026-12-03 深夜）：她突然只剩一只 `memory_recall`——
   * 那是别处注册的。写作这批工具一个都没装上，
   * 原因是这串注册里**某一个抛了错，后面全部没执行**，
   * 而抛出的错没有任何日志。表现是"提案按钮点了提示没权限"，
   * 查了半天以为 rbac 坏了。
   *
   * 现在每块各自 try/catch 并打日志：
   * 一块坏，只少那一块；哪块坏，日志里点名。
   */
  const guard = (label: string, run: () => void): void => {
    try { run() } catch (error) {
      console.log(`[ui-copilot] writing.register-failed group=${label} why=${String((error as Error)?.message ?? error).slice(0, 160)}`)
    }
  }

  guard('structure', () => registerStructureTools(ctx, { pgOf: () => deps.pg }))
  guard('timeline', () => registerTimelineTools(ctx, { pgOf: () => deps.pg }))
  // 来意 / 画像 / 情绪（2026-12-06）：前面各块给的是约束，这一块给的是目的与状态
  guard('context', () => registerContextTools(ctx, { pgOf: () => deps.pg }))
  guard('briefing', () => registerBriefingTools(ctx, { pgOf: () => deps.pg }))
  guard('terms', () => registerTermTools(ctx, { pgOf: () => deps.pg }))
  guard('promise', () => registerPromiseTools(ctx, { pgOf: () => deps.pg }))
  guard('classic', () => registerClassicTools(ctx, { pgOf: () => deps.pg }))
  // 提议与批注：会改动正文的东西先成为可被拒绝的对象（见 writing-proposals.ts）
  guard('proposal', () => registerProposalTools(ctx, deps))

  // 素材库：采风、原话、画面、不知道用在哪的细节（见写作-material.ts / 基座 §4.1）
  // **跨作品**，所以只依赖 pg，不依赖任何一部书。
  // **必须是 getter，不能解构。**
  // 踩过三次了：`{ pg: deps.pg }` 传的是注册那一刻的快照，
  // 而通道是异步初始化的，那时它还没连上——于是素材库永远回"尚未初始化"。
  registerMaterialTools(ctx, { get pg() { return deps.pg } })

  // 上网：只搜不抓页。宿主内置的 web_search 在这条调用路径上借不到
  // （服务端没有未收窄的 agent），所以自己发请求。
  registerWebTools(ctx)
}
