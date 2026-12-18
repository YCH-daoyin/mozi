/**
 * **上下文的全集：81 个候选段，各自落在哪一格、怎么加载。**
 *
 * 2026-12-13。老板两次判词逼出来的：
 *
 *   "我们的这个陪伴型agent的要旨就是精细化智能化构建上下文。"
 *   "你罗列的这些都不能清晰的划分范畴。给我的感觉就是想一出是一出。"
 *
 * 第二句是病根：我拿"硬装 / 按需 / 派生"当第一刀。**那是加载策略，是结果，不是范畴。**
 * 按它切，`world`（世界地基）和 `place`（她此刻在哪）会落进同一堆——
 * 切完看着像一堆零件，就是"想一出是一出"的来处。
 *
 * 所以第一刀按基座 §3 操心三重结构来（曾在 / 当前 / 将来），
 * 它**穷尽且互斥**：任何一段上下文只能落在一格，落不进去说明还没想清它是什么。
 * 第二刀才是加载策略（常驻 / 按需 / 派生）——它是**属性**，不是范畴。
 *
 * 这张表是"不遗漏"的地基（基座 §16.5）：
 * **没进提示词的段，必须在这张表里查得到、并且说得出"这轮为什么不亮"。**
 *
 * ## 表外的一块（§45 红队定，2026-12-16 20:4x）
 *
 * `past.persona.template` **不补进这张表**：它不是段，是 `past.persona` 的**文案模板**——
 * `companion-persona.ts` 直接 `blockOf('past.persona.template')` 拿它、把 `{name}` 填进去，
 * 拼完就是 `past.persona` 那一段（私聊有、屋里没有）。给它单开一行会让切脉报「这行没亮」的假缺。
 * 它永远按全文读（不传 facts）；它算 `past.persona` 的来路，记在 `past.persona` 的 `today` 里。
 *
 * @module ui-copilot/context-map
 */

/** 操心三重结构：她总是已经在某一格（基座 §3）。 */
export type Slot = 'past' | 'now' | 'future'

/**
 * 加载策略。
 *
 * - `always`：每轮都在，不参与点菜。缺了她就不是"此刻的这个人"。
 * - `onDemand`：有触发条件、可空。**说不清"什么时候该亮"的，不许进这一类**。
 * - `derived`：不单独给，由别的算出来。让元 LLM 点它等于让它点结果，它没得判。
 */
export type Load = 'always' | 'onDemand' | 'derived'

/** 一个候选段。 */
export interface PartSpec {
  /** 稳定 id，与 `part(id, ...)` 里那个同名。 */
  readonly id: string
  /** 人话名字（给切脉看）。 */
  readonly name: string
  readonly slot: Slot
  readonly load: Load
  /** **现在**代码里的条件（不是理想条件）——这一栏是给老板判"该不该改"用的。 */
  readonly today: string
  /**
   * 代码里有没有给它署名（包了 `part(id, ...)`）。
   *
   * 没有署名的段，**判定不了"这轮亮没亮"**——它可能进了提示词，只是没人认领。
   * 这一栏是 P0 的进度条：`false` 的都要在后续补上 `part()`。
   * 不写就是 `false`（宁可标"未接入"，不假装已知）。
   */
  readonly signed?: boolean
}

/**
 * 全集。
 *
 * 顺序按她开口的先后排：世界 → 此刻 → 她是谁 → 对面是谁 → 去哪。
 * **不是按加载策略排**——那正是被否掉的那一刀。
 */
export const CONTEXT_PARTS: readonly PartSpec[] = [
  // ── 当前：她此刻遇上的（世界先于她） ──
  { id: 'now.world', name: '世界地基：他没有身子', slot: 'now', load: 'always', today: '每轮都给（老板 2026-11-25 定）', signed: true },
  { id: 'now.awake', name: '醒着 / 睡着', slot: 'now', load: 'always', today: '每轮都给（空串表示醒着）', signed: true },
  { id: 'now.moment', name: '此刻：元 LLM 写的她正在干什么', slot: 'now', load: 'always', today: '每轮调元 LLM 写，≤520 字', signed: true },
  { id: 'now.selfState', name: '她的此刻（selfStateText：时候/身上/心里/关系）', slot: 'now', load: 'onDemand', today: '非屋里模式给（屋里由 now.clock 与元 LLM 写的那份代替）' },
  { id: 'now.clock', name: '几点、农历、睡了几个钟头', slot: 'now', load: 'always', today: '每轮都给', signed: true },
  { id: 'now.coord', name: '他的坐标：姓/名/年龄/在哪', slot: 'now', load: 'always', today: 'coord.json，有就给', signed: true },
  /**
   * 在场的人——**按角色包里的档案说**（性别/岁数/靠什么吃饭/旁人怎么叫她）。
   *
   * 2026-12-14 加的：这段以前根本不存在。屋里还有谁，只活在 `speakInPlace`
   * 末尾临时拼的一句话里，`buildSelf` 的 `present` 三处调用全传空。
   * 于是井台那场黄蓉把李师师叫成"他"——她手里没有一条能让她用"她"的事实。
   */
  { id: 'now.people', name: '屋里还有谁（档案：性别/岁数/手艺/称谓）', slot: 'now', load: 'onDemand', today: '屋里除他以外还有人才给', signed: true },
  { id: 'now.look', name: '她的样子', slot: 'now', load: 'derived', today: '由身体与衣着算', signed: true },
  { id: 'now.place', name: '她人在哪、这儿什么样', slot: 'now', load: 'always', today: '每轮都给（最容易出错的一段）', signed: true },
  { id: 'now.talk', name: '刚才这几句', slot: 'now', load: 'onDemand', today: '有对话记录就给，最多 10 句', signed: true },
  { id: 'now.felt', name: '身上察觉到什么', slot: 'now', load: 'derived', today: '由身体信号 × 注意力算，最多 3 条', signed: true },
  { id: 'now.etched', name: '这个当口（中咒）', slot: 'now', load: 'onDemand', today: '中咒才有', signed: true },
  { id: 'now.sky', name: '天色', slot: 'now', load: 'derived', today: '由节气与钟点算', signed: true },
  { id: 'now.common', name: '今天城里（节气/天气/市集，全城同一句）', slot: 'now', load: 'always', today: '每轮都给（按日期算，全城同一句）', signed: true },
  { id: 'now.light', name: '窗纸的光', slot: 'now', load: 'derived', today: '人在外面就不给', signed: true },
  { id: 'now.noticed', name: '这会儿她留意到什么', slot: 'now', load: 'derived', today: '由欲望与地点算', signed: true },
  { id: 'now.bodyEvent', name: '身体事件（憋到不行才说一句）', slot: 'now', load: 'onDemand', today: '膀胱 ≥0.95 才出现——名字原先叫"身体的第一句"，名不副实，已改', signed: true },
  /** 她今天真做成的事（trace 里的 act_done）。原来顶着 past.mastery 的 id，与 skills 表混成一段。 */
  /** 他可能指的是哪件事（拿不准时才有）。只给「哪件/多确定/凭哪句」，问还是接是她的事。 */
  { id: 'now.guess', name: '他大概指的是哪件事', slot: 'now', load: 'onDemand', today: '元 LLM 判出「拿不准指的是哪件」才给', signed: true },
  { id: 'now.done', name: '她今天自己弄成了什么', slot: 'now', load: 'derived', today: '从 trace 的 act_done 推，每轮给三句', signed: true },
  { id: 'now.doing', name: '她手边刚做完的一件事', slot: 'now', load: 'onDemand', today: '6 小时内有 act_done 才给（trace 里最近一条，照 doingOf 那条读法）', signed: true },
  { id: 'now.urge', name: '她此刻想做什么', slot: 'now', load: 'onDemand', today: '人在外面就不给', signed: true },
  { id: 'now.fall', name: '倒在地上（饿/渴到极限，起不来）', slot: 'now', load: 'onDemand', today: '饿或渴 >= 0.96 才给', signed: true },
  { id: 'now.gossip', name: '她听人说过对方什么（流言）', slot: 'now', load: 'onDemand', today: '对面是别的成员、且她当时在场听见过才给', signed: true },
  { id: 'now.selfCare', name: '身体自护（饿了该吃）', slot: 'now', load: 'onDemand', today: '有该照看的才给', signed: true },
  { id: 'now.home', name: '屋里有什么', slot: 'now', load: 'onDemand', today: '在屋里才给', signed: true },
  { id: 'now.board', name: '门口留了什么', slot: 'now', load: 'onDemand', today: '有留言才给', signed: true },
  { id: 'now.purse', name: '钱袋', slot: 'now', load: 'onDemand', today: '带钱才给', signed: true },
  { id: 'now.debt', name: '与人之间的债（借了谁 / 谁欠她）', slot: 'now', load: 'onDemand', today: '有没还清的债才给', signed: true },
  { id: 'now.lure', name: '砖上的字', slot: 'now', load: 'onDemand', today: '砖上有字才给', signed: true },
  { id: 'now.appearance', name: '她此刻的样子', slot: 'now', load: 'derived', today: '由身体与衣着算', signed: true },
  { id: 'now.neighbours', name: '院里住着的人', slot: 'now', load: 'onDemand', today: '有邻居才给', signed: true },
  { id: 'now.gifts', name: '她收到的东西', slot: 'now', load: 'onDemand', today: '有礼物才给', signed: true },
  { id: 'now.letter', name: '有人给她留了话（抬头：谁、什么时候、是不是回她）', slot: 'now', load: 'onDemand', today: '有送到手的信才给（deliverAt 没到的不给）', signed: true },
  /**
   * 回条：她写出去的话被谁取走了。
   *
   * 2026-12-14 18:1x。原来"她读没读"只有对方自己那一侧知道（readAt），
   * 写的人永远不知道——于是"等回音"这件事在她身上根本不存在。
   * 回条不是话，是邮差的戳（kind='receipt'），也一样走一趟路。
   */
  { id: 'now.letterReceipt', name: '她写出去的话被谁取走了（回条）', slot: 'now', load: 'onDemand', today: '有回条送到才给', signed: true },
  { id: 'now.worldEvents', name: '世上正发生什么', slot: 'now', load: 'onDemand', today: '有事件才给', signed: true },

  // ── 曾在：她已经是的人 ──
  { id: 'past.persona', name: '出厂人设 + 她自己长出来的那几条', slot: 'past', load: 'always', today: '每轮都给（pack 或 experts.json）；私聊的文案模板来自表外块 past.persona.template（companion-persona 按 id 取，算这段的来路）' },
  { id: 'past.creed.base', name: '三观·从小传里认出来的底色（世界/什么更要紧/人该怎么活）', slot: 'past', load: 'always', today: 'creed.json from=backstory，空则一字不给', signed: true },
  { id: 'past.creed.lived', name: '三观·日子磨出来的增量（后来慢慢改了的）', slot: 'past', load: 'always', today: 'creed.json from=lived，空则一字不给', signed: true },
  { id: 'past.delivery', name: '她怎么说话（口癖 / 语气）', slot: 'past', load: 'always', today: '每轮都给', signed: true },
  { id: 'past.traits', name: '性情（只给她能察觉的那点）', slot: 'past', load: 'always', today: '每轮都给三句自我察觉' },
  { id: 'past.knowsRule', name: '"我知道"这件事的边界', slot: 'past', load: 'always', today: '每轮都给全文（红线，不按需）', signed: true },
  { id: 'past.rulesImage', name: '发图写法（平台说明）', slot: 'past', load: 'onDemand', today: '这一轮提到图（when=image）才给全文；否则空串、只留摘要（past.blocksIndex 常驻），missing 里可查（§45 试点）', signed: true },
  { id: 'past.humanness', name: '说话的样子（平台：怎么像人）', slot: 'past', load: 'onDemand', today: '要她写回话（heard 非空，或 mode=solo 主动在跟人说话）才给全文（when=reply）；否则空串、只留摘要，missing 里可查（§45 试点）', signed: true },
  { id: 'past.blocksIndex', name: '写法提要（context-blocks 每块一行 summary）', slot: 'past', load: 'always', today: '有摘要就给（v1 旧文件没有摘要则空，不占位）', signed: true },
  { id: 'past.memory', name: '记忆检索那一包', slot: 'past', load: 'onDemand', today: '元 LLM 判要翻才翻；查空但有货时给"翻过没翻着"', signed: true },
  { id: 'past.journal', name: '她自己的日记', slot: 'past', load: 'onDemand', today: '有日记就给（2026-12-13 起只给开头 120 字 × 2 天）', signed: true },
  { id: 'past.patterns', name: '她自己看出的规律（一到某场面就这样）', slot: 'past', load: 'onDemand', today: '有反思就给全部（实测 895 字）' },
  { id: 'past.known', name: '她走过、撞见过的规矩', slot: 'past', load: 'onDemand', today: '有就给全部（实测 325 字）', signed: true },
  { id: 'past.visited', name: '她走过的地方', slot: 'past', load: 'onDemand', today: '有进度才给', signed: true },
  { id: 'past.texts', name: '她翻到过的那几页', slot: 'past', load: 'onDemand', today: '有才给', signed: true },
  { id: 'past.lingo', name: '两人之间的黑话', slot: 'past', load: 'onDemand', today: '有才给，最多 12 句', signed: true },
  { id: 'past.mastery', name: '她会了哪些本事', slot: 'past', load: 'onDemand', today: '有熟练度才给', signed: true },
  { id: 'past.brick', name: '砖能划出字（学会之后才给）', slot: 'past', load: 'onDemand', today: '学会了才给', signed: true },
  { id: 'past.rule', name: '他要求她怎么说话', slot: 'past', load: 'onDemand', today: '有规矩才给，最多 3 条', signed: true },
  { id: 'past.relation', name: '跟他走到哪一步', slot: 'past', load: 'always', today: '每轮一句', signed: true },
  { id: 'past.impression', name: '她对他这个人的看法', slot: 'past', load: 'onDemand', today: '有看法才给', signed: true },
  /**
   * 她来往过的人。**只给账**：见过几回、说过几句、谁先开的口。
   *
   * 2026-12-14 加的。原来只有独处那条路（selfAct）末尾临时拼一小段，
   * 而且光有名字；屋里说话、私聊的时候她根本想不起"我认得的还有谁"——
   * 于是"她们有自己的朋友"这件事，只活在日志里，不活在她的脑子里。
   *
   * 「算不算朋友」不写进这一段——那是她的判断（老板 2026-12-14 17:34：
   * "你别忘记你是局外人"）。
   */
  { id: 'past.acquaintances', name: '她来往过的人（账：几回/几封信/谁先开口）', slot: 'past', load: 'onDemand', today: '有过来往才给，最多 4 个；还有几位没列，明说', signed: true },

  // ── 将来：她正往哪儿去 ──
  { id: 'future.aims', name: '她自己认下、还没做成的事', slot: 'future', load: 'onDemand', today: '有就给**全部**（实测 1979 字）', signed: true },
  { id: 'future.tasks', name: '派给她的活', slot: 'future', load: 'onDemand', today: '有就给', signed: true },
  { id: 'future.unfinished', name: '手上没做完的活（按 trace 算）', slot: 'future', load: 'onDemand', today: '有才给', signed: true },
  { id: 'future.openLoop', name: '还没了结的话头', slot: 'future', load: 'onDemand', today: '有才给', signed: true },
  { id: 'future.aboutHim', name: '关于他，你还不知道的（她自己写的缺口 + 能对上原话的线头）', slot: 'future', load: 'onDemand', today: 'about-him.json 里有她自己写的才有；空账整段不出（§49）', signed: true },
  { id: 'future.promise', name: '她答应过的事', slot: 'future', load: 'onDemand', today: '有才给', signed: true },
  { id: 'future.owed', name: '应了一声还没细说', slot: 'future', load: 'onDemand', today: '人在外面才给' },
  { id: 'now.away', name: '她人在外面', slot: 'now', load: 'onDemand', today: '在外面才给', signed: true },
  { id: 'past.blocked', name: '刚才想走近、没走成', slot: 'past', load: 'onDemand', today: '12 小时内被拦过才给', signed: true },

  // ── 将来 · 标记指令：不说"说什么"，只说"怎么说" ──
  { id: 'future.mark.about', name: '标记：看法变了怎么写', slot: 'future', load: 'always', today: '每轮都给', signed: true },
  { id: 'future.mark.todo', name: '标记：答应了怎么写', slot: 'future', load: 'always', today: '每轮都给', signed: true },
  { id: 'future.mark.act', name: '标记：真做了怎么写', slot: 'future', load: 'always', today: '每轮都给' },
  { id: 'future.mark.feel', name: '标记：被撞到了怎么写', slot: 'future', load: 'always', today: '每轮都给' },
  { id: 'future.mark.gave', name: '标记：受了 / 忍了怎么写', slot: 'future', load: 'always', today: '每轮都给' },
  { id: 'future.mark.tension', name: '标记：两样在拉你时怎么写', slot: 'future', load: 'always', today: '每轮都给' },
  { id: 'future.mark.lingo', name: '标记：黑话怎么记', slot: 'future', load: 'always', today: '每轮都给', signed: true },
  { id: 'future.mark.ent', name: '标记：新东西怎么记', slot: 'future', load: 'always', today: '每轮都给', signed: true },
  { id: 'future.mark.trip', name: '标记：出门怎么写', slot: 'future', load: 'always', today: '每轮都给' },
  { id: 'future.mark.back', name: '标记：回来怎么写', slot: 'future', load: 'always', today: '每轮都给' },
  { id: 'future.mark.noFake', name: '底线：说了不做最像假人', slot: 'future', load: 'always', today: '每轮都给', signed: true },
  { id: 'future.mark.noClaim', name: '底线：没记下来等于没记', slot: 'future', load: 'always', today: '每轮都给', signed: true },
  { id: 'future.mark.twoThings', name: '要求：这一轮你要做两件事', slot: 'future', load: 'always', today: '每轮都给' },
  { id: 'future.mark.format', name: '格式硬限（括号最多一处）', slot: 'future', load: 'always', today: '每轮都给，放最末尾' },
  { id: 'future.mark.pov', name: '视角硬限（你就是她，用"我"）', slot: 'future', load: 'always', today: '每轮都给，放最末尾' },
]

/** 按格分组（切脉按这个顺序排）。 */
export const bySlot = (): Record<Slot, readonly PartSpec[]> => ({
  now: CONTEXT_PARTS.filter(spec => spec.slot === 'now'),
  past: CONTEXT_PARTS.filter(spec => spec.slot === 'past'),
  future: CONTEXT_PARTS.filter(spec => spec.slot === 'future'),
})

/**
 * 这一轮**没出现**的段，连同它本该在的条件。
 *
 * @param seen - 这一轮真的进了提示词的段 id。
 * @returns 没出现的，按格分组之后给页面用。
 */
export const missingOf = (seen: readonly string[]): readonly PartSpec[] => {
  const has = new Set(seen)
  return CONTEXT_PARTS.filter(spec => !has.has(spec.id))
}
