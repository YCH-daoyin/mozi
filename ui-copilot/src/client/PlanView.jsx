/**
 * One utterance in, one reviewable plan out, and — since M6 — one write.
 *
 * Shape of the view: input → (loading) → card / candidates / refusal. A card can
 * now be written, which changes its footer rather than its body: the diff, the
 * impact table and the disclosures stay exactly where they were, because the user
 * is looking at the thing they just changed. The terminal state is a stamp plus an
 * undo button, never a vanished card — a card that disappears takes the evidence
 * with it.
 *
 * Everything the user reads comes from `plan-copy.js`; everything the view decides
 * is layout and state.
 *
 * @module dsh-plugin-ui-copilot/client/plan-view
 */

import { useCallback, useEffect, useRef, useState } from 'react'

import { COPY, roleLabels } from './copy.js'
import { Diff } from './Diff.jsx'
import { Hint } from './Hint.jsx'
import { planHint } from './hints.js'
import {
  APPLY,
  APPLY_ERRORS,
  DECISION_WORD,
  PLAN_ERRORS,
  SHAPE_WORD,
  planHeadline,
  refusalText,
  riskLines,
  ruleLine,
} from './plan-copy.js'
import { resolveSession } from './session.js'
import { canHint, clearSensing, noteChooseAbandoned, notePlanAbandoned, readSense } from './sensing.js'
import { Button } from './ui/Button.jsx'
import styles from './Plan.module.css'

/** Where the view is in its life. */
const IDLE = { status: 'idle' }
const LOADING = { status: 'loading' }

/** No write has been attempted for this card yet. */
const NO_WRITE = { status: 'idle' }

/** Pick one candidate: same intent, chosen index. */
async function fetchChoice(intent, ruleIndex) {
  const response = await fetch('/copilot/plan/choose', {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ intent, ruleIndex }),
  })
  let body
  try {
    body = await response.json()
  } catch {
    return { error: { code: 'model-unavailable', detail: 'unreadable response' } }
  }
  if (!response.ok || body.ok !== true) {
    return { error: { code: body.error ?? 'model-unavailable', detail: body.detail, raw: body.raw } }
  }
  return { plan: body.plan }
}

/**
 * Read one plan from the host.
 *
 * Either a sentence for the model, or a pre-parsed intent — the panel uses the second
 * when it already knows the action (a dead-rule cleanup is not a phrasing problem).
 * @param options.utterance - what the person said, for the model.
 * @param options.intent - a parsed action, planned without the model.
 * @returns the plan, or the failure to say out loud.
 */
async function fetchPlan({ utterance, intent }) {
  const response = await fetch('/copilot/plan', {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(intent === undefined ? { utterance } : { intent }),
  })
  let body
  try {
    body = await response.json()
  } catch {
    return { error: { code: 'model-unavailable', detail: 'unreadable response' } }
  }
  if (!response.ok || body.ok !== true) {
    return { error: { code: body.error ?? 'model-unavailable', detail: body.detail, raw: body.raw } }
  }
  return { plan: body.plan, intent: body.intent }
}

/**
 * Send one patch to the writer.
 *
 * The four outcomes are kept apart on purpose: a conflict means "redo the plan",
 * a rollback means "the file is as it was, try again", a refusal means "you may
 * not", and only `applied` means the policy changed.
 * @param options.patch - the structured change, or the inverse of one.
 * @param options.session - `{ id, source }` from the panel's session adapter.
 * @param options.intent - what to record: the user's words, which gear, and whether
 *   this request undoes a previous one.
 * @returns one of those four shapes.
 */
async function postApply({ patches, session, intent }) {
  let response
  try {
    response = await fetch('/copilot/apply', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ patches, sessionId: session.id, intent }),
    })
  } catch {
    return { status: 'refused', code: 'unknown' }
  }

  let body
  try {
    body = await response.json()
  } catch {
    return { status: 'refused', code: 'unknown' }
  }

  if (response.ok && body.kind === 'applied') return { status: 'applied', result: body }
  if (body.kind === 'conflict') return { status: 'conflict', code: body.code, detail: body.detail }
  if (body.kind === 'rolled-back') {
    return {
      status: 'rolled-back',
      cause: body.cause,
      detail: body.detail,
      path: body.path,
      backup: body.backup,
      restored: body.restored === true,
    }
  }
  return {
    status: 'refused',
    code: typeof body.error === 'string' ? body.error : 'unknown',
    detail: body.detail,
  }
}

/**
 * One row of the impact table.
 *
 * A button, not a span: clicking it highlights the diff line that produced this
 * verdict. That link is the whole reason the patch is structured, so it has to be
 * as reachable by keyboard as it is by mouse.
 */
function ImpactRow({ row, onPick, active }) {
  const description = row.role === undefined
    ? '没有绑定身份的人'
    : roleLabels([{ name: row.role, description: row.roleDescription }])
  return (
    <button
      type="button"
      className={styles.impactRow}
      data-active={active === true}
      data-ui-copilot="impact-row"
      onClick={() => onPick(row.toRule ?? row.fromRule)}
      title={COPY.plan.jumpHint}
    >
      <span className={styles.cell}>{description}</span>
      <span className={styles.cell}>{row.tool}</span>
      <span className={styles.cell}>{SHAPE_WORD[row.shape] ?? row.shape}</span>
      <span className={`${styles.cell} ${styles.change}`}>
        <span className={styles.from}>{DECISION_WORD[row.from]}</span>
        {' → '}
        <span className={styles.to} data-to={row.to}>{DECISION_WORD[row.to]}</span>
      </span>
    </button>
  )
}

/** The footer: what the write is, what it became, or how to try again. */
function WriteFoot({ plan, write, onWrite, onUndo, onRegenerate }) {
  if (write.status === 'writing' || write.status === 'undoing') {
    return (
      <div className={styles.actions} data-ui-copilot="apply-pending">
        <span className={styles.loading}>{write.status === 'writing' ? APPLY.writing : APPLY.undoing}</span>
      </div>
    )
  }

  if (write.status === 'applied') {
    const result = write.result
    return (
      <div className={styles.actions} data-ui-copilot="apply-applied">
        <span className={styles.stamp} data-tone="ok">{APPLY.applied}</span>
        <span className={styles.note}>{APPLY.appliedWhere(result)}</span>
        <span className={styles.note}>{APPLY.appliedReload(result)}</span>
        {result.alsoRemoved === undefined || result.alsoRemoved.length === 0
          ? null
          : <span className={styles.note}>{APPLY.appliedAlso(result.alsoRemoved)}</span>}
        <Button onClick={() => onUndo(result.undo)}>{APPLY.undo}</Button>
      </div>
    )
  }

  if (write.status === 'undone') {
    return (
      <div className={styles.actions} data-ui-copilot="apply-undone">
        <span className={styles.stamp} data-tone="muted">{APPLY.undone}</span>
        <Button variant="primary" onClick={() => onWrite(plan.patches)}>{APPLY.write}</Button>
      </div>
    )
  }

  if (write.status === 'conflict') {
    return (
      <div className={styles.actions} data-ui-copilot="apply-conflict">
        <span className={styles.stamp} data-tone="warn">{APPLY.conflictTitle}</span>
        <span className={styles.note}>{APPLY.conflictBody}</span>
        {write.detail === undefined ? null : <span className={styles.mono}>{write.detail}</span>}
        <Button onClick={onRegenerate}>{APPLY.conflictAction}</Button>
      </div>
    )
  }

  if (write.status === 'rolled-back') {
    return (
      <div className={styles.actions} data-ui-copilot="apply-rolled-back" data-restored={write.restored === true}>
        <span className={styles.stamp} data-tone="danger">{APPLY.rolledBackTitle}</span>
        <span className={styles.note}>
          {write.restored
            ? APPLY.rolledBackBody(write.cause)
            : APPLY.rolledBackFailed(write.path ?? '策略文件')}
        </span>
        {write.backup === undefined ? null : <span className={styles.mono}>{write.backup}</span>}
        {write.restored ? <Button onClick={() => onWrite(plan.patches)}>{APPLY.retry}</Button> : null}
      </div>
    )
  }

  if (write.status === 'refused') {
    return (
      <div className={styles.actions} data-ui-copilot="apply-refused">
        <span className={styles.stamp} data-tone="warn">{APPLY.rejected}</span>
        <span className={styles.note}>{APPLY_ERRORS[write.code] ?? APPLY_ERRORS.unknown}</span>
        {write.detail === undefined ? null : <span className={styles.mono}>{write.detail}</span>}
      </div>
    )
  }

  return (
    <div className={styles.actions} data-ui-copilot="apply-idle">
      <span className={styles.note}>{APPLY.preview}</span>
      <Button variant="primary" onClick={() => onWrite(plan.patches)}>{APPLY.write}</Button>
    </div>
  )
}

/**
 * Where a card lands, as one string.
 *
 * A batch has several paths; the header names the first and counts the rest, which is
 * enough to find the lines and honest about there being more than one place.
 * @param plan - the card.
 * @returns the label.
 */
function pathLabel(plan) {
  const paths = plan.paths ?? []
  if (paths.length === 0) return ''
  if (paths.length === 1) return paths[0]
  return `${paths[0]} 等 ${paths.length} 处`
}

/** The complete card. */
function Card({ plan, utterance, write, onWrite, onUndo, onRegenerate }) {
  const risks = riskLines(plan.risks)
  const [highlight, setHighlight] = useState(undefined)
  return (
    <div data-ui-copilot="plan-card">
      <p className={styles.utterance}>{COPY.plan.fromUtterance(utterance)}</p>
      <h3 className={styles.headline}>{planHeadline(plan)}</h3>

      {risks.length === 0 ? null : (
        <div className={styles.risks}>
          {risks.map(risk => (
            <span key={risk.text} className={styles.risk} data-level={risk.level}>{risk.text}</span>
          ))}
        </div>
      )}

      <Diff patches={plan.patches} path={pathLabel(plan)} highlight={highlight} />

      <div className={styles.section}>
        <span className={styles.sectionTitle}>{COPY.plan.impactTitle}</span>
        {plan.impact.length === 0 ? (
          <span className={styles.note}>{COPY.plan.noImpact(plan.patches.length > 1)}</span>
        ) : (
          <div className={styles.rows} data-ui-copilot="impact">
            <div className={styles.table}>
              <span className={styles.tableHead}>身份</span>
              <span className={styles.tableHead}>工具</span>
              <span className={styles.tableHead}>参数</span>
              <span className={styles.tableHead}>结论</span>
            </div>
            {plan.impact.map(row => (
              <ImpactRow
                key={`${row.role ?? '-'}-${row.tool}-${row.shape}`}
                row={row}
                active={highlight !== undefined && (row.toRule === highlight || row.fromRule === highlight)}
                onPick={rule => setHighlight(rule)}
              />
            ))}
          </div>
        )}
        <span className={styles.note}>{COPY.plan.unchanged(plan.unchanged)}</span>
        <span className={styles.note}>{COPY.plan.probeNote(plan.probe)}{COPY.plan.scopeWarning}</span>
        <span className={styles.meta}>
          {plan.confidence === undefined
            ? COPY.plan.confidenceNone
            : (plan.confidence < 0.6 && plan.impact.length > 0
              ? `${COPY.plan.confidence(plan.confidence)}${COPY.plan.confidenceNote}`
              : COPY.plan.confidence(plan.confidence))}
        </span>
      </div>

      <WriteFoot
        plan={plan}
        write={write}
        onWrite={onWrite}
        onUndo={onUndo}
        onRegenerate={onRegenerate}
      />
    </div>
  )
}

/** Several rules match; the user picks one and the host re-validates it. */
function Candidates({ plan, onPick, pending }) {
  return (
    <div data-ui-copilot="plan-choose">
      <h3 className={styles.headline}>{COPY.plan.chooseTitle}</h3>
      <p className={styles.note}>{COPY.plan.chooseBody}</p>
      <div className={styles.candidates}>
        {plan.candidates.map(candidate => (
          <button
            key={candidate.path}
            type="button"
            className={styles.candidate}
            disabled={pending === true}
            data-ui-copilot="candidate"
            onClick={() => onPick(candidate.index)}
          >
            <span className={styles.candidatePath}>{candidate.path}</span>
            <span className={styles.candidateRule}>{ruleLine(candidate.rule)}</span>
            <span className={styles.candidateDecision}>{DECISION_WORD[candidate.rule.decision]}</span>
          </button>
        ))}
      </div>
      {pending === true ? <p className={styles.loading}>{COPY.plan.choosePending}</p> : null}
    </div>
  )
}

/** Nothing was planned; say why with the facts the user can act on. */
function Refusal({ plan, onRefill }) {
  const text = refusalText(plan)
  return (
    <div className={styles.refusal} data-ui-copilot="plan-refuse">
      <p className={styles.refusalTitle}>{COPY.plan.refusalTitle}：{text.title}</p>
      <p className={styles.note}>{text.body}</p>
      <Button onClick={onRefill}>{COPY.plan.refill}</Button>
      {plan.current === undefined || plan.current.length === 0 ? null : (
        <div className={styles.rules}>
          {plan.current.map(entry => (
            <span key={entry.index}>#{entry.index} {ruleLine(entry.rule)}</span>
          ))}
        </div>
      )}
    </div>
  )
}

/**
 * Render the plan view.
 * @param root0 - props.
 * @param root0.initialUtterance - text to prefill (from a card's suggestion).
 * @param root0.onBack - return to the grid.
 * @param root0.sessionId - the Session this panel is bound to, if the shell said.
 * @param root0.onChanged - called after a successful write, so the caller re-reads its facts.
 * @param root0.onWrote - called after a successful write, so the caller counts it.
 * @returns the view.
 */
export function PlanView({ initialUtterance = '', initialIntent, onBack, sessionId, onChanged, onWrote }) {
  const [text, setText] = useState(initialUtterance)
  const [state, setState] = useState(IDLE)
  const [picking, setPicking] = useState(false)
  const [write, setWrite] = useState(NO_WRITE)
  /** The input is a no-speak zone: a hint while someone is typing is an interruption. */
  const [typing, setTyping] = useState(false)
  /**
   * One thing to say about the last visit, decided when this view opens.
   *
   * Read before the first paint and never re-derived: the feeling being described is
   * "last time", and re-reading it after every keystroke would turn a memory into a
   * running commentary.
   */
  const [hint, setHint] = useState(() => {
    const candidate = planHint({ sense: readSense(), now: Date.now() })
    return candidate !== undefined && canHint(candidate.kind).ok ? candidate : undefined
  })
  const inputRef = useRef(null)
  const rootRef = useRef(null)

  /**
   * Plan from an action the caller already chose.
   *
   * The sentence is still shown ("你说的是：…"), because the person should recognise
   * what they asked for — but it never goes through the model, so the card cannot come
   * back as a refusal because of phrasing.
   */
  const planFromIntent = useCallback(async (intent, utterance) => {
    setState(LOADING)
    setWrite(NO_WRITE)
    const result = await fetchPlan({ intent })
    setState(result.plan === undefined
      ? { status: 'failed', error: result.error, utterance }
      : { status: 'ready', plan: result.plan, utterance, intent: result.intent })
  }, [])

  useEffect(() => {
    if (initialIntent === undefined) return
    void planFromIntent(initialIntent, initialUtterance)
    // Once, on mount: the intent is what this view was opened with.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const submit = useCallback(async (utterance) => {
    const trimmed = utterance.trim()
    if (trimmed === '') return
    setState(LOADING)
    setWrite(NO_WRITE)
    const result = await fetchPlan({ utterance: trimmed })
    setState(result.plan === undefined
      ? { status: 'failed', error: result.error, utterance: trimmed }
      : { status: 'ready', plan: result.plan, utterance: trimmed, intent: result.intent })
  }, [])

  /**
   * Take the pick, then swap the result **in place**.
   *
   * The input and the result wrapper stay mounted: only the inner outcome changes,
   * with a short fade. Remounting the whole view would read as "my choice was lost"
   * even though the data is fine.
   */
  const pick = useCallback(async (ruleIndex) => {
    if (state.status !== 'ready' || state.plan.kind !== 'choose') return
    setPicking(true)
    const result = await fetchChoice(state.intent, ruleIndex)
    setPicking(false)
    setState(result.plan === undefined
      ? { status: 'failed', error: result.error, utterance: state.utterance }
      : { status: 'ready', plan: result.plan, utterance: state.utterance, intent: state.intent })
  }, [state])

  /** Write the card's changes, or their inverse. */
  const runWrite = useCallback(async (patches, undo) => {
    setWrite({ status: undo ? 'undoing' : 'writing' })
    const session = resolveSession({ fromSlot: sessionId, node: rootRef.current })
    const outcome = await postApply({
      patches,
      session,
      // The audit record quotes the sentence that caused the change; an undo quotes
      // the same one, because that is still the change being taken back.
      intent: {
        ...state.status === 'ready' ? { utterance: state.utterance } : {},
        source: 'plan',
        undo,
        // Tells the writer this batch claims to change nothing (dead-rule cleanup).
        ...state.status === 'ready' ? { action: state.plan.action } : {},
      },
    })
    if (outcome.status === 'applied') {
      onChanged?.()
      // The hesitation is resolved: this person just changed the policy. Asking them
      // again next time whether they can't decide would be amnesia, not attention.
      clearSensing(['plan', 'policy'])
      // Only a write that landed counts as experience; a refused or rolled-back one
      // is not something to promote someone for.
      if (!undo) onWrote?.()
    }
    if (undo && outcome.status === 'applied') {
      setWrite({ status: 'undone', result: outcome.result })
      return
    }
    setWrite(outcome)
  }, [sessionId, state, onChanged, onWrote])

  /** A conflict means this card is stale; the only way forward is a fresh plan. */
  /**
   * Leave the plan view, recording what was left undone.
   *
   * A card that was written is not abandoned; a card that was only looked at is, and
   * so is a candidate list nobody picked from. Those two facts are what the next
   * visit's opening line is made of.
   */
  const leave = useCallback(() => {
    if (state.status === 'ready' && write.status !== 'applied') {
      if (state.plan.kind === 'choose') noteChooseAbandoned()
      else if (state.plan.kind === 'card') notePlanAbandoned()
    }
    onBack()
  }, [state, write, onBack])

  const regenerate = useCallback(() => {
    if (state.status !== 'ready') return
    void submit(state.utterance)
  }, [state, submit])

  return (
    <section ref={rootRef} className={styles.root} data-ui-copilot="plan-view">
      {hint === undefined || typing || text !== '' ? null : (
        <Hint hint={hint} onGone={() => setHint(undefined)} />
      )}

      <div className={styles.form}>
        <input
          ref={inputRef}
          className={styles.input}
          value={text}
          placeholder={COPY.plan.placeholder}
          onChange={event => setText(event.target.value)}
          onKeyDown={event => {
            if (event.key === 'Enter') void submit(text)
          }}
          onFocus={() => setTyping(true)}
          onBlur={() => setTyping(false)}
          aria-label={COPY.plan.placeholder}
        />
        <Button variant="primary" onClick={() => void submit(text)}>{COPY.plan.send}</Button>
        <Button onClick={leave}>{COPY.plan.back}</Button>
      </div>

      <div className={styles.examples}>
        {COPY.plan.examples.map(example => (
          <button
            key={example}
            type="button"
            className={styles.example}
            onClick={() => { setText(example); void submit(example) }}
          >
            {example}
          </button>
        ))}
      </div>

      {state.status === 'loading' ? <p className={styles.loading}>{COPY.plan.loading}</p> : null}

      {state.status === 'failed' ? (
        <div className={styles.error}>
          <span>{PLAN_ERRORS[state.error.code] ?? PLAN_ERRORS['model-unavailable']}</span>
          {state.error.raw === undefined ? null : <pre className={styles.raw}>{state.error.raw}</pre>}
          <Button onClick={() => void submit(state.utterance)}>{COPY.plan.retry}</Button>
        </div>
      ) : null}

      {state.status === 'ready' ? (
        <div key={state.plan.kind} className={styles.result} data-ui-copilot="plan-result">
          {state.plan.kind === 'card' ? (
            <Card
              plan={state.plan}
              utterance={state.utterance}
              write={write}
              onWrite={patches => void runWrite(patches, false)}
              onUndo={patches => void runWrite(patches, true)}
              onRegenerate={regenerate}
            />
          ) : null}
          {state.plan.kind === 'choose' ? <Candidates plan={state.plan} onPick={pick} pending={picking} /> : null}
          {state.plan.kind === 'refuse' ? (
            <Refusal
              plan={state.plan}
              onRefill={() => {
                setText(state.utterance)
                inputRef.current?.focus()
                inputRef.current?.select()
              }}
            />
          ) : null}
        </div>
      ) : null}
    </section>
  )
}
