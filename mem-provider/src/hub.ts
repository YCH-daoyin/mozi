/**
 * The provider hub, the attach guard, and the migration planner.
 *
 * Three things the factory needs, all of them pure decisions so they can be tested
 * without a running host:
 *
 * - **hub** — providers register themselves; the assembly line asks for one by name;
 * - **canAttach** — a job that requires exactness cannot be given an associative
 *   provider. This is enforced here, not in a form's disabled attribute, because a
 *   disabled button is a suggestion and a refusal is a rule;
 * - **planMigration** — what happens to the memories already in there when the engine
 *   is swapped. The answer is a fact plus a flag, never a silent drop.
 *
 * @module @mozhi/mem-provider/hub
 */

import type { MemoryProvider, MemoryRecord, ProviderManifest } from './index.js'

/** What a job demands of its memory engine. */
export interface MemoryRequirement {
  /** `exact` refuses associative providers outright. */
  readonly precision: 'exact' | 'associative-either'
}

/** The verdict of one attach attempt. */
export type AttachVerdict =
  | { readonly ok: true }
  | { readonly ok: false; readonly code: 'requires-exact-memory' | 'not-registered'; readonly detail: string }

/** A registry of providers by name. One process, many engines. */
export class ProviderHub {
  private readonly providers = new Map<string, MemoryProvider>()

  /** Register one provider; the disposer is safe to call twice. */
  register(provider: MemoryProvider): () => void {
    this.providers.set(provider.manifest.name, provider)
    return () => {
      if (this.providers.get(provider.manifest.name) === provider) {
        this.providers.delete(provider.manifest.name)
      }
    }
  }

  get(name: string): MemoryProvider | undefined {
    return this.providers.get(name)
  }

  list(): ProviderManifest[] {
    return [...this.providers.values()].map(provider => provider.manifest)
  }
}

/**
 * Can this job be given this engine?
 *
 * The asymmetry is deliberate: an exact job may use an associative engine *only* when
 * the engine also declares `durable` (it can be told to keep records exactly), and a
 * job that asks for associative behaviour may use either.
 * @param requirement - what the job demands.
 * @param manifest - what the engine claims.
 * @returns ok, or the refusal code the UI renders.
 */
export function canAttach(requirement: MemoryRequirement, manifest: ProviderManifest | undefined): AttachVerdict {
  if (manifest === undefined) {
    return { ok: false, code: 'not-registered', detail: '这台机器上没有挂这个记忆引擎' }
  }
  if (requirement.precision === 'exact' && manifest.capabilities.associative && !manifest.capabilities.durable) {
    return {
      ok: false,
      code: 'requires-exact-memory',
      detail: `该岗位要求绝对精确，不支持挂载联想记忆（${manifest.name}）`,
    }
  }
  return { ok: true }
}

/** Why a swap loses something. */
export type MigrationLoss =
  /** The old engine held fingerprints; the new one only keeps text. */
  | 'lose-association'
  /** The new engine has to re-derive its state; the first recall will be colder. */
  | 'warm-up-required'
  /** Nothing is portable: the records could not be read out at all. */
  | 'records-unreadable'

/** What a swap would do to what is already there. */
export interface MigrationPlan {
  readonly from: string
  readonly to: string
  readonly total: number
  /** Records that can be carried over as text. */
  readonly portable: readonly MemoryRecord[]
  /** True when something is lost even though the records move. */
  readonly lossy: boolean
  readonly loss: readonly MigrationLoss[]
}

/**
 * Plan a swap between engines.
 *
 * Both shipped providers keep readable text with every record, so the records
 * themselves always move. What does **not** move is the association: a GRU state is a
 * mood, not data, and re-encoding it into another engine is not a migration, it is a
 * new acquaintance. That is what `lossy` reports, and why the UI must ask.
 * @param from - the engine being replaced.
 * @param to - the engine being attached.
 * @param records - everything the old engine holds.
 * @returns the plan, including a loud `lossy` flag.
 */
export function planMigration(
  from: ProviderManifest,
  to: ProviderManifest,
  records: readonly MemoryRecord[],
): MigrationPlan {
  if (from.name === to.name) {
    return { from: from.name, to: to.name, total: records.length, portable: records, lossy: false, loss: [] }
  }
  const loss: MigrationLoss[] = []
  if (from.capabilities.associative && !to.capabilities.associative) loss.push('lose-association')
  if (to.capabilities.associative && !from.capabilities.associative) loss.push('warm-up-required')
  return {
    from: from.name,
    to: to.name,
    total: records.length,
    portable: records,
    lossy: loss.length > 0,
    loss,
  }
}
