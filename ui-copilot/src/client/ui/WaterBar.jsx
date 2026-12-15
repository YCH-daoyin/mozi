/**
 * A horizontal water level.
 *
 * Three states, one bar: indigo while comfortable, amber past the warning ratio,
 * red when the remainder cannot pay one call. The bar is the only place colour is
 * allowed to carry meaning, and it never replaces the numbers next to it.
 *
 * @module dsh-plugin-ui-copilot/client/ui/water-bar
 */

import styles from './WaterBar.module.css'

/**
 * Render the bar.
 * @param root0 - props.
 * @param root0.ratio - used share, 0..1.
 * @param root0.tone - `ok` / `warn` / `danger`.
 * @param root0.left - label on the left (e.g. 已用).
 * @param root0.right - label on the right (e.g. 还剩).
 * @param root0.hint - optional line under the bar.
 * @returns the bar.
 */
export function WaterBar({ ratio, tone = 'ok', left, right, hint }) {
  const width = `${Math.round(Math.min(1, Math.max(0, ratio)) * 100)}%`
  return (
    <div className={styles.wrap} data-ui-copilot="water-bar">
      <div className={styles.track} role="img" aria-label={`${left} ${right}`}>
        <div className={styles.fill} data-tone={tone} style={{ width }} />
      </div>
      <div className={styles.meta}>
        <span>{left}</span>
        <span>{right}</span>
      </div>
      {hint === undefined ? null : <div className={styles.hint}>{hint}</div>}
    </div>
  )
}
