/**
 * The four panels a card opens into.
 *
 * Each one follows the same rhythm, because the product's promise is the same in
 * every corner: **say what you see, say what it means, then offer one next step.**
 * None of them is a form. The only button that changes anything is the last one,
 * and in M4 it explains the change instead of performing it.
 *
 * @module dsh-plugin-ui-copilot/client/panel
 */

import { useEffect, useRef, useState } from 'react'

import {
  BUDGET_WARN_RATIO,
  COPY,
  auditOutcomeWord,
  budgetForecastLine,
  budgetRatio,
  formatClock,
  roleLabels,
} from './copy.js'
import { BudgetConfirm, BudgetState, postBudget } from './BudgetWrite.jsx'
import { clearSensing } from './sensing.js'
import { Button } from './ui/Button.jsx'
import { Disclosure } from './ui/Disclosure.jsx'
import { DotMatrix } from './ui/DotMatrix.jsx'
import { Icon } from './ui/Icon.jsx'
import { Tag } from './ui/Tag.jsx'
import { WaterBar } from './ui/WaterBar.jsx'
import styles from './Panel.module.css'

/** Shell for every panel: title, back link, body, disclosure. */
function Frame({ title, intro, onBack, disclosure, children }) {
  return (
    <section className={styles.panel} data-ui-copilot="panel">
      <header className={styles.head}>
        <div className={styles.titles}>
          <h2 className={styles.title}>{title}</h2>
          {intro === undefined ? null : <p className={styles.intro}>{intro}</p>}
        </div>
        <button type="button" className={styles.back} data-uic="back" onClick={onBack}>{COPY.panels.back}</button>
      </header>
      {children}
      {disclosure}
    </section>
  )
}

/** One risk line: coloured row, plain-language title, one line of why. */
function RiskRow({ level, title, hint }) {
  return (
    <div className={styles.row} data-level={level} data-ui-copilot="risk-row">
      <span className={styles.rowIcon}>
        <Tag tone={level === 'alert' ? 'danger' : level === 'warn' ? 'warn' : 'ok'}>
          {COPY.panels.health.levels[level]}
        </Tag>
      </span>
      <span className={styles.rowBody}>
        <span className={styles.rowTitle}>{title}</span>
        {hint === undefined ? null : <span className={styles.rowHint}>{hint}</span>}
      </span>
    </div>
  )
}

/**
 * The check-up list shared by the policy and health panels.
 *
 * Every sentence comes from `copy.js`: the voice rules only hold if the prose is
 * in one file, and a risk row is prose.
 */
function RiskList({ health }) {
  if (health.state !== 'ready') return <RiskRow level="warn" title={COPY.health.unavailable} />
  if (health.reasons.length === 0) return <RiskRow level="ok" title={COPY.health.ok} />

  const risks = COPY.panels.policy.risks
  return (
    <>
      {health.reasons.map(reason => {
        const spec = risks[reason.code]
        if (spec === undefined) return null
        const title = typeof spec.title === 'function' ? spec.title(reason) : spec.title
        return (
          <RiskRow
            key={reason.code}
            level={reason.code === 'default-allow' ? 'alert' : 'warn'}
            title={title}
            hint={spec.hint}
          />
        )
      })}
    </>
  )
}

/** The suggestion block: what I would change, and the honest "not yet". */
function Suggestion({ steps, label, onPlan }) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <div className={styles.actions}>
        <Button
          variant="primary"
          onClick={() => {
            setOpen(value => !value)
            onPlan?.()
          }}
        >
          {label}
        </Button>
        {open ? null : <span className={styles.note}>{COPY.panels.suggestionNote}</span>}
      </div>
      {open ? (
        <div className={styles.suggestion} data-ui-copilot="suggestion">
          <span className={styles.suggestionTitle}>{COPY.panels.suggestionTitle}</span>
          <ol className={styles.steps}>
            {steps.map(step => <li key={step}>{step}</li>)}
          </ol>
          <span className={styles.note}>{COPY.panels.suggestionNote}</span>
        </div>
      ) : null}
    </>
  )
}

/** 规矩：体检表 + 圆点矩阵 + 建议。 */
export function PolicyPanel({ facts, onBack, onSuggest }) {
  const policy = facts.policy
  const reasons = facts.health.state === 'ready' ? facts.health.reasons : []
  const steps = reasons.map(reason => COPY.panels.policy.steps[reason.code]).filter(Boolean)

  return (
    <Frame
      title={COPY.panels.policy.title}
      intro={COPY.panels.policy.intro}
      onBack={onBack}
      disclosure={<Disclosure text={policy.state === 'ready' ? policy.source?.text : undefined} path={policy.state === 'ready' ? policy.source?.path : undefined} />}
    >
      {policy.state === 'ready' ? <DotMatrix roles={policy.roles} rules={policy.rules} /> : null}
      {policy.state === 'ready' ? <p className={styles.intro}>{COPY.panels.policy.counts(policy)}</p> : null}
      <div className={styles.list}>
        <RiskList health={facts.health} />
      </div>
      {steps.length === 0
        ? <p className={styles.intro}>{COPY.panels.policy.clean}</p>
        : (
          <Suggestion
            label={COPY.panels.policy.suggestion}
            steps={steps}
            onPlan={() => {
              // The dead-rule cleanup is not a sentence to interpret: the panel already
              // knows the action, and asking the model to re-read it would be a second
              // chance to get it wrong. The seed is what the card shows as "你说的是".
              if (reasons.some(reason => reason.code === 'never-fires')) {
                onSuggest?.({
                  seed: COPY.panels.policy.deadRuleSeed,
                  intent: { action: 'rbac.remove-dead-rules', tools: [] },
                })
                return
              }
              onSuggest?.(steps[0] ?? '')
            }}
          />
        )}
    </Frame>
  )
}

/** 预算：水位条 + 预测 + 改额度。 */
export function BudgetPanel({ facts, now, onBack, sessionId, onChanged }) {
  const budget = facts.budget
  // Seeded with the live total, not empty: after a write or an undo the box must show
  // what is actually in force, and an empty box with a placeholder is a second number
  // the reader has to reconcile by eye.
  const [draft, setDraft] = useState(() => (budget.state === 'ready' ? String(budget.limit) : ''))
  const [phase, setPhase] = useState({ status: 'idle' })
  /** The total before this write: what the undo button sends back. */
  const [previous, setPrevious] = useState(undefined)
  if (budget.state !== 'ready') {
    return (
      <Frame title={COPY.panels.budget.title} onBack={onBack} disclosure={<Disclosure />}>
        <RiskRow level="warn" title={budget.state === 'timeout' ? COPY.budget.timeout : COPY.budget.unavailable} />
      </Frame>
    )
  }

  const ratio = budgetRatio(budget)
  const tone = ratio >= 0.95 ? 'danger' : ratio >= BUDGET_WARN_RATIO ? 'warn' : 'ok'

  return (
    <Frame
      title={COPY.panels.budget.title}
      intro={COPY.panels.budget.used(budget)}
      onBack={onBack}
      disclosure={<Disclosure />}
    >
      <WaterBar
        ratio={ratio}
        tone={tone}
        left={`已用 ${budget.used}`}
        right={`还剩 ${budget.available}`}
        hint={tone === 'ok' ? undefined : '超过八成会变琥珀色，快见底时变红。'}
      />
      <p className={styles.forecast}>{budgetForecastLine(budget, now)}</p>

      <BudgetEditor
        budget={budget}
        sessionId={sessionId}
        draft={draft}
        setDraft={setDraft}
        phase={phase}
        setPhase={setPhase}
        previous={previous}
        setPrevious={setPrevious}
        onChanged={onChanged}
      />
    </Frame>
  )
}

/**
 * 改额度：输入 → 确认 → 等待 → 结果 → 撤销。
 *
 * The number, the confirmation, and the undo all live in one place because they are
 * one decision; splitting them across screens is how a money change gets clicked
 * without being read.
 */
function BudgetEditor({ budget, sessionId, draft, setDraft, phase, setPhase, previous, setPrevious, onChanged }) {
  const parsed = Number(draft)
  const valid = Number.isSafeInteger(parsed) && parsed >= 0 && draft.trim() !== ''

  /**
   * The total we last agreed with the host on, and whether the next change to it must
   * be followed no matter what is in the box.
   *
   * Two rules, and they disagree on purpose: a number they are *typing* is theirs, so a
   * background refresh must not overwrite it; a number that changed because *we* just
   * wrote it is not theirs, so the box must follow. Without the second rule the box keeps
   * showing 90000 while the ceiling is 50000 again — a screenshot the red team caught.
   */
  const agreed = useRef(budget.limit)
  const follow = useRef(false)

  useEffect(() => {
    if (budget.limit === agreed.current) return
    const before = agreed.current
    agreed.current = budget.limit
    const typed = draft.trim() !== '' && draft.trim() !== String(before)
    if (typed && !follow.current) return
    follow.current = false
    setDraft(String(budget.limit))
  }, [budget.limit, draft, setDraft])

  const run = async (total, undo = false) => {
    setPhase({ status: 'pending' })
    const outcome = await postBudget({ total, sessionId, undo, source: 'plan' })
    setPhase(outcome)
    if (outcome.status === 'applied' || outcome.status === 'unverified') {
      // Whatever the box holds now, the next real total wins.
      follow.current = true
      // The water bar reads from the screen's facts, so a re-read is the refresh.
      onChanged?.()
      // The budget question is answered; stop asking whether they decided.
      clearSensing(['budget'])
    }
  }

  const ask = () => {
    if (!valid) {
      setPhase({ status: 'refused', code: 'total-invalid' })
      return
    }
    if (parsed === budget.limit) {
      // Writing the number that is already in force would only buy a reload.
      setPhase({ status: 'refused', code: 'total-unchanged' })
      return
    }
    setPrevious(budget.limit)
    setPhase({ status: 'confirm', total: parsed })
  }

  if (phase.status === 'confirm') {
    return (
      <BudgetConfirm
        from={budget.limit}
        to={phase.total}
        onConfirm={() => void run(phase.total)}
        onCancel={() => setPhase({ status: 'idle' })}
      />
    )
  }

  return (
    <div className={styles.budgetWrite}>
      <div className={styles.budgetRow}>
        <input
          className={styles.budgetInput}
          value={draft}
          inputMode="numeric"
          placeholder={String(budget.limit)}
          aria-label={COPY.budgetWrite.label}
          onChange={event => setDraft(event.target.value)}
          onKeyDown={event => {
            if (event.key === 'Enter') ask()
          }}
        />
        <Button variant="primary" onClick={ask} disabled={phase.status === 'pending'}>
          {COPY.budgetWrite.label}
        </Button>
      </div>
      <span className={styles.note}>{COPY.budgetWrite.unitHint}</span>
      <BudgetState
        state={phase}
        previous={previous}
        onUndo={total => {
          setPrevious(budget.limit)
          void run(total, true)
        }}
      />
    </div>
  )
}

/** 健康：风险 + 今天被拦下的操作。 */
export function HealthPanel({ facts, onBack }) {
  const audit = facts.audit
  const blocked = audit.state === 'ready' ? audit.items.filter(item => item.outcome === 'blocked') : []

  return (
    <Frame
      title={COPY.panels.health.title}
      intro={COPY.panels.health.intro}
      onBack={onBack}
      disclosure={<Disclosure text={facts.policy.state === 'ready' ? facts.policy.source?.text : undefined} path={facts.policy.state === 'ready' ? facts.policy.source?.path : undefined} />}
    >
      <div className={styles.list}>
        <RiskList health={facts.health} />
      </div>

      <div className={styles.list}>
        <span className={styles.suggestionTitle}>{COPY.panels.health.blockedTitle}</span>
        {blocked.length === 0 ? (
          <p className={styles.intro}>{COPY.panels.health.blockedEmpty}</p>
        ) : (
          <div className={styles.table}>
            <span className={styles.tableHead}>{COPY.panels.audit.columns.time}</span>
            <span className={styles.tableHead}>{COPY.panels.audit.columns.tool}</span>
            <span className={styles.tableHead}>{COPY.panels.audit.columns.outcome}</span>
            <span className={styles.tableHead}>{COPY.panels.audit.columns.actor}</span>
            {blocked.map(item => (
              <BlockedRow key={`${item.at}-${item.tool ?? item.type}`} item={item} />
            ))}
          </div>
        )}
      </div>

      {facts.health.state === 'ready' && facts.health.reasons.length > 0 ? (
        <Suggestion
          label={COPY.panels.health.suggest}
          steps={facts.health.reasons.map(reason => COPY.panels.policy.steps[reason.code]).filter(Boolean)}
        />
      ) : null}
    </Frame>
  )
}

/** One blocked row; separate so the grid above stays legible. */
function BlockedRow({ item }) {
  return (
    <>
      <span className={styles.cell}>{formatClock(item.at)}</span>
      <span className={styles.cell}>{item.tool ?? '—'}</span>
      <span className={`${styles.cell} ${styles.outcome}`} data-outcome={item.outcome}>
        {auditOutcomeWord(item)}
      </span>
      <span className={styles.cell}>{item.actor}</span>
    </>
  )
}

/** 审计：完整流水。 */
export function AuditPanel({ facts, onBack }) {
  const audit = facts.audit
  return (
    <Frame
      title={COPY.panels.audit.title}
      intro={COPY.panels.audit.intro}
      onBack={onBack}
      disclosure={<Disclosure />}
    >
      <div className={styles.actions}>
        <Button onClick={() => window.open('/copilot/dashboard', '_blank', 'noopener')}>
          {COPY.audit.board}
        </Button>
        <span className={styles.note}>给投影用的一整页：水位、被拦排行、规矩变更时间线。</span>
      </div>
      {audit.state === 'ready' ? (
        <div className={styles.table}>
          <span className={styles.tableHead}>{COPY.panels.audit.columns.time}</span>
          <span className={styles.tableHead}>{COPY.panels.audit.columns.tool}</span>
          <span className={styles.tableHead}>{COPY.panels.audit.columns.outcome}</span>
          <span className={styles.tableHead}>{COPY.panels.audit.columns.actor}</span>
          {audit.items.map(item => <BlockedRow key={`${item.at}-${item.tool ?? item.type}`} item={item} />)}
        </div>
      ) : (
        <p className={styles.intro}>{cardLineForAudit(audit)}</p>
      )}
    </Frame>
  )
}

/** Reuse the card wording for the audit panel's empty states. */
function cardLineForAudit(audit) {
  if (audit.state === 'empty') return COPY.audit.empty
  return COPY.audit.unavailable[audit.reason]
}

/** The icon a panel shows next to its title. */
export const PANEL_ICONS = { policy: 'shield', budget: 'coins', health: 'pulse', audit: 'scroll' }

/** Exposed for the cards, so icon and panel never drift. */
export { Icon }
