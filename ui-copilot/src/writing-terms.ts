/**
 * **术语一致性。**
 *
 * 2026-12-03。老板问："术语一致性的问题怎么解决？"
 *
 * 这一天里她自己挑出十几个词：算盘、银子、单子、掌柜、东家、柜台、抽屉、打圆场。
 * 每一处都是"这个词在唐代不这么叫"。她靠通读发现的——四节可以，
 * 六十回读不出来。
 *
 * 外面的答案是一致的：**没有哪个写作工具内置了"时代用语校验"**，
 * 因为它们不知道你要写哪个朝代。所以这一层不能靠别人，只能自己攒——
 * 而且不必一开始就攒全，**从踩过的坑里长**：每发现一个，收一条。
 *
 * 两条设计原则：
 *
 * 1. **术语表只记"该用哪个"，不记"哪个更雅"。** 它管一致性，不管文风。
 *    「帐」比「账」更古，这是事实；「柜台」比「柜」更顺口，这是偏好——
 *    后者不该进这张表。
 * 2. **没有出处就标"本回审校"，不要编文献。** 她说过"官秤我没查到"，
 *    那句话是对的：查不到就写查不到，别为了让表看起来完整而造来源。
 *
 * @module ui-copilot/writing-terms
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

export interface TermsDeps {
  readonly pgOf: () => PgChannel | PgMissing
}

export interface TermHit {
  readonly term: string
  readonly banned: string
  readonly chapter: number
  readonly seq: number
  readonly text: string
  readonly note: string
}

export function registerTermTools(ctx: { tools: ToolsFace }, deps: TermsDeps): void {
  const needPg = (what: string): PgChannel => {
    const pg = deps.pgOf()
    if (!pg.ready) throw new Error(`${what}：${pg.why}`)
    return pg
  }

  /**
   * **扫一遍正文，把不该用的词挑出来。**
   *
   * 只做字符串匹配：0 token、可解释、指得到"第几节第几段"。
   * 它不判断"这里该用哪个"（表里写着），也不判断"这处是不是人物嘴里的
   * ——人物可以说「东家」，叙述不行。这个区分留给作者。
   */
  ctx.tools.register({
    name: 'glossary_check',
    description: '按术语表扫一遍正文，列出所有用了禁用写法的地方（第几节第几段，带原文）。'
      + '**改词之前先跑它**，别凭印象以为只有一处。',
    parameters: {
      novel: { type: 'string', required: true, description: '作品 id。' },
    },
    output: {
      schema: {
        type: 'object', additionalProperties: false, required: ['ok', 'hits'],
        properties: {
          ok: { type: 'boolean' },
          hits: {
            type: 'array',
            items: {
              type: 'object', additionalProperties: false,
              required: ['term', 'banned', 'chapter', 'seq', 'text'],
              properties: {
                term: { type: 'string' }, banned: { type: 'string' },
                chapter: { type: 'number' }, seq: { type: 'number' },
                text: { type: 'string' }, note: { type: 'string' },
              },
            },
          },
        },
      },
      render: (_a: unknown, v: unknown) => {
        const body = v as { hits?: TermHit[] }
        const hits = body.hits ?? []
        if (hits.length === 0) return [{ type: 'text', text: '术语表里的禁用写法，正文里一处都没有。' }]
        const byWord = new Map<string, TermHit[]>()
        for (const h of hits) {
          const key = `${h.banned} → ${h.term}`
          const list = byWord.get(key)
          if (list === undefined) byWord.set(key, [h])
          else list.push(h)
        }
        const lines: string[] = []
        for (const [key, list] of byWord) {
          lines.push(`${key}　共 ${list.length} 处`)
          for (const h of list) lines.push(`    节${h.chapter} 段${h.seq}：${h.text}`)
          const note = list[0]?.note ?? ''
          if (note !== '') lines.push(`    理由：${note}`)
        }
        return [{ type: 'text', text: lines.join('\n') }]
      },
    },
    async execute(args: unknown): Promise<unknown> {
      const novel = String((args as { novel?: unknown })?.novel ?? '').trim()
      if (novel === '') throw new Error('novel 必须给')
      const pg = needPg('查不了术语')

      /**
       * **只扫 `anachronism`（时代错误）。**
       *
       * `orthography` 那一类是"写法差异"——字源老，但现代规范另有正字。
       * 比如「账」：唐代确实写「帐」，可现代账表钱货、帐表帷幕，
       * 改成「帐」读者会当错字。**字源老不等于该这么写。**
       * 这类条目留着当反例，不参与扫描。
       */
      const words = await pg.query(
        `select term, banned, note from glossary
          where novel_id = $1 and banned <> $2
            and (kind is null or kind = 'anachronism')`, [novel, ''])
      if (words.length === 0) return { ok: true, hits: [] }

      const paras = await pg.query(
        'select chapter, seq, text from paragraph where novel_id = $1 order by chapter, seq', [novel])
      /**
       * **引号里的话是人物说的，不算叙述违规。**
       *
       * 司墨 2026-12-03 当场指出：报表里「今儿」「两回」「第二回」三条，
       * 全都在引号里——「今儿换那个」「东市的两回」是人物嘴里的词，
       * 而规矩是"今日、今儿只准出现在对话里"。**检查器分不出说话人和叙述者，报了误报。**
       *
       * 现在：把成对引号里的内容抹成等长占位再匹配，位置与长度都不变，
       * 所以报出来的段号和原文仍然对得上。
       */
      const maskQuotes = (text: string): string =>
        text.replace(/“[^”]*”|「[^」]*」|『[^』]*』|"[^"]*"/g, m => '　'.repeat(m.length))
      const hits: TermHit[] = []
      for (const row of paras) {
        const text = String(row.text ?? '')
        const masked = maskQuotes(text)
        for (const w of words) {
          const banned = String(w.banned ?? '')
          for (const one of banned.split(/[,，]/)) {
            const word = one.trim()
            if (word === '' || !masked.includes(word)) continue
            hits.push({
              term: String(w.term ?? ''),
              banned: word,
              chapter: Number(row.chapter),
              seq: Number(row.seq),
              text: text.length > 70 ? `${text.slice(0, 70)}…` : text,
              note: String(w.note ?? ''),
            })
          }
        }
      }
      return { ok: true, hits }
    },
  })

  /**
   * **收一条术语。**
   *
   * 每发现一个就补一条——这张表是这么长的，不是一次写全的。
   * `source` 没把握就写"本回审校"，**不要编出处**。
   */
  ctx.tools.register({
    name: 'glossary_write',
    description: '记一条术语：该用什么、不该用什么、为什么。'
      + '**每发现一个时代用语就补一条**——表是踩出来的，不是一次写全的。',
    parameters: {
      novel: { type: 'string', required: true, description: '作品 id。' },
      term: { type: 'string', required: true, description: '该用的说法。' },
      banned: { type: 'string', description: '不该用的写法，多个用逗号分隔。' },
      note: { type: 'string', description: '为什么。一句说清，不要写长。' },
      source: { type: 'string', description: '出处。没查到就写「本回审校」，不要编。' },
      kind: { type: 'string', description: 'anachronism（时代错误，必须改，默认）或 '
        + 'orthography（只是写法差异，可不动——字源老但现代规范另有正字）。'
        + '**判据：唐代有没有这东西／这词出现没有。** 没有才是 anachronism；'
        + '两千年都有、只是古字不同，那是 orthography，不改。' },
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
      const term = String(input.term ?? '').trim()
      if (novel === '' || term === '') throw new Error('novel 与 term 都必须给')
      const pg = needPg('记不了术语')
      const banned = String(input.banned ?? '').trim()
      const kind = String(input.kind ?? 'anachronism') === 'orthography' ? 'orthography' : 'anachronism'
      const note = String(input.note ?? '').trim()
      const source = String(input.source ?? '').trim()
      await pg.query(
        `insert into glossary (novel_id, term, banned, note, source, created_at, kind)
         values ($1,$2,$3,$4,$5,$6,$7)
         on conflict (novel_id, term) do update set
           banned = excluded.banned, note = excluded.note,
           source = excluded.source, kind = excluded.kind`,
        [novel, term, banned, note, source, Date.now(), kind])
      return {
        ok: true,
        detail: `记下了：用「${term}」${banned === '' ? '' : `，不用「${banned}」`}`
          + `${note === '' ? '' : `（${note}）`}`,
      }
    },
  })

  /**
   * **记一个实体的别名。**
   *
   * 这是"术语一致"的另一半：同一个人有正名、小名、号、官称，
   * 全篇必须是一个正名加若干个固定别名，不能临时换个叫法。
   * 记下来之后，`entity_trace` 才能把这些叫法都算作同一个人。
   */
  ctx.tools.register({
    name: 'entity_write',
    description: '记一个人/地/物的正名与别名（小名、号、官称、别人怎么叫他）。'
      + '记了之后，查引用时这些叫法都算同一个人。',
    parameters: {
      novel: { type: 'string', required: true, description: '作品 id。' },
      name: { type: 'string', required: true, description: '正名——正文里主要用哪一个。' },
      kind: { type: 'string', description: 'person / place / thing / org / term，默认 thing。' },
      aliases: { type: 'string', description: '别名，逗号分隔。' },
      note: { type: 'string', description: '一句说明，比如「小名喜宝」「本名南一瓢」。' },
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
      const name = String(input.name ?? '').trim()
      if (novel === '' || name === '') throw new Error('novel 与 name 都必须给')
      const pg = needPg('记不了实体')
      const kind = String(input.kind ?? 'thing').trim() || 'thing'
      const aliases = String(input.aliases ?? '').trim()
      const note = String(input.note ?? '').trim()
      await pg.query(
        `insert into entity (novel_id, name, kind, aliases, note, updated_at)
         values ($1,$2,$3,$4,$5,$6)
         on conflict (novel_id, name) do update set
           kind = excluded.kind, aliases = excluded.aliases, note = excluded.note, updated_at = excluded.updated_at`,
        [novel, name, kind, aliases, note, Date.now()])
      return {
        ok: true,
        detail: `记下了：${name}${aliases === '' ? '' : `（别名：${aliases}）`}。`,
      }
    },
  })
}
