/**
 * **信息视野闸门：她凭什么知道这件事**（设计 §44.3 P1；2026-12-17）。
 *
 * 风险 R1「上帝视角」：`world/*.json` 是**客观账**（谁欠谁、谁说过谁、边有多粗），
 * 那不是"她知道的"。一条世界事实要进她眼前，先得有凭据。
 *
 * ## 这一层只做闸门，不做推断
 *
 * 凭据只有四类，**都是账上现成写着的**——不猜"她应该知道"：
 *
 * - `witness` 她当时在场（流言的 `witnesses` 里有她）
 * - `account` 账上写着她（那一笔的借出或借入是她）
 * - `edge`    边表里有她（那条边一头是她）
 * - `said`    她说过 / 信里提到（物件：她那句话里出现过它的名字）
 *
 * **没有凭据 = 不知道（默认拒）**。所以别处的"手写过滤"都并到这里来问一句：
 * `(row.witnesses ?? []).includes(me)` / `row.a === me || row.b === me` / `debtsOf(rows, me)`——
 * 以前散在各处各写各的，现在只有一个答案。
 *
 * ## 它不是什么
 *
 * - **不推断**：不因为"她在茶楼"就猜"茶楼的闲话她都知道"；不因为"她认识黄蓉"就猜"黄蓉的账她知道"。
 *   要她知道，就写进凭据里（`witnesses` / 边 / 账）。写不进去的，就是不知道。
 * - **不改口吻**：它只回答"知不知道"，不回答"该不该说、怎么说"。
 *
 * @module ui-copilot/companion-known
 */
import type { DebtRecord } from './companion-debt.js'
import type { Edge } from './companion-edges.js'
import type { GossipEntry } from './companion-gossip.js'
import type { Thing } from './companion-world.js'

/** 凭据：她凭什么知道（`groundOf` 的返回；给切脉 / 测试看"为什么"）。 */
export type Ground = 'witness' | 'account' | 'edge' | 'said'

/**
 * 一条要过闸的世界事实。
 *
 * - `gossip` 流言（`witnesses` 含她 → 她听见了；`speaker` 是她 → 她自己说的）
 * - `debt`   一笔债（借出 / 借入是她 → 账上有她）
 * - `edge`   一条边（一头是她 → 她跟那人来往过）
 * - `thing`  一件物件（`said` = 她说过的那些话/信；名字出现过 → 她知道有这么个东西）
 */
export type WorldFact =
  | { readonly kind: 'gossip'; readonly entry: GossipEntry }
  | { readonly kind: 'debt'; readonly record: DebtRecord }
  | { readonly kind: 'edge'; readonly edge: Edge }
  | { readonly kind: 'thing'; readonly thing: Thing; readonly said: string }

/** `list` 里有 `who` 吗（`undefined` 当没有——不静默当"都算"）。 */
const has = (list: readonly string[] | undefined, who: string): boolean =>
  list !== undefined && list.includes(who)

/**
 * 物件的几个叫法：全名 / 去掉开头量词的名字 / id。
 *
 * 跟 `sightOf` 原来的判法一字不差（`blob.includes(thing.name) || blob.includes(bareName(thing.name)) || blob.includes(thing.id)`），
 * 只是把 `bareName` 的规则收在这里，省得两处各自抄一份。
 */
const namesOf = (thing: Thing): readonly string[] => {
  const name = thing.name.trim()
  const bare = name.replace(/^[一二三四五六七八九十几两\d]+[个只件把张条枚罐包盒袋瓶壶坛杯碗块根支管卷摞堆串匹克]/, '').trim()
  const out = [name, bare, thing.id].filter(word => word !== '')
  return Array.isArray(out) && out.length > 0 ? out : [name]
}

/** 凭据清单——空数组 = 她不知道这件事。`who` 空 = 谁都不是 → 什么都不知道。 */
export function groundOf(fact: WorldFact, who: string): readonly Ground[] {
  if (who === '') return []
  const out: Ground[] = []
  if (fact.kind === 'gossip') {
    if (fact.entry.speaker === who) out.push('said')
    if (has(fact.entry.witnesses, who)) out.push('witness')
  } else if (fact.kind === 'debt') {
    if (fact.record.lender === who || fact.record.borrower === who) out.push('account')
  } else if (fact.kind === 'edge') {
    if (fact.edge.a === who || fact.edge.b === who) out.push('edge')
  } else if (fact.kind === 'thing') {
    if (namesOf(fact.thing).some(word => fact.said.includes(word))) out.push('said')
  }
  return out
}

/** 她知不知道这件事。（`true` ⇔ 至少有一条凭据；默认拒） */
export function knownBy(fact: WorldFact, who: string): boolean {
  return groundOf(fact, who).length > 0
}
