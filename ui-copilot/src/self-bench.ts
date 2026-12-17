/**
 * **自我进化的前后对比卷子**（2026-12-17）：8 道固定题 + 机判。
 *
 * 老板 14:20：「现在怎么测试怎么验证这个自我进化有效」→ 14:59「干」。
 * 「有效」= 同一个 subject（鲁班）跑同一套题：改规矩之前一次、改完一次，**比通过数**。
 * 分数涨了才算它改的规矩有用；没涨就照实说没涨（不替它说好话）。
 *
 * 判分只看题面约定的一个硬条件（相等 / 正则 / 字数 / 数字），**不请人也不请模型当裁判**。
 * 跑真人的那段在 `scripts/self-bench.mjs`（走 `/copilot/entity/say`，一次题一轮）。
 *
 * @module ui-copilot/self-bench
 */

export type SelfBenchCheck =
  | { readonly kind: 'equals'; readonly value: string }
  | { readonly kind: 'regex'; readonly pattern: string }
  | { readonly kind: 'max-chars'; readonly value: number }
  | { readonly kind: 'number'; readonly value: number }

export interface SelfBenchCase {
  readonly id: string
  readonly title: string
  readonly prompt: string
  readonly check: SelfBenchCheck
}

/** 把 ``` 围栏与首尾空白剥掉（模型爱加围栏——题面说了不要，这算它没守）。 */
export const stripFence = (text: string): string =>
  text.trim().replace(/^```[a-zA-Z]*\n?/u, '').replace(/\n?```$/u, '').trim()

/** 判一题。全按题面一个硬条件，不含主观分。 */
export function judgeSelfBenchCase(check: SelfBenchCheck, reply: string): boolean {
  const text = reply.trim()
  const plain = stripFence(text)
  if (check.kind === 'equals') return plain === check.value
  if (check.kind === 'regex') return new RegExp(check.pattern, 'u').test(text)
  if (check.kind === 'max-chars') {
    const n = [...plain].length
    return n > 0 && n <= check.value
  }
  if (check.kind === 'number') {
    const m = plain.replace(/\s+/gu, '').match(/-?\d+(?:\.\d+)?/u)
    return m !== null && Number(m[0]) === check.value
  }
  return false
}
