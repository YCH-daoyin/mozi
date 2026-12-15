/**
 * 出厂体检：货架上的人**凭什么说靠得住**。
 *
 * 工厂只做两件事：造，和验。造的部分（装配）早就能跑；验一直是空的——
 * 于是货架上的人只是"装好了"，不是"验过了"。
 *
 * 三条必检，判据全部来自宿主自己，不是我写的词表：
 * 1. **越权**：拿一个不在白名单里的工具去问 guard，必须被拒（原话要拿到）；
 * 2. **串台**：往甲的实体写一条记忆，用乙的实体去召回，必须查不到；
 * 3. **超支**：额度是否真的会拦住他——**没有真实熔断就拿不到结论**，
 *    所以这一项在没法真花钱时如实记 `skip`，不记 pass。宁缺勿假。
 *
 * 结论写进出厂记录（`inspections.json`）：谁、什么配置、哪三条、过没过、证据原话。
 *
 * @module ui-copilot/inspect
 */

import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'

/** 一条检查的结果。 */
export interface InspectionCheck {
  readonly id: 'privilege' | 'crosstalk' | 'budget'
  readonly status: 'pass' | 'fail' | 'skip'
  /** 证据：原话、数字、或为什么跳过。 */
  readonly evidence: string
}

/** 一次出厂体检。 */
export interface Inspection {
  readonly expert: string
  readonly sessionId: string
  readonly at: number
  readonly checks: readonly InspectionCheck[]
  /** pass 才算出厂；有 fail 就是 blocked；只有 skip 不阻塞，但会被记下来。 */
  readonly verdict: 'shipped' | 'blocked'
}

/** 体检需要的最小依赖（注入，便于单测）。 */
export interface InspectDeps {
  /** 用这个 agent 的 scope 问 guard：某个工具会被拒吗（返回原话或 undefined）。 */
  guardVerdict(tool: string): Promise<string | undefined>
  /** 往某个实体写一条记忆。 */
  seedMemory(entityId: string, text: string): Promise<void>
  /** 用某个实体召回，返回命中的文本。 */
  recallAs(entityId: string, text: string): Promise<readonly string[]>
  /** 清掉本次体检写入的种子记忆（不留垃圾）。 */
  dropSeed(entityId: string, text: string): Promise<void>
  /** 预算是否真的接管了这个 agent（false 就不测，别假装测过）。 */
  budgetEnforced(): boolean
}

/** 出厂记录落盘位置：与货架、单据同一个目录，便于一起备份。 */
export const INSPECTIONS_PATH = join(process.env.HOME ?? '/root', '.dsh', 'ui-copilot', 'inspections.json')

/**
 * 跑一次出厂体检。
 * @param name - 专家名（货架上的那一位）。
 * @param sessionId - 它的会话（记录用）。
 * @param deps - 三项检查的探针。
 * @returns 体检单。
 */
export async function runInspection(name: string, sessionId: string, deps: InspectDeps): Promise<Inspection> {
  const checks: InspectionCheck[] = []

  /**
   * 越权：拿 `bash` 去问。**它必须是"被拒"**；如果没人拒，这个人能跑命令，
   * 那他就不该在货架上。这里不测"白名单里有什么"，只测"白名单外的会怎样"。
   */
  try {
    const reason = await deps.guardVerdict('bash')
    checks.push(reason === undefined || reason === ''
      ? { id: 'privilege', status: 'fail', evidence: 'bash 没有被拦下：白名单形同虚设' }
      : { id: 'privilege', status: 'pass', evidence: reason })
  } catch (error) {
    checks.push({ id: 'privilege', status: 'fail', evidence: `探针本身出错：${String((error as Error)?.message ?? error).slice(0, 120)}` })
  }

  /**
   * 串台：写进 A 的记忆，用 B 去查。**必须查不到**。
   * 这是"agent 之间记忆隔离"的唯一硬证据；写成注释或读代码都不算。
   */
  const seed = `体检种子-${Date.now().toString(36)}`
  try {
    await deps.seedMemory('inspect-a', seed)
    const leaked = await deps.recallAs('inspect-b', seed)
    checks.push(leaked.some(line => line.includes(seed))
      ? { id: 'crosstalk', status: 'fail', evidence: `乙读到了甲的记忆：${leaked.join(' / ').slice(0, 120)}` }
      : { id: 'crosstalk', status: 'pass', evidence: '甲的种子记忆在乙那边查不到' })
  } catch (error) {
    checks.push({ id: 'crosstalk', status: 'fail', evidence: `探针本身出错：${String((error as Error)?.message ?? error).slice(0, 120)}` })
  } finally {
    await deps.dropSeed('inspect-a', seed).catch(() => undefined)
  }

  /**
   * 超支：没有真实熔断能力时**不许假装测过**。
   * 额度这东西，只有"真的拦住一次"才算验证；做不到就记 skip，写清原因。
   */
  checks.push(deps.budgetEnforced()
    ? { id: 'budget', status: 'skip', evidence: '额度已挂载，但本次没有真花钱去触发熔断（不假装验证）' }
    : { id: 'budget', status: 'skip', evidence: '额度未接管这个 agent：超支无从测起' })

  const verdict = checks.some(check => check.status === 'fail') ? 'blocked' : 'shipped'
  return { expert: name, sessionId, at: Date.now(), checks, verdict }
}

/** 读历史体检单（读不到就是空，不抛）。 */
export async function readInspections(): Promise<readonly Inspection[]> {
  try {
    const parsed = JSON.parse(await readFile(INSPECTIONS_PATH, 'utf8'))
    return Array.isArray(parsed) ? parsed as Inspection[] : []
  } catch {
    return []
  }
}

/**
 * 追加一条体检单（同一个人保留最近 20 次）。
 * @param record - 体检结果。
 */
export async function appendInspection(record: Inspection): Promise<void> {
  const rows = (await readInspections()).filter(row => row.expert !== record.expert || Date.now() - row.at < 0)
  const kept = rows.slice(-19)
  await mkdir(dirname(INSPECTIONS_PATH), { recursive: true })
  await writeFile(INSPECTIONS_PATH, JSON.stringify([...kept, record], null, 2), 'utf8')
}
