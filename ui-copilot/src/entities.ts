/**
 * 实体名册：左侧列表里的"人"与"团队"。
 *
 * 单位不是会话，也不是 agent 类型，而是**我要跟谁说话**：
 * 掌柜（店里的人）、陪伴（朋友）、律师/财务（专业搭档）、
 * 软件开发团队/商业包装团队/视频制作团队/剧本写作团队（团队实体）。
 *
 * 每个实体固定一个 `id`，长期记忆、审计、预算都往这个 id 上挂——
 * 会话只是它的对话记录，换多少次对话，都还是同一个人。
 *
 * @module dsh-plugin-ui-copilot/entities
 */

import { visibleShopkeeperTools } from './workshop-tune.js'

/**
 * 实体的种类：掌店的人 / 一个人 / 一个团队 / **请来的专家**。
 *
 * `expert` 与前三者不同：前三是平台自带的角色，`expert` 是老板自己造出来、
 * 从货架请回来的。它的真相不在这张静态名册里，而在货架上那张卡
 * （人设、能力、边界都随出厂记录走）——这里只负责把它翻译成"可以说话的人"。
 */
export type EntityKind = 'shopkeeper' | 'person' | 'team' | 'expert'

/** 右侧面板的类型：多态，按实体决定。 */
export type RightPanelKind = 'store' | 'tasks' | 'presence' | 'profile'

/** 名册里的一个实体。 */
export interface Entity {
  /** 稳定标识：记忆、审计、预算都挂这里，**不用 sessionId**。 */
  readonly id: string
  readonly name: string
  /** 左栏头像：先用两个字的缩写，之后可换图。 */
  readonly initial: string
  readonly kind: EntityKind
  /** 一句话说清它是干什么的，左栏悬停/第二行用。 */
  readonly role: string
  /** 这个实体右侧显示什么。 */
  readonly rightPanel: RightPanelKind
  /**
   * **它自己的业务页面**（独立路由）。
   *
   * 空串表示"这个人没有专门的台子"——只说话、只动手，不需要一个页面。
   * 有值就是一条真路由，前端口客卡据此多一个「打开」。
   */
  readonly page?: string
  /**
   * **岗位身份**（`writing` / `admin` …）。
   *
   * 2026-12-13 00:3x。有些行为按"岗位"分，不按"类型"分：
   * 写作说明只给写作助理，不给所有 `task`（侦察兵也是 task）。
   * 判据用这个字段，不用 `purpose`。
   */
  readonly roleId?: string
  /** 允许使用的工具；空数组表示"只能说话"。 */
  readonly tools: readonly string[]
  /**
   * 出厂时写下的人设（只有 `expert` 有）。
   *
   * 为什么挂在实体上而不是去查货架：老板跟他说第一句话时，
   * 该用的是**出厂那一刻**的她，而不是"某个叫这名字的人"——
   * 货架上同名卡会被替换，但这一轮对话里的人必须自洽。
   */
  readonly persona?: string
  /**
   * 他动不了哪儿（出货时设的目录范围）。
   *
   * 为什么挂在实体上：跟老板说话的是现场造的那具身体，它得知道自己的边界。
   * 原来这条只在出货那一瞬间有效，一开口就丢了。
   */
  readonly allowedPaths?: readonly string[] | undefined
  /**
   * 这个人走哪条循环。
   *
   * - `work`      被叫一次动一次。没有"上次"，也不需要有。
   * - `companion` 有心跳：该不该自己开口由他自己判断。有情绪、有身体、有关系。
   * - `crew`      **手艺人**：有长期记忆（记得自己写过什么、这个人上一场什么样），
   *               但没有情绪和身体，也不主动找人说话。
   *
   * 为什么需要第三种（2026-11-23 定）：
   * 编剧和导演如果是 `work`，"被叫一次动一次"，就没有"上次"——
   * 而**人物弧光就是"变了"，变化要靠记得住上一个版本才看得出来**。
   * 又不能给它们 `companion` 那 27 个人格字段：编导要的是**审美**（受不了什么样的戏），
   * 不是依恋（怎么依附人）。那是两回事。
   */
  readonly purpose?: 'work' | 'companion' | 'crew' | 'task'
}

/**
 * **谁配有自己的日子**（2026-12-16 修，鲁班）。
 *
 * `companion` 有心跳：睡不着会醒、心里空了会找人、肚子饿了会吃；
 * `work` / `crew` / `task` 是"被叫一次动一次"的岗位（见上面 `purpose` 的说明），
 * 没有身体、没有欲望、也没有被时间推着走的心跳。
 *
 * 为什么单拎成一个函数：启动循环、`companionTick`、`expert/say` 三处都用同一个判据。
 * 原来三处都没判 purpose，于是任务型（司墨、侦察兵）也被装上了心跳、跑了 desires。
 */
export function hasOwnDay(purpose: Entity['purpose']): boolean {
  return purpose === 'companion'
}

/** 启动时该装心跳的那些人：名册里只挑陪伴型（work / crew / task 一个都不给）。 */
export function heartbeatEntities<T extends { readonly name: string; readonly purpose?: Entity['purpose'] }>(
  rows: readonly T[],
): readonly T[] {
  return rows.filter(row => hasOwnDay(row.purpose))
}

/**
 * 这一轮该不该因为记忆官翻到了东西（`block` 非空）而收走 `memory_recall`。
 *
 * 只有陪伴型有记忆官那条管线；任务型/干活型的 `officer.block` 永远是空的，
 * 不该因为一个不成立的判据把它自己的记忆检索手收掉。
 */
export function dropsMemoryRecall(purpose: Entity['purpose'], officerBlock: string): boolean {
  return hasOwnDay(purpose) && officerBlock !== ''
}

/**
 * 把货架上的一张卡，变成一个**可以说话的人**。
 *
 * 这是"身份归一"的落点：专家不在静态名册里，但左栏点他、对话给他、
 * 记忆挂他，用的必须是同一个 id（`expert:<名字>`）与同一份真相（出货记录）。
 * 少了对这一条，就会出现"左栏有他、点开没他"——实测出现过。
 *
 * @param row - 货架记录（出厂时写下的名字、工具、人设）。
 * @returns 名册里那个形状的实体。
 */
export function expertEntity(row: {
  readonly name: string
  readonly roleId?: string | undefined
  readonly tools?: readonly string[] | undefined
  readonly persona?: string | undefined
  readonly allowedPaths?: readonly string[] | undefined
  readonly purpose?: 'work' | 'companion' | 'crew' | 'task' | undefined
}): Entity {
  const name = row.name.trim()
  const persona = typeof row.persona === 'string' && row.persona.trim() !== '' ? row.persona : undefined
  /**
   * 第二行那句"他是干什么的"，从他出厂的人设里取第一句。
   * 取不到就退回岗位名——**不编**。写一句编的介绍比空着更糟：
   * 老板会拿它当事实。
   */
  const firstLine = persona?.split(/[。\n]/).map(line => line.trim()).find(line => line !== '') ?? ''
  return {
    id: `expert:${name}`,
    name,
    initial: name.slice(0, 1) || '人',
    kind: 'expert',
    role: firstLine === '' ? `我请来的${row.roleId ?? '专家'}` : firstLine.slice(0, 24),
    /**
     * **岗位身份要带出去。**
     *
     * 2026-12-13 00:2x：`/copilot/entity/say` 里靠 `entity.roleId === 'writing'`
     * 判断"要不要注入写作说明"，而这里原来**收了 `row.roleId` 却不往外传**——
     * 于是那个判断永远为假，所有专家都掉进下面那一支（通用台词）。
     *
     * 反过来也踩过：拿 `purpose === 'task'` 当判据，把侦察兵也当成了司墨。
     * **一个字段收进来不用，比没收更坑——你以为它在，其实一直是 undefined。**
     */
    ...(row.roleId === undefined ? {} : { roleId: row.roleId }),
    /**
     * **右侧给她看什么。**
     *
     * 原来这里写死 `'profile'`，于是 `EntityPanel` 里那个 `presence` 分支
     * （"陪伴看形象"）**从来没执行过**——2026-11-23 22:05 要给三个陪伴型
     * 上定妆图时才发现：图接好了，可面板走的是"档案"，脸根本不显示。
     *
     * 陪人型看形象，干活的看档案。
     */
    /**
     * **右侧面板按"他是干什么的"分。**
     *
     * ⚠ 2026-12-13 00:5x 我在这里犯过一个错，老板当场叫停：
     * "别乱改，陪伴型 agent 和任务型 agent 的逻辑是不一样的，你可以先去看看哲学基座。"
     *
     * 我原来写的是 `purpose === 'task' ? 'prospect'`——**可 `task` 不是侦察兵专用的**，
     * 司墨也是 `task`（roleId=writing，34 只手）。那一条会**把司墨也塞进侦察兵的面板**。
     *
     * 陪伴型（companion）走 `presence`：那是"她此刻在哪、身上什么样"，属于此在在世。
     * 其余走 `profile`：那是"他能干什么"，属于手边的东西。
     * **这两条不是配色差异，是基座里两种不同的存在方式。** 不能拿它当分流开关。
     *
     * 需要自己台子的岗位，用记录上的 `rightPanel` 显式声明（see 下面的 override）。
     */
    rightPanel: (row as { rightPanel?: RightPanelKind }).rightPanel
      ?? (row.purpose === 'companion' ? 'presence' : 'profile'),
    /**
     * **它自己的页面。每个 agent 的业务逻辑不一样，所以只能一个 agent 一条路由。**
     *
     * 老板 12-12 22:2x 的原话：
     * "肯定也是走独立路由啊，你想想看，每个 agent 的业务逻辑都不一样的啊，
     *  只有独立路由才是多态的。"
     *
     * 所以不是往 `rightPanel` 里加枚举值——那是个闭集，加一个值就得改前端一次，
     * 而且那一格有自己的语义（陪伴型=`presence` 是在世存在，其余=`profile` 是手边的东西），
     * 拿它装"这个人的业务台子"就把两件事搅一起了。
     *
     * 现在：记录上写 `page`，没有就按 `roleId` 兜一个，再没有就是空（纯对话型）。
     */
    page: (row as { page?: string }).page
      ?? (row.roleId === 'writing' ? '/copilot/writing' : ''),
    tools: row.tools ?? [],
    ...persona === undefined ? {} : { persona },
    ...row.allowedPaths === undefined || row.allowedPaths.length === 0 ? {} : { allowedPaths: row.allowedPaths },
    ...row.purpose === undefined ? {} : { purpose: row.purpose },
  }
}

/**
 * 团队实体为什么带 `team_task_*`：**右侧那一栏是任务队列**。
 *
 * 名册里没有这两把工具，团队就只能在嘴上说"我盯着呢"，右边永远空着——
 * 那不是"还没做"，那是"做不了却说做了"。能力写在人身上，界面才有东西可看。
 */
/**
 * 默认名册。
 *
 * 一个陪伴 + 一组工作搭档与团队——**不是一堆聊天机器人**。
 * 顺序按使用频率排，掌柜永远第一：进店先见掌柜。
 */
export const DEFAULT_ENTITIES: readonly Entity[] = [
  {
    id: 'shopkeeper',
    // 名字是老板给的：作坊叫「鲁班作坊」，里面的人就是鲁班
    name: '鲁班',
    initial: '鲁',
    kind: 'shopkeeper',
    role: '作坊主人，先问他',
    rightPanel: 'store',
    /**
     * 掌柜的手：**只有店里的三样**（指货、开单、报价）。
     *
     * 他没有文件系统的手——写不了文件、跑不了命令，这是岗位边界不是缺陷；
     * 但一个只能靠嘴指路的掌柜是残废的，所以给他"店里的手"。
     * 这三样对别人不开放：律师的白名单里没有它们。
     */
    tools: ['shop_point', 'shop_order', 'shop_order_list', 'shop_order_update', 'shop_quote', 'entity_handoff', 'staff_hire', 'staff_dismiss', 'workshop_list', 'workshop_read', 'workshop_search', 'workshop_capabilities', 'shop_memo', 'workshop_draft', 'workshop_stage', 'workshop_commit', 'workshop_rollback', 'workshop_recipe', 'workshop_tune', 'workshop_patch', 'workshop_run', 'workshop_log', 'workshop_probe', 'workshop_restart', 'tool_search', 'self_get', 'self_note', 'self_update', 'self_log'],
  },
  {
    id: 'companion-huangrong',
    name: '黄蓉',
    initial: '蓉',
    kind: 'person',
    role: '陪你说话的人',
    rightPanel: 'presence',
    tools: [],
  },
  {
    id: 'lawyer',
    name: '律师',
    initial: '律',
    kind: 'person',
    role: '合同、条款、风险',
    rightPanel: 'profile',
    tools: ['working_directory', 'entity_handoff'],
  },
  {
    id: 'finance',
    name: '财务',
    initial: '财',
    kind: 'person',
    role: '账目、成本、预算',
    rightPanel: 'profile',
    tools: ['working_directory', 'entity_handoff'],
  },
  {
    id: 'team-software',
    name: '软件开发团队',
    initial: '开',
    kind: 'team',
    role: '需求到上线',
    rightPanel: 'tasks',
    tools: ['working_directory', 'team_task_create', 'team_task_list', 'entity_handoff'],
  },
  {
    id: 'team-brand',
    name: '商业包装团队',
    initial: '包',
    kind: 'team',
    role: '定位、文案、对外表达',
    rightPanel: 'tasks',
    tools: ['team_task_create', 'team_task_list', 'entity_handoff'],
  },
  {
    id: 'team-video',
    name: '视频制作团队',
    initial: '视',
    kind: 'team',
    role: '脚本到成片',
    rightPanel: 'tasks',
    tools: ['working_directory', 'team_task_create', 'team_task_list', 'entity_handoff'],
  },
  {
    id: 'team-script',
    name: '剧本写作团队',
    initial: '剧',
    kind: 'team',
    role: '故事、分场、对白',
    rightPanel: 'tasks',
    tools: ['team_task_create', 'team_task_list', 'entity_handoff'],
  },
  /**
   * **短剧剧组。**
   *
   * 跟上面两个按岗位切开的团队不同：剧组的产出是**一条片子**，
   * 而不是"剧本"或"视频片段"。所以它必须有一条龙的人，
   * 而且必须有一个人对"整条片子"负责——那人叫制片。
   *
   * 为什么把它做成一个 team 而不是新概念：
   * 平台已经有 `kind: 'team'`、`team_task_*`、`rightPanel: 'tasks'`、
   * `entity_handoff`。**不发明新东西。**
   *
   * 它跟`team-script` / `team-video` 的关系是**总包与分包**：
   * 剧组的编剧组可能就是剧本团队那套人，制片组可能就是视频团队那套人。
   * 但**签合同的对象是剧组**——剧本和视频之间隔着分镜、定妆、配音，
   * 切开之后没人对成片负责。
   */
  {
    id: 'team-drama',
    name: '短剧剧组',
    initial: '戏',
    kind: 'team',
    role: '一个故事到一条片子',
    rightPanel: 'tasks',
    /**
     * 剧组的手：开任务、看任务、把活转给具体的人、读写片子的工作目录。
     *
     * **不给成品能力**（不能直接调视频模型）：那是"美术组"和"视频组"的手，
     * 剧组这一层只管"拆活、派活、验收"。
     * 一个人又当导演又自己打灯，就没人盯监视器了。
     */
    tools: ['working_directory', 'team_task_create', 'team_task_list', 'team_task_get', 'team_task_update', 'entity_handoff'],
  },
]

/**
 * **剧组的岗位。**
 *
 * 跟"门客"不是一回事：门客是**人**（有记忆、会长大），岗位是**活**（干完就散）。
 * 一个人可以同时是"李师师"（门客）和"这部戏的女主角"（岗位）。
 *
 * 写在这里而不是散落在代码里，是因为这五个岗位的**交接物**是整条流水线的骨架：
 * 谁交给谁、交的是什么、下一环凭什么开工——这些不定义清楚，
 * 五个 agent 就是五个人各说各话。
 */
export interface CrewRole {
  readonly id: string
  readonly name: string
  /**
   * 他走哪条循环。**这一项是这个岗位最要紧的定义**，比"干什么"更要紧。
   *
   * - `crew`      编导：要"上次"，不要"讨好"
   * - `work`      场记/摄影/美术/剪辑/制片：被叫一次动一次
   * - `companion` 演员：他是门客本人，不是雇来的
   */
  readonly purpose: 'crew' | 'work' | 'companion'
  /** 这个岗位**记得什么**。空串表示不需要记忆（干完就散）。 */
  readonly remembers: string
  /** 这一环交给下一环的**具体东西**（文件名，不是形容词）。 */
  readonly hands: string
  /** 凭什么算这一环干完了。 */
  readonly done: string
  /** 这一环最容易出的错。 */
  readonly pitfall: string
}

/**
 * **剧组的岗位。**
 *
 * 跟"门客"不是一回事：门客是**人**（有记忆、会长大），岗位是**活**。
 * 一个人可以同时是"李师师"（门客）和"这部戏的女主角"（岗位）。
 *
 * ## 为什么七个岗位分三种 purpose（2026-11-23 定）
 *
 * 老板的原话：**"技术岗位，就是做任务的那种 agent，只有演员这一类才是要陪伴型
 * 这种特质才能真的表演的像人。"** 后来又加了一句更狠的：
 * **"延续性这个东西绝对不是技术岗位的 agent 能干的事情。"**
 *
 * 于是分三种：
 *
 * | 谁 | purpose | 为什么 |
 * |---|---|---|
 * | 编导 | `crew` | 人物弧光靠"记得住上一个版本"；但没有情绪、不讨好 |
 * | 场记/摄影/美术/剪辑/制片 | `work` | 交办→干完→交差，不需要"上次" |
 * | 演员 | `companion` | 有情绪有记忆，对情境真反应 |
 *
 * ## 编剧和导演为什么是一个人
 *
 * 外面（WanPE, arXiv 2609.30221）说得明白：视频生成
 * "**begins in text space by authoring a cinematic screenplay**"——
 * 台词和画面词在**同一个文本空间**里，只是收信人不同：
 * 一个写给演员（LLM），一个写给视频模型。
 *
 * 所以不是两个艺术家，是**一个脑子写两种字**。分成两个人，就多一道交接；
 * 而"话传三遍必变形"的亏我们吃过。
 */
export const CREW_ROLES: readonly CrewRole[] = [
  {
    id: 'director',
    name: '编导',
    purpose: 'crew',
    remembers: '每个角色说过什么、什么脾气、上一场为什么那样反应；哪些处理试过不行',
    hands: 'story.json（情境）+ shots.json（画面词）',
    done: '每一场都写清"在哪、什么光、谁在、他心里憋着什么"，且**没有一句替演员写的台词**',
    pitfall: '替演员写台词，或者把画面写成情绪（"她很难过"——视频模型一个字都画不出来）',
  },
  {
    id: 'script',
    name: '场记',
    purpose: 'work',
    remembers: '',
    hands: 'notes.md（连续性簿：衣、物、光、位置，按镜号记）',
    done: '每一镜的延续项都对得上上一镜：碗在哪只手、窗外是白天还是黑了、衣领敞着还是扣着',
    pitfall: '只记"重要的事"——观众盯的恰恰是碗的位置这种小事',
  },
  {
    id: 'camera',
    name: '摄影',
    purpose: 'work',
    remembers: '',
    hands: 'shots.json 里的景别、运动、构图三项',
    done: '每一镜都能被视频模型听懂：景别从五档里选、运动写具体、构图说清人在画面哪一侧',
    pitfall: '写"有电影感"——那不是参数，是感想',
  },
  {
    id: 'art',
    name: '美术',
    purpose: 'work',
    remembers: '',
    hands: '角色定妆图 + 场景图（assets/，全片复用）',
    done: '同一个角色在不同场景里是同一张脸（靠同一张 reference，不靠提示词）',
    pitfall: '每镜重新描述一遍长相——二十个镜头二十个人',
  },
  {
    id: 'video',
    name: '视频',
    purpose: 'work',
    remembers: '',
    hands: '每镜 3 个候选 mp4（cands/）',
    done: '每段都对得上镜头表那一行，且首帧就是定妆图那张脸',
    pitfall: '自由发挥——多加一个动作，脸就飘了',
  },
  {
    id: 'cut',
    name: '剪辑',
    purpose: 'work',
    remembers: '',
    hands: '成片 mp4 + 字幕',
    done: '台词时长跟镜头时长对得上、转场不突兀、总时长对得上',
    pitfall: '只拼不剪——镜头之间没有呼吸',
  },
  {
    id: 'producer',
    name: '制片',
    purpose: 'work',
    remembers: '',
    hands: '进度表 + 每镜的验收结论',
    done: '每个镜头都有"过"或"重拍"的明确结论，没有"差不多"',
    pitfall: '自己下场改剧本或改画面——那就没人盯全片了',
  },
  {
    id: 'actor',
    name: '演员',
    purpose: 'companion',
    remembers: '他跟我之间发生过什么；这场之前我心里是什么状态',
    hands: '台词 + 停顿 + 真实时长（落进 run.json 的 actor 那一栏）',
    done: '**没有判据**——她不是你雇来交差的，她只负责在这场情境里真反应',
    pitfall: '照着别人写好的句子念，那就成了配音',
  },
]

/** 按 id 取实体。 */
export function entityById(id: string): Entity | undefined {
  return tuneEntity(DEFAULT_ENTITIES.find(entity => entity.id === id))
}

/** 名册 + 每个实体右侧该显示什么，供左栏与右侧面板共用。 */
export function entityRoster(): readonly Entity[] {
  return DEFAULT_ENTITIES.map(entity => tuneEntity(entity) as Entity)
}

/** P4：鲁班的手面可被他自己在门禁下开关（只作用于里间可选工具，见 workshop-tune.ts）。 */
function tuneEntity(entity: Entity | undefined): Entity | undefined {
  if (entity === undefined || entity.id !== 'shopkeeper') return entity
  return { ...entity, tools: visibleShopkeeperTools(entity.tools) as readonly string[] }
}
