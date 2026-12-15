/**
 * 「怎么玩」导览卡：**看懂三步，顺手就能做一步**。
 *
 * 为什么不是右下角悬浮动画：右侧栏窄（300–400px），悬浮会盖住货架卡片；
 * 而且看一遍就跳过的东西，天天挂在那儿只会碍事。所以它是一张**卡片**：
 * 首屏展开，收起后从作坊入口能再打开。
 *
 * 内容只讲一条主线——**造 → 请 → 派活**，每一步都能点，点了就真的去那一步。
 * 动画是 SVG + CSS（不引库、不播视频、可被 prefers-reduced-motion 关掉）：
 * 台面上拼出一个人 → 他上货架 → 走进我的门客 → 旁边出现他的班表。
 *
 * @module ui-copilot/client/HowToPlay
 */

import { useEffect, useState } from 'react'

import styles from './HowToPlay.module.css'

/** 记住"看过了/收起了"，别每次进门都摊开。 */
const SEEN_KEY = 'ui-copilot.howto'

/**
 * 导览卡。
 * @returns 可折叠的「怎么玩」卡片。
 */
export function HowToPlay() {
  const [open, setOpen] = useState(true)

  useEffect(() => {
    try { if (window.localStorage.getItem(SEEN_KEY) === 'closed') setOpen(false) } catch { /* 无痕模式 */ }
  }, [])

  const close = () => {
    setOpen(false)
    try { window.localStorage.setItem(SEEN_KEY, 'closed') } catch { /* 忽略 */ }
  }
  const reopen = () => {
    setOpen(true)
    try { window.localStorage.removeItem(SEEN_KEY) } catch { /* 忽略 */ }
  }

  if (!open) {
    return (
      <button type="button" className={styles.reopen} data-ui-copilot="howto-reopen" onClick={reopen}>
        怎么玩？看这 20 秒
      </button>
    )
  }

  return (
    <section className={styles.card} data-ui-copilot="howto">
      <header className={styles.head}>
        <h2 className={styles.title}>这地方怎么玩</h2>
        <button type="button" className={styles.close} onClick={close} aria-label="收起">收起</button>
      </header>

      {/* 舞台：四个镜头按顺序出现（CSS 动画，播一遍就停） */}
      <svg className={styles.stage} viewBox="0 0 320 150" role="img" aria-label="造一个人、请到门下、由老板派活">
        {/* 台面 */}
        <rect x="16" y="112" width="288" height="3" rx="1.5" fill="#d8d2c4" />

        {/* 镜头一：零件飞进人形（0–3s） */}
        <g className={styles.shot1}>
          <circle cx="70" cy="70" r="12" fill="#eef0fc" stroke="#3f56c8" strokeWidth="1.5" />
          <circle cx="70" cy="92" r="9" fill="#eef0fc" stroke="#3f56c8" strokeWidth="1.5" />
          <rect x="34" y="30" width="10" height="10" rx="2" fill="#2f9e5f" />
          <rect x="96" y="30" width="10" height="10" rx="2" fill="#2f9e5f" />
          <rect x="96" y="60" width="10" height="10" rx="2" fill="#2f9e5f" />
        </g>

        {/* 镜头二：上货架（3–6s） */}
        <g className={styles.shot2}>
          <rect x="120" y="52" width="64" height="52" rx="8" fill="#ffffff" stroke="#d8d2c4" />
          <text x="152" y="74" textAnchor="middle" fontSize="10" fill="#5b564c">货架</text>
          <text x="152" y="90" textAnchor="middle" fontSize="9" fill="#8a8375">请到门下</text>
        </g>

        {/* 镜头三：走进门客（6–9s） */}
        <g className={styles.shot3}>
          <rect x="196" y="34" width="104" height="70" rx="8" fill="#f6f4ef" stroke="#e8e4da" />
          <text x="248" y="52" textAnchor="middle" fontSize="10" fill="#5b564c">我的门客</text>
          <circle cx="216" cy="72" r="7" fill="#2f9e5f" />
          <text x="230" y="76" fontSize="9" fill="#1d1b17">他</text>
        </g>

        {/* 镜头四：班表（9–12s） */}
        <g className={styles.shot4}>
          <rect x="196" y="96" width="104" height="14" rx="7" fill="#eaf5ef" stroke="#cfe7db" />
          <text x="248" y="106" textAnchor="middle" fontSize="9" fill="#2f7a58">您给他排的班</text>
        </g>
      </svg>

      <ol className={styles.steps}>
        <li>
          <b>造</b>：说要什么样的，厂房照要求造一个
          <button type="button" onClick={() => window.dispatchEvent(new CustomEvent('ui-copilot:go', { detail: { section: 'factory', room: 'assembly' } }))}>
            去造一个
          </button>
        </li>
        <li>
          <b>请</b>：货架上挑中的，请到我的门客
          <button type="button" onClick={() => window.dispatchEvent(new CustomEvent('ui-copilot:go', { detail: { section: 'store' } }))}>
            去货架挑
          </button>
        </li>
        <li>
          <b>派活</b>：这一步是**您**的事——跟他说一句就行；要按点办事，去定时任务里给他排班
          <span className={styles.hint}>（鲁班只造和请；雇员能被派活，朋友只能聊）</span>
        </li>
      </ol>

      <p className={styles.foot}>你只管说要什么，剩下的我来。</p>
    </section>
  )
}
