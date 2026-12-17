/** 2026-12-15 16:40：鲁班源码施工手（patch 备份唯一匹配、run 白名单）。 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { runAllowed } from '../lib/workshop-code.js'

test('workshop_run：白名单外拒绝；bench 通过', () => {
  assert.throws(() => runAllowed('rm'), /只允许/)
  const bench = runAllowed('bench')
  assert.equal(bench.ok, true, bench.out)
  assert.match(bench.out, /12\/12 通过/)
})

/**
 * 2026-12-17（老板选 A：给鲁班一双能伸进 DSH 的手）：
 * 写手能落 DSH 的 packages/self 与 packages/context/self-context、能新建文件；
 * 别处仍拒；dsh-test 只跑那两处的测试。
 */
test('DSH 的手：认得 DSH_ROOT；新建文件只许落在两个白名单根；别处仍拒', async () => {
  const { mkdtemp, mkdir, writeFile, readFile, rm } = await import('node:fs/promises')
  const { tmpdir } = await import('node:os')
  const { join } = await import('node:path')
  const { dshRoot, dshWriteRoots, patchSource } = await import('../lib/workshop-code.js')
  const dsh = await mkdtemp(join(tmpdir(), 'dsh-root-'))
  const home = await mkdtemp(join(tmpdir(), 'dsh-home-'))
  const oldDsh = process.env.DSH_ROOT
  const oldHome = process.env.HOME
  process.env.DSH_ROOT = dsh
  process.env.HOME = home
  try {
    await writeFile(join(dsh, 'pnpm-workspace.yaml'), 'packages:\n  - packages/*/*\n', 'utf8')
    await mkdir(join(dsh, 'packages', 'self'), { recursive: true })
    await mkdir(join(dsh, 'packages', 'core', 'agent', 'src'), { recursive: true })
    assert.equal(dshRoot(), dsh)
    assert.ok(dshWriteRoots().includes(join(dsh, 'packages', 'self')))
    assert.ok(dshWriteRoots().includes(join(dsh, 'packages', 'context', 'self-context')))

    /** 新建文件（oldText 空串）：父目录自动建。 */
    const made = await patchSource('packages/self/self/package.json', '', '{"name":"@deepseek-ai/dsh-self"}\n')
    assert.equal(made.path, 'dsh:packages/self/self/package.json')
    assert.match(await readFile(join(dsh, 'packages', 'self', 'self', 'package.json'), 'utf8'), /dsh-self/)
    /** 已存在不许当新文件再建（免得整文件覆盖）。 */
    await assert.rejects(() => patchSource('packages/self/self/package.json', '', '{}'), /已经存在/)
    /** 改已存在文件（oldText 唯一匹配）+ 备份落在 workshop/backup/src 下。 */
    const patched = await patchSource('packages/self/self/package.json', 'dsh-self', 'dsh-self2')
    assert.match(patched.backup ?? '', /workshop\/backup\/src\//)
    assert.match(await readFile(join(dsh, 'packages', 'self', 'self', 'package.json'), 'utf8'), /dsh-self2/)
    /** 别的 DSH 包（core）不在白名单：拒。 */
    await assert.rejects(() => patchSource('packages/core/agent/src/x.ts', '', 'x'), /只能改/)
    await assert.rejects(() => patchSource('packages/core/agent/src/x.ts', 'a', 'b'), /只能改/)
  } finally {
    if (oldDsh === undefined) delete process.env.DSH_ROOT; else process.env.DSH_ROOT = oldDsh
    process.env.HOME = oldHome
    await rm(dsh, { recursive: true, force: true })
    await rm(home, { recursive: true, force: true })
  }
})

test('DSH 的手：dsh-test 只许那两个根的路径；没 DSH 工作树就拒', async () => {
  const { runAllowed } = await import('../lib/workshop-code.js')
  assert.throws(() => runAllowed('dsh-test', ''), /dsh-test 要一个|找不到/)
  assert.throws(() => runAllowed('dsh-test', 'packages/core/agent/tests/x.spec.ts'), /只许跑|找不到/)
  assert.throws(() => runAllowed('dsh-test', 'packages/self/../core/x.ts'), /dsh-test 要一个|只许跑|找不到/)
})

test('DSH 的手：dsh-check 只许那两个包目录（类型检查）', async () => {
  const { runAllowed } = await import('../lib/workshop-code.js')
  assert.throws(() => runAllowed('dsh-check', 'packages/core/agent'), /只许查|找不到/)
  assert.throws(() => runAllowed('dsh-check', ''), /dsh-check 要一个|找不到/)
})
