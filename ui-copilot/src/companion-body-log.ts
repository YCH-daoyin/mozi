/**
 * **状态转移账：训练身体模型的数据。**
 *
 * 老板 19:07："既然已经提升到垂直模型的高度，那么这个数学建模就得按照正经的
 * 建模的方式来。"
 *
 * 正经建模的第一步不是写方程，是**记数据**。没有成对的状态转移，
 * 所谓"训练"就是空话——你连"做这件事到底把哪几样改了多少"都算不出来。
 *
 * ## 一条记录长什么样
 *
 * ```
 * t0 ──(dtHours)── t1
 *   before            after
 *   动作 action        奖励 drive = ½‖b*−b0‖² − ½‖b*−b1‖²
 * ```
 *
 * 四样必带，少一样这条数据就废：
 *
 * 1. **两个时刻**（毫秒时间戳 + 时区偏移）——不然跨时区/夏令时没法对齐；
 * 2. **过了多久**（`dtHours`）——模型是按小时算的，不记时长就拟合不了速率；
 * 3. **动作是什么**（`action`）——脉冲的幅度要归到动作上；
 * 4. **前后的完整向量**——只记变的那几项，就没法算耦合。
 *
 * ## 一条必须说清的局限
 *
 * 这一条记录里**混了两件事**：她做的动作，和这段时间的自然演化。
 * 想分开需要"对照"（同样的时长、什么都不做），那是下一步的事。
 * 现在至少 `dtHours` 记准了，将来可以用回归把它们分开。
 *
 * @module ui-copilot/companion-body-log
 */

import { appendFile, mkdir } from 'node:fs/promises'
import { join } from 'node:path'

import type { BodyVector } from './companion-body-model.js'
import type { BodyState } from './companion-body.js'
import type { LifeState } from './companion-life.js'

/** 一条状态转移。 */
export interface Transition {
  /** 起点时刻（毫秒）。 */
  readonly t0: number
  /** 终点时刻（毫秒）。 */
  readonly t1: number
  /** 过了多少小时（小数）。**模型按小时算，这个必须记。** */
  readonly dtHours: number
  /** 动作 id；不做动作的那一段记 `idle`。 */
  readonly action: string
  readonly before: BodyVector
  readonly after: BodyVector
  /** 这一步的"舒服了多少"（内生奖励，见 `driveChange`）。 */
  readonly drive: number
  /** 时区偏移，例如 `+08:00`。**不带这个，跨时区的数据没法对齐。** */
  readonly tz: string
}

/**
 * 她的两个存储合起来，才是完整的身体向量。
 *
 * 为什么是两处：`desires`（饿渴累）住在 `life`，`physiology`（力气心率皮温）
 * 和激素住在 `body`。**这是历史包袱，不是设计**——将来该合成一处。
 * 但在合成之前，记录必须两边都取，只取一边就是残废的数据。
 *
 * @param life - 心里那层（含欲望）。
 * @param body - 身上那层。
 * @returns 完整的身体向量。
 */
export function vectorOf(life: LifeState, body: BodyState): BodyVector {
  return {
    hunger: life.desires.hunger ?? 0,
    thirst: life.desires.thirst ?? 0,
    fatigue: life.desires.fatigue ?? 0,
    bladder: life.desires.bladder ?? 0,
    cleanliness: life.desires.cleanliness ?? 0,
    strength: body.physiology.strength,
    hr: body.physiology.hr,
    tempSkin: body.physiology.tempSkin,
    cortisol: (body.hormones as unknown as Record<string, number>).cortisol ?? 0.3,
  }
}

/** 时区偏移（`+08:00` 这种）。 */
export function tzOffset(at: number): string {
  const minutes = -new Date(at).getTimezoneOffset()
  const sign = minutes >= 0 ? '+' : '-'
  const abs = Math.abs(minutes)
  const hh = String(Math.floor(abs / 60)).padStart(2, '0')
  const mm = String(abs % 60).padStart(2, '0')
  return `${sign}${hh}:${mm}`
}

const logPath = (root: string, entityId: string): string => join(root, entityId, 'transitions.jsonl')

/**
 * 记一条状态转移。
 *
 * 只追加，不改写——这是数据，不是状态。写坏了也不许回头修，
 * 修了就分不清"模型算错"和"数据被改过"。
 *
 * @param root - 陪伴型根目录。
 * @param entityId - 谁。
 * @param row - 这一条。
 */
export async function appendTransition(
  root: string,
  entityId: string,
  row: Omit<Transition, 'tz'> & { readonly tz?: string },
): Promise<void> {
  await mkdir(join(root, entityId), { recursive: true })
  const line = JSON.stringify({ ...row, tz: row.tz ?? tzOffset(row.t1) })
  await appendFile(logPath(root, entityId), `${line}\n`, 'utf8')
}
