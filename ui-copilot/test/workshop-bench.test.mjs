/** P1.5：行为基准集 runner 必须 12/12 通过。 */
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'

test('workshop-bench 基准题集全过', () => {
  const root = join(dirname(fileURLToPath(import.meta.url)), '..')
  const run = spawnSync(process.execPath, [join(root, 'scripts', 'workshop-bench.mjs')], { encoding: 'utf8' })
  assert.equal(run.status, 0, run.stdout + run.stderr)
  assert.match(run.stdout, /12\/12 通过/)
})
