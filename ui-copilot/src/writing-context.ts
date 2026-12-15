/**
 * **上下文的三块：来意、画像、情绪。**
 *
 * 2026-12-06，老板连着提了三条，一条比一条准：
 *
 * 1. 「每一节我先跟司墨讨论，讨论的内容肯定要给」——
 *    前面所有工具给的都是**约束**，没有一样是**目的**。
 *    约束能保证她不出错，保证不了她写对。
 *    例：他说「田家娘子是让萧动了念动了心动了手的人，她好像一夜惊梦」——
 *    这一句任何结构化数据都推不出来。没有它，中秋斗酒只能写成一场比赛。
 *
 * 2. 「每一节开写的时候，在场人物的画像必须有，而且当场情绪也很重要，
 *    没有情绪，人物就是平的」——
 *    实证：王翠花第 22 节被当众打了，第 28 节再出现（隔 47 天）时
 *    「穿得比往常整齐，头发抿得很紧」「朝那碗水看了一眼，没有端」——
 *    每一个动作都对，可中间那 47 天一个字没有。读者会觉得她怎么突然这么冷静。
 *
 * 3. 「每一节写完要更新人物画像以及情绪遗留；写新的一节之前，
 *    根据上一节遗留情绪以及过去多长时间，先评估给出新的情绪和心情」——
 *    **情绪有惯性，而且会变性质**：怒会转冷，怕会转防，亏欠会转淡。
 *
 * 所以这一层存三样：
 * - `brief`：这一节要写什么、为什么、**不写什么**
 * - `setting`（复用）：画像三条——最在乎什么、最怕什么、说话什么样
 * - `mood`：每节结束时的情绪，按"谁对谁"存，带强度
 *
 * @module ui-copilot/writing-context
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

export interface ContextDeps {
  readonly pgOf: () => PgChannel | PgMissing
}

const intOrNull = (value: unknown): number | null => {
  if (value === undefined || value === null || value === '') return null
  const n = Number(value)
  return Number.isInteger(n) && n >= 0 ? n : null
}

/**
 * **情绪会随时间换性质**——这是这一层唯一有文学价值的部分。
 *
 * 不是线性衰减，是"怒→冷、怕→防、热→淡、欠→淡"。
 * 王翠花 47 天后的"衣裳整齐、头发抿紧"，正是"怒转冷"的样子。
 *
 * 单位：天。
 */
export const MOOD_DECAY: readonly {
  readonly within: number
  readonly drop: number
  readonly shift: Record<string, string>
}[] = [
  { within: 1, drop: 0, shift: {} },
  { within: 3, drop: 1, shift: {} },
  { within: 10, drop: 2, shift: {} },
  { within: 30, drop: 3, shift: { 怒: '冷', 怕: '防', 热: '淡', 欠: '淡', 愧: '淡' } },
  { within: Number.MAX_SAFE_INTEGER, drop: 4, shift: { 怒: '冷', 怕: '防', 热: '淡', 欠: '淡', 愧: '淡', 疑: '防' } },
]

export function decayMood(
  face: string,
  level: number,
  days: number,
): { face: string; level: number; note: string } {
  if (days < 0) return { face, level, note: '' }
  const step = MOOD_DECAY.find(row => days <= row.within) ?? MOOD_DECAY[MOOD_DECAY.length - 1]!
  const dropped = Math.max(1, level - step.drop)
  const shifted = step.shift[face] ?? face
  const notes: string[] = []
  if (shifted !== face) notes.push(`${face}已转${shifted}`)
  if (dropped < level) notes.push(`强度 ${String(level)}→${String(dropped)}`)
  if (days >= 30) notes.push('只剩"记得这事"')
  return { face: shifted, level: dropped, note: notes.join('；') }
}

export function registerContextTools(ctx: { tools: ToolsFace }, deps: ContextDeps): void {
  const needPg = (what: string): PgChannel => {
    const pg = deps.pgOf()
    if (!pg.ready) throw new Error(`${what}：${pg.why}`)
    return pg
  }

  /**
   * **记这一节的来意。**
   *
   * 三个字段，第三个最要紧：`not_this`（不写什么）。
   * 因为"写什么"能从节名推，"不写什么"只有讨论里有。
   *
   * 实证：第 22 节塞了五件事（请客、打架、笑场、买车、算账）。
   * 如果讨论里说过"这一节只写买车"，她就不会塞。
   */
  ctx.tools.register({
    name: 'brief_write',
    description: '记这一节的来意：写什么、为什么、**不写什么**。'
      + '**跟作者讨论完就记，开写前 before_write 会读它。**'
      + '`intent` 尽量照抄作者原话，不要转述——转述必失真。',
    parameters: {
      novel: { type: 'string', required: true, description: '作品 id。' },
      chapter: { type: 'number', required: true, description: '第几节。' },
      intent: { type: 'string', required: true, description: '这一节写什么。**引作者原话**，实在没有原话再自己概括。' },
      why: { type: 'string', description: '为什么这么写——他想要的效果是什么。' },
      not_this: { type: 'string', description: '**这一节不写什么。** 排除项比意图更要紧：'
        + '哪些事要留给后面的节、哪些人这一节不该有戏、哪些关系还不该摊牌。' },
      cast: { type: 'string', description: '**这一节在场的人**，逗号分隔。'
        + '这一栏决定 `before_write` 给谁的人物画像——'
        + '不填就退回"上一节在场的人"，而上一节在场的不一定是这一节要写的。' },
      source_quote: { type: 'string', description: '作者的原话（能引就引，一段就够）。' },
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
      const chapter = Number(input.chapter)
      if (novel === '' || !Number.isInteger(chapter) || chapter < 1) throw new Error('novel 与 chapter 都必须给')
      const intent = String(input.intent ?? '').trim()
      if (intent === '') throw new Error('intent 必须给——这一节写什么，一句话说不出来就先别写')
      const pg = needPg('记不了来意')

      const prior = await pg.query(
        'select intent, why, not_this, source_quote, cast_text from brief where novel_id = $1 and chapter = $2',
        [novel, chapter])
      const old = (prior[0] ?? {}) as Record<string, unknown>
      const why = input.why === undefined ? String(old.why ?? '') : String(input.why ?? '').trim()
      const notThis = input.not_this === undefined ? String(old.not_this ?? '') : String(input.not_this ?? '').trim()
      const quote = input.source_quote === undefined ? String(old.source_quote ?? '') : String(input.source_quote ?? '').trim()
      const cast = input.cast === undefined ? String(old.cast_text ?? '') : String(input.cast ?? '').trim()
      const now = Date.now()

      await pg.query(
        `insert into brief (novel_id, chapter, intent, why, not_this, source_quote, cast_text, created_at, updated_at)
         values ($1,$2,$3,$4,$5,$6,$7,$8,$8)
         on conflict (novel_id, chapter) do update set
           intent = excluded.intent, why = excluded.why,
           not_this = excluded.not_this, source_quote = excluded.source_quote,
           cast_text = excluded.cast_text, updated_at = excluded.updated_at`,
        [novel, chapter, intent, why, notThis, quote, cast, now])

      /**
       * **brief 里不许出现"未来"。**
       *
       * 老板 2026-12-06 13:0x 提的，这一条比前面所有机制都难做对：
       *
       * > 「这个节骨眼不能让写的人意识到田以后会消失，不然就变味道了，
       * >  肯定会影响她写的内容。」
       *
       * 对。她一旦知道"这个人以后要走"，中秋那一夜就会写成**告别**——
       * 笔会软、会舍不得、会埋伏笔。而那一夜不是告别：是两个人在斗酒、
       * 在互相接住、在各自算计。**知道结局的人，写不好结局之前的那一夜。**
       *
       * 我原来的 brief 里三处都泄了：
       *   - `why` 写"萧醒来的时候这个人已经彻底消失了"；
       *   - `not_this` 写"不写退场——她一年多以后才不辞而别"（**提"退场"就是泄**）；
       *   - 原话里带着"她走之前留一句你此生再遇不到我这样对你的人"。
       *
       * 所以这一栏只写**这一节之内**的事。未来属于作者的账，不属于写手的上下文。
       */
      const FUTURE_WORDS = [
        '以后', '后来', '多年后', '最终', '结局', '将来', '往后', '一年后',
        '不辞而别', '退场', '诀别', '消失', '临走', '走之前', '再见', '下一次',
        '日后', '此后', '最终会', '将会',
      ]
      const allText = `${intent}\n${why}\n${notThis}\n${quote}`
      const leaked = FUTURE_WORDS.filter(word => allText.includes(word))

      return {
        ok: true,
        detail: `第 ${chapter} 节的来意记下了。\n`
          + `${leaked.length === 0 ? '' : `  ⚠ **里面有"未来"：${leaked.join('、')}**——`
            + 'brief 只该写这一节之内的事。她一旦知道后面会怎样，这一节就会写成"告别"。\n'}`
          + `  写什么：${intent}\n`
          + `${why === '' ? '' : `  为什么：${why}\n`}`
          + `${notThis === '' ? '  ⚠ 没写「不写什么」——排除项不记，这一节最容易塞进别的戏。\n' : `  不写：${notThis}\n`}`
          + `${cast === '' ? '  ⚠ 没写「这一节在场的人」——before_write 会退回上一节的名单，可能给错人。\n' : `  在场：${cast}\n`}`,
      }
    },
  })

  /**
   * **记这一节结束时的情绪。**
   *
   * 粒度是"谁对谁"，不是"谁是什么心情"。
   * 因为情绪都是**关系**——张二飘不是"心情不好"，是"对南一飘冷"。
   *
   * 强度 1–5：1 是"记得这事"，5 是"忍不了"。
   *
   * **不给情绪词也行**：`why` 里写一个可见的处境更管用。
   * 例：「碗换了之后没再同席过。今日同车，她坐右边，中间空一块谁也没挪。」
   */
  ctx.tools.register({
    name: 'mood_write',
    description: '记这一节结束时某人对某人的情绪。**谁对谁、什么劲、几成、因为什么。**'
      + '`why` 最好写一个看得见的处境（"碗换了之后没再同席过"），比写"怨"有用。',
    parameters: {
      novel: { type: 'string', required: true, description: '作品 id。' },
      chapter: { type: 'number', required: true, description: '第几节结束时。' },
      person: { type: 'string', required: true, description: '谁的情绪，例如「张二飘」。' },
      target: { type: 'string', description: '对谁。对自己/对处境可以空着。' },
      face: { type: 'string', description: '什么劲：怒 / 冷 / 怕 / 防 / 欠 / 疑 / 愧 / 忍 / 热 / 淡。' },
      level: { type: 'number', description: '几成，1–5。1 是"记得这事"，5 是"忍不了"。默认 3。' },
      event: { type: 'string', description: '**哪件事造成的**。具体到"铃掉出来，她问了九日"这种。'
        + '这一栏比 face/level 重要：一个情绪如果说不清是哪件事造成的，它就不该记。' },
      action: { type: 'string', description: '**它让人做了什么**。'
        + '写作里，一个情绪如果没导致动作，它就不存在。' },
      why: { type: 'string', description: '补充说明（可选）。**写看得见的事**，不要写"她心里难受"。' },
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
      const chapter = Number(input.chapter)
      const person = String(input.person ?? '').trim()
      if (novel === '' || !Number.isInteger(chapter) || person === '') {
        throw new Error('novel / chapter / person 都必须给')
      }
      const target = String(input.target ?? '').trim()
      const face = String(input.face ?? '').trim()
      const levelRaw = intOrNull(input.level)
      const level = levelRaw === null ? 3 : Math.min(5, Math.max(1, levelRaw))
      const why = String(input.why ?? '').trim()
      const event = String(input.event ?? '').trim()
      const action = String(input.action ?? '').trim()
      const pg = needPg('记不了情绪')
      const now = Date.now()

      await pg.query(
        `insert into mood (novel_id, chapter, person, target, face, level, why, event, action, created_at, updated_at)
         values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$10)
         on conflict (novel_id, chapter, person, target) do update set
           face = excluded.face, level = excluded.level, why = excluded.why,
           event = excluded.event, action = excluded.action, updated_at = excluded.updated_at`,
        [novel, chapter, person, target, face, level, why, event, action, now])

      return {
        ok: true,
        detail: `第 ${chapter} 节：${person}${target === '' ? '' : ` → ${target}`}`
          + `${face === '' ? '' : `　${face}`}　${String(level)}/5`
          + `${event === '' ? '\n  ⚠ 没写「哪件事造成的」——说不清因为什么，这个情绪会挂错地方。'
            : `\n  因：${event}`}`
          + `${action === '' ? '\n  ⚠ 没写「它让人做了什么」——写作里，不导致动作的情绪等于不存在。'
            : `\n  所以做了：${action}`}`
          + `${why === '' ? '' : `\n  补充：${why}`}`,
      }
    },
  })
}
