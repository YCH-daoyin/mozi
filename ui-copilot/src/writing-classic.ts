/**
 * **查古籍原文。**
 *
 * 2026-12-03 深夜。她查"天宝十三载六月发生了什么"，用 `web_lookup` 查了六次，
 * 六次全是废结果：
 *   "754年 剑南 南诏 水灾" → **IEEE 754 浮点数**
 *   "旧唐书 玄宗本纪"      → "旧"字的甲骨文释义
 *   "天宝十三载 754 大事"  → 天宝集团电源
 *
 * 于是她说了那句话：「我不会编一个出处。」——那是今晚最对的一句话。
 *
 * 但一条查证的路不能一直是断的。所以把《资治通鉴》搬进本地：
 * 292 卷、63796 段、807 万字，**文言原文与白话译文逐段对照**。
 *
 * 为什么是本地而不是搜索：
 * 1. **准**。搜"李宓"能直接给到卷二百一十七的那一段，附年份行「天宝十三载（甲午、754）」。
 * 2. **能引**。返回里带卷次，她写进正文时可以指到"卷二百一十七"，而不是"我好像在哪读过"。
 * 3. **不依赖外网**。维基文库连不上、ctext 反爬、GitHub 限流，这些都试过了。
 *
 * 三条设计取舍：
 * - **原文与白话成对给**。写小说要的是意思（白话），引给作者看的是原文。
 *   只给一半，她要么看不懂，要么拿白话当史料。
 * - **多词必须同时命中**（AND，不是 OR）。查"李宓 南诏"是要找同时提到两者的段，
 *   不是要找提到任意一个的两百段。
 * - **命中段的前后段一起带上**。史书一段一个事件，但前后往往就是因果；
 *   只给中间一段，她读不出"杨国忠隐其败"是在哪一句之后。
 *
 * @module ui-copilot/writing-classic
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

export interface ClassicDeps {
  readonly pgOf: () => PgChannel | PgMissing
}

interface Hit {
  readonly work: string
  readonly juan: number
  readonly juanTitle: string
  readonly yearTag: string
  readonly seq: number
  readonly kind: string
  readonly text: string
  readonly pair: string
}

/**
 * **书单只有一份。** 描述、报错话术都从这里取。
 *
 * 踩过（2026-12-04）：她拿 `work: 朝野佥载` 查「米 价钱 长安」，
 * 报错却写「《资治通鉴》里没有……」——书名张冠李戴。
 * 修掉写死之后，她立刻又挑出第二条：**说"库里没有"却不报库里有什么**，
 * 读者不知道这个"库"覆盖到哪儿，容易把"没查着"当成"史上没有"。
 *
 * 两处都要用同一份清单，否则下次加书又会漏一处。
 * **加书时只改这里**（`work` 参数说明那段也引用它）。
 */
const CLASSIC_BOOKS: readonly string[] = [
  '资治通鉴', '旧唐书', '新唐书', '通典', '唐会要', '唐六典', '唐律疏议',
  '太平广记', '朝野佥载', '长安志', '长安志图',
]

/** 报错时用来交代覆盖面：「共十一部：甲、乙、丙……」 */
function bookRoll(): string {
  const n = CLASSIC_BOOKS.length
  const cn = ['零', '一', '二', '三', '四', '五', '六', '七', '八', '九', '十',
    '十一', '十二', '十三', '十四', '十五']
  const count = n < cn.length ? cn[n] : String(n)
  return `本库现收共${count}部：${CLASSIC_BOOKS.map(b => `《${b}》`).join('')}`
}

export function registerClassicTools(ctx: { tools: ToolsFace }, deps: ClassicDeps): void {
  const needPg = (what: string): PgChannel => {
    const pg = deps.pgOf()
    if (!pg.ready) throw new Error(`${what}：${pg.why}`)
    return pg
  }

  ctx.tools.register({
    name: 'classic_lookup',
    description: '查古籍原文。库里有十一部，分三类：'
      // ── 史：按年、按人 ──
      + '【史】《资治通鉴》292 卷（编年，按年找事最快）、'
      + '《旧唐书》199 卷（纪传，按人找最全）、'
      + '《新唐书》72 卷（本纪与志，列传缺）；'
      // ── 政书：制度怎么定、官怎么设、法怎么判 ──
      + '【政书】《通典》206 卷（杜佑，制度源流，"这规矩怎么来的"）、'
      + '《唐会要》101 卷（王溥，唐一朝制度事例，"哪年定的、怎么定的"）、'
      + '《唐六典》31 卷（开元官制，某官几品几人、管什么事）、'
      + '《唐律疏议》502 条中的 166 条（律条原文配白话，"犯不犯法、该当何罪"）；'
      // ── 笔记与地理：写小说的人最该翻这一类 ──
      + '【笔记·地理】《太平广记》500 卷（宋初编的唐人小说总集，五百万字级，'
      + '"唐人在市井里怎么说话、怎么过日子、信什么怕什么"，全在这里）、'
      + '《朝野佥载》6 卷（唐·张鷟，同时代人记长安官场与坊间见闻，多是他亲眼见的）、'
      + '《长安志》20 卷（宋·宋敏求，长安城坊布局、街巷寺观方位，"从西市往东走第三条街是什么"）、'
      + '《长安志图》2 卷（附图说，地理条目更简）。'
      + '**查唐代史事、典章、官职、律条，一律用它，不要用 web_lookup。**'
      + '**写具体场景（酒肆、行市、街巷、买卖、斗嘴）先翻「笔记·地理」那一类**——'
      + '唐人自己写的话，比任何解释都好用。'
      + '几个词用空格分开，表示「同时提到这几个词」。',
    parameters: {
      query: { type: 'string', required: true, description: '关键词，空格分隔，例如「李宓 南诏」「杨国忠 隐其败」「太府寺 掌邦国财货」「斗殴 折齿」「酒肆 胡姬」。'
        + '**要查某一年的事，把年号也带上**，例如「天宝十三载 南诏」。'
        + '简体即可，库里已做繁简归一。' },
      work: { type: 'string', description: '限定哪本书：资治通鉴 / 旧唐书 / 新唐书 / 通典 / 唐会要 / 唐六典 / 唐律疏议 / 太平广记 / 朝野佥载 / 长安志 / 长安志图。不传就是全部。'
        + '**找"某年发生什么"用通鉴；找"某人一生"用唐书；找"制度怎么定"用会要、通典；'
        + '找"某官管什么、几品"用六典；找"犯法怎么判"用律疏；'
        + '找"唐人的话、市井故事"用太平广记；找"长安城哪条街"用长安志；找"官场坊间闲话"用朝野佥载。**' },
      juan: { type: 'number', description: '只查某一卷，例如 217。不确定就别传。' },
      limit: { type: 'number', description: '最多给几处，默认 6，最多 15。' },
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
              required: ['work', 'juan', 'yearTag', 'text'],
              properties: {
                work: { type: 'string' },
                juan: { type: 'number' }, juanTitle: { type: 'string' },
                yearTag: { type: 'string' }, seq: { type: 'number' },
                kind: { type: 'string' }, text: { type: 'string' }, pair: { type: 'string' },
              },
            },
          },
        },
      },
      render: (args: unknown, v: unknown) => {
        const body = v as { hits?: Hit[] }
        const hits = body.hits ?? []
        if (hits.length === 0) {
          /**
           * **报错要说清是哪本书、哪个词，不能写死书名。**
           *
           * 踩过（2026-12-04）：她拿 `work: 朝野佥载` 查「米 价钱 长安」，
           * 返回的是「《资治通鉴》里没有同时提到这几个词的段落」——书名张冠李戴。
           * 她当场报了这个毛病，并且靠这句错话先怀疑了一轮"库是不是没有这本书"。
           *
           * 写死书名的代价不是难看：**它让"这本书没查着"看起来像"整个库没查着"**，
           * 于是下一步她会去换词，而该做的是换书。
           */
          const scope = String((args as { work?: unknown } | undefined)?.work ?? '').trim()
          const words = String((args as { query?: unknown } | undefined)?.query ?? '').trim()
          const where = scope === '' ? '库里' : `《${scope}》里`
          const what = words === '' ? '这几个词' : `「${words}」这几个词`
          return [{
            type: 'text',
            text: `${where}没有同时提到${what}的段落。`
              + (scope === ''
                ? `**这不等于"史上没这回事"**——换个说法，或者只查一个词再试。\n　　${bookRoll()}。`
                  + '\n　　（若某个词在全部这些书里都查不到，也可能它本就不是古人用的说法。）'
                : `**这只说明《${scope}》里没有**，不代表别的书没有——去掉 work 再查一次，`
                  + '或者换个说法、只查一个词。\n　　' + bookRoll() + '。'),
          }]
        }
        const lines = hits.map((h, i) => {
          const head = `〔${i + 1}〕${h.work}　卷${h.juan}${h.juanTitle === '' ? '' : `（${h.juanTitle}纪）`}`
            + `${h.yearTag === '' ? '' : `　${h.yearTag}`}　第 ${h.seq} 段`
          const pair = h.pair === ''
            ? ''
            : (h.kind === '原文' ? `\n　　白话：${h.pair}` : `\n　　原文：${h.pair}`)
          return `${head}\n　　${h.kind}：${h.text}${pair}`
        })
        return [{ type: 'text', text: lines.join('\n\n') }]
      },
    },
    async execute(args: unknown): Promise<unknown> {
      const input = (args ?? {}) as Record<string, unknown>
      const query = String(input.query ?? '').trim()
      if (query === '') throw new Error('query 必须给')
      const limit = Number.isInteger(Number(input.limit)) && Number(input.limit) > 0
        ? Math.min(15, Number(input.limit)) : 6
      const juan = Number.isInteger(Number(input.juan)) && Number(input.juan) > 0
        ? Number(input.juan) : null
      const work = String(input.work ?? '').trim()

      const words = query.split(/\s+/).map(w => w.trim()).filter(w => w !== '').slice(0, 5)
      if (words.length === 0) throw new Error('query 里没有可用的词')

      const pg = needPg('查不了古籍')
      /**
       * **多词 AND**：查"李宓 南诏"是要找同时提到两者的段。
       * 用 OR 会带回两百段提到"南诏"的，等于没筛。
       */
      /**
       * **查 `text_s`，不查 `text`。**
       *
       * 踩过（2026-12-04）：库里七本书简繁混杂——旧唐书是简体（"安禄山"），
       * 唐六典/通典/唐会要/新唐书是繁体（"安祿山"）。她说"查安禄山在旧唐书里的记载"，
       * 查到了；说"查两税法"，唐会要里全是"兩稅"，一个字都对不上。
       *
       * 一个词输进去，命中率取决于它恰好跟哪本书的写法一致——这不是检索，
       * 是抽签。所以加一列 `text_s`（t2s 归一，含"㑹→会"这类异体），查询走它。
       * 她照自己的习惯写简体就行，不必知道哪本书是繁体。
       */
      const conds = words.map((_, i) => `(text_s like $${i + 1} or text like $${i + 1})`)
      const params: unknown[] = words.map(w => `%${w}%`)
      let where = conds.join(' and ')
      if (juan !== null) {
        params.push(juan)
        where += ` and juan = $${params.length}`
      }
      if (work !== '') {
        params.push(work)
        where += ` and work = $${params.length}`
      }
      params.push(limit)

      const rows = await pg.query(
        `select work, juan, juan_title, year_tag, seq, kind, text
           from classic
          where ${where}
          order by work, juan, seq
          limit $${params.length}`, params)

      const hits: Hit[] = []
      for (const row of rows) {
        const j = Number(row.juan)
        const s = Number(row.seq)
        /** 相邻那一段就是它的对译（原文/白话成对存）。 */
        const near = await pg.query(
          `select kind, text from classic
            where work = $5 and juan = $1 and seq in ($2, $3)
              and kind <> $4
            order by abs(seq - $2) limit 1`,
          [j, s, s - 1, String(row.kind ?? ''), String(row.work ?? '')]).catch(() => [] as readonly Record<string, unknown>[])
        const pairRaw = String(near[0]?.text ?? '').trim()
        hits.push({
          work: String(row.work ?? ''),
          juan: j,
          juanTitle: String(row.juan_title ?? ''),
          yearTag: String(row.year_tag ?? '').trim(),
          seq: s,
          kind: String(row.kind ?? ''),
          text: String(row.text ?? '').slice(0, 1200),
          pair: pairRaw.slice(0, 1200),
        })
      }
      return { ok: true, hits }
    },
  })
}
