/**
 * 右侧：**跟着人换内容**的那一块。
 *
 * 同一个位子，四种看法（依据名册里的 `rightPanel`）：
 * - 掌柜 → 店 / 工厂（交给现有的 `Panel`，那里已经有流水线、账本、机器清单）；
 * - 团队 → 任务队列（问他自己的 agent 要，不是我们编一张表）；
 * - 陪伴 → 形象（她现在的样子与情绪，加一句"她记得什么不归你看"）；
 * - 专业搭档 → 档案（干什么、能碰什么、碰不到什么）。
 *
 * 三条规矩：
 * 1. **拿不到就说拿不到**（`pending` / `unsupported` 各有各的话），不用示例数据填空；
 * 2. **记忆不上墙**：陪伴那一栏显示"听你说了多少句"，绝不显示"她记住了什么"——
 *    把一个人的内心当大字报贴出来，是反着做的设计；
 * 3. **谁看谁**：一切都绑 `entityId`，换人整块换，不留上一个人的残留。
 *
 * @module ui-copilot/client/EntityPanel
 */

import { useEffect, useState } from 'react'

import styles from './EntityPanel.module.css'
import { useActiveEntity } from './activeEntity.js'
import { readHandle } from './who.js'

/**
 * 这一块的文案**就地定义**，不从 `copy.js` 取。
 *
 * 原因不是偷懒，是踩过的坑：宿主的客户端把各插件按模块懒加载（materialize），
 * 新模块在 `copy.js` 还没求值时就可能被实例化，于是 `COPY.panel` 是 `undefined`，
 * 一读就抛错、整个面板连壳都装不上。**这一块的每一句都只属于这一块**，
 * 放这里既躲开时序，也让"这段界面说什么"一眼看得完。
 */
const WORDS = {
  loading: '看一眼他现在的样子…',
  failed: '这一块没取到，刷新试试。',
  empty: '这一块暂时空着。',
  unknownKind: '这个人还没定右侧该看什么。',
  tasks: {
    title: '任务队列',
    empty: '手上没有活。',
    untitled: '（还没写题目）',
    status: { pending: '待办', in_progress: '在做', done: '完了', completed: '完了', blocked: '卡住' },
    notStarted: '这个团队还没开张——先跟他说句话，他的任务板才会立起来。',
    noBoard: '宿主的任务板没挂上，这一块读不到。',
    notATeam: '这不是团队，没有任务板。',
    broken: reason => `任务板回了一句我听不懂的话：${reason}`,
  },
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
      happy: '高兴', happyStrong: '挺高兴', calm: '平静', quiet: '有点闷',
      down: '低落', angry: '上火', wired: '绷着', small: '没什么底气',
    },
  },
  profile: {
    can: '能干的事',
    cannot: '碰不到的事',
    speakOnly: '只能说话：不读文件、不跑命令。',
    cannotLine: '白名单之外的一律做不到——他被拦下来是当场的，不是事后补的。',
    whitelistNote: '这份清单就是他的手；提示词只是嘴。',
    toolNames: {
      working_directory: '读写工作目录里的文件',
      team_task_create: '开任务',
      team_task_list: '看任务',
    },
  },
}

/** 把 PAD 翻成一句人话：先说"什么心情"，再说"有多重"。 */
function moodWord(pad) {
  if (pad === undefined || pad === null) return null
  const { pleasure, arousal, dominance } = pad
  const strong = Math.max(Math.abs(pleasure), Math.abs(arousal), Math.abs(dominance)) >= 0.45
  if (pleasure >= 0.25) return strong ? WORDS.presence.moods.happyStrong : WORDS.presence.moods.happy
  if (pleasure <= -0.25) {
    if (arousal >= 0.3) return WORDS.presence.moods.angry
    return strong ? WORDS.presence.moods.down : WORDS.presence.moods.quiet
  }
  if (arousal >= 0.4) return WORDS.presence.moods.wired
  if (dominance <= -0.3) return WORDS.presence.moods.small
  return WORDS.presence.moods.calm
}

/** 困意翻成人话：不显示小数，显示"精神/有点累/快睡着了"。 */
function fatigueWord(tiredness) {
  if (typeof tiredness !== 'number') return null
  if (tiredness >= 0.7) return WORDS.presence.tiredHeavy
  if (tiredness >= 0.4) return WORDS.presence.tiredSome
  return WORDS.presence.tiredFresh
}

/**
 * 任务状态的中文与配色。
 *
 * **在函数里算，不在模块顶层算**：宿主的客户端是"按需 materialize"的组合包，
 * 模块顶层的 `WORDS.tasks.pending` 会在 `copy.js` 那一段还没执行时就求值，
 * 于是拿到 `undefined` 并当场抛错——整个面板连壳都装不上（这一轮真的踩过）。
 * 规则记在这里：客户端组件不许在模块顶层读别的模块的常量。
 * @param status - 任务板给的状态。
 * @returns 文案与色调。
 */
function statusOf(status) {
  const table = {
    pending: { text: WORDS.tasks.status.pending, tone: 'wait' },
    in_progress: { text: WORDS.tasks.status.in_progress, tone: 'doing' },
    done: { text: WORDS.tasks.status.done, tone: 'done' },
    completed: { text: WORDS.tasks.status.completed, tone: 'done' },
    blocked: { text: WORDS.tasks.status.blocked, tone: 'blocked' },
  }
  return table[status] ?? { text: status, tone: 'wait' }
}

/**
 * 右侧面板本体（掌柜以外都用它）。
 * @returns 面板。
 */
export function EntityPanel() {
  const active = useActiveEntity()
  const [state, setState] = useState({ loading: true, data: null, failed: false })

  useEffect(() => {
    let alive = true
    setState({ loading: true, data: null, failed: false })
    const url = `/copilot/entity/state?entityId=${encodeURIComponent(active)}&user=${encodeURIComponent(readHandle())}`
    fetch(url, { credentials: 'same-origin' })
      .then(response => response.json())
      .then(body => { if (alive) setState({ loading: false, data: body?.ok === true ? body : null, failed: body?.ok !== true }) })
      .catch(() => { if (alive) setState({ loading: false, data: null, failed: true }) })
    return () => { alive = false }
  }, [active])

  const data = state.data
  if (state.loading) return <div className={styles.root}><p className={styles.muted}>{WORDS.loading}</p></div>
  if (data === null) {
    return (
      <div className={styles.root} data-ui-copilot="entity-panel" data-state="failed">
        <p className={styles.muted}>{state.failed ? WORDS.failed : WORDS.empty}</p>
      </div>
    )
  }

  const kind = data.entity.rightPanel
  /**
   * **陪伴型：只有一个名字，和她的脸。**
   *
   * 原来这里还有 `role`（`admin · read · write · self_care · …`）、
   * "她这一天"、"你们说了多少句"——**那些全是不该出现的**。
   * 老板的原话："其他的显示都是多余"。
   *
   * `role` 那行是货架上的元数据（角色名 + 工具清单），是给出货和审计看的；
   * 摆在跟她说话的页面上，等于把工牌挂在她脸上。
   */
  /**
   * **陪伴型：右边一张大脸，左边房梁上那位的闲话。**
   *
   * 老板 2026-11-23 22:41 定的布局：
   * "最右侧是头像，以头像上下满框或者接近满框。然后最右侧和中间的主聊天区域
   *  之间的空白区域留一个流言蜚语区域，就是用来显示蹇修的话"。
   *
   * 为什么头像要这么舍得：**那是将来要换成视频 / 可交互形象的地方。**
   * 现在按 150px 留，将来换视频还得重排一次；不如现在就留够。
   */
  if (kind === 'presence') {
    return (
      <div className={styles.split} data-ui-copilot="entity-panel" data-kind="presence" data-entity={data.entity.id}>
        <div className={styles.side}>
          <Jianxiu name={data.entity.name} />
        </div>
        <div className={styles.faceCol}>
          <div className={styles.onlyHead}>
            <span className={styles.onlyName}>{data.entity.name}</span>
            {/**
              * 名字旁边藏一个"调整"入口。平时不占地方，鼠标移上去才出来。
              * 功能还没接（改人设那个表单在作坊里），所以按钮是 disabled 的，不是假按钮。
              */}
            <button type="button" className={styles.tune} title="调整她的人设" disabled>调整</button>
          </div>
          <Portrait name={data.entity.name} fill />
        </div>
      </div>
    )
  }
  return (
    <div className={styles.root} data-ui-copilot="entity-panel" data-kind={kind} data-entity={data.entity.id}>
      <header className={styles.head}>
        <span className={styles.face}>{data.entity.initial}</span>
        <span className={styles.who}>
          <span className={styles.name}>{data.entity.name}</span>
          <span className={styles.role}>{data.entity.role}</span>
        </span>
      </header>
      {/**
        * **她长什么样。**
        *
        * 定妆图在 `~/.dsh/ui-copilot/portraits/<名字>.png`，走 `/copilot/portrait` 取。
        * 没有就不显示——**不拿首字块充数，也不给一张别人的脸。**
        *
        * 为什么只给 `presence`（陪伴型）：团队和专业搭档要的是任务和档案，
        * 那个位子放一张脸会挡事。
        */}
      {kind === 'presence' ? <Portrait name={data.entity.name} /> : null}
      {kind === 'tasks' ? <Tasks data={data} /> : null}
      {kind === 'presence' ? <Presence data={data} /> : null}
      {kind === 'profile' ? <Profile data={data} /> : null}
      {kind !== 'tasks' ? <Shifts shifts={data.shifts} /> : null}
      {kind === 'profile' && data.inspection !== null && data.inspection !== undefined
        ? <Inspection inspection={data.inspection} />
        : null}
      {kind !== 'tasks' && kind !== 'presence' && kind !== 'profile'
        ? <p className={styles.muted}>{WORDS.unknownKind}</p>
        : null}
      {/**
        * **他自己的台子。**
        *
        * 老板 12-12 22:2x："每个 agent 的业务逻辑都不一样的啊，只有独立路由才是多态的。"
        *
        * 所以这一格不按 `rightPanel` 分（那是四格闭集：店/任务/形象/档案），
        * 而是看这个人**有没有自己的页面**——有就给一个入口，没有就不显示。
        *
        * 新窗口打开，不顶掉当前对话：她可能正说着话，点开看一眼还要回来接着说。
        */}
      {data.entity.page
        ? (
          <a
            className={styles.openPage}
            href={data.entity.page}
            target="_blank"
            rel="noreferrer"
            data-ui-copilot="entity-page"
          >
            打开{data.entity.name}的台子 ↗
          </a>
        )
        : null}
    </div>
  )
}

/**
 * 她的脸。
 *
 * 三种状态各有各的表现，**不糊弄**：
 * - 加载中：先占住位置（不然图一进来整块往下跳）
 * - 有图：显示
 * - 没有：整块不显示（不是灰块，不是首字）
 *
 * @param props - `name` 是她在名册里的名字，也是文件名。
 */
function Portrait({ name, fill = false }) {
  const [state, setState] = useState('loading')
  const src = `/copilot/portrait?name=${encodeURIComponent(name)}`
  if (state === 'none') return null
  return (
    <div className={styles.portrait} data-state={state} data-fill={fill ? 'true' : 'false'} data-ui-copilot="portrait">
      <img
        src={src}
        alt={name}
        onLoad={() => setState('ready')}
        onError={() => setState('none')}
      />
    </div>
  )
}

/**
 * **房梁上那个人说了什么。**
 *
 * 只有他的话，没有输入框——老板 2026-11-23 22:33：
 * "不需要对话框，只需要有窗口让我看到她说了啥"。
 *
 * 依据点开能看：**他得能被验证没瞎编**，但不能被追问。
 * 追问他就会解释自己，一解释就从神变成了顾问。
 */
function Jianxiu({ name }) {
  const [notes, setNotes] = useState([])
  const [open, setOpen] = useState(null)
  useEffect(() => {
    let alive = true
    fetch(`/copilot/jianxiu?name=${encodeURIComponent(name)}`, { credentials: 'same-origin' })
      .then(r => r.json())
      .then(body => { if (alive) setNotes(Array.isArray(body?.notes) ? body.notes : []) })
      .catch(() => { if (alive) setNotes([]) })
    return () => { alive = false }
  }, [name])
  if (notes.length === 0) return null
  return (
    <div className={styles.jianxiu} data-ui-copilot="jianxiu">
      <p className={styles.jianxiuHead}>房梁上</p>
      {notes.slice(0, 4).map(note => (
        <div key={note.at} className={styles.jianxiuNote}>
          <p className={styles.jianxiuText}>{note.text}</p>
          {note.evidence?.length > 0 ? (
            <button
              type="button"
              className={styles.jianxiuMore}
              onClick={() => setOpen(open === note.at ? null : note.at)}
            >
              {open === note.at ? '收起' : `依据 ${note.evidence.length} 条`}
            </button>
          ) : null}
          {open === note.at ? (
            <ul className={styles.jianxiuEvidence}>
              {note.evidence.map((row, at) => (
                <li key={at} className={styles.jianxiuRow}>
                  <span className={styles.jianxiuWhen}>{String(row.kind)}</span>
                  {row.said}
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      ))}
    </div>
  )
}

/** 团队：任务队列。 */
function Tasks({ data }) {
  const { tasks } = data
  if (!tasks.supported) {
    return (
      <section className={styles.section} data-ui-copilot="tasks-pending">
        <h3 className={styles.title}>{WORDS.tasks.title}</h3>
        <p className={styles.muted}>
          {tasks.reason === 'team-not-started' ? WORDS.tasks.notStarted : null}
          {tasks.reason === 'task-board-not-mounted' ? WORDS.tasks.noBoard : null}
          {tasks.reason === 'not-a-team' ? WORDS.tasks.notATeam : null}
          {tasks.reason !== undefined && !['team-not-started', 'task-board-not-mounted', 'not-a-team'].includes(tasks.reason)
            ? WORDS.tasks.broken(tasks.reason)
            : null}
        </p>
      </section>
    )
  }
  return (
    <section className={styles.section}>
      <h3 className={styles.title}>{WORDS.tasks.title}<span className={styles.count}>{tasks.rows.length}</span></h3>
      {tasks.rows.length === 0
        ? <p className={styles.muted}>{WORDS.tasks.empty}</p>
        : (
          <ul className={styles.rows}>
            {tasks.rows.map(row => {
              const status = statusOf(row.status)
              return (
                <li key={row.id} className={styles.row}>
                  <span className={styles.badge} data-tone={status.tone}>{status.text}</span>
                  {/* 全文放 title：夹三行是排版，不是藏内容 */}
                  <span className={styles.rowTitle} title={row.title}>{row.title === '' ? WORDS.tasks.untitled : row.title}</span>
                </li>
              )
            })}
          </ul>
        )}
    </section>
  )
}

/** 陪伴：她的样子与情绪。**不显示她的记忆**。 */
function Presence({ data }) {
  const { presence, said } = data
  const mood = presence.known ? moodWord(presence.pad) : null
  const fatigue = presence.known ? fatigueWord(presence.tiredness) : null
  return (
    <>
      <section className={styles.section} data-ui-copilot="presence">
        {/**
          * 这里原来有个 `.portrait` 占位块，中间放她的首字（"王"）。
          *
          * 2026-11-23 22:10 踩到：我给真立绘起的 class 也叫 `.portrait`，
          * 于是 `height: 280px` 套到了这个占位块上——**屏幕上出现一个 280 高、
          * 中间只有一个"王"字的浅色大方块**（老板截图："第二个框那么大地方显示一个字"）。
          *
          * 有真脸了，占位块就不该留。**首字是"没有图"时的替身，不是常设。**
          */}
        {presence.known
          ? (
            <ul className={styles.facts}>
              {mood === null ? null : <li className={styles.fact}><span className={styles.factKey}>{WORDS.presence.mood}</span><span>{mood}</span></li>}
              {fatigue === null ? null : <li className={styles.fact}><span className={styles.factKey}>{WORDS.presence.energy}</span><span>{fatigue}</span></li>}
            </ul>
          )
          : <p className={styles.muted}>{presence.detail}</p>}
      </section>
      <section className={styles.section}>
        <h3 className={styles.title}>{WORDS.presence.howLong}</h3>
        {said.supported
          ? (
            <p className={styles.line}>
              {WORDS.presence.saidLine(said.today, said.total)}
            </p>
          )
          : <p className={styles.muted}>{WORDS.presence.noCount}</p>}
        <p className={styles.foot}>{WORDS.presence.memoryStaysInside}</p>
      </section>
    </>
  )
}

/**
 * 他的班：排给他（这个会话）的活儿。
 *
 * 班表是**老板那一层**的事，不属于他；这里只是把"我给他排了什么"摆出来。
 * @returns 班表区块。
 */
function Shifts({ shifts }) {
  const rows = Array.isArray(shifts) ? shifts : []
  return (
    <section className={styles.section} data-ui-copilot="shifts">
      <h3 className={styles.title}>他的班<span className={styles.count}>{rows.length}</span></h3>
      {rows.length === 0
        ? <p className={styles.muted}>还没给他排班——排班在您这边，不归他自己管。</p>
        : (
          <ul className={styles.rows}>
            {rows.map(row => (
              <li key={row.id} className={styles.row}>
                <span className={styles.badge} data-tone={row.status === 'active' ? 'doing' : 'wait'}>
                  {row.status === 'active' ? '在排' : '停了'}
                </span>
                <span className={styles.rowTitle} title={row.title}>{row.title === '' ? '（没写题目）' : row.title}</span>
              </li>
            ))}
          </ul>
        )}
    </section>
  )
}

/** 出厂体检的结论（货架上的人才有）。 */
function Inspection({ inspection }) {
  const tone = inspection.verdict === 'shipped' ? 'done' : 'blocked'
  return (
    <section className={styles.section} data-ui-copilot="inspection">
      <h3 className={styles.title}>
        出厂体检
        <span className={styles.badge} data-tone={tone}>{inspection.verdict === 'shipped' ? '通过了' : '没过'}</span>
      </h3>
      <ul className={styles.rows}>
        {inspection.checks.map(check => (
          <li key={check.id} className={styles.row}>
            <span className={styles.badge} data-tone={check.status === 'pass' ? 'done' : check.status === 'fail' ? 'blocked' : 'wait'}>
              {check.status === 'pass' ? '过' : check.status === 'fail' ? '没过' : '没测'}
            </span>
            <span className={styles.rowTitle}>{INSPECTION_NAME[check.id] ?? check.id}：{check.evidence}</span>
          </li>
        ))}
      </ul>
    </section>
  )
}

const INSPECTION_NAME = { privilege: '越权', crosstalk: '串台', budget: '超支' }

/** 专业搭档：档案与边界。 */
function Profile({ data }) {
  const { boundary } = data
  return (
    <>
      <section className={styles.section} data-ui-copilot="profile">
        <h3 className={styles.title}>{WORDS.profile.can}</h3>
        {boundary.speakOnly
          ? <p className={styles.line}>{WORDS.profile.speakOnly}</p>
          : (
            <ul className={styles.chips}>
              {boundary.tools.map(tool => <li key={tool} className={styles.chip}>{WORDS.profile.toolNames[tool] ?? tool}</li>)}
            </ul>
          )}
        <p className={styles.foot}>{WORDS.profile.whitelistNote}</p>
      </section>
      <section className={styles.section}>
        <h3 className={styles.title}>{WORDS.profile.cannot}</h3>
        <p className={styles.line}>{WORDS.profile.cannotLine}</p>
      </section>
    </>
  )
}
