/**
 * Approval-latency metrics: nearest-rank percentiles and the bounded window.
 */

import assert from 'node:assert/strict'
import { test } from 'node:test'

import { LatencyBuffer, describeLatency, summarizeLatency } from '../lib/metrics.js'

test('summarizes an empty window as undefined', () => {
  assert.equal(summarizeLatency([]), undefined)
})

test('computes nearest-rank percentiles on a known distribution', () => {
  // 1..100 ms: p50=50, p95=95, p99=99 by nearest rank.
  const samples = Array.from({ length: 100 }, (_, index) => index + 1)
  const summary = summarizeLatency(samples)
  assert.deepEqual(
    { count: summary.count, p50: summary.p50, p95: summary.p95, p99: summary.p99, max: summary.max },
    { count: 100, p50: 50, p95: 95, p99: 99, max: 100 },
  )
  assert.equal(Number(summary.mean.toFixed(2)), 50.5)
})

test('ignores input order', () => {
  const ascending = summarizeLatency([1, 2, 3, 4, 5])
  const shuffled = summarizeLatency([3, 1, 5, 2, 4])
  assert.deepEqual(shuffled, ascending)
})

test('handles a single sample and tiny windows', () => {
  assert.deepEqual(summarizeLatency([42]), { count: 1, p50: 42, p95: 42, p99: 42, max: 42, mean: 42 })
  const two = summarizeLatency([10, 20])
  assert.equal(two.p50, 10, 'nearest rank of 2 samples at 0.5 is the first')
  assert.equal(two.p95, 20)
})

test('keeps memory flat in a bounded ring', () => {
  const buffer = new LatencyBuffer(3)
  for (const value of [1, 2, 3, 4, 5]) buffer.add(value)
  assert.deepEqual([...buffer.values()].sort((a, b) => a - b), [3, 4, 5], 'only the newest three survive')
  assert.equal(buffer.summary().count, 3)
})

test('ignores non-finite and negative measurements', () => {
  const buffer = new LatencyBuffer(4)
  buffer.add(Number.NaN)
  buffer.add(-1)
  buffer.add(Number.POSITIVE_INFINITY)
  buffer.add(12)
  assert.deepEqual([...buffer.values()], [12])
})

test('renders one greppable line tail', () => {
  const line = describeLatency({ count: 20, p50: 120, p95: 480, p99: 900, max: 1000, mean: 210.4 })
  assert.equal(line, 'n=20 p50=120ms p95=480ms p99=900ms max=1000ms mean=210ms')
})
