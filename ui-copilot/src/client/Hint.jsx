/**
 * 一句话，轻轻的：看过犹豫之后递上来的那句搭手。
 *
 * 三件事由这个组件统一负责，因为它们是同一件事的三面：
 *
 * - **记账**：挂上就算"说过了"，一天之内不再说第二次。用 `useRef` 做生命周期标记，
 *   React 开发模式的挂载→卸载→再挂载只会记一次（ref 在 effect 重跑之间是活的）。
 * - **三种结束，三种含义**（判定写在 `sensing.closeHint`，这里只报事实）：
 *   点 × 是拒绝（静默七天）；超时自动收起不是拒绝（只受当天不再重复的约束）；
 *   组件被卸载（换卡片、换标签）根本不是回答——不记、不罚。
 *   所以这里不再拿"显示多久"去猜用户的意思：读得慢不该被静默七天。
 * - **一定给一个"不用"**：关掉是权利，不是逃跑。
 *
 * @module dsh-plugin-ui-copilot/client/hint
 */

import { useEffect, useRef } from 'react'

import { AUTO_HIDE_MS, closeHint, markShown } from './sensing.js'
import { Button } from './ui/Button.jsx'
import styles from './Hint.module.css'

/**
 * Render one quiet hint.
 * @param root0 - props.
 * @param root0.hint - what to say: `kind`, `title`, `body`, `dismiss`, optional `action`/`actionLabel`.
 * @param root0.onAct - pressing the action; the hint stops being "unanswered".
 * @param root0.onGone - the hint should disappear (dismissed, acted on, or ignored).
 * @returns the hint element.
 */
export function Hint({ hint, onAct, onGone }) {
  /** Booked once per instance; a re-run of the effect must not refresh the cooldown. */
  const booked = useRef(false)

  useEffect(() => {
    if (!booked.current) {
      markShown(hint.kind)
      booked.current = true
    }
    // Unmount is not an answer. This is the whole point of the split: a screen change
    // used to look exactly like a refusal.
    return () => closeHint(hint.kind, 'unmount')
  }, [hint.kind])

  useEffect(() => {
    const timer = setTimeout(() => {
      // Nobody answered. Hide it, keep the day's cooldown, do not silence the subject:
      // a person reading slowly has not said no.
      closeHint(hint.kind, 'timeout')
      onGone?.()
    }, AUTO_HIDE_MS)
    return () => clearTimeout(timer)
  }, [hint.kind, onGone])

  return (
    <div className={styles.hint} data-ui-copilot="hint" data-kind={hint.kind}>
      <div className={styles.text}>
        <span className={styles.title}>{hint.title}</span>
        <span className={styles.body}>{hint.body}</span>
      </div>
      <div className={styles.actions}>
        {hint.action === undefined || onAct === undefined ? null : (
          <Button
            onClick={() => onAct(hint)}
          >
            {hint.actionLabel}
          </Button>
        )}
        <button
          type="button"
          className={styles.close}
          aria-label={hint.dismiss}
          title={hint.dismiss}
          onClick={() => {
            closeHint(hint.kind, 'explicit')
            onGone?.()
          }}
        >
          ×
        </button>
      </div>
    </div>
  )
}
