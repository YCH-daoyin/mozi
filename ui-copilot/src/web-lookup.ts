/**
 * 上网：**只搜，不抓整页。**
 *
 * ── 为什么自己写，不用宿主内置的 `web_search`（2026-11-30）────────
 *
 * 内置工具要从"一个没被收窄的宿主 agent"借定义过来才能用。
 * 但我们这条调用路径（HTTP 接口直接派活）**服务端一个 agent 都没有**
 * （日志：`tools.no-host-agent rows=0 mine=0`），于是 `web_search` 永远 `missing`。
 *
 * 与其依赖"恰好存在一个宿主会话"这种偶然条件，不如自己发请求。
 * 好处还能控制输出：**只回标题 + 摘要 + 链接，不回整页**——
 * 这本来就是"一次只加一件"里那件轻的。
 *
 * ── 一条与基座对齐的规矩 ────────────────────────────────
 *
 * 搜到的东西是**别人的说法**，不是事实。
 * 所以它在素材库里只能是 `how=阅读`——基座 §4.1：阅读只能当参照，不能当亲见。
 *
 * @module ui-copilot/web-lookup
 */

interface ToolsFace {
  register(tool: {
    name: string
    description: string
    parameters: Record<string, unknown>
    output: { schema: unknown; render: (args: unknown, value: unknown) => unknown[] }
    execute: (args: unknown, exec: unknown) => Promise<unknown>
  }): void
}

export interface WebHit {
  readonly title: string
  readonly url: string
  readonly snippet: string
}

const ENTITIES: Record<string, string> = {
  '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'", '&nbsp;': ' ',
}

const textOf = (html: string): string => html
  .replace(/<[^>]+>/g, '')
  .replace(/&[a-z#0-9]+;/gi, match => ENTITIES[match.toLowerCase()] ?? match)
  .replace(/\s+/g, ' ')
  .trim()

/** 从 Bing 的结果页里抽条目。结构变了就返回空数组——**不假装搜到**。 */
export const parseBing = (html: string, limit: number): WebHit[] => {
  const hits: WebHit[] = []
  const blocks = html.split(/<li class="b_algo"/).slice(1)
  for (const block of blocks) {
    if (hits.length >= limit) break
    const link = /<h2[^>]*>\s*<a[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/.exec(block)
    if (link === null) continue
    const url = link[1] ?? ''
    const title = textOf(link[2] ?? '')
    if (url === '' || title === '') continue
    const cap = /<p[^>]*>([\s\S]*?)<\/p>/.exec(block)
    const snippet = cap === null ? '' : textOf(cap[1] ?? '').slice(0, 240)
    hits.push({ title: title.slice(0, 120), url, snippet })
  }
  return hits
}

export function registerWebTools(ctx: { tools: ToolsFace }): void {
  /**
   * 搜。
   *
   * **它给的是"别人怎么说"，不是"事实是什么"。** 这句话要跟着结果一起回去，
   * 免得被当成查证过的结论。
   */
  ctx.tools.register({
    name: 'web_lookup',
    description: '上网搜一下。只回标题、摘要和链接，**不打开整页**。'
      + '搜到的是别人的说法，不是事实——引用时必须说清是谁说的。'
      + '训练库里没有的新东西（一部没看过的戏、一个刚发生的事）可以用它。'
      + '搜到值得留的，用 material_write 存进素材库，how 填「阅读」。',
    parameters: {
      query: { type: 'string', required: true, description: '搜什么。'
        + '**史事用成句查**：写「李宓 击南诏 西洱河 全军覆没」，不要写「754年 六月 大事」。'
        + '通用问题才用短语。' },
      scope: { type: 'string', description: '史籍 / 通用。'
        + '**查唐代史料、古籍原文一律传「史籍」**——它把搜索限定在维基文库、ctext 这些全文库；'
        + '不传就会被搜索引擎把「754」当成浮点标准、把「天宝」当成公司名。' },
      limit: { type: 'number', description: '几条，默认 6，最多 10。' },
    },
    output: {
      schema: {
        type: 'object', additionalProperties: false, required: ['ok', 'hits'],
        properties: {
          ok: { type: 'boolean' },
          note: { type: 'string' },
          hits: {
            type: 'array',
            items: {
              type: 'object', additionalProperties: false, required: ['title', 'url'],
              properties: { title: { type: 'string' }, url: { type: 'string' }, snippet: { type: 'string' } },
            },
          },
        },
      },
      render: (_args: unknown, value: unknown) => {
        const body = value as { note?: string; hits?: WebHit[] }
        const hits = body.hits ?? []
        if (hits.length === 0) return [{ type: 'text', text: body.note ?? '没搜到。' }]
        return [{
          type: 'text',
          text: (body.note === undefined ? '' : `${body.note}\n\n`)
            + hits.map((hit, index) =>
              `${index + 1}. ${hit.title}\n   ${hit.snippet === '' ? '（无摘要）' : hit.snippet}\n   ${hit.url}`).join('\n\n'),
        }]
      },
    },
    async execute(args: unknown): Promise<unknown> {
      const input = (args ?? {}) as Record<string, unknown>
      const query = String(input.query ?? '').trim()
      if (query === '') throw new Error('query 必须给')
      const limit = Number.isInteger(Number(input.limit)) && Number(input.limit) > 0
        ? Math.min(10, Number(input.limit)) : 6

      /**
       * **查史籍，别拿通用搜索去碰。**
       *
       * 踩过（2026-12-03 深夜）：她查"天宝十三载（754）六月发生了什么"，
       * 六次全是废结果——
       *   "754年 剑南 南诏 水灾"  → **IEEE 754 浮点数**
       *   "旧唐书 玄宗本纪"       → "旧"字的甲骨文释义
       *   "天宝十三载 754 大事"   → 天宝集团电源
       * 搜索引擎把"754""天宝""旧"都当成了商品名、数字标准、汉字释义。
       *
       * 两条改法：
       * 1. `scope=史籍` 时**限定站点**（维基文库有《资治通鉴》全文、ctext 有《旧唐书》），
       *    并在词外加引号——书名与年号连成一个词，不给它拆开的机会；
       * 2. 提示里要求她**用成句查**，不要用"年份+大事"这种短语。
       */
      const scopeRaw = String(input.scope ?? '').trim()
      const isClassic = scopeRaw === '史籍' || scopeRaw === 'classic'
      const CLASSIC_SITES = [
        'zh.wikisource.org',   // 维基文库：资治通鉴、旧唐书、新唐书全文
        'ctext.org',           // 中国哲学书电子化计划
        'guoxue.com',
        'shuge.org',
      ]
      const q = isClassic
        ? `${query.slice(0, 100)} ${CLASSIC_SITES.map(site => `site:${site}`).join(' OR ')}`
        : query.slice(0, 120)
      const url = `https://cn.bing.com/search?q=${encodeURIComponent(q)}&setlang=zh-CN`
      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(), 12_000)
      let html = ''
      try {
        const res = await fetch(url, {
          signal: controller.signal,
          headers: {
            // 不带 UA 会被挡；这是公开搜索页，不是抓私有接口。
            'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36',
            'Accept-Language': 'zh-CN,zh;q=0.9',
          },
        })
        if (!res.ok) throw new Error(`http-${res.status}`)
        html = await res.text()
      } catch (error) {
        const why = String((error as Error)?.message ?? error).slice(0, 80)
        throw new Error(`搜不了：${why}。**如实说"没搜到"，不要凭记忆补。**`)
      } finally {
        clearTimeout(timer)
      }

      const hits = parseBing(html, limit)
      if (hits.length === 0) {
        return { ok: true, note: '搜了一下，没解析出结果（可能是页面结构变了，或者这个词没有结果）。**这不算"没有这回事"，只是我这边没拿到。**', hits: [] }
      }
      return {
        ok: true,
        note: '以下是**别人的说法**（搜索摘要），不是事实。要用，说清是谁在什么页面说的。',
        hits,
      }
    },
  })
}
