/**
 * 司墨的取证官：**每轮开口之前，先把材料摆到他面前。**
 *
 * 借的是陪伴型 agent 的两级机制（`officer`）：一次轻调用只做规划、不负责说话，
 * 平台按规划取数，主模型拿材料开口。
 *
 * ── 为什么每轮都跑（2026-11-30 深夜，用户纠正）────────────────
 *
 * 我一开始设计成"只在他要下判断时跑"。站不住——**主模型还没开口，
 * 我怎么知道它这轮要不要下判断？** 那等于把"要不要取证"又交还给它，
 * 而它今晚已经证明自己判断不准（只读不写、前后矛盾）。
 *
 * 陪伴型那边每轮都跑，没有理由给写作助理减配。
 *
 * ── 一条硬约束：**意图只决定"查什么"，不决定"能不能动笔"** ──────
 *
 * 判成"闲聊"却其实是指令 → 材料少查了，但他手上还有工具，自己会补。
 * 判成"指令"却其实是闲聊 → 多查了材料，白费点事。
 * **两种判错都无害。**
 *
 * 但如果"判定即执行"，判错一次就毁稿。所以这个模块**只取证，不动作**。
 *
 * ── 还有一条：意图判定**不写进材料** ────────────────────────
 *
 * 不能告诉他"我判你这是在闲聊"——那会让他按标签说话，而不是按内容说话。
 * 判了什么只进日志，不进他的上下文。
 *
 * @module ui-copilot/writing-officer
 */

import type { PgChannel, PgMissing } from './writing-store.js'
import { saveMaterial } from './writing-material.js'

/** 这句话大概是什么性质。**只用来决定查哪几个通道。** */
const INTENTS = ['chat', 'plan', 'directive', 'question', 'record', 'unknown'] as const
type Intent = typeof INTENTS[number]

export interface EvidenceStep {
  readonly channel: 'paragraph' | 'setting' | 'workshop' | 'proposal' | 'note' | 'material' | 'scenario' | 'person' | 'prop' | 'history'
  readonly query: string
}

export interface WritingEvidence {
  readonly ok: boolean
  readonly why: string
  readonly intent: Intent
  readonly goal: string
  /** 摆到他面前的材料。空字符串表示"什么都没查到"——那也是信息。 */
  readonly block: string
  /** 这一轮收进素材库的条数。**收了要让他知道，别装作没发生。** */
  readonly kept: number
}

const NOTHING: WritingEvidence = { ok: false, why: 'not-run', intent: 'unknown', goal: '', block: '', kept: 0 }

const SYSTEM = `你在给一位小说写作助理准备材料。他自己会说话，你只负责查东西。

读作者刚说的那句话，输出一个 JSON，不要解释，不要代码块围栏。

{
  "intent": "chat | plan | directive | question | record",
  "goal": "一句话，这轮他想干什么（不超过 20 字）",
  "steps": [
    { "channel": "history | paragraph | setting | workshop | proposal | note | material | scenario | person | prop", "query": "要查什么" }
  ]
}

intent 的判断标准（**只用来决定查哪里，不决定该不该干活**）：
- chat：只是闲聊、感慨、随口一说，没有具体指向
- plan：在说打算、想法、"我想让……""也许可以……"，还没定
- directive：在要求动手，"改成""删掉""加一段""这里必须……"
- question：在问一件事，"她第几章搬的家""这条线推进了没有"
- record：在陈述一个事实，"黛玉住潇湘馆"

作者自己选了这一栏是「筹划」还是「命令」。以他选的为准，不要自己判。

**这一栏决定他期待什么，不决定你查不查 proposal——两档都查，理由不同：**
- 筹划（plan）：他在想、在问，还没定。你要查 proposal，是为了**别把同一个建议再提一遍**；
  也为了看清他现在这句话跟你先前提的那些是接着说的，还是换了方向。
- 命令（order）：这是要求。更要查 proposal——他提过什么、还悬着几条，得摆在他眼前，
  否则会出现"先说这段不动、后说先动这一段"。

（早先这里写着"筹划不要查 proposal"，与下面 proposal 那段"两档都必须查"直接打架。
一句自相矛盾的话比一句错话更坏：它会让你挑一个听，而你不知道挑错了。）

**material：收不收，看"会不会丢"，不看"好不好"。**

收：具体的画面、物、动作、气味、数字、某人的原话语气。
不收：观念、态度、评价（"我不喜欢考据剧"这种他随时能再说一遍，不会丢）。

- raw：**照抄他的原话**，一个字都不要改。不要概括、不要补细节、不要"整理成书面语"。
- how：亲见（他自己看见的）/ 听闻（别人说的）/ 阅读（书里读到的）
- tags：人 / 地 / 物 / 事，最多两个
- polished：可选，给一句更紧的写法。**它只是"一种读法"，原文才是准的。**
  不要把原文里没有的细节写进去——加了就会被标成"走样"。

没有值得记的就给空数组。**不要为了凑数硬记，也不要因为"不知道有什么用"就不记**——
不知道用途正是素材的常态。

steps 的写法：
- **history：查你们以前说过的话。语义检索，不是关键词匹配。**
  query 填**一句话**，说清你要找什么，例如"他上次说王翠花该怎么站住""他定过的称呼规矩"。
  **这一条比别的通道都常用**：他问"我上次是怎么说的""那条规矩是什么"，先查这里。
  返回的是原话片段，带时间先后，分得出谁说的。

- paragraph：查正文段落。query 填关键词，2—6 个字，例如"甄士隐 英莲""潇湘馆"
- setting：查正文里已经为真的设定。query 填人名或属性，例如"林黛玉 住处"
- workshop：查他说过但还没写进正文的打算。query 填主题，例如"结局 打算"
- proposal：查助理之前提过、还没定的建议。**两档都必须查这一条**（理由见上）
- note：查记下但还没处理的观察或疑问
- material：查**他自己说过、你还留着的原话**（采风采到的画面、某人说话的语气、一个物、一个数字）。
  query 填关键名词或人名，2—6 个字，例如"出殡 摔盆""老周 口音"。
  **他要是正在写某场戏、而你库里有他早年采过的同一类料，这一步就该查。**
  这是他自己的东西，不是通用知识——查到了原话照引得越准越好，别改写成书面语。
- scenario：查**这一场戏要决定哪些事**。query 填场景词，2—6 个字，例如"办丧事""出殡""被征当兵"。
  **这是"变量表"不是答案**：它列出这一场要定的十几件事（棺价、孝服、丧饭、路程……），
  有数的带出处，没数的标待查。他要写一场戏、却又说不出缺什么的时候，这一步最有用。
- person：查**人**。query 填名字或身份词，例如"寡妇""跑腿的"。
  返回：他那一口食（为什么动）、他的样子、他能不能跨阶层走动；以及他在每一场里露出哪一副、谁在看、他不肯做什么。
- prop：查**穿过很多人手的一件东西**。query 填物名，例如"地契""棺"。
  返回：它经过谁的手、每一手有多随便、每次转手它变成了什么。**这类东西从不解释自己。**

最多 4 步。没有要查的就给空数组。

JSON 之外一个字都不要写。`

/** 把作者这句话 + 最近两轮，写成取证官能读的样子。 */
const briefOf = (text: string, recent: readonly string[]): string => {
  const history = recent.slice(-2).map(line => `· ${line.slice(0, 120)}`).join('\n')
  return [
    history === '' ? '' : `刚才说过：\n${history}\n`,
    `作者现在说：${text.slice(0, 600)}`,
  ].filter(part => part !== '').join('\n')
}

export interface MaterialPick {
  readonly raw: string
  readonly how: '亲见' | '听闻' | '阅读'
  readonly tags: readonly string[]
  readonly polished: string
}

/** 从模型返回里抠 JSON。抠不到就把原文头部落进日志——静默失败是最坏的失败。 */
const planOf = (raw: string): { intent: Intent; goal: string; steps: EvidenceStep[]; material: MaterialPick[] } => {
  const empty = { intent: 'unknown' as Intent, goal: '', steps: [] as EvidenceStep[], material: [] as MaterialPick[] }
  const hit = /\{[\s\S]*\}/.exec(raw)
  if (hit === null) return empty
  let parsed: unknown
  try {
    parsed = JSON.parse(hit[0])
  } catch {
    return empty
  }
  const obj = (parsed ?? {}) as Record<string, unknown>
  const intentRaw = String(obj.intent ?? 'unknown').trim()
  const intent = (INTENTS as readonly string[]).includes(intentRaw) ? intentRaw as Intent : 'unknown'
  const goal = String(obj.goal ?? '').slice(0, 40)
  const rows = Array.isArray(obj.steps) ? obj.steps : []
  const steps: EvidenceStep[] = []
  for (const row of rows.slice(0, 4)) {
    if (typeof row !== 'object' || row === null) continue
    const item = row as Record<string, unknown>
    const channel = String(item.channel ?? '').trim()
    const query = String(item.query ?? '').trim().slice(0, 40)
    if (query === '') continue
    if (!['paragraph', 'setting', 'workshop', 'proposal', 'note', 'material', 'scenario', 'person', 'prop', 'history'].includes(channel)) continue
    steps.push({ channel: channel as EvidenceStep['channel'], query })
  }

  /**
   * 素材候选。**这里不做筛选判断**——模型判的是"这个细节会不会丢"，
   * 不是"它够不够好"。改得好不好不参与准入（基座 §4.1）。
   */
  const material: MaterialPick[] = []
  const rawMaterials = Array.isArray(obj.material) ? obj.material : []
  for (const row of rawMaterials.slice(0, 3)) {
    if (typeof row !== 'object' || row === null) continue
    const item = row as Record<string, unknown>
    const text = String(item.raw ?? '').trim()
    if (text.length < 4) continue
    const howRaw = String(item.how ?? '听闻').trim()
    const how = (['亲见', '听闻', '阅读'].includes(howRaw) ? howRaw : '听闻') as MaterialPick['how']
    const tags = Array.isArray(item.tags)
      ? item.tags.map((tag: unknown) => String(tag).trim()).filter((tag: string) => ['人', '地', '物', '事'].includes(tag)).slice(0, 2)
      : []
    material.push({ raw: text.slice(0, 400), how, tags, polished: String(item.polished ?? '').trim().slice(0, 400) })
  }
  return { intent, goal, steps, material }
}

/** 把召回结果排成一行一行：多久以前、谁说的、原话。 */
const hitsss = (hits: readonly { text: string; role: string; at: number }[], now: number): string[] =>
  hits.map(hit => {
    const mins = Math.max(0, Math.round((now - hit.at) / 60_000))
    const when = mins < 60 ? `${mins} 分钟前` : (mins < 60 * 24 ? `${Math.round(mins / 60)} 小时前` : `${Math.round(mins / 1440)} 天前`)
    const who = hit.role === 'user' ? '他' : '你'
    return `${when}　${who}：${hit.text.slice(0, 160)}`
  })

/** 查一个通道。返回若干行材料；查不到就是空数组——**空也是答案**。 */
async function fetchChannel(
  pg: PgChannel,
  novel: string,
  step: EvidenceStep,
  /** 她是谁——`history` 通道要按这个人去向量库里找她自己的旧话。 */
  agent: string,
): Promise<string[]> {
  const like = `%${step.query.replace(/[%_]/g, '')}%`
  switch (step.channel) {
    /**
     * **历史召回。**
     *
     * 2026-12-03。老板指出："第一层 llm 最重要的任务就是根据意图判断来召回历史。"
     * 对。可原来的九个通道全是 `LIKE '%词%'` 查 PG 表，
     * **一处都不碰你们说过的话**——"两层"被我做成了"一层半"。
     *
     * 这里用语义检索（bge-m3 向量 + 时间衰减），不是关键词：
     * 她说"他上次说王翠花该怎么站住"，能找回"她站不住也站住了"那段原话，
     * 哪怕两句话没有一个字相同。
     *
     * 排除他刚问的这一句——**别把问句自己当成答案找回来**。
     */
    case 'history': {
      /**
       * **他的话必须能召回来。**
       *
       * 踩过（2026-12-03）：她问"我上次说王翠花该怎么站住"，
       * 召回回来五条全是她自己的复述，一句原话都没有——
       * 因为她的回复长、向量"丰富"，按相似度一算就把作者的话挤下去了。
       *
       * 图库里其实有他的话 277 条、她的话 103 条。不是没有，是排序把它藏了。
       *
       * 现在：多取一倍，**按"他说的 / 她说的"交替排**，
       * 前四条里保证至少两条是他的。问"我说过什么"这种问题，
       * 拿回来的必须是他自己的字。
       */
      const { semanticRecall } = await import('./companion-graph.js')
      const raw = await semanticRecall(agent, step.query, 12, step.query).catch(() => [])
      const his = raw.filter(hit => hit.role === 'user')
      const hers = raw.filter(hit => hit.role !== 'user')
      const mixed: typeof raw[number][] = []
      for (let i = 0; i < Math.max(his.length, hers.length); i += 1) {
        if (his[i] !== undefined) mixed.push(his[i] as typeof raw[number])
        if (hers[i] !== undefined) mixed.push(hers[i] as typeof raw[number])
      }
      return hitsss(mixed.slice(0, 8), Date.now())
    }
    case 'paragraph': {
      const rows = await pg.query(
        `select chapter, seq, text from paragraph
          where novel_id = $1 and text like $2
          order by chapter, seq limit 3`, [novel, like])
      return [...rows].map(row =>
        `第${String(row.chapter)}章段${String(row.seq)}：${String(row.text ?? '').slice(0, 160)}`)
    }
    case 'setting': {
      const rows = await pg.query(
        `select subject, attr, value, chapter_from, chapter_to, source_ref from setting
          where novel_id = $1 and (subject like $2 or attr like $2 or value like $2)
          order by chapter_from limit 5`, [novel, like])
      return [...rows].map(row =>
        `${String(row.subject)}·${String(row.attr)} = ${String(row.value)}`
        + `（第${String(row.chapter_from)}章起${row.chapter_to === null ? '，至今' : `，至第${String(row.chapter_to)}章`}，出处 ${String(row.source_ref ?? '无')}）`)
    }
    case 'workshop': {
      const rows = await pg.query(
        `select subject, attr, value, status from workshop
          where novel_id = $1 and status = 'active'
            and (subject like $2 or attr like $2 or value like $2)
          order by asserted_at desc limit 5`, [novel, like])
      return [...rows].map(row =>
        `${String(row.subject)}·${String(row.attr)}：${String(row.value)}`)
    }
    case 'proposal': {
      // 提建议前**必须**看一眼自己提过什么，否则会出现"先说段2不动、后说先动段0"。
      const rows = await pg.query(
        `select kind, rationale, anchor_chapter, anchor_para_from, status from proposal
          where novel_id = $1 and status = 'proposed'
            and (rationale like $2 or $2 = '%')
          order by created_at desc limit 5`, [novel, like])
      return [...rows].map(row =>
        `[${String(row.kind)}] 第${String(row.anchor_chapter ?? '?')}章段${String(row.anchor_para_from ?? '?')}：`
        + `${String(row.rationale ?? '').slice(0, 120)}`)
    }
    case 'note': {
      const rows = await pg.query(
        `select kind, chapter, para_from, text from note
          where novel_id = $1 and status = 'open' and text like $2
          order by created_at desc limit 3`, [novel, like])
      return [...rows].map(row =>
        `[${String(row.kind)}] 第${String(row.chapter ?? '?')}章段${String(row.para_from ?? '?')}：`
        + `${String(row.text ?? '').slice(0, 120)}`)
    }
    /**
     * **素材：他自己的原话。**
     *
     * 这是六个通道里唯一一个"不查这本书、查他自己"的通道。
     * 三条规矩，都是为了别把素材弄成通用知识：
     *
     * 1. **不按 novel_id 硬过滤**——他早年采的一句话，今天这本照样能用；
     *    只让本作品的排前面（同一句料跨书复用是常态，不是脏数据）。
     * 2. **不看 used_at**——用过一次不等于再用没用，同一句料可以喂两个场景。
     * 3. **原文原样摆出来**，润色那句作为"另一种读法"附在后面，并标明它只是读法。
     *    顺序不能反：反了他就会把润色版当成亲见事实写进正文。
     */
    case 'material': {
      const rows = await pg.query(
        `select raw, polished, how, tags, used_at from material
          where raw like $2 or polished like $2
          order by (case when novel_id = $1 then 0 else 1 end), created_at desc
          limit 4`, [novel, like])
      return [...rows].map(row => {
        const tags = Array.isArray(row.tags) && row.tags.length > 0 ? `〔${(row.tags as string[]).join('、')}〕` : ''
        const used = row.used_at === null || row.used_at === undefined ? '' : '，已经用过'
        const polished = row.polished === null || row.polished === undefined
          ? ''
          : `｜另一种读法（供参考，不是原文）：${String(row.polished)}`
        return `${tags}${String(row.how ?? '')}${used}：${String(row.raw ?? '')}${polished}`
      })
    }
    /**
     * **场景变量表：这一场戏要决定哪些事。**
     *
     * 这一格不是"答案"，是**结构**。来源是 2026-12-01 的探索性测试：
     * 问司墨"这场丧事要花多少钱、缺哪几个数"，她自己列出 15 条
     * （棺材价、殓衣、孝服、丧饭、僧道、明器、阴阳先生、墓地、扛夫、鼓乐、路程、报官，
     * 以及存粮／现钱／绢三项进项），并给出一条判据：
     * "人数得看这人一辈子的『人情账户』，不是常数。"
     *
     * 所以这张表的价值是：**让"我不知道"变成"我知道缺哪几条"**。
     * 一条值可以长期空着，但空着必须标出来——她据此才知道该去查什么、或者该绕开什么写。
     */
    case 'scenario': {
      const scens = await pg.query(
        `select key, title, period, scope from scenario
          where title like $1 or period like $1 or aliases::text like $1
          order by updated_at desc limit 2`, [like])
      const out: string[] = []
      /**
       * **全局锚先摆。**
       *
       * 四场场景里第一层第一条全是「哪一年、哪个州」——那不是四个变量，是一个。
       * 而绢价、粮价、奴婢价这类比价锚也是全篇通用的：唐律定罪就按绢价折算，
       * 所以「几匹绢」比「几百文」更像唐人心里的话。
       */
      const anchors = await pg.query(
        `select k, v, note from global_fact where v <> '' order by k`).catch(() => [])
      if ([...anchors].length > 0) {
        out.push('〔全篇通用（先看这几条再用下面的数）〕\n'
          + [...anchors].map(a => `  · ${String(a.k)}：${String(a.v)}\n    ${String(a.note)}`).join('\n'))
      }
      for (const sc of scens) {
        const vars = await pg.query(
          `select ord, name, question, kind, layer, value, source, status
            from scenario_var where scenario_key = $1 order by layer, ord`, [String(sc.key)])
        const list = [...vars]
        const todo = list.filter(v => String(v.status) === '待查').length
        const LAYER: Record<number, string> = {
          1: '不定下来，其余数全是空的',
          2: '不是「数」，是「人」（这才有戏）',
          3: '枝叶，可后补',
        }
        const blocks: string[] = []
        for (const l of [1, 2, 3]) {
          const items = list.filter(v => Number(v.layer) === l)
          if (items.length === 0) continue
          const lines = items.map(v => {
            const head = `    · [${String(v.kind)}] ${String(v.name)}：${String(v.question)}`
            return String(v.status) === '待查'
              ? `${head}（**待查**）`
              : `${head} → ${String(v.value)}（出处 ${String(v.source === '' ? '未标' : v.source)}）`
          })
          blocks.push(`  〔第${l}层｜${LAYER[l]}〕\n${lines.join('\n')}`)
        }
        out.push(`【${String(sc.title)}｜${String(sc.period)}｜${String(sc.scope)}】`
          + `共 ${list.length} 条要定的事，其中 ${todo} 条还没有数\n`
          + `  （[创作决定] 是他定的，你不要替他决定；[查证活] 是该去查的，查不到就标待查，不要编）\n`
          + blocks.join('\n'))
      }
      return out
    }
    case 'person': {
      const rows = await pg.query(
        `select id, role, food, why, manner, crosses, seen_as, actually, gap, status from person
          where status = 'active' and (role like $1 or food like $1 or manner like $1)
          order by created_at limit 3`, [like])
      const out: string[] = []
      for (const r of rows) {
        const grids = await pg.query(
          `select scenario_key, face, who_watches, wont from person_scene
            where person_id = $1 order by scenario_key`, [String(r.id)])
        const lines = [...grids].map(g =>
          `    在【${String(g.scenario_key)}】：${String(g.face)}｜谁在看：${String(g.who_watches)}｜不肯：${String(g.wont)}`)
        out.push(`【${String(r.role)}】\n`
          + `  一口食：${String(r.food)}\n`
          + `  为什么是这一口：${String(r.why)}\n`
          + `  他的样子：${String(r.manner)}\n`
          + `  能不能跨阶层走动：${String(r.crosses)}`
          + (String(r.gap ?? '') === '' ? '' : `\n  被看见的 vs 实际的：${String(r.gap)}`)
          + (lines.length === 0 ? '' : `\n${lines.join('\n')}`))
      }
      return out
    }
    case 'prop': {
      const rows = await pg.query(
        `select id, key, what, note from prop
          where key like $1 or what like $1 or note like $1
          order by created_at limit 2`, [like])
      const out: string[] = []
      for (const r of rows) {
        const hands = await pg.query(
          `select ord, holder, how, became from prop_hand
            where prop_id = $1 order by ord`, [String(r.id)])
        const lines = [...hands].map(h =>
          `    ${String(h.ord)}. ${String(h.holder)}：${String(h.how)} → 这时它是「${String(h.became)}」`)
        out.push(`【${String(r.what)}】\n  ${String(r.note)}\n${lines.join('\n')}`)
      }
      return out
    }
    default:
      return []
  }
}

export async function takeEvidence(
  llm: { stream: (options: unknown) => AsyncIterable<unknown> },
  provider: string,
  model: string,
  pg: PgChannel | PgMissing,
  novel: string,
  text: string,
  recent: readonly string[],
  /** 作者在聊天框自己选的那一档。**这是作者声明，不是 AI 猜的意图。** */
  mode: 'plan' | 'order' = 'plan',
  /** 她是谁：`history` 通道按这个人去召回旧话。 */
  agent = '',
): Promise<WritingEvidence> {
  if (!pg.ready) return { ...NOTHING, why: pg.why }
  if (novel === '') return { ...NOTHING, why: 'no-novel' }

  let raw = ''
  try {
    for await (const chunk of llm.stream({
      provider,
      model,
      // JSON 不长，但截断就等于"什么都没查"，给够。
      maxTokens: 600,
      messages: [
        { role: 'system', content: [{ type: 'text', text: SYSTEM }] },
        /**
         * **档位要说给他听，不能只写在 SYSTEM 里让他"以他选的为准"。**
         *
         * SYSTEM 里那句规矩一直在，可他选了哪一档从来没送到——
         * 于是"命令档必查 proposal"这条永远不会触发，全凭取证官猜。
         */
        {
          role: 'user',
          content: [{ type: 'text', text: `（作者这一栏：${mode === 'order' ? '命令' : '筹划'}）\n${briefOf(text, recent)}` }],
        },
      ],
    } as never)) {
      const typed = chunk as { type?: string; text?: string }
      if (typed.type === 'text-delta' && typeof typed.text === 'string') raw += typed.text
    }
  } catch (error) {
    return { ...NOTHING, why: `call-failed:${String((error as Error)?.message ?? error).slice(0, 80)}` }
  }

  const plan = planOf(raw)
  if (plan.steps.length === 0) {
    return { ok: true, why: raw.trim() === '' ? 'empty-reply' : 'no-steps', intent: plan.intent, goal: plan.goal, block: '', kept: 0 }
  }

  const sections: string[] = []
  for (const step of plan.steps) {
    const lines = await fetchChannel(pg, novel, step, agent).catch(() => [] as string[])
    const title = step.channel === 'paragraph' ? '正文段落'
      : step.channel === 'setting' ? '正文设定（已经为真）'
        : step.channel === 'workshop' ? '他说过、还没写进正文的打算'
          : step.channel === 'proposal' ? '你已经提过、还没定的建议'
          : step.channel === 'material' ? '他自己采过的原话（原文为准，不是通用知识）'
            : step.channel === 'scenario' ? '这一场要决定的事（变量表；标「待查」的是还没有数）'
              : step.channel === 'person' ? '人：他要的那一口食，以及他在每一场里的样子'
                : step.channel === 'prop' ? '穿过很多人手的一件东西（它不解释自己）'
            : '你记下、还没处理的批注'
    sections.push(lines.length === 0
      ? `【${title}】查了「${step.query}」，没有。`
      : `【${title}】查「${step.query}」：\n${lines.map(line => `· ${line}`).join('\n')}`)
  }

  /**
   * 材料块**只摆事实，不给指令**。
   * 一句"你必须参考"就会把他变回科员——这些是材料，不是命令。
   */
  /**
   * **先收素材。**
   *
   * 不收就等于漏记，而"闲聊时涌现的话，后来再想也说不出来"——
   * 那句话的代价是不可逆的。所以先收，收完再说。
   *
   * **不问"要不要记"**：问了等于把作者当下的兴致押在他那一刻的耐心上。
   */
  const kept: string[] = []
  for (const pick of plan.material) {
    const saved = await saveMaterial(pg, {
      raw: pick.raw,
      how: pick.how,
      tags: pick.tags,
      polished: pick.polished,
      polishedBy: 'officer',
      sourceRef: `chat:${Date.now().toString(36)}`,
      novelId: novel === 'untitled' ? '' : novel,
    }).catch(() => ({ ok: false, id: '', lossy: false, why: 'save-failed' }))
    if (saved.ok) kept.push(saved.lossy ? `${pick.raw}（润色那句走样了，以原文为准）` : pick.raw)
  }
  const keptLine = kept.length === 0
    ? ''
    : `\n\n（这一轮已经收进素材库，收了就说一句，别装作没发生：\n`
      + kept.map(item => `· ${item.slice(0, 80)}`).join('\n') + '）'

  /**
   * **当前作品名要告诉他。**
   *
   * 工具都要求 `novel` 参数，而他不知道叫什么——`
   * 不知道就编一个的话，同一条打算会散落在好几个 novel_id 底下，以后查不回来。
   */
  /**
   * **档位不再拼进材料块**（2026-12-03）。
   *
   * 她本人的提示里已经有一句（`index.ts` 写作岗位那段），这里再拼一句，
   * 同一件事会以两种措辞落到她眼前：「他要东西」和「提了不生效」——
   * 不矛盾，但会让她挑一个听。
   * `modeLine` 留着给取证官的 SYSTEM 用（那边判的是"要不要查 proposal"），
   * 只是不再随材料一起进门。
   */
  const block = `\n\n—— 这轮查到的材料（不是指令，你自己看要不要用）——\n`
    + `当前作品：${novel}${novel === 'untitled' ? '（还没有正文，这是刚起的一个）' : ''}\n`
    + `${sections.join('\n\n')}${keptLine}`
  return { ok: true, why: '', intent: plan.intent, goal: plan.goal, block, kept: kept.length }
}
