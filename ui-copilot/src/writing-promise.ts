/**
 * **承诺：埋下的东西，收回来没有。**
 *
 * 2026-12-03。第一回留了四个扣子：北边点兵被一句话压下去、笔写歪了没改、
 * 两只坛子没换回来、"忘了"念到哪一句。四个都悬着，一个没收。
 *
 * 这是长篇最典型的死法：**埋的时候都记得，收的时候全忘了**。
 * 而它恰好是唯一能用断言抓的东西——因为"提出"和"兑现"都是显式动作。
 *
 * 外部依据：NstAgent（清华，2026）把长篇状态拆成"角色快照 + 已发生事件 +
 * **未兑现承诺**"三段，10k 到 100k 字一致性不退化。它把未兑现承诺单列一段，
 * 理由正是：它是唯一"读者会记着、作者会忘"的东西。
 *
 * 三条设计取舍：
 * 1. **提出与兑现分开记**。`promise_write` 记提出，`promise_pay` 记收回。
 *    收回要写在第几节——不写就说不清"到底收了没有"。
 * 2. **超过 N 节没收回就报警**，但**不自动判死**。有些扣子要埋三卷，
 *    那是作者的事；平台只负责让"埋了多久"这个数看得见。
 * 3. **可以放弃**（abandoned），但必须写理由。放弃也是决定，
 *    跟否决提案一样，理由要留着。
 *
 * @module ui-copilot/writing-promise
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

export interface PromiseDeps {
  readonly pgOf: () => PgChannel | PgMissing
}

/** 悬过这么多节还没收，就值得在开写前提一句。 */
const STALE_AFTER_SECTIONS = 3

interface Row {
  readonly id: string
  readonly raised: number
  readonly what: string
  readonly kind: string
  readonly status: string
  readonly paid: number | null
  readonly note: string
}

export function registerPromiseTools(ctx: { tools: ToolsFace }, deps: PromiseDeps): void {
  const needPg = (what: string): PgChannel => {
    const pg = deps.pgOf()
    if (!pg.ready) throw new Error(`${what}：${pg.why}`)
    return pg
  }

  /** 提出一个扣子。 */
  ctx.tools.register({
    name: 'promise_write',
    description: '记一个埋下的扣子：第几节埋的、是什么、属于哪一类（伏笔/悬念/要办的事）。'
      + '**埋完就记**，别等想收的时候再回头找——那时候已经忘了埋在第几节。',
    parameters: {
      novel: { type: 'string', required: true, description: '作品 id。' },
      chapter: { type: 'number', required: true, description: '在第几节埋的。' },
      seq: { type: 'number', description: '在那一节的第几段（可不填）。' },
      what: { type: 'string', required: true, description: '埋了什么，一句话。照你写的原话，不要概括成"伏笔一"。' },
      kind: { type: 'string', description: 'foreshadow（伏笔）/ suspense（悬念）/ obligation（应许，人物答应要办的事）。默认 foreshadow。' },
      note: { type: 'string', description: '打算在哪收、怎么收。想到就先记下来。' },
    },
    output: {
      schema: {
        type: 'object', additionalProperties: false, required: ['ok', 'id', 'detail'],
        properties: { ok: { type: 'boolean' }, id: { type: 'string' }, detail: { type: 'string' } },
      },
      render: (_a: unknown, v: unknown) => {
        const b = v as { detail?: string }
        return [{ type: 'text', text: b.detail ?? '记下了。' }]
      },
    },
    async execute(args: unknown): Promise<unknown> {
      const input = (args ?? {}) as Record<string, unknown>
      const novel = String(input.novel ?? '').trim()
      const chapter = Number(input.chapter)
      const what = String(input.what ?? '').trim()
      if (novel === '' || !Number.isInteger(chapter) || chapter < 1 || what === '') {
        throw new Error('novel / chapter / what 都必须给')
      }
      const pg = needPg('记不了扣子')
      const { randomUUID } = await import('node:crypto')
      const id = `pr|${novel}|${randomUUID().slice(0, 8)}`
      const kind = ['foreshadow', 'suspense', 'obligation'].includes(String(input.kind ?? ''))
        ? String(input.kind) : 'foreshadow'
      const seqRaw = input.seq === undefined || input.seq === null || input.seq === '' ? null : Number(input.seq)
      await pg.query(
        `insert into promise (novel_id, id, raised_chapter, raised_seq, what, kind, status, note, created_at)
         values ($1,$2,$3,$4,$5,$6,'open',$7,$8)`,
        [novel, id, chapter, Number.isInteger(seqRaw) ? seqRaw : null, what, kind,
          String(input.note ?? '').trim(), Date.now()])
      return { ok: true, id, detail: `记下了：节${chapter} 埋「${what}」。收的时候用 promise_pay 标在第几节。` }
    },
  })

  /** 收回 / 放弃一个扣子。 */
  ctx.tools.register({
    name: 'promise_pay',
    description: '一个扣子收了，或者决定不要了。收回要写在第几节；放弃要写理由。',
    parameters: {
      novel: { type: 'string', required: true, description: '作品 id。' },
      id: { type: 'string', required: true, description: 'promise_write 返回的 id。' },
      paid_chapter: { type: 'number', description: '在第几节收的。' },
      note: { type: 'string', description: '怎么收的；或是放弃的理由。' },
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
      const novel = String(input.novel ?? '').trim()
      const id = String(input.id ?? '').trim()
      if (novel === '' || id === '') throw new Error('novel 与 id 都必须给')
      const pg = needPg('记不了')
      const rows = await pg.query(
        'select id, raised_chapter, what from promise where novel_id = $1 and id = $2', [novel, id])
      const row = rows[0]
      if (row === undefined) throw new Error(`找不到这个扣子：${id}`)

      const paidRaw = input.paid_chapter === undefined || input.paid_chapter === null || input.paid_chapter === ''
        ? null : Number(input.paid_chapter)
      const note = String(input.note ?? '').trim()
      if (paidRaw === null) {
        /** 不给章号 = 放弃，必须写理由（跟否决提案同一条规矩）。 */
        if (note === '') throw new Error('不给 paid_chapter 就是「放弃」，放弃要写理由——否则将来没人知道为什么丢下它')
        await pg.query(
          `update promise set status='abandoned', note = case when note = '' then $3 else note || '；' || $3 end
            where novel_id = $1 and id = $2`, [novel, id, note])
        return { ok: true, detail: `放弃了：「${String(row.what ?? '')}」。理由：${note}` }
      }
      await pg.query(
        `update promise set status='paid', paid_chapter=$3, stale=false,
                note = case when $4 = '' then note else (case when note = '' then $4 else note || '；' || $4 end) end
          where novel_id = $1 and id = $2`, [novel, id, paidRaw, note])
      return { ok: true, detail: `收了：「${String(row.what ?? '')}」，在第 ${paidRaw} 节。` }
    },
  })

  /**
   * **看还有哪些扣子悬着，悬了多久。**
   *
   * `overdue` 是"悬过 N 节"的——它不是判决，是让那个数看得见。
   * 有些扣子本来就要埋三卷，作者看见"已悬 28 节"会自己判断。
   */
  ctx.tools.register({
    name: 'promise_list',
    description: '列出所有还没收的扣子，按埋下的先后，标出已悬几节。**开写前看一眼**——哪些该收了。',
    parameters: {
      novel: { type: 'string', required: true, description: '作品 id。' },
      include_paid: { type: 'boolean', description: '连收了的也列出来（默认只看没收的）。' },
    },
    output: {
      schema: {
        type: 'object', additionalProperties: false, required: ['ok', 'rows'],
        properties: {
          ok: { type: 'boolean' },
          rows: {
            type: 'array',
            items: {
              type: 'object', additionalProperties: false,
              required: ['id', 'raised', 'what', 'status'],
              properties: {
                id: { type: 'string' }, raised: { type: 'number' },
                what: { type: 'string' }, kind: { type: 'string' },
                status: { type: 'string' }, paid: { type: 'number' },
                note: { type: 'string' }, overdue: { type: 'boolean' },
                /**
                 * **`span` 必须在这里声明。**
                 *
                 * 踩过（2026-12-05）：`execute` 和 `render` 都在用 `span`（"已悬几节"），
                 * 只有 schema 忘了写。而这一层是 `additionalProperties: false`，
                 * 于是整条返回被拒，她看到的是：
                 *   `tool promise_list returned invalid output:
                 *    value.rows[0].span is not a declared property`
                 *
                 * 她说"悬着的扣子我只能自己数，大概十四条"——**工具废了，她只能人肉数**。
                 * 这种错最阴：函数跑对了、数据也在、渲染也写好了，只差一行声明。
                 */
                span: { type: 'number' },
              },
            },
          },
        },
      },
      render: (_a: unknown, v: unknown) => {
        const body = v as { rows?: (Row & { overdue?: boolean; span?: number })[] }
        const rows = body.rows ?? []
        if (rows.length === 0) return [{ type: 'text', text: '没有悬着的扣子。' }]
        const lines = rows.map(r => {
          const span = (r as { span?: number }).span
          const tail = r.status === 'paid' ? `　已收于节${String(r.paid)}`
            : (r.overdue === true ? `　⚠ 已悬 ${String(span)} 节` : `　悬 ${String(span)} 节`)
          return `  节${r.raised}｜${r.what}${tail}${r.note === '' ? '' : `\n      ${r.note}`}`
        })
        return [{ type: 'text', text: lines.join('\n') }]
      },
    },
    async execute(args: unknown): Promise<unknown> {
      const input = (args ?? {}) as Record<string, unknown>
      const novel = String(input.novel ?? '').trim()
      if (novel === '') throw new Error('novel 必须给')
      const pg = needPg('看不了扣子')
      const includePaid = input.include_paid === true

      const lastRow = await pg.query(
        'select max(chapter) as m from paragraph where novel_id = $1', [novel])
      const lastChapter = Number(lastRow[0]?.m ?? 0)

      const rows = await pg.query(
        `select id, raised_chapter, what, kind, status, paid_chapter, note
           from promise where novel_id = $1
            and ($2::boolean or status = 'open')
          order by raised_chapter, created_at`, [novel, includePaid])

      const out = [...rows].map(row => {
        const raised = Number(row.raised_chapter)
        const status = String(row.status ?? 'open')
        const span = (status === 'paid' ? Number(row.paid_chapter ?? lastChapter) : lastChapter) - raised
        return {
          id: String(row.id ?? ''),
          raised,
          what: String(row.what ?? ''),
          kind: String(row.kind ?? ''),
          status,
          paid: Number(row.paid_chapter ?? 0),
          note: String(row.note ?? ''),
          overdue: status === 'open' && span >= STALE_AFTER_SECTIONS,
          span,
        }
      })
      return { ok: true, rows: out }
    },
  })
}
