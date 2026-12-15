/**
 * 司墨的「提议」与「批注」：**会改动正文的东西，先成为可被拒绝的对象。**
 *
 * 为什么单独一个文件（2026-11-30，调研后的结构性修正）：
 *
 * 原来的 `workshop_promote` 会**直接写 `setting`**——等于让司墨自己拍板
 * 把闲谈升成正文事实。这跟《接入DSH》§八"不让工具直接改文件"直接矛盾，
 * 也跟四个行业的共识相反：
 *
 * - Word：修订与批注是两个对象，还能 Lock Tracking 让评审者**既不能接受也不能拒绝**
 * - GitHub：`suggestion` 是文本对象，应用要 write 权限，超出范围另开 issue
 * - Sudowrite：Chat 分 "Chat only / Allow edits" 两个模式，多步改动先出 plan
 *   （"You review and approve before anything changes"）
 * - CMOS：`query`（提问）是独立对象，接受改动之后还要专门删掉它
 *
 * **提议方永远没有 accept 权限。** 所以拆成两步：
 * 产出 `proposal`（谁都能提）→ `proposal_decide`（只有作者能定）。
 *
 * `note` 是反方向的对象：`workshop` 装"作者想干什么"，`note` 装"司墨看到了什么"。
 * "这里有点闷"在专业流程里**不产生任何正文改动**，只产生一条批注
 * （一个观察 + 一个建议的下一步）或者一个待答问题。所以 `note` 永远不许带 patch——
 * 真要改，另开 `proposal`。
 *
 * @module ui-copilot/writing-proposals
 */

import type { WritingToolDeps } from './writing-tools.js'

interface ToolsFace {
  register(tool: {
    name: string
    description: string
    parameters: Record<string, unknown>
    output: { schema: unknown; render: (args: unknown, value: unknown) => unknown[] }
    execute: (args: unknown, exec: unknown) => Promise<unknown>
  }): void
}

/** 只有这三种 `kind` 能落成 `setting`——`patch`/`delete` 要等写作工具做出来。 */
const SETTING_KINDS = ['setting', 'promote'] as const

import { commitPatch } from './writing-commit.js'

export function registerProposalTools(ctx: { tools: ToolsFace }, deps: WritingToolDeps): void {
  /** 每次现取，绝不解构——通道是异步初始化的。 */
  const pgOf = (): WritingToolDeps['pg'] => deps.pg

  const needPg = (what: string) => {
    const pg = pgOf()
    if (!pg.ready) throw new Error(`${what}：${pg.why}`)
    return pg
  }

  const newId = async (prefix: string, novel: string): Promise<string> => {
    const { randomUUID } = await import('node:crypto')
    return `${prefix}|${novel}|${randomUUID().slice(0, 8)}`
  }

  const optInt = (value: unknown): number | null => {
    if (value === undefined || value === null || value === '') return null
    const n = Number(value)
    return Number.isInteger(n) ? n : null
  }

  // ────────────────────────────────────────────────────────────
  // proposal_write：提出一个改动建议（不会生效）
  // ────────────────────────────────────────────────────────────
  ctx.tools.register({
    name: 'proposal_write',
    description: '提一个改动建议。**它不会生效**——要等作者接受（proposal_decide）才落地。'
      + '三种情况用它：①要改正文某处 ②要把一条工作记忆升成正文设定 ③要删掉什么。'
      + '只是观察到问题、没有具体改法时不要用它，用 note_write。',
    parameters: {
      novel: { type: 'string', required: true, description: '作品 id。' },
      kind: { type: 'string', required: true, description: 'patch（改正文）/ setting（记新设定）/ promote（把 workshop 升成设定）/ delete（删东西）。' },
      rationale: { type: 'string', required: true, description: '为什么提这个。要说具体，不要写"为了更好"。' },
      anchor_chapter: { type: 'number', description: '指向第几章。patch 类必填。' },
      anchor_para_from: { type: 'number', description: '从第几段（0 起）。patch 类必填——说不清改哪儿就不是提案。' },
      anchor_para_to: { type: 'number', description: '到第几段（含）。默认同 from。' },
      target_kind: { type: 'string', description: 'person / scene / thread / setting。' },
      target_id: { type: 'string', description: '指向的对象 id。promote 类填 workshop 的 id。' },
      payload: { type: 'object', description: '具体内容。'
        + '新建一节（mode=append、这一节还没有文件）时，**顺便在 payload 里带 hui_no 和 jie_no**，'
        + '落盘就按它们归到那一回——不带就留成「未归回」，得你再挂一次。\n'
        + 'patch 类：{ text: 要写进正文的成稿 或 "@reply", mode: replace|sub|insert|append }。'
        + '**四个 mode 各管一件事，别混：**\n'
        + '  · `replace`（**整节重写、推倒重来、这一节大部分要换**）：`anchor_para_from=0`、`anchor_para_to=999`。\n'
        + '  · `sub`（改几个字：错别字、换词、改称呼）：{ mode:"sub", find:"原字", replace:"新字" }。'
        + '**只动那几个字，不要整段重打**。\n'
        + '  · `insert`（在这一节中间插几句/几段，别的不动）：from/to 指向插在哪一段之后。\n'
        + '  · `append`（**只用于在末尾往后接**：这一节写了一半、接着往下写）。\n'
        + '  ⚠ **整节重写写成 append，会把新旧两版叠在一节里（两个开头、几百段重复）**——'
        + '2026-12-06 一晚上五次，全是这一个错。'
        + '判断很简单：**你的 text 第一段不是这一节现在的第一段，就是整节重写，用 replace。**'
        + '**正文就在你这轮回复里时填 @reply**（平台替你填，别把整章重打一遍）；否则给成稿原文。'
        + 'setting/promote 类：需要 subject / attr / value / chapter_from。' },
    },
    output: {
      schema: {
        type: 'object', additionalProperties: false, required: ['ok', 'id', 'status'],
        properties: { ok: { type: 'boolean' }, id: { type: 'string' }, status: { type: 'string' }, detail: { type: 'string' } },
      },
      render: (_args: unknown, value: unknown) => {
        const body = value as { detail?: string }
        return [{ type: 'text', text: body.detail ?? '已提出建议，等作者定。' }]
      },
    },
    async execute(args: unknown): Promise<unknown> {
      const input = (args ?? {}) as Record<string, unknown>
      const novel = String(input.novel ?? '').trim()
      const kind = String(input.kind ?? '').trim()
      const rationale = String(input.rationale ?? '').trim()
      if (novel === '' || rationale === '') throw new Error('novel 与 rationale 都必须给——说不出理由的提议没有价值')
      if (!['patch', 'setting', 'promote', 'delete'].includes(kind)) {
        throw new Error(`kind 只能是 patch / setting / promote / delete，收到「${kind}」`)
      }

      const chapter = optInt(input.anchor_chapter)
      const from = optInt(input.anchor_para_from)
      let to = optInt(input.anchor_para_to) ?? from
      if (kind === 'patch' && (chapter === null || from === null)) {
        throw new Error('patch 类提议必须给 anchor_chapter 和 anchor_para_from——说不清改哪儿，就不是提案，用 note_write')
      }
      if (kind === 'promote' && String(input.target_id ?? '').trim() === '') {
        throw new Error('promote 类提议必须给 target_id（要晋升的那条 workshop 的 id）')
      }
      /**
       * **要改正文，就得把要写的那段字交出来**（2026-12-03）。
       *
       * 落盘是作者按下按钮后由服务端执行的，执行时只认 `payload.text`。
       * 提案里没有正文，按下去就没东西可写——那时候再问作者要，
       * 就等于让他替助理补稿子。
       */
      if (kind === 'patch') {
        const payload = (input.payload ?? {}) as Record<string, unknown>
        const body = String(payload.text ?? '').trim()
        /**
         * **@reply：不用把正文再打一遍**（2026-12-03 修）。
         *
         * 踩过：让她"把成稿放进 payload.text"，而她这一轮本来就要在回复里写出整章。
         * 于是同一章字要在一次生成里出现两遍（正文一次、JSON 参数一次），
         * 预算直接翻倍——实测三轮全部 `max-tokens` 截断，正文一个字都没出来。
         *
         * 现在允许写占位：`text` 填 @reply，平台在你这轮说完之后，
         * 把回复正文原样填进来。她只需要写一遍。
         *
         * 代价要说清：她**必须真的在回复里写正文**。只写 @reply 不写字，
         * 提案就是空的，落盘时会被拦（"提案里没有 payload.text"）。
         */
        /**
         * `sub` 只带 find/replace，本来就没有整段 text——它必须先过这道门。
         * 踩过（2026-12-03）：司墨第一次用 sub 被这里拦下，
         * 报的是"必须在 payload 里给 text"，她只好又补了一段 text 才通过。
         */
        const subMode = payload.mode === 'sub'
        if (body === '' && !subMode) {
          throw new Error('patch 类必须在 payload 里给 text——**要写进正文的那段字**；'
            + '如果正文就在你这轮回复里，填 @reply，平台会替你填。'
            + '（只换几个字用 mode=sub，那种情况不需要 text。）')
        }
        if (body !== '@reply' && body.length > 20000) throw new Error('payload.text 超过 20000 字，拆成几条提案更稳')
        const mode = payload.mode === undefined ? 'replace' : String(payload.mode)
        if (mode !== 'replace' && mode !== 'append' && mode !== 'insert' && mode !== 'sub') {
          throw new Error(`payload.mode 只能是 replace（换掉 anchor_para_from–to）/ `
            + `sub（在那一段里做字串替换，改错别字、换词用这个）/ `
            + `insert（插在 anchor_para_from 之后）/ append（接在章末），收到「${mode}」`)
        }
        /**
         * **改几个字，就只交代那几个字**（2026-12-03）。
         *
         * 这一轮回里，"算盘改算筹""柜台改柜""东家改主人""银子改钱"，
         * 每一处都是一两个词的事。可她只能用 replace——把整段重打一遍交上来。
         * 结果是：丢了两句、并出两处重字。**那不是她手不稳，是这个接口逼她抄整段。**
         *
         * sub 只要 find / replace 两个字符串，其余的字一个都不经她的手。
         */
        if (mode === 'sub') {
          const find = String(payload.find ?? '')
          const replace = String(payload.replace ?? '')
          if (find === '') throw new Error('sub 模式必须给 payload.find（要换掉的那几个字，照抄原文）')
          if (replace === undefined) throw new Error('sub 模式必须给 payload.replace（换成什么；要删就填空串）')
          if (find === replace) throw new Error('find 与 replace 一样，等于没改')
        }
      }
      if ((SETTING_KINDS as readonly string[]).includes(kind)) {
        const payload = (input.payload ?? {}) as Record<string, unknown>
        const missing = ['subject', 'attr', 'value', 'chapter_from']
          .filter(key => String(payload[key] ?? '').trim() === '')
        if (missing.length > 0) {
          throw new Error(`setting/promote 类必须在 payload 里给全 ${missing.join(' / ')}`)
        }
      }

      /**
       * **`append` 的正文却从这一节第一句开始——那是整节替换写错了 mode。**
       *
       * 踩过（2026-12-06 18:55，第 37 节）：她提了一条 `append`、90 段，
       * 而正文第一段就是 `腊月十五，二飘走了第三天。`——跟现有第 0 段一字不差，
       * 与现有 74 段有 30 段逐段相同。**这是整节扩写，不是追加。**
       *
       * 按 append 落，会变成 164 段：前面 74 段、后面 90 段，首尾都是"腊月十五"。
       * 而且这次 JSON 校验、记事体扫描、重复块检查**都拦不住**——
       * 它们查的是"内容有没有问题"，而这里错的是**模式**。
       *
       * 判据：`mode=append` 且 text 首段 == 现有第 0 段（去空白后完全相同）。
       * 只警告不拒——万一她真要"把同一句再写一遍"（几乎不可能，但不能替她定）。
       */
      let modeHint = ''
      if (kind === 'patch' && chapter !== null
        && String((input.payload as Record<string, unknown> | undefined)?.mode ?? '') === 'append') {
        const body = String((input.payload as Record<string, unknown> | undefined)?.text ?? '')
        const firstPara = body.split(/\n\s*\n/).map(x => x.trim()).filter(x => x !== '')[0] ?? ''
        if (firstPara !== '' && firstPara !== '@reply') {
          const probe = pgOf()
          const rows = probe.ready
            ? await probe.query(
              'select text from paragraph where novel_id = $1 and chapter = $2 order by seq', [novel, chapter])
              .catch(() => [] as readonly Record<string, unknown>[])
            : []
          const zero = String(rows[0]?.text ?? '').trim()
          const exist = new Set(rows.map(r => String(r.text ?? '').trim()))
          const bodyParas = body.split(/\n\s*\n/).map(x => x.trim()).filter(x => x !== '')
          const hit = bodyParas.filter(x => exist.has(x)).length
          const overlap = bodyParas.length > 0 ? hit / bodyParas.length : 0

          /**
           * **2026-12-06 一晚上五次，全是同一个错：整节重写挂成 `append`。**
           *
           * 19:06 v1 → 19:14「推倒重来」append 191 段 → 281 段两份叠着
           * 19:15「补开头」append 204 段（还丢了 117 段）
           * 19:44「改巧为必然」append 232 段
           * 19:50「改门口那段」append 241 段（与现行重叠 93%）
           *
           * 原来那条判据是「首段**等于**现有首段」——**方向反了**。
           * 她每次整节重写**都会改首段**（换成李八成开场、换成南一飘赶车），
           * 所以这条检查五次一次也没命中，全靠落盘时的重复块去补，补出来的还是"落了不止一份"那种话。
           *
           * 现在换重叠率，并且**直接纠正 mode**，不再只是提醒——
           * 提醒了五次她都没看见（提示词那头的惯性太大）。整节重写挂 append，
           * 落下去必然是两份正文叠在一节里，不存在"你确认一下"的余地。
           */
          if (zero !== '') {
            const sameHead = firstPara.replace(/\s+/g, '') === zero.replace(/\s+/g, '')
            if (sameHead || (bodyParas.length > 10 && overlap > 0.4)) {
              const payload = (input.payload as Record<string, unknown>)
              payload.mode = 'replace'
              // 光改 mode 不够：她 append 时 `to` 常写 0（或被忽略），
              // 改成 replace 后就只盖第 0 段、其余原样留着——**比不改更糟**。
              // 999 是"盖到末段"的惯例，落盘那边会夹。
              if ((to ?? 0) < 999) to = 999
              modeHint = `\n  ⚠ **已把 mode 从 append 改成 replace**（${sameHead ? '正文第一段就是这一节的第一段' : `这 ${String(bodyParas.length)} 段里有 ${String(hit)} 段这一节里已经有了，${String(Math.round(overlap * 100))}%`}）。`
                + '整节重写用 append 会落成两份正文叠在一节里、两个开头，所以直接改了。'
                + '如果你真的是要在末尾往后接，说一声，我改回来。'
            }
          }
        }
      }
      const pg = needPg('提不了建议')
      /**
       * **段号越界，在提案这一步就拦下来。**
       *
       * 踩过（2026-12-03）：第二回第二节只有 90 段，提案却写 0–124。
       * 提案建成了，作者点落盘十几次，每次都回"段号越界"——
       * 他以为按钮坏了，其实是数字一开始就错。
       *
       * 落盘那边也有同样的校验（不能没有），但那太晚：
       * 该在她提的时候就说清"这一节只有 90 段（0–89），你写的是 124"，
       * 让她当场改，而不是让作者去点一个注定失败的按钮。
       */
      if (kind === 'patch' && chapter !== null && from !== null) {
        const countRows = await pg.query(
          'select count(*) as n from paragraph where novel_id = $1 and chapter = $2', [novel, chapter])
        const paras = Number(countRows[0]?.n ?? 0)
        if (paras > 0) {
          const modeWant = (input.payload as Record<string, unknown> | undefined)?.mode === undefined
            ? 'replace' : String((input.payload as Record<string, unknown>).mode)
          const hi = modeWant === 'insert' ? from : (to ?? from)
          // 整节替换（from=0、to 推到末段之外）是惯例写法，不该当越界。
          const wholeSection = modeWant === 'replace' && from === 0 && hi >= paras
          if (!wholeSection && (from >= paras || hi >= paras)) {
            throw new Error(`第 ${chapter} 节只有 ${paras} 段（段号 0–${paras - 1}），`
              + `你写的是 ${from}–${hi}。先用 chapter_read 看清段数再提——`
              + `整节替换写到 ${paras - 1} 就行，多写一位都会落不了盘。`)
          }
          /**
           * **`sub` 要换的那几个字，现在真在那一段里吗。**
           *
           * 踩过（2026-12-03）：她基于读过的旧内容提了一批 `sub`，
           * 而那些段落早被前面的提案改掉了。提案建成了，落盘才报"找不到"，
           * 一天里 23 次。**提的时候不查，等于让她对着旧照片改人。**
           *
           * 现在提之前就对一遍：找不到就当场把这一段现在的原文给她，
           * 她照着改，不必等落盘。
           */
          const modeNow = (input.payload as Record<string, unknown> | undefined)?.mode
          const findNow = String((input.payload as Record<string, unknown> | undefined)?.find ?? '')
          if (String(modeNow ?? '') === 'sub' && findNow !== '') {
            const row = await pg.query(
              'select text from paragraph where novel_id = $1 and chapter = $2 and seq = $3',
              [novel, chapter, from])
            const now = String(row[0]?.text ?? '')
            if (!now.includes(findNow)) {
              throw new Error(`第 ${from} 段现在不是你以为的那一句了——`
                + `里面找不到「${findNow}」。它现在写的是：「${now.slice(0, 80)}」。`
                + `照这一段现在的原文重提。`)
            }
          }
        }
      }
      /**
       * **先看有没有一模一样的待定提案**（2026-12-03）。
       *
       * 踩过：她把九处改动一条一条提，其中两处旧的还挂在那里没落盘，
       * 于是同一个位置、同一对 find/replace 出现了两条。
       * 作者看到两张一样的卡，不知道该按哪一个；按了一条，另一条还挂着。
       *
       * 判据是"位置 + 改动内容"都一样——那是同一条提案，不是两条意见。
       */
      const dup = await pg.query(
        `select id from proposal
          where novel_id = $1 and kind = $2 and status = 'proposed'
            and coalesce(anchor_chapter, -1) = coalesce($3::int, -1)
            and coalesce(anchor_para_from, -1) = coalesce($4::int, -1)
            and coalesce(anchor_para_to, -1) = coalesce($5::int, -1)
            and payload->>'mode' is not distinct from $6::text
            and payload->>'find' is not distinct from $7::text
            and payload->>'replace' is not distinct from $8::text
            and ($9::text is null or payload->>'text' = $9::text)
          limit 1`,
        [novel, kind, chapter, from, to,
          (input.payload as Record<string, unknown> | undefined)?.mode === undefined
            ? 'replace' : String((input.payload as Record<string, unknown>).mode),
          (input.payload as Record<string, unknown> | undefined)?.find === undefined
            ? null : String((input.payload as Record<string, unknown>).find),
          (input.payload as Record<string, unknown> | undefined)?.replace === undefined
            ? null : String((input.payload as Record<string, unknown>).replace),
          (input.payload as Record<string, unknown> | undefined)?.text === undefined
            ? null : String((input.payload as Record<string, unknown>).text)],
      ).catch(() => [] as readonly Record<string, unknown>[])
      const same = dup[0]?.id
      if (same !== undefined) {
        return {
          ok: true, id: String(same), status: 'proposed',
          detail: `这一条已经在等作者定了（${String(same)}），同一个位置、同样的改法，没有重复提。`
            + '等他按落盘，或者按「不要」，你再提新的。',
        }
      }
      const id = await newId('p', novel)
      const payload = JSON.stringify(input.payload ?? {})
      const targetKind = String(input.target_kind ?? '').trim()
      const targetId = String(input.target_id ?? '').trim()

      await pg.query(
        `insert into proposal
           (id, novel_id, kind, anchor_chapter, anchor_para_from, anchor_para_to,
            target_kind, target_id, payload, rationale, proposed_by, created_at, status)
         values ($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,$10,'simo',$11,'proposed')`,
        [id, novel, kind, chapter, from, to,
          targetKind === '' ? null : targetKind, targetId === '' ? null : targetId,
          payload, rationale, Date.now()],
      )
      return {
        ok: true, id, status: 'proposed',
        /**
         * **提交时不做"新旧判断"。**
         *
         * 踩过（2026-12-06 15:5x，这是今天最重的一次误判）：
         * 我拿"提案段数更多、与现存相同率低于三成"当"旧稿"的判据，
         * 于是撤掉了第 32 节那条 180 段的提案——**可它正是重写版。**
         *
         * 现存那 93 段才是旧稿（用户说"太晦涩、一般读者看不懂"的那一版），
         * 180 段是重写。**我把新的撤了，留了旧的。**
         *
         * 她一句话点破了我的错：
         * > 字数多、段数多，不等于写得细。第一版细在句子（"悬了很久，笔又搁下了"），
         * > 第二版细在让人把话说出来。**你把"细"当成了"新"，可那正好是我上一版被否掉的那个毛病。**
         *
         * **判新旧只有一个可靠的东西：时间。** 而时间差要在**落盘时**看
         * （见 `commitPatch`），不在提交时看——提交那一刻，提案永远是最新的。
         */
        detail: `已提出建议 ${id}（${kind}）。**尚未生效**——要作者接受后才会落地。理由：${rationale}${modeHint}`,
      }
    },
  })

  // ────────────────────────────────────────────────────────────
  // proposal_decide：只有这里能让提议落地
  // ────────────────────────────────────────────────────────────
  ctx.tools.register({
    name: 'proposal_decide',
    description: '作者对一条建议表态：接受 / 否决 / 撤回。**接受时才会真正写进设定或正文。**'
      + '否决必须带作者原话理由——否决史是他立场的一部分，将来要拿来避免重复提。',
    parameters: {
      id: { type: 'string', required: true, description: 'proposal_write 返回的 id。' },
      decision: { type: 'string', required: true, description: 'accept（接受）/ reject（否决）/ withdraw（自己撤回）。' },
      decided_reason: { type: 'string', description: '作者的原话。reject 时**必填**，照抄不要加工。' },
    },
    output: {
      schema: {
        type: 'object', additionalProperties: false, required: ['ok', 'id', 'status'],
        properties: {
          ok: { type: 'boolean' }, id: { type: 'string' }, status: { type: 'string' },
          settingId: { type: 'string' }, detail: { type: 'string' },
        },
      },
      render: (_args: unknown, value: unknown) => {
        const body = value as { detail?: string }
        return [{ type: 'text', text: body.detail ?? '已记录。' }]
      },
    },
    async execute(args: unknown): Promise<unknown> {
      const input = (args ?? {}) as Record<string, unknown>
      const id = String(input.id ?? '').trim()
      const decision = String(input.decision ?? '').trim()
      const reason = String(input.decided_reason ?? '').trim()
      if (id === '') throw new Error('id 必须给')
      if (!['accept', 'reject', 'withdraw'].includes(decision)) {
        throw new Error('decision 只能是 accept / reject / withdraw')
      }
      if (decision === 'reject' && reason === '') {
        throw new Error('reject 时必须给 decided_reason（作者原话）——没有理由的否决，将来没法避免重犯')
      }

      const pg = needPg('定不了')

      const rows = await pg.query(
        `select id, novel_id, kind, anchor_chapter, anchor_para_from, target_id, payload, status
           from proposal where id = $1`, [id])
      const row = rows[0]
      if (row === undefined) throw new Error(`找不到建议 ${id}`)
      const status = String(row.status ?? '')
      if (status !== 'proposed') throw new Error(`${id} 当前是 ${status}，只有 proposed 能表态`)

      const nextStatus = decision === 'accept' ? 'accepted' : (decision === 'reject' ? 'rejected' : 'withdrawn')
      const now = Date.now()
      const novel = String(row.novel_id ?? '')
      const kind = String(row.kind ?? '')
      const payloadRaw = row.payload
      const payload = (typeof payloadRaw === 'string'
        ? JSON.parse(payloadRaw) : (payloadRaw ?? {})) as Record<string, unknown>

      let settingId: string | undefined

      /**
       * **patch 走落盘，setting/promote 走记账**（2026-12-03）。
       *
       * 原来这里对 patch 直接抛"落盘还没实现"——诚实，但等于承认：
       * 这套提案-确认机制对正文一文不值，她提的所有改动建议都只能停在卡上。
       *
       * 现在 patch 交给 `commitPatch`：备份、按段位替换、重入库、留版本。
       * 注意这条路**只有作者能走到**——`proposal_decide` 不在她的工具白名单里，
       * 所以"落盘"始终是人的动作，不是她的。
       */
      if (decision === 'accept' && kind === 'patch') {
        const done = await commitPatch(pg, id)
        return { ok: true, id, status: 'accepted', detail: done.detail }
      }
      if (decision === 'accept') {
        if (!(SETTING_KINDS as readonly string[]).includes(kind)) {
          // delete 类仍无落盘路径：删正文是另一件需要单独设计的事（撤什么、留什么）。
          throw new Error(`kind=${kind} 的落盘还没实现——现在能落盘的是 patch（正文）/ setting / promote。`
            + `这条建议可以先留着（状态仍是 proposed）。`)
        }
        const subject = String(payload.subject ?? '').trim()
        const attr = String(payload.attr ?? '').trim()
        const value = String(payload.value ?? '').trim()
        const chapterFrom = Number(payload.chapter_from)
        const chapterTo = payload.chapter_to === undefined || payload.chapter_to === null || payload.chapter_to === ''
          ? null : Number(payload.chapter_to)
        if (!Number.isInteger(chapterFrom) || chapterFrom < 1) {
          throw new Error('payload.chapter_from 必须是 ≥1 的整数')
        }

        // 正文是既成事实：新值从第 N 章生效，旧值封到第 N−1 章。**不删旧记录。**
        await pg.query(
          `update setting set chapter_to = $4
            where novel_id = $1 and subject = $2 and attr = $3
              and (chapter_to is null or chapter_to >= $5)`,
          [novel, subject, attr, chapterFrom - 1, chapterFrom])

        settingId = `s|${novel}|${now.toString(36)}`
        await pg.query(
          `insert into setting (id, novel_id, kind, subject, attr, value, chapter_from, chapter_to, source_ref)
           values ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
          [settingId, novel, String(payload.kind ?? 'person'), subject, attr, value,
            chapterFrom, chapterTo, `proposal:${id}`],
        )

        // 若是从工作记忆晋升来的，把那条标成 promoted 并指过来
        const workshopId = String(row.target_id ?? '').trim()
        if (kind === 'promote' && workshopId !== '') {
          await pg.query(
            `update workshop set status = 'promoted', promoted_to = $2
              where id = $1 and status = 'active'`, [workshopId, settingId])
        }
      }

      await pg.query(
        `update proposal set status = $2, decided_at = $3, decided_by = 'author', decided_reason = $4
          where id = $1`,
        [id, nextStatus, now, reason === '' ? null : reason],
      )

      const tail = decision === 'accept'
        ? `已落地到设定 ${settingId ?? ''}（第 ${String(payload.chapter_from ?? '')} 章起为真）`
        : decision === 'reject' ? `已否決。作者原话：${reason}` : '已撤回'
      return { ok: true, id, status: nextStatus, ...(settingId === undefined ? {} : { settingId }), detail: `${id}：${tail}` }
    },
  })

  // ────────────────────────────────────────────────────────────
  // proposal_list
  // ────────────────────────────────────────────────────────────
  ctx.tools.register({
    name: 'proposal_list',
    description: '列出建议。默认只看还没表态的（proposed）——那些是**悬着等你定的**。',
    parameters: {
      novel: { type: 'string', required: true, description: '作品 id。' },
      status: { type: 'string', description: 'proposed（默认）/ accepted / rejected / withdrawn / all。' },
      limit: { type: 'number', description: '最多几条，默认 20。' },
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
              required: ['id', 'kind', 'status', 'rationale'],
              properties: {
                id: { type: 'string' }, kind: { type: 'string' }, status: { type: 'string' },
                rationale: { type: 'string' }, anchor: { type: 'string' }, decidedReason: { type: 'string' },
              },
            },
          },
        },
      },
      render: (_args: unknown, value: unknown) => {
        const items = (value as { items?: { id: string; kind: string; status: string; rationale: string; anchor?: string }[] }).items ?? []
        if (items.length === 0) return [{ type: 'text', text: '没有待定的建议。' }]
        return [{
          type: 'text',
          text: items.map(i => `[${i.status}] ${i.id}（${i.kind}）${i.anchor === undefined ? '' : ` @${i.anchor}`}\n  ${i.rationale}`).join('\n'),
        }]
      },
    },
    async execute(args: unknown): Promise<unknown> {
      const input = (args ?? {}) as Record<string, unknown>
      const novel = String(input.novel ?? '').trim()
      if (novel === '') throw new Error('novel 必须给')
      const asked = String(input.status ?? 'proposed').trim()
      const limit = optInt(input.limit) ?? 20

      const pg = needPg('查不了')
      const params: unknown[] = [novel]
      let where = 'novel_id = $1'
      if (asked !== 'all') {
        params.push(asked)
        where += ` and status = $${params.length}`
      }
      params.push(Math.min(50, Math.max(1, limit)))

      const rows = await pg.query(
        `select id, kind, status, rationale, anchor_chapter, anchor_para_from, decided_reason
           from proposal where ${where} order by created_at desc limit $${params.length}`, params)

      return {
        ok: true,
        items: rows.map(row => {
          const chapter = row.anchor_chapter === null || row.anchor_chapter === undefined ? '' : `第${String(row.anchor_chapter)}章`
          const para = row.anchor_para_from === null || row.anchor_para_from === undefined ? '' : `段${String(row.anchor_para_from)}`
          const anchor = `${chapter}${para}`
          return {
            id: String(row.id ?? ''), kind: String(row.kind ?? ''), status: String(row.status ?? ''),
            rationale: String(row.rationale ?? ''),
            ...(anchor === '' ? {} : { anchor }),
            ...(row.decided_reason === null || row.decided_reason === undefined ? {} : { decidedReason: String(row.decided_reason) }),
          }
        }),
      }
    },
  })

  // ────────────────────────────────────────────────────────────
  // note_write：观察与提问（永不改正文）
  // ────────────────────────────────────────────────────────────
  ctx.tools.register({
    name: 'note_write',
    description: '记一条观察或提问，**它绝不改动正文**。'
      + '作者说"这里有点闷"这类话时用它——专业流程里这种话只产生一条批注，不产生改动。'
      + 'text 要写可验证的东西（"这一段 14 句里 11 句是对话"），不要写评价（"写得不好"）。',
    parameters: {
      novel: { type: 'string', required: true, description: '作品 id。' },
      kind: { type: 'string', required: true, description: 'observation（我数出来/看到的事实）/ query（我要问作者）/ risk（会出问题的隐患）。' },
      text: { type: 'string', required: true, description: '观察到的内容。可验证，不评价。' },
      chapter: { type: 'number', description: '第几章。' },
      para_from: { type: 'number', description: '从第几段。' },
      para_to: { type: 'number', description: '到第几段（含）。' },
      suggestion: { type: 'string', description: '建议下一步。可以为空——空就只是提问。' },
    },
    output: {
      schema: {
        type: 'object', additionalProperties: false, required: ['ok', 'id'],
        properties: { ok: { type: 'boolean' }, id: { type: 'string' }, detail: { type: 'string' } },
      },
      render: (_args: unknown, value: unknown) => {
        const body = value as { detail?: string }
        return [{ type: 'text', text: body.detail ?? '已记下。' }]
      },
    },
    async execute(args: unknown): Promise<unknown> {
      const input = (args ?? {}) as Record<string, unknown>
      const novel = String(input.novel ?? '').trim()
      const kind = String(input.kind ?? '').trim()
      const text = String(input.text ?? '').trim()
      if (novel === '' || text === '') throw new Error('novel 与 text 都必须给')
      if (!['observation', 'query', 'risk'].includes(kind)) {
        throw new Error(`kind 只能是 observation / query / risk，收到「${kind}」`)
      }
      const pg = needPg('记不下')
      const id = await newId('n', novel)
      const suggestion = String(input.suggestion ?? '').trim()
      await pg.query(
        `insert into note (id, novel_id, chapter, para_from, para_to, kind, text, suggestion, status, created_at)
         values ($1,$2,$3,$4,$5,$6,$7,$8,'open',$9)`,
        [id, novel, optInt(input.chapter), optInt(input.para_from), optInt(input.para_to),
          kind, text, suggestion === '' ? null : suggestion, Date.now()],
      )
      return { ok: true, id, detail: `已记下${kind === 'query' ? '问题' : '观察'} ${id}：${text}` }
    },
  })

  // ────────────────────────────────────────────────────────────
  // note_resolve
  // ────────────────────────────────────────────────────────────
  ctx.tools.register({
    name: 'note_resolve',
    description: '处理一条批注：作者回答了 / 已经处理掉 / 不再管它。关掉时要留作者原话。',
    parameters: {
      id: { type: 'string', required: true, description: 'note_write 返回的 id。' },
      status: { type: 'string', required: true, description: 'answered（作者回答了）/ resolved（处理了）/ dropped（不管了）。' },
      answer: { type: 'string', description: '作者的回答原话。answered 时必填。' },
    },
    output: {
      schema: {
        type: 'object', additionalProperties: false, required: ['ok', 'id', 'status'],
        properties: { ok: { type: 'boolean' }, id: { type: 'string' }, status: { type: 'string' }, detail: { type: 'string' } },
      },
      render: (_args: unknown, value: unknown) => {
        const body = value as { detail?: string }
        return [{ type: 'text', text: body.detail ?? '已处理。' }]
      },
    },
    async execute(args: unknown): Promise<unknown> {
      const input = (args ?? {}) as Record<string, unknown>
      const id = String(input.id ?? '').trim()
      const status = String(input.status ?? '').trim()
      const answer = String(input.answer ?? '').trim()
      if (id === '') throw new Error('id 必须给')
      if (!['answered', 'resolved', 'dropped'].includes(status)) {
        throw new Error('status 只能是 answered / resolved / dropped')
      }
      if (status === 'answered' && answer === '') throw new Error('answered 时必须给 answer（作者原话）')

      const pg = needPg('改不了')
      const hit = await pg.query('select id, status from note where id = $1', [id])
      const current = hit[0]
      if (current === undefined) throw new Error(`找不到批注 ${id}`)

      await pg.query(
        `update note set status = $2, answer = $3, closed_at = $4 where id = $1`,
        [id, status, answer === '' ? null : answer, Date.now()],
      )
      return { ok: true, id, status, detail: `批注 ${id} 已标为 ${status}` }
    },
  })
}
