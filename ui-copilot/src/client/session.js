/**
 * Where the panel learns which Session it belongs to.
 *
 * A policy write is authorized by the role bound to a Session, so the browser has
 * to name one. There are three sources, listed **in the order we prefer them**:
 *
 * 1. **The slot's standard props** — `sidebar.right.pane.tab` is declared with
 *    `scope: 'session'`, and DSH hands every session-scoped slot body `sessionId`
 *    as a prop (merged into standard props by `@deepseek-ai/dsh-client-ui-session`,
 *    see `SessionStandardProps`). This is the supported interface: it is what the
 *    shell passes its own panels, and it cannot disagree with the Session the tab
 *    was opened in.
 * 2. **The panel's host attribute** — the right Sidebar stamps its root element
 *    with `data-sidebar-right-session`. ⚠️ **Fallback, and a DOM detail rather than
 *    an API.** It exists for an older shell or a panel rendered outside a
 *    session-scoped seat. Everything that depends on that shape is contained in this
 *    file; if DSH renames the attribute, this is the only file to change, and the
 *    `source: 'dom'` on the returned value is how a caller or a log line can tell
 *    the fallback was used.
 * 3. **`?session=` on the URL** — the shell can be opened directly on a Session
 *    before any panel exists.
 *
 * No source means no id. The writer refuses rather than guessing: "whoever is
 * around" is exactly the identity an authorization step must never invent.
 *
 * @module dsh-plugin-ui-copilot/client/session
 */

/** The attribute the right Sidebar stamps on its panel root. */
const HOST_ATTRIBUTE = 'data-sidebar-right-session'

/** Where a resolved id came from, for logs and for "this is the fallback" honesty. */
export const SESSION_SOURCE = {
  slot: 'slot',
  dom: 'dom',
  url: 'url',
  none: 'none',
}

/**
 * Resolve the Session id, preferring the supported interface.
 * @param options.fromSlot - the `sessionId` standard prop, when DSH passed one.
 * @param options.node - an element inside the panel, for the host-attribute fallback.
 * @returns the id (may be undefined) and which source produced it.
 */
export function resolveSession({ fromSlot, node } = {}) {
  if (typeof fromSlot === 'string' && fromSlot !== '') return { id: fromSlot, source: SESSION_SOURCE.slot }

  const host = typeof node?.closest === 'function' ? node.closest(`[${HOST_ATTRIBUTE}]`) : null
  const stamped = host?.getAttribute(HOST_ATTRIBUTE)
  if (typeof stamped === 'string' && stamped !== '') return { id: stamped, source: SESSION_SOURCE.dom }

  try {
    const fromUrl = new URLSearchParams(window.location.search).get('session')
    if (fromUrl !== null && fromUrl !== '') return { id: fromUrl, source: SESSION_SOURCE.url }
  } catch {
    // A browser that refuses URL parsing still gets a working panel, just no writes.
  }
  return { id: undefined, source: SESSION_SOURCE.none }
}
