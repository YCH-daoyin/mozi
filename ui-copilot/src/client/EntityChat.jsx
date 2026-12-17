/**
 * 中间：跟左侧选中的人的对话。
 *
 * 换人就换对话——每个人的消息各自存在 localStorage，互不串台。
 * 说话走 `/copilot/entity/say`（真实 agent 循环，能力由名册里的 tools 决定）。
 */
import { useEffect, useRef, useState } from 'react'

import { RichText } from './RichText.jsx'
import { useStickToBottom } from './useStickToBottom.js'
import styles from './EntityChat.module.css'
import { COPY } from './copy.js'
import { readHandle } from './who.js'
import { useActiveEntity, writeActive } from './activeEntity.js'
import { ExpertChat, ctxOf, speakOut } from './ExpertChat.jsx'
import { loadGoods, sendGift } from './gift.js'

const threadKey = id => `ui-copilot:thread:${id}`
const readThread = id => {
  try {
    const raw = window.localStorage.getItem(threadKey(id))
    return raw === null ? [] : JSON.parse(raw)
  } catch { return [] }
}
const writeThread = (id, rows) => {
  try { window.localStorage.setItem(threadKey(id), JSON.stringify(rows.slice(-60))) } catch { /* 满了就算了 */ }
}

export function EntityChat() {
  const [entities, setEntities] = useState([])
  const active = useActiveEntity()
  const [rows, setRows] = useState(() => readThread(active))
  const [draft, setDraft] = useState('')
  const [busy, setBusy] = useState(false)
  /** 自己发一句就加一：让消息区无条件停在最新一条上。 */
  const [sentAt, setSentAt] = useState(0)
  const listRef = useRef(null)
  const rootRef = useRef(null)
  /**
   * **这一轮有没有对不上的地方**（2026-12-13）。
   *
   * ⚠ 这两个 hook **必须**放在这里——组件中段有一道 `if (active.startsWith('expert:'))`
   * 的提前返回（见下方注释）。昨天写在那道返回之后，hook 数量随分支变化，
   * 一点门客整块对话区就崩。所以：**状态和副作用写在返回之前，按钮写在返回之后。**
   *
   * 只取一个布尔：最近的 findings 里有没有红的。有就红点、没有就绿点，
   * 不用点开也知道——这是"第一眼"的全部意思。出错不动状态（网络抖一下不该变红）。
   */
  const [alert, setAlert] = useState(false)
  /** P4（2026-12-15 15:52）：鲁班显式手面开关——店面 / 进里间。 */
  const [innerMode, setInnerMode] = useState(false)
  useEffect(() => {
    if (active !== 'shopkeeper') return undefined
    let alive = true
    fetch('/copilot/workshop/mode', { credentials: 'same-origin' })
      .then(response => (response.ok ? response.json() : undefined))
      .then(body => { if (alive && body?.ok === true) setInnerMode(body.mode === 'inner') })
      .catch(() => { /* 读不到就当店面 */ })
    return () => { alive = false }
  }, [active])
  /** 2026-12-15 16:30：实时过程（干活时轮询脉，显示正在做第几步）+ 鲁班设置面板（权限/模型）。 */
  const [liveSteps, setLiveSteps] = useState([])
  const [showSettings, setShowSettings] = useState(false)
  const [settings, setSettings] = useState(undefined)
  const loadSettings = () => {
    fetch('/copilot/workshop/settings', { credentials: 'same-origin' })
      .then(response => (response.ok ? response.json() : undefined))
      .then(body => { if (body?.ok === true) setSettings(body) })
      .catch(() => { /* 读不到就先不显示设置 */ })
  }
  const postSettings = async (patch) => {
    const body = await fetch('/copilot/workshop/settings', {
      method: 'POST', credentials: 'same-origin',
      headers: { 'content-type': 'application/json' }, body: JSON.stringify(patch),
    }).then(r => r.json()).catch(() => undefined)
    if (body?.ok === true) {
      setSettings(body)
      if (typeof body.mode === 'string') setInnerMode(body.mode === 'inner')
      try { window.dispatchEvent(new CustomEvent('ui-copilot:workshop-mode')) } catch { /* 忽略 */ }
    }
  }
  useEffect(() => {
    if (active !== 'shopkeeper') return undefined
    loadSettings()
    return undefined
  }, [active, showSettings])
  /**
   * **送她一样东西**（2026-12-17 红队派活）。
   *
   * ⚠ state 必须写在下面那道 `active.startsWith('expert:')` 提前返回**上面**——
   * hook 数随分支变，整块对话区会崩（见那道返回上方的注释）。
   * 🎁 只给世界里的人（`active !== 'shopkeeper'` 且不是鲁班自己）；
   * 走的两条路跟老专家页同一对：GET goods、POST gift（body 只有 expertId 和 goods）。
   */
  const [giftOpen, setGiftOpen] = useState(false)
  const [giftGoods, setGiftGoods] = useState([])
  const [giftBusy, setGiftBusy] = useState(false)
  const [giftLine, setGiftLine] = useState('')
  const giftSay = (text) => {
    setGiftLine(text)
    window.setTimeout(() => setGiftLine(v => (v === text ? '' : v)), 8000)
  }
  const toggleGift = async () => {
    if (giftOpen) { setGiftOpen(false); return }
    setGiftGoods(await loadGoods())
    setGiftOpen(true)
  }
  const giveGift = async (goodsId) => {
    if (giftBusy) return
    setGiftBusy(true)
    try {
      giftSay(await sendGift(active, goodsId))
      setGiftOpen(false)
    } finally { setGiftBusy(false) }
  }
  /** 2026-12-15 17:10：复制反馈/朗读状态。 */
  const [copiedAt, setCopiedAt] = useState(-1)
  const copyText = async (text, idx) => {
    try {
      if (navigator.clipboard?.writeText) await navigator.clipboard.writeText(text)
      else {
        const ta = document.createElement('textarea'); ta.value = text; document.body.appendChild(ta); ta.select(); document.execCommand('copy'); document.body.removeChild(ta)
      }
      setCopiedAt(idx)
      window.setTimeout(() => setCopiedAt(v => (v === idx ? -1 : v)), 1200)
    } catch { /* 复制失败不闹 */ }
  }
  /** 2026-12-15 17:12：改用陪伴型/专家同一套 TTS（/copilot/expert/voice：deepseek 流式 PCM / edge mp3），不用浏览器 speechSynthesis。 */
  const voiceRef = useRef(null)
  const [speakingKey, setSpeakingKey] = useState(-1)
  const speakText = (text, idx) => {
    try {
      if (voiceRef.current) { voiceRef.current.stop(); voiceRef.current = null; setSpeakingKey(-1); if (speakingKey === idx) return }
      if (!text || !text.trim()) return
      /** 关键（17:16 修）：AudioContext 必须在**点击这次手势里**创建/resume；等 fetch 回来再建就已经是 suspended，没声。 */
      ctxOf()
      const expertName = active === 'shopkeeper' ? '鲁班' : (me?.name ?? active)
      const handle = speakOut(expertName, text)
      voiceRef.current = handle
      setSpeakingKey(idx)
      // 播放结束/停止后复原按钮（轮询句柄状态：简易处理）
      const timer = window.setInterval(() => {
        const h = voiceRef.current
        if (!h) { window.clearInterval(timer); return }
        if (h.stopped) { window.clearInterval(timer); setSpeakingKey(-1) }
      }, 500)
      window.setTimeout(() => { window.clearInterval(timer) }, 120000)
    } catch { /* 语音失败不影响对话 */ }
  }
  const startVoice = () => {
    try {
      const SR = window.SpeechRecognition || window.webkitSpeechRecognition
      if (!SR) { alert('这个浏览器不支持语音输入'); return }
      const rec = new SR(); rec.lang = 'zh-CN'; rec.interimResults = false
      rec.onresult = (ev) => {
        const said = ev.results?.[0]?.[0]?.transcript ?? ''
        if (said) setDraft(v => (v ? v + ' ' : '') + said)
      }
      rec.start()
    } catch { /* 忽略 */ }
  }
  useEffect(() => {
    if (!busy) return undefined
    let alive = true
    const tick = () => {
      fetch(`/copilot/pulse?n=1&entity=${encodeURIComponent(active)}`, { credentials: 'same-origin' })
        .then(response => (response.ok ? response.json() : undefined))
        .then(body => {
          if (!alive || body?.ok !== true) return
          const trace = (Array.isArray(body.traces) ? body.traces : [])[0]
          setLiveSteps(trace?.stepsDetail ?? [])
        })
        .catch(() => { /* 抖一下不动 */ })
    }
    tick()
    const timer = window.setInterval(tick, 1200)
    return () => { alive = false; window.clearInterval(timer) }
  }, [busy, active])
  const toggleInner = async () => {
    const want = innerMode ? 'store' : 'inner'
    const answer = await fetch('/copilot/workshop/mode', {
      method: 'POST', credentials: 'same-origin',
      headers: { 'content-type': 'application/json' }, body: JSON.stringify({ mode: want }),
    }).then(r => r.json()).catch(() => undefined)
    if (answer?.ok === true) {
      setInnerMode(answer.mode === 'inner')
      try { window.dispatchEvent(new CustomEvent('ui-copilot:workshop-mode')) } catch { /* 忽略 */ }
    }
  }
  useEffect(() => {
    let alive = true
    const tick = () => {
      fetch(`/copilot/pulse?n=3&entity=${encodeURIComponent(active)}`, { credentials: 'same-origin' })
        .then(response => (response.ok ? response.json() : undefined))
        .then(body => {
          if (!alive || body?.ok !== true) return
          setAlert((body.findings ?? []).some(row => row.level === 'red'))
        })
        .catch(() => { /* 抖一下不动状态 */ })
    }
    tick()
    const timer = setInterval(tick, 2000)
    return () => { alive = false; clearInterval(timer) }
  }, [active])

  /**
   * 把这块撑满宿主给的格子。
   *
   * 为什么不用纯 CSS：挂载点（宿主的 main.conversation 插槽容器）不是 flex 列，
   * `height:100%` 和 `flex:1 1 auto` 都算成 0，于是整块按内容流排——
   * 输入框就跟着对话往下掉（改了两次都没修掉，就是因为没量真实父高度）。
   * 所以这里直接量父容器、把高度写在自己身上；父容器变高变矮都跟着变。
   */
  useEffect(() => {
    const node = rootRef.current
    const parent = node?.parentElement
    if (!node || !parent) return undefined
    const apply = () => {
      const box = parent.getBoundingClientRect()
      const next = Math.round(box.height)
      node.style.height = next > 0 ? `${next}px` : ''
    }
    apply()
    const observer = new ResizeObserver(apply)
    observer.observe(parent)
    window.addEventListener('resize', apply)
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', apply)
    }
  }, [])

  useEffect(() => {
    let alive = true
    fetch(`/copilot/entities?user=${encodeURIComponent(readHandle())}`, { credentials: 'same-origin' })
      .then(r => r.json())
      .then(body => { if (alive && Array.isArray(body?.entities)) setEntities(body.entities) })
      .catch(() => {})
    return () => { alive = false }
  }, [])

  /**
   * 换人：换一整个对话。
   *
   * 只依赖 `active` 一个来源：左栏写、这里读，"头像指着谁"和"在跟谁说话"
   * 结构上就不会分家。线程也从 `active` 重新取，不另存一份索引。
   */
  useEffect(() => {
    setRows(readThread(active))
    setDraft('')
  }, [active])

  /**
   * 进作坊就把店和厂摆在右手边。
   *
   * 上一版只在"第一次开场"时推开面板——**已经聊过的人再进来，右侧是空的**，
   * 于是"店厂全无"。这件事跟有没有历史无关：只要他站在作坊里，右边就该看得见店和厂。
   */
  useEffect(() => {
    if (active !== 'shopkeeper') return
    window.dispatchEvent(new CustomEvent('ui-copilot:open-panel'))
  }, [active])

  /**
   * **进作坊，他先开口。**
   *
   * 老板的要求：点进鲁班作坊，不该等他先说话——伙计见客进门，先迎一句，
   * 顺带把作坊和厂房怎么用讲明白（他就是这个项目的活 readme）。
   *
   * 平台只发一条**舞台提示**（"老板刚走进作坊"），说什么由他自己定；
   * 只在这个人的对话还空着时开场，不重复念叨。
   */
  useEffect(() => {
    if (active !== 'shopkeeper') return
    if (readThread(active).length > 0) return
    /**
     * **只迎一次**。
     *
     * 老板要的是"首次进入鲁班"。每次线程为空都演一遍开场，第二次就成噪声了。
     * 记在本地（跟对话线程同一个位置），换浏览器才会再听到。
     */
    const openedKey = `ui-copilot.opened:${readHandle()}`
    try { if (window.localStorage.getItem(openedKey) === '1') return } catch { /* 无痕模式：照演 */ }
    let alive = true
    setBusy(true)
    setLiveSteps([])
    fetch('/copilot/entity/say', {
      method: 'POST', credentials: 'same-origin',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ entityId: 'shopkeeper', opening: true, user: readHandle(), section: 'store' }),
    })
      .then(response => response.json())
      .then(body => {
        if (!alive) return
        const said = typeof body?.reply === 'string' ? body.reply.trim() : ''
        if (said === '') return
        const opened = [{ role: 'person', text: said, at: Date.now() }]
        setRows(opened)
        writeThread('shopkeeper', opened)
        try { window.localStorage.setItem(openedKey, '1') } catch { /* 忽略 */ }
        // 开场时右侧要落在店面（不是停在上次的工厂页）
        window.dispatchEvent(new CustomEvent('ui-copilot:go', { detail: { section: 'store' } }))
      })
      .catch(() => {})
      .finally(() => { if (alive) setBusy(false) })
    return () => { alive = false }
  }, [active])

  /**
   * 贴底交给共用的小钩子：老板在底下就跟着走，他往上翻旧话时不许把他拽回来。
   * （之前是"只要有新内容就滚到底"，翻历史翻到一半会被弹回去。）
   */
  useStickToBottom(listRef, [rows, busy], sentAt)

  const send = async () => {
    const text = draft.trim()
    if (text === '' || busy) return
    const now = Date.now()
    const next = [...rows, { role: 'user', text, at: now }]
    setRows(next); writeThread(active, next); setDraft(''); setSentAt(value => value + 1); setBusy(true)
    try {
      const answer = await fetch('/copilot/entity/say', {
        method: 'POST', credentials: 'same-origin',
        headers: { 'content-type': 'application/json' },
        // 带上说话人：这句话要记进**他**的记忆里，不然后台不知道是谁说的。
        body: JSON.stringify({ entityId: active, text, user: readHandle() }),
      }).then(r => r.json())
      const said = typeof answer?.reply === 'string' ? answer.reply.trim() : ''
      const denied = Array.isArray(answer?.toolActions) ? answer.toolActions : []
      /**
       * 他指了哪儿——**界面真的跟着走**。
       *
       * 以前他只能说"点左边那位"，界面不动；现在工具给了动作，这里执行，
       * 并且留一行说明（为什么被带过去），不让界面无缘无故跳。
       */
      const moved = []
      for (const action of Array.isArray(answer?.actions) ? answer.actions : []) {
        if (action?.type === 'selectEntity' && typeof action.entityId === 'string') {
          writeActive(action.entityId)
          moved.push({ role: 'note', text: `已带您到「${action.why || action.entityId}」——想回掌柜，点右上角「回掌柜」。` })
        } else if (action?.type === 'openFactory') {
          window.dispatchEvent(new CustomEvent('ui-copilot:go', { detail: { section: 'factory', room: action.room === 'quality' ? 'quality' : 'assembly' } }))
          moved.push({ role: 'note', text: `掌柜把您带到${action.room === 'quality' ? '后厂·体检' : '后厂·装配线'}` })
        } else if (action?.type === 'staffChanged') {
          // 花名册变了：让左栏重拉一次（门客多了一个人）
          window.dispatchEvent(new CustomEvent('ui-copilot:staff-changed'))
          moved.push({ role: 'note', text: `门客里多了一位：${action.why ?? ''}` })
        } else if (action?.type === 'openStore') {
          window.dispatchEvent(new CustomEvent('ui-copilot:go', { detail: { section: 'store' } }))
          moved.push({ role: 'note', text: '掌柜把您带回店面' })
        }
      }
      const after = [
        ...next,
        ...(said === '' ? [{ role: 'person', text: COPY.chat.failed, at: Date.now() }] : [{ role: 'person', text: said, at: Date.now() }]),
        ...denied.map(line => ({ role: 'note', text: line })),
        ...moved,
      ]
      setRows(after); writeThread(active, after)
    } catch {
      const after = [...next, { role: 'person', text: COPY.chat.failed, at: Date.now() }]
      setRows(after); writeThread(active, after)
    } finally {
      setBusy(false)
    }
  }

  /**
   * 货架上门客的对话走**专家通道**。
   *
   * 他们的 id 是 `expert:<名字>`（造出来的人，不是名册里自带的），
   * 对话入口是 `/copilot/expert/say`——不能拿实体那套去问，否则只会拿到 400。
   * key 用名字：换人即重挂，结构上不会串台。
   *
   * ⚠ **这里是一道提前返回，任何新 `useState` / `useEffect` 都必须写在它上面。**
   *
   * 踩过（2026-12-13 12:0x，血的）：给对话头加了一个「脉」按钮，状态和轮询
   * 却写在下面那个 `return (` 之前——也就是**这道提前返回之后**。
   * 结果：跟掌柜说话时这一轮跑 16 个 hook，点门客时走上面那条路只跑 14 个，
   * React 报 "Rendered more hooks than during the previous render"，
   * **整块对话区崩掉，宿主接管成空白首页**。
   * 老板看到的就是"司墨和侦察兵的页面全变成鲁班的了"。
   *
   * 判据很简单：hooks 数在一棵组件树里必须恒定，提前返回会改变它。
   * 要加东西，加在上面那段（29–120 行）里。
   */
  if (active.startsWith('expert:')) {
    return <ExpertChat key={active} expert={active.slice('expert:'.length)} />
  }

  const me = entities.find(entity => entity.id === active)

  return (
    <div className={styles.frame} data-ui-copilot="entity-chat" data-entity={active}>
      <div className={styles.root}>
      <header className={styles.head}>
        <span className={styles.who}>{me?.name ?? active}</span>
        <span className={styles.role}>{me?.role ?? ''}</span>
        {/*
          回退：人是会走错门的。老板被带到财务那儿，发现问错人了，
          界面上必须有一步能回去——不能逼他刷新页面或者自己找左栏。
        */}
        {/*
          **脉**：这个人的内部脉络。
          老板 2026-12-13："是每个智能体的内部处理逻辑的关键脉络……
          点开任何一个智能体交流的时候都能够出现。"
          长在对话头上，跟着当前这个人走；浮窗，不打断手头的对话。
        */}
        <button
          type="button"
          className={styles.pulse}
          data-alert={alert ? 'true' : undefined}
          data-ui-copilot="entity-pulse"
          title={alert ? '这一轮有对不上的地方' : '看他这一轮内部走了哪几步'}
          onClick={() => window.open(
            `/copilot/pulse/page?entity=${encodeURIComponent(active)}`,
            `pulse-${active}`,
            'width=620,height=800,menubar=no,toolbar=no,location=no,status=no',
          )}
        >
          <span className={styles.dot} aria-hidden="true" />
          脉
        </button>
        {active === 'shopkeeper' ? (
          <>
            <button
              type="button"
              className={styles.back}
              data-ui-copilot="workshop-mode"
              data-on={innerMode ? 'true' : 'false'}
              title={innerMode ? '里间：可用 workshop_* / shop_memo 等里间工具' : '店面：只用店里的手；进里间才带里间工具'}
              onClick={() => void toggleInner()}
            >
              {innerMode ? '回店面' : '进里间'}
            </button>
            <button
              type="button"
              className={styles.back}
              data-ui-copilot="workshop-settings-toggle"
              title="改鲁班的权限 / 模型通道"
              onClick={() => setShowSettings(v => !v)}
            >
              设置
            </button>
            {/* 鲁班自己的本子（2026-12-17）：他的自我页——看自己怎么做事、改过什么。只挂鲁班（作坊主人），别人没有。 */}
            <a
              className={styles.back}
              data-ui-copilot="self-page-link"
              href="/copilot/self"
              target="_blank"
              rel="noreferrer"
              title="鲁班自己的本子（只读）：他的规矩、每次改的 why、时间线"
            >
              看自己
            </a>
          </>
        ) : (
          <button type="button" className={styles.back} onClick={() => writeActive('shopkeeper')}>
            回掌柜
          </button>
        )}
      </header>
      {active === 'shopkeeper' && showSettings ? (
        <div data-ui-copilot="workshop-settings" className={styles.settingsPanel}>
          {settings === undefined ? <p>正在读设置…</p> : (
            <>
              <div>
                <b>手面</b>：{settings.mode === 'inner' ? '里间（带里间工具）' : '店面（只手店里的手）'}
                <button type="button" className={styles.settingsMini} onClick={() => void postSettings({ mode: settings.mode === 'inner' ? 'store' : 'inner' })}>
                  {settings.mode === 'inner' ? '回店面' : '进里间'}
                </button>
              </div>
              <div className={styles.settingsRow}><b>模型通道</b>：provider{' '}
                <select value={settings.model?.provider ?? ''} onChange={e => void postSettings({ provider: e.target.value })}>
                  {(settings.providers ?? []).map(p => <option key={p} value={p}>{p}</option>)}
                </select>{' '}
                model{' '}
                <select value={settings.model?.model ?? ''} onChange={e => void postSettings({ model: e.target.value })}>
                  {(settings.models ?? []).map(m => <option key={m} value={m}>{m}</option>)}
                </select>
              </div>
              <div className={styles.settingsRow}><b>权限（勾掉可选工具）</b>：</div>
              <div className={styles.toolToggles}>
                {(settings.tools ?? []).map(t => (
                  <label key={t.name} title={t.locked ? '店里的手，不许关' : undefined}>
                    <input
                      type="checkbox"
                      disabled={t.locked}
                      checked={t.enabled}
                      onChange={e => {
                        const cur = new Set(settings.disabled ?? [])
                        if (e.target.checked) cur.delete(t.name); else cur.add(t.name)
                        void postSettings({ disabled: [...cur] })
                      }}
                    /> {t.name}{t.locked ? ' 🔒' : ''}
                  </label>
                ))}
              </div>
            </>
          )}
        </div>
      ) : null}
      {/*
        对话体：气泡靠边、输入口钉底、新消息自动见底。
        上一版是"标签 + 左对齐长文"，像日志不像说话——老板说太 low，对标宿主那个对话框。
      */}
      <div className={styles.scroll} ref={listRef}>
        {rows.length === 0 ? <p className={styles.empty}>{COPY.entity.empty(me?.name ?? active)}</p> : null}
        {rows.map((row, index) => (
          row.role === 'note' ? (
            <p key={index} className={styles.note}>{row.text}</p>
          ) : (
            <div key={index} className={styles.bubbleRow} data-role={row.role}>
              {row.role === 'user' ? null : <span className={styles.avatar}>{(me?.name ?? active).slice(0, 1)}</span>}
              <div className={styles.bubble} data-role={row.role}>
                {/**
                  * 只把对方说的话当富文本。
                  * 老板自己在输入框里写下 `![x](/copilot/shot/y)` 这种例子时，
                  * 如果也拿去解析，就会在自己的气泡里裂出一张图——那不是他要看的。
                  */}
                {row.role === 'user'
                  ? row.text
                  : <RichText text={row.text} shotClass={{ wrap: styles.shotWrap, image: styles.shot, caption: styles.shotCaption }} />}
              </div>
              <div className={styles.meta}>
                {typeof row.at === 'number' ? <span className={styles.time}>{new Date(row.at).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })}</span> : null}
                <button type="button" className={styles.metaBtn} title="复制这句话" onClick={() => void copyText(row.text ?? '', index)}>
                  {copiedAt === index ? '已复制' : '复制'}
                </button>
                {row.role === 'user' ? null : (
                  <button type="button" className={styles.metaBtn} title="朗读这句话" onClick={() => speakText(row.text ?? '', index)}>
                    {speakingKey === index ? '停止' : '朗读'}
                  </button>
                )}
              </div>
            </div>
          )
        ))}
        {busy ? (
          <div className={styles.bubbleRow} data-role="person">
            <span className={styles.avatar}>{(me?.name ?? active).slice(0, 1)}</span>
            <div className={styles.bubble} data-role="person" data-typing="true" data-ui-copilot="live-progress">
              {liveSteps.length === 0 ? COPY.chat.sending : (
                <>
                  <div>正在干活（第 {liveSteps.length} 步）…</div>
                  <ul className={styles.steps}>
                    {liveSteps.slice(-8).map((st, i) => (
                      <li key={i}>
                        <span className={styles.stepKind}>{st.kind}</span> {st.step}
                        {typeof st.ms === 'number' && !String(st.step).includes('ms）') ? `（${st.ms}ms）` : ''}
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </div>
          </div>
        ) : (liveSteps.length > 0 ? (
          <details className={styles.stepsPast} data-ui-copilot="steps-past">
            <summary>刚才的过程（{liveSteps.length} 步）</summary>
            <ul className={styles.steps}>
              {liveSteps.map((st, i) => (
                <li key={i}>
                  <span className={styles.stepKind}>{st.kind}</span> {st.step}
                  {typeof st.ms === 'number' && !String(st.step).includes('ms）') ? `（${st.ms}ms）` : ''}
                </li>
              ))}
            </ul>
          </details>
        ) : null)}
      </div>

      {/*
        输入口按宿主的做法：**一整块圆角卡片**（上文本、下按钮行），居中限宽、带柔和阴影，
        不是"一个框 + 旁边一个绿按钮"。这是照着宿主 InputBar 的量法抄的：
        radius=panel、padding-top 8、行高 24、卡片内 gap 12。
      */}
      <div className={styles.composerWrap}>
        <div className={styles.composer}>
          <textarea
            className={styles.input}
            value={draft}
            rows={1}
            aria-label={COPY.entity.label}
            placeholder={COPY.entity.placeholder(me?.name ?? '')}
            onChange={event => setDraft(event.target.value)}
            onKeyDown={event => {
              if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); void send() }
            }}
          />
          {giftLine !== '' ? (
            <div data-ui-copilot="gift-line" style={{ fontSize: 12, opacity: .85, padding: '2px 2px 0' }}>{giftLine}</div>
          ) : null}
          <div className={styles.composerRow}>
            <div className={styles.composerLeft}>
              {active === 'shopkeeper' ? (
                <label className={styles.modelPick} title="底层模型通道（当前对话）">
                  <span className={styles.modelLabel}>模型</span>
                  <select
                    data-ui-copilot="composer-model"
                    value={settings?.model?.model ?? ''}
                    onChange={e => void postSettings({ model: e.target.value })}
                  >
                    {(settings?.models ?? ['deepseek-flash']).map(m => <option key={m} value={m}>{m}</option>)}
                  </select>
                  {settings?.model?.provider ? <span className={styles.modelLabel}>· {settings.model.provider}</span> : null}
                </label>
              ) : null}
              <button type="button" className={styles.iconBtn} title="语音输入" onClick={() => startVoice()}>🎤</button>
              {active !== 'shopkeeper' ? (
                <div style={{ position: 'relative' }}>
                  <button
                    type="button"
                    className={styles.iconBtn}
                    data-ui-copilot="gift-toggle"
                    title="送她一样东西（这世上有的）"
                    onClick={() => void toggleGift()}
                  >
                    🎁
                  </button>
                  {giftOpen && (
                    <div
                      data-ui-copilot="gift-panel"
                      style={{
                        position: 'absolute', bottom: '110%', left: 0, zIndex: 30,
                        background: 'var(--panel, #fff)', border: '1px solid rgba(0,0,0,.15)',
                        borderRadius: 8, padding: 6, minWidth: 190, boxShadow: '0 6px 20px rgba(0,0,0,.15)',
                      }}
                    >
                      {giftGoods.length === 0 && (
                        <div style={{ padding: 6, fontSize: 12, opacity: .6 }}>这世上没有可送的东西。</div>
                      )}
                      {giftGoods.map(item => (
                        <button
                          key={item.id}
                          type="button"
                          data-ui-copilot="gift-item"
                          disabled={giftBusy}
                          title={item.line}
                          onClick={() => void giveGift(item.id)}
                          style={{
                            display: 'block', width: '100%', textAlign: 'left', padding: '6px 8px',
                            background: 'transparent', border: 0, cursor: 'pointer', fontSize: 13,
                          }}
                        >
                          {item.name}
                          <span style={{ opacity: .45, marginLeft: 6, fontSize: 11 }}>{item.price} 文</span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              ) : null}
            </div>
            <button type="button" className={styles.send} disabled={busy || draft.trim() === ''} onClick={() => void send()}>
              {busy ? COPY.chat.sending : COPY.chat.send}
            </button>
          </div>
        </div>
        </div>
      </div>
    </div>
  )
}
