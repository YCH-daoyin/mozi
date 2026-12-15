/**
 * Who may write a policy change.
 *
 * P0 is read-only, so authenticating the browser (are you logged in?) was
 * enough. P1 writes files, and that needs a second, independent question:
 * **is this Session's role allowed to change the policy?**
 *
 * The answer must come from `rbac-guard` — the component that actually decides
 * tool calls. Re-deriving the role here would create a second implementation
 * that can drift, and a drifted answer is an authorization bypass.
 *
 * @module dsh-plugin-ui-copilot/authz
 */

/** The subset of `ctx.rbacGuard` this module needs. */
export interface RoleLookup {
  roleOfSession(sessionId: string): string | undefined
}

/** What the caller gets back. */
export type WriteAuth =
  | { readonly ok: true; readonly role: string }
  | { readonly ok: false; readonly status: number; readonly code: string; readonly detail: string }

/** Roles allowed to write. Defaults to `['admin']`; configurable per deployment. */
export interface WritePolicy {
  readonly writeRoles: readonly string[]
}

/**
 * Decide whether one Session may apply a policy change.
 *
 * Fail-closed on every unknown: no session id, no lookup service, no role, or a
 * role outside the allowlist all refuse. **Never** assume a default role — an
 * anonymous session with a guessed `admin` is the worst possible outcome.
 *
 * @param lookup - `rbac-guard`'s read-only face, when mounted.
 * @param policy - allowed writer roles.
 * @param sessionId - the Session that issued the request, from the client.
 * @returns the role on success, or a status/code pair the HTTP layer can send.
 */
export function authorizeWriter(
  lookup: RoleLookup | undefined,
  policy: WritePolicy,
  sessionId: string | undefined,
): WriteAuth {
  if (lookup === undefined) {
    return { ok: false, status: 503, code: 'role-unavailable', detail: 'rbac-guard is not mounted; cannot prove the caller may write' }
  }
  if (sessionId === undefined || sessionId === '') {
    return { ok: false, status: 403, code: 'session-required', detail: 'a session id is required to authorize a policy write' }
  }

  const role = lookup.roleOfSession(sessionId)
  if (role === undefined) {
    return { ok: false, status: 403, code: 'role-unknown', detail: `no role is bound to session ${sessionId}` }
  }
  if (!policy.writeRoles.includes(role)) {
    return {
      ok: false,
      status: 403,
      code: 'role-forbidden',
      detail: `role "${role}" may not change policy (allowed: ${policy.writeRoles.join(', ') || 'none'})`,
    }
  }
  return { ok: true, role }
}
