/**
 * R4（2026-12-16）：让契约的第三个动词 `decay()` 真的有人调。
 *
 * 以前只有 `remember` / `recall` 在跑 —— `decay(now)` 全仓无生产调用。
 * **分工别弄混**：provider 的 `decay(now)` 是**存储层物理清理**（例：
 * `mem-sqlite.decay` 删 > 180 天且 importance < 0.2 的非事实记录），
 * **不是人格遗忘** —— 人格遗忘仍由 `affective.decay`（4× 半衰期）决定，再显式 `remove`。
 *
 * 扫一遍注册表里的 provider：没有 `decay` 的跳过；一个失败不影响下一个。
 *
 * @module ui-copilot/memory-decay
 */

/** 一次 decay 扫描里，一个 provider 的结果。 */
export interface DecayReport {
  readonly provider: string
  readonly pruned: number
  /** 抛了的话，这里放错误文本（不抛出去，免得一个 provider 坏掉带走整轮）。 */
  readonly failed?: string
}

/**
 * 给注册表里每个 provider 调一次 `decay(now)`。
 * @param hub - `memoryProviders` 服务（可为 undefined：没挂）。
 * @param now - 调用方的钟。
 * @returns 每个有 `decay` 的 provider 一条报告。
 */
export async function sweepMemoryDecay(
  hub: { list(): readonly { name: string }[]; get(name: string): unknown } | undefined,
  now: number = Date.now(),
): Promise<DecayReport[]> {
  if (hub === undefined) return []
  const reports: DecayReport[] = []
  for (const manifest of hub.list()) {
    const provider = hub.get(manifest.name) as
      { decay?: (now: number) => Promise<{ readonly pruned: number }> } | undefined
    if (typeof provider?.decay !== 'function') continue
    try {
      const result = await provider.decay(now)
      reports.push({ provider: manifest.name, pruned: Number(result?.pruned ?? 0) || 0 })
    } catch (error) {
      reports.push({ provider: manifest.name, pruned: 0, failed: String(error) })
    }
  }
  return reports
}
