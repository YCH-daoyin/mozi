/**
 * The counter: the first thing a boss meets.
 *
 * It hangs inside the host's blank-session hero (`conversation.hero.frame`, an `hoc`
 * slot) instead of replacing it — we wrap the host's content, we do not own the chat
 * surface. That is why this component always renders `children`: the host's home is
 * still the home, we are a counter standing in it.
 *
 * What the counter knows comes from `/copilot/shopfront`: an address, a manner, the
 * pending threads, and nothing else. **The server never sends a sentence** — every
 * word below is assembled in `copy.js`, same split as the rest of the panel.
 *
 * @module dsh-plugin-ui-copilot/client/counter
 */

import { useEffect, useState } from 'react'

import { COPY } from './copy.js'
import { readHandle } from './who.js'
import styles from './Counter.module.css'

/** Which room a counter entry leads to. `null` means "the shop floor". */
const ENTRY_TARGETS = {
  shop: { section: 'store', room: 'quality' },
  ledger: { section: 'factory', room: 'finance' },
  factory: { section: 'factory', room: 'assembly' },
}

/**
 * Ask the shopfront who this is, and what is still open.
 * @returns the facts, or undefined while unknown.
 */
function useShopfront() {
  const [facts, setFacts] = useState(undefined)
  useEffect(() => {
    let alive = true
    const handle = readHandle()
    fetch(`/copilot/shopfront?user=${encodeURIComponent(handle)}`, { credentials: 'same-origin' })
      .then(response => (response.ok ? response.json() : undefined))
      .then(body => { if (alive && body?.ok === true) setFacts(body) })
      .catch(() => { /* a silent counter is better than a broken home */ })
    return () => { alive = false }
  }, [])
  return facts
}

/** Tell the panel (if open) to walk to a room, and remember it for next time. */
function goTo(entry) {
  const target = ENTRY_TARGETS[entry]
  try {
    window.localStorage.setItem('ui-copilot.place', JSON.stringify(target))
  } catch {
    // no memory, still walks
  }
  window.dispatchEvent(new CustomEvent('ui-copilot:go', { detail: target }))
}

/**
 * The counter itself.
 *
 * @param root0 - props.
 * @param root0.onOpenPanel - opens the Copilot tab (the counter cannot open tabs itself).
 * @returns the counter block.
 */
export function Counter({ onOpenPanel }) {
  const facts = useShopfront()
  const address = facts?.address
  const visits = facts?.visits ?? 0
  /**
   * Arrival is not initiative.
   *
   * On the counter he may always name the thread he owes — the boss walked in, and
   * "you asked me to watch this" is the reason to walk in. The `speak` verdict from
   * `initiative.ts` governs *unsolicited* nudges later in the session, not this line;
   * what it does contribute here is `stale`, so an overdue thread is admitted instead
   * of repeated as if nothing happened.
   */
  const stale = facts?.speak?.stale === true
  const thread = facts?.pendingThreads?.[0]?.what

  const hello = address !== undefined
    ? COPY.shopkeeper.known(address)
    : visits > 0 ? COPY.shopkeeper.visited(visits) : COPY.shopkeeper.first

  return (
    <section className={styles.counter} data-ui-copilot="counter" aria-label={COPY.shopkeeper.name}>
      <div className={styles.rule} aria-hidden="true" />
      <p className={styles.hello} data-ui-copilot="counter-hello">{hello}</p>
      {thread === undefined ? null : (
        <p className={styles.thread}>
          {stale ? COPY.shopkeeper.threadStale(thread) : COPY.shopkeeper.thread(thread)}
        </p>
      )}
      <p className={styles.ask}>{COPY.shopkeeper.ask}</p>

      <div className={styles.entries}>
        {['shop', 'ledger', 'factory'].map(entry => (
          <button
            key={entry}
            type="button"
            className={styles.entry}
            data-ui-copilot={`counter-${entry}`}
            onClick={() => { goTo(entry); onOpenPanel?.() }}
          >
            {COPY.shopkeeper.entries[entry]}
          </button>
        ))}
      </div>

      <p className={styles.foot}>
        {COPY.shopkeeper.humble}
        <span className={styles.dot} aria-hidden="true">·</span>
        {facts === undefined ? COPY.shopkeeper.memoryOff : COPY.shopkeeper.memoryOn}
      </p>
    </section>
  )
}
