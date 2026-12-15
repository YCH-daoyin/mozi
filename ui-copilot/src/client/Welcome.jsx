/**
 * The first screen: four cards that double as doors.
 *
 * M3 drew the cards; M4 makes them open into guide panels and gives each fact a
 * shape you can scan — a water level for money, dots for counts, a stripe for a
 * warning. Colour still leads nowhere except those three places.
 *
 * @module dsh-plugin-ui-copilot/client/welcome
 */

import { useCallback, useEffect, useRef, useState } from 'react'

import {
  BUDGET_WARN_RATIO,
  COPY,
  auditOutcomeWord,
  budgetRatio,
  cardLine,
  formatClock,
  healthTone,
  roleLabels,
} from './copy.js'
import { Hint } from './Hint.jsx'
import { welcomeHint } from './hints.js'
import { AuditPanel, BudgetPanel, HealthPanel, PolicyPanel } from './Panel.jsx'
import { veteranHintDue } from './progress.js'
import { SENSE_KIND, canHint, noteClose, noteDwell, noteOpen, readSense } from './sensing.js'
import { PlanView } from './PlanView.jsx'
import { Button } from './ui/Button.jsx'
import { Card } from './ui/Card.jsx'
import { DotMatrix } from './ui/DotMatrix.jsx'
import { Tag } from './ui/Tag.jsx'
import { WaterBar } from './ui/WaterBar.jsx'
import styles from './Welcome.module.css'

/**
 * A risk's identity, for "先不管".
 *
 * Keyed by the risk and the roles it names: dismissing "a wildcard role" must not
 * silence a *different* wildcard role discovered later.
 * @param facts - the screen's facts.
 * @returns a stable signature, empty when there is no risk.
 */
function riskSignature(facts) {
  if (facts.health.state !== 'ready' || facts.health.reasons.length === 0) return ''
  const reason = facts.health.reasons[0]
  if (reason.code === 'wildcard-role') return `${reason.code}:${reason.roles.map(role => role.name).sort().join(',')}`
  // A different number of dead rules is a different finding, so it may ask again.
  if (reason.code === 'never-fires') return `${reason.code}:${reason.count}`
  return reason.code
}

/** Which card is open, or null for the grid. */
const CARDS = ['policy', 'budget', 'health', 'audit']

/** A loading placeholder that keeps the card's shape while facts arrive. */
function LoadingCard({ icon, title, subtitle, note }) {
  return (
    <Card icon={icon} title={title} subtitle={subtitle} note={note}>
      <div className={styles.skeletonLine} style={{ width: '62%' }} />
    </Card>
  )
}

/**
 * One risk, said out loud without being asked.
 *
 * This is the difference between a guide and a form: the form waits for a question,
 * the guide opens with the thing it noticed. It only appears while the risk is real —
 * it is a finding, not a campaign — and "先不管" is keyed to *this* risk, so a new
 * hole asks again.
 */
function Nudge({ facts, onFix, onLater }) {
  const reasons = facts.health.state === 'ready' ? facts.health.reasons : []
  if (reasons.length === 0) return null

  // Reasons arrive most-severe first: a hole outranks a decoration.
  const reason = reasons[0]
  const alert = facts.health.tone === 'alert' && reason.code === 'default-allow'
  const idle = reason.code === 'never-fires'
  const roles = reason.code === 'wildcard-role' ? roleLabels(reason.roles) : ''

  const title = idle ? COPY.nudge.idleTitle : alert ? COPY.nudge.alertTitle : COPY.nudge.warnTitle
  const body = idle ? COPY.nudge.idleBody(reason.count) : alert ? COPY.nudge.alertBody : COPY.nudge.warnBody(roles)
  const action = idle ? COPY.nudge.idleAction : alert ? COPY.nudge.fix : COPY.nudge.tighten
  // A dead rule has no sentence worth planning against: the detail is in the card.
  const seed = idle ? undefined : alert ? COPY.nudge.seeds['default-allow'] : COPY.nudge.seeds['wildcard-role'](roles)

  return (
    <div className={styles.nudge} data-ui-copilot="nudge" data-tone={alert ? 'alert' : 'warn'}>
      <div className={styles.nudgeText}>
        <span className={styles.nudgeTitle}>{title}</span>
        <span className={styles.nudgeBody}>{body}</span>
      </div>
      <div className={styles.nudgeActions}>
        {/* A decoration is worth a look, not an alarm: only a real hole gets the accent. */}
        <Button variant={idle ? 'ghost' : 'primary'} onClick={() => onFix(seed)}>{action}</Button>
        <button type="button" className={styles.nudgeLater} onClick={onLater}>{COPY.nudge.later}</button>
      </div>
    </div>
  )
}

/**
 * The hint a returning user gets instead of the same four cards.
 *
 * Only after three *successful* writes: promotion by experience, not by showing up.
 * And only when there is nothing more urgent to say — a hole outranks an invitation,
 * and two banners at once is how a screen starts sounding like a newsletter.
 */
function VeteranHint({ onOpenManual, onLater }) {
  return (
    <div className={styles.veteran} data-ui-copilot="veteran">
      <div className={styles.nudgeText}>
        <span className={styles.nudgeTitle}>{COPY.veteran.title}</span>
        <span className={styles.nudgeBody}>{COPY.veteran.body}</span>
      </div>
      <div className={styles.nudgeActions}>
        <Button onClick={onOpenManual}>{COPY.veteran.action}</Button>
        <button type="button" className={styles.nudgeLater} onClick={onLater}>{COPY.veteran.later}</button>
      </div>
    </div>
  )
}

/** The audit card's five rows. */
function AuditRows({ items }) {
  return (
    <div className={styles.table}>
      <span className={styles.tableHead}>{COPY.audit.columns.time}</span>
      <span className={styles.tableHead}>{COPY.audit.columns.tool}</span>
      <span className={styles.tableHead}>{COPY.audit.columns.outcome}</span>
      <span className={styles.tableHead}>{COPY.audit.columns.actor}</span>
      {items.map(item => (
        <FragmentRow key={`${item.at}-${item.tool ?? item.type}`} item={item} />
      ))}
    </div>
  )
}

/** One audit row. */
function FragmentRow({ item }) {
  return (
    <>
      <span className={styles.tableCell}>{formatClock(item.at)}</span>
      <span className={styles.tableCell}>{item.tool ?? '—'}</span>
      <span className={`${styles.tableCell} ${styles.outcome}`} data-outcome={item.outcome}>
        {auditOutcomeWord(item)}
      </span>
      <span className={styles.tableCell}>{item.actor}</span>
    </>
  )
}

/** Tone tag for the health card. */
function HealthTag({ facts }) {
  const tone = healthTone(facts)
  if (facts.state !== 'ready') return <Tag tone="muted">读不到</Tag>
  if (tone === 'ok') return <Tag tone="ok">没发现问题</Tag>
  if (tone === 'warn') return <Tag tone="warn">有口子</Tag>
  return <Tag tone="danger">需要处理</Tag>
}

/**
 * Render the screen.
 * @param root0 - props.
 * @param root0.facts - host facts, or undefined while loading.
 * @param root0.failed - whether the last read failed.
 * @param root0.onRetry - retry handler.
 * @param root0.modeControl - the segmented control element, owned by the caller.
 * @param root0.sessionId - the Session this panel is bound to, if the shell said.
 * @param root0.onChanged - called after a write, so the four cards can be re-read.
 * @param root0.progress - how many writes this browser has seen, and what was waved off.
 * @param root0.onDismissRisk - remember "先不管" for one specific risk.
 * @param root0.onDismissVeteran - remember "先不用" for the veteran hint.
 * @param root0.onOpenManual - switch to the manual gear (the veteran hint's action).
 * @param root0.onWrote - bump the write counter after a successful write.
 * @returns the screen.
 */
export function Welcome({
  facts,
  failed,
  onRetry,
  modeControl,
  sessionId,
  onChanged,
  progress,
  onDismissRisk,
  onDismissVeteran,
  onOpenManual,
  onWrote,
  cards,
  heading,
  extra,
}) {
  const [open, setOpen] = useState(null)
  const [planSeed, setPlanSeed] = useState('')
  /** A pre-parsed action, when the caller knows exactly what to ask for. */
  const [planIntent, setPlanIntent] = useState(undefined)
  /** Becomes true once anything inside the open card was pressed, so a "look and leave" can be told apart. */
  const actedRef = useRef(false)
  /** One quiet hint at a time; it keeps its own silence bookkeeping inside `Hint`. */
  const [hint, setHint] = useState(undefined)
  /** Bumped by fresh observations so the "should I say something" effect re-runs. */
  const [senseTick, setSenseTick] = useState(0)

  const openCard = useCallback(kind => {
    actedRef.current = false
    if (SENSE_KIND[kind] !== undefined) noteOpen(kind)
    setOpen(kind)
  }, [])

  const close = useCallback(() => {
    // "Looked and left without doing anything" is the signal; pressing a disclosure
    // inside counts as doing something, so only the back control is ignored.
    if (open !== null && SENSE_KIND[open] !== undefined) noteClose(open, actedRef.current)
    setOpen(null)
  }, [open])

  /**
   * Decide once whether to say something about this person's hesitation.
   *
   * Deliberately not a render-time derivation: `Hint` marks itself as shown, and a
   * hint that vanished because of its own bookkeeping would flicker. Once set, it
   * stays until answered, dismissed, or left.
   */
  useEffect(() => {
    if (open !== null || facts === undefined || hint !== undefined) return
    // A real hole outranks reading the room.
    if (riskSignature(facts) !== '') return
    const candidate = welcomeHint({
      sense: readSense(),
      facts,
      // Politeness filters the candidates; it must not veto the winner after the fact.
      allowed: { policy: canHint('policy').ok, budget: canHint('budget').ok },
      now: Date.now(),
    })
    if (candidate === undefined) return
    setHint(candidate)
  }, [open, facts, hint, senseTick])
  const openPlan = useCallback(payload => {
    // Either a sentence to interpret, or `{ seed, intent }` when the panel already
    // knows which action it wants.
    if (typeof payload === 'string') {
      setPlanSeed(payload)
      setPlanIntent(undefined)
    } else {
      setPlanSeed(payload.seed)
      setPlanIntent(payload.intent)
    }
    setOpen('plan')
  }, [])

  /** Take the hint's offer: the budget card, or a pre-filled plan. */
  const takeHint = useCallback(candidate => {
    setHint(undefined)
    if (candidate.action === 'budget') openCard('budget')
    else openPlan(COPY.nudge.seeds['default-allow'])
  }, [openCard, openPlan])

  /**
   * Attention resting on a card, from whichever hand got it there.
   *
   * Pointer, keyboard focus and touch all feed `noteDwell`, which applies its own
   * threshold per source (3 s / 2 s / 1 s). Keyboard and touch are here because an
   * interface that only notices a mouse has decided which people it is for.
   */
  const dwell = useRef({ kind: undefined, at: 0, source: 'pointer' })

  const startDwell = useCallback((kind, source) => {
    dwell.current = { kind, at: Date.now(), source }
  }, [])

  const endDwell = useCallback(kind => {
    if (dwell.current.kind !== kind) return
    const ms = Date.now() - dwell.current.at
    const source = dwell.current.source
    dwell.current = { kind: undefined, at: 0, source: 'pointer' }
    noteDwell(kind, ms, source)
    setSenseTick(value => value + 1)
  }, [])

  /** The handlers one card needs; identical for every card, so nobody forgets touch. */
  const dwellProps = useCallback(kind => ({
    onPointerEnter: event => startDwell(kind, event.pointerType === 'mouse' ? 'pointer' : 'touch'),
    onPointerLeave: () => endDwell(kind),
    onPointerDown: event => startDwell(kind, event.pointerType === 'mouse' ? 'pointer' : 'touch'),
    onPointerUp: () => endDwell(kind),
    onPointerCancel: () => endDwell(kind),
    onFocus: () => startDwell(kind, 'keyboard'),
    onBlur: () => endDwell(kind),
  }), [startDwell, endDwell])
  const greeting = COPY.greeting
  const now = Date.now()
  /**
   * The cards this room shows.
   *
   * M17 split the old first screen into rooms: the factory's quality desk owns the
   * rules, the health check and the audit trail; finance owns the money. The cards
   * themselves are unchanged — only where they live.
   */
  const shown = cards ?? CARDS
  const showsPolicy = shown.includes('policy')
  const rooms = cards !== undefined

  const body = (() => {
    if (facts === undefined) {
      return (
        <div className={styles.cards}>
          {shown.includes('policy') ? <LoadingCard icon="shield" title={COPY.cards.policy.title} subtitle={COPY.cards.policy.subtitle} note={COPY.cards.policy.note} /> : null}
          {shown.includes('budget') ? <LoadingCard icon="coins" title={COPY.cards.budget.title} subtitle={COPY.cards.budget.subtitle} note={COPY.cards.budget.note} /> : null}
          {shown.includes('health') ? <LoadingCard icon="pulse" title={COPY.cards.health.title} subtitle={COPY.cards.health.subtitle} /> : null}
          {shown.includes('audit') ? <LoadingCard icon="scroll" title={COPY.cards.audit.title} subtitle={COPY.cards.audit.subtitle} /> : null}
        </div>
      )
    }

    if (open === 'plan') {
      return (
        <PlanView
          key={planSeed}
          initialUtterance={planSeed}
          initialIntent={planIntent}
          onBack={close}
          sessionId={sessionId}
          onChanged={onChanged}
          onWrote={onWrote}
        />
      )
    }
    if (open === 'policy') return <PolicyPanel facts={facts} onBack={close} onSuggest={openPlan} />
    if (open === 'budget') {
      return (
        <BudgetPanel
          facts={facts}
          now={now}
          onBack={close}
          sessionId={sessionId}
          onChanged={onChanged}
        />
      )
    }
    if (open === 'health') return <HealthPanel facts={facts} onBack={close} />
    if (open === 'audit') return <AuditPanel facts={facts} onBack={close} />

    const healthToneName = facts.health.state === 'ready' ? facts.health.tone : 'muted'
    return (
      <div className={styles.cards} data-ui-copilot="card-grid">
        {shown.includes('policy') ? <Card
          icon="shield"
          title={COPY.cards.policy.title}
          subtitle={COPY.cards.policy.subtitle}
          line={cardLine('policy', facts.policy)}
          note={COPY.cards.policy.note}
          onClick={() => openCard('policy')}
          {...dwellProps('policy')}
        >
          {facts.policy.state === 'ready'
            ? <DotMatrix roles={facts.policy.roles} rules={facts.policy.rules} />
            : null}
        </Card> : null}

        {shown.includes('budget') ? <Card
          icon="coins"
          title={COPY.cards.budget.title}
          subtitle={COPY.cards.budget.subtitle}
          line={cardLine('budget', facts.budget)}
          note={COPY.cards.budget.note}
          onClick={() => openCard('budget')}
          {...dwellProps('budget')}
        >
          {facts.budget.state === 'ready'
            ? (
              <WaterBar
                ratio={budgetRatio(facts.budget)}
                tone={budgetRatio(facts.budget) >= 0.95 ? 'danger' : budgetRatio(facts.budget) >= BUDGET_WARN_RATIO ? 'warn' : 'ok'}
                left={`已用 ${facts.budget.used}`}
                right={`还剩 ${facts.budget.available}`}
              />
            )
            : null}
        </Card> : null}

        {shown.includes('health') ? <Card
          icon="pulse"
          title={COPY.cards.health.title}
          subtitle={COPY.cards.health.subtitle}
          line={cardLine('health', facts.health)}
          tone={healthToneName === 'danger' ? 'danger' : healthToneName === 'warn' ? 'warn' : 'default'}
          onClick={() => openCard('health')}
          className={styles.wide}
        >
          <HealthTag facts={facts.health} />
        </Card> : null}

        {shown.includes('audit') ? <Card
          icon="scroll"
          title={COPY.cards.audit.title}
          subtitle={COPY.cards.audit.subtitle}
          line={cardLine('audit', facts.audit)}
          onClick={() => openCard('audit')}
          className={styles.wide}
        >
          {facts.audit.state === 'ready' ? <AuditRows items={facts.audit.items} /> : null}
        </Card> : null}
      </div>
    )
  })()

  return (
    <div
      className={styles.root}
      data-ui-copilot="welcome"
      onClickCapture={event => {
        const button = event.target?.closest?.('button')
        if (button === null || button === undefined) return
        if (button.getAttribute('data-uic') === 'back') return
        actedRef.current = true
      }}
    >
      <header className={styles.header}>
        {rooms ? (
          <div className={styles.greeting} data-ui-copilot="room-head">
            <h1 className={styles.headline}>{heading?.title ?? ''}</h1>
            <p className={styles.sub}>{heading?.intro ?? ''}</p>
          </div>
        ) : (
          <div className={styles.greeting}>
            <span className={styles.brand}>
              <span className={styles.brandMark} aria-hidden="true" />
              墨子 · 智能副驾
            </span>
            <h1 className={styles.headline}>{greeting.headline}</h1>
            <p className={styles.sub}>{greeting.sub}</p>
            <p className={styles.kicker}>{failed === true ? COPY.failed.title : greeting.kicker}</p>
          </div>
        )}
        {extra ?? null}
        {modeControl}
      </header>

      {failed === true ? (
        <div className={styles.failed}>
          <span className={styles.sub}>{COPY.failed.body}</span>
          <button type="button" className={styles.tableHead} onClick={onRetry}>{COPY.failed.retry}</button>
        </div>
      ) : null}

      {open === 'plan' || facts === undefined || !showsPolicy ? null : (
        <button type="button" className={styles.planEntry} onClick={() => openPlan('')} data-ui-copilot="plan-entry">
          或者直接跟我说你想改什么 <span aria-hidden="true">→</span>
        </button>
      )}

      {open === null && showsPolicy && facts !== undefined && riskSignature(facts) !== '' && riskSignature(facts) !== progress?.dismissedRisk ? (
        <Nudge
          facts={facts}
          // No sentence to pre-fill means the offer is "go read the card".
          onFix={seed => (seed === undefined ? openCard('policy') : openPlan(seed))}
          onLater={() => onDismissRisk(riskSignature(facts))}
        />
      ) : null}

      {open === null && showsPolicy && facts !== undefined && progress !== undefined && riskSignature(facts) === '' && veteranHintDue(progress) ? (
        <VeteranHint onOpenManual={onOpenManual} onLater={onDismissVeteran} />
      ) : null}

      {hint === undefined || !showsPolicy ? null : (
        <Hint hint={hint} onAct={takeHint} onGone={() => setHint(undefined)} />
      )}

      {body}

      <footer className={styles.footer}>
        <span>{COPY.footer}</span>
        {open === null ? null : <span>{shown.length} 张卡 · 点卡片进来，点左上角回去</span>}
      </footer>
    </div>
  )
}
