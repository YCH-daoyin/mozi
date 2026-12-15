/**
 * Live policy slot for rbac-guard.
 *
 * A guard runs for the whole life of a process, while its policy file changes
 * whenever someone edits `.dsh/rbac.yaml`. Reloading therefore has to answer two
 * questions the naive "re-read on change" does not:
 *
 * - **What about a half-saved file?** Editors truncate then write, so a reload
 *   can legitimately see invalid YAML or a document missing its `roles` key.
 *   Keep the last accepted policy: availability stays, and access never widens
 *   because a broken file cannot become "no rules".
 * - **What about a deleted file?** Same answer — keep the last accepted policy
 *   and report the failure, rather than failing open.
 *
 * @module dsh-plugin-rbac-guard/reload
 */

import { watch } from 'node:fs'
import { dirname, resolve } from 'node:path'

import type { Context } from '@deepseek-ai/cordis'

import type { LoadedRules, loadRulesFile } from './load.js'
import type { RbacRules } from './rules.js'

/** Read-only view of the active policy plus an explicit reload. */
export interface RuleStore {
  /** Latest accepted document; never undefined. */
  current(): RbacRules
  /** Absolute path the slot is bound to. */
  path(): string
  /** Re-read the file; on any failure keep the previous document and return false. */
  reload(): boolean
}

/**
 * Create the policy slot.
 * @param initial - the document loaded at mount.
 * @param load - loader, injected so the store is testable without a filesystem.
 * @param onError - failure reporter (stderr/logger); called for every rejected reload.
 * @returns the slot.
 */
export function createRuleStore(
  initial: LoadedRules,
  load: typeof loadRulesFile,
  onError: (error: unknown) => void,
): RuleStore {
  let active = initial
  return {
    current: () => active.rules,
    path: () => active.path,
    reload: () => {
      try {
        active = load(active.path)
        return true
      } catch (error) {
        onError(error)
        return false
      }
    },
  }
}

/**
 * Watch the directory holding the policy file and reload it on change.
 *
 * The directory — not the file — is watched, because editors and `git checkout`
 * replace files by rename, which invalidates a file-scoped watcher. Events are
 * debounced so one save produces one reload, and the watcher is non-persistent
 * and disposed with the plugin fiber.
 *
 * @param ctx - plugin context that owns the watcher's lifetime.
 * @param store - policy slot to reload.
 * @param onReload - called after a successful reload, with the file path.
 * @param debounceMs - quiet period after the last event; 100ms by default.
 */
export function watchRulesFile(
  ctx: Context,
  store: RuleStore,
  onReload: (path: string) => void,
  debounceMs = 100,
): void {
  const target = store.path()
  const directory = dirname(target)

  ctx.effect(() => {
    let timer: NodeJS.Timeout | undefined
    let closed = false

    const watcher = watch(directory, { persistent: false }, (_event, filename) => {
      if (closed) return
      // `null` means "something in this directory"; only a matching name counts.
      if (filename !== null && typeof filename === 'string' && resolve(directory, filename) !== target) return
      if (timer !== undefined) clearTimeout(timer)
      timer = setTimeout(() => {
        timer = undefined
        if (closed) return
        if (store.reload()) onReload(target)
      }, debounceMs)
    })

    watcher.on('error', () => {
      // A vanished directory must not crash the guard; the last policy stays.
    })

    return () => {
      closed = true
      if (timer !== undefined) clearTimeout(timer)
      watcher.close()
    }
  })
}
