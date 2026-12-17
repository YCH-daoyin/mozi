/**
 * 自改后自动跑卷子（2026-12-17）：revision 变了才跑；第一次只记数；账本可读；结果进账本。
 */
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { maybeRunSelfBench, readBenchLog, shouldRunBench } from '../lib/self-auto-bench.js'

test('自动卷子：第一次见只记数不跑；revision 变了才跑', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'self-bench-auto-'))
  const file = join(dir, 'self-bench-runs.json')
  try {
    assert.equal(shouldRunBench(undefined, 3), false, '第一次没有上一次 → 不跑')
    assert.equal(shouldRunBench(3, 3), false, '没变 → 不跑')
    assert.equal(shouldRunBench(3, 4), true, '变了 → 跑')
    let calls = 0
    const runner = async (revision) => { calls += 1; return { at: 1, revision, heuristics: 1, passed: 21, total: 21 } }
    assert.equal(await maybeRunSelfBench(3, 1, { file, runner }), undefined, '第一次：只记数')
    assert.equal(calls, 0)
    assert.equal((await readBenchLog(file)).lastSeenRevision, 3)
    assert.equal(await maybeRunSelfBench(3, 1, { file, runner }), undefined, '同 revision：不跑')
    assert.equal(calls, 0)
    const run = await maybeRunSelfBench(4, 2, { file, runner })
    assert.ok(run !== undefined && run.passed === 21 && run.revision === 4)
    assert.equal(calls, 1)
    const log = await readBenchLog(file)
    assert.equal(log.lastSeenRevision, 4)
    assert.equal(log.runs.length, 1)
    assert.equal(log.runs[0].total, 21)
    /** 失败也不炸：记 fail、把 lastSeen 推过去（不每分钟重试） */
    const bad = await maybeRunSelfBench(5, 2, { file, runner: async () => { throw new Error('boom') } })
    assert.equal(bad, undefined)
    assert.equal((await readBenchLog(file)).lastSeenRevision, 5)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('自动卷子：账本坏了当空（不炸）', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'self-bench-auto-'))
  try {
    const file = join(dir, 'bad.json')
    await import('node:fs/promises').then(m => m.writeFile(file, '{oops', 'utf8'))
    assert.deepEqual((await readBenchLog(file)).runs, [])
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
