/**
 * A status chip.
 *
 * The dot is part of the tag rather than an emoji: colour alone is not an
 * accessible signal, and a dot plus a word survives greyscale.
 *
 * @module dsh-plugin-ui-copilot/client/ui/tag
 */

import styles from './Tag.module.css'

/**
 * Render a tag.
 * @param root0 - props.
 * @param root0.tone - `ok` / `warn` / `danger` / `muted` / `accent`.
 * @param root0.children - the word.
 * @returns the tag element.
 */
export function Tag({ tone = 'muted', children }) {
  return (
    <span className={`${styles.tag} ${styles[tone] ?? styles.muted}`}>
      <span className={styles.dot} />
      {children}
    </span>
  )
}
