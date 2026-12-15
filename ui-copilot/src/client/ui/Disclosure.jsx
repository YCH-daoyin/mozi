/**
 * The "show me the real thing" fold.
 *
 * Read-only by construction: this is a `<pre>`, not an editor. It exists so the
 * guide view never hides the document from someone who wants to check it — the
 * manual gear will grow from here, not be bolted on beside it.
 *
 * @module dsh-plugin-ui-copilot/client/ui/disclosure
 */

import { useState } from 'react'

import { COPY } from '../copy.js'
import styles from './Disclosure.module.css'

/**
 * Render the fold.
 * @param root0 - props.
 * @param root0.text - the document, when one is available.
 * @param root0.path - where it came from, when known.
 * @returns the fold.
 */
export function Disclosure({ text, path }) {
  const [open, setOpen] = useState(false)

  if (text === undefined) {
    return (
      <div className={styles.wrap} data-ui-copilot="disclosure-empty">
        <span className={styles.empty}>{COPY.panels.disclosureEmpty}</span>
      </div>
    )
  }

  return (
    <div className={styles.wrap} data-ui-copilot="disclosure">
      <button type="button" className={styles.toggle} onClick={() => setOpen(value => !value)} aria-expanded={open}>
        {open ? COPY.panels.disclosureClose : COPY.panels.disclosure}
      </button>
      {open ? (
        <>
          {path === undefined ? null : <div className={styles.path}>{path}</div>}
          <pre className={styles.code}>{text}</pre>
        </>
      ) : null}
    </div>
  )
}
