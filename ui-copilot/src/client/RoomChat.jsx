/**
 * 一间屋的群聊：**主区域就是那个地方的对话**。
 *
 * 跟私聊的区别不是界面大小，是"谁听得见"：
 * 在这儿说的每一句，落在**同一份现场记录**上，在场的人都看得到；
 * 不在场的人拿不到，也不会被叫醒。
 *
 * 所以这块界面的重点不是聊天框，是"在场：谁"那一行——
 * 你先知道屋里还有谁，才知道这话说给谁听。
 */
import { useEffect, useRef, useState } from 'react'

import styles from './RoomChat.module.css'
import { loadGoods, sendGift } from './gift.js'

const WORDS = {
  loading: '正在进门…',
  failed: '没进去（宿主没回话）。',
  nobody: '就你一个',
  empty: '屋里还没人开口。',
  placeholder: '在这儿说一句——在场的人都听得见',
  send: '说',
  sending: '说着…',
  leave: '出去',
}

/** 现在在哪间屋（没有就是空串）。多个组件共用这一份。 */
export function readRoomPlace() {
  try {
    return window.localStorage.getItem('ui-copilot.room') ?? ''
  } catch {
    return ''
  }
}

/** 进/出一间屋：写一份、喊一声，左栏与主区域一起换。 */
export function setRoomPlace(place) {
  try {
    if (place === '') window.localStorage.removeItem('ui-copilot.room')
    else window.localStorage.setItem('ui-copilot.room', place)
  } catch {
    /* 存不了就只在本次生效 */
  }
  window.dispatchEvent(new CustomEvent('ui-copilot:room', { detail: { place } }))
}

const clock = at => {
  const date = new Date(at)
  return `${date.getHours()}:${String(date.getMinutes()).padStart(2, '0')}`
}

export function RoomChat({ place }) {
  /**
   * **屋里切脉**（2026-12-13）。
   *
   * 老板："旧项目世界……进屋子才能跟这个人说话，切脉这个动作只能在屋里这个页面来做。"
   *
   * 只问一件事：屋里这个人最近几轮有没有对不上的地方——红点点在那儿，
   * 不用点开也知道。⚠ 这两个 hook 必须放在下面那个 `if (data === null) return` **之前**。
   */
  const [alert, setAlert] = useState(false)
  const [state, setState] = useState({ loading: true, data: null })
  const [draft, setDraft] = useState('')
  const [sending, setSending] = useState(false)
  const listRef = useRef(null)
  /**
   * **送她一样东西**（2026-12-17 红队更正：老板真正聊天的屋子页是这里）。
   *
   * ⚠ 这些 hook 必须写在下面两道提前返回（`state.loading` / `data === null`）**上面**。
   * present 里非 `owner` 的人才是能送的：一人 → 直接出清单；多人 → 先让老板点谁，
   * 不默认第一个；没人 → 一行「屋里没别人，没得送。」，不发请求。
   * 走的两条路跟 EntityChat / world-page 同一对：gift.js 的 loadGoods 与 sendGift。
   */
  const [giftOpen, setGiftOpen] = useState(false)
  const [giftGoods, setGiftGoods] = useState([])
  const [giftTarget, setGiftTarget] = useState('')
  const [giftLine, setGiftLine] = useState('')
  const [giftBusy, setGiftBusy] = useState(false)
  const giftOthers = (Array.isArray(state.data?.present) ? state.data.present : [])
    .filter(who => who !== 'owner')
  const giftSay = (text) => {
    setGiftLine(text)
    window.setTimeout(() => setGiftLine(v => (v === text ? '' : v)), 8000)
  }
  const toggleGift = async () => {
    if (giftOpen) { setGiftOpen(false); setGiftTarget(''); return }
    if (giftOthers.length === 0) { giftSay('屋里没别人，没得送。'); return }
    setGiftGoods(await loadGoods())
    setGiftTarget(giftOthers.length === 1 ? giftOthers[0] : '')
    setGiftOpen(true)
  }
  const giveGift = async (goodsId) => {
    if (giftTarget === '' || giftBusy) return
    setGiftBusy(true)
    try {
      giftSay(await sendGift(giftTarget, goodsId))
      setGiftOpen(false)
    } finally { setGiftBusy(false) }
  }
  /** 15 秒那一刷：要送的人已经不在场了 → 清掉目标、关掉面板。 */
  useEffect(() => {
    if (giftTarget !== '' && !giftOthers.includes(giftTarget)) {
      setGiftTarget('')
      setGiftOpen(false)
    }
  }, [state.data, giftTarget])
  /**
   * **喊她一声**（2026-12-18，按基座 §22「只传声、不传身」改）。
   *
   * 屋里有人倒着（`data.fallen`）→ 老板只能出声：POST /copilot/world/room/help，
   * 服务端只给她写一条 `trace(heard)`，不改 `life.fall`、不扣水、不喂饭——
   * 她能不能站起来，是她自己吃/喝之后的自动结果。
   * ⚠ 这两个 hook 也写在提前返回上面。
   */
  const [helpBusy, setHelpBusy] = useState(false)
  const fallenHere = Array.isArray(state.data?.fallen) ? state.data.fallen : []
  const helpUpNow = async () => {
    if (helpBusy || fallenHere.length === 0) return
    setHelpBusy(true)
    try {
      const answer = await fetch('/copilot/world/room/help', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ place }),
      }).then(response => response.json())
      giftSay(answer?.line ?? answer?.error ?? '没喊出声。')
      const fresh = await fetch(`/copilot/world/room?place=${encodeURIComponent(place)}`, { credentials: 'same-origin' })
        .then(response => response.json())
      if (fresh?.ok === true) setState(current => ({ ...current, data: fresh }))
    } catch {
      giftSay('没喊出声。')
    } finally {
      setHelpBusy(false)
    }
  }

  useEffect(() => {
    let alive = true
    const load = async () => {
      try {
        const body = await fetch(`/copilot/world/room?place=${encodeURIComponent(place)}`, { credentials: 'same-origin' })
          .then(response => response.json())
        if (!alive) return
        setState({ loading: false, data: body?.ok === true ? body : null })
      } catch {
        if (alive) setState({ loading: false, data: null })
      }
    }
    void load()
    /** 半分钟看一眼：有人进来、有人走了，在场那一行要跟着变。 */
    const timer = setInterval(() => { void load() }, 15_000)
    return () => { alive = false; clearInterval(timer) }
  }, [place])

  useEffect(() => {
    const node = listRef.current
    if (node !== null) node.scrollTop = node.scrollHeight
  }, [state.data])

  const say = async () => {
    const text = draft.trim()
    if (text === '' || sending) return
    setDraft('')
    setSending(true)
    try {
      const body = await fetch('/copilot/world/room/say', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ text, place }),
      }).then(response => response.json())
      if (body?.ok === true && Array.isArray(body.log)) {
        setState(current => ({ ...current, data: { ...(current.data ?? {}), log: body.log, present: ['owner', ...(body.present ?? [])] } }))
      }
    } catch {
      /* 没送到就算了，别在对话里报技术错误 */
    } finally {
      setSending(false)
    }
  }

  /**
   * 出去。
   *
   * **先切界面，再发请求**——踩过：原来是 `await` 完请求才切，
   * 请求一慢（或卡住），按钮就像"点了没反应"，人被关在屋里出不来。
   * 走不走得成都得先让他离开这间屋；后台那只脚自己会跟上。
   */
  /**
   * 屋里能说话的**那一个人**是谁。
   *
   * 屋里可能有好几位（茶馆里坐着两三个），切脉就按"在场的第一位"算——
   * 多人的因果混在一起，本来就分不清是谁的。
   */
  const whoHere = (() => {
    const list = Array.isArray(state.data?.present) ? state.data.present : []
    return list.find(name => name !== 'owner') ?? ''
  })()

  useEffect(() => {
    if (whoHere === '') { setAlert(false); return () => {} }
    let alive = true
    const tick = () => {
      fetch(`/copilot/pulse?n=3&entity=${encodeURIComponent(whoHere)}`, { credentials: 'same-origin' })
        .then(response => (response.ok ? response.json() : undefined))
        .then(body => {
          if (!alive || body?.ok !== true) return
          setAlert((body.findings ?? []).some(row => row.level === 'red'))
        })
        .catch(() => { /* 抖一下不动状态 */ })
    }
    tick()
    const timer = setInterval(tick, 3000)
    return () => { alive = false; clearInterval(timer) }
  }, [whoHere])

  const openPulse = () => {
    if (whoHere === '') return
    window.open(
      `/copilot/pulse/page?entity=${encodeURIComponent(whoHere)}`,
      `pulse-${whoHere}`,
      'width=620,height=800,menubar=no,toolbar=no,location=no,status=no',
    )
  }

  const leave = () => {
    setRoomPlace('')
    void fetch('/copilot/world/room/door', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ place, enter: false }),
    }).catch(() => undefined)
  }

  if (state.loading) return <section className={styles.root}><p className={styles.muted}>{WORDS.loading}</p></section>
  const data = state.data
  if (data === null) {
    return (
      <section className={styles.root}>
        <p className={styles.muted}>{WORDS.failed}</p>
        <button type="button" className={styles.ghost} onClick={() => setRoomPlace('')}>回去</button>
      </section>
    )
  }

  const present = Array.isArray(data.present) ? data.present : []
  const log = Array.isArray(data.log) ? data.log : []

  return (
    <section className={styles.root} ref={undefined} data-ui-copilot="room-chat" data-place={place}>
      <header className={styles.head}>
        <div className={styles.titleRow}>
          <span className={styles.title}>{data.place?.name ?? place}</span>
          <span className={styles.present} data-empty={present.length <= 1 ? 'true' : 'false'}>
            在场：{present.length === 0 ? WORDS.nobody : present.map(who => (who === 'owner' ? '你' : who)).join('、')}
          </span>
          {/*
            **切脉**：屋里这个人这一轮是怎么变成这句话的。
            没有人在场就不显示——空按钮比没有按钮更让人困惑。
          */}
          {whoHere === '' ? null : (
            <button
              type="button"
              className={styles.pulse}
              data-alert={alert ? 'true' : undefined}
              data-ui-copilot="room-pulse"
              title={alert ? '这一轮有对不上的地方' : `看${whoHere}这一轮内部走了哪几步`}
              onClick={openPulse}
            >
              <span className={styles.dot} aria-hidden="true" />
              切脉
            </button>
          )}
          <button type="button" className={styles.back} onClick={leave}>← 回去</button>
          <button type="button" className={styles.ghost} onClick={leave}>{WORDS.leave}</button>
        </div>
        {data.place?.keeper ? <p className={styles.keeper}>看地方的人：{data.place.keeper}</p> : null}
        {(data.place?.rules ?? []).length === 0 ? null : (
          <p className={styles.rules}>规矩：{(data.place.rules ?? []).join('；')}</p>
        )}
        {(data.here ?? []).length === 0 ? null : (
          <ul className={styles.here}>
            {(data.here ?? []).map(line => <li key={line} className={styles.hereLine}>{line}</li>)}
          </ul>
        )}
      </header>

      <div className={styles.scroll} ref={listRef}>
        {log.length === 0 ? <p className={styles.muted}>{WORDS.empty}</p> : null}
        {log.map((line, index) => (
          line.kind === 'in' || line.kind === 'out' ? (
            <p key={`${line.at}-${index}`} className={styles.motion}>
              {line.who === 'owner' ? '你' : line.who}{line.kind === 'in' ? '进来了' : '走了'}
              <span className={styles.at}>{clock(line.at)}</span>
            </p>
          ) : (
            <div key={`${line.at}-${index}`} className={styles.bubbleRow} data-mine={line.who === 'owner' ? 'true' : 'false'}>
              <span className={styles.who}>{line.who === 'owner' ? '你' : line.who}</span>
              <div className={styles.bubble} data-mine={line.who === 'owner' ? 'true' : 'false'}>{line.text}</div>
            </div>
          )
        ))}
      </div>

      {giftLine !== '' ? (
        <p data-ui-copilot="room-gift-line" style={{ margin: 0, fontSize: 12, opacity: .85, padding: '0 2px 4px' }}>{giftLine}</p>
      ) : null}

      {fallenHere.length > 0 ? (
        <div style={{ padding: '0 2px 4px' }}>
          <button
            type="button"
            className={styles.ghost}
            data-ui-copilot="room-help"
            disabled={helpBusy}
            title={`屋里有人倒着（${fallenHere.join('、')}）——喊她一声（只出声，不碰她）`}
            onClick={() => void helpUpNow()}
          >
            喊她一声
          </button>
        </div>
      ) : null}

      <div className={styles.composer}>
        <input
          className={styles.input}
          value={draft}
          placeholder={WORDS.placeholder}
          onChange={event => setDraft(event.target.value)}
          onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); void say() } }}
        />
        <div style={{ position: 'relative', display: 'flex' }}>
          <button
            type="button"
            className={styles.ghost}
            data-ui-copilot="room-gift-toggle"
            title="送她一样东西（这世上有的）"
            onClick={() => void toggleGift()}
          >
            🎁
          </button>
          {giftOpen && (
            <div
              data-ui-copilot="room-gift-panel"
              style={{
                position: 'absolute', bottom: '110%', right: 0, zIndex: 30,
                background: 'var(--panel, #fff)', border: '1px solid rgba(0,0,0,.15)',
                borderRadius: 8, padding: 6, minWidth: 190, boxShadow: '0 6px 20px rgba(0,0,0,.15)',
              }}
            >
              {giftOthers.length > 1 && giftTarget === '' ? (
                <>
                  <div style={{ padding: 4, fontSize: 12, opacity: .6 }}>送给谁？</div>
                  {giftOthers.map(who => (
                    <button
                      key={who}
                      type="button"
                      data-ui-copilot="room-gift-pick"
                      onClick={() => setGiftTarget(who)}
                      style={{
                        display: 'block', width: '100%', textAlign: 'left', padding: '6px 8px',
                        background: 'transparent', border: 0, cursor: 'pointer', fontSize: 13,
                      }}
                    >
                      送给 {who}
                    </button>
                  ))}
                </>
              ) : (
                <>
                  <div style={{ padding: 4, fontSize: 12, opacity: .6 }}>送给 {giftTarget}（这世上有的）</div>
                  {giftGoods.length === 0 && (
                    <div style={{ padding: 6, fontSize: 12, opacity: .6 }}>这世上没有可送的东西。</div>
                  )}
                  {giftGoods.map(item => (
                    <button
                      key={item.id}
                      type="button"
                      data-ui-copilot="room-gift-item"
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
                </>
              )}
            </div>
          )}
        </div>
        <button type="button" className={styles.send} disabled={sending || draft.trim() === ''} onClick={() => void say()}>
          {sending ? WORDS.sending : WORDS.send}
        </button>
      </div>
    </section>
  )
}
