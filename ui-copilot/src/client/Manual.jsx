/**
 * Manual gear: the policy document itself, in a real editor.
 *
 * This is the geek mode, and the rules it follows are the ones the geek would
 * demand:
 *
 * - **the file, not a paraphrase.** The box holds the document the guard loaded,
 *   read fresh, character for character.
 * - **no second write path.** Saving sends the text the editor loaded and the text
 *   the user typed; the host reads that as **one** structured change and then runs
 *   the same authorization, concurrency re-check, backup, atomic write, reload
 *   verification and rollback the guide uses. If the edit cannot be read as one
 *   change, it is refused — a bundle of edits would make the impact table, the undo
 *   button and the audit record describe different things.
 * - **the editor never guesses.** A stale document is a refusal, not a merge.
 *
 * @module dsh-plugin-ui-copilot/client/manual
 */

import { useCallback, useEffect, useRef, useState } from 'react'

import { APPLY, APPLY_ERRORS } from './plan-copy.js'
import { COPY, budgetRatio } from './copy.js'
import { budgetChange } from './budget-text.js'
import { BudgetConfirm, BudgetState, postBudget } from './BudgetWrite.jsx'
import { clearSensing } from './sensing.js'
import { resolveSession } from './session.js'
import { Button } from './ui/Button.jsx'
import styles from './Manual.module.css'

/** One text line's height, in px — kept in step with `Manual.module.css`. */
const LINE_HEIGHT = 22

/** Which line a caret sits on (1-based). */
function lineOf(value, caret) {
  let line = 1
  for (let index = 0; index < caret && index < value.length; index += 1) {
    if (value.charCodeAt(index) === 10) line += 1
  }
  return line
}

/** The document as loaded, plus what the last save did. */
const NO_SAVE = { status: 'idle' }

/**
 * Ask the host where the dead rules are.
 *
 * The analysis lives on the server (it is the same one the check-up table uses), so
 * the editor sends what it currently holds and gets line numbers back. Debounced,
 * because a keystroke is not a question.
 */
async function fetchMarks(text) {
  try {
    const response = await fetch('/copilot/policy/analyze', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ text }),
    })
    if (!response.ok) return []
    const body = await response.json()
    return Array.isArray(body.marks) ? body.marks : []
  } catch {
    return []
  }
}

/** Read the policy document. */
async function fetchPolicy() {
  let response
  try {
    response = await fetch('/copilot/policy', { credentials: 'same-origin' })
  } catch {
    return { error: { code: 'load-failed' } }
  }
  let body
  try {
    body = await response.json()
  } catch {
    return { error: { code: 'load-failed' } }
  }
  if (!response.ok || body.ok !== true) return { error: { code: body.error ?? 'load-failed', detail: body.detail } }
  return { facts: body }
}

/** Send one text edit to the writer; the host turns it into a single change. */
async function postEdit({ base, text, session }) {
  let response
  try {
    response = await fetch('/copilot/apply', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        base,
        text,
        sessionId: session.id,
        intent: { source: 'manual' },
      }),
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

/** Send an undo through the same route the card uses (a batch, like any card). */
async function postUndo({ patches, session }) {
  let response
  try {
    response = await fetch('/copilot/apply', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ patches, sessionId: session.id, intent: { source: 'manual', undo: true } }),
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
  if (response.ok && body.kind === 'applied') return { status: 'undone' }
  if (body.kind === 'rolled-back') {
    return { status: 'rolled-back', cause: body.cause, path: body.path, backup: body.backup, restored: body.restored === true }
  }
  return { status: 'refused', code: typeof body.error === 'string' ? body.error : 'unknown', detail: body.detail }
}

/** The result of the last save, in the same vocabulary the card uses. */
function SaveFoot({ save, onUndo, dirty }) {
  if (save.status === 'saving') {
    return <span className={styles.note}>{COPY.manual.saving}</span>
  }
  if (save.status === 'applied') {
    const result = save.result
    return (
      <div className={styles.result} data-ui-copilot="manual-applied">
        <span className={styles.stamp} data-tone="ok">{APPLY.applied}</span>
        <span className={styles.note}>{APPLY.appliedWhere(result)}</span>
        <span className={styles.note}>{APPLY.appliedReload(result)}</span>
        <Button onClick={() => onUndo(result.undo)}>{APPLY.undo}</Button>
      </div>
    )
  }
  if (save.status === 'undone') {
    return (
      <div className={styles.result} data-ui-copilot="manual-undone">
        <span className={styles.stamp} data-tone="muted">{APPLY.undone}</span>
      </div>
    )
  }
  if (save.status === 'conflict') {
    return (
      <div className={styles.result} data-ui-copilot="manual-conflict">
        <span className={styles.stamp} data-tone="warn">{APPLY.conflictTitle}</span>
        <span className={styles.note}>{APPLY.conflictBody}</span>
        {save.detail === undefined ? null : <span className={styles.mono}>{save.detail}</span>}
      </div>
    )
  }
  if (save.status === 'rolled-back') {
    return (
      <div className={styles.result} data-ui-copilot="manual-rolled-back">
        <span className={styles.stamp} data-tone="danger">{APPLY.rolledBackTitle}</span>
        <span className={styles.note}>
          {save.restored ? APPLY.rolledBackBody(save.cause) : APPLY.rolledBackFailed(save.path ?? '策略文件')}
        </span>
        {save.backup === undefined ? null : <span className={styles.mono}>{save.backup}</span>}
      </div>
    )
  }
  if (save.status === 'refused') {
    const text = COPY.manual.editErrors[save.code] ?? APPLY_ERRORS[save.code] ?? APPLY_ERRORS.unknown
    return (
      <div className={styles.result} data-ui-copilot="manual-refused">
        <span className={styles.stamp} data-tone="warn">{APPLY.rejected}</span>
        <span className={styles.note}>{text}</span>
        {save.detail === undefined ? null : <span className={styles.mono}>{save.detail}</span>}
      </div>
    )
  }
  return <span className={styles.note}>{dirty ? COPY.manual.dirty : COPY.manual.unchanged}</span>
}

/**
 * The money, in the corner of the eye.
 *
 * Rules live in the file being edited; the ceiling does not — it lives in the profile
 * config. So this strip is **read-only and says so**: a geek changing who may run bash
 * should still see how much budget is left without leaving the editor, and should not
 * have to wonder whether saving will move that number. It will not.
 *
 * @param root0 - props.
 * @param root0.budget - the `facts.budget` block.
 * @returns the strip.
 */
function WalletStrip({ budget }) {
  if (budget === undefined || budget.state !== 'ready') {
    return (
      <div className={styles.wallet} data-ui-copilot="manual-wallet" data-state="unavailable">
        <span className={styles.walletTitle}>{COPY.manual.wallet.title}</span>
        <span className={styles.note}>{COPY.manual.wallet.other}</span>
      </div>
    )
  }

  const ratio = budgetRatio(budget)
  return (
    <div className={styles.wallet} data-ui-copilot="manual-wallet" data-state="ready">
      <span className={styles.walletTitle}>{COPY.manual.wallet.title}</span>
      <span className={styles.walletTotal} data-ui-copilot="manual-wallet-limit">
        {COPY.manual.wallet.current(budget.limit)}
      </span>
      <span className={styles.walletTrack} aria-hidden="true">
        <span className={styles.walletFill} style={{ width: `${Math.round(ratio * 100)}%` }} />
      </span>
      <span className={styles.note}>
        {COPY.manual.wallet.usage(budget.used, budget.available)} · {COPY.manual.wallet.hint}
      </span>
    </div>
  )
}

/**
 * Render the manual gear.
 * @param root0 - props.
 * @param root0.modeControl - the segmented control element, owned by the caller.
 * @param root0.onBack - return to the guide.
 * @param root0.sessionId - the Session id from the slot's standard props, when DSH passed one.
 * @param root0.onChanged - called after a successful write, so the caller can refresh its facts.
 * @param root0.onWrote - called after a successful write, so the caller counts it.
 * @param root0.budget - the live budget facts, for the undo of a budget edit and for the wallet strip.
 * @returns the panel.
 */
export function Manual({ modeControl, onBack, sessionId, onChanged, onWrote, budget }) {
  const budgetLimit = budget?.state === 'ready' ? budget.limit : undefined
  const [doc, setDoc] = useState({ status: 'loading' })
  const [text, setText] = useState('')
  const [save, setSave] = useState(NO_SAVE)
  /** Caret line and scroll offset, for the gutter and the current-line band. */
  const [caretLine, setCaretLine] = useState(1)
  const [scrollTop, setScrollTop] = useState(0)
  /** Lines whose rule can never fire, as the host reads the current text. */
  const [marks, setMarks] = useState([])
  /** A `totalLimit` edit waiting for its confirmation; see `budgetChange`. */
  const [budgetAsk, setBudgetAsk] = useState(undefined)
  const [budgetState, setBudgetState] = useState({ status: 'idle' })
  const [budgetPrevious, setBudgetPrevious] = useState(undefined)
  const rootRef = useRef(null)

  /**
   * Re-read the document.
   *
   * `keepResult` is what a refresh after a write needs: the new text replaces the
   * editor's contents, but the `✓ 已生效` stamp and its undo button must survive —
   * clearing them would take away the only way to reverse what just happened.
   * @param keepResult - leave the last save outcome on screen.
   */
  const load = useCallback(async (keepResult = false) => {
    setDoc({ status: 'loading' })
    if (!keepResult) setSave(NO_SAVE)
    const result = await fetchPolicy()
    if (result.facts === undefined) {
      setDoc({ status: 'failed', code: result.error.code })
      return
    }
    setDoc({ status: 'ready', path: result.facts.path, base: result.facts.text, bytes: result.facts.bytes })
    setText(result.facts.text)
    setMarks(await fetchMarks(result.facts.text))
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  /**
   * Re-mark after typing, once the typing stops.
   *
   * 350 ms: long enough that a sentence is one question, short enough that the marker
   * is there by the time the eye moves to the gutter.
   */
  useEffect(() => {
    if (doc.status !== 'ready') return undefined
    const timer = setTimeout(() => {
      void fetchMarks(text).then(setMarks)
    }, 350)
    return () => clearTimeout(timer)
  }, [text, doc.status])

  /** Line number → the mark on it, for the gutter. */
  const markAt = new Map(marks.map(mark => [mark.line, mark]))

  const session = () => resolveSession({ fromSlot: sessionId, node: rootRef.current })
  const dirty = doc.status === 'ready' && text !== doc.base
  const lineCount = text.split('\n').length

  /** Keep the gutter's highlight on the line the caret is on. */
  const trackCaret = useCallback(event => {
    const element = event.currentTarget
    setCaretLine(lineOf(element.value, element.selectionStart))
  }, [])

  /**
   * Run one budget write, from the editor.
   *
   * The value goes to the same route the panel uses; this file is not where a budget
   * lives, so the editor is reloaded afterwards and says so.
   */
  const runBudget = useCallback(async (total, undo = false) => {
    setBudgetState({ status: 'pending' })
    // `session()` resolves to `{ id, source }`; the route wants the id, not the wrapper.
    const outcome = await postBudget({ total, sessionId: session().id, undo, source: 'manual' })
    setBudgetState(outcome)
    if (outcome.status === 'applied' || outcome.status === 'unverified') {
      clearSensing(['budget'])
      onChanged?.()
      // The policy file never held this number; re-read it so the editor stops showing
      // an edit that will not be saved where it looks like it will.
      await load(true)
    }
  }, [load, onChanged, sessionId])

  const submit = useCallback(async () => {
    if (doc.status !== 'ready') return
    // A budget number is not a policy change: it goes through the confirmation and the
    // budget writer, and never through the YAML diff.
    const change = budgetChange(doc.base, text)
    if (change.kind === 'mixed') {
      setSave({ status: 'refused', code: 'budget-and-policy' })
      return
    }
    if (change.kind === 'budget') {
      // The rollback target is the *live* total, not whatever the text said: the file
      // may not have contained the key at all.
      setBudgetAsk({ ...change, from: budgetLimit ?? change.from })
      setBudgetState({ status: 'idle' })
      setBudgetPrevious(budgetLimit)
      return
    }
    setSave({ status: 'saving' })
    const outcome = await postEdit({ base: doc.base, text, session: session() })
    setSave(outcome)
    // The document on disk may have changed (by us, or by someone else): re-read so
    // the box and the base stay the same thing, keeping the outcome on screen.
    if (outcome.status === 'applied' || outcome.status === 'undone') {
      await load(true)
      // A hand edit settles the policy question just as a sentence does, and it also
      // resolves an abandoned plan: they did act on the policy, just not that way.
      clearSensing(['policy', 'plan'])
      // A write changes what the first screen may claim (the audit card included).
      onChanged?.()
      onWrote?.()
    }
  }, [doc, text, load, onChanged, onWrote, budgetLimit])

  const undo = useCallback(async (patches) => {
    setSave({ status: 'saving' })
    const outcome = await postUndo({ patches, session: session() })
    setSave(outcome)
    if (outcome.status === 'undone') {
      await load(true)
      clearSensing(['policy', 'plan'])
      onChanged?.()
    }
  }, [load, onChanged])

  return (
    <div ref={rootRef} className={styles.root} data-ui-copilot="manual">
      <header className={styles.header}>
        <div>
          <h2 className={styles.title}>{COPY.manual.title}</h2>
          <p className={styles.body}>{COPY.manual.body}</p>
        </div>
        {modeControl}
      </header>

      {doc.status === 'loading' ? <p className={styles.note}>{COPY.loading}</p> : null}

      {doc.status === 'failed' ? (
        <div className={styles.result} data-ui-copilot="manual-load-failed">
          <span className={styles.stamp} data-tone="warn">{COPY.manual.loadFailed}</span>
          <span className={styles.mono}>{doc.code}</span>
          <Button onClick={() => void load()}>{COPY.manual.reload}</Button>
        </div>
      ) : null}

      {doc.status === 'ready' ? (
        <>
          <div className={styles.meta}>
            <span className={styles.path} data-ui-copilot="manual-path">
              {COPY.manual.path}：{doc.path}
            </span>
            <span className={styles.note}>{COPY.manual.loaded({ bytes: doc.bytes })}</span>
            <Button onClick={() => void load()}>{COPY.manual.reload}</Button>
          </div>

          <WalletStrip budget={budget} />

          {/*
            A thin editor, not a rich one: a gutter, a band on the caret's line, and
            a plain <textarea> on top. No Monaco, no virtual DOM over the document —
            every extra layer here is a layer that can disagree with what is saved.
          */}
          <div className={styles.editorFrame} data-ui-copilot="manual-frame">
            <div className={styles.gutter} aria-hidden="true">
              <div className={styles.gutterInner} style={{ transform: `translateY(${-scrollTop}px)` }}>
                {Array.from({ length: lineCount }, (_, index) => {
                  const mark = markAt.get(index + 1)
                  return (
                    <span
                      key={index}
                      className={styles.lineNo}
                      data-current={index + 1 === caretLine}
                      data-dead={mark === undefined ? undefined : 'true'}
                      title={mark === undefined ? undefined : COPY.manual.deadMark}
                      aria-label={mark === undefined ? undefined : COPY.manual.deadMark}
                      data-ui-copilot-mark={mark === undefined ? undefined : mark.code}
                    >
                      {index + 1}
                    </span>
                  )
                })}
              </div>
            </div>
            <div
              className={styles.band}
              aria-hidden="true"
              style={{ transform: `translateY(${(caretLine - 1) * LINE_HEIGHT - scrollTop}px)` }}
            />
            <textarea
              className={styles.editor}
              value={text}
              spellCheck={false}
              wrap="off"
              onChange={event => { setText(event.target.value); trackCaret(event) }}
              onScroll={event => setScrollTop(event.currentTarget.scrollTop)}
              onClick={trackCaret}
              onKeyUp={trackCaret}
              onSelect={trackCaret}
              aria-label={COPY.manual.title}
              data-ui-copilot="manual-editor"
            />
          </div>

          {marks.length === 0 ? null : (
            <p className={styles.deadNote} data-ui-copilot="manual-dead">
              {COPY.manual.deadRows(marks.map(mark => mark.line))}
            </p>
          )}
          <p className={styles.hint}>{COPY.manual.scopeHint}</p>
          <p className={styles.hint}>{COPY.manual.staleHint}</p>

          {budgetAsk === undefined ? null : (
            <BudgetConfirm
              from={budgetAsk.from}
              to={budgetAsk.to}
              onConfirm={() => { setBudgetAsk(undefined); void runBudget(budgetAsk.to) }}
              onCancel={() => { setBudgetAsk(undefined); setBudgetState({ status: 'idle' }) }}
            />
          )}

          {budgetState.status === 'applied' || budgetState.status === 'unverified' ? (
            <p className={styles.hint}>{COPY.budgetWrite.appliedElsewhere}</p>
          ) : null}
          <BudgetState
            state={budgetState}
            previous={budgetPrevious}
            onUndo={total => { setBudgetPrevious(undefined); void runBudget(total, true) }}
          />

          <footer className={styles.footer}>
            <SaveFoot save={save} onUndo={patches => void undo(patches)} dirty={dirty} />
            <div className={styles.buttons}>
              <Button variant="primary" disabled={!dirty || save.status === 'saving'} onClick={() => void submit()}>
                {COPY.manual.save}
              </Button>
              <Button onClick={onBack}>{COPY.manual.back}</Button>
            </div>
          </footer>
        </>
      ) : null}
    </div>
  )
}
