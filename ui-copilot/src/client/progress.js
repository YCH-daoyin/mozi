/**
 * How far along this person is — and what that earns them.
 *
 * A copilot that looks the same on day one and day thirty is a copilot that never
 * noticed you. This module is the smallest honest version of that: a write counter
 * and one dismissal flag, in `localStorage`, read on every open.
 *
 * What it is **not**: analytics. No ids, no timings, no event names, nothing that
 * leaves the browser. It exists to answer two questions the UI asks itself —
 * "has this person done this before?" and "did they already say no to the hint?".
 *
 * Everything here fails soft: a private-mode `localStorage` that throws means "first
 * visit", which degrades to the plain four-card screen, never to a broken one.
 *
 * @module dsh-plugin-ui-copilot/client/progress
 */

/** Where the counter lives. */
const STORAGE_KEY = 'ui-copilot.progress'

/** How many successful writes make someone "experienced". */
export const VETERAN_AFTER = 3

/** A fresh browser's state. */
const EMPTY = { writes: 0, firstSeenAt: 0, dismissedRisk: '', veteranDismissed: false }

/** Read one storage value, tolerating a hostile browser. */
function readRaw() {
  try {
    return window.localStorage.getItem(STORAGE_KEY)
  } catch {
    return null
  }
}

/** Write one storage value, tolerating a hostile browser. */
function writeRaw(value) {
  try {
    window.localStorage.setItem(STORAGE_KEY, value)
  } catch {
    // A storage-less browser still gets a working panel, just no memory.
  }
}

/**
 * Read the progress state, repairing anything unreadable.
 * @returns a usable state object.
 */
export function readProgress() {
  const raw = readRaw()
  if (raw === null) return { ...EMPTY, firstSeenAt: Date.now() }
  try {
    const parsed = JSON.parse(raw)
    return {
      writes: Number.isFinite(parsed.writes) && parsed.writes > 0 ? Math.floor(parsed.writes) : 0,
      firstSeenAt: Number.isFinite(parsed.firstSeenAt) ? parsed.firstSeenAt : Date.now(),
      dismissedRisk: typeof parsed.dismissedRisk === 'string' ? parsed.dismissedRisk : '',
      veteranDismissed: parsed.veteranDismissed === true,
    }
  } catch {
    return { ...EMPTY, firstSeenAt: Date.now() }
  }
}

/**
 * Record one successful write.
 *
 * Called after the host said `applied` — not when the button was pressed: a refused
 * or rolled-back write is not experience, and counting it would promote someone on
 * the strength of their failures.
 * @param now - current epoch ms.
 * @returns the new state.
 */
export function recordWrite(now = Date.now()) {
  const current = readProgress()
  const next = { ...current, writes: current.writes + 1, firstSeenAt: current.firstSeenAt || now }
  writeRaw(JSON.stringify(next))
  return next
}

/**
 * Remember that this person said "not now" to one specific risk.
 *
 * Keyed by the risk itself rather than by a boolean: a new hole is a new question,
 * and a dismissal of last week's false positive must not silence it.
 * @param signature - the risk's identity, e.g. `default-allow` or `wildcard-role:admin`.
 * @returns the new state.
 */
export function dismissRisk(signature) {
  const current = readProgress()
  const next = { ...current, dismissedRisk: signature }
  writeRaw(JSON.stringify(next))
  return next
}

/**
 * Remember that this person said "not now" to the veteran hint.
 * @returns the new state.
 */
export function dismissVeteran() {
  const current = readProgress()
  const next = { ...current, veteranDismissed: true }
  writeRaw(JSON.stringify(next))
  return next
}

/**
 * Whether the hint is due: enough writes, and not yet waved off.
 * @param progress - the state.
 * @returns whether to show it.
 */
export function veteranHintDue(progress) {
  return progress.writes >= VETERAN_AFTER && progress.veteranDismissed !== true
}
