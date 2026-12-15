/**
 * The change, as a diff.
 *
 * Reads the structured patches rather than a rendered string: every line knows
 * whether it is added, removed, or context, and added/removed lines carry the rule
 * index. That index is what the impact table points at. A batch (dead-rule cleanup)
 * renders as one block: three removals are still one decision.
 *
 * Deliberately not a generic diff widget: no line numbers, no hunk headers, no
 * wrapping. In a 45%-wide panel, a wrapped diff is unreadable, so long lines scroll
 * horizontally instead.
 *
 * @module dsh-plugin-ui-copilot/client/diff
 */

import { useEffect, useRef } from 'react'

import { COPY } from './copy.js'
import { diffLines } from './plan-copy.js'
import styles from './Diff.module.css'

/** Marker per line kind. */
const MARK = { add: '+', remove: '−', context: ' ' }

/**
 * Render the diff for one patch.
 * @param root0 - props.
 * @param root0.patches - the structured changes, in write order.
 * @param root0.path - where they land (already summarised by the caller).
 * @returns the diff block.
 */
export function Diff({ patches, path, highlight }) {
  const lines = diffLines(patches)
  const hitRef = useRef(null)

  // Scroll only when a highlight is asked for: an automatic scroll on first render
  // would move the panel while the user is still reading the headline.
  useEffect(() => {
    if (highlight === undefined) return
    hitRef.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
  }, [highlight])
  return (
    <div className={styles.wrap} data-ui-copilot="diff">
      <div className={styles.head}>
        <span>{COPY.plan.diffTitle}</span>
        <span className={styles.path}>{path}</span>
      </div>
      <div className={styles.body}>
        {lines.map((line, index) => (
          <div
            key={`${line.kind}-${index}`}
            ref={line.rule !== undefined && line.rule === highlight ? hitRef : undefined}
            className={`${styles.line} ${styles[line.kind]}${line.rule !== undefined && line.rule === highlight ? ` ${styles.hit}` : ''}`}
            data-kind={line.kind}
            data-rule={line.rule}
          >
            <span className={styles.mark}>{MARK[line.kind]}</span>
            <span>{line.text}</span>
          </div>
        ))}
      </div>
    </div>
  )
}
