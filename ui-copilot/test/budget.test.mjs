import assert from 'node:assert/strict'
import { test } from 'node:test'

import { applyTenantTotal } from '../lib/budget.js'

/** A budget service stub with the numbers a test cares about. */
function service({ limit, used = 0, reserved = 0, reservePerCall = 5_000, shardCount = 1 } = {}) {
  const calls = []
  let live = limit
  return {
    active: true,
    singleNode: shardCount === 1,
    reservePerCall,
    calls,
    async snapshot() {
      return {
        limit: live,
        totalLimit: live,
        shardLimit: live,
        used,
        reserved,
        available: live - used - reserved,
        shardCount,
        shardIndex: 0,
      }
    },
    async previewTotal(total) {
      return {
        previousTotal: live,
        previousShardLimit: live,
        totalLimit: total,
        shardLimit: total,
        used,
        reserved,
        available: total - used - reserved,
      }
    },
    async setTotal(total, options) {
      calls.push({ total, options })
      live = total
    },
  }
}

/**
 * Host stub with a deterministic clock.
 *
 * `onEdit` runs when the patch is written, which is exactly when a real reload
 * would replace the service — that ordering is what the poll depends on.
 */
function harness({
  initial, onEdit, entryId = 'tenant-budget', editor = true,
  timeoutMs = 5_000, pollMs = 100, extra = {},
}) {
  let current = initial
  let clock = 0
  const edits = []
  const sleeps = { count: 0 }

  const configEditor = editor === false ? undefined : {
    entries: () => [{ options: { id: 'tenant-budget' }, marker: 'row' }],
    async edit(entry, change) {
      edits.push({ entry, applied: change({ totalLimit: 10_000, mode: 'enforce' }, {}) })
      await onEdit?.()
    },
  }

  return {
    edits,
    sleeps,
    swap: next => { current = next },
    get service() { return current },
    deps: {
      tenantBudget: () => current,
      configEditor: () => configEditor,
      entryId,
      reloadTimeoutMs: timeoutMs,
      pollMs,
      source: 'copilot',
      now: () => clock,
      sleep: async ms => {
        clock += ms
        sleeps.count += 1
      },
      ...extra,
    },
  }
}

test('a reloaded instance with the expected cap is reported as applied', async () => {
  const initial = service({ limit: 10_000 })
  const reloaded = service({ limit: 25_000 })
  const h = harness({ initial, onEdit: () => { h.swap(reloaded) } })

  const outcome = await applyTenantTotal(25_000, h.deps)

  assert.equal(outcome.kind, 'applied')
  assert.equal(outcome.ok, true)
  assert.equal(outcome.expectedShardLimit, 25_000)
  assert.equal(outcome.observedShardLimit, 25_000, 'the reported cap is the one the reload produced')
  assert.equal(outcome.repaired, false)
  assert.equal(outcome.preview.previousTotal, 10_000, 'the preview still describes the before state')
  assert.equal(outcome.reloadedInMs, 0, 'the reload was already visible on the first poll')

  assert.equal(h.edits.length, 1)
  assert.equal(h.edits[0].applied.totalLimit, 25_000, 'only totalLimit is rewritten')
  assert.equal(h.edits[0].applied.mode, 'enforce', 'other fields survive the edit')
  assert.equal(reloaded.calls.length, 0, 'no setTotal when the reload already agrees')
})

test('willRejectAll is recomputed after the reload, not taken from the preview', async () => {
  const initial = service({ limit: 10_000 })
  // Consumption lands while the reload runs: the new cap is above the old one,
  // so a pre-write verdict would have said "safe".
  const reloaded = service({ limit: 25_000, used: 24_800 })
  const h = harness({ initial, onEdit: () => { h.swap(reloaded) } })

  const outcome = await applyTenantTotal(25_000, h.deps)

  assert.equal(outcome.kind, 'applied')
  assert.equal(outcome.preview.available, 25_000, 'the preview, taken before the write, looked healthy')
  assert.equal(outcome.availableAfter, 200)
  assert.equal(outcome.willRejectAll, true, 'the verdict comes from the post-reload snapshot')
  assert.equal(outcome.reservePerCall, 5_000)
})

test('a reload that never lands is unverified, not success', async () => {
  const initial = service({ limit: 10_000 })
  const h = harness({ initial, onEdit: () => {} })

  const outcome = await applyTenantTotal(25_000, h.deps)

  assert.equal(outcome.kind, 'unverified')
  assert.equal(outcome.ok, false)
  assert.equal(outcome.status, 202)
  assert.equal(outcome.code, 'reload-timeout')
  assert.match(outcome.detail, /请手动确认/)
  assert.equal(outcome.expectedShardLimit, 25_000)
  assert.equal(h.edits.length, 1, 'the patch was still written')
  assert.equal(h.sleeps.count, 50, 'polled for the whole 5000 ms budget, then gave up')
})

test('a reloaded instance that disagrees is repaired through setTotal', async () => {
  const initial = service({ limit: 10_000 })
  const stale = service({ limit: 10_000 })
  const h = harness({ initial, onEdit: () => { h.swap(stale) } })

  const outcome = await applyTenantTotal(25_000, h.deps)

  assert.equal(outcome.kind, 'applied')
  assert.equal(outcome.repaired, true)
  assert.equal(outcome.observedShardLimit, 25_000)
  assert.equal(stale.calls.length, 1)
  assert.equal(stale.calls[0].total, 25_000)
  assert.equal(stale.calls[0].options.source, 'copilot')
})

test('a sharded deployment is refused before the patch is touched', async () => {
  const initial = service({ limit: 10_000, shardCount: 3 })
  const h = harness({ initial, onEdit: () => {} })

  const outcome = await applyTenantTotal(25_000, h.deps)

  assert.equal(outcome.kind, 'rejected')
  assert.equal(outcome.status, 422)
  assert.equal(outcome.code, 'budget-sharded-unsupported')
  assert.equal(h.edits.length, 0, 'nothing was written')
})

test('a node without a ledger is refused (no first-time activation)', async () => {
  const initial = { ...service({ limit: 0 }), active: false }
  const h = harness({ initial, onEdit: () => {} })

  const outcome = await applyTenantTotal(25_000, h.deps)

  assert.equal(outcome.code, 'budget-inactive')
  assert.equal(outcome.status, 422)
  assert.match(outcome.detail, /totalLimit=0/)
})

test('without config-editor nothing is written at all', async () => {
  const initial = service({ limit: 10_000 })
  const h = harness({ initial, editor: false, onEdit: () => {} })

  const outcome = await applyTenantTotal(25_000, h.deps)

  assert.equal(outcome.code, 'config-editor-unavailable')
  assert.equal(outcome.status, 503)
  assert.equal(h.edits.length, 0)
})

test('a failing patch write reports the failure and never polls', async () => {
  const initial = service({ limit: 10_000 })
  let current = initial
  const deps = {
    tenantBudget: () => current,
    configEditor: () => ({
      entries: () => [{ options: { id: 'tenant-budget' } }],
      edit: async () => { throw new Error('EPERM: read-only file system') },
    }),
    entryId: 'tenant-budget',
    reloadTimeoutMs: 5_000,
    pollMs: 100,
    source: 'copilot',
    now: () => 0,
    sleep: async () => { throw new Error('must not poll after a failed write') },
  }

  const outcome = await applyTenantTotal(25_000, deps)

  assert.equal(outcome.kind, 'rejected')
  assert.equal(outcome.status, 500)
  assert.equal(outcome.code, 'config-write-failed')
  assert.match(outcome.detail, /read-only/)
})

test('a missing profile entry is reported, not guessed', async () => {
  const h = harness({ initial: service({ limit: 10_000 }), entryId: 'someone-else', onEdit: () => {} })

  const outcome = await applyTenantTotal(25_000, h.deps)

  assert.equal(outcome.code, 'entry-missing')
  assert.equal(outcome.status, 409)
  assert.equal(h.edits.length, 0)
})

test('invalid totals are refused before any service call', async () => {
  const h = harness({ initial: service({ limit: 10_000 }), onEdit: () => {} })
  for (const bad of [-1, 1.5, Number.NaN]) {
    const outcome = await applyTenantTotal(bad, h.deps)
    assert.equal(outcome.kind, 'rejected')
    assert.equal(outcome.code, 'total-invalid')
  }
  assert.equal(h.edits.length, 0)
})

test('a deployment that becomes sharded during the reload is reported as unverified', async () => {
  const initial = service({ limit: 10_000 })
  const sharded = service({ limit: 25_000, shardCount: 3 })
  const h = harness({ initial, onEdit: () => { h.swap(sharded) } })

  const outcome = await applyTenantTotal(25_000, h.deps)

  assert.equal(outcome.kind, 'unverified')
  assert.equal(outcome.code, 'deployment-changed')
  assert.equal(outcome.observedShardLimit, 25_000)
})

test('the replaced expression is recorded once the value is live', async () => {
  const initial = service({ limit: 10_000 })
  const reloaded = service({ limit: 25_000 })
  const annotations = []
  const h = harness({
    initial,
    onEdit: () => { h.swap(reloaded) },
    extra: {
      provenance: {
        read: async () => '!!js Number(process.env.DSH_TENANT_TOKENS ?? 0)',
        annotate: async note => { annotations.push(note); return 'attached' },
      },
      env: () => '10000',
    },
  })

  const outcome = await applyTenantTotal(25_000, h.deps)

  assert.equal(outcome.annotation, 'attached')
  assert.equal(annotations.length, 1)
  assert.equal(annotations[0].total, 25_000)
  assert.equal(annotations[0].original, '!!js Number(process.env.DSH_TENANT_TOKENS ?? 0)')
  assert.equal(annotations[0].envValue, '10000')
})

test('nothing to record means nothing is written', async () => {
  const initial = service({ limit: 10_000 })
  const reloaded = service({ limit: 25_000 })
  let annotated = 0
  const h = harness({
    initial,
    onEdit: () => { h.swap(reloaded) },
    extra: {
      provenance: {
        read: async () => undefined,
        annotate: async () => { annotated += 1; return 'attached' },
      },
    },
  })

  const outcome = await applyTenantTotal(25_000, h.deps)

  assert.equal(outcome.annotation, 'skipped')
  assert.equal(annotated, 0)
})

test('without a provenance hook the change still applies, and says so', async () => {
  const initial = service({ limit: 10_000 })
  const reloaded = service({ limit: 25_000 })
  const h = harness({ initial, onEdit: () => { h.swap(reloaded) } })

  const outcome = await applyTenantTotal(25_000, h.deps)

  assert.equal(outcome.kind, 'applied')
  assert.equal(outcome.annotation, 'unavailable')
})

test('a note is never added when the value was not observed', async () => {
  let annotated = 0
  const h = harness({
    initial: service({ limit: 10_000 }),
    onEdit: () => {},
    timeoutMs: 200,
    extra: {
      provenance: {
        read: async () => '!!js Number(process.env.DSH_TENANT_TOKENS ?? 0)',
        annotate: async () => { annotated += 1; return 'attached' },
      },
    },
  })

  const outcome = await applyTenantTotal(25_000, h.deps)

  assert.equal(outcome.kind, 'unverified')
  assert.equal(annotated, 0, 'the file must not claim a provenance for an unverified value')
})
