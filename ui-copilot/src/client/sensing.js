/**
 * 读空气：把"犹豫"当成一种可观察的事实。
 *
 * 这个模块**只在浏览器里活着**：纯内存 + `localStorage`，不联网、不上报、不做标识。
 * 它记的不是"用户是谁"，而是"这一会儿你在这儿停了多久、看了几眼、有没有动手"。
 * 一次清缓存就全没了，这是设计的一部分，不是缺陷。
 *
 * 观察什么，为什么是这三个：
 *
 * - **悬停**（≥3s）：鼠标停住不动，通常是在读、在权衡。三秒是阈值——划过一秒不算。
 * - **看一眼就关**：点开卡片又退出来，且里面一个按钮都没按。这是"没看懂"或"没决定"。
 * - **放弃**：方案卡被退回、候选列表没选就走。这是"我刚才那个被否了"。
 *
 * 一个观察只有在**新鲜**的时候才有意义：七天后还在为一次犹豫开口，就不是默契是跟踪。
 *
 * @module dsh-plugin-ui-copilot/client/sensing
 */

/** Where observations live. */
const SENSE_KEY = 'ui-copilot.sense'

/** Where the politeness bookkeeping lives (shown / silenced). */
const QUIET_KEY = 'ui-copilot.quiet'

/**
 * How long attention has to rest before it counts, per input.
 *
 * The three are not the same length because the gestures are not: a pointer rests
 * because it is easy to rest, a keyboard focus means the person tabbed to this thing
 * and stopped, and a finger pressing a card costs real effort the whole time. A single
 * threshold would either ignore touch or make a mouse glance into a signal.
 */
export const DWELL_MS = { pointer: 3_000, keyboard: 2_000, touch: 1_000 }

/** Observations older than this stop counting. */
export const FRESH_MS = 7 * 24 * 3_600_000

/** A given kind of hint may be shown once a day. */
export const HINT_COOLDOWN_MS = 24 * 3_600_000

/** Dismissed (or ignored) hints stay quiet for a week. */
export const HINT_SILENCE_MS = 7 * 24 * 3_600_000

/** A hint that nobody answers hides itself after this long. Not a refusal. */
export const AUTO_HIDE_MS = 45_000

/** Which surfaces can be watched. */
export const SENSE_KIND = { policy: 'policy', budget: 'budget', health: 'health', audit: 'audit' }

/** A per-card tally. */
const emptyCard = () => ({ opens: 0, quietCloses: 0, dwells: 0, lastAt: 0 })

/** Read one JSON value, tolerating a hostile browser. */
function readJson(key) {
  try {
    const raw = window.localStorage.getItem(key)
    return raw === null ? undefined : JSON.parse(raw)
  } catch {
    return undefined
  }
}

/** Write one JSON value, tolerating a hostile browser. */
function writeJson(key, value) {
  try {
    window.localStorage.setItem(key, JSON.stringify(value))
  } catch {
    // A storage-less browser gets a working panel with no memory of this session.
  }
}

/** A card tally, repaired from anything. */
function cardOf(raw) {
  const card = emptyCard()
  if (typeof raw !== 'object' || raw === null) return card
  return {
    opens: Number.isFinite(raw.opens) && raw.opens > 0 ? Math.floor(raw.opens) : 0,
    quietCloses: Number.isFinite(raw.quietCloses) && raw.quietCloses > 0 ? Math.floor(raw.quietCloses) : 0,
    dwells: Number.isFinite(raw.dwells) && raw.dwells > 0 ? Math.floor(raw.dwells) : 0,
    lastAt: Number.isFinite(raw.lastAt) ? raw.lastAt : 0,
  }
}

/**
 * Read the observations, repaired.
 * @returns per-card tallies plus the two abandonment lists.
 */
export function readSense() {
  const raw = readJson(SENSE_KEY)
  const record = typeof raw === 'object' && raw !== null ? raw : {}
  const cards = {}
  for (const kind of Object.values(SENSE_KIND)) cards[kind] = cardOf(record.cards?.[kind])
  const list = value => (Array.isArray(value) ? value.filter(item => Number.isFinite(item)) : []).slice(-20)
  return { cards, planAbandons: list(record.planAbandons), chooseAbandons: list(record.chooseAbandons) }
}

/** Grow one card's tally. */
function bump(kind, change, now) {
  const sense = readSense()
  const card = sense.cards[kind] ?? emptyCard()
  sense.cards[kind] = { ...card, ...change(card), lastAt: now }
  writeJson(SENSE_KEY, sense)
  return sense
}

/**
 * A card was opened.
 * @param kind - which card.
 * @param now - current epoch ms.
 * @returns the new observations.
 */
export function noteOpen(kind, now = Date.now()) {
  return bump(kind, card => ({ opens: card.opens + 1 }), now)
}

/**
 * A card was closed.
 * @param kind - which card.
 * @param acted - whether anything inside was pressed (a disclosure counts).
 * @param now - current epoch ms.
 * @returns the new observations.
 */
export function noteClose(kind, acted, now = Date.now()) {
  return bump(kind, card => ({ quietCloses: card.quietCloses + (acted ? 0 : 1) }), now)
}

/**
 * Attention rested on a card long enough to count.
 *
 * Pointer, keyboard and touch all land here, because they are the same fact about a
 * person ("this one held me") reached through three different hands. Only the
 * threshold differs — see {@link DWELL_MS}.
 * @param kind - which card.
 * @param ms - how long attention rested.
 * @param source - `pointer` | `keyboard` | `touch`; anything else is read as a pointer.
 * @param now - current epoch ms.
 * @returns the new observations.
 */
export function noteDwell(kind, ms, source = 'pointer', now = Date.now()) {
  const threshold = DWELL_MS[source] ?? DWELL_MS.pointer
  if (!(ms >= threshold)) return readSense()
  return bump(kind, card => ({ dwells: card.dwells + 1 }), now)
}

/**
 * A plan card was put away without being written.
 * @param now - current epoch ms.
 * @returns the new observations.
 */
export function notePlanAbandoned(now = Date.now()) {
  const sense = readSense()
  sense.planAbandons = [...sense.planAbandons, now].slice(-20)
  writeJson(SENSE_KEY, sense)
  return sense
}

/**
 * The candidate list was put away without a pick.
 * @param now - current epoch ms.
 * @returns the new observations.
 */
export function noteChooseAbandoned(now = Date.now()) {
  const sense = readSense()
  sense.chooseAbandons = [...sense.chooseAbandons, now].slice(-20)
  writeJson(SENSE_KEY, sense)
  return sense
}

/**
 * Forget the hesitation around one subject, because it was just resolved.
 *
 * Called after a write lands: someone who has *just changed* the budget is not
 * "still deciding about the budget", and asking them again the next time they open
 * the panel would be amnesia, not attentiveness. The quiet bookkeeping is left alone —
 * "we spoke recently" is still true; only the evidence of hesitation is stale.
 * @param kinds - which subjects are resolved: `policy`, `budget`, `plan`.
 * @param now - current epoch ms.
 * @returns the new observations.
 */
export function clearSensing(kinds, now = Date.now()) {
  const sense = readSense()
  for (const kind of kinds) if (sense.cards[kind] !== undefined) sense.cards[kind] = emptyCard()
  // A finished write also resolves an abandoned plan: that card is no longer "the one
  // you walked away from".
  if (kinds.includes('plan')) {
    sense.planAbandons = []
    sense.chooseAbandons = []
  }
  writeJson(SENSE_KEY, sense)
  return { ...sense, at: now }
}

/** Read the politeness bookkeeping, repaired. */
export function readQuiet() {
  const raw = readJson(QUIET_KEY)
  const record = typeof raw === 'object' && raw !== null ? raw : {}
  const pick = value => (typeof value === 'object' && value !== null ? value : {})
  return { shown: pick(record.shown), silentUntil: pick(record.silentUntil) }
}

/**
 * Whether one kind of hint may speak right now.
 * @param kind - the hint's kind.
 * @param now - current epoch ms.
 * @returns whether it may speak, and why not when it may not.
 */
export function canHint(kind, now = Date.now()) {
  const quiet = readQuiet()
  const silentUntil = quiet.silentUntil[kind]
  if (Number.isFinite(silentUntil) && silentUntil > now) return { ok: false, reason: 'silenced' }
  const shown = quiet.shown[kind]
  if (Number.isFinite(shown) && now - shown < HINT_COOLDOWN_MS) return { ok: false, reason: 'recent' }
  return { ok: true }
}

/**
 * Record that a hint was shown.
 *
 * Recorded on the way in, not on the way out: a hint that was seen and then ignored
 * must still start its cooldown, or the next render would show it again.
 * @param kind - the hint's kind.
 * @param now - current epoch ms.
 */
export function markShown(kind, now = Date.now()) {
  const quiet = readQuiet()
  quiet.shown[kind] = now
  writeJson(QUIET_KEY, quiet)
}

/**
 * Put one kind of hint away for a week — only ever because someone said so.
 * @param kind - the hint's kind.
 * @param now - current epoch ms.
 */
export function silence(kind, now = Date.now()) {
  const quiet = readQuiet()
  quiet.silentUntil[kind] = now + HINT_SILENCE_MS
  writeJson(QUIET_KEY, quiet)
}

/**
 * How a hint ended, and what that means for the next one.
 *
 * Three endings, three meanings — this is the one place that decides, so the screen
 * cannot quietly conflate them:
 *
 * - **`explicit`** (the ×): the person said no. A week of silence for that subject.
 * - **`timeout`**: nobody answered. The daily cooldown already applies; silence would
 *   punish a slow reader for reading slowly.
 * - **`unmount`**: the screen moved on (a card opened, a tab switched). Not an answer
 *   at all — not even the cooldown is reset here, because the offer is still open.
 *
 * @param kind - the hint's kind.
 * @param cause - how it ended.
 * @param now - current epoch ms.
 * @returns what was recorded: `'silenced'` or `'nothing'`.
 */
export function closeHint(kind, cause, now = Date.now()) {
  if (cause !== 'explicit') return 'nothing'
  silence(kind, now)
  return 'silenced'
}
