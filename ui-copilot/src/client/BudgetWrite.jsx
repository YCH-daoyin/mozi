/**
 * 改额度的那一小段流程：确认、等待、结果、撤销。
 *
 * 预算写入是这套 UI 里唯一动钱的地方，所以它有三处和别处不同：
 *
 * - **确认是必须的**，而且说清两件事：所有在跑的调用都会受影响、会触发系统重载；
 * - **重载不是瞬间的**，等待期间明说"按最大额度先预扣、事后可对账"；
 * - **成功与"没确认"分开说**（200 / 202），后者也允许撤销。
 *
 * 请求本身复用 `/copilot/budget/apply`——同一条路径、同一套回读校验，界面只是它的镜子。
 *
 * @module dsh-plugin-ui-copilot/client/budget-write
 */

import { COPY } from './copy.js'
import { Button } from './ui/Button.jsx'
import styles from './BudgetWrite.module.css'

/**
 * Send one total to the writer.
 *
 * `undo` and `source` are not cosmetic: they decide whether the audit record reads
 * `budget/undo` or `budget/applied`, and whether it says a hand edit or a screen did it.
 */
export async function postBudget({ total, sessionId, undo = false, source = 'plan' }) {
  let response
  try {
    response = await fetch('/copilot/budget/apply', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ total, sessionId, undo, source }),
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
  if (body.kind === 'unverified') return { status: 'unverified', result: body }
  return {
    status: 'refused',
    code: typeof body.error === 'string' ? body.error : typeof body.code === 'string' ? body.code : 'unknown',
    detail: body.detail,
  }
}

/**
 * The question that has to be answered before money moves.
 * @param root0 - props.
 * @param root0.from - current total, when known.
 * @param root0.to - proposed total.
 * @param root0.onConfirm - proceed.
 * @param root0.onCancel - back out.
 * @returns the confirmation block.
 */
export function BudgetConfirm({ from, to, onConfirm, onCancel }) {
  return (
    <div className={styles.confirm} data-ui-copilot="budget-confirm" role="alertdialog" aria-label={COPY.budgetWrite.confirmTitle}>
      <p className={styles.confirmTitle}>{COPY.budgetWrite.confirmTitle}</p>
      <p className={styles.line}>
        {COPY.budgetWrite.confirmChange(
          from === undefined ? '当前额度' : from,
          to,
        )}
      </p>
      <div className={styles.actions}>
        <Button variant="primary" onClick={onConfirm}>{COPY.budgetWrite.confirm}</Button>
        <Button onClick={onCancel}>{COPY.budgetWrite.cancel}</Button>
      </div>
    </div>
  )
}

/**
 * What happened, in the same vocabulary the policy card uses.
 * @param root0 - props.
 * @param root0.state - `{ status, result?, code?, detail? }`.
 * @param root0.previous - the total before this write, for the undo button.
 * @param root0.onUndo - revert.
 * @returns the state block, or null when there is nothing to report.
 */
export function BudgetState({ state, previous, onUndo }) {
  if (state === undefined || state.status === 'idle') return null

  if (state.status === 'pending') {
    return <p className={styles.pending} data-ui-copilot="budget-pending">{COPY.budgetWrite.pending}</p>
  }

  if (state.status === 'applied') {
    const result = state.result
    return (
      <div className={styles.block} data-ui-copilot="budget-applied">
        <span className={styles.stamp} data-tone="ok">{COPY.budgetWrite.applied}</span>
        <span className={styles.line}>{COPY.budgetWrite.appliedLine(result.preview.previousTotal, result.total)}</span>
        <span className={styles.line}>{COPY.budgetWrite.appliedReload(result.reloadedInMs)}</span>
        {result.willRejectAll === true ? <span className={styles.blast}>{COPY.budgetWrite.appliedBlast}</span> : null}
        {previous === undefined ? null : <Button onClick={() => onUndo(previous)}>{COPY.budgetWrite.undo}</Button>}
      </div>
    )
  }

  if (state.status === 'unverified') {
    const result = state.result
    return (
      <div className={styles.block} data-ui-copilot="budget-unverified">
        <span className={styles.stamp} data-tone="warn">{COPY.budgetWrite.unverified}</span>
        <span className={styles.line}>{COPY.budgetWrite.unverifiedNote}</span>
        <span className={styles.mono}>{result.detail}</span>
        {previous === undefined ? null : <Button onClick={() => onUndo(previous)}>{COPY.budgetWrite.undo}</Button>}
      </div>
    )
  }

  return (
    <div className={styles.block} data-ui-copilot="budget-refused">
      <span className={styles.stamp} data-tone="warn">{COPY.budgetWrite.refused}</span>
      <span className={styles.line}>{COPY.budgetWrite.errors[state.code] ?? COPY.budgetWrite.errors.unknown}</span>
      {state.detail === undefined ? null : <span className={styles.mono}>{state.detail}</span>}
    </div>
  )
}
