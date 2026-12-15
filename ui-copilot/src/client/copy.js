/**
 * Every word the user reads in the Copilot panel — and the rules for adding more.
 *
 * ## 语气规范（写新文案前先读这一段）
 *
 * 1. **第一人称「我」，对用户称「你」。** 不写「系统」「本功能」「我们」。
 * 2. **每段先给判断，再给细节。** 「有一件事得说」在前，「因为…所以…」在后。
 *    没有判断的铺垫是说明书，不是导游。
 * 3. **一句一个意思，能短就短。** 超过 25 个字就拆；一个句子只放一个因果。
 * 4. **不许播报腔。** 「已为您」「检测到」「正在处理」「请稍候」全部禁用。
 *    写「我看了一眼」「刚才拦下来了」「你点一下就行」。
 * 5. **不确定就说不确定。** 「估不准」「这里读不到」「我不猜」比一个漂亮数字好。
 * 6. **数字后面要有一句人话。** 「已用 3.8 万」不够，要接「照这个花法今天就见底」。
 * 7. **禁止术语**：Agent / 智能体 / RBAC / 策略引擎 / 结算 / 熔断 / 降级 / 兜底 /
 *    个性化推荐。测试会拦。（「预扣」是唯一的例外：额度确认那句说的就是重载期间按最大额度
 *    计费，换词会让人不知道钱怎么走的。）
 * 8. **动词开头，不要名词堆。** 「改额度」，不写「额度调整功能」。
 * 9. **数字必须说清它量的是什么，没有数字就承认没有。** 低置信度要说清是"对你想干什么"的把握，
 *    并说明哪部分（影响面）是算出来的、可以当准；没有经过模型的方案不要编一个百分比。
 *
 * 自检：念出来像不像一个懂行的人在跟你说话。不像就重写。
 *
 * Every word the user reads on the welcome screen.
 *
 * The host returns facts; this file turns them into Chinese. Keeping it in one
 * module is deliberate: the "no jargon" rule is only enforceable if the prose is
 * in one place a reviewer can read top to bottom.
 *
 * Banned here, by policy: Agent, 智能体, RBAC, 策略引擎, 预扣, 结算, 账本（对用户时）,
 * 熔断, 降级, 兜底, "根据您的偏好". If a sentence needs one of those words to be
 * true, the sentence is wrong, not the rule.
 *
 * @module dsh-plugin-ui-copilot/client/copy
 */

/** Display name for a role: its declared business name, else the raw id + a note. */
export function roleLabels(roles) {
  return (roles ?? [])
    .map(role => (role.description === undefined || role.description === '' ? `${role.name}（未命名角色）` : role.description))
    .join('、')
}

/** `HH:MM` in the browser's timezone. */
export function formatClock(at) {
  const date = new Date(at)
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`
}

/**
 * 界面文案。**变量名带前缀，不叫 `COPY`**。
 *
 * 宿主的客户端会把多个插件的 bundle 拼进同一个脚本作用域（`/plugins/??a,b,c`），
 * 顶层 `var` 会互相踩：我们声明一个 `var COPY`，就把别人模块里的 `COPY` 遮住了，
 * 结果是别人一读就 `undefined`、整个插件连壳都装不上。名字取唯一一点，
 * 导出时再叫回 `COPY`（调用方不用改），是这里唯一的正解。
 */
const UI_COPY = {
  /** Static, so the first paint never waits for the host. */
  greeting: {
    headline: '嗨，我是你的智能副驾',
    sub: '别管底下多复杂，你直接说你想干啥就行。',
    kicker: '要是还没想好，我从这几件里挑了一件：',
  },

  footer: '点进去只是看看，最后改不改你说了算。',

  /**
   * 改额度：先是钱，然后才是配置。
   *
   * 四条硬话：确认前说清后果（所有在跑的调用、会重载）、重载中说明先预扣后可对账、
   * 生效后给撤销、没确认时明说没确认。
   */
  budgetWrite: {
    label: '改额度',
    unitHint: '整数，和账本同一个单位。',
    confirmTitle: '这会立刻改变所有正在运行的调用的额度上限，且会触发系统重载。确定吗？',
    confirmChange: (from, to) => `从 ${from} 改成 ${to}。`,
    confirm: '确定改',
    cancel: '再想想',
    pending: '系统正在应用新额度，大概需要几秒钟，这期间的调用会按最大额度先预扣，事后可对账退回。',
    applied: '✓ 已生效',
    appliedLine: (from, to) => `额度从 ${from} 变成 ${to}。`,
    appliedReload: ms => `重载用了 ${ms} 毫秒，新的上限已经按这个数在拦。`,
    appliedBlast: '注意：新额度已经低于单次预扣，接下来所有调用都会被拒。',
    undo: '撤销这次修改',
    unverified: '写进去了，但没等到生效确认',
    /** The editor case: the number lives in the profile, not in the file being edited. */
    appliedElsewhere: '这个数写在部署的 profile 配置里，编辑器里这一行不会进策略文件；上面那条水位线已经是新数。',
    unverifiedNote: '配置文件已经改了，可运行中的上限没在时限内变成新值。要不要退回原来的数？',
    refused: '这次没改成',
    errors: {
      'role-forbidden': '你这个身份不能改额度。',
      'session-required': '我分不清你现在是哪个会话，所以不敢改。',
      'role-unknown': '我分不清你现在是哪个会话，所以不敢改。',
      'budget-sharded-unsupported': '这套部署把额度分片了，改这里只会动一个节点，所以我没动。',
      'budget-inactive': '这个节点启动时没开额度（totalLimit=0），第一次得在部署配置里开。',
      'config-editor-unavailable': '改额度要写进 profile 配置，那个组件没挂上，所以我没动。',
      'entry-missing': '配置文件里找不到这个组件的条目，我不敢猜着写。',
      'total-invalid': '这个数不对：要一个非负整数。',
      'total-unchanged': '这和现在的额度一样，不用改。',
      unknown: '这次没改成，原因我没拿到。',
    },
  },

  /** 全屏看板的入口：一个小按钮，一个说法。 */
  board: {
    entry: '看板',
    hint: '全屏数据看板（新标签页打开）',
  },

  modes: {
    auto: '向导',
    manual: '手动挡',
    toManual: '切换至手动挡',
    label: '显示方式',
  },

  /**
   * 两个大区：前店卖成品，后厂造/管。
   *
   * 界面词只有"专家 / 编队"，不出现 Agent、智能体——那条规范在这里同样生效。
   */
  /**
   * 掌柜：门口那个不干活的。
   *
   * 他不碰业务，只认人、带路、记事。文案一律三句以内——柜台不是说明书。
   */
  shopkeeper: {
    name: '掌柜',
    /** 有称呼的老客。 */
    known: address => `${address}，来啦。`,
    /** 认得人但还没称呼。 */
    visited: visits => `来过 ${visits} 回了，我记着呢。`,
    /** 第一次见面。 */
    first: '老板，第一次来？我姓墨，管这间店。',
    /** 有未结的事，先说这句。 */
    thread: what => `上次那事我还盯着：${what}。`,
    /** 拖太久了，就承认它可能废了，而不是假装没发生。 */
    threadStale: what => `上次那事（${what}）可能已经过期了，还要接着办吗？`,
    ask: '今儿想干点啥？',
    entries: {
      shop: '逛货架',
      ledger: '看账本',
      factory: '去后厂',
    },
    /** 打招呼时顺手说明：我不干活。 */
    humble: '我不干活，只认路。',
    memoryOn: '我记得你，也能忘。',
    memoryOff: '这会儿记不住你——记忆库没开。',
  },

  sections: {
    label: '分区',
    store: '应用商店',
    storeHint: '买现成的',
    factory: '工厂',
    factoryHint: '自己造 · 管规矩',
  },

  /** 厂内房间。治理不是店里的商品，是厂里的质检科和财务室。 */
  rooms: {
    label: '厂内分区',
    assembly: '装配线',
    quality: '质检科',
    finance: '财务室',
    manual: '手改',
    assemblyHint: '造一个专家，或者组一支编队',
    qualityHint: '谁能动什么，规矩有没有毛病',
    financeHint: '钱还剩多少，谁动了钱',
    manualHint: '策略文件原文',
  },

  /** 后厂：这一版只搭骨架，产线与沙盘在下一步。 */
  factory: {
    assemblyTitle: '装配线',
    assemblyBody: '这里将来是两条产线：造一个专家，或者拉一支编队。骨架先搭好，一步一步来。',
    assemblyNext: '下一步：先把单兵装配线接上，再接团队沙盘。',
    laneA: '产线 A · 造专家',
    laneB: '产线 B · 组团队',
    laneABody: '一个人：人设 → 工具 → 规矩 → 预算 → 出厂安检。',
    laneBBody: '一支编队：拉人 → 连流程 → 定总预算 → 出厂安检（含越权与超支探针）。',
    backToStore: '回商店',
    /**
     * 机器上的东西：插件与扩展是**工厂的物料**，不是店里的人。
     *
     * 原来这两块文案各自写了一个 `factory:` 键——后一个把前一个整个盖掉了，
     * 于是 `assemblyTitle` / `laneA` 在运行时是 `undefined`。界面没炸，只是少了字，
     * 最难发现的一种坏。合并成一块，一个 `factory` 只有一处。
     */
    machineTitle: '机器上的东西',
    machineBody: '插件与扩展是工厂的物料，不是店里的人。它们只在这里出现。',
    machineRows: [
      { id: 'plugins', name: '插件', hint: '给这台机器装能力', hostLabel: '插件' },
      { id: 'more', name: '扩展与更多', hint: '其它机器级入口', hostLabel: '更多' },
    ],
  },

  /** 装配线：按八层填，不是选岗位——岗位已经删掉（它只是个标签，不驱动任何行为）。 */
  assembly: {
    title: '装配线',
    intro: '一层一层填：他是谁、怎么说话、能做什么、会哪几手、动手前问不问谁、怎么记事。',
    // 岗位已删：这里是历史字段，留着只为不破坏旧引用；界面不再渲染
    roleLabel: '岗位',
    memoryLabel: '记忆引擎',
    exactTag: '要求绝对精确',
    fuzzyTag: '允许联想',
    sqlite: '精确记忆',
    neural: '联想记忆',
    noProviders: '这台机器上没挂记忆引擎，先去 profile 里把 mem-sqlite 挂上。',
    refusedTitle: '配不上',
    refusals: {
      exact: provider => `这个人是干活的，要绝对精确；联想记忆（${provider}）不行，请换成精确记忆（mem-sqlite）。`,
      other: detail => `这次没配成：${detail}`,
      hint: role => `${role} 出错要能追溯到具体一条记录，联想记忆给不了这个。`,
    },
    migration: {
      title: '换引擎会丢掉一些东西',
      body: total => `这台 Agent 现在存着 ${total} 条记忆。切换记忆引擎后，历史的情感联想会丢失，只留下文字记录。是否确认？`,
      confirm: '确认切换（会丢联想）',
      cancel: '算了，换回精确记忆',
    },
    save: '保存这个配置',
    saveBlocked: '这个配置不能保存',
    blockedNote: '红色的那一条就是原因，改完就能存。',
    okNote: '这一对配得上。',
    back: '回商店',
    armor: {
      title: '这具身体上装着什么',
      rbac: '权限管控',
      budget: '财务计费',
      audit: '全链路审计',
      ok: '已接入',
      off: '未接入',
      detail: '看规则',
      missing: '缺：',
    },
    rulesTitle: (role, description) => `${role}${description === null ? '' : `（${description}）`} 现在生效的规矩`,
    rulesClose: '收起',
    rulesDefault: (fallback, count) => `上面 ${count} 条按顺序判；一条都不中，就按默认「${fallback}」。`,
    decision: { allow: '放行', ask: '问你', deny: '拦住' },
    filter: { all: '全部', allow: '只看放行', ask: '只看询问', deny: '只看拒绝' },
    ship: '出货',
    shipped: sessionId => `出货了。会话 ${sessionId.slice(0, 18)}…`,
    shipFailed: '没出成',
    errors: { unknown: '没问出来原因，再试一次。' },
  },

  /** 中间：跟选中的人说话。 */
  entity: {
    label: '跟这个人说句话',
    placeholder: name => `跟${name}说点什么…`,
    empty: name => `${name}在这儿。说点什么吧。`,
  },

  /** 左栏：人 / 团队。 */

  rail: {
    hint: '要跟谁说话',
    foot: '这里是人，不是对话。插件与技能在工厂里。',
  },

  /** 面板内跟专家说话。 */
  chat: {
    you: '你',
    label: '跟专家说句话',
    placeholder: expert => `跟${expert}说点什么…`,
    empty: expert => `${expert}在这儿。问他点什么。`,
    send: '说',
    sending: '…',
    failed: '（没接上，再发一次）',
    current: expert => `当前：${expert}`,
    back: '回掌柜',
    guard: '权限',
    note: '说明',
    noMemory: '当前没有这位用户的记忆——专家只能凭这一刻的对话说话。',
  },

  /** 前店：两个货架。这一版先立框架，货品下一步上架。 */
  store: {
    title: '应用商店',
    intro: '找一个能替你干活的专家，或者一支能替你交付的编队。架上的都过了出厂安检。',
    shelfExperts: '货架 A · 找专家',
    shelfTeams: '货架 B · 找团队',
    expertsNote: '一个人，一个卡点，一问一答。',
    teamsNote: '一支队伍，一个目标，交一套东西给你。',
    pending: '待上架',
    upcomingExperts: '下一步上架 4 位：代码红队、工业数据清洗员…',
    upcomingTeams: '下一步上架 3 支：中小企业建站交付组、财报合规审计团…',
    armorName: { rbac: '权限', budget: '计费', audit: '审计' },
    open: '找它',
    asleepTitle: name => `${name} 暂时睡着了。`,
    asleepBody: '它上次的会话已经过期——不是它坏了，是这间店重启过。要我重新叫醒它吗？',
    wake: '重新叫醒',
    waking: '正在叫…',
    wakeLater: '先不用',
    notFound: '架子上没有你要的？',
    notFoundBody: '去后厂自己造，十分钟一个。',
    goFactory: '去后厂定制 →',
    backboneNote: '不管是店里买的还是厂里造的，出来都套同一身装甲：规矩、额度、留痕。',
  },

  loading: '正在看一眼你现在的设置…',
  failed: {
    title: '没读到当前状态',
    body: '可能是刚启动，也可能这会儿读不到。',
    retry: '再试一次',
  },

  cards: {
    policy: {
      title: '帮我定几条规矩',
      subtitle: '谁能动文件，谁只能看',
      note: '进去先看方案，你点头才算数。',
    },
    budget: {
      title: '看看今天花了多少',
      subtitle: '还剩多少额度',
      note: '进去只是看看',
    },
    health: {
      title: '现在有什么不妥吗',
      subtitle: '我一处一处看过了',
    },
  
  /** 右侧面板：跟着人换内容（团队任务 / 陪伴形象 / 专业档案）。 */
  panel: {
    loading: '看一下他现在的样子…',
    failed: '这一块没取到，刷新试试。',
    empty: '这一块暂时空着。',
    unknownKind: '这个人还没定右侧该看什么。',
  },

  /** 团队：任务队列。 */
  tasks: {
    title: '任务队列',
    empty: '手上没有活。',
    untitled: '（还没写题目）',
    pending: '待办',
    doing: '在做',
    done: '完了',
    blocked: '卡住',
    notStarted: '这个团队还没开张——先跟他说句话，他的任务板才会立起来。',
    noBoard: '宿主的任务板没挂上，这一块读不到。',
    notATeam: '这不是团队，没有任务板。',
    broken: reason => `任务板回了一句我听不懂的话：${reason}`,
  },

  /** 陪伴：她的样子。**这里不摆她的记忆**。 */
  presence: {
    mood: '心情',
    energy: '精神',
    howLong: '你们',
    saidLine: (today, total) => `今天你跟她说了 ${today} 句，前后一共 ${total} 句。`,
    noCount: '还没数过——你们说的话没落在这台机器的记忆里。',
    memoryStaysInside: '她记得什么，留在她那儿；心里的事不摆上墙。',
    tiredFresh: '还精神',
    tiredSome: '有点累',
    tiredHeavy: '快睡着了',
    moods: {
      happy: '高兴',
      happyStrong: '挺高兴',
      calm: '平静',
      quiet: '有点闷',
      down: '低落',
      angry: '上火',
      wired: '绷着',
      small: '没什么底气',
    },
  },

  /** 专业搭档：档案与边界。 */
  profile: {
    can: '能干的事',
    cannot: '碰不到的事',
    speakOnly: '只能说话：不读文件、不跑命令。',
    cannotLine: '白名单之外的一律做不到——他被拦下来是当场的，不是事后补的。',
    whitelistNote: '这份清单就是他的手；提示词只是嘴。',
    toolNames: {
      working_directory: '读写工作目录里的文件',
      'team_task_create': '开任务',
      'team_task_list': '看任务',
    },
  },

  audit: {
      title: '今天都发生了什么',
      subtitle: '谁动了什么',
    },
  },

  policy: {
    ready: facts => `${facts.roles} 个身份、${facts.rules} 条规矩`,
    unavailable: '权限这块现在读不到，可能是刚启动。',
  },

  budget: {
    ready: facts => `额度 ${facts.limit}，用了 ${facts.used}，还剩 ${facts.available}`,
    timeout: '账本这会儿有点慢，先看看别的？',
    unavailable: '这台机器没开额度管理。',
  },

  health: {
    /** Keyed by the host's reason codes, never by a sentence from the host. */
    reasons: {
      'default-allow': () => '现在所有没单独指定身份的人，都能做任何事。这通常是临时设置忘了改。',
      'wildcard-role': reason => `「${roleLabels(reason.roles)}」这个身份几乎什么都能做。要不要收紧一点？`,
      'never-fires': reason => `有 ${reason.count} 条规矩永远不会命中：被前面的规矩盖住，或者跟前一条一模一样。`,
    },
    ok: '规矩已经设好了，没发现明显的口子。',
    unavailable: '健康这块现在读不到，先看看别的？',
  },

  plan: {
    /** The input that starts a plan. */
    placeholder: '跟我说你想改什么，比如「运维执行命令前先问我」',
    send: '出个方案',
    examples: ['运维执行命令直接拒绝', '管理员不能用 bash', '把没写规矩的调用改成放行'],
    loading: '我看看这条怎么落地…',
    /** Card sections. */
    diffTitle: '要改的地方',
    impactTitle: '改完之后谁会被拦',
    unchanged: count => `另有 ${count} 组组合不变。`,
    /** When nothing changes, say so — and for a batch, say it about several rules. */
    noImpact: many => (many
      ? '没有任何组合的结论会变。这几条目前都不改结果。'
      : '没有任何组合的结论会变。这条规矩目前不改结果。'),
    probeNote: (probe) => `这次比对覆盖 ${probe.roles} 个身份 × ${probe.tools} 个工具 × ${probe.shapes} 种参数形态，共 ${probe.total} 组。`,
    scopeWarning: '超出这些形态的场景可能没被覆盖到。',
    confidence: value => `模型对我这句理解有多确定：${Math.round(value * 100)}%。`,
    /** A low number about the *reading*, not about the *result*, has to say so. */
    confidenceNote: '这个数说的是「你想干什么」的把握，不是结果的把握。上面那张影响面表是按你的文档算出来的，可以当准。',
    /** No model, no number — say that instead of inventing one. */
    confidenceNone: '这条是按你点的那个动作直接算出来的，没有"理解你那句话"这一步；影响面照旧是算出来的。',
    /** Non-card outcomes. */
    chooseTitle: '这句话能对上好几条规矩',
    chooseBody: '你要是改错了一条，我不背这个锅。挑一条告诉我是哪条。',
    choosePending: '我按你选的那条重算一下…',
    jumpHint: '点这一行，跳到上面改的那一行',
    refill: '改一下说法',
    refusalTitle: '这次我没动手',
    back: '← 回去',
    retry: '再试一次',
    /** Where the plan came from. */
    fromUtterance: utterance => `你说的是：${utterance}`,
  },
  audit: {
    ready: facts => (facts.blocked === 0
      ? `最近 ${facts.total} 条，没有需要拦的操作。`
      : `最近 ${facts.total} 条，其中 ${facts.blocked} 次被拦。`),
    empty: '这一会儿还没有记录。',
    unavailable: {
      'channel-off': '审计通道未开启，所以这里没有流水可看。',
      'tenant-unknown': '分不清你属于哪个租户，先不显示流水。',
      'read-failed': '流水这会儿读不到。',
    },
    outcomes: { blocked: '被拦', asked: '问了人', failed: '出错', ran: '正常', policy: '改了规矩' },
    /** A policy write says which gear produced it: a sentence, or a hand edit. */
    policyManual: '手动修改',
    columns: { time: '时间', tool: '工具', outcome: '结果', actor: '谁' },
  },

  /**
   * 主动开口：系统有洞时，不等你问。
   *
   * 三句话的分工：判断（有个窟窿）、为什么（没写规矩就放行）、下一步（帮你堵上）。
   * 不写"检测到"、不写"建议您"——那两句话一出口，副驾就变回了播报器。
   */
  nudge: {
    alertTitle: '你的系统有个大窟窿',
    alertBody: '现在没写规矩的调用一律放行，等于谁都能做任何事。',
    warnTitle: '有一个口子',
    warnBody: roles => `「${roles}」几乎什么都能做，一张通行证走到底。`,
    fix: '帮我堵上',
    tighten: '让我收一收',
    /** 不是危险，是"摆设"：看着像规矩，其实永远不会命中。 */
    idleTitle: '有几条规矩是摆设',
    idleBody: count => `有 ${count} 条永远不会命中：被前面的规矩盖住了，或者跟前一条重复。删掉不影响任何结果，但留着会让人以为它在起作用。`,
    idleAction: '看看是哪几条',
    later: '先不管',
    /** What pressing the button fills the plan input with. */
    seeds: {
      'default-allow': '把没写规则的调用改成直接拒绝',
      'wildcard-role': roles => `收紧「${roles}」的权限`,
    },
  },

  /**
   * 读空气：看到犹豫之后，轻轻递一句话。
   *
   * 语气和风险卡不同——风险卡是"我发现了一个洞"（判断），这里是"我看你有点犯难"
   * （体谅）。所以不设左边竖条、不加粗、用底色退到背景里，而且一定带一个"不用"。
   */
  hints: {
    policy: {
      title: '这条看了好几眼，要不要我先配一版？',
      body: '按最稳妥的档位来：没写规矩的一律拒绝，再给每个身份单独开口子。你看了不满意，改起来也只是一句话的事。',
      actionLabel: '帮我配一版',
      dismiss: '不用',
    },
    budget: {
      title: '额度这块你看了几次，是不是还没定主意？',
      tight: suggestion => `按账本这几天的花法，大约还能撑 ${Math.max(1, Math.round(suggestion.daysLeft))} 天。要我把它加到 ${suggestion.amount} 吗？`,
      roomy: '现在这些还够用，先不动也行。真要改，你说个数我就改。',
      actionLabel: '去改额度',
      dismiss: '不用',
    },
    plan: {
      title: '刚才那张卡没动，是不是太严了？',
      body: '换个说法也行，比如「只限制删库」。或者把范围说窄一点，我按那个再算一次。',
      dismiss: '知道了',
    },
    choose: {
      title: '几条规矩都像，是不是挑不出来？',
      body: '把工具名和它现在的结论告诉我，我按这个再收一次，不用你逐条比。',
      dismiss: '知道了',
    },
  },

  /** 熟练度：写过三次，下次开口就不一样了。 */
  veteran: {
    title: '你现在已经是个老手了，要不要试试高级配置？',
    body: '手动挡里能直接改策略文件的原文，走的是同一条写入路径。',
    action: '看看手动挡',
    later: '先不用',
  },

  manual: {
    title: '手动挡',
    /** Judgement first: what this box is, then what happens when you press save. */
    body: '这个框里就是策略文件的原文。改完点保存，走的是和向导一样的那条路：先校验、再备份、再回读验证，出问题自动退回去。',
    back: '回到向导',
    path: '文件',
    reload: '重新读一次',
    save: '保存这次修改',
    saving: '我在改文件，等一下。',
    unchanged: '还没改。',
    dirty: '和读进来的那版不一样了。',
    loaded: facts => `读了 ${facts.bytes} 字节。`,
    scopeHint: '一次只提交一处改动：改一条的结论、加一条、删一条、增删一个身份、改默认值。改多了我会拒绝，你再拆开提交。',
    /** The gutter marker: what a yellow line means, and what it does not. */
    deadMark: '这条规则永远不会命中：前面有一条把它盖住了，或者它就是前面那条的副本。',
    deadRows: (lines) => `有 ${lines.length} 条规矩永远不会命中（第 ${lines.join('、')} 行）。删掉不影响任何结果。`,
    staleHint: '如果文件在你改的这段时间被别人动过，我会拒绝保存，让你重新读一次。',
    /**
     * The wallet strip above the editor: the budget is not in this file, but the geek
     * editing rules should still see the money out of the corner of one eye.
     */
    wallet: {
      title: '钱包',
      current: limit => `当前上限 ${limit}`,
      usage: (used, available) => `已用 ${used}，还剩 ${available}`,
      other: '这会儿读不到额度。',
      hint: '改这里的规矩不动这个数，它写在部署配置里。',
    },
    loadFailed: '这份文件读不到，先别改。',
    tooLarge: '这个文件太大，我不在这里打开——怕你保存的是被我截断的一版。',
    /** Refusals from `diffToPatch`, keyed by code. */
    editErrors: {
      'no-change': '和读进来的一样，没东西可存。',
      'not-parseable': '这段 YAML 我读不通，改一下再存。',
      'multiple-changes': '这次改了好几处，我没法用一条变更说清楚。拆开，一次提交一处。',
      'shape-changed': '同时加身份又删身份，我一次只能处理一处。',
      'unsupported-change': '这处改动我没法表达成一条规矩的变更。可能改的是注释或格式，也可能动了我不认的字段。',
      'budget-and-policy': '额度和别的改动混在一起了。额度单独提交一次，规矩的改动再存一次。',
    },
  },
}

/**
 * Render the one line a card should show, from its facts.
 *
 * Every branch is exhaustive on `state`, so a new host state fails loudly here
 * instead of silently rendering "undefined" on a security screen.
 * @param card - which card.
 * @param facts - that card's fact object.
 * @returns the sentence to display.
 */
/** 对外仍叫 `COPY`：名字是给别人读的，变量名是给作用域让路的。 */
export { UI_COPY as COPY }

export function cardLine(card, facts) {
  if (card === 'policy') {
    return facts.state === 'ready' ? UI_COPY.policy.ready(facts) : UI_COPY.policy.unavailable
  }
  if (card === 'budget') {
    if (facts.state === 'ready') return UI_COPY.budget.ready(facts)
    return facts.state === 'timeout' ? UI_COPY.budget.timeout : UI_COPY.budget.unavailable
  }
  if (card === 'health') {
    if (facts.state !== 'ready') return UI_COPY.health.unavailable
    if (facts.reasons.length === 0) return UI_COPY.health.ok
    return facts.reasons
      .map(reason => UI_COPY.health.reasons[reason.code](reason))
      .join(' ')
  }
  if (facts.state === 'ready') return UI_COPY.audit.ready(facts)
  if (facts.state === 'empty') return UI_COPY.audit.empty
  return UI_COPY.audit.unavailable[facts.reason]
}

/**
 * The word for one activity row's result.
 *
 * Policy rows split by gear: a sentence in, `改了规矩`; a hand edit, `手动修改`.
 * Both are the same outcome to an auditor ("the rules changed"), and different
 * enough to a person that hiding the difference would be a small lie.
 * @param item - one activity entry.
 * @returns the word to display.
 */
export function auditOutcomeWord(item) {
  if (item.outcome === 'policy') return item.source === 'manual' ? UI_COPY.audit.policyManual : UI_COPY.audit.outcomes.policy
  return UI_COPY.audit.outcomes[item.outcome] ?? UI_COPY.audit.outcomes.ran
}

/** How a health verdict should be coloured. */
export function healthTone(facts) {
  if (facts.state !== 'ready') return 'muted'
  return facts.tone === 'ok' ? 'ok' : facts.tone === 'warn' ? 'warn' : 'danger'
}

/** Water-bar thresholds, shared by the card and the panel so they cannot disagree. */
export const BUDGET_WARN_RATIO = 0.8

/** Used share of the limit, clamped to 0..1. */
export function budgetRatio(facts) {
  if (facts.state !== 'ready' || facts.limit <= 0) return 0
  return Math.min(1, Math.max(0, facts.used / facts.limit))
}

/**
 * A forecast, named by its window.
 *
 * There is no seven-day series to read, so this says "since this ledger started"
 * rather than inventing one. `null` means "not enough to say".
 * @param facts - budget facts.
 * @param now - current epoch ms.
 * @returns days of runway, or null.
 */
export function budgetDaysLeft(facts, now) {
  if (facts.state !== 'ready' || facts.used <= 0 || facts.observedSince === null) return null
  const spanDays = Math.max((now - facts.observedSince) / 86_400_000, 1 / 24)
  const perDay = facts.used / spanDays
  if (perDay <= 0) return null
  return facts.available / perDay
}

/**
 * One sentence about the runway, always naming its basis.
 *
 * Three shapes, because a fresh ledger cannot support a rate: with under a day of
 * history the estimate is a shrug, and saying so is more useful than a number that
 * looks authoritative. The window is named as "since this ledger started" — there
 * is no seven-day series to claim.
 * @param facts - budget facts.
 * @param now - current epoch ms.
 * @returns the sentence.
 */
export function budgetForecastLine(facts, now) {
  if (facts.state !== 'ready') return UI_COPY.panels.budget.noForecast
  if (facts.used <= 0) return UI_COPY.panels.budget.noSpendYet

  const days = budgetDaysLeft(facts, now)
  if (days === null) return UI_COPY.panels.budget.noForecast

  const spanDays = Math.max((now - facts.observedSince) / 86_400_000, 1 / 24)
  const soon = days < 1

  if (spanDays < 1) {
    // Under a day of history: say the estimate is a shrug, then still answer.
    return soon
      ? '账本才记了不到一天，估速度还太早。照这个花法，今天之内就会见底。'
      : `账本才记了不到一天，估速度还太早。按目前用量，大约还能撑 ${Math.round(days)} 天。`
  }
  if (days > 365) return `按账本这 ${Math.round(spanDays)} 天的平均速度，一年也用不完。`
  return soon
    ? `按账本这 ${Math.round(spanDays)} 天的平均速度，今天之内就会见底。`
    : `按账本这 ${Math.round(spanDays)} 天的平均速度，大约还能撑 ${Math.round(days)} 天。`
}

/**
 * A number worth suggesting, or nothing.
 *
 * Only when the money is actually going to run out inside a week — otherwise "how
 * much should I set?" has no factual answer and a guessed number is worse than
 * silence. The suggestion is a doubling (the same move the budget panel proposes),
 * rounded up to 万 so it reads like a person's number, not a ledger's.
 * @param facts - budget facts.
 * @param now - current epoch ms.
 * @returns the days left and an amount, or undefined when there is nothing to say.
 */
export function budgetRaiseSuggestion(facts, now) {
  if (facts.state !== 'ready' || facts.used <= 0) return undefined
  if (facts.observedSince === null || facts.observedSince === undefined) return undefined

  const daysLeft = budgetDaysLeft(facts, now)
  if (daysLeft === null || daysLeft >= 7) return undefined

  const doubled = Math.max(facts.limit * 2, facts.used * 2)
  return { daysLeft, amount: Math.ceil(doubled / 10_000) * 10_000 }
}

UI_COPY.panels = {
  back: '← 回到四张卡',
  disclosure: '展开看底层配置 ▸',
  disclosureClose: '收起底层配置 ▾',
  disclosureEmpty: '这一块拿不到原文：额度来自部署配置，界面只读得到数字。',
  suggestionTitle: '我会这么改',
  suggestionNote: '这一版只把话说明白，动手改是下一步。',

  policy: {
    title: '我先替你看了规矩这块',
    /** Judgement first — this is the sentence that makes it a guide, not a report. */
    intro: '有一件事得说：',
    counts: facts => `现在 ${facts.roles} 个身份、${facts.rules} 条规矩。`,
    clean: '没看出明显的口子，先用着没问题。',
    suggestion: '要我这么改吗',
    /** The sentence the cleanup card is opened with: an instruction, not a paragraph. */
    deadRuleSeed: '删掉那些永远不命中的冗余规矩',
    /** Risk rows live here too, so every sentence is reviewable in one file. */
    risks: {
      'default-allow': {
        title: '没写规则就默认放行',
        hint: '等于没配过的人也什么都能做。多半是临时改的，后来忘了改回来。',
      },
      'wildcard-role': {
        title: reason => `「${roleLabels(reason.roles)}」几乎什么都能做`,
        hint: '它有一张万能通行证，排在其它规矩前面。想收就说一声。',
      },
      'never-fires': {
        title: reason => `有 ${reason.count} 条规矩永远不会命中`,
        hint: '它们排在一条"什么都能拦"的规矩后面，或者跟前面一条完全重复。删掉不影响任何结果。',
      },
    },
    steps: {
      'default-allow': '把「没写就放行」改成「没写就拒绝」，再给每个身份单独开口子。',
      'wildcard-role': '给这个身份补几条明确的限制，别让它一张通行证走到底。',
      'never-fires': '先删掉这几条永远不命中的规矩，再核对一眼：有没有你想拦、其实没拦住的东西。',
    },
  },

  budget: {
    title: '钱还够花吗',
    used: facts => `已经用了 ${facts.used}，还剩 ${facts.available}。`,
    noSpendYet: '这个账本还没开始记账，所以看不出花得快不快。',
    noForecast: '账本里还没有能用的时间窗口，我不猜。',
    suggest: '要我帮你加吗',
    propose: facts => `你现在额度是 ${facts.limit}，用了 ${facts.used}。要我加到 ${facts.limit * 2} 吗？这个数照当前用量翻了一倍，够不够还得看你要跑什么。`,
  },

  health: {
    title: '我四处看了一遍',
    intro: '有两件事你可能想知道：',
    blockedTitle: '刚才被拦下来的',
    blockedEmpty: '今天还没拦下过什么。',
    suggest: '要我收一收吗',
    levels: { alert: '得处理', warn: '有口子', ok: '没毛病', muted: '读不到' },
  },


  audit: {
    title: '刚才都发生了什么',
    /** The board is a different room: a new tab, no sidebar. */
    board: '全屏看板 →',
    intro: '新的在上面。',
    columns: { time: '时间', tool: '工具', outcome: '结果', actor: '谁' },
  },
}
