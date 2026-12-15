/**
 * Role → execution posture (sandbox mode + approval policy).
 *
 * The knobs are session-durable state owned by DSH, and the only supported
 * write path is the session event those packages append:
 * `sandbox/mode` (folded by `sandboxMode`) and `approval/policy` (folded by
 * `approvalState`). This module appends exactly those events — the same ones
 * `setSandboxMode()` / `setApprovalPolicy()` append — instead of importing those
 * packages at runtime, so the plugin keeps zero runtime dependency on them.
 * The event shapes are pulled in as types only, which is what keeps `append()`
 * type-checked against the real contract.
 *
 * Reconcile-on-observation: the role is only known when a call arrives (session
 * mapping, or preset binding), so the first call of a session is what moves that
 * session into its posture. The write happens in `tools/pre-execute`, i.e.
 * **before** dispatch, so the very same call already runs under the new mode.
 *
 * Idempotence: an unchanged posture appends nothing, and the mode is compared
 * against the live fold when the policy service is mounted — so a second call,
 * a restart, or another plugin's switch does not produce event spam.
 *
 * @module dsh-plugin-rbac-guard/profile
 */

import type { Agent } from '@deepseek-ai/dsh-agent'
// Type-only: pull the session-event declarations these knobs live in.
import type {} from '@deepseek-ai/dsh-sandbox-policy'
import type {} from '@deepseek-ai/dsh-user-approval'

import type { ApprovalPolicy, RoleProfile, SandboxMode } from './rules.js'

/** What one reconciliation did, for the mount-time/console log. */
export interface ProfileApplication {
  readonly role: string
  readonly sessionId: string
  readonly sandbox: SandboxMode
  readonly approval: ApprovalPolicy
  /** Whether this pass actually wrote the sandbox mode. */
  readonly sandboxChanged: boolean
  /** Whether this pass actually wrote the approval policy. */
  readonly approvalChanged: boolean
}

/** Inputs of {@link createProfileSync}. */
export interface ProfileSyncOptions {
  /** Live role profiles (a getter, so a reloaded document applies to the next call). */
  readonly profiles: () => Readonly<Record<string, RoleProfile>>
  /** Reads the session's current sandbox override; absent when no policy service is mounted. */
  readonly overrideOf: (session: Agent['session']) => SandboxMode | undefined
  /** Called after a posture is written. */
  readonly onApply?: (application: ProfileApplication) => void
}

/** Last posture written per session, used where the live fold cannot be read. */
interface Applied {
  readonly role: string
  readonly profile: RoleProfile
}

/**
 * Build the reconciler.
 * @param options - profile source, fold reader, and application hook.
 * @returns a function that moves one session into its role's posture.
 */
export function createProfileSync(
  options: ProfileSyncOptions,
): (session: Agent['session'], role: string | undefined) => void {
  const applied = new Map<string, Applied>()

  return (session, role) => {
    if (role === undefined) return
    const profile = options.profiles()[role]
    // A role without a profile keeps whatever posture the deployment configured.
    if (profile === undefined) return

    const sessionId = String(session.id)
    const previous = applied.get(sessionId)

    // Prefer the live fold: another plugin (or a previous run) may already have
    // written this mode, and re-appending it would grow the session log for no
    // reason. Without a policy service, fall back to what we applied ourselves.
    const liveSandbox = options.overrideOf(session)
    const sandboxChanged = liveSandbox === undefined
      ? previous?.profile.sandbox !== profile.sandbox
      : liveSandbox !== profile.sandbox
    // No public reader exists for the approval policy, so our own record is the
    // only idempotence signal; a foreign switch is corrected on the next call
    // that changes the role, not by polling the log.
    const approvalChanged = previous === undefined || previous.profile.approval !== profile.approval

    if (!sandboxChanged && !approvalChanged) return

    if (sandboxChanged) session.append('sandbox/mode', { mode: profile.sandbox })
    if (approvalChanged) session.append('approval/policy', { policy: profile.approval })

    applied.set(sessionId, { role, profile })
    options.onApply?.({
      role,
      sessionId,
      sandbox: profile.sandbox,
      approval: profile.approval,
      sandboxChanged,
      approvalChanged,
    })
  }
}
