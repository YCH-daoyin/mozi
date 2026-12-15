/**
 * 素材库：采风见闻、别人的原话、一个画面、不知道用在哪的细节。
 *
 * 基座 §4.1 定的三条边界，这里是它们的代码形态：
 *
 * 1. **原文是唯一权威字段，不可编辑、不可覆盖。**
 *    （Seneca《书信》84：转化可以，但来源必须仍可辨认。）
 *    所以这个模块**没有**改 `raw` 的接口，一条都没有。
 *
 * 2. **润色只是"一种读法"，不参与筛选。**
 *    判据不是"改得好不好"——那会逆向筛选，方言、口语跳跃、语法不通但特别对的原话
 *    全被刷掉；而模型最擅长改的恰恰是"规范化、四平八稳"。
 *    所以润色在**收录之后**生成，且必须标出是模型写的。
 *
 * 3. **丢了原子事实要标出来。**
 *    `lossy` 是机械检查：原文里的数字、引语、书名，润色版里还在不在。
 *    标出来不是为了扣分，是为了让人一眼知道"这句不是他听见的"。
 *
 * 还有一条不在基座里，是用户的判断：**闲聊记忆库比写作记忆库更重要。**
 * 设定记的是这本书，素材记的是这个人。书交稿了，它还在。所以这张表**跨作品**。
 *
 * @module ui-copilot/writing-material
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

export type MaterialHow = '亲见' | '听闻' | '阅读'
const HOWS: readonly string[] = ['亲见', '听闻', '阅读']
const TAGS: readonly string[] = ['人', '地', '物', '事']

/** 原文里的"原子事实"：数字、引号内的话、书名号里的名。润色丢了这些就算走样。 */
const atomsOf = (raw: string): string[] => {
  const out: string[] = []
  for (const quoted of raw.matchAll(/[「『“"《]([^」』”"》]{2,})[」』”"》]/g)) {
    const hit = (quoted[1] ?? '').trim()
    if (hit !== '') out.push(hit)
  }
  for (const num of raw.matchAll(/\d+[两三四五六七八九十百千万]*[年月日次岁块个条只斤里]?/g)) {
    const hit = (num[0] ?? '').trim()
    if (hit !== '') out.push(hit)
  }
  return out
}

/** 润色有没有丢掉原子事实。**只做提示，不做准入门槛。** */
const looksLossy = (raw: string, polished: string): boolean => {
  const atoms = atomsOf(raw)
  if (atoms.length === 0) return false
  return atoms.some(atom => !polished.includes(atom))
}

export interface MaterialDraft {
  readonly raw: string
  readonly how: MaterialHow
  readonly tags: readonly string[]
  readonly polished?: string
  readonly polishedBy?: string
  readonly sourceRef?: string
  readonly novelId?: string
}

/** 存一条。**不判该不该收**——收不收由调用方定，这里只负责写对。 */
export async function saveMaterial(
  pg: PgChannel | PgMissing,
  draft: MaterialDraft,
): Promise<{ ok: boolean; id: string; lossy: boolean; why: string }> {
  if (!pg.ready) return { ok: false, id: '', lossy: false, why: pg.why }
  const raw = draft.raw.trim()
  if (raw === '') return { ok: false, id: '', lossy: false, why: 'empty' }

  const { randomUUID } = await import('node:crypto')
  const id = `m|${randomUUID().slice(0, 8)}`
  const polished = (draft.polished ?? '').trim()
  const lossy = polished === '' ? false : looksLossy(raw, polished)
  const tags = draft.tags.filter(tag => (TAGS as readonly string[]).includes(tag)).slice(0, 4)

  await pg.query(
    `insert into material
       (id, raw, polished, polished_by, polished_at, lossy, how, tags, source_ref, novel_id, created_at)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
    [id, raw,
      polished === '' ? null : polished,
      polished === '' ? null : (draft.polishedBy ?? 'unknown'),
      polished === '' ? null : Date.now(),
      lossy,
      HOWS.includes(draft.how) ? draft.how : '听闻',
      tags,
      draft.sourceRef === undefined || draft.sourceRef === '' ? null : draft.sourceRef,
      draft.novelId === undefined || draft.novelId === '' ? null : draft.novelId,
      Date.now()],
  )
  return { ok: true, id, lossy, why: '' }
}

export function registerMaterialTools(ctx: { tools: ToolsFace }, deps: { pg: PgChannel | PgMissing }): void {
  const pgOf = () => deps.pg
  const needPg = (what: string) => {
    const pg = pgOf()
    if (!pg.ready) throw new Error(`${what}：${pg.why}`)
    return pg
  }

  /**
   * 记一条素材。
   *
   * **不问"要不要记"**——问了等于把作者当时的兴致押在他那一刻的耐心上，
   * 而"闲聊时涌现的话，后来再想也说不出来"，那句话的代价是不可逆的。
   */
  ctx.tools.register({
    name: 'material_write',
    description: '记一条素材：采风见闻、别人的原话、一个画面、一个不知道用在哪的细节。'
      + '原文照抄，不要加工；可以附一句润色，但那只是"一种读法"，原文才是准的。'
      + '记的时候不需要知道它将来有什么用——不知道用途正是素材的常态。'
      + '网上一搜到就值得留的，也放这里，how 填「阅读」——那种只能当参照，不能当亲见的事实。',
    parameters: {
      raw: { type: 'string', required: true, description: '原文，**照抄**。不要改写、不要概括、不要补细节。' },
      how: { type: 'string', required: true, description: '亲见（你自己看见的）/ 听闻（别人说的）/ 阅读（书里读到的）。' },
      tags: { type: 'array', description: '标签，可选：人 / 地 / 物 / 事。' },
      polished: { type: 'string', description: '润色一句。可空。填了会被标成"模型改写"，且会检查有没有丢原文的数字和引语。' },
      source_ref: { type: 'string', description: '哪次聊的、哪份材料里的。' },
      novel_id: { type: 'string', description: '不填就是跨作品的公共素材。' },
    },
    output: {
      schema: {
        type: 'object', additionalProperties: false, required: ['ok', 'id'],
        properties: { ok: { type: 'boolean' }, id: { type: 'string' }, lossy: { type: 'boolean' }, detail: { type: 'string' } },
      },
      render: (_args: unknown, value: unknown) => {
        const body = value as { detail?: string }
        return [{ type: 'text', text: body.detail ?? '已记下。' }]
      },
    },
    async execute(args: unknown): Promise<unknown> {
      const input = (args ?? {}) as Record<string, unknown>
      const raw = String(input.raw ?? '').trim()
      if (raw === '') throw new Error('raw 必须给——素材就是那句话本身')
      const how = String(input.how ?? '听闻').trim()
      const tags = Array.isArray(input.tags)
        ? input.tags.map(item => String(item).trim()).filter(item => item !== '')
        : []
      const saved = await saveMaterial(pgOf(), {
        raw,
        how: (HOWS.includes(how) ? how : '听闻') as MaterialHow,
        tags,
        polished: typeof input.polished === 'string' ? input.polished : '',
        polishedBy: 'model',
        sourceRef: typeof input.source_ref === 'string' ? input.source_ref : '',
        novelId: typeof input.novel_id === 'string' ? input.novel_id : '',
      })
      if (!saved.ok) throw new Error(`记不下：${saved.why}`)
      return {
        ok: true, id: saved.id, lossy: saved.lossy,
        detail: `记下了（${how}）：${raw.slice(0, 60)}${raw.length > 60 ? '…' : ''}`
          + (saved.lossy ? '（润色那句丢了原文的数字或引语，以原文为准）' : ''),
      }
    },
  })

  /**
   * 翻素材。
   *
   * 两种翻法：**拿一段文字去撞**（"我要写出殡，看有什么"），或**按标签翻**。
   * 撞出来的东西用不用由作者定——这里只负责摆。
   */
  ctx.tools.register({
    name: 'material_recall',
    description: '翻素材库。可以拿一段文字去撞（找相关的），也可以按标签翻。'
      + '撞出来的是可能性，不是建议——用不用由作者定。',
    parameters: {
      near: { type: 'string', description: '拿一段文字去撞，找跟它相关的素材。' },
      tags: { type: 'array', description: '按标签筛：人 / 地 / 物 / 事。' },
      limit: { type: 'number', description: '最多几条，默认 8。' },
      onlyUnused: { type: 'boolean', description: '只看还没用过的（默认 false）。' },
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
              required: ['id', 'raw', 'how'],
              properties: {
                id: { type: 'string' }, raw: { type: 'string' }, how: { type: 'string' },
                polished: { type: 'string' }, tags: { type: 'string' }, used: { type: 'boolean' },
              },
            },
          },
        },
      },
      render: (_args: unknown, value: unknown) => {
        const items = (value as { items?: { raw: string; how: string; polished?: string; tags?: string; used?: boolean }[] }).items ?? []
        if (items.length === 0) return [{ type: 'text', text: '库里没有相关的素材。' }]
        return [{
          type: 'text',
          text: items.map(item =>
            `· [${item.how}]${item.tags === undefined || item.tags === '' ? '' : `（${item.tags}）`}${item.used === true ? '〔用过〕' : ''} ${item.raw}`
            + (item.polished === undefined || item.polished === '' ? '' : `\n    ↳ 一种读法：${item.polished}`)).join('\n'),
        }]
      },
    },
    async execute(args: unknown): Promise<unknown> {
      const input = (args ?? {}) as Record<string, unknown>
      const near = typeof input.near === 'string' ? input.near.trim() : ''
      const tags = Array.isArray(input.tags)
        ? input.tags.map(item => String(item).trim()).filter(item => item !== '')
        : []
      const limit = Number.isInteger(Number(input.limit)) && Number(input.limit) > 0 ? Math.min(30, Number(input.limit)) : 8

      const pg = needPg('翻不了')
      const where: string[] = []
      const params: unknown[] = []

      if (near !== '') {
        // 现在用子串命中；向量检索还没接（记在技术债里）。
        // 宁可用笨办法先跑起来，也不假装有语义检索。
        params.push(`%${near.slice(0, 30).replace(/[%_]/g, '')}%`)
        where.push(`(raw like $${params.length} or coalesce(polished, '') like $${params.length})`)
      }
      if (tags.length > 0) {
        params.push(tags)
        where.push(`tags && $${params.length}::text[]`)
      }
      if (input.onlyUnused === true) where.push('used_at is null')
      params.push(limit)

      const rows = await pg.query(
        `select id, raw, how, polished, tags, used_at from material
          ${where.length === 0 ? '' : `where ${where.join(' and ')}`}
          order by created_at desc limit $${params.length}`, params)

      return {
        ok: true,
        items: [...rows].map(row => ({
          id: String(row.id ?? ''), raw: String(row.raw ?? ''), how: String(row.how ?? ''),
          ...(row.polished === null || row.polished === undefined ? {} : { polished: String(row.polished) }),
          ...(Array.isArray(row.tags) && row.tags.length > 0 ? { tags: (row.tags as string[]).join('、') } : {}),
          used: row.used_at !== null && row.used_at !== undefined,
        })),
      }
    },
  })

  /**
   * 标一条素材被用过了。
   *
   * **这是整个库成不成的关键。** 所有笔记工具都死在"记了一堆、再没打开过"
   * （zettelkasten.de 管这叫 Collector's Fallacy）。没有这个动作，
   * 库再大也是垃圾场。
   */
  ctx.tools.register({
    name: 'material_used',
    description: '标一条素材已经在某一章用过了。用了就标——不然三个月后你分不清哪些是真用上过的。',
    parameters: {
      id: { type: 'string', required: true, description: '素材 id。' },
      used_in: { type: 'string', required: true, description: '用在哪，例如 ch3 或 ch3-p5。' },
    },
    output: {
      schema: {
        type: 'object', additionalProperties: false, required: ['ok', 'id'],
        properties: { ok: { type: 'boolean' }, id: { type: 'string' }, detail: { type: 'string' } },
      },
      render: (_args: unknown, value: unknown) => {
        const body = value as { detail?: string }
        return [{ type: 'text', text: body.detail ?? '已标。' }]
      },
    },
    async execute(args: unknown): Promise<unknown> {
      const input = (args ?? {}) as Record<string, unknown>
      const id = String(input.id ?? '').trim()
      const usedIn = String(input.used_in ?? '').trim()
      if (id === '' || usedIn === '') throw new Error('id 与 used_in 都必须给')
      const pg = needPg('标不了')
      const hit = await pg.query('select id from material where id = $1', [id])
      if (hit[0] === undefined) throw new Error(`找不到素材 ${id}`)
      await pg.query('update material set used_in = $2, used_at = $3 where id = $1', [id, usedIn, Date.now()])
      return { ok: true, id, detail: `已标：这条素材用在 ${usedIn}` }
    },
  })
}
