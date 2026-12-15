/**
 * The one container every panel is built from.
 *
 * A card is a `div` by default and a `button` when it is interactive — not a div
 * with a click handler, because a card you can press must be reachable by keyboard
 * and must announce itself as pressable.
 *
 * @module dsh-plugin-ui-copilot/client/ui/card
 */

import { Icon } from './Icon.jsx'
import styles from './Card.module.css'

/**
 * Render a card.
 * @param root0 - props.
 * @param root0.icon - glyph name, when the card leads with one.
 * @param root0.title - card title.
 * @param root0.subtitle - one-line qualifier under the title.
 * @param root0.line - the substantive sentence (facts rendered as prose).
 * @param root0.note - the small print; only for cards that lead into a write flow.
 * @param root0.tone - \`default\` / \`warn\` / \`danger\`: draws a thin status stripe on the left, never a filled background.
 * @param root0.onClick - makes the card interactive.
 * @param root0.className - layout-only extra class (e.g. spanning two columns).
 * @param root0.rest - everything else (sensing handlers, `aria-*`); spread onto the element.
 * @param root0.children - extra content below the line (e.g. an audit table).
 * @returns the card element.
 */
export function Card({
  icon, title, subtitle, line, note, tone = 'default', onClick, className: extra, children, ...rest
}) {
  const className = [styles.card, onClick === undefined ? '' : styles.interactive, extra ?? ''].filter(Boolean).join(' ')
  const body = (
    <>
      <div className={styles.head}>
        {icon === undefined ? null : <span className={styles.icon}><Icon name={icon} /></span>}
        <span className={styles.titles}>
          <span className={styles.title}>{title}</span>
          <span className={styles.subtitle}>{subtitle}</span>
        </span>
      </div>
      {line === undefined ? null : <div className={styles.line} data-tone={tone}>{line}</div>}
      {children}
      {note === undefined ? null : <div className={styles.note}>{note}</div>}
    </>
  )

  if (onClick === undefined) return <div className={className} data-tone={tone} {...rest}>{body}</div>
  return (
    <button type="button" className={className} data-tone={tone} onClick={onClick} {...rest}>
      {body}
    </button>
  )
}
