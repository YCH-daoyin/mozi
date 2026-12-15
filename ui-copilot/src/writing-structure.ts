/**
 * **章回的结构：卷、回、节。**
 *
 * 2026-12-03，司墨自己把这三层说清楚了：
 * 「节，一千二到一千五，一节只写一个时刻；回，三到五节，四千到六千字，
 *   一回办一件事；卷，八到十二回。」
 * 而她说了一句要紧的话：**「回目与节题这一层，我这儿改不了。」**
 *
 * 她改不了，因为库里只有 `chapter`（那其实是"节"），没有"回"和"卷"。
 * 她的脑子能排，手上没有那支笔。这个模块就是补那支笔。
 *
 * 三条设计取舍：
 * 1. **正文一个字不动**。层级是元数据，落在 `chapter_meta`，不碰 `paragraph`、
 *    不改文件名、不动章节号——现有两节直接"降为节"，不用重写。
 * 2. **回目可以空着**。她说"回目你先定，或者先空着，等这一回写完再拟"，
 *    所以 `hui_title` 允许是空串。空不是缺失，是"还没到时候"。
 * 3. **扣子单独一栏**（`hook`）。她讲的"每节留小扣子、每回留大扣子"
 *    是章回体的实际作用，跟称谓无关。留一栏，她写下来，下次开节能看见。
 *
 * @module ui-copilot/writing-structure
 */

import type { PgChannel, PgMissing } from './writing-store.js'
import { isEntityKnown, mentionsOf } from './writing-mention.js'

/** 与 `writing-tools.ts` 同一形状：register 返回 void。 */
interface ToolsFace {
  register(tool: {
    name: string
    description: string
    parameters: Record<string, unknown>
    output: { schema: unknown; render: (args: unknown, value: unknown) => unknown[] }
    execute: (args: unknown, exec: unknown) => Promise<unknown>
  }): void
}

export interface StructureDeps {
  /**
   * **必须是函数，不能是值。**
   *
   * 踩过（2026-12-03，就在这个文件里）：注册时写成 `{ pg: deps.pg }`，
   * 那是注册那一刻的快照——而 PG 是异步初始化的，注册时它还只是一个
   * `{ ready: false, why: '尚未初始化' }` 的空壳。于是工具永远报"尚未初始化"，
   * 而同一批别的工具（每次现取 `deps.pg`）跑得好好的。
   *
   * 这个坑在 `writing-tools.ts` 顶上写着「每次现取，绝不解构」，我还是踩了。
   */
  readonly pgOf: () => PgChannel | PgMissing
}

const intOrNull = (value: unknown): number | null => {
  if (value === undefined || value === null || value === '') return null
  const n = Number(value)
  return Number.isInteger(n) && n >= 0 ? n : null
}

export function registerStructureTools(ctx: { tools: ToolsFace }, deps: StructureDeps): void {
  const pgOf = (): PgChannel | PgMissing => deps.pgOf()
  const needPg = (what: string): PgChannel => {
    const pg = pgOf()
    if (!pg.ready) throw new Error(`${what}：${pg.why}`)
    return pg
  }

  /**
   * 把"节"按回、卷归拢，顺手标出哪几节还没归。
   *
   * 未归的节**必须露出来**：她上一轮就是靠"现在啥都没有，就是章"发现问题的。
   * 如果这个工具把没归的节静默藏掉，她还是会以为全书只有排好的那部分。
   */
  ctx.tools.register({
    name: 'structure_read',
    description: '看全书的骨架：分几卷、几回，每回下有哪几节，各多少字，回目与扣子写了没有。'
      + '**没归到回里的节会单独列出来**——那些是还没排的正文。',
    parameters: {
      novel: { type: 'string', required: true, description: '作品 id。' },
    },
    output: {
      schema: {
        type: 'object', additionalProperties: false,
        required: ['ok', 'volumes', 'loose'],
        properties: {
          ok: { type: 'boolean' },
          volumes: {
            type: 'array',
            items: {
              type: 'object', additionalProperties: false,
              required: ['no', 'hui'],
              properties: {
                no: { type: 'number' },
                hui: {
                  type: 'array',
                  items: {
                    type: 'object', additionalProperties: false,
                    required: ['no', 'title', 'hook', 'sections'],
                    properties: {
                      no: { type: 'number' },
                      title: { type: 'string' },
                      hook: { type: 'string' },
                      chars: { type: 'number' },
                      sections: {
                        type: 'array',
                        items: {
                          type: 'object', additionalProperties: false,
                          required: ['chapter', 'title', 'chars'],
                          properties: {
                            chapter: { type: 'number' },
                            title: { type: 'string' },
                            chars: { type: 'number' },
                            hook: { type: 'string' },
                            /**
                             * **这一节的末段。**
                             *
                             * 加它是为了让"接着上一节写"有个物理锚：
                             * 她看不到上一个字，就会写成"第三天"，而不是从余波接。
                             * schema 里必须声明——`additionalProperties: false` 会把
                             * 多出来的字段整个拒掉，报错长这样：
                             * `sections[0].last is not a declared property`。
                             */
                            last: { type: 'string' },
                          },
                        },
                      },
                    },
                  },
                },
              },
            },
          },
          loose: { type: 'array', items: { type: 'object' } },
        },
      },
      render: (_args: unknown, value: unknown) => {
        const body = value as {
          volumes?: { no: number; hui: { no: number; title: string; hook: string; chars?: number; sections: { chapter: number; title: string; chars: number; hook?: string }[] }[] }[]
          loose?: { chapter: number; chars: number }[]
        }
        const lines: string[] = []
        for (const vol of body.volumes ?? []) {
          lines.push(`第${vol.no}卷`)
          for (const hui of vol.hui) {
            const title = hui.title === '' ? '（回目待拟）' : hui.title
            const total = hui.sections.reduce((sum, s) => sum + s.chars, 0)
            lines.push(`  第${hui.no}回 ${title}｜${hui.sections.length} 节 / ${total} 字`)
            for (const sec of hui.sections) {
              const t = sec.title === '' ? '' : `「${sec.title}」`
              lines.push(`    · 节${sec.chapter} ${t}${sec.chars} 字`
                + (sec.hook === undefined || sec.hook === '' ? '' : `｜扣子：${sec.hook}`))
              const last = (sec as { last?: string }).last ?? ''
              if (last !== '') lines.push(`      末：…${last}`)
            }
            if (hui.hook !== '') lines.push(`    回末扣子：${hui.hook}`)
          }
        }
        const loose = body.loose ?? []
        if (loose.length > 0) {
          lines.push('')
          lines.push(`还没归到回里的：${loose.map(row => `节${row.chapter}（${row.chars} 字）`).join('、')}`)
        }
        if (lines.length === 0) return [{ type: 'text', text: '这本书还没有任何正文，也没有结构。' }]
        return [{ type: 'text', text: lines.join('\n') }]
      },
    },
    async execute(args: unknown): Promise<unknown> {
      const novel = String((args as { novel?: unknown })?.novel ?? '').trim()
      if (novel === '') throw new Error('novel 必须给')
      const pg = needPg('看不了结构')

      const rows = await pg.query(
        `select p.chapter,
                count(*) as paras,
                sum(length(p.text)) as chars,
                m.volume_no, m.hui_no, m.jie_no, m.hui_title, m.jie_title, m.hook
           from paragraph p
           left join chapter_meta m on m.novel_id = p.novel_id and m.chapter = p.chapter
          where p.novel_id = $1
          group by p.chapter, m.volume_no, m.hui_no, m.jie_no, m.hui_title, m.jie_title, m.hook
          order by p.chapter`, [novel])

      /**
       * **每一节的末段。**
       *
       * 她昨天那句「不能上来就写第三天，要从上一次的余波接上」说到了要害：
       * 接不住，是因为她**看不见上一节最后一个字**。结构表里只有字数，
       * 没有"上次停在哪儿"。这一栏就是把那个字给她。
       */
      const tails = await pg.query(
        `select distinct on (chapter) chapter, text
           from paragraph
          where novel_id = $1
          order by chapter, seq desc`, [novel])
      const tailOf = new Map<number, string>()
      for (const row of tails) {
        const text = String(row.text ?? '').replace(/\s+/g, ' ').trim()
        tailOf.set(Number(row.chapter), text.length > 60 ? `${text.slice(0, 60)}…` : text)
      }

      const volumes = new Map<number, Map<number, { title: string; hook: string; sections: unknown[] }>>()
      const loose: { chapter: number; chars: number }[] = []
      for (const row of rows) {
        const chapter = Number(row.chapter)
        const chars = Number(row.chars ?? 0)
        const huiNo = row.hui_no === null || row.hui_no === undefined ? null : Number(row.hui_no)
        if (huiNo === null) { loose.push({ chapter, chars }); continue }
        const volNo = row.volume_no === null || row.volume_no === undefined ? 1 : Number(row.volume_no)
        if (!volumes.has(volNo)) volumes.set(volNo, new Map())
        const book = volumes.get(volNo) as Map<number, { title: string; hook: string; sections: unknown[] }>
        if (!book.has(huiNo)) book.set(huiNo, { title: String(row.hui_title ?? ''), hook: String(row.hook ?? ''), sections: [] })
        const hui = book.get(huiNo) as { title: string; hook: string; sections: unknown[] }
        hui.sections.push({
          chapter,
          title: String(row.jie_title ?? ''),
          chars,
          hook: String(row.hook ?? ''),
          last: tailOf.get(chapter) ?? '',
        })
      }

      const out = [...volumes.entries()].sort((a, b) => a[0] - b[0]).map(([no, book]) => ({
        no,
        hui: [...book.entries()].sort((a, b) => a[0] - b[0]).map(([huiNo, hui]) => ({
          no: huiNo,
          title: hui.title,
          hook: hui.hook,
          sections: hui.sections,
        })),
      }))
      return { ok: true, volumes: out, loose }
    },
  })

  /**
   * **改一条设定之前，先看它在这一节里出现过几回。**
   *
   * 这是影视工业"元素级 breakdown"在小说里的对应物：
   * 作者说"萧定邦不叫掌柜了"，平台一次查询就能列出全部引用点，
   * 而不是让他从头读一遍四节。没有这个，"一致性"只能靠通读。
   */
  ctx.tools.register({
    name: 'entity_trace',
    description: '查一个人/物/地名在正文里出现过的每一处（第几节第几段，带原文）。'
      + '**要改设定、要改称呼、要确认某件事写过没有——先查这个。**',
    parameters: {
      novel: { type: 'string', required: true, description: '作品 id。' },
      entity: { type: 'string', required: true, description: '实体名，例如「萧定邦」「算盘」。' },
    },
    output: {
      schema: {
        type: 'object', additionalProperties: false, required: ['ok', 'hits', 'known'],
        properties: {
          ok: { type: 'boolean' },
          /** 这个名字有没有被登记成实体。false 时 hits 一定是空的，原因是"没登记"，不是"没出现"。 */
          known: { type: 'boolean' },
          /**
           * **索引查不到时，正文里现搜到几处。**
           *
           * 踩过（2026-12-05）：她查「铃」，登记后再说"登记过，但正文里确实一处都没出现"——
           * 而第 12 节明明有 7 处。根因是 `mention` 索引没随登记重建：
           * `entitiesOf` 一旦发现 `entity` 表有行就只用那张表，可 `mention` 里还没有它。
           * 于是"索引里没有"被说成了"正文里没有"。
           *
           * 假否定比空白更坏：她以为自己查过了，就敢往下写。
           */
          scanned: { type: 'number' },
          hits: {
            type: 'array',
            items: {
              type: 'object', additionalProperties: false,
              required: ['chapter', 'seq', 'alias', 'text'],
              properties: {
                chapter: { type: 'number' }, seq: { type: 'number' },
                alias: { type: 'string' }, text: { type: 'string' },
                /**
                 * **同一段里提到几次。** 声明它，否则整条结果被判非法。
                 *
                 * 踩过（2026-12-05 18:2x）：我在 `mentionsOf` 里加了 `hits` 字段
                 * （为了修"同一段两个别名各算一次"），**忘了在这里声明**。
                 * 而这一层是 `additionalProperties: false` ——
                 * 于是她拿到的是 `value.hits[0].hits is not a declared property`，
                 * 整条结果作废，一条都看不到。
                 *
                 * 同一个错今天上午刚在 `promise_list` 的 `span` 上犯过一次。
                 * **改数据结构必须同步改 schema**，这一条写在这里当钉子。
                 */
                hits: { type: 'number' },
              },
            },
          },
        },
      },
      render: (_args: unknown, value: unknown) => {
        const body = value as {
          known?: boolean
          scanned?: number
          hits?: { chapter: number; seq: number; alias: string; text: string }[]
        }
        const hits = body.hits ?? []
        if (hits.length === 0) {
          const scanned = Number(body.scanned ?? 0)
          /**
           * **四种空，不能说成一句。**
           *
           * 踩过：她查"算盘"，工具答"正文里没有"，而第 3 节第 15 段明明写着
           * "他把算盘拉过来"。她只能拿 chapter_read 复核，才发现索引只认登记过的实体。
           *
           * 又踩过（2026-12-05）：查「铃」，登记完再查，答"登记过，但正文里确实一处都没出现"——
           * 正文里有 7 处，只是 `mention` 没重建。**她差点把胡女的小铃写成二飘给的。**
           *
           * 所以只要索引是空的，就现查一遍正文（`scanned` 是那个数），
           * 再把四种情况分开说：
           *   没登记 + 正文有 / 没登记 + 正文无 / 登记了 + 索引过期 / 登记了 + 真没有
           */
          if (body.known === false) {
            return [{
              type: 'text',
              text: scanned > 0
                ? `这个名字还没登记成实体，索引里没有它——但正文里现搜到 ${String(scanned)} 段。`
                  + '先用 setting_write / workshop_write 登记，再跑一次 chapter_sync 建索引。'
                : '这个名字还没登记成实体，索引里没有它；正文里现搜也没搜到。'
                  + '两种可能：它真没写过，或者写的是别的叫法。',
            }]
          }
          return [{
            type: 'text',
            text: scanned > 0
              ? `**索引里没有这个名字，但正文里现搜到 ${String(scanned)} 段。**`
                + '这说明引用索引过期了（登记了实体，但 `mention` 没跟着重建）——'
                + '**不是正文里没写**。跑一次 chapter_sync 就补上；眼下先用 chapter_read 或下面这次现搜的结果。'
              : '登记过，正文里现搜也确实一处都没有。',
          }]
        }
        const lines = hits.map(h => `  节${h.chapter} 段${h.seq}（${h.alias}）：${h.text}`)
        return [{ type: 'text', text: `共 ${hits.length} 处：\n${lines.join('\n')}` }]
      },
    },
    async execute(args: unknown): Promise<unknown> {
      const input = (args ?? {}) as Record<string, unknown>
      const novel = String(input.novel ?? '').trim()
      const entity = String(input.entity ?? '').trim()
      if (novel === '' || entity === '') throw new Error('novel 与 entity 都必须给')
      const pg = needPg('查不了引用')
      const hits = await mentionsOf(pg, novel, entity)
      const known = await isEntityKnown(pg, novel, entity)
      /**
       * 索引空的时候，**现搜一遍正文**再说话。
       *
       * 只在索引空时才跑：索引有效时它只是多一次全表 LIKE，没必要。
       * 这一次查询的意义不是"补全结果"，是**让"索引过期"能被说出来**——
       * 否则她看到的就是"正文里一处都没出现"，而那是假话。
       */
      let scanned = 0
      if (hits.length === 0) {
        const rows = await pg.query(
          'select count(*) as n from paragraph where novel_id = $1 and text like $2',
          [novel, `%${entity}%`]).catch(() => [] as readonly Record<string, unknown>[])
        scanned = Number(rows[0]?.n ?? 0)
      }
      return { ok: true, hits, known, scanned }
    },
  })

  /**
   * **给她一支能填变量表的笔。**
   *
   * 2026-12-03。老板说第三节"一笔烂账说都说不明白"。
   * 根子不在文笔，在于她写的时候手里没有一张账——
   * 三张纸各几坛、册上记了几笔、差在哪一栏，全靠现编。
   * 我建了那张表（`scenario_var`），但当时她只能读、不能写，
   * 填出来的数只活在对话里，下一轮就忘。
   *
   * 现在她能自己写：按 scenario + 变量名（或序号）把值落进去。
   * **写不下的就写"待查"，不要编**——表里那条"一坛多少钱"就是例子：
   * 单价查不到，她改成"这一节只出现坛数、不出现钱数"，这才是对的填法。
   */
  ctx.tools.register({
    name: 'scenario_write',
    description: '给某一场戏的变量表填值：哪一项、定成什么、出处、以及是"有数"还是"待查"。'
      + '**查不到的写待查，不要编。**',
    parameters: {
      novel: { type: 'string', required: true, description: '作品 id（现在只用于日志，变量表按场景共用）。' },
      scenario: { type: 'string', required: true, description: '场景 key 或标题关键词，例如「酒肆对账」。' },
      name: { type: 'string', required: true, description: '变量名，照表里的名字写，例如「差在哪一栏」。' },
      value: { type: 'string', required: true, description: '定成的值。**写不下的就写"待查"两个字，别编。**' },
      source: { type: 'string', description: '出处。没有就空着。' },
      status: { type: 'string', description: '有数 / 待查 / 待定。默认有数。' },
    },
    output: {
      schema: {
        type: 'object', additionalProperties: false, required: ['ok', 'detail'],
        properties: { ok: { type: 'boolean' }, detail: { type: 'string' } },
      },
      render: (_a: unknown, v: unknown) => {
        const b = v as { detail?: string }
        return [{ type: 'text', text: b.detail ?? '记下了。' }]
      },
    },
    async execute(args: unknown): Promise<unknown> {
      const input = (args ?? {}) as Record<string, unknown>
      const scenario = String(input.scenario ?? '').trim()
      const name = String(input.name ?? '').trim()
      const value = String(input.value ?? '').trim()
      if (scenario === '' || name === '' || value === '') throw new Error('scenario / name / value 都必须给')
      const pg = needPg('填不了变量')

      const scens = await pg.query(
        `select key, title from scenario
          where key = $1 or title like $2 or aliases::text like $2
          order by updated_at desc limit 1`, [scenario, `%${scenario}%`])
      const key = String(scens[0]?.key ?? '')
      if (key === '') throw new Error(`找不到场景「${scenario}」。先看看 scenario 通道里有哪些。`)

      const rows = await pg.query(
        'select id, name from scenario_var where scenario_key = $1 and name = $2', [key, name])
      const id = String(rows[0]?.id ?? '')
      if (id === '') {
        const names = await pg.query(
          'select name from scenario_var where scenario_key = $1 order by layer, ord', [key])
        throw new Error(`这一场没有叫「${name}」的变量。现有：${[...names].map(r => String(r.name)).join('、')}`)
      }

      const status = ['有数', '待查', '待定'].includes(String(input.status ?? ''))
        ? String(input.status) : '有数'
      await pg.query(
        `update scenario_var set value = $2, source = $3, status = $4,
                updated_at = (extract(epoch from now())*1000)::bigint
          where id = $1`,
        [id, value, String(input.source ?? '').trim(), status])
      return { ok: true, detail: `已填：${name} = ${value}（${status}）` }
    },
  })

  /**
   * **给她一支能写回目的笔。**
   *
   * 只改归属和标题，不碰正文；`chapter` 是正文里已有的那一节。
   * 只传一部分参数就是"只改这一部分"——她可以先把两节归到第一回，
   * 回目留空，等这一回写完再拟。
   */
  ctx.tools.register({
    name: 'structure_write',
    description: '把某一节归到某一卷/某一回，或者记下回目、节题、扣子。'
      + '**只动结构，不动正文**：这一节的字一个都不会变。'
      + '回目可以先空着（等你把这一回写完再拟）。',
    parameters: {
      novel: { type: 'string', required: true, description: '作品 id。' },
      chapter: { type: 'number', required: true, description: '哪一节（正文里已有的章号）。' },
      volume_no: { type: 'number', description: '第几卷。不传就沿用原来的。' },
      hui_no: { type: 'number', description: '第几回。传 0 表示"从回里拿出来"，放回未归。' },
      jie_no: { type: 'number', description: '这一回里的第几节。不传就沿用。' },
      hui_title: { type: 'string', description: '回目。对仗的两句或一句都行；没想好就不传。' },
      jie_title: { type: 'string', description: '节题。' },
      hook: { type: 'string', description: '这一节末尾留下的扣子（一句话）。' },
    },
    output: {
      schema: {
        type: 'object', additionalProperties: false, required: ['ok', 'detail'],
        properties: { ok: { type: 'boolean' }, detail: { type: 'string' } },
      },
      render: (_args: unknown, value: unknown) => {
        const body = value as { detail?: string }
        return [{ type: 'text', text: body.detail ?? '已记下。' }]
      },
    },
    async execute(args: unknown): Promise<unknown> {
      const input = (args ?? {}) as Record<string, unknown>
      const novel = String(input.novel ?? '').trim()
      const chapter = Number(input.chapter)
      if (novel === '' || !Number.isInteger(chapter) || chapter < 1) throw new Error('novel 与 chapter 都必须给')
      const pg = needPg('记不了结构')

      const exists = await pg.query(
        'select 1 from paragraph where novel_id = $1 and chapter = $2 limit 1', [novel, chapter])
      if (exists.length === 0) throw new Error(`第 ${chapter} 节还没有正文。先让它落盘，再排进回里。`)

      const huiArg = intOrNull(input.hui_no)
      const volArg = intOrNull(input.volume_no)
      const jieArg = intOrNull(input.jie_no)

      /** 取旧行，只覆盖传了的字段——"没说"不等于"清空"。 */
      const prior = await pg.query(
        `select volume_no, hui_no, jie_no, hui_title, jie_title, hook
           from chapter_meta where novel_id = $1 and chapter = $2`, [novel, chapter])
      const old = (prior[0] ?? {}) as Record<string, unknown>

      const volume = volArg ?? (old.volume_no === undefined || old.volume_no === null ? 1 : Number(old.volume_no))
      const hui = huiArg === null ? (old.hui_no === undefined || old.hui_no === null ? null : Number(old.hui_no)) : (huiArg === 0 ? null : huiArg)
      const jie = jieArg ?? (old.jie_no === undefined || old.jie_no === null ? null : Number(old.jie_no))
      const huiTitle = input.hui_title === undefined ? String(old.hui_title ?? '') : String(input.hui_title ?? '').trim()
      const jieTitle = input.jie_title === undefined ? String(old.jie_title ?? '') : String(input.jie_title ?? '').trim()
      const hook = input.hook === undefined ? String(old.hook ?? '') : String(input.hook ?? '').trim()

      await pg.query(
        `insert into chapter_meta (novel_id, chapter, volume_no, hui_no, jie_no, hui_title, jie_title, hook, updated_at)
         values ($1,$2,$3,$4,$5,$6,$7,$8,$9)
         on conflict (novel_id, chapter) do update set
           volume_no = excluded.volume_no,
           hui_no = excluded.hui_no,
           jie_no = excluded.jie_no,
           hui_title = excluded.hui_title,
           jie_title = excluded.jie_title,
           hook = excluded.hook,
           updated_at = excluded.updated_at`,
        [novel, chapter, volume, hui, jie, huiTitle, jieTitle, hook, Date.now()])

      /**
       * **回名是「回」的属性，不是「节」的属性。改一次，整回都得改。**
       *
       * 踩过（2026-12-05）：他把第 3 回的回名从「纸上无名空作客，灯前有约各成双」
       * 改成「帐上三数无一准，门前一问总无凭」，目录看着是对的，正文里对不上。
       * 查库：chapter 9 还是旧名，chapter 10–16 是新名——同一回两个名字。
       * 原因就是上面那条 insert 只写 `chapter = $2` 那一行。
       * 第 1 回更早就有这个问题：chapter 1、3 有回名，2、4 是空串。
       *
       * 为什么在写入层同步，而不是让调用方挨个节去改：调用方是 LLM，
       * 她说"改第 3 回的名字"，意思就是整回；要她记住"还得再改 7 次"，
       * 那是把平台该做的事推给她——而且她一定会漏。
       *
       * 只在**显式传了 hui_title** 时同步（`undefined` 是"没改"，不能当成"清空"）。
       */
      if (input.hui_title !== undefined && hui !== null) {
        await pg.query(
          `update chapter_meta set hui_title = $3, updated_at = $4
            where novel_id = $1 and hui_no = $2 and hui_title <> $3`,
          [novel, hui, huiTitle, Date.now()])
      }

      const where = hui === null
        ? '未归回'
        : `第${volume}卷第${hui}回${jie === null ? '' : `第${jie}节`}${huiTitle === '' ? '（回目待拟）' : `「${huiTitle}」`}`
      return { ok: true, detail: `第 ${chapter} 节 → ${where}。正文一个字没动。` }
    },
  })
}
