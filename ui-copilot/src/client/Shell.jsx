/**
 * The shell: two places, one panel.
 *
 * M17 restructures the product around a commercial metaphor instead of a console:
 *
 * - **应用商店 (the front of house)** — finished things you buy: one expert, or one
 *   team. Navigation here is a shelf, not a settings tree.
 * - **Agent 工厂 (the back of house)** — where things are built and governed:
 *   assembly line, quality inspection (rules, health, audit), finance (budget,
 *   board), and the raw policy file.
 *
 * The split is not cosmetic. Governance used to be the first screen — four cards on
 * arrival — which made every business user read a control panel before they could
 * get any work done. The four cards still exist, unchanged, but they now live where
 * they belong: inside the factory.
 *
 * @module dsh-plugin-ui-copilot/client/shell
 */

import { useEffect, useState } from 'react'

import { COPY } from './copy.js'
import { readHandle } from './who.js'
import { roleLabel } from './roleLabel.js'
import styles from './Shell.module.css'

/**
 * The two regions, and (inside the factory) its rooms.
 *
 * @param root0 - props.
 * @param root0.section - `store` or `factory`.
 * @param root0.room - the factory's current room; ignored in the store.
 * @param root0.onSection - switch region.
 * @param root0.onRoom - switch room inside the factory.
 * @returns the navigation band.
 */
export function SectionNav({ section, room, onSection, onRoom }) {
  return (
    <nav className={styles.nav} aria-label={COPY.sections.label} data-ui-copilot="section-nav">
      <div className={styles.sections} role="tablist">
        <button
          type="button"
          role="tab"
          aria-selected={section === 'store'}
          className={styles.section}
          data-active={section === 'store' ? 'true' : undefined}
          data-ui-copilot="nav-store"
          onClick={() => onSection('store')}
        >
          <span className={styles.sectionName}>{COPY.sections.store}</span>
          <span className={styles.sectionHint}>{COPY.sections.storeHint}</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={section === 'factory'}
          className={styles.section}
          data-active={section === 'factory' ? 'true' : undefined}
          data-ui-copilot="nav-factory"
          onClick={() => onSection('factory')}
        >
          <span className={styles.sectionName}>{COPY.sections.factory}</span>
          <span className={styles.sectionHint}>{COPY.sections.factoryHint}</span>
        </button>
      </div>

      {section === 'factory' ? (
        <div className={styles.rooms} role="tablist" aria-label={COPY.rooms.label}>
          {ROOMS.map(id => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={room === id}
              className={styles.room}
              data-active={room === id ? 'true' : undefined}
              data-ui-copilot={`nav-room-${id}`}
              title={COPY.rooms[`${id}Hint`]}
              onClick={() => onRoom(id)}
            >
              {COPY.rooms[id]}
            </button>
          ))}
        </div>
      ) : null}
    </nav>
  )
}

/** The factory's rooms, in the order a person walks through them. */
const ROOMS = ['assembly', 'quality', 'finance', 'manual']

/**
 * The front of house, before anything is on the shelves.
 *
 * Two shelf frames, and **placeholders that say they are placeholders**. The point of
 * this screen is the shape — one expert, or one team — so an empty shelf that lies
 * about having stock would be worse than an honest gap.
 *
 * @param root0 - props.
 * @param root0.onCustomize - go to the factory (the "not on the shelf" path).
 * @returns the store.
 */
export function StoreSkeleton({ onCustomize, onPickExpert }) {
  const [experts, setExperts] = useState(undefined)
  /** 点了一张"睡着"的卡：记下是谁，等用户决定叫不叫醒。 */
  const [asleep, setAsleep] = useState(undefined)
  const [waking, setWaking] = useState(false)
  useEffect(() => {
    let alive = true
    fetch('/copilot/factory/inventory', { credentials: 'same-origin' })
      .then(response => (response.ok ? response.json() : undefined))
      .then(body => { if (alive && body?.ok === true) setExperts(body.experts) })
      .catch(() => { /* an empty shelf is honest; a broken fetch is not an excuse to fake stock */ })
    return () => { alive = false }
  }, [])

  return (
    <div className={styles.store} data-ui-copilot="store">
      <header className={styles.storeHead}>
        <div>
          {/* The nav band already says 应用商店; a second title would just be echo. */}
          <p className={styles.storeIntro}>{COPY.store.intro}</p>
        </div>
        <button type="button" className={styles.cta} onClick={onCustomize} data-ui-copilot="store-to-factory">
          {COPY.store.goFactory}
        </button>
      </header>

      <div className={styles.shelves}>
        <section className={styles.shelf} data-ui-copilot="shelf-experts">
          <div className={styles.shelfHead}>
            <h2 className={styles.shelfTitle}>{COPY.store.shelfExperts}</h2>
            <span className={styles.shelfNote}>{COPY.store.expertsNote}</span>
          </div>
          <div className={styles.slots}>
            {(experts ?? []).map(expert => (
              <article
                key={expert.sessionId}
                className={styles.card}
                data-ui-copilot="shelf-expert-card"
                data-alive={expert.alive ? 'true' : 'false'}
              >
                <button
                  type="button"
                  className={styles.cardOpen}
                  data-ui-copilot="shelf-expert-open"
                  data-alive={expert.alive ? 'true' : 'false'}
                  onClick={() => {
                    // 点卡片 = 面板内换人。切人这件事到此为止，不碰 session、不碰主区。
                    onPickExpert?.(expert.name)
                  }}
                >
                  {COPY.store.open}
                </button>
                {/* 请到门下：把货架上的人请进我的门客（雇员能派活、朋友只能聊） */}
                <button
                  type="button"
                  className={styles.cardHire}
                  data-ui-copilot="shelf-expert-hire"
                  onClick={async event => {
                    event.stopPropagation()
                    const who = readHandle()
                    await fetch('/copilot/staff/hire', {
                      method: 'POST', credentials: 'same-origin',
                      headers: { 'content-type': 'application/json' },
                      body: JSON.stringify({ entityId: `expert:${expert.name}`, kind: 'employee', user: who }),
                    }).catch(() => undefined)
                    // 左栏立刻长出来（它监听这个事件重拉花名册）
                    window.dispatchEvent(new CustomEvent('ui-copilot:staff-changed'))
                  }}
                >
                  请到门下
                </button>
                <h3 className={styles.cardName}>{expert.name}</h3>
                <p className={styles.cardMeta}>{roleLabel(expert)}</p>
                {/* 勾旁边写依据：有据可查的勾才叫勾 */}
                <ul className={styles.cardArmor}>
                  {(Array.isArray(expert.armor) ? expert.armor : []).map(line => (
                    <li key={line.id} data-ok={line.ok ? 'true' : 'false'}>
                      <span aria-hidden="true">{line.ok ? '✓' : '✗'}</span>
                      {COPY.store.armorName[line.id] ?? line.id}
                      <span className={styles.cardArmorDetail}>{line.detail}</span>
                    </li>
                  ))}
                </ul>
              </article>
            ))}
            {(experts ?? []).length === 0
              ? [0, 1, 2, 3].map(index => (
                  <div key={index} className={styles.slot} aria-hidden="true">
                    <span className={styles.slotTag}>{COPY.store.pending}</span>
                  </div>
                ))
              : null}
          </div>
          <p className={styles.shelfFoot}>{COPY.store.upcomingExperts}</p>
        </section>

        <section className={styles.shelf} data-ui-copilot="shelf-teams">
          <div className={styles.shelfHead}>
            <h2 className={styles.shelfTitle}>{COPY.store.shelfTeams}</h2>
            <span className={styles.shelfNote}>{COPY.store.teamsNote}</span>
          </div>
          <div className={styles.slots}>
            {[0, 1, 2].map(index => (
              <div key={index} className={styles.slot} aria-hidden="true">
                <span className={styles.slotTag}>{COPY.store.pending}</span>
              </div>
            ))}
          </div>
          <p className={styles.shelfFoot}>{COPY.store.upcomingTeams}</p>
        </section>
      </div>

      <div className={styles.notFound}>
        <div>
          <span className={styles.notFoundTitle}>{COPY.store.notFound}</span>
          <span className={styles.notFoundBody}>{COPY.store.notFoundBody}</span>
        </div>
        <button type="button" className={styles.ctaGhost} onClick={onCustomize}>
          {COPY.store.goFactory}
        </button>
      </div>

      {asleep === undefined ? null : (
        <div className={styles.asleep} data-ui-copilot="shelf-asleep">
          <div>
            <span className={styles.asleepTitle}>{COPY.store.asleepTitle(asleep.name)}</span>
            <span className={styles.asleepBody}>{COPY.store.asleepBody}</span>
          </div>
          <div className={styles.asleepActions}>
            <button
              type="button"
              className={styles.cta}
              data-ui-copilot="shelf-wake"
              disabled={waking}
              onClick={async () => {
                setWaking(true)
                // 重新装配：同一条出货链路，不另开旁门。
                const answer = await fetch('/copilot/factory/ship', {
                  method: 'POST',
                  credentials: 'same-origin',
                  headers: { 'content-type': 'application/json' },
                  body: JSON.stringify({
                    name: asleep.name,
                    persona: '你是这个岗位上的同事。先给判断，再说理由。',
                    roleId: asleep.roleId,
                    tools: asleep.tools,
                    sessionId: asleep.sessionId,
                  }),
                }).then(r => r.json()).catch(() => undefined)
                setWaking(false)
                // 叫醒成功就把它从"睡着了"里摘掉；不跳转、不拉主区。
                if (answer?.ok === true) setAsleep(undefined)
              }}
            >{waking ? COPY.store.waking : COPY.store.wake}</button>
            <button type="button" className={styles.ctaGhost} onClick={() => setAsleep(undefined)}>
              {COPY.store.wakeLater}
            </button>
          </div>
        </div>
      )}

      <p className={styles.backbone}>{COPY.store.backboneNote}</p>
    </div>
  )
}

/**
 * The assembly line, before the line exists.
 *
 * Says what is coming and what it will ask of you, and nothing else: a fake wizard
 * with disabled inputs would only teach the user to distrust the real one.
 *
 * @param root0 - props.
 * @param root0.onStore - go back to the shop.
 * @returns the placeholder.
 */
export function AssemblyPlaceholder({ onStore }) {
  return (
    <div className={styles.roomBody} data-ui-copilot="assembly">
      <h1 className={styles.roomTitle}>{COPY.factory.assemblyTitle}</h1>
      <p className={styles.roomIntro}>{COPY.factory.assemblyBody}</p>

      {/* The shape of the line, before the line exists: two lanes, named. */}
      <div className={styles.lanes}>
        <section className={styles.lane} data-ui-copilot="lane-expert">
          <h2 className={styles.laneTitle}>{COPY.factory.laneA}</h2>
          <p className={styles.laneBody}>{COPY.factory.laneABody}</p>
          <span className={styles.laneTag}>{COPY.store.pending}</span>
        </section>
        <section className={styles.lane} data-ui-copilot="lane-team">
          <h2 className={styles.laneTitle}>{COPY.factory.laneB}</h2>
          <p className={styles.laneBody}>{COPY.factory.laneBBody}</p>
          <span className={styles.laneTag}>{COPY.store.pending}</span>
        </section>
      </div>

      <p className={styles.next}>{COPY.factory.assemblyNext}</p>

      {/**
        * 机器上的东西：插件与扩展。
        * 它们**不属于"人"**，属于工厂——所以从左侧挪到这里，
        * 只有站在店里（选中掌柜）才看得见。
        */}
      <section className={styles.machine} data-ui-copilot="factory-machine">
        <h2 className={styles.laneTitle}>{COPY.factory.machineTitle}</h2>
        <p className={styles.laneBody}>{COPY.factory.machineBody}</p>
        <div className={styles.machineRows}>
          {COPY.factory.machineRows.map(row => (
            <button
              key={row.id}
              type="button"
              className={styles.machineRow}
              data-ui-copilot={`factory-machine-${row.id}`}
              onClick={() => {
                // 打开宿主对应的面板：它仍在 DOM 里（左侧只是被隐藏），点它能到该去的地方。
                const target = document.querySelector(`[aria-label="${row.hostLabel}"]`)
                if (target !== null) target.click()
              }}
            >
              <span className={styles.machineName}>{row.name}</span>
              <span className={styles.machineHint}>{row.hint}</span>
            </button>
          ))}
        </div>
      </section>

      <button type="button" className={styles.ctaGhost} onClick={onStore}>{COPY.factory.backToStore}</button>
    </div>
  )
}
