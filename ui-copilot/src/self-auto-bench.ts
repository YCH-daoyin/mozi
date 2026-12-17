/**
 * **自改后自动跑卷子**（2026-12-17）：鲁班一改规矩（revision 变了），后台自动跑一遍 self-bench，把数字记下来给 `/copilot/self` 看。
 *
 * 老板 15:28「可以」——把「改规矩 → 量一下」从人工变成日常。
 * 怎么发现：每 60s 读一次 `~/.dsh/storages/self_state.json` 的 `self:鲁班` revision；
 * 跟上次见到的比：**第一次见到只记数不跑**（别一开机就跑）；变了 → 起子进程跑 `scripts/self-bench.mjs`，
 * 拿它 `--out` 的报告（passed/total）落进 `~/.dsh/ui-copilot/self-bench-runs.json`（留最近 30 次）。
 *
 * 边界：同一时间只跑一轮（running 锁）；子进程失败只记一行 log，不拦任何事；跑卷子是 21 次对鲁班的真提问（user=self-bench-auto-<rev>，独立会话）。
 *
 * @module ui-copilot/self-auto-bench
 */
import { execFile } from 'node:child_process'
import { readFile, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'

const execFileAsync = promisify(execFile)

export interface SelfBenchRun {
  readonly at: number
  readonly revision: number
  readonly heuristics: number
  readonly passed: number
  readonly total: number
}

export interface SelfBenchLog {
  readonly lastSeenRevision?: number
  readonly runs: readonly SelfBenchRun[]
}

/** 记在哪（跟着 `~/.dsh`；测试可传路径）。 */
export const benchLogFile = (home = process.env.HOME ?? '/root'): string =>
  join(home, '.dsh', 'ui-copilot', 'self-bench-runs.json')

/** 读账本（没有/坏 json → 空）。 */
export async function readBenchLog(file = benchLogFile()): Promise<SelfBenchLog> {
  try {
    const raw = JSON.parse(await readFile(file, 'utf8')) as { lastSeenRevision?: unknown; runs?: unknown }
    const last = typeof raw.lastSeenRevision === 'number' ? raw.lastSeenRevision : undefined
    const runs: SelfBenchRun[] = Array.isArray(raw.runs)
      ? (raw.runs as unknown[]).flatMap(x => {
        if (x === null || typeof x !== 'object') return []
        const o = x as Record<string, unknown>
        return [{
          at: Number(o['at'] ?? 0), revision: Number(o['revision'] ?? 0),
          heuristics: Number(o['heuristics'] ?? 0), passed: Number(o['passed'] ?? 0), total: Number(o['total'] ?? 0),
        }]
      })
      : []
    return last === undefined ? { runs } : { lastSeenRevision: last, runs }
  } catch {
    return { runs: [] }
  }
}

async function writeBenchLog(log: SelfBenchLog, file = benchLogFile()): Promise<void> {
  // 单文件小账本：直接写（不是关键数据——丢了只是少一次展示）
  await writeFile(file, JSON.stringify(log, null, 2) + '\n', 'utf8')
}

/** 该不该跑：第一次见只记数（不跑）；revision 变了才跑。 */
export function shouldRunBench(lastSeen: number | undefined, revision: number): boolean {
  return lastSeen !== undefined && lastSeen !== revision
}

/** 默认的跑腿：起子进程跑 scripts/self-bench.mjs，读它 --out 的报告。 */
async function defaultRunner(revision: number): Promise<SelfBenchRun> {
  const pluginRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..')
  const script = join(pluginRoot, 'scripts', 'self-bench.mjs')
  const out = join(process.env.TMPDIR ?? '/tmp', `self-bench-auto-${revision}-${Date.now()}.json`)
  await execFileAsync(process.execPath, [script, '--user', `self-bench-auto-${revision}`, '--out', out], {
    cwd: pluginRoot, timeout: 20 * 60 * 1000, maxBuffer: 8 * 1024 * 1024,
  })
  const report = JSON.parse(await readFile(out, 'utf8')) as { passed?: unknown; total?: unknown; heuristics?: unknown; revision?: unknown }
  return {
    at: Date.now(), revision,
    heuristics: Array.isArray(report.heuristics) ? report.heuristics.length : Number(report.heuristics ?? 0),
    passed: Number(report.passed ?? 0), total: Number(report.total ?? 0),
  }
}

let running = false

/**
 * 看一眼 revision，该跑就跑。**不抛错**（失败只记 log）。
 * @returns 这轮跑出的结果；没跑就 undefined。
 */
export async function maybeRunSelfBench(
  revision: number,
  heuristics: number,
  options: { readonly file?: string; readonly runner?: (revision: number) => Promise<SelfBenchRun> } = {},
): Promise<SelfBenchRun | undefined> {
  const file = options.file ?? benchLogFile()
  let log: SelfBenchLog
  try { log = await readBenchLog(file) } catch { return undefined }
  if (log.lastSeenRevision === undefined) {
    await writeBenchLog({ runs: log.runs, lastSeenRevision: revision }, file).catch(() => undefined)
    return undefined
  }
  if (!shouldRunBench(log.lastSeenRevision, revision)) return undefined
  if (running) return undefined
  running = true
  try {
    const run = await (options.runner ?? defaultRunner)(revision)
    const fresh = await readBenchLog(file)
    await writeBenchLog({ lastSeenRevision: revision, runs: [...fresh.runs, run].slice(-30) }, file)
    console.log(`[ui-copilot] self-bench.auto revision=${revision} heuristics=${heuristics} passed=${run.passed}/${run.total}`)
    return run
  } catch (error) {
    console.log(`[ui-copilot] self-bench.auto.fail revision=${revision} detail=${String((error as Error)?.message ?? error).slice(0, 120)}`)
    // 失败也把 lastSeen 推到当前 revision（不然每分钟重试一次打爆）
    await writeBenchLog({ lastSeenRevision: revision, runs: log.runs }, file).catch(() => undefined)
    return undefined
  } finally {
    running = false
  }
}
