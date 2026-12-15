/**
 * 右侧那块布景：**进屋之后，看见的是屋子，不是人物的履历。**
 *
 * 为什么单独做一屏：人在屋里的时候，老板要看的是"这间屋什么样、谁在里头"。
 * 把场景塞进人物面板，等于在同一屏上既要看人又要看屋，两个都看不清。
 *
 * 画面只画三样东西，都由真实数据驱动：
 * 一、地方的样子（不同地方不同的陈设）；
 * 二、在场的人（谁在，谁就有个位置；不在，那片就是空的）；
 * 三、今天这儿正发生什么（一行字，压在画上）。
 *
 * 有意不做"精美插画"：画得越满，越像背景图；留白才让"谁在"这件事显眼。
 */
import { useEffect, useState } from 'react'

import styles from './RoomScene.module.css'
import { readRoomPlace } from './RoomChat.jsx'

/**
 * 每个地方的一套配色与陈设。
 *
 * 不是美术，是让**十八个地方一眼可辨**——茶馆有八张桌，药铺有整面药柜，
 * 井台有口井，戏台有三尺高的台。同一个画法换套配色，那十八个地方就是同一个地方。
 *
 * 2026-11-29：原来只有四个（茶馆/书房/市场/屋），另外十四个走进去是空的。
 * 现在补齐，陈设种类也从三样扩到九样。
 *
 * 每一格：
 * - `sky` 天光、`floor` 地、`ink` 墨色（线条与器物）
 * - `seats` 桌椅数、`stalls` 摊位/案几数
 * - `shelf` 书架、`counter` 柜台、`cabinet` 药柜（格子抽屉）、`bed` 榻
 * - `lamp` 灯、`pot` 锅灶、`incense` 香炉、`stage` 戏台、`well` 井
 */
const LOOKS = {
  /* ── 屋里 ── */
  room:      { sky: '#efe9e0', floor: '#7d6a52', ink: '#3a3226', seats: 1, stalls: 0, lamp: true,  shelf: true,  bed: true,  counter: false, cabinet: false, pot: false, incense: false, stage: false, well: false },
  corridor:  { sky: '#e3e0d8', floor: '#6f6355', ink: '#3b352c', seats: 0, stalls: 0, lamp: true,  shelf: false, bed: false, counter: false, cabinet: false, pot: false, incense: false, stage: false, well: false },
  lobby:     { sky: '#e6e2d9', floor: '#71685a', ink: '#3d372e', seats: 0, stalls: 0, lamp: true,  shelf: false, bed: false, counter: true,  cabinet: false, pot: false, incense: false, stage: false, well: false },

  /* ── 街上 ── */
  street:    { sky: '#dfe6ee', floor: '#8a8378', ink: '#3a3f45', seats: 0, stalls: 2, lamp: false, shelf: false, bed: false, counter: false, cabinet: false, pot: false, incense: false, stage: false, well: false },
  market:    { sky: '#e8eee2', floor: '#7a6a4f', ink: '#33402f', seats: 0, stalls: 3, lamp: false, shelf: false, bed: false, counter: false, cabinet: false, pot: false, incense: false, stage: false, well: false },
  foodstall: { sky: '#f5e7cf', floor: '#7d6650', ink: '#43301f', seats: 1, stalls: 2, lamp: true,  shelf: false, bed: false, counter: false, cabinet: false, pot: true,  incense: false, stage: false, well: false },
  well:      { sky: '#e4ecf3', floor: '#6e6a62', ink: '#37414a', seats: 0, stalls: 0, lamp: false, shelf: false, bed: false, counter: false, cabinet: false, pot: false, incense: false, stage: false, well: true  },

  /* ── 铺面 ── */
  teahouse:  { sky: '#f3e2c7', floor: '#8b5e3c', ink: '#3d2b1f', seats: 3, stalls: 0, lamp: true,  shelf: false, bed: false, counter: true,  cabinet: false, pot: false, incense: false, stage: false, well: false },
  grain:     { sky: '#f0e8d2', floor: '#806a45', ink: '#3e3220', seats: 0, stalls: 0, lamp: false, shelf: false, bed: false, counter: true,  cabinet: false, pot: false, incense: false, stage: false, well: false },
  bookshop:  { sky: '#dfe6ee', floor: '#6b5b45', ink: '#2b3a4a', seats: 1, stalls: 0, lamp: false, shelf: true,  bed: false, counter: true,  cabinet: false, pot: false, incense: false, stage: false, well: false },
  cloth:     { sky: '#f0e4e6', floor: '#77604f', ink: '#4a3038', seats: 0, stalls: 0, lamp: false, shelf: true,  bed: false, counter: false, cabinet: false, pot: false, incense: false, stage: false, well: false },
  pharmacy:  { sky: '#e9eee4', floor: '#6d6350', ink: '#2f3b2c', seats: 0, stalls: 0, lamp: true,  shelf: false, bed: false, counter: true,  cabinet: true,  pot: false, incense: false, stage: false, well: false },
  clinic:    { sky: '#eef0e8', floor: '#706653', ink: '#333a2e', seats: 1, stalls: 0, lamp: true,  shelf: true,  bed: true,  counter: false, cabinet: false, pot: false, incense: false, stage: false, well: false },
  pawnshop:  { sky: '#e8e2d4', floor: '#6a5c48', ink: '#3a3020', seats: 0, stalls: 0, lamp: false, shelf: false, bed: false, counter: true,  cabinet: true,  pot: false, incense: false, stage: false, well: false },
  goldsmith: { sky: '#f4eeda', floor: '#6f6046', ink: '#4a3a18', seats: 0, stalls: 1, lamp: true,  shelf: false, bed: false, counter: true,  cabinet: false, pot: false, incense: false, stage: false, well: false },
  post:      { sky: '#e5ebe0', floor: '#6c675a', ink: '#2f3d33', seats: 0, stalls: 0, lamp: false, shelf: false, bed: false, counter: true,  cabinet: true,  pot: false, incense: false, stage: false, well: false },

  /* ── 场子 ── */
  bathhouse: { sky: '#e2e9ef', floor: '#5f6560', ink: '#2f3d47', seats: 0, stalls: 0, lamp: true,  shelf: false, bed: false, counter: true,  cabinet: false, pot: true,  incense: false, stage: false, well: false },
  temple:    { sky: '#e9e2d0', floor: '#6b6152', ink: '#3b3020', seats: 0, stalls: 0, lamp: true,  shelf: false, bed: false, counter: false, cabinet: false, pot: false, incense: true,  stage: false, well: false },
  theatre:   { sky: '#efe0c8', floor: '#7a6042', ink: '#452f1c', seats: 2, stalls: 0, lamp: true,  shelf: false, bed: false, counter: false, cabinet: false, pot: false, incense: false, stage: true,  well: false },
}

/**
 * **四种机位**（L2 换景别，2026-11-29）。
 *
 * 不是在画上再加东西，是把**摄影机挪个位置**：同一个 `viewBox`，
 * 用 `transform: scale()` + `transform-origin` 推近、压低、偏到灶台那边。
 * 矢量化放大不失真，线宽跟着变粗——这正是"推近"该有的样子。
 *
 * 每一格：
 * - `scale`：推多远（1 = 全景）
 * - `x` / `y`：焦点落在画面哪儿（`transform-origin`，百分比）
 * - `cue`：她的 `doing` 里出现这些字，就用这一格
 *
 * **为什么是"跟着事实走"，不是"平台安排镜头"**：
 * `doing` 来自她自己最后一条 `act_done`（后端 `doingOf` 读 trace）。
 * 她做过饭，镜头才推到灶台；她没做过，就是全景。
 * 平台**不据此提示她做任何事**，也不替她解释画面。
 *
 * 映射写成一张表而不是散落的 if：要调某一格，只改这一行。
 */
const SHOTS = {
  wide:   { scale: 1,    x: '50%', y: '45%', cue: [] },
  medium: { scale: 1.35, x: '55%', y: '42%', cue: ['坐', '歇', '喝茶', '搭话', '吃'] },
  pot:    { scale: 1.6,  x: '28%', y: '68%', cue: ['做饭', '煮', '熬', '炒', '烧水', '蒸'] },
  mirror: { scale: 1.9,  x: '72%', y: '38%', cue: ['照镜子', '梳头', '理鬓', '洗脸', '上妆'] },
  shelf:  { scale: 1.5,  x: '25%', y: '40%', cue: ['读书', '看书', '翻书', '抄书', '写字', '算账', '写方子'] },
  bed:    { scale: 1.6,  x: '72%', y: '70%', cue: ['睡', '躺', '榻'] },
  well:   { scale: 1.55, x: '50%', y: '70%', cue: ['打水', '井', '舀水', '洗衣'] },
}

/**
 * 她这一刻该用哪一格。
 *
 * `doing` 是从后端来的事实；拿不到（没人做过事）就退回全景。
 * 顺序即优先级：靠前的先匹配，`wide` 的 `cue` 为空所以从不命中。
 */
const shotOf = doing => {
  const text = typeof doing === 'string' ? doing : ''
  if (text === '') return 'wide'
  for (const [key, shot] of Object.entries(SHOTS)) {
    if (shot.cue.some(word => text.includes(word))) return key
  }
  return 'wide'
}

export function RoomScene() {
  const [place, setPlace] = useState(readRoomPlace)
  const [data, setData] = useState(null)

  useEffect(() => {
    const onRoom = () => setPlace(readRoomPlace())
    window.addEventListener('ui-copilot:room', onRoom)
    return () => window.removeEventListener('ui-copilot:room', onRoom)
  }, [])

  useEffect(() => {
    if (place === '') { setData(null); return undefined }
    let alive = true
    const load = async () => {
      try {
        const body = await fetch(`/copilot/world/room?place=${encodeURIComponent(place)}`, { credentials: 'same-origin' })
          .then(response => response.json())
        if (alive && body?.ok === true) setData(body)
      } catch {
        /* 画不成就空着，别在画上写报错 */
      }
    }
    void load()
    const timer = setInterval(() => { void load() }, 15_000)
    return () => { alive = false; clearInterval(timer) }
  }, [place])

  if (place === '') {
    return (
      <section className={styles.root} data-ui-copilot="room-scene" data-empty="true">
        <p className={styles.hint}>没在哪间屋里。左栏点一个地方进去。</p>
      </section>
    )
  }

  const look = LOOKS[place] ?? LOOKS.room
  const present = Array.isArray(data?.present) ? data.present : []
  const name = data?.place?.name ?? ''
  const here = Array.isArray(data?.here) ? data.here : []
  /**
   * **镜头跟着在场那个人的事实走。**
   *
   * `presentDoing` 是后端给的「谁此刻在做什么」（来自她自己的 `act_done`）。
   * 多人在场时取第一个——镜头只需要一个焦点；先来的人先入镜。
   * 拿不到就 `wide`，画面还是那个村子，只是不推近。
   */
  const presentDoing = data?.presentDoing ?? {}
  const beats = Array.isArray(data?.beats) ? data.beats : []
  /**
   * **镜头跟最后一件"事"走，不跟最后一句"话"走。**
   *
   * 她说话时不换机位——话是在当前这个镜头里说的；
   * 只有她真做了事（act），镜头才推过去。
   * `beats` 里 act 与 say 都来自她自己，平台只按时间排。
   */
  const lastAct = [...beats].reverse().find(row => row.kind === 'act')
  const doing = lastAct !== undefined
    ? lastAct.text
    : (present.length > 0 ? (presentDoing[present[0]] ?? '') : '')
  const shotKey = shotOf(doing)
  const shot = SHOTS[shotKey] ?? SHOTS.wide

  return (
    <section className={styles.root} data-ui-copilot="room-scene" data-place={place}>
      <svg
        className={styles.canvas}
        viewBox="0 0 320 220"
        role="img"
        aria-label={name === '' ? place : name}
        data-shot={shotKey}
        style={{ '--shot-scale': shot.scale, '--shot-x': shot.x, '--shot-y': shot.y }}
      >
        {/* 镜头：包住所有画面元素；推近时超出 viewBox 的部分由 SVG 自动裁掉 */}
        <g className={styles.camera}>
        {/* 天光与地面 */}
        <rect x="0" y="0" width="320" height="150" fill={look.sky} />
        <rect x="0" y="150" width="320" height="70" fill={look.floor} opacity="0.85" />
        {/* 窗：有光就画一块亮 */}
        <rect x="238" y="26" width="54" height="60" fill="#fff" opacity="0.35" />
        <line x1="265" y1="26" x2="265" y2="86" stroke={look.ink} strokeWidth="1.5" opacity="0.35" />
        <line x1="238" y1="56" x2="292" y2="56" stroke={look.ink} strokeWidth="1.5" opacity="0.35" />

        {/* 藏书楼：两排书架 */}
        {look.shelf ? (
          <g opacity="0.6">
            <rect x="18" y="34" width="86" height="96" fill="none" stroke={look.ink} strokeWidth="1.6" />
            <line x1="18" y1="66" x2="104" y2="66" stroke={look.ink} strokeWidth="1.2" />
            <line x1="18" y1="98" x2="104" y2="98" stroke={look.ink} strokeWidth="1.2" />
            {[26, 36, 46, 56, 66, 76, 86, 96].map(x => (
              <line key={x} x1={x} y1="40" x2={x} y2="60" stroke={look.ink} strokeWidth="2.4" opacity="0.5" />
            ))}
          </g>
        ) : null}

        {/* 茶馆：八仙桌与灯笼 */}
        {look.seats > 0 ? (
          <g>
            {Array.from({ length: look.seats }).map((_, index) => {
              const x = 60 + index * 80
              return (
                <g key={index}>
                  <ellipse cx={x} cy="150" rx="26" ry="8" fill={look.ink} opacity="0.18" />
                  <rect x={x - 22} y="128" width="44" height="6" rx="3" fill={look.ink} opacity="0.5" />
                  <line x1={x - 16} y1="134" x2={x - 18} y2="150" stroke={look.ink} strokeWidth="2" opacity="0.45" />
                  <line x1={x + 16} y1="134" x2={x + 18} y2="150" stroke={look.ink} strokeWidth="2" opacity="0.45" />
                </g>
              )
            })}
          </g>
        ) : null}

        {look.lamp ? (
          <g className={styles.lamp}>
            <line x1="160" y1="0" x2="160" y2="22" stroke={look.ink} strokeWidth="1.4" opacity="0.5" />
            <ellipse cx="160" cy="30" rx="11" ry="9" fill="#e8a33d" opacity="0.55" />
            <ellipse cx="160" cy="30" rx="18" ry="14" fill="#f0c070" opacity="0.18" />
          </g>
        ) : null}

        {/* 柜台：横在屋里的一道厚木，铺子都有 */}
        {look.counter ? (
          <g opacity="0.7">
            <rect x="34" y="126" width="150" height="10" rx="2" fill={look.ink} opacity="0.55" />
            <rect x="38" y="136" width="142" height="16" fill={look.ink} opacity="0.28" />
            <line x1="34" y1="126" x2="34" y2="152" stroke={look.ink} strokeWidth="2.2" opacity="0.5" />
            <line x1="184" y1="126" x2="184" y2="152" stroke={look.ink} strokeWidth="2.2" opacity="0.5" />
          </g>
        ) : null}

        {/* 药柜 / 信箱：一整面格子抽屉，一格一格 */}
        {look.cabinet ? (
          <g opacity="0.55">
            <rect x="196" y="30" width="96" height="112" fill="none" stroke={look.ink} strokeWidth="1.8" />
            {[0, 1, 2, 3].map(row => (
              <line key={`h${row}`} x1="196" y1={30 + row * 28 + 28} x2="292" y2={30 + row * 28 + 28} stroke={look.ink} strokeWidth="1" />
            ))}
            {[0, 1, 2, 3].map(col => (
              <line key={`v${col}`} x1={196 + col * 24 + 12} y1="30" x2={196 + col * 24 + 12} y2="142" stroke={look.ink} strokeWidth="0.8" opacity="0.7" />
            ))}
          </g>
        ) : null}

        {/* 榻：矮矮一张，铺着席 */}
        {look.bed ? (
          <g opacity="0.6">
            <rect x="204" y="120" width="96" height="12" rx="3" fill={look.ink} opacity="0.35" />
            <rect x="210" y="132" width="84" height="14" fill={look.ink} opacity="0.18" />
            <line x1="204" y1="120" x2="204" y2="150" stroke={look.ink} strokeWidth="2" opacity="0.45" />
            <line x1="300" y1="120" x2="300" y2="150" stroke={look.ink} strokeWidth="2" opacity="0.45" />
          </g>
        ) : null}

        {/* 锅灶：两口锅，一口摞蒸笼，一口煮汤 */}
        {look.pot ? (
          <g opacity="0.65">
            <ellipse cx="80" cy="146" rx="26" ry="9" fill={look.ink} opacity="0.3" />
            <path d="M56 146 Q80 132 104 146 Z" fill={look.ink} opacity="0.45" />
            <rect x="62" y="112" width="36" height="18" rx="2" fill={look.ink} opacity="0.3" />
            <rect x="66" y="104" width="28" height="8" rx="2" fill={look.ink} opacity="0.22" />
            <path d="M74 100 q4 -8 0 -14 M86 100 q4 -8 0 -14" stroke={look.ink} strokeWidth="1.4" opacity="0.35" fill="none" />
          </g>
        ) : null}

        {/* 香炉：院子当中一个，香灰堆得厚 */}
        {look.incense ? (
          <g opacity="0.7">
            <ellipse cx="160" cy="146" rx="24" ry="8" fill={look.ink} opacity="0.22" />
            <path d="M140 146 Q160 120 180 146 Z" fill={look.ink} opacity="0.4" />
            <ellipse cx="160" cy="120" rx="20" ry="4" fill={look.ink} opacity="0.3" />
            <path d="M156 118 q3 -14 -2 -22 M164 118 q-3 -14 2 -22" stroke={look.ink} strokeWidth="1.2" opacity="0.3" fill="none" />
          </g>
        ) : null}

        {/* 戏台：三尺高的台，两边的柱子 */}
        {look.stage ? (
          <g opacity="0.7">
            <rect x="52" y="106" width="216" height="44" fill={look.ink} opacity="0.18" />
            <line x1="52" y1="106" x2="268" y2="106" stroke={look.ink} strokeWidth="2.4" opacity="0.55" />
            <line x1="62" y1="60" x2="62" y2="150" stroke={look.ink} strokeWidth="3" opacity="0.45" />
            <line x1="258" y1="60" x2="258" y2="150" stroke={look.ink} strokeWidth="3" opacity="0.45" />
            <rect x="52" y="52" width="216" height="10" fill={look.ink} opacity="0.3" />
          </g>
        ) : null}

        {/* 井：青石井沿，被绳子磨出几道深槽 */}
        {look.well ? (
          <g opacity="0.75">
            <ellipse cx="160" cy="140" rx="34" ry="16" fill={look.ink} opacity="0.25" />
            <ellipse cx="160" cy="138" rx="28" ry="13" fill="none" stroke={look.ink} strokeWidth="2.6" opacity="0.6" />
            <ellipse cx="160" cy="138" rx="20" ry="9" fill="#20282e" opacity="0.55" />
            <line x1="140" y1="132" x2="140" y2="140" stroke={look.ink} strokeWidth="1" opacity="0.45" />
            <line x1="180" y1="132" x2="180" y2="140" stroke={look.ink} strokeWidth="1" opacity="0.45" />
          </g>
        ) : null}

        {look.stalls > 0 ? (
          <g opacity="0.65">
            {Array.from({ length: look.stalls }).map((_, index) => {
              const x = 30 + index * 96
              return (
                <g key={index}>
                  <path d={`M${x} 118 L${x + 56} 118 L${x + 48} 96 L${x + 8} 96 Z`} fill={look.ink} opacity="0.28" />
                  <rect x={x + 6} y="118" width="44" height="18" fill="none" stroke={look.ink} strokeWidth="1.4" opacity="0.5" />
                </g>
              )
            })}
          </g>
        ) : null}

        {/* 在场的人：一人一个小影，超过四个就叠在后面 */}
        {present.slice(0, 4).map((who, index) => {
          const x = 110 + index * 44
          return (
            <g key={who} className={styles.figure} style={{ animationDelay: `${index * 0.6}s` }}>
              <circle cx={x} cy="166" r="7" fill={look.ink} opacity="0.75" />
              <path d={`M${x - 9} 190 Q${x} 170 ${x + 9} 190 Z`} fill={look.ink} opacity="0.75" />
              <text x={x} y="208" textAnchor="middle" fontSize="9" fill={look.ink} opacity="0.8">
                {who === 'owner' ? '你' : who}
              </text>
            </g>
          )
        })}
        </g>
      </svg>

      <div className={styles.caption}>
        <p className={styles.name}>{name === '' ? place : name}</p>
        <p className={styles.present} data-empty={present.length <= 1 ? 'true' : 'false'}>
          在场：{present.length === 0 ? '就你一个' : present.map(who => (who === 'owner' ? '你' : who)).join('、')}
        </p>
        {here.length === 0 ? null : <p className={styles.here}>{here[0]}</p>}
        {/**
          * **最近三镜**（L4 雏形）。
          *
          * 一条一句/一事，都来自她自己：动作是她的 `act_done`，话是屋里的现场记录。
          * 不补旁白，不写"她好像在想……"——那不是分镜，是替她演。
          */}
        {beats.length === 0 ? null : (
          <ul className={styles.beats}>
            {beats.slice(-3).map((beat, index) => (
              <li key={`${beat.at}-${index}`} data-kind={beat.kind}>
                <span className={styles.beatWho}>{beat.who === 'owner' ? '你' : beat.who}</span>
                {beat.kind === 'act' ? `（${beat.text}）` : `：${beat.text}`}
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  )
}
