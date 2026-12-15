/**
 * Two rows of dots: how many roles, how many rules.
 *
 * Caps the drawn dots and says "+n" beyond that, so a 60-rule document stays a
 * shape rather than a wall.
 *
 * @module dsh-plugin-ui-copilot/client/ui/dot-matrix
 */

import styles from './DotMatrix.module.css'

/** How many dots one row may draw before collapsing into a counter. */
const MAX_DOTS = 24

/**
 * Render one labelled row.
 * @param root0 - props.
 * @param root0.label - row label.
 * @param root0.count - how many things.
 * @param root0.variant - `role` draws accent dots, otherwise neutral.
 * @returns the row.
 */
function Row({ label, count, variant }) {
  const drawn = Math.min(count, MAX_DOTS)
  return (
    <div className={styles.row}>
      <span className={styles.label}>{label}</span>
      <span className={styles.dots} aria-label={`${label} ${count}`}>
        {Array.from({ length: drawn }, (_, index) => (
          <span key={index} className={`${styles.dot} ${variant === 'role' ? styles.dotRole : ''}`} />
        ))}
        {count > MAX_DOTS ? <span className={styles.more}>+{count - MAX_DOTS}</span> : null}
      </span>
    </div>
  )
}

/**
 * Render the matrix.
 * @param root0 - props.
 * @param root0.roles - role count.
 * @param root0.rules - rule count.
 * @returns the matrix.
 */
export function DotMatrix({ roles, rules }) {
  return (
    <div className={styles.wrap} data-ui-copilot="dot-matrix">
      <Row label="身份" count={roles} variant="role" />
      <Row label="规矩" count={rules} />
    </div>
  )
}
