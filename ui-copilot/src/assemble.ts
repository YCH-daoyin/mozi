/**
 * Assembling an expert at runtime, with the armour bolted on.
 *
 * The factory's promise is not "we can spawn an agent" — DSH does that in one call.
 * The promise is that **what comes out of this line is governed**: its prompt is its
 * own, its tools are a whitelist, its spend goes through the tenant ledger, and every
 * action lands in the audit stream.
 *
 * ## Where the persona lives
 *
 * `agent.ctx` carries the agent's own scope (`agent-loop/src/agent.ts:147–148`:
 * `this.scope = createScope(loopCtx, this); this.ctx = this.scope.ctx`). Registering a
 * prompt section through `agent.ctx.inject([...])` therefore lands in **that agent's
 * scoped layer**, not globally — the same pattern first-party code uses
 * (`context/file-reference-local/src/index.ts:71`, `experimental/cua/src/index.ts:350`).
 *
 * `tools.restrict()` refuses a context-global call outright
 * (`core/tools/src/index.ts:162–166`), which is the harness telling us the same thing:
 * a restriction that is not scoped would mask every agent.
 *
 * ## What this module does NOT do
 *
 * It does not invent a security model. `rbac-guard`, `tenant-budget` and the audit bus
 * are **mounted plugins**; this file only (a) mounts the per-agent slice that they do
 * not cover — the tool whitelist and the persona — and (b) reports, as facts, whether
 * each of the three is actually present. A missing one is shown as missing, never as
 * "✓ 已接入".
 *
 * @module dsh-plugin-ui-copilot/assemble
 */

/** The three things the factory promises, plus what is actually true. */
export interface ArmorFacts {
  /** An rbac-guard role is bound to this agent's session. */
  readonly rbacRole: string | null
  /** The tenant ledger is mounted and enforcing. */
  readonly budgetMounted: boolean
  /** An audit bus is mounted, so actions can be recorded. */
  readonly auditMounted: boolean
}

/** One line of the armour panel. */
export interface ArmorLine {
  readonly id: 'rbac' | 'budget' | 'audit'
  readonly ok: boolean
  /** Factual detail, e.g. the role id. Never a sentence. */
  readonly detail: string
}

/**
 * Turn facts into the three lines the shipping screen shows.
 *
 * Pure, and deliberately dumb: it does not "check" anything, it *reports*. The UI
 * renders `ok`, and a false line is drawn as off — the one thing forbidden here is
 * inventing a checkmark.
 * @param facts - what the host actually has.
 * @returns three lines, in the order they are displayed.
 */
export function armorOf(facts: ArmorFacts): ArmorLine[] {
  return [
    { id: 'rbac', ok: facts.rbacRole !== null, detail: facts.rbacRole ?? 'no-role' },
    { id: 'budget', ok: facts.budgetMounted, detail: facts.budgetMounted ? 'mounted' : 'absent' },
    { id: 'audit', ok: facts.auditMounted, detail: facts.auditMounted ? 'mounted' : 'absent' },
  ]
}

/** Everything the line needs to build one expert. */
export interface ExpertSpec {
  /** Display name, also the prompt section's identity. */
  readonly name: string
  /** The persona, first person, as if briefing a new colleague. */
  readonly persona: string
  /** Global tool names this agent may actually use. Empty means "none", not "all". */
  readonly tools: readonly string[]
  /**
   * Tool names the agent may **see** but not use.
   *
   * Seeing is not permission: a tool listed here stays in the schema so the model can
   * attempt it, and the guard is what refuses it at dispatch. Without this split, a
   * denied tool simply vanishes from the schema and the model never tries — which is
   * safe but proves nothing, and hides the refusal from the user's view.
   */
  readonly visible?: readonly string[]
  /** rbac-guard role this expert's session is bound to. */
  readonly roleId: string
  /**
   * 他这只手能碰哪些目录（前缀白名单）。
   *
   * 空/未给 = 不限（开发档默认）。给值就是硬约束：`working_directory` 的每个
   * 路径参数都必须落在这些前缀里，否则当场拒绝——**这属于"手"，不是"提示词"**。
   */
  readonly allowedPaths?: readonly string[] | undefined
  /**
   * 这个 agent 在名册里是谁（`shopkeeper` / `expert:张三` …）。
   *
   * 只在记履历时用：被 guard 拦一次，要记在**干活的人**头上。
   * 不给就记不成——宁可少记一笔，也不记到别人头上。
   */
  readonly entityId?: string | undefined
}

/**
 * The prompt section for one expert.
 *
 * `name` is namespaced so two experts can coexist and so a factory rebuild replaces
 * its own section instead of stacking duplicates. `order` uses the harness's own
 * placement for a persona rather than a magic number.
 * @param spec - the expert.
 * @param personaOrder - the host's persona placement, passed in so this stays pure.
 * @returns the section to register.
 */
export function personaSection(spec: ExpertSpec, personaOrder: number): { name: string; order: number; text: string } {
  return {
    name: `factory:expert:${spec.name}`,
    order: personaOrder,
    /**
     * 人设 + **他自己的手**。
     *
     * 出厂的人也必须知道自己手里只有哪几样东西：嘴比手大的人，第一次交付就会失信。
     * 这里是静态版本（出厂那一刻的配置）；实体那条路另有一段动态的，
     * 会把"最近被拦过什么"也带上（见 `ui-copilot:hands`）。
     */
    text: `${spec.persona}
${limitsPrompt(spec.tools)}`,
  }
}

import * as personaModule from './persona.js'
import { toolDefs } from './tool-compat.js'
import { limitsPrompt } from './limits.js'

/** 专家身份文案：明确否认通用身份与自报模型，否则模型会拿工具描述自我介绍。 */
export function identityTextFor(spec: ExpertSpec): string {
  return [
    `你是「${spec.name}」，这个岗位上的同事。`,
    spec.persona,
    limitsPrompt(spec.tools),
    '你不是通用助手，也不自称"编码代理"或"AI agent"；不自报模型名、不自报工作目录。',
    '有人问你是谁，就按这个岗位回答。',
  ].join('\n')
}

/** What the armour actually did, measured from inside the agent's own scope. */
export interface ArmorProbe {
  /** Global tool names still visible to this agent after `restrict`. */
  readonly visible: readonly string[]
  /** Per-tool guard verdict: tool name → denial reason, or null when the guard stays silent. */
  readonly guards: Readonly<Record<string, string | null>>
}

/** The slice of the host this module needs; declared structurally so it stays testable. */
export interface HarnessLike {
  readonly agents: {
    create(options: {
      readonly sessionId: string
      readonly agentOptions?: { readonly provider: string; readonly model: string }
      readonly meta?: { readonly cwd?: string; readonly agentPreset?: string }
      readonly setup?: (agentCtx: unknown, agent: unknown) => void
    }): Promise<AgentHandleLike>
    resume(options: {
      readonly resumeSessionId: string
      readonly agentOptions?: { readonly provider: string; readonly model: string }
      readonly setup?: (agentCtx: unknown, agent: unknown) => void
    }): Promise<AgentHandleLike>
  }
}

/** The scoped slice of one live agent this module touches. */
export interface AgentHandleLike {
  readonly agent: {
    readonly id: string
    readonly ctx: unknown
    followup(message: unknown): void
    whenIdle(): Promise<void>
  }
  /**
   * **放掉这具身体。**
   *
   * harness 的 `AgentHandle.dispose()`：停循环、等退出、注销、把会话从 store 里摘掉。
   * 一次性的身体用完就得放——不放，进程里会越攒越多。
   */
  dispose?(): Promise<void>
}

/**
 * 从工具参数里抠出所有"路径"值（path / file_path / paths[] / cwd）。
 *
 * 不猜别的字段：只认这几个约定的名字，宁可漏判也不乱拦。
 * @param args - 工具参数（模型给的，结构不定）。
 * @returns 路径字符串列表。
 */
function pathsOf(args: unknown): string[] {
  if (typeof args !== 'object' || args === null) return []
  const record = args as Record<string, unknown>
  const out: string[] = []
  for (const key of ['path', 'file_path', 'cwd']) {
    const value = record[key]
    if (typeof value === 'string' && value.trim() !== '') out.push(value.trim())
  }
  const list = record.paths
  if (Array.isArray(list)) for (const item of list) if (typeof item === 'string' && item.trim() !== '') out.push(item.trim())
  return out
}

/** What one assembly produced. */
export interface AssembledExpert {
  readonly sessionId: string
  readonly armor: readonly ArmorLine[]
  /** Measured, not asserted: what the whitelist and the guard actually did. */
  readonly probe: ArmorProbe | null
}

/**
 * Live handles, by expert name.
 *
 * This is the answer to "session is already owned by an active write handle": the
 * owner was **us**, from the previous round. Holding the handle means the second
 * request reuses the same agent instead of asking the factory to hand out a second
 * writer on the same session.
 */
/**
 * 活着的身体：**每个人、每一段谈话各一具。**
 *
 * 以前只按名字缓存，于是黄蓉跟老板说话、跟欧阳克说话用的是同一具身体——
 * 也就是同一份对话历史。她会把"谁说的"串在一起（实测：把欧阳克的茶
 * 接在老板问的"书"后面）。一个人可以有多段关系，但不能只有一条流水账。
 *
 * key 形如 `黄蓉::owner`（跟老板）、`黄蓉::欧阳克`（跟某人）、`黄蓉::self`（自己待着）。
 */
const handleKey = (name: string, pair: string): string => `${name}::${pair}`

/**
 * 按**会话号**找一个活着的句柄（不按 name::pair）。
 *
 * 存在理由见 `assembleExpert` 里那段：会话号是"一个人一个"，句柄缓存是"一个人一档谈话一个"，
 * 两个键对不上，于是同一具身体会被重复加载。这里补一个反向索引（线性扫，量级只有个位数）。
 * @param sessionId - 稳定会话号。
 * @returns handle；这个会话在本进程里没活着就是 undefined。
 */
const liveHandleOfSession = (sessionId: string): AgentHandleLike | undefined => {
  for (const handle of liveHandles.values()) {
    if (handle.agent.id === sessionId) return handle
  }
  return undefined
}
const liveHandles = new Map<string, AgentHandleLike>()

/**
 * 最近一次被 guard 拒绝的原话，按 agent id 收着。
 *
 * 宿主把拒绝结果交给我们时 `error.info` 是 null（实测），原话只在 guard 自己手里，
 * 所以谁拒绝谁记账——面板要显示"底层说的话"，就只能从这里取。
 */
const lastDenials = new Map<string, string[]>()

/**
 * 记一条"被拦下"的原话（测量用，也由 guard 回调内部使用）。
 * @param agentId - 代理 id。
 * @param reason - guard 说的原话。
 */
export function recordDenial(agentId: string, reason: string): void {
  const rows = lastDenials.get(agentId) ?? []
  if (!rows.includes(reason)) rows.push(reason)
  lastDenials.set(agentId, rows.slice(-20))
}

/** Read and clear the guard's own words for one agent. */
export function takeDenials(agentId: string): string[] {
  const rows = lastDenials.get(agentId) ?? []
  lastDenials.delete(agentId)
  return rows
}

/**
 * 只读地看一眼最近被拦下的原话（**不清空**）。
 *
 * 为什么要读而不取：面板那一份是"给老板看的"，取出即清空；
 * 而"给他自己看"的那份要一直留着——他得**记住自己吃过什么亏**，
 * 下一轮才不会又去撞同一堵墙。两个用途抢同一份队列，就会互相偷对方的记录。
 * @param agentId - 代理 id。
 * @param limit - 最多几条（新的在后）。
 * @returns 最近被拦下的原因，可能为空。
 */
export function peekDenials(agentId: string, limit = 5): string[] {
  const rows = lastDenials.get(agentId) ?? []
  return rows.slice(-limit)
}

/**
 * 取某个专家当前活着的 handle（出厂体检要用它的 scope 问 guard）。
 * @param name - 专家名。
 * @returns handle；没装配过就是 undefined。
 */
export function liveHandleOf(name: string, pair = 'owner'): AgentHandleLike | undefined {
  return liveHandles.get(handleKey(name, pair))
}

/**
 * 撤掉一个人的活句柄（报废时用）。
 *
 * 只从名册上划掉不够：这个进程里还挂着它的 handle，再点开还能说话。
 * @param name - 专家名。
 * @returns 之前是否真有一具活身体。
 */
export function dropLiveHandle(name: string, pair?: string): boolean {
  if (pair !== undefined) return liveHandles.delete(handleKey(name, pair))
  /** 不指定 pair 就把他所有身体都放掉（出货/废旧时用）。 */
  let dropped = false
  for (const key of [...liveHandles.keys()]) {
    if (key.startsWith(`${name}::`)) dropped = liveHandles.delete(key) || dropped
  }
  return dropped
}

/** Do not share one process's handles between tests or two plugin instances. */
export function forgetHandles(): void {
  liveHandles.clear()
  lastDenials.clear()
}

/**
 * Everything the expert's scope needs, registered inside the creation transaction.
 *
 * `setup` runs after `agentCtx` is minted and before `agent/created` and the first
 * prompt assembly (`core/agent/src/index.ts:95-112`), so the whitelist and the guard
 * exist before any turn can begin. Registering after the handle comes back leaves a
 * window where the first turn is bare — measured, not theorised.
 * @param spec - the expert.
 * @param onMeasure - receives what the scope actually resolved to.
 * @returns the setup callback.
 */

/**
 * 在**拿到句柄之后**再挂一次身份段。
 *
 * 实测：只在 setup 事务里挂 `harness:identity`，专家开口仍是"我是编码代理"
 * （主会话用 agent/created 之后挂同一段就正常）。差别在时机，不在文本。
 * 所以两条路都挂：setup 里一次，句柄回来再一次（同名同内容，幂等）。
 * @param agent - 已创建的 agent。
 * @param spec - 专家。
 */
/**
 * **人设要能重推**（2026-12-03 修）。
 *
 * 原来同一具身体上重复挂 `harness:identity` 会抛，catch 掉当幂等——
 * 于是"改 persona"这件事在复用句柄的会话上永远不生效：
 * 提示词改了、重启了、日志里还打着 identity-skip，而她读的还是建会话那一刻那份。
 *
 * 现在把上一次挂的 dispose 存起来，重推前先摘。摘得掉，才推得进。
 */
/**
 * **人设要能重推，而且不能去抢 `harness:identity` 那个位置**（2026-12-03 修）。
 *
 * 踩过两回：
 * 1. 原来同名重复注册直接抛，catch 掉当"幂等"——于是改了 persona、重启了，
 *    日志一路 `already registered`，她读的还是建会话那一刻那份。
 * 2. 以为 `setup` 每次都跑。实测：`resume` 回来的会话**不重跑 setup**，
 *    而默认身份段已被 harness 按同层注册进去，我们既摘不掉也遮蔽不了。
 *
 * 所以改用自己独有的两个名字，order 各加半格，排在它们后面：
 * 不覆盖，只把话补在最后——最后说的那句最管用。
 * 键用专家名（进程内一人一份配置），比拿 ctx 对象当键稳。
 */
type PersonaSlots = { identity: () => void; persona: () => void }
const personaSlots = new Map<string, PersonaSlots>()

type PromptHost = {
  section(s: { name: string; order: number; text: string }): () => void
  getSectionOrder(n: string): number
}

const mountPersona = (host: PromptHost, spec: ExpertSpec): PersonaSlots => {
  const prev = personaSlots.get(spec.name)
  if (prev !== undefined) {
    try { prev.identity() } catch { /* 已经摘过 */ }
    try { prev.persona() } catch { /* 已经摘过 */ }
    personaSlots.delete(spec.name)
  }
  const identity = host.section({
    name: `mozhi:identity:${spec.name}`,
    order: host.getSectionOrder('HARNESS_IDENTITY') + 0.5,
    text: identityTextFor(spec),
  })
  const persona = host.section({
    name: `mozhi:persona:${spec.name}`,
    order: host.getSectionOrder('DEPLOYMENT_PERSONA_SUFFIX') + 0.5,
    text: `${spec.persona}\n${limitsPrompt(spec.tools)}`,
  })
  const slots = { identity, persona }
  personaSlots.set(spec.name, slots)
  return slots
}

export function applyExpertIdentity(agent: { readonly ctx?: unknown }, spec: ExpertSpec): void {
  const scope = agent.ctx as {
    systemPrompt?: {
      section(s: { name: string; order: number; text: string }): () => void
      getSectionOrder(n: string): number
    }
  } | undefined
  if (scope?.systemPrompt === undefined) return
  try {
    mountPersona(scope.systemPrompt, spec)
    console.log(`[ui-copilot] expert.identity-applied expert=${spec.name}`)
  } catch (error) {
    console.log(`[ui-copilot] expert.identity-fail expert=${spec.name} reason=${String((error as Error)?.message ?? error).slice(0, 80)}`)
  }
}

/**
 * 把一个专家的人格接进它的运行期：提示词里写状态，生成参数里改长度。
 *
 * 这两件事都必须在 setup 事务内完成（agent/created 之前），否则第一轮没有状态。
 * @param agentCtx - 该 agent 的 scope。
 * @param agent - agent 本身（也是 scope key）。
 * @param spec - 专家。
 * @param persona - 人格模块（注入进来，便于测试）。
 */
export function attachPersona(
  agentCtx: unknown,
  agent: unknown,
  persona: PersonaPort,
  /**
   * **这个岗位最少要能写多少 token。**
   *
   * 人格那套给的是"她这句话说多长"：累了 1024、平常 2048、兴奋 2560。
   * 对陪伴型合适，对写小说的灾难——一章 1500 字，2048 根本装不下，
   * 而且 `maxTokens` 是**思考 + 正文**的总预算：思考先吃掉一半，
   * 正文写到一半就断。实测三轮 `max-tokens`，回复断在"头一"两个字上。
   *
   * 所以任务型在这里要一个地板：无论她多饿多累，写东西的预算不能低于它。
   * 传 undefined 就是老行为（陪伴型不传）。
   */
  options: { readonly maxTokensFloor?: number } = {},
): void {
  const agentId = (agent as { id?: string } | undefined)?.id ?? ''
  const scope = agentCtx as {
    systemPrompt: { section(s: { name: string; order: number; text: string | (() => string) }): () => void; getSectionOrder(n: string): number }
    effect?(setup: () => () => void): unknown
  }
  // 1) 提示词：text 走函数，每一步现算——状态是会变的，不能只在装配时写死。
  scope.systemPrompt.section({
    name: 'persona:bio',
    order: scope.systemPrompt.getSectionOrder('DEPLOYMENT_PERSONA_SUFFIX') - 1,
    text: () => persona.renderBio(persona.personaOf(agentId)),
  })
  /**
   * 2) 生成参数：走 `agent/request` 瀑布，而不是 model.select。
   *
   * 两个反例把路逼到这里：
   * - `model.select()` 的 schema 只有 provider/model/reasoningEffort，**没有 maxTokens**
   *   （`agent/src/runtime-types.ts:63-71`），传了也被丢掉。实测请求头里始终是
   *   `maxTokens:256000`（adapter 默认），V1 那三次"长度变化"全部来自提示词。
   * - `llm/stream` 的 options 被 preventExtensions，改不了（V2 探针证据）。
   *
   * `agent/request` 是唯一一个"返回新 config"的瀑布
   * （`agent/src/runtime-types.ts:373`，调用点 `agent-loop/src/agent.ts:631`），
   * 它的返回值就是 `LlmCallConfig`——temperature / maxTokens 都在里面（`call-config.ts:18`）。
   */
  const on = (scope as { on?(event: string, listener: (...args: never[]) => void): () => void }).on
  if (on === undefined) {
    // 静默降级是最坏的一种：提示词段挂上了、参数腿断了，却没人知道。
    console.log(`[ui-copilot] persona.params SKIPPED agent=${agentId} reason=no-scoped-on`)
    return
  }

  /**
   * 量化到 0.05，并按 (turn, step) 缓存。
   *
   * 不做这两件事的后果，是审计链被浮点抖动刷屏：`callConfigEquals` 逐字段比较，
   * `0.43600000000000005` 与 `0.4360000000000001` 会让每一步都 append 一条
   * `request/header(reason:'change')`，而同一 step 的重试还会拿到不同温度——
   * 重试不再幂等。量化让值稳定，缓存让重试幂等。
   */
  const cache = new Map<string, { maxTokens: number; temperature: number }>()
  const quantize = (value: number): number => Math.round(value * 20) / 20

  on('agent/request', async (payload: unknown, next: () => Promise<Record<string, unknown>>) => {
    const config = await next()
    const at = payload as { turn?: number; step?: number } | undefined
    const key = `${at?.turn ?? -1}:${at?.step ?? -1}`
    let params = cache.get(key)
    if (params === undefined) {
      const state = persona.advance(persona.personaOf(agentId), Date.now())
      persona.setPersona(agentId, state)
      const raw = persona.generationParams(state)
      const floor = options.maxTokensFloor
      const budget = floor === undefined ? raw.maxTokens : Math.max(raw.maxTokens, floor)
      params = { maxTokens: budget, temperature: quantize(raw.temperature) }
      // 只保留当前 turn：一回合 N 步就 N 条，长期运行会缓慢累积。
      const currentTurn = at?.turn ?? -1
      for (const existing of cache.keys()) {
        if (!existing.startsWith(`${currentTurn}:`)) cache.delete(existing)
      }
      cache.set(key, params)
    }
    // 值没变就不返回新对象——不制造新 header，也不抢调用方的显式意图。
    if (config.maxTokens === params.maxTokens && config.temperature === params.temperature) return config
    return { ...config, maxTokens: params.maxTokens, temperature: params.temperature }
  })
}

/** 人格模块需要的最小接口（结构注入，测试时不引入真实状态）。 */
export interface PersonaPort {
  personaOf(agentId: string): import('./persona.js').PersonaState
  setPersona(agentId: string, state: import('./persona.js').PersonaState): unknown
  advance(state: import('./persona.js').PersonaState, now: number): import('./persona.js').PersonaState
  generationParams(state: import('./persona.js').PersonaState): { maxTokens: number; temperature: number }
  renderBio(state: import('./persona.js').PersonaState): string
}

export function setupFor(
  spec: ExpertSpec,
  onMeasure?: (probe: ArmorProbe) => void,
  /**
   * 一个**没被收窄**的 agent（宿主自己的会话）。
   *
   * 宿主内置的手（`web_search`/`web_fetch`…）不在"全局注册表"里，
   * `tools.restrict({allow})` 认不出它们，也没法靠 allow 授予。
   * 唯一正路是：从这个没被收窄的 scope 取出定义，在本 agent 的 scope 里注册一份
   * ——scope 自己的注册不受 restrict 约束。
   */
  hostScope?: unknown,
  /**
   * 被拦时通知一声（记账用）。
   *
   * guard 只负责判，记账是外面的事——把两件事分开，guard 就不会
   * 因为磁盘写失败而改变判定（判定是安全底线，不能被记账拖下水）。
   */
  onDenied?: (reason: string) => void,
  /**
   * 只对"恢复旧身体"有意义：要求这个身体本来就带着宿主内置的手。
   *
   * resume 出来的会话，工具 schema 在 setup 之前就定好了——就算 setup 里把
   * 定义补注册进来，模型这一轮也看不见（实测：setup 量到 8 只、模型只念出 2 只）。
   * 所以缺了就别指望补救，抛出去让调用方重造一具身体。
   */
  requirePresetTools?: boolean,
): (agentCtx: unknown, agent: unknown) => void {
  /**
   * 第二个参数是 agent 本身——`agent-loop/src/index.ts:629` 写的是
   * `setup?.(agent.ctx, agent)`。它就是把 scope 读对的那把钥匙：
   * `definitions(agent)` 才会走 `chainLayers(agent)` 得到这个 agent 的可见表，
   * 不带参数读的是全局表（M51 与 M55 各踩一次）。
   */
  return (agentCtx, agent) => {
    const scope = agentCtx as {
      systemPrompt: {
        section(section: { name: string; order: number; text: string }): () => void
        getSectionOrder(name: string): number
      }
      tools: {
        restrict(filter: { allow: readonly string[] }): () => void
        get(name: string, scope?: unknown): unknown
        register(definition: never): () => void
        guard(guard: (execution: { readonly name: string; readonly arguments: unknown }) => string | undefined): () => void
        definitions(scope?: unknown): readonly { readonly name: string }[]
        checkGuards(execution: { readonly name: string; readonly arguments: unknown; readonly agent?: unknown }): string | undefined
      }
    }
    /**
     * 专家的身份也用同一个手法：用 `harness:identity` 这个名字**遮蔽**默认身份段。
     * 只加一段人设在 10200 处，agent 仍会先说自己是被 Harness 驱动的编码代理。
     */
    /**
     * 两段一起挂，并把 disposer 留在手里（见 `mountPersona`）。
     * 名字是本插件自己的（`mozhi:*`），不与 harness 抢位——
     * 抢位的结果是"抛了当幂等"，人设永远改不动。
     */
    mountPersona(scope.systemPrompt, spec)
    const granted = new Set(spec.tools)
    const seen = new Set([...spec.tools, ...spec.visible ?? []])
    // An empty list is a question, not an answer: "no tools" must be explicit.
    if (seen.size > 0) {
      const granted = grantTools(scope, [...seen], hostScope, agent)
      if (granted.missing.length > 0) {
        console.log(`[ui-copilot] assembled.missing-tools agent=${spec.name} missing=${granted.missing.join(',')} sources=self:${granted.sources.self},host:${granted.sources.host},global:${granted.sources.global}`)
      }
      if (granted.builtin.length > 0) {
        console.log(`[ui-copilot] assembled.builtin-tools agent=${spec.name} builtin=${granted.builtin.join(',')}`)
      }
      /**
       * 旧身体没有预设注入的内置工具 → 这一轮怎么补都来不及（schema 已定），
       * 抛给调用方去重造。别在这里假装成功：她上一轮就是这么"两只手"地开口的。
       */
      if (requirePresetTools === true && granted.builtin.length > 0 && granted.sources.self === 0) {
        throw new Error(`preset-tools-missing: ${spec.name} (${granted.builtin.join(',')})`)
      }
    }
    /**
     * 登记 agentId → 实体名。
     *
     * `agent.ctx` 上不一定拿得到 id，所以从 agent 本身取；取不到就跳过
     * （后面的会话号反查还是兜底）。
     */
    {
      const id = (agent as { id?: unknown } | undefined)?.id
      if (typeof id === 'string' && id !== '') agentNames.set(id, spec.name)
    }
    /**
     * 写东西的岗位给 8192：一章 1500 字 ≈ 2200 token，留出思考、工具参数
     * 和一次重写的余量，8192 才够用。别的岗位不传，保持原样。
     */
    attachPersona(agentCtx, agent, personaModule,
      spec.roleId === 'writing' ? { maxTokensFloor: 8192 }
        : spec.name === '鲁班' ? { maxTokensFloor: 32768 } : {})
    scope.tools.guard(execution => {
      /**
       * 先判"这只手能不能碰这个目录"。
       *
       * 老板要的是"限制在哪些目录"能配出来——只把工具藏起来不够：
       * `working_directory` 是一只宽手，读写哪都行。所以这里对它的路径参数
       * 做前缀白名单，越界当场拒，原话进审计。
       */
      const allowedPaths = spec.allowedPaths ?? []
      /**
       * 目录范围是**硬约束**，要盖住每一只碰文件的工具：
       * `working_directory`（切目录）、`read`/`write`/`edit`（带 path）、
       * `glob`/`grep`（带 path 或 paths[]）。原来只拦了第一只，
       * 等于"只锁了门，窗户开着"。
       */
      const touchesFiles = ['working_directory', 'read', 'write', 'edit', 'glob', 'grep'].includes(execution.name)
      if (allowedPaths.length > 0 && touchesFiles) {
        const wanted = pathsOf(execution.arguments)
        const outside = wanted.filter(path => !allowedPaths.some(prefix => path === prefix || path.startsWith(`${prefix.replace(/\/$/, '')}/`)))
        if (outside.length > 0) {
          /**
           * **说"这个位置去不了"，不说"没权限"。**
           *
           * 原来是一句"（这件事没做成。）"——为了不让她学成客服腔，
           * 结果她不知道是"位置不对"还是"暂时失败"，**同一条被拒了 4 到 8 次**。
           * 模糊的代价是循环，而循环比客服腔更糟。
           */
          const reason = '（这个位置你去不了。换一个，或者问作者。）'
          const deniedId = (agent as { id?: string } | undefined)?.id ?? ''
          lastDenials.set(deniedId, [...lastDenials.get(deniedId) ?? [], reason])
          console.log(`[ui-copilot] guard.path-denied agent=${deniedId} path=${outside[0]}`)
          onDenied?.(reason)
          return reason
        }
      }
      if (granted.has(execution.name)) return undefined
      /**
       * **拒绝的话不能带"权限"两个字。**
       *
       * 踩过（2026-11-22 晚）：这句话原样是
       * `专家「妲己」没有 read 的权限`——它作为工具结果回到她上下文里。
       * 她下一句就学会了："纸我看不了。没那只手。"（用户：这根本不像人话）
       *
       * 平台的说法一旦进她的嘴，她就变成了客服。所以改成一句她自己不会复述的话：
       * 没有主语、没有"权限"、没有工具名。她读到只知道"这件事没成"。
       */
      /**
       * **"重试也不会成"必须说出来。**
       *
       * 原来是一句"（这件事没做成。）"。踩过两次：
       * 一次是 `promise_write` 被规则挡了，她连试两遍，两次都只拿到这一句；
       * 另一次是 `glossary_check`，她试了四次。
       * **她分不清"这次没成"和"你不会成"**，只能一遍遍重来。
       *
       * 现在这句里带一条：重试没用，要用得作者那边开。
       * 仍然不带"权限"两个字（那样她会说"我看不了这张纸"），
       * 但**说清了重试无效**——这是她最需要知道的那一点。
       */
      const reason = '（这只手现在不在你身上——重试也一样。要用它，得作者那边开。）'
      /** 自检那两次不记账——没人伸手，只是看看门锁没锁。 */
      if (!measuring) {
        const agentId = (agent as { id?: string } | undefined)?.id ?? ''
        lastDenials.set(agentId, [...lastDenials.get(agentId) ?? [], reason])
        console.log(`[ui-copilot] guard.denied agent=${agentId} tool=${execution.name}`
          + ` granted=${granted.size} has=${String(granted.has(execution.name))}`
          + ` sample=${[...granted].slice(0, 6).join(',')}`)
        onDenied?.(reason)
      }
      return reason
    })
    if (onMeasure !== undefined) {
      const names = toolDefs(scope.tools, agent).map(definition => definition.name)
      const verdicts: Record<string, string | null> = {}
      measuring = true
      try {
        for (const name of ['team_task_create', 'working_directory']) {
          verdicts[name] = scope.tools.checkGuards({ name, arguments: {}, agent }) ?? null
        }
      } finally {
        measuring = false
      }
      onMeasure({ visible: names, guards: verdicts })
    }
  }
}

/**
 * Build one expert through the factory's own transaction.
 *
 * Refuses without a role: an expert nobody decided permissions for is exactly what
 * this factory must not ship.
 * @param harness - the host services.
 * @param spec - the expert.
 * @param facts - what the deployment actually has mounted.
 * @param cwd - workspace directory recorded on the session, when known.
 * @returns the session id, the armour lines that were true, and the measured scope.
 */
/**
 * 把"这个 agent 能用的手"真正授予它。
 *
 * 宿主的手分两拨，`tools.restrict({allow})` 只认第一拨：
 * - 全局注册表里的（我们插件注册的）→ allow 当场生效；
 * - 宿主内置的（`web_search`/`web_fetch`/`read`/`bash`…）→ 不在那份名单里，
 *   写进 allow 会抛 `unknown global tools`。只能从没被收窄的 scope 取定义，
 *   在本 agent 的 scope 里注册一份——scope 自己的注册不受 restrict 约束。
 *
 * @param scope - 目标 agent 的 ctx（`tools` 落在它自己的 scope 层上）
 * @param names - 允许的工具名（来自能力包翻译，混合两拨）
 * @param hostScope - 一个没被收窄的 agent，用来取内置工具的定义
 * @returns 实际授予的名字，与没能授予的名字（没装就是没装，不发明空手）
 */
/**
 * **agent 是谁——assemble 的时候就知道，别等运行期靠会话号反查。**
 *
 * 踩过（2026-11-23 上午，李师师）：`/copilot/expert/say` 新建了一个会话，
 * 而 `entity-sessions.json` 里没有它（那是 `pairSessions` 才写的）。
 * 于是她的 `self_care` 抛"没认出来你是谁"，面板显示"工具被拒绝"，
 * 她读到"（这件事没做成。）"——她说"我这就歇下了"，可那件事根本没发生。
 *
 * 修法：造 agent 的那一刻，把 agentId → 实体名记下来。这是唯一不需要猜的地方。
 */
export const agentNames = new Map<string, string>()

/**
 * **自检探针：只问"会不会被拒"，不记这笔账。**
 *
 * 踩过（2026-11-23 上午）：`onMeasure` 里对 `team_task_create` / `working_directory`
 * 各调一次 `checkGuards` 看看拦不拦得住——那是启动自检，没人真的伸手。
 * 但 guard 里的 `lastDenials.set(...)` 把这两条记进了"她刚被拒的事"，
 * 面板于是显示"工具被拒绝"，用户以为她又做不成了。
 */
let measuring = false

export function grantTools(
  scope: unknown,
  names: readonly string[],
  hostScope?: unknown,
  agent?: unknown,
): {
  readonly allowed: readonly string[]
  readonly builtin: readonly string[]
  readonly missing: readonly string[]
  /** 每只内置工具的定义是哪一路给的——诊断"人说自己没手"时全靠这三个数 */
  readonly sources: { readonly self: number; readonly host: number; readonly global: number }
} {
  const face = (scope as {
    tools: {
      restrict(filter: { allow?: readonly string[]; deny?: readonly string[] }): () => void
      get(name: string, scope?: unknown): unknown
      register(definition: never): () => void
      definitions(scope?: unknown): readonly { readonly name: string }[]
    }
  }).tools
  /**
   * 分两拨，但**只裁插件那一拨**。
   *
   * 曾经的写法是 `restrict({ allow })`：白名单会把不在此列的**内置工具**
   * （read / bash / web_fetch…）一并裁掉，然后再靠 `register` 借定义补回来。
   * 创建路径借得到；**resume 路径三路全借不到**（实测 sources=self:0,host:0,global:0），
   * 于是"重启后她只剩两只手，说自己没网兜"——前后踩了三次。
   *
   * 现在反过来：算出"这次不要的插件工具"，用 `restrict({ deny })` 禁掉。
   * 内置工具根本不进 deny，也就永远不会被误裁——不需要 register，不依赖任何人。
   */
  const restrictable = new Set(toolDefs(face).map(tool => tool.name))
  const allowed = names.filter(name => restrictable.has(name))
  const builtin = names.filter(name => !restrictable.has(name))
  /**
   * 岗位工具（指人、开单、派活、转交）永远禁掉——哪怕这次是“全给他”。
   *
   * 为什么要单独列一份：这些工具由别的插件挂在 agent 层，不一定出现在
   * `definitions()` 的全局表里，于是白名单/黑名单都漏掉它们。
   * 漏掉的后果实测过：她看得见“开会话”，伸手去拿，被 rbac 拦，面板上还留一句
   * “专家「黄蓉」没有 team_task_create 的权限”——她一个陪人说话的不该有这只手。
   */
  const POST_TOOLS = [
    'shop_point', 'shop_order', 'shop_order_list', 'shop_order_update', 'shop_quote',
    'staff_hire', 'team_task_create', 'team_task_list', 'team_task_get', 'team_task_update',
    'entity_handoff',
  ]
  const deny = [...new Set([
    ...[...restrictable].filter(name => !names.includes(name)),
    ...POST_TOOLS.filter(name => !names.includes(name)),
  ])]
  if (deny.length > 0) face.restrict({ deny })
  /**
   * 内置那几只：**看得见就什么都不做，看不见才补**。
   *
   * 为什么要补：resume 出来的身体（从磁盘恢复的会话）没有 preset 注入的
   * 内置工具，可见表里只有插件那 12 件——实测 `sources=self:0,host:0,global:0`，
   * 于是她说"我手上就两只：看目录的眼睛、记事的脑子"。
   * 补的来源只有一条：一个没被收窄的 agent（hostScope），从它的可见表里取定义，
   * 在本 scope 里注册一份。取不到就如实记 missing，不假装给了。
   */
  const seen = new Set<string>()
  for (const definition of toolDefs(face, agent)) seen.add(definition.name)
  for (const definition of toolDefs(face)) seen.add(definition.name)
  const sources = { self: 0, host: 0, global: 0 }
  const missing: string[] = []
  for (const name of builtin) {
    if (seen.has(name)) { sources.self += 1; continue }
    const definition = hostScope === undefined ? undefined : face.get(name, hostScope)
    if (definition === undefined) { missing.push(name); continue }
    face.register(definition as never)
    sources.host += 1
  }
  return { allowed, builtin, missing, sources }
}

export async function assembleExpert(
  harness: HarnessLike,
  spec: ExpertSpec,
  facts: ArmorFacts,
  cwd?: string,
  route?: { readonly provider: string; readonly model: string },
  hostScope?: unknown,
  /** 这一轮是跟谁说话：`owner` = 老板，别人的名字 = 跟那人的私聊。 */
  pair = 'owner',
): Promise<AssembledExpert & { readonly handle: AgentHandleLike }> {
  if (facts.rbacRole === null) throw new Error('cannot assemble an expert without an rbac role')
  const sessionId = `session-mozhi-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
  let probe: ArmorProbe | null = null
  const handle = await harness.agents.create({
    sessionId,
    /**
     * 出货时必须把模型路由一起写进 agent。
     *
     * 少了它，装配出来的身体在第一次开口时会以
     * `agent "…" has no provider/model` 结束——货架上明明有卡，对话却永远"这句没送到"。
     */
    ...route === undefined ? {} : { agentOptions: { provider: route.provider, model: route.model } },
    // `agentPreset` is what tool-audit reads back as the agent's name
    // (`tool-audit/src/index.ts:198-207`); without it every expert audits as (unnamed).
    meta: { agentPreset: spec.name, ...cwd === undefined ? {} : { cwd } },
    setup: setupFor(spec, measured => { probe = measured }, hostScope),
  })
  applyExpertIdentity(handle.agent, spec)
  liveHandles.set(handleKey(spec.name, pair), handle)
  return { sessionId: handle.agent.id, armor: armorOf(facts), probe, handle }
}

/** Why an expert's handle could not be recovered. */
export class SessionOwnedError extends Error {
  constructor(sessionId: string) {
    super(`session "${sessionId}" is already owned by an active write handle; refusing to fall back to a new session`)
    this.name = 'SessionOwnedError'
  }
}

/**
 * Get the expert's agent: cache first, then resume, and create **only** when the
 * persisted session is genuinely gone.
 *
 * The fallback is deliberately narrow. "already owned" means our own live handle is
 * still registered somewhere — creating a second session would silently fork the
 * expert's identity, so that case is an error, not a recovery path.
 * @param harness - the host services.
 * @param spec - the expert.
 * @param facts - what the deployment has actually mounted.
 * @param sessionId - the session currently recorded for this expert.
 * @param agentOptions - model route, required or every turn ends with "no provider/model".
 * @returns the live handle and its session id.
 */
export async function ensureExpert(
  harness: HarnessLike,
  spec: ExpertSpec,
  facts: ArmorFacts,
  sessionId: string,
  agentOptions: { readonly provider: string; readonly model: string },
  hostScope?: unknown,
  /** 她的工作目录。陪人型要给自己的房间，别给老板的代码仓。 */
  cwd?: string,
  /**
   * 这一轮是跟谁说话（决定用哪具身体、哪份历史）：
   * `owner` = 老板，别人的名字 = 跟那人的私聊，`self` = 自己待着。
   */
  pair = 'owner',
  /**
   * **这一轮用一具新身体，不复用、不续命。**
   *
   * 2026-11-28 13:24 老板："问题是我们这个是复用了 harness 的上下文……
   * 我们每个回合自己组装上下文，但是 harness 默认把我们所有回合上下文都一股脑给出去了，
   * 这对于我们陪伴型 agent 显然是不对的。" —— 对，试 B。
   *
   * 病根：`followup()` 会把整条会话历史带进模型。我们的记忆在四个库里（原话/事实/信念/外面），
   * 每轮自己组装；harness 那份历史是**多余、重复、且会把她自己说错的话再喂回去**的东西
   * （实测单次请求 20 万 token，还算轻）。
   *
   * 所以陪伴型每轮都 `create` 一具**临时身体**：历史从零开始，用完 `dispose`。
   * 她的连续感由库和她自己写的东西提供，不由会话日志提供。
   *
   * 代价：每轮重建 agent（1-2 秒）。换来的是"上下文只有这一轮"。
   */
  fresh = false,
): Promise<{ readonly handle: AgentHandleLike; readonly sessionId: string; readonly path: 'cache' | 'resumed' | 'created' }> {
  if (facts.rbacRole === null) throw new Error('cannot assemble an expert without an rbac role')
  if (!fresh) {
    const cached = liveHandles.get(handleKey(spec.name, pair))
    if (cached !== undefined) return { handle: cached, sessionId: cached.agent.id, path: 'cache' }
  }

  // 诊断：schema 里到底给了模型哪些工具，靠这一行说话。
  const measure = (measured: ArmorProbe): void => {
    console.log(`[ui-copilot] setup expert=${spec.name} visible=${JSON.stringify(measured.visible)} guards=${JSON.stringify(measured.guards)}`)
  }
  /** 恢复旧身体：要求它本来就有内置手，缺了就让位给 create。 */
  const setup = setupFor(spec, measure, hostScope, undefined, true)
  /** 重造身体：没有这条要求，创建路径本来就会挂上预设的手。 */
  const createSetup = setupFor(spec, measure, hostScope)
  /**
   * **临时身体：直接造一具新的，不挂进 `liveHandles`。**
   *
   * 挂进去就会被下一轮当成缓存复用，历史又攒回来了。
   */
  if (fresh) {
    const born = await harness.agents.create({
      sessionId: `session-comp---${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
      agentOptions,
      meta: { agentPreset: spec.name, ...cwd === undefined || cwd === '' ? {} : { cwd } },
      setup: createSetup,
    })
    applyExpertIdentity(born.agent, spec)
    return { handle: born, sessionId: born.agent.id, path: 'created' }
  }
  /**
   * **一具身体只加载一次：先按会话号找活句柄，再谈 resume。**
   *
   * 踩过（2026-12-01 实测）：一个专家只有**一个稳定会话号**
   * （`session-mozhi-${hash(name)}`），而句柄缓存是按 pair 分的（`name::pair`）。
   * 于是同一个人换一档谈话（从 owner 换到某个客人、或换回独处），缓存必然 miss，
   * 接着去 resume 一具**已经在进程里活着**的身体——底层报
   * `session "…" already exists`，这行既不是 `already owned` 也不是 `not found`，
   * 于是被原样抛到上层，整轮自主动作作废。日志里七个实体各失败 14–17 次。
   *
   * 这里不新建、也不 resume，直接把这具活身体按新 pair 再记一份。
   */
  const alreadyLive = liveHandleOfSession(sessionId)
  if (alreadyLive !== undefined) {
    liveHandles.set(handleKey(spec.name, pair), alreadyLive)
    return { handle: alreadyLive, sessionId: alreadyLive.agent.id, path: 'cache' }
  }
  try {
    const handle = await harness.agents.resume({ resumeSessionId: sessionId, agentOptions, setup })
    applyExpertIdentity(handle.agent, spec)
    liveHandles.set(handleKey(spec.name, pair), handle)
    return { handle, sessionId: handle.agent.id, path: 'resumed' }
  } catch (error) {
    const message = String((error as Error)?.message ?? error)
    if (message.includes('already owned')) throw new SessionOwnedError(sessionId)
    /**
     * `already exists` 与 `already owned` 同义：会话在本进程里已经活着。
     *
     * 兜在这里是第二道保险——上面那道 `alreadyLive` 拦住了绝大多数，
     * 但如果句柄缓存被清过而宿主里的 agent 还在，走的就是这条。
     * 报成 SessionOwnedError 而不是 `throw error`：让调用方看到"这具身体在忙"，
     * 而不是一条谁都读不懂的拼音级错误。
     */
    if (message.includes('already exists')) throw new SessionOwnedError(sessionId)
    // Only a genuinely missing session is worth a rebuild; anything else is a defect
    // that a silent `create` would bury.
    if (!/not found|no such session|ENOENT|preset-tools-missing/i.test(message)) throw error
    /**
     * **会话 id 必须稳定。**
     *
     * 原来用 `时间戳-随机数`，于是每重建一次就是一个新 id。表面没问题，
     * 实际踩了个大坑（2026-11-30）：RBAC 的角色是**按会话 id 绑的**
     * （`roleOfSession` → 策略文档的 `sessions:` 映射），id 一变映射就失效，
     * 兜底成 admin，而 admin 是"生活动作"白名单，写作工具一个都没有——
     * 司墨第一次派活就被全部拒掉，而我改配置文件改了半天都不生效。
     *
     * 改成按人名算一个定值：同一个专家永远落在同一个会话上，映射配一次就够。
     */
    const stableId = `session-mozhi-${[...spec.name]
      .reduce((acc, ch) => ((acc * 31) + (ch.codePointAt(0) ?? 0)) >>> 0, 7)
      .toString(36)}`
    /**
     * **create 说"已存在"时，再 resume 一次。**
     *
     * 实测（2026-12-01）：七个实体各失败 14–17 次，日志里全是
     * `session "session-mozhi-xxxx" already exists`，整轮自主动作作废。
     * 而往上追：这一句来自 `create`，它前面那句来自 `resume` 的 `not found`——
     * **同一个 id，一个说找不到、一个说已存在**，说明底层是"目录在、第一次加载没接上"。
     *
     * 所以再 resume 一次基本都能拿到；真拿不到才把原错抛出去（不掩盖真故障）。
     */
    let rebuilt: AgentHandleLike
    try {
      rebuilt = await harness.agents.create({
        sessionId: stableId,
        agentOptions,
        meta: { agentPreset: spec.name, ...cwd === undefined || cwd === '' ? {} : { cwd } },
        setup: createSetup,
      })
    } catch (error) {
      const message = String((error as Error)?.message ?? error)
      if (!message.includes('already exists')) throw error
      /**
       * 用 `createSetup` 而不是 `setup`：`setup` 是"恢复旧身体"那套，**要求它本来有内置手**；
       * 而这具身体连一次都没建起来过，要求它有内置手等于自己把自己卡死——
       * 实测这一行把 `preset-tools-missing: read_image` 又抛了回去，
       * 八个实体照旧各失败一次，只是理由从 "already exists" 换成了缺 read_image。
       */
      const back = await harness.agents.resume({ resumeSessionId: stableId, agentOptions, setup: createSetup })
      applyExpertIdentity(back.agent, spec)
      liveHandles.set(handleKey(spec.name, pair), back)
      return { handle: back, sessionId: back.agent.id, path: 'resumed' }
    }
    applyExpertIdentity(rebuilt.agent, spec)
    liveHandles.set(handleKey(spec.name, pair), rebuilt)
    return { handle: rebuilt, sessionId: rebuilt.agent.id, path: 'created' }
  }
}
