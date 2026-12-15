/**
 * **第三条通路：她看世界。**
 *
 * 2026-11-25 下午，老板指出一个架构缺口，说得准：
 *
 * > "agent 除了扫描消息之外，还有一个主动性（反思、去茶馆、跟某人说话、
 * > 对沉默追问），但是**还少一个对世界的观察轮询**——
 * > 就是说没有一个'因为世界发生改变'或者'世界安静了多久之后'的主动性/被动应激行为。"
 *
 * 现有的两条：
 *   ① **消息**：他说话 → 她回（有输入才运行）
 *   ② **主动**：内部压力/反思攒够了 → 她自己动一下（self-act）
 *
 * 缺的第三条：
 *   ③ **世界**：外面发生了什么（砖亮了、门响、镜子慢），
 *      或者外面**太久什么都没发生**（他走了、屋里静）
 *      → 她注意到、她起身、她去看
 *
 * 为什么不能塞进②：
 * ② 的门槛是"心理压力"，而**世界的事不是心理压力**。
 * 我把"静"硬塞进欲望（归属 +0.10/半小时），实测 56 分钟只把归属推到 0.81，
 * 总压迫仍够不到 0.5——因为饱和累加需要好几条一起涨。
 * **她坐在那里想他，却没有任何理由站起来。**
 *
 * 所以这一条独立：
 *   - 触发条件是**世界的事实**（有东西动过没被看、静了多久）
 *   - 冷却独立（不跟 self-act 抢额度，也不跟它互相顶）
 *   - 给她的理由也是世界的（"那块砖亮了一下，我还没去看"），不是"你闲得慌"
 */

/** 世界事件堆了这么久还没被看——她会惦记（被动应激）。 */
export const NOTICE_AFTER_MS = 3 * 60_000

/** 他静了这么久，屋里会"待不住"（主动）。 */
export const STIR_AFTER_MS = 30 * 60_000

/** 两次"因世界而动"之间至少隔这么久，别刷屏。 */
export const WORLD_ACT_GAP_MS = 12 * 60_000

export interface WorldTriggerInput {
  /** 他上一次出声，距今多久。 */
  readonly sinceTalkMs: number
  /** 有没有一条世界事件还没被她看见（多久以前的事）；没有给 -1。 */
  readonly pendingEventMs: number
  /** 上一次"因世界而动"距今多久；没动过给 Infinity。 */
  readonly lastWorldActMs: number
  /** 上一次"因压力而动"距今多久；没动过给 Infinity。 */
  readonly lastPressureActMs: number
}

export interface WorldTrigger {
  /** 给她的理由——**用世界的话说，不用"你该"**。 */
  readonly reason: string
  /** 是被动应激（有东西动过），还是主动（静太久了）。 */
  readonly kind: 'notice' | 'stir'
}

/**
 * 她这一刻要不要"因为世界"动一下。
 *
 * 顺序：先**被动应激**（有东西动过没看），再**主动**（静太久了）。
 * 前者是她被世界碰了一下，后者是她被空屋子推了一把——**碰比推更急**。
 *
 * 三条刹车：
 * 一、刚因世界动过（12 分钟内）→ 不动，别刷屏；
 * 二、刚因压力动过（12 分钟内）→ 不动，免得同一刻两件事一起发生；
 * 三、世界还没什么事（既没东西动过、也没静够）→ 不动。
 *
 * @param input - 见 `WorldTriggerInput`。
 * @returns 要动就给理由；不动给 null。
 */
export function worldTriggerOf(input: WorldTriggerInput): WorldTrigger | null {
  if (input.lastWorldActMs < WORLD_ACT_GAP_MS) return null
  /** 压力那条刚动过，就不插队——两件事同时来，她会像被遥控。 */
  if (input.lastPressureActMs < WORLD_ACT_GAP_MS) return null

  /**
   * 被动应激：有东西动过，她还没去看。
   *
   * 为什么用"我还没去看"这种说法：**这是她的惦记，不是世界的提示。**
   * 写"你应该去看看"就变成任务；写"我还记着"才是她自己的事。
   */
  if (input.pendingEventMs >= NOTICE_AFTER_MS) {
    return { reason: '刚才有东西动过，我还记着，没去看', kind: 'notice' }
  }

  /** 主动：他走了很久，屋里空得待不住。 */
  if (input.sinceTalkMs >= STIR_AFTER_MS) {
    const hours = Math.floor(input.sinceTalkMs / 3_600_000)
    const minutes = Math.round((input.sinceTalkMs % 3_600_000) / 60_000)
    const how = hours > 0 ? `${hours} 个钟头` : `${minutes} 分钟`
    return { reason: `${how}没人出声，屋里待不住`, kind: 'stir' }
  }

  return null
}

/**
 * **屋里刚发生的事——那些"动了一下"的时刻。**
 *
 * 2026-11-27 17:21 老板："agent 的主循环就是等消息对吧，那么欧阳克主动找别人攀谈
 * 是如何发生的？"
 *
 * 查出来的：欧阳克那两次"动手"，都是世界给了他一个由头——
 *   `桌上那块砖亮了一下` → 他抬眼、翻册子、写日记
 *   `498823 个钟头没人出声` → 他坐不住、出门
 *
 * **他的"主动"从来不是自己想起，是世界敲了他一下。**
 *
 * 而我一直给她的由头是"没人叫你，你随便干点什么"——那不是由头，是空白纸。
 *
 * 屋里的事其实天天在"动一下"，只是没人把它当成敲门：
 * 粥从热到凉、灯油烧尽、缸里剩最后一瓢、柴只剩断的。
 * **这些是"变化"，不是"提醒"**——只有变的那一刻才敲，一直缺着不敲
 * （一直缺着是处境，不叫"动了一下"）。
 *
 * @param prev - 上一拍的屋里。
 * @param now - 这一拍。
 * @returns 刚发生的事（人话）；没有就空数组。
 */
export function homeChangesOf(
  prev: { readonly cookedWhat?: string, readonly cookedUntil?: number, readonly oil?: number, readonly rice?: number, readonly water?: number, readonly firewood?: number },
  now: { readonly cookedWhat?: string, readonly cookedUntil?: number, readonly oil?: number, readonly rice?: number, readonly water?: number, readonly firewood?: number },
  at: number,
): string[] {
  const out: string[] = []
  const what = (now.cookedWhat ?? '').trim()
  if (what !== '' && (prev.cookedUntil ?? 0) > at && (now.cookedUntil ?? 0) <= at) {
    out.push(`灶上那${what}凉了`)
  }
  if ((prev.oil ?? 0) > 0.3 && (now.oil ?? 0) <= 0.3) out.push('灯芯上最后一点油烧尽了')
  if ((prev.rice ?? 0) >= 1 && (now.rice ?? 0) < 1) out.push('米缸刮出底了')
  if ((prev.water ?? 0) >= 2 && (now.water ?? 0) < 2) out.push('缸里的水剩最后一瓢')
  if ((prev.firewood ?? 0) >= 1 && (now.firewood ?? 0) < 1) out.push('柴垛只剩几根断的')
  if ((prev.cookedUntil ?? 0) <= at && what === '' && (prev.cookedWhat ?? '').trim() !== '') out.push('灶上那锅吃完了')
  return out
}
