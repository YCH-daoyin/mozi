/**
 * Approval-latency metrics.
 *
 * Approval wait time is the one number that tells an operator whether the guard
 * is protecting them or stalling them: a rising p95 means humans (or the answerer
 * chain) are becoming the bottleneck. A bounded ring keeps memory flat while the
 * percentiles stay representative of recent behaviour.
 *
 * @module dsh-plugin-rbac-guard/metrics
 */

/** Percentile summary of one latency window, in milliseconds. */
export interface LatencySummary {
  readonly count: number
  readonly p50: number
  readonly p95: number
  readonly p99: number
  readonly max: number
  readonly mean: number
}

/**
 * Nearest-rank percentile over an ascending array.
 *
 * Chosen over interpolation because an operator reads "95% of approvals finished
 * within X ms" and a real observed value is easier to defend in an audit than an
 * interpolated one.
 *
 * @param sorted - ascending samples.
 * @param q - quantile in (0, 1].
 * @returns the sample at the nearest rank.
 */
function percentileOf(sorted: readonly number[], q: number): number {
  if (sorted.length === 0) return 0
  const rank = Math.ceil(q * sorted.length)
  const index = Math.min(sorted.length - 1, Math.max(0, rank - 1))
  return sorted[index] ?? 0
}

/**
 * Summarize one latency window.
 * @param samples - measured durations in milliseconds (any order).
 * @returns the summary, or undefined when nothing was measured.
 */
export function summarizeLatency(samples: readonly number[]): LatencySummary | undefined {
  if (samples.length === 0) return undefined
  const sorted = [...samples].sort((left, right) => left - right)
  const total = sorted.reduce((sum, value) => sum + value, 0)
  return {
    count: sorted.length,
    p50: percentileOf(sorted, 0.5),
    p95: percentileOf(sorted, 0.95),
    p99: percentileOf(sorted, 0.99),
    max: sorted[sorted.length - 1] ?? 0,
    mean: total / sorted.length,
  }
}

/** Fixed-capacity ring of recent measurements. */
export class LatencyBuffer {
  private readonly capacity: number
  private readonly samples: number[] = []
  private cursor = 0

  constructor(capacity = 512) {
    this.capacity = Math.max(1, Math.floor(capacity))
  }

  /**
   * Record one measurement.
   * @param valueMs - duration in milliseconds; non-finite values are ignored.
   */
  add(valueMs: number): void {
    if (!Number.isFinite(valueMs) || valueMs < 0) return
    if (this.samples.length < this.capacity) {
      this.samples.push(valueMs)
      return
    }
    this.samples[this.cursor] = valueMs
    this.cursor = (this.cursor + 1) % this.capacity
  }

  /** Current measurements, unordered. */
  values(): readonly number[] {
    return this.samples
  }

  /** Percentile summary of the current window. */
  summary(): LatencySummary | undefined {
    return summarizeLatency(this.samples)
  }
}

/** Render a summary as one log-friendly line tail. */
export function describeLatency(summary: LatencySummary): string {
  return `n=${summary.count} p50=${summary.p50.toFixed(0)}ms p95=${summary.p95.toFixed(0)}ms `
    + `p99=${summary.p99.toFixed(0)}ms max=${summary.max.toFixed(0)}ms mean=${summary.mean.toFixed(0)}ms`
}
