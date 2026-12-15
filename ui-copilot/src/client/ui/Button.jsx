/**
 * Buttons: one primary action, one quiet escape, one segmented pair.
 *
 * Three shapes, no variants-by-classname: a "primary" that is not the next action
 * is a design bug, so the component offers no way to make one.
 *
 * @module dsh-plugin-ui-copilot/client/ui/button
 */

import styles from './Button.module.css'

/**
 * Render a button.
 * @param root0 - props.
 * @param root0.children - label.
 * @param root0.variant - `primary` (do this next) or `ghost`.
 * @param root0.onClick - click handler.
 * @param root0.disabled - disabled state.
 * @returns the button element.
 */
export function Button({ children, variant = 'ghost', onClick, disabled = false }) {
  return (
    <button
      type="button"
      className={`${styles.base} ${variant === 'primary' ? styles.primary : styles.ghost}`}
      onClick={onClick}
      disabled={disabled}
    >
      {children}
    </button>
  )
}

/**
 * Render a two-or-three way segmented control.
 * @param root0 - props.
 * @param root0.label - accessible group label.
 * @param root0.options - `{ value, label }` pairs.
 * @param root0.value - current value.
 * @param root0.onChange - selection handler.
 * @returns the segmented control.
 */
export function Segmented({ label, options, value, onChange }) {
  return (
    <div className={styles.segment} role="group" aria-label={label}>
      {options.map(option => (
        <button
          key={option.value}
          type="button"
          className={styles.segmentButton}
          data-active={option.value === value}
          aria-pressed={option.value === value}
          onClick={() => onChange(option.value)}
        >
          {option.label}
        </button>
      ))}
    </div>
  )
}
