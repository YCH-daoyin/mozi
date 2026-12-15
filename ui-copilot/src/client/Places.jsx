/**
 * 这世上有哪几个地方。
 *
 * 为什么要在面板上露出这一层：老板此前只看得到"她回得慢"，看不到"她为什么慢"。
 * 一个地方有掌柜、有规矩、有人正在里头，她那句短回复才有分量——
 * **世界得先露出来，人才能被理解。**
 *
 * 这里是**只读**的：谁在哪儿是别人自己走过去的，不是这块面板安排的。
 * 什么时候能"去"，那是另一件事——撞见要有时间、可能白跑一趟，
 * 没有这两样的"去"只是在聊天框上加一个地址标签。
 */
import { useEffect, useState } from 'react'

import styles from './Places.module.css'

const WORDS = {
  loading: '正在看这世上有哪几个地方…',
  failed: '没读到地方（宿主没回话）。',
  empty: '这世上还没建地方。',
  nobody: '没人',
  closed: '私有',
  pocket: '手边只有手机',
  full: '有桌子',
}

/** 几点几刻：她自己的说法与我们的钟对得上，不用 24 小时制。 */
function clockAt(at) {
  const date = new Date(at)
  const hour = date.getHours()
  const minute = date.getMinutes()
  return minute === 0 ? `${hour} 点` : `${hour}:${String(minute).padStart(2, '0')}`
}

export function Places() {
  const [state, setState] = useState({ loading: true, data: null })

  useEffect(() => {
    let alive = true
    const load = async () => {
      try {
        const body = await fetch('/copilot/world/places', { credentials: 'same-origin' }).then(response => response.json())
        if (!alive) return
        setState({ loading: false, data: body?.ok === true ? body : null })
      } catch {
        if (alive) setState({ loading: false, data: null })
      }
    }
    void load()
    /** 半分钟看一次：她可能刚出门，也可能刚到点回来。 */
    const timer = setInterval(() => { void load() }, 30_000)
    return () => { alive = false; clearInterval(timer) }
  }, [])

  if (state.loading) return <section className={styles.root}><p className={styles.muted}>{WORDS.loading}</p></section>
  if (state.data === null) return <section className={styles.root}><p className={styles.muted}>{WORDS.failed}</p></section>
  const places = Array.isArray(state.data.places) ? state.data.places : []
  if (places.length === 0) return <section className={styles.root}><p className={styles.muted}>{WORDS.empty}</p></section>

  return (
    <section className={styles.root} data-ui-copilot="places">
      <header className={styles.head}>
        <span className={styles.title}>这世上的地方</span>
        <span className={styles.note}>
          谁在哪儿是各人自己走过去的；这里只看，不安排。
        </span>
      </header>
      <ul className={styles.list}>
        {places.map(place => (
          <li key={place.id} className={styles.item} data-place={place.id} data-busy={place.here.length > 0 ? 'true' : 'false'}>
            <div className={styles.row}>
              <span className={styles.name}>{place.name}</span>
              <span className={styles.tag}>{place.public ? (place.hands === 'pocket' ? WORDS.pocket : WORDS.full) : WORDS.closed}</span>
              {place.glance > 0 ? <span className={styles.tag}>{place.glance} 分钟看一眼</span> : null}
            </div>
            <p className={styles.desc}>{place.note}</p>
            {place.keeper === '' ? null : <p className={styles.keeper}>有人看着：{place.keeper}</p>}
            {place.rules.length === 0 ? null : (
              <ul className={styles.rules}>
                {place.rules.map(rule => <li key={rule} className={styles.rule}>{rule}</li>)}
              </ul>
            )}
            {place.happenings.length === 0 ? (
              <p className={styles.quiet}>今天这儿没什么事。</p>
            ) : (
              <ul className={styles.happen}>
                {place.happenings.map(line => <li key={line} className={styles.happening}>{line}</li>)}
              </ul>
            )}
            <p className={styles.who} data-there={place.here.length > 0 ? 'true' : 'false'}>
              {place.here.length === 0
                ? `此刻：${WORDS.nobody}`
                : `此刻：${place.here.map(row => {
                  const left = row.until > 0 ? `（约 ${clockAt(row.until)} 回）` : '（没说什么时候回）'
                  return `${row.who}${left}`
                }).join('、')}`}
            </p>
            {place.here.map(row => (
              row.why === '' ? null : <p key={`${row.who}-why`} className={styles.why}>{row.who}去做什么：{row.why}</p>
            ))}
          </li>
        ))}
      </ul>
    </section>
  )
}
