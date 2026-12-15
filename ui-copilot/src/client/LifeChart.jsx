/**
 * 右侧那一块：**她这一天的痕迹**。
 *
 * 三条设计上的取舍，写在这里是为了不让后来的人顺手改成仪表盘：
 *
 * 一、**默认收起**。老板一眼看到的应该是"她此刻什么滋味"，不是三条曲线。
 *     图是他主动点开才看的东西——就像人不会把自己今天的心率贴在脸上。
 * 二、**不标刻度数字**。纵轴只给"高 / 平 / 低"，具体数值要看，点开某一个点再说。
 *     一旦把 -0.07 写在脸上，她就成了仪表盘，而仪表盘是不会有脾气的。
 * 三、**线上的刺比线本身重要**。每条 feel（"他把我当物件"）、每次自己出门、
 *     每个梦，都标在曲线上——因为让人看懂的不是那条平滑的线，是"这里发生了什么"。
 */
import { useEffect, useState } from 'react'

import styles from './LifeChart.module.css'

/** 一件事的中文名（只用来做图例，不参与任何判断）。 */
const EVENT_LABEL = {
  feel: '心里被撞了一下',
  self_act: '自己动了手',
  dream: '做梦',
  sleep: '睡了',
  wake: '醒了',
  stage_up: '关系近了',
  stage_down: '关系凉了',
}

/** 关系那四档的中文名（图例上不出现英文）。 */
const STAGE_LABEL = { stranger: '还生', familiar: '熟了', close: '亲近', friction: '有疙瘩' }

/** 时刻（HH:MM），图下面只标首尾两个，别铺满刻度。 */
const clock = at => {
  const date = new Date(at)
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`
}

/** 把 -1..1 压成 0..1 的纵坐标，再翻过来（SVG 的 y 往下长）。 */
const toY = (value, height) => height - ((Math.max(-1, Math.min(1, value)) + 1) / 2) * height

/**
 * 她这一天。
 * @param props - 她的名字（用来取数据）。
 */
export function LifeChart({ name }) {
  /**
   * 名册里的 id 可能是 `expert:黄蓉` 这种带前缀的形态（中间那块就是按它说话的）。
   * 她的"里子"是按名字存的，所以这里剥一层前缀——不然会拿到一份空状态，
   * 面板上就成了"还没留下什么痕迹"，而其实她过得挺热闹。
   */
  const who = typeof name === 'string' ? name.replace(/^expert:/, '') : ''
  const [data, setData] = useState(null)
  const [open, setOpen] = useState(false)
  const [hover, setHover] = useState(null)

  useEffect(() => {
    if (who === '') return undefined
    let alive = true
    const load = async () => {
      try {
        const answer = await fetch(
          `/copilot/companion/life?name=${encodeURIComponent(who)}`,
          { credentials: 'same-origin' },
        ).then(response => response.json())
        if (alive && answer?.ok === true) setData(answer)
      } catch {
        /* 取不到就不显示，不在界面上报错——她没生活不是故障 */
      }
    }
    void load()
    const timer = setInterval(() => { void load() }, 60_000)
    return () => { alive = false; clearInterval(timer) }
  }, [who])

  /**
   * 拿不到数据时**也留一个壳**：写"还没有痕迹"，而不是整块消失。
   * 消失会让人以为是界面坏了；写一句实话，反而让人知道"她还没过出日子来"。
   */
  const trend = Array.isArray(data?.trend) ? data.trend : []
  const events = Array.isArray(data?.events) ? data.events : []
  if (data === null) {
    return (
      <section className={styles.root} data-ui-copilot="life-chart" data-state="loading">
        <button type="button" className={styles.head} disabled>
          <span className={styles.title}>她这一天</span>
          <span className={styles.now}>正在看……</span>
        </button>
      </section>
    )
  }
  if (trend.length === 0 && events.length === 0) {
    return (
      <section className={styles.root} data-ui-copilot="life-chart" data-state="empty">
        <button type="button" className={styles.head} onClick={() => setOpen(value => !value)}>
          <span className={styles.title}>她这一天</span>
          <span className={styles.now}>还没留下什么痕迹</span>
        </button>
      </section>
    )
  }

  const feeling = typeof data.feeling === 'string' ? data.feeling : ''
  const stage = data.relation?.stage ?? ''

  return (
    <section className={styles.root} data-ui-copilot="life-chart">
      <button type="button" className={styles.head} onClick={() => setOpen(value => !value)}>
        <span className={styles.title}>她这一天</span>
        <span className={styles.now}>{feeling === '' ? '' : `此刻：${feeling}`}</span>
        <span className={styles.toggle}>{open ? '收起' : '展开'}</span>
      </button>
      {open ? <Body trend={trend} events={events} stage={stage} hover={hover} setHover={setHover} /> : null}
    </section>
  )
}

function Body({ trend, events, stage, hover, setHover }) {
  const width = 320
  const height = 96
  /** 曲线 96，下面留 14 给事件点和时间标注——压在一起就看不清哪个是线、哪个是事。 */
  const band = 14
  const first = trend.length > 0 ? trend[0].at : Date.now() - 3_600_000
  const last = trend.length > 0 ? trend[trend.length - 1].at : Date.now()
  const span = Math.max(1, last - first)
  const x = at => ((at - first) / span) * width

  const line = key => trend
    .map((point, index) => `${index === 0 ? 'M' : 'L'}${x(point.at).toFixed(1)},${toY(point[key], height).toFixed(1)}`)
    .join(' ')

  return (
    <div className={styles.body}>
      <svg className={styles.chart} viewBox={`0 0 ${width} ${height + band}`} role="img" aria-label="她这一天的情绪轨迹">
        <line x1="0" y1={height / 2} x2={width} y2={height / 2} className={styles.axis} />
        {trend.length > 1 ? <path d={line('pleasure')} className={styles.pleasure} /> : null}
        {trend.length > 1 ? <path d={line('arousal')} className={styles.arousal} /> : null}
        {events.map((event, index) => (
          <circle
            key={`${event.at}-${index}`}
            cx={x(event.at)}
            cy={height + 5}
            r={2.2}
            className={styles.dot}
            data-kind={event.kind}
            onMouseEnter={() => setHover(event)}
            onMouseLeave={() => setHover(null)}
          />
        ))}
      </svg>
      <div className={styles.times}>
        <span>{clock(first)}</span>
        <span>{clock(last)}</span>
      </div>
      <div className={styles.legend}>
        <span className={styles.p1}>舒不舒服</span>
        <span className={styles.p2}>上不上头</span>
        {stage === '' ? null : <span className={styles.stage}>关系：{STAGE_LABEL[stage] ?? stage}</span>}
      </div>
      {hover === null
        ? <p className={styles.hint}>曲线是两个词，竖着的点是发生过的事。点一下看是什么。</p>
        : (
          <p className={styles.event}>
            <span className={styles.eventKind}>{EVENT_LABEL[hover.kind] ?? hover.kind}</span>
            {hover.text}
          </p>
        )}
    </div>
  )
}
