/**
 * **身体保持：她自己察觉身上怎么了。**
 *
 * 2026-11-25 20:45 老板：
 *
 * > "核心两级 LLM 循环是检测是否有他者互动，眼睛鼻子耳朵的循环是检测是否世界起了变化，
 * > 估计还缺少一个自检来查看自己是不是饿了……自我思想检查叫反思，自我身体检查叫身体保持。"
 *
 * 在这之前，身体是**直接念给她听的**：平台每轮把"饿，肚子空着"写进提示词。
 * 那不是察觉，那是传感器直连显示器。
 *
 * ## 为什么"会漏"才是关键
 *
 * 调研里那句最要紧（Barrett & Simmons 2015；Seth & Friston 2016）：
 * 内感受有两道门——**信号精度 × 精度权重（注意）**。
 * Garfinkel 等（2015, N=80）把心跳检测拆成三个维度（客观准确度 / 主观感受性 / 元认知觉察），
 * 发现**只有准确度最高的那部分人，三者才显著对应**。
 *
 * 客观上有信号，不等于她察觉得到。
 *
 * 所以"永远准确的通报"和"可能漏掉的察觉"差在哪：
 * - 通报：身体是已知常量，行为退化成按规则执行，"注意身体"没有成本也没有意义；
 * - 察觉：**"去看一眼自己"变成有代价的动作**，于是长出不确定性、长出"我可能没注意到"。
 *
 * 换句话说：**不会失败的读取只是输入，不是感知。**
 *
 * ## 三条规矩
 *
 * 1. **可能漏**：注意力被占着（在忙、在说话、睡了）就察觉得到得少。
 * 2. **察觉一次就记住**：不会每轮都"刚发现我饿了"——那成了失忆。
 * 3. **只报她察觉到的**，不报全部过线的。她不知道的，她自己也不知道。
 *
 * @module ui-copilot/companion-felt
 */

import type { DesireKey } from './companion-life.js'

/** 一次察觉：她这会儿觉出身上哪一样了。 */
export interface Felt {
  readonly key: DesireKey
  /** 察觉时那一样到了多少。 */
  readonly value: number
  readonly at: number
}

/** 她此刻有多少注意力留给自己（0 全无，1 全在）。 */
export function bodyAttentionOf(input: {
  /** 手上在做一件长事（做饭、洗澡、糊窗）。 */
  readonly busy: boolean
  /** 正在跟人说话（等回音、刚说完）。 */
  readonly talking: boolean
  readonly asleep: boolean
}): number {
  if (input.asleep) return 0
  if (input.busy) return 0.25
  if (input.talking) return 0.5
  return 1
}

/** 只查这五样（身体上的）。 */
const BODY_KEYS: readonly DesireKey[] = ['hunger', 'thirst', 'fatigue', 'bladder', 'cleanliness']

/**
 * 这一样此刻有多强的信号（0 = 没感觉，1 = 顶到脑门）。
 *
 * 不到阈值的六成，人根本不会有感觉——**饿到三成的人不会想吃饭**。
 * 这也是"察觉有门槛"在数值上的样子。
 *
 * @param value - 那一样到了多少。
 * @param threshold - 它"忍不住"的线。
 * @returns 0 到 1。
 */
export function signalOf(value: number, threshold: number): number {
  const floor = threshold * 0.6
  if (value <= floor) return 0
  return Math.min(1, (value - floor) / Math.max(0.05, threshold * 0.4))
}

/**
 * **这一会儿她察觉到自己什么了。**
 *
 * 两道门相乘：**信号有多强 × 她有多少注意力**。
 * 忙着手上的事、正跟人说着话、睡着了——同样饿，察觉不到。
 *
 * 而且**察觉过的不再重复**：她一小时前就发现自己饿了，
 * 这一分钟不会"又刚发现"一次。只有又往上涨了一截，才会重新冒出来。
 *
 * @param input - 她的欲望、阈值、注意力、上次察觉记录。
 * @returns 这一会儿新察觉到的（可能为空）。
 */
export function sampleBodyOf(input: {
  readonly desires: Readonly<Partial<Record<DesireKey, number>>>
  readonly thresholds: Readonly<Partial<Record<DesireKey, number>>>
  readonly attention: number
  readonly now: number
  /** 上一次察觉（`life.felt`）。 */
  readonly last?: readonly Felt[]
}): Felt[] {
  if (input.attention <= 0) return []
  const out: Felt[] = []
  for (const key of BODY_KEYS) {
    const value = input.desires[key] ?? 0
    const threshold = input.thresholds[key] ?? 0.7
    const signal = signalOf(value, threshold)
    if (signal === 0) continue
    /** 两道门：信号 × 注意力。过了这条才算"觉察到了"。 */
    if (signal * input.attention < 0.5) continue
    /** 已经察觉过、而且没再涨多少 → 不重复。 */
    const before = (input.last ?? []).filter(row => row.key === key).slice(-1)[0]
    if (before !== undefined && value - before.value < 0.08) continue
    out.push({ key, value, at: input.now })
  }
  return out
}

/**
 * 把察觉说成一句"她自己觉出来的话"。
 *
 * **不说数值，不说"你饿了"**——那是通报的口吻。
 * 说"手有点空""嗓子发干"，是她自己身上的感觉。
 *
 * @param felt - 最近察觉到的。
 * @returns 一段话；没察觉就空串（她这会儿不知道，是正常的）。
 */
export function feltPrompt(felt: readonly Felt[]): string {
  if (felt.length === 0) return ''
  const phrase: Record<string, string> = {
    hunger: '肚子里空了一块',
    thirst: '嗓子里发干',
    fatigue: '眼皮往下坠',
    bladder: '小腹坠着',
    cleanliness: '领口贴着脖子',
  }
  const lines = felt
    .slice(-3)
    .map(row => `· ${phrase[row.key] ?? row.key}`)
  if (lines.length === 0) return ''
  return ['【你刚觉出来】', ...lines].join('\n')
}
