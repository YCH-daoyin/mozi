/**
 * 人格内核的最小闭环（V1）。
 *
 * 这里只有算术：PAD 双时间常数、困意五因子、长度随疲劳收缩。
 * 没有模型、没有 I/O、没有随机数——所以它可单测，也可以被审计逐项复算。
 *
 * 为什么状态是单例而不是塞进每个插件：旧项目把情绪/生理/困意/欲望拆在四个文件里
 * 互相 import，结果是"谁都能改一点、谁都不知道总量"。集中在这里，四个基座只读。
 *
 * @module dsh-plugin-ui-copilot/persona
 */

/** PAD 三维情绪，−1..1。 */
export interface Pad {
  readonly pleasure: number
  readonly arousal: number
  readonly dominance: number
}

/** 与输出形态相关的生理量，0..1，越大越累/越困。 */
export interface Bio {
  readonly tiredness: number
  readonly fatigue: number
  readonly sleepDebt: number
}

/** 一个人格实例的全部状态。 */
export interface PersonaState {
  readonly pad: Pad
  readonly bio: Bio
  /** 上次推进的时间戳（ms）。 */
  readonly at: number
  /** 测量用覆盖：非 null 时 tiredness 直接取它，不再按时间算。 */
  readonly tirednessOverride: number | null
}

/** 情绪回归的时间常数（秒）：快响应 0.3s，慢回归 24h。 */
/** 快响应时间常数（秒）：留给情绪刺激用，本轮只算不接。 */
const FAST_TAU = 0.3
const SLOW_TAU = 86_400

const clamp01 = (value: number): number => Math.min(1, Math.max(0, value))

/** 昼夜曲线：凌晨 3:30 最困，下午 15:30 最清醒（谷底）。返回 0..1。 */
export function circadianAt(date: Date): number {
  const hour = date.getHours() + date.getMinutes() / 60
  // 相位 3.5 表示凌晨 3:30 最困；余弦取 + 号，15:30 落在谷底。
  return clamp01(0.5 + 0.45 * Math.cos(((hour - 3.5) / 24) * Math.PI * 2))
}

/**
 * 困意五因子：时间 0.70 + 活动 0.15 + 睡眠债 0.10 + 情绪 0.025 + 人格 0.025。
 *
 * 权重取自旧项目 `tiredness.py:538-555` 的实测公式，它把这个配方跑通了；
 * 我们只换了输入来源（DSH 没有活动传感器，用"本小时是否说过话"近似）。
 * @param state - 当前状态。
 * @param now - 判定时刻。
 * @returns 0..1 的困意。
 */
export function tirednessOf(state: PersonaState, now: number): number {
  if (state.tirednessOverride !== null) return clamp01(state.tirednessOverride)
  const time = circadianAt(new Date(now))
  // 活动项：离上次推进越久越"静"，静久了反而更困。
  const idleHours = Math.min((now - state.at) / 3_600_000, 12)
  const activity = clamp01(idleHours / 12)
  const mood = clamp01((1 - state.pad.pleasure) / 2)
  const personality = 0.5
  return clamp01(0.70 * time + 0.15 * activity + 0.10 * state.bio.sleepDebt + 0.025 * mood + 0.025 * personality)
}

/**
 * 推进状态到 `now`：PAD 指数回归基线，疲劳累积，睡眠债缓慢偿还。
 *
 * 只做一件事：让状态随时间自然变化。人的情绪会自己淡下去，这就是它。
 * @param state - 上一刻的状态。
 * @param now - 当前时间戳。
 * @returns 新状态（不可变）。
 */
export function advance(state: PersonaState, now: number): PersonaState {
  const dt = Math.max(0, (now - state.at) / 1000)
  if (dt === 0) return state
  const slow = 1 - Math.exp(-dt / SLOW_TAU)
  const baseline = { pleasure: 0.1, arousal: 0.2, dominance: 0.1 }
  const pad: Pad = {
    pleasure: state.pad.pleasure + (baseline.pleasure - state.pad.pleasure) * slow,
    arousal: state.pad.arousal + (baseline.arousal - state.pad.arousal) * slow,
    dominance: state.pad.dominance + (baseline.dominance - state.pad.dominance) * slow,
  }
  // 疲劳 0.08/h 单调增长（physiological_updater.py:58-79），睡眠债只由睡眠偿还。
  const fatigue = clamp01(state.bio.fatigue + (0.08 / 3600) * dt)
  const next: PersonaState = { ...state, pad, bio: { ...state.bio, fatigue }, at: now, tirednessOverride: state.tirednessOverride }
  return { ...next, bio: { ...next.bio, tiredness: tirednessOf(next, now) } }
}

/** 一次情绪刺激：把当前 PAD 拉向刺激值（快时间常数的稳态结果）。 */
export const fastTau = FAST_TAU

export function stimulate(state: PersonaState, target: Pad, at: number): PersonaState {
  return {
    ...state,
    pad: {
      pleasure: target.pleasure,
      arousal: target.arousal,
      dominance: target.dominance,
    },
    at,
  }
}

const registry = new Map<string, PersonaState>()

/** 测量用默认覆盖：设了之后，新建的人格也直接取这个困意值。 */
let defaultTiredness: number | null = null

/** 设置/清除默认困意覆盖（测量专用）。 */
export function setDefaultTiredness(value: number | null): void {
  defaultTiredness = value === null ? null : clamp01(value)
  for (const agentId of registry.keys()) {
    registry.set(agentId, overrideTiredness(agentId, value))
  }
}

/** 取某个 agent 的人格状态（首次访问给默认值）。 */
export function personaOf(agentId: string): PersonaState {
  const existing = registry.get(agentId)
  if (existing !== undefined) return existing
  const seed: PersonaState = {
    pad: { pleasure: 0.1, arousal: 0.2, dominance: 0.1 },
    bio: { tiredness: defaultTiredness ?? 0.2, fatigue: 0.2, sleepDebt: 0.1 },
    at: Date.now(),
    tirednessOverride: defaultTiredness,
  }
  registry.set(agentId, seed)
  return seed
}

/**
 * 只读窥视：**不创建**状态。
 *
 * `personaOf()` 会顺手种一条默认人格——recall 只是想知道"现在累不累"，
 * 不该因此给某个 agent 凭空建一个情绪体（`agentId` 为空串时更糟）。
 * @param agentId - agent 标识。
 * @returns 现有状态，或 undefined（调用方退回基线）。
 */
export function peekPersona(agentId: string): PersonaState | undefined {
  if (agentId === '') return undefined
  return registry.get(agentId)
}

/** 写入状态（推进 / 测量覆盖都走这里）。 */
export function setPersona(agentId: string, next: PersonaState): PersonaState {
  registry.set(agentId, next)
  return next
}

/** 测量用：把某个 agent 的困意钉死，或解除（传 null）。 */
export function overrideTiredness(agentId: string, value: number | null): PersonaState {
  const state = personaOf(agentId)
  const next: PersonaState = {
    ...state,
    tirednessOverride: value === null ? null : clamp01(value),
    bio: { ...state.bio, tiredness: value === null ? tirednessOf(state, Date.now()) : clamp01(value) },
  }
  return setPersona(agentId, next)
}

/** 所有已知状态，仅供只读探针。 */
export function personaSnapshot(): ReadonlyArray<{ agentId: string; state: PersonaState }> {
  return [...registry.entries()].map(([agentId, state]) => ({ agentId, state }))
}

/** 测量用：强制 maxTokens（null 表示按状态算）。 */
let forcedMaxTokens: number | null = null

/** 设置/清除强制 maxTokens（消融实验专用）。 */
export function setForcedMaxTokens(value: number | null): void {
  forcedMaxTokens = value
}

/** 生成参数：今天能落地的部分（maxTokens），以及将来接温度的位置。 */
export interface GenerationParams {
  readonly maxTokens: number
  readonly terse: boolean
  readonly temperature: number
}

/**
 * 由状态合成生成参数。
 *
 * `maxTokens` 分档照 `executor.py:4726-4738`：越累越短。
 * `temperature` 现在**传不下去**（DSH 的 AgentOptions 没有这个字段），
 * 所以它只是算出来给人看、并留给 V2 的中间件用。
 * @param state - 当前人格状态。
 * @returns 本轮参数。
 */
export function generationParams(state: PersonaState): GenerationParams {
  const tired = state.bio.tiredness
  /**
   * 分档**必须留足下限**。
   *
   * 之前最累一档是 120 —— 对话里一句话就被截断，用户看到的是
   * "已达到输出 token 上限，回答被截断"。**人格不该把人话说一半掐掉。**
   * "累了说短一点"改由提示词引导，硬上限只做兜底（防止长篇大论），
   * 下限 1024 保证任何一轮都能把话说完。
   */
  const natural =
    tired > 0.75 ? 1024 :
    tired > 0.5 ? 1536 :
    state.pad.arousal > 0.7 ? 2560 : 2048
  const maxTokens = Math.max(1024, forcedMaxTokens ?? natural)
  const temperature = Math.min(1.2, Math.max(0.25, 0.55 + state.pad.pleasure * 0.10 + state.pad.arousal * 0.08 - Math.max(0, tired - 0.6) * 0.7))
  return { maxTokens, terse: tired > 0.7, temperature }
}

/**
 * 写进提示词的那一段。
 *
 * 只描述状态，不给答案——状态该"影响"模型，不该"替它说话"。
 * @param state - 当前人格状态。
 * @returns 一段中文，带在 system prompt 里。
 */
export function renderBio(state: PersonaState): string {
  const tired = state.bio.tiredness
  const lines = [
    '## 生理状态',
    `- 困意：${tired.toFixed(2)}（0 清醒，1 撑不住）`,
    `- 疲劳：${state.bio.fatigue.toFixed(2)}`,
    tired > 0.7 ? '- 你现在很累：说话短，不铺陈，重要的事留一句就够。' :
    tired > 0.5 ? '- 你有点累：可以少说两句，但别漏关键信息。' :
    '- 你精神还好：可以正常把话说完整。',
  ]
  return lines.join('\n')
}
