/**
 * The Copilot panel: one tab in the right sidebar, two modes inside it.
 *
 * Structure of this slice (M3):
 *
 * - **facts from the host, words from here.** `GET /copilot/welcome` returns enums
 *   and numbers; `copy.js` turns them into Chinese. Nothing the user reads is
 *   assembled on the server.
 * - **the greeting never waits.** It is a constant, so the first paint is instant
 *   and a slow ledger only affects one card's line.
 * - **two gears, remembered.** `mode: 'auto' | 'manual'` lives in this component
 *   and in `localStorage`: it is a display preference, not a fact about the account,
 *   so it does not belong on the server.
 *
 * @module dsh-plugin-ui-copilot/client
 */

import './tokens.global.css'
import { useCallback, useEffect, useMemo, useState } from 'react'

import { COPY } from './copy.js'
import { Manual } from './Manual.jsx'
import { dismissRisk, dismissVeteran, readProgress, recordWrite } from './progress.js'
import { resolveSession } from './session.js'
import { readHandle } from './who.js'
import { Assembly } from './Assembly.jsx'
import { Places } from './Places.jsx'
import { RoomChat, readRoomPlace } from './RoomChat.jsx'
import { RoomScene } from './RoomScene.jsx'
import { SpecCard } from './SpecCard.jsx'
import { ExpertChat } from './ExpertChat.jsx'
import { PeopleRail } from './PeopleRail.jsx'
import { EntityChat } from './EntityChat.jsx'
import { EntityPanel } from './EntityPanel.jsx'
import { HowToPlay } from './HowToPlay.jsx'
import paneStyles from './RolePane.module.css'
import { useActiveEntity } from './activeEntity.js'
import { Counter } from './Counter.jsx'
import { AssemblyPlaceholder, SectionNav, StoreSkeleton } from './Shell.jsx'
import { Welcome } from './Welcome.jsx'
import shellStyles from './Shell.module.css'
import counterStyles from './Counter.module.css'
import { Segmented } from './ui/Button.jsx'
import boardStyles from './Board.module.css'
import guideStyles from './GuideAction.module.css'

/** Cordis plugin name used by the client loader's diagnostics. */
export const name = 'ui-copilot'

/**
 * Services this slice needs: `slots` owns registration, the two sidebar faces own
 * navigation and the tab-type registry.
 */
export const inject = ['slots', 'sidebarRight', 'sidebarRightTabs', 'uiWorkspace']

/** Tab-type identity: also the slot key for this type's body. */
const TAB_ID = '@mozi/dsh-ui-copilot/panel'

/** What `openTab` names; distinct from the id so an extension could take it over. */
const TAB_KIND = 'ui-copilot-panel'

/** Where the display preference is remembered. */
const MODE_KEY = 'ui-copilot.mode'

/** The two gears. `auto` is the product's default; `manual` is the way out. */
const MODES = ['auto', 'manual']

/** Read the remembered mode, tolerating a broken or empty store. */
function readMode() {
  try {
    const stored = window.localStorage.getItem(MODE_KEY)
    return MODES.includes(stored) ? stored : 'auto'
  } catch {
    return 'auto'
  }
}

/** Remember the mode; a private-mode failure must not break the panel. */
function writeMode(mode) {
  try {
    window.localStorage.setItem(MODE_KEY, mode)
  } catch {
    // A storage-less browser still gets a working panel, just no memory.
  }
}

/** Where this browser last stood: the shop, or a room inside the factory. */
const PLACE_KEY = 'ui-copilot.place'

/** Rooms a person can be standing in. */
const ROOMS = ['assembly', 'quality', 'finance', 'manual']

/**
 * Read the remembered place.
 *
 * The shop is the default on purpose: most visitors are here to get something done,
 * and the factory is where you go to build or govern. Someone who was mid-way
 * through a factory room comes back to that room, not to the shop window.
 */
function readPlace() {
  try {
    const raw = window.localStorage.getItem(PLACE_KEY)
    if (raw === null) return { section: 'store', room: 'quality' }
    const parsed = JSON.parse(raw)
    const section = parsed?.section === 'factory' ? 'factory' : 'store'
    const room = ROOMS.includes(parsed?.room) ? parsed.room : 'quality'
    return { section, room }
  } catch {
    return { section: 'store', room: 'quality' }
  }
}

/** Remember the place; failure is not worth a broken panel. */
function writePlace(place) {
  try {
    window.localStorage.setItem(PLACE_KEY, JSON.stringify(place))
  } catch {
    // no memory, still works
  }
}

/**
 * Fetch the facts once per mount, with a retry from the failure state.
 *
 * The Session id goes on the query string: the audit card filters activity by
 * tenant, and the tenant comes from the Session. Asking without it would make the
 * card fall back to the ledger's tenant — right on a single-tenant deployment,
 * wrong on any other.
 * @param sessionId - the Session this panel is bound to.
 * @returns facts, a failure flag, and a retry.
 */
function useFacts(sessionId) {
  const [facts, setFacts] = useState(undefined)
  const [failed, setFailed] = useState(false)
  const [nonce, setNonce] = useState(0)

  useEffect(() => {
    let live = true
    setFailed(false)
    const query = sessionId === undefined ? '' : `&sessionId=${encodeURIComponent(sessionId)}`
    fetch(`/copilot/welcome?lang=zh${query}`, { credentials: 'same-origin' })
      .then(async response => {
        if (!response.ok) throw new Error(`HTTP ${response.status}`)
        const body = await response.json()
        if (body.enabled !== true) throw new Error('welcome disabled')
        if (live) setFacts(body.facts)
      })
      .catch(() => {
        if (live) setFailed(true)
      })
    return () => {
      live = false
    }
  }, [nonce, sessionId])

  const retry = useCallback(() => setNonce(value => value + 1), [])
  return { facts, failed, retry }
}

/**
 * The panel body.
 *
 * `sessionId` arrives as a **standard prop** from the session-scoped slot
 * (`sidebar.right.pane.tab` is declared `scope: 'session'`, and
 * `SessionStandardProps` carries the id). That is the supported way to know which
 * Session a panel is bound to; `session.js` keeps a documented DOM fallback for
 * shells that do not pass it, and says which one it used.
 * @param root0 - props.
 * @param root0.sessionId - the Session this panel belongs to.
 * @returns the panel.
 */
/**
 * 右侧到底显示什么：**跟着左边选中的人换**。
 *
 * - 掌柜：交给 `Panel`（商店 + 工厂，该有的流水线、账本、机器清单都在那儿）；
 * - 别人：交给 `EntityPanel`（团队看任务、陪伴看形象、专业看档案）。
 *
 * 为什么拆一个开关而不是在 `Panel` 里塞 if：`Panel` 那一坨是"店和厂"的事，
 * 让它去认识律师和黄蓉，等于把两种语义焊死在一起。开关只有一处，改起来不动两边。
 * @param props - 插槽给的会话与参数，原样转给 `Panel`。
 * @returns 面板。
 */
/** 刚出厂的一行回音（读一次就清掉，不反复念）。 */
export function JustShipped() {
  const [name, setName] = useState(null)
  useEffect(() => {
    try {
      const stored = window.localStorage.getItem('ui-copilot.just-shipped')
      if (stored === null || stored === '') return
      setName(stored)
      window.localStorage.removeItem('ui-copilot.just-shipped')
    } catch { /* 无痕模式忽略 */ }
  }, [])
  if (name === null) return null
  return (
    <p data-ui-copilot="just-shipped" style={{ margin: '0 0 8px', fontSize: 12.5, color: '#2f7a58' }}>
      刚出厂：{name} —— 已经在货架上了。
    </p>
  )
}

/** 里间的右侧：不看店和厂，只看里间手上的草稿与说明。 */
function WorkshopInner() {
  const [drafts, setDrafts] = useState([])
  useEffect(() => {
    fetch('/copilot/factory/drafts', { credentials: 'same-origin' })
      .then(response => (response.ok ? response.json() : undefined))
      .then(body => { if (body?.ok === true && Array.isArray(body.drafts)) setDrafts(body.drafts) })
      .catch(() => { /* 没草稿就空着 */ })
  }, [])
  return (
    <div data-ui-copilot="workshop-inner" style={{ fontSize: 13, lineHeight: 1.6 }}>
      <h3 style={{ margin: '0 0 6px' }}>里间</h3>
      <p style={{ margin: '0 0 8px', color: '#555' }}>
        鲁班在里间：能查项目文档 / 源码、写规格草稿、记教训；不出发货。要回店面和工厂，点对话头上「回店面」。
      </p>
      <p style={{ margin: '0 0 6px' }}>规格草稿（{drafts.length} 份）：</p>
      {drafts.length === 0 ? <p style={{ color: '#888' }}>还没有草稿。</p> : (
        <ul style={{ margin: 0, paddingLeft: 18 }}>
          {drafts.slice(-10).reverse().map(d => (
            <li key={d.id} style={{ marginBottom: 4 }}>
              {d.want.slice(0, 60)}
              {d.notes ? <div style={{ color: '#666' }}>{d.notes}</div> : null}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

export function RolePane(props) {
  const active = useActiveEntity()
  const [kind, setKind] = useState(null)
  /** 2026-12-15 16:15：鲁班在里间时，右侧不再摆店和厂（换成里间草稿）。 */
  const [innerMode, setInnerMode] = useState(false)
  useEffect(() => {
    let alive = true
    const load = () => {
      fetch(`/copilot/entities?user=${encodeURIComponent(readHandle())}`, { credentials: 'same-origin' })
        .then(response => response.json())
        .then(body => {
          if (!alive) return
          const found = (Array.isArray(body?.entities) ? body.entities : []).find(row => row.id === active)
          setKind(found?.rightPanel ?? 'unknown')
        })
        .catch(() => { if (alive) setKind('unknown') })
      if (active === 'shopkeeper') {
        fetch('/copilot/workshop/mode', { credentials: 'same-origin' })
          .then(response => (response.ok ? response.json() : undefined))
          .then(body => { if (alive) setInnerMode(body?.mode === 'inner') })
          .catch(() => { /* 写没改就不变 */ })
      } else {
        setInnerMode(false)
      }
    }
    load()
    const onChange = () => load()
    window.addEventListener('ui-copilot:workshop-mode', onChange)
    return () => { alive = false; window.removeEventListener('ui-copilot:workshop-mode', onChange) }
  }, [active])
  /**
   * 还没问到名册时先显示多态面板：它自己会显示"正在看"，且**不会**在我不知道
   * 该给谁看的时候，把掌柜的账本先亮出来（那是最容易泄漏的一种错）。
   */
  /**
   * 导览卡挂在**店与厂之外**。
   *
   * 上一版放在"应用商店"那个分支里，而 Panel 会记住上次停在哪——
   * 老板上次在工厂点过出货，重启后再进来就停在工厂，于是"怎么玩"根本看不见。
   * 它是进门第一件该看的事，不该取决于上次站在哪儿。
   */
  if (kind === 'store' && active === 'shopkeeper' && innerMode) {
    return (
      <div className={paneStyles.pane} data-ui-copilot="role-pane" data-kind="inner">
        <WorkshopInner />
      </div>
    )
  }
  if (kind === 'store' && active === 'shopkeeper') {
    return (
      <div className={paneStyles.pane} data-ui-copilot="role-pane">
        {/*
          先看他这个人，再看他管着的店与厂。
          上一版只有店、厂、产线——"鲁班是谁"反而要自己拼出来，
          点开作坊主人却看不见这个人的出厂设置，是最没道理的一件事。
        */}
        <SpecCard entityId="shopkeeper" />
        <HowToPlay />
        <Panel {...props} />
      </div>
    )
  }
  if (kind === 'store') return <Panel {...props} />
  /**
   * **陪人型只留"名字 + 她的脸"。**
   *
   * 老板 2026-11-23 22:13 的原话：
   * "右侧就是显示一个名字和下面的头像，将来这个头像可以是一个可以动的视频，
   *  可以互动的 ai 形象是第三步，其他的显示都是多余"。
   *
   * 所以这一栏不挂 SpecCard（出厂设置）、不挂 Places（她在哪儿）、
   * 不挂 Shifts——**那些是给开发看的，不是给跟她说话的人看的。**
   */
  if (kind === 'presence') {
    return (
      <div className={paneStyles.pane} data-ui-copilot="role-pane" data-kind="presence">
        <EntityPanel />
      </div>
    )
  }
  return (
    <div className={paneStyles.pane} data-ui-copilot="role-pane">
      <SpecCard entityId={active} />
      {/**
        * "她这一天"挂在 SpecCard 里面（见 SpecCard）。
        * 这里不再重复挂一次——同一块面板上出现两个同名卡片，比不显示更糟。
        */}
      <EntityPanel />
      {/**
        * 这世上有哪几个地方。
        *
        * 她回得慢的时候，老板需要看见"她在藏书楼、那儿不许出声"，
        * 而不是只看见一个"慢"字。这块只读，谁在哪儿是各人自己走过去的。
        */}
      <Places />
    </div>
  )
}

export function Panel({ sessionId, params }) {
  /** 参数优先、插槽兜底：点卡片进来的是专属视图。 */
  const targetSession = params?.sessionId ?? sessionId
  const [place, setPlace] = useState(readPlace)
  /** 面板内"当前是谁"：掌柜是默认态，点卡片换人。 */
  const [activeExpert, setActiveExpert] = useState('shopkeeper')
  const { facts, failed, retry } = useFacts(targetSession)
  /**
   * How far along this browser is. Read once and kept in state: a write has to be
   * visible to this screen immediately (the hint is meant to arrive the next time
   * the panel opens, not after a reload).
   */
  const [progress, setProgress] = useState(readProgress)
  const onWrote = useCallback(() => setProgress(recordWrite()), [])
  const onDismissRisk = useCallback(signature => setProgress(dismissRisk(signature)), [])
  const onDismissVeteran = useCallback(() => setProgress(dismissVeteran()), [])

  // One line per source change: `slot` means the supported prop arrived, `dom` means
  // the documented fallback is carrying the identity. Worth seeing in a console.
  const sessionSource = useMemo(() => resolveSession({ fromSlot: targetSession }).source, [targetSession])
  useEffect(() => {
    console.log(`[ui-copilot] panel session source=${sessionSource}`)
  }, [sessionSource])

  /** Move to a region or a room; the address is remembered, the facts are not re-read. */
  const go = useCallback((section, room) => {
    setPlace(current => {
      const next = { section, room: room ?? current.room }
      writePlace(next)
      return next
    })
  }, [])
  const changeMode = useCallback(next => go(next === 'manual' ? 'factory' : 'factory', next === 'manual' ? 'manual' : 'quality'), [go])

  /**
   * The counter sits in the host's home, outside this component's tree, so it asks
   * for a walk through a window event instead of a prop. Keeping the listener here
   * means one place decides where "看账本" lands.
   */
  useEffect(() => {
    const onGo = event => {
      const detail = event?.detail
      if (detail?.section !== 'store' && detail?.section !== 'factory') return
      go(detail.section, detail.room)
    }
    window.addEventListener('ui-copilot:go', onGo)
    return () => window.removeEventListener('ui-copilot:go', onGo)
  }, [go])

  /**
   * The header controls: the gear switch, and the way to the board.
   *
   * They travel together because both headers (welcome and manual) render one slot;
   * the board link is deliberately quiet — it is a door, not the next step.
   */
  const boardEntry = useMemo(() => (
    <div className={boardStyles.wrap}>
      <button
        type="button"
        className={boardStyles.link}
        data-ui-copilot="board-entry"
        title={COPY.board.hint}
        onClick={() => window.open('/copilot/dashboard', '_blank', 'noopener')}
      >
        {COPY.board.entry} ↗
      </button>
    </div>
  ), [])

  const nav = (
    <SectionNav
      section={place.section}
      room={place.room}
      onSection={section => go(section)}
      onRoom={room => go('factory', room)}
    />
  )

  if (place.section === 'store') {
    return (
      <div className={shellStyles.root} data-ui-copilot="shell" data-session={targetSession} data-expert={activeExpert}>
        {nav}
        {activeExpert === 'shopkeeper' ? null : (
          <section data-ui-copilot="expert-shell">
            <div className={shellStyles.expertBar}>
              <span data-ui-copilot="expert-current">{COPY.chat.current(activeExpert)}</span>
              <button type="button" data-ui-copilot="expert-back" onClick={() => setActiveExpert('shopkeeper')}>
                {COPY.chat.back}
              </button>
            </div>
            {/* key：换人即重挂，旧消息随组件销毁——结构上不可能串台 */}
            <ExpertChat key={activeExpert} expert={activeExpert} />
          </section>
        )}
        {/* 刚出厂的回音：同名替换时卡片几乎没变化，不给一行字就像"点了没反应" */}
        <JustShipped />
        <StoreSkeleton
          onCustomize={() => go('factory', 'assembly')}
          onPickExpert={name => { setActiveExpert(name); }}
        />
      </div>
    )
  }

  if (place.room === 'manual') {
    return (
      <div className={shellStyles.root} data-ui-copilot="shell" data-session={targetSession} data-expert={activeExpert}>
        {nav}
        <Manual
          modeControl={boardEntry}
          onBack={() => go('factory', 'quality')}
          sessionId={targetSession}
          onChanged={retry}
          onWrote={onWrote}
          budget={facts?.budget}
        />
      </div>
    )
  }

  if (place.room === 'assembly') {
    return (
      <div className={shellStyles.root} data-ui-copilot="shell" data-session={targetSession} data-expert={activeExpert}>
        {nav}
        <Assembly sessionId={targetSession} onStore={() => go('store')} />
      </div>
    )
  }

  /**
   * The factory's two furnished rooms.
   *
   * The four cards did not change — they were *re-homed*: rules, health and the audit
   * trail belong to the quality desk (they answer "is this safe"), the ledger belongs
   * to finance (it answers "what does it cost"). The board keeps its own door in
   * finance, because that is the room about money.
   */
  const finance = place.room === 'finance'
  return (
    <div className={shellStyles.root} data-ui-copilot="shell">
      {nav}
      <Welcome
        facts={facts}
        failed={failed}
        onRetry={retry}
        modeControl={boardEntry}
        sessionId={targetSession}
        onChanged={retry}
        onWrote={onWrote}
        progress={progress}
        onDismissRisk={onDismissRisk}
        onDismissVeteran={onDismissVeteran}
        onOpenManual={() => go('factory', 'manual')}
        cards={finance ? ['budget'] : ['policy', 'health', 'audit']}
        heading={finance
          ? { title: COPY.rooms.finance, intro: COPY.rooms.financeHint }
          : { title: COPY.rooms.quality, intro: COPY.rooms.qualityHint }}
      />
    </div>
  )
}

/**
 * Register the tab type, its body, and the guide row.
 * @param ctx - client Cordis context.
 */
/**
 * 主区域：**进了哪间屋，中间就是那间屋的群聊。**
 *
 * 不在屋里就是平常的对话。切换靠一份 localStorage + 一个事件——
 * 因为左栏（入口）和中间（内容）是两个互不相认的插槽。
 */
function MainPane() {
  const [room, setRoom] = useState(readRoomPlace)
  const active = useActiveEntity()
  const [page, setPage] = useState('')

  useEffect(() => {
    const onRoom = () => setRoom(readRoomPlace())
    window.addEventListener('ui-copilot:room', onRoom)
    return () => window.removeEventListener('ui-copilot:room', onRoom)
  }, [])

  /**
   * **他有没有自己的台子。**
   *
   * 老板 12-12 22:2x："每个 agent 的业务逻辑都不一样的啊，只有独立路由才是多态的。"
   * 23:1x 又补了一刀："这个侦察兵的台子应该也包括对话框。这是一个整体，
   * 不能拆分成两个页面，就乱套了。"
   *
   * 所以不是"另开一个页面"——**中间这一块就换成他的台子**，
   * 而台子下面是同一个 EntityChat（对话还是那个对话，人还是那个人）。
   */
  useEffect(() => {
    let alive = true
    setPage('')
    if (!active) return () => { alive = false }
    fetch(`/copilot/entity/state?entityId=${encodeURIComponent(active)}&user=${encodeURIComponent(readHandle())}`, { credentials: 'same-origin' })
      .then((response) => response.json())
      .then((body) => {
        if (!alive) return
        const url = body?.ok === true ? String(body?.entity?.page || '') : ''
        setPage(url)
      })
      .catch(() => { if (alive) setPage('') })
    return () => { alive = false }
  }, [active])

  if (room !== '') return <RoomChat place={room} />
  if (page !== '') {
    return (
      <div className={shellStyles.stage}>
        <iframe className={shellStyles.stageFrame} src={page} title="他的台子" />
        <div className={shellStyles.stageTalk}><EntityChat /></div>
      </div>
    )
  }
  return <EntityChat />
}

export function apply(ctx) {
  /**
   * 左栏换成"人 / 团队"。
   *
   * 宿主自己的左侧会话列表由 ui-workspace 占着 `sidebar.workspaces`（priority 0）。
   * 插槽规则：同一格子按 priority **升序**，最低的那个渲染（`ui-slots/src/index.ts:802`），
   * 所以 -1 就能顶掉它——不用改宿主。
   *
   * 代价说清楚：换掉之后宿主的"会话列表"就不在界面上了。
   * 这是设计意图（左栏是人不是会话），但中间对话区还在宿主那边，下一步再接。
   */
  /**
   * 把"插件 / 更多"从左栏藏起来——它们属于工厂，不属于"人"。
   *
   * 只藏左栏顶部那组（`panelList` 里），**底部那个"更多"不动**（那是系统菜单，
   * 藏掉会把设置一起锁死）。工厂面板里有对应入口，能点回宿主的页面。
   */
  const hideStyle = document.createElement('style')
  hideStyle.dataset.uiCopilot = 'hide-machine-entries'
  hideStyle.textContent = `
    /* 侧栏根节点不是 aside，而是 [data-sidebar-scrollport] 的祖先；用属性锚定更稳。 */
    [data-sidebar-scrollport] [class*="panelList"] [aria-label="插件"],
    [data-sidebar-scrollport] [class*="panelList"] [aria-label="更多"] { display: none !important; }
    /* 2026-12-15 18:45：墨子的对话单位是「人/实体」，不是「会话」——宿主原生「新会话」入口藏掉（底层 session 机制保留）。 */
    [class*="newSessionRow"] { display: none !important; }
  `
  document.head.appendChild(hideStyle)

  const disposeRail = ctx.slots.inject('sidebar.workspaces', () => ctx.slots.register(
    { name: 'sidebar.workspaces', priority: -1 },
    PeopleRail,
  ))

  /**
   * 中间：换成"跟选中的人的对话"，顶掉宿主那份会话聊天。
   *
   * 同样用 priority -1 遮蔽 `main.conversation`（宿主的会话视图）。
   * 代价：宿主原有的工具调用/审批界面暂时看不到了——能力仍在（走 agent 循环），
   * 只是渲染换成了我们的；工具动作先用文字行显示。
   */
  const disposeCenter = ctx.slots.inject('main.conversation', () => ctx.slots.register(
    { name: 'main.conversation', priority: -1 },
    MainPane,
  ))

  /**
   * 让界面能主动把右侧那扇门推开。
   *
   * 老板的要求：点进作坊，右侧就该看见店面与厂房。面板是宿主的 tab，
   * 只有插件自己知道怎么开它——所以这里开一个小小的事件口子。
   */
  /**
   * 把右侧那扇门推开；没就绪就再试两次。
   *
   * 实测：进作坊发出的第一次打开请求可能早于 tab 注册（被 catch 吞掉），
   * 于是"右侧能看店和厂"落空。重试两次（300ms/600ms）足够跨过这个窗口。
   */
  const openPanel = (attempt = 0) => {
    try {
      ctx.sidebarRight.openTab(TAB_KIND)
    } catch {
      if (attempt >= 2) return
      window.setTimeout(() => openPanel(attempt + 1), 300 * (attempt + 1))
    }
  }
  window.addEventListener('ui-copilot:open-panel', openPanel)

  const disposeType = ctx.sidebarRightTabs.register({
    id: TAB_ID,
    kind: TAB_KIND,
    /**
     * 卡片可以把"要显示哪个会话"带进来。
     * 已知边界：一旦带了 params，面板就固定显示那个会话，用户在侧边栏切别处时它不跟随——
     * 这是"专属视图"的产品语义，不是 bug。
     */
    params: { sessionId: 'string' },
    // A page type: no `patterns`, so it is opened by kind and claims no address.
    title: () => 'Copilot',
    // The guide's entry list is the only way a *user* can open a page type: the
    // add control opens the guide, and the guide lists these entries as capsules.
    guide: [{
      id: 'ui-copilot.open',
      order: 10,
      title: () => 'Copilot',
      description: () => '看一眼现在的状态，或者让我帮你改配置',
    }],
  })

  const disposeBody = ctx.slots.inject('sidebar.right.pane.tab', () => ctx.slots.register({
    name: 'sidebar.right.pane.tab',
    key: TAB_ID,
  }, RolePane))

  /**
   * 右侧那块布景：进哪间屋就画哪间屋。
   *
   * 为什么不塞进人物面板里：人在屋里的时候，老板要看的是"这屋子什么样、谁在里头"，
   * 不是"黄蓉此刻的欲望值"。场景和履历是两个视角，混在一屏上哪个都看不清。
   */
  const SCENE_KIND = 'ui-copilot-scene'
  const SCENE_ID = '@mozi/dsh-ui-copilot/scene'
  const disposeSceneType = ctx.sidebarRightTabs.register({
    id: SCENE_ID,
    kind: SCENE_KIND,
    title: () => '布景',
    guide: [{
      id: 'ui-copilot.scene',
      order: 11,
      title: () => '布景',
      description: () => '看了哪儿、屋里都有谁',
    }],
  })
  const disposeSceneBody = ctx.slots.inject('sidebar.right.pane.tab', () => ctx.slots.register({
    name: 'sidebar.right.pane.tab',
    key: SCENE_ID,
  }, RoomScene))

  /**
   * 进/出屋子时，把右侧那扇门换到布景上（或换回来）。
   *
   * **这里不能用 hook。** `apply` 是安装函数，不是组件——在里面调 `useEffect`
   * 会直接抛 "Invalid hook call"，整个客户端挂掉：左栏空白、人也找不到。
   * 所以用普通事件监听，清理由 `ctx.effect` 管。
   */
  const onRoomTab = () => {
    const place = readRoomPlace()
    try {
      ctx.sidebarRight.openTab(place === '' ? TAB_KIND : SCENE_KIND)
    } catch {
      /* tab 还没注册就下次再说 */
    }
  }
  window.addEventListener('ui-copilot:room', onRoomTab)
  ctx.effect(() => () => window.removeEventListener('ui-copilot:room', onRoomTab))

  // The guide's action list only renders while the guide tab's menu is open; the
  // row is registered regardless so the seat stays proven even when nothing is clicked.
  /**
   * The counter, standing in the host's blank-session home.
   *
   * `conversation.hero.frame` is an `hoc` slot: entries wrap the owner's `children`
   * instead of replacing them. That is the whole point — we are a guest in the home,
   * not its owner. The host keeps the composer, the chat surface and the layout; we
   * add a counter above it and always render `children` back.
   *
   * `hero` tells us whether this render position is actually the blank home; without
   * it we would also decorate sessions that merely look similar.
   */
  const disposeCounter = ctx.slots.inject('conversation.hero.frame', () => ctx.slots.register({
    name: 'conversation.hero.frame',
    id: 'ui-copilot-counter',
    order: 20,
  }, function ShopkeeperFrame({ children, hero }) {
    const counterFrame = counterStyles.frame
    if (hero !== true) return children
    // The counter goes *below* the host's headline and above the composer: reading
    // order becomes "here is the shop → here is the shopkeeper → say something",
    // which is the counter's job. The wrapper only centres the group; it never
    // removes what the host rendered.
    return (
      <div className={counterFrame}>
        <Counter onOpenPanel={() => ctx.sidebarRight.openTab(TAB_KIND)} />
        {children}
      </div>
    )
  }))

  const disposeAction = ctx.slots.inject('sidebar.right.tab.guide.actions', () => ctx.slots.register({
    name: 'sidebar.right.tab.guide.actions',
    // A list slot addresses each entry by `id`; without one the whole plugin fails
    // to activate ("list slot ... requires options.id"), not just this row.
    id: 'ui-copilot.open-panel',
  }, function OpenCopilotRow({ onDismiss }) {
    return (
      <button
        type="button"
        className={guideStyles.action}
        data-ui-copilot="guide-action"
        onClick={() => {
          ctx.sidebarRight.openTab(TAB_KIND)
          onDismiss?.()
        }}
      >
        <span className={guideStyles.mark} aria-hidden="true">◆</span>
        打开 Copilot
      </button>
    )
  }))

  /**
   * Opening a session from outside the panel.
   *
   * The shelf lives in the host's home and the panel lives in the sidebar; neither owns
   * `uiWorkspace`. So the click travels as an event and the plugin (which does have the
   * service) performs the jump — one place that knows how to switch sessions.
   */
  ctx.effect(() => () => {
    disposeType()
    disposeBody()
    disposeAction()
    disposeCounter()
    disposeRail()
    disposeCenter()
    hideStyle.remove()
    window.removeEventListener('ui-copilot:open-panel', openPanel)
  })

  console.log('[ui-copilot] client active: tab type, pane body, guide action, shopkeeper counter')
}
