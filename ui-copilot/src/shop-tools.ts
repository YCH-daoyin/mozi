/**
 * 掌柜的「手」：只在店里用得着的那几样。
 *
 * 他没有文件系统的手（写不了文件、跑不了命令），这不是缺陷，是岗位边界。
 * 但一个**只能靠嘴指路**的掌柜是残废的：他说"点左边那位"，界面不动；
 * 他说"我给您开一单"，什么都不落。所以给他配三样店里的手：
 *
 * - `shop_point`：把用户指到某个真实的东西上（某个人 / 后厂某处 / 货架）；
 * - `shop_order`：把一句需求写成一张**定制单**（货不是他造的，单是他开的）；
 * - `shop_quote`：把方案念成清单（要谁、几样本事、几条引擎），只读不算。
 *
 * 为什么它们不是"平台能力"而是"掌柜这个岗位的配件"：换一个人（律师）就没有这三样。
 * 手是平台给的（注册在这里，白名单写在名册上），用不用、怎么用是业务的事。
 *
 * @module ui-copilot/shop-tools
 */

import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { readMemos, writeMemo } from './shop-memo.js'

/** 一张定制单。 */
export interface ShopOrder {
  readonly id: string
  /**
   * 谁的活。**没有这一栏，所有用户的单子会混在一起**——
   * 事实核验里当场抓到：甲能看见乙开的"私单"。
   */
  readonly user?: string
  /** 用户原话里的需求（不改写）。 */
  readonly want: string
  /** 必须满足的条件（有就写）。 */
  readonly must?: readonly string[]
  readonly at: number
  /** draft = 已落单待造；claimed = 后厂接了；done = 已出厂。 */
  readonly status: 'draft' | 'claimed' | 'done'
}

/** 一次界面动作：让用户"看到"他指的东西。 */
export type ShopAction =
  | { readonly type: 'selectEntity'; readonly entityId: string; readonly why: string }
  /** 花名册变了（请了人/辞了人）：界面该重拉一次左栏。 */
  | { readonly type: 'staffChanged'; readonly why: string }
  | { readonly type: 'openFactory'; readonly room: 'assembly' | 'quality'; readonly why: string }
  | { readonly type: 'openStore'; readonly why: string }

/** 工具执行时需要的外部事实（由插件注入，工具自己不读全局）。 */
export interface ShopToolDeps {
  /** 货架：已出厂的成品（名字 + 它的工具条数）。 */
  listShelf(): Promise<readonly { readonly name: string; readonly role: string; readonly hands: number }[]>
  /** 后厂能造什么。 */
  workshop(): Promise<{ readonly roles: number; readonly engines: number }>
  /** 说话那个 agent 对应的人（单据要记主，避免串台）。 */
  speakerOf(agentId: string): string
  /** 把某人请到办公室（雇员可派活，朋友只能聊）。 */
  hire(entityId: string, kind: 'employee' | 'friend', agentId: string): Promise<boolean>
  /**
   * 把门下的某人辞掉（2026-11-29 补：有请没辞，请进来的人清不掉）。
   *
   * 按**名字**删，不按 id：门下的东西可能是名册自带的（`lawyer`），
   * 也可能是货架上造的（`expert:欧阳克`），还可能**已经从货架删了却还挂在门下**
   * （孤儿）。按 id 删的话，最后那种永远删不掉——因为工具拿不到它的 id。
   *
   * 返回被辞的人叫什么；门下没这个人 → `undefined`（由工具报错，不静默成功）。
   */
  dismiss(name: string, agentId: string): Promise<string | undefined>
  /** 名册里有谁（用于把"某个名字"解析成实体 id）。 */
  findEntity(name: string): { readonly id: string; readonly name: string } | undefined
  /** 记一条"我推荐过"（业务要求：避免重复推）；带上 agentId 方便归到人。 */
  noteRecommendation?(text: string, agentId: string): void
  /**
   * 记一笔履历（办成／返工／改过）。
   *
   * 为什么工具自己报、不由路由事后算：订单只存当前状态，事后算不出
   * "这张单曾经被打回过"。**事实发生在哪一步，就在哪一步记。**
   * @param entity - 实体 id（空 = 不知道是谁，不记）。
   * @param key - 记哪一类。
   */
  noteFact?(entity: string, key: 'done' | 'rework' | 'updates'): void
  /**
   * 说话的这个 agent **是谁**（实体 id）。
   *
   * 别拿 `speakerOf` 顶替：那个返回的是用户（`实体::用户` 的后半），
   * 记履历要记在干活的人头上，记到用户头上就成了"用户办成了这件事"。
   */
  entityOf?(agentId: string): string
}

/** 注册结果：工具、动作队列、单据读取。 */
export interface ShopTools {
  /** 取走某个 agent 这一轮攒下的界面动作。 */
  takeActions(agentId: string): readonly ShopAction[]
  /** 已开的单（验收/界面用）。 */
  listOrders(): Promise<readonly ShopOrder[]>
  /**
   * 由服务端补一次"指过去"（**不经模型**）。
   *
   * 用在哪：掌柜嘴上说了"左边那位财务审计"，但没调用 shop_point。
   * 光是话术，界面不动——那就是"嘴上指路"。所以由业务规则判定"他提了谁"，
   * 这里补一次真实的动作，界面才会跟着走。
   * @param agentId - 说话那个 agent 的 id——**必须与 `takeActions` 用同一把钥匙**，
   *   否则补出来的动作取不走（这一版真踩过：一个用实体 id 存，一个用 agent id 取）。
   * @param name - 货架/名册上的名字。
   * @param why - 为什么带他去（会显示给用户）。
   * @returns 是否真的补上（名字不存在时为 false）。
   */
  pointAt(agentId: string, name: string, why: string): boolean
  /** 同理：把"带您去后厂"补成真动作。 */
  pointAtFactory?(agentId: string, room: 'assembly' | 'quality', why: string): boolean
}

/** 单据落盘位置：跟专家货架同一个目录，便于一起备份。 */
const ORDERS_PATH = join(process.env.HOME ?? '/root', '.dsh', 'ui-copilot', 'orders.json')

/** 读单据（读不到就是空，不抛）。 */
export async function readOrders(): Promise<readonly ShopOrder[]> {
  try {
    const parsed = JSON.parse(await readFile(ORDERS_PATH, 'utf8'))
    return Array.isArray(parsed) ? parsed as ShopOrder[] : []
  } catch {
    return []
  }
}

/** 追加一张单据。 */
async function appendOrder(order: ShopOrder): Promise<void> {
  const rows = await readOrders()
  await mkdir(dirname(ORDERS_PATH), { recursive: true })
  await writeFile(ORDERS_PATH, JSON.stringify([...rows, order], null, 2), 'utf8')
}

/**
 * 改一张单的状态（2026-12-15 15:35 P0：后厂接到单子后回写状态）。
 * 单号不存在或状态不合法返回 false；不改动其它字段（原话/条件/开单人保持原样）。
 */
export async function markOrder(id: string, status: ShopOrder['status']): Promise<boolean> {
  const rows = await readOrders()
  if (!rows.some(row => row.id === id)) return false
  const next = rows.map(row => row.id === id ? { ...row, status } : row)
  await mkdir(dirname(ORDERS_PATH), { recursive: true })
  await writeFile(ORDERS_PATH, JSON.stringify(next, null, 2), 'utf8')
  return true
}

/**
 * 注册三样店里的手。
 *
 * @param ctx - 宿主上下文（只需要 `tools.register`）。
 * @param deps - 事实来源与回调。
 * @returns 动作队列与单据读取。
 */
export function registerShopTools(
  ctx: { tools: { register(definition: unknown): () => void } },
  deps: ShopToolDeps,
): ShopTools {
  /** 每个 agent 这一轮攒的界面动作：一轮结束由路由取走，随响应回给界面。 */
  const actions = new Map<string, ShopAction[]>()
  const push = (agentId: string, action: ShopAction): void => {
    const rows = actions.get(agentId) ?? []
    rows.push(action)
    actions.set(agentId, rows)
  }
  const agentIdOf = (exec: unknown): string => {
    const agent = (exec as { agent?: { id?: string } } | undefined)?.agent
    return typeof agent?.id === 'string' ? agent.id : ''
  }

  ctx.tools.register({
    name: 'shop_point',
    description: '把用户指到店里某个真实的东西上：某个人（按名字）、后厂某处、或者货架。'
      + '只在你要让他"看到"什么的时候用；纯聊天不要用。名字必须是货架上真实存在的。',
    parameters: {
      target: {
        type: 'string', required: true,
        description: 'entity = 指某个人；factory = 带他去后厂；store = 带他回店面',
      },
      name: { type: 'string', description: 'target=entity 时必填：那个人的名字，必须与货架上的一致。' },
      room: { type: 'string', description: 'target=factory 时可选：assembly（装配线）或 quality（体检）。' },
      why: { type: 'string', description: '一句话说明为什么指这里（会显示给用户）。' },
    },
    output: {
      schema: {
        type: 'object', additionalProperties: false,
        // 必填写在对象上（`required: string[]`），不是每个属性上——宿主只认这种写法
        required: ['ok', 'pointed', 'why'],
        properties: {
          ok: { type: 'boolean' },
          pointed: { type: 'string' },
          why: { type: 'string' },
        },
      },
      render: (_args: unknown, value: unknown) => [{ type: 'text', text: `已指到 ${String((value as { pointed?: string }).pointed ?? '')}` }],
    },
    async execute(args: unknown, exec: unknown): Promise<unknown> {
      const input = (args ?? {}) as { target?: string; name?: string; room?: string; why?: string }
      const why = (input.why ?? '').trim()
      const agentId = agentIdOf(exec)
      if (input.target === 'entity') {
        const name = (input.name ?? '').trim()
        const entity = deps.findEntity(name)
        if (entity === undefined) throw new Error(`店里没有叫「${name}」的人。货架与名册里都没有，别编。`)
        if (agentId !== '') push(agentId, { type: 'selectEntity', entityId: entity.id, why })
        deps.noteRecommendation?.(entity.name, agentId)
        return { ok: true, pointed: entity.name, why }
      }
      if (input.target === 'factory') {
        const room = input.room === 'quality' ? 'quality' : 'assembly'
        if (agentId !== '') push(agentId, { type: 'openFactory', room, why })
        return { ok: true, pointed: room === 'quality' ? '后厂·体检' : '后厂·装配线', why }
      }
      if (input.target === 'store') {
        if (agentId !== '') push(agentId, { type: 'openStore', why })
        return { ok: true, pointed: '店面', why }
      }
      throw new Error('target 只能是 entity / factory / store')
    },
  })

  ctx.tools.register({
    name: 'entity_handoff',
    description: '把用户带到另一位同事那里（只切换界面，**不替他传话、不发消息**）。'
      + '用户说"我想找掌柜/这事该问律师"时用它；名字必须是名册上真实存在的人。',
    parameters: {
      name: { type: 'string', required: true, description: '名册上的名字：掌柜 / 黄蓉 / 律师 / 财务 / 某团队。' },
      why: { type: 'string', description: '一句话说明为什么该找他（会显示给用户）。' },
    },
    output: {
      schema: {
        type: 'object', additionalProperties: false,
        required: ['ok', 'pointed'],
        properties: {
          ok: { type: 'boolean' },
          pointed: { type: 'string' },
        },
      },
      render: (_args: unknown, value: unknown) => [{
        type: 'text',
        text: `已把用户带到 ${String((value as { pointed?: string }).pointed ?? '')}（界面切换，没有传话）`,
      }],
    },
    async execute(args: unknown, exec: unknown): Promise<unknown> {
      const input = (args ?? {}) as { name?: string; why?: string }
      const name = (input.name ?? '').trim()
      if (name === '') throw new Error('得说清楚找谁')
      const entity = deps.findEntity(name)
      if (entity === undefined) throw new Error(`名册上没有「${name}」这个人，别编。`)
      const agentId = agentIdOf(exec)
      if (agentId !== '') push(agentId, { type: 'selectEntity', entityId: entity.id, why: (input.why ?? '').trim() })
      return { ok: true, pointed: entity.name }
    },
  })

  ctx.tools.register({
    name: 'staff_hire',
    description: '把店里的某个人请到用户门下：雇员（能派活、能排班）或朋友（只能聊）。'
      + '用户说"把他请来/我要他/跟他交个朋友"时用它；名字必须是名册上真实存在的人。',
    parameters: {
      name: { type: 'string', required: true, description: '名册上的名字：鲁班 / 黄蓉 / 律师 / 财务 / 某团队。' },
      kind: { type: 'string', description: 'employee（默认，能派活）或 friend（只能聊）。' },
    },
    output: {
      schema: {
        type: 'object', additionalProperties: false,
        required: ['ok', 'name', 'kind'],
        properties: {
          ok: { type: 'boolean' },
          name: { type: 'string' },
          kind: { type: 'string' },
        },
      },
      render: (_args: unknown, value: unknown) => {
        const row = value as { name?: string; kind?: string }
        return [{ type: 'text', text: `已请到门下：${String(row.name ?? '')}（${row.kind === 'friend' ? '朋友' : '雇员'}）` }]
      },
    },
    async execute(args: unknown, exec: unknown): Promise<unknown> {
      const input = (args ?? {}) as { name?: string; kind?: string }
      const name = (input.name ?? '').trim()
      if (name === '') throw new Error('得说清楚请谁')
      const entity = deps.findEntity(name)
      if (entity === undefined) throw new Error(`名册上没有「${name}」，别编。`)
      const kind = input.kind === 'friend' ? 'friend' : 'employee'
      const agentId = agentIdOf(exec)
      const done = await deps.hire(entity.id, kind, agentId)
      if (!done) throw new Error('请人没成：这个人可能已经是门下了')
      if (agentId !== '') push(agentId, { type: 'staffChanged', why: `请了${entity.name}` })
      return { ok: true, name: entity.name, kind }
    },
  })

  /**
   * **辞人**：`staff_hire` 的反向（2026-11-29 补）。
   *
   * 病：有"请到门下"的口子，没有退人的口子——请错了人就永远挂在左栏，
   * 用户说"把他赶走"，她只能回"我做不到"。请人与辞人是一对，缺一个就是断头台。
   *
   * 辞掉 ≠ 毁掉：人还在货架上/名册里，随时能再请回来。这里只断开"他与这位用户"的雇佣关系。
   */
  ctx.tools.register({
    name: 'staff_dismiss',
    description: '把门下的某个人辞掉：他从你的门客名单里消失，但**人还在**，随时能再请回来。'
      + '用户说"把他赶走/不要他了/辞了/请他出去/这个人我不用了"时用它。'
      + '名字必须是**门下真有的**人；名册上有但没请来的，不用辞（他本来就不在你门下）。',
    parameters: {
      name: { type: 'string', required: true, description: '门下那个人的名字。' },
    },
    output: {
      schema: {
        type: 'object', additionalProperties: false,
        required: ['ok', 'name'],
        properties: {
          ok: { type: 'boolean' },
          name: { type: 'string' },
        },
      },
      render: (_args: unknown, value: unknown) => {
        const row = value as { name?: string }
        return [{ type: 'text', text: `已辞掉：${String(row.name ?? '')}（人还在，随时能再请回来）` }]
      },
    },
    async execute(args: unknown, exec: unknown): Promise<unknown> {
      const input = (args ?? {}) as { name?: string }
      const name = (input.name ?? '').trim()
      if (name === '') throw new Error('得说清楚辞谁')
      const agentId = agentIdOf(exec)
      const gone = await deps.dismiss(name, agentId)
      if (gone === undefined) {
        throw new Error(`你门下没有「${name}」。名册上有、但没请来的人，本来就不在你门下，不用辞。`)
      }
      if (agentId !== '') push(agentId, { type: 'staffChanged', why: `辞了${gone}` })
      return { ok: true, name: gone }
    },
  })

  ctx.tools.register({
    name: 'shop_order',
    description: '把用户的一句话写成一张定制单，交给后厂去造。你只开单，不造货。'
      + '需求要照用户原话写，不许替他把要求拔高或缩小。',
    parameters: {
      want: { type: 'string', required: true, description: '用户的原话需求（尽量原样）。' },
      must: { type: 'array', description: '必须满足的条件，一条一句（可选）。', items: { type: 'string' } },
    },
    output: {
      schema: {
        type: 'object', additionalProperties: false,
        required: ['orderId', 'want', 'status'],
        properties: {
          orderId: { type: 'string' },
          want: { type: 'string' },
          status: { type: 'string' },
        },
      },
      render: (_args: unknown, value: unknown) => {
        const row = value as { orderId?: string; want?: string }
        return [{ type: 'text', text: `已开单 ${String(row.orderId ?? '')}：${String(row.want ?? '')}` }]
      },
    },
    async execute(args: unknown, exec: unknown): Promise<unknown> {
      const input = (args ?? {}) as { want?: string; must?: readonly string[] }
      const want = (input.want ?? '').trim()
      if (want === '') throw new Error('单子上得写用户要什么')
      const orderId = `order-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`
      const order: ShopOrder = {
        id: orderId,
        // 单子记主：这是"谁的事"，不是"店的事"
        ...(() => {
          const who = deps.speakerOf(agentIdOf(exec))
          return who === '' ? {} : { user: who }
        })(),
        want,
        ...input.must === undefined || input.must.length === 0 ? {} : { must: input.must },
        at: Date.now(),
        status: 'draft',
      }
      await appendOrder(order)
      return { orderId, want, status: order.status }
    },
  })

  ctx.tools.register({
    name: 'shop_order_list',
    description: '查你开出去的单子：编号、原话、状态（待造/已接/已完成）、开了多久。'
      + '用户问"我那事办到哪了"，先查再答，别凭印象。',
    parameters: {
      status: { type: 'string', description: '只看某个状态：draft / claimed / done；不填就是全部。' },
    },
    output: {
      schema: {
        type: 'object', additionalProperties: false,
        required: ['orders'],
        properties: {
          orders: {
            type: 'array',
            items: {
              type: 'object', additionalProperties: false,
              required: ['id', 'want', 'status'],
              properties: {
                id: { type: 'string' },
                want: { type: 'string' },
                status: { type: 'string' },
                hours: { type: 'number' },
              },
            },
          },
        },
      },
      render: (_args: unknown, value: unknown) => {
        const rows = (value as { orders?: readonly { id?: string; want?: string; status?: string }[] }).orders ?? []
        return [{ type: 'text', text: rows.length === 0 ? '没有单子' : rows.map(row => `${row.id}｜${row.status}｜${row.want}`).join('\n') }]
      },
    },
    async execute(args: unknown, exec: unknown): Promise<unknown> {
      const input = (args ?? {}) as { status?: string }
      const who = deps.speakerOf(agentIdOf(exec))
      // 只看自己的单：单据按人隔离，和记忆一个道理
      const rows = (await readOrders()).filter(row => row.user === undefined || row.user === who)
      const filtered = input.status === undefined || input.status === '' ? rows : rows.filter(row => row.status === input.status)
      const now = Date.now()
      return {
        orders: filtered.slice(-20).map(row => ({
          id: row.id, want: row.want, status: row.status,
          hours: Math.round(((now - row.at) / 3_600_000) * 10) / 10,
        })),
      }
    },
  })

  ctx.tools.register({
    name: 'shop_order_update',
    description: '改一张单子的状态：claimed（后厂接了）/ done（已出厂）。用来催办与结案——'
      + '没有这个，你说"我盯着呢"就是空话。',
    parameters: {
      id: { type: 'string', required: true, description: '单号。' },
      status: { type: 'string', required: true, description: 'claimed 或 done。' },
    },
    output: {
      schema: {
        type: 'object', additionalProperties: false,
        required: ['ok', 'id', 'status'],
        properties: { ok: { type: 'boolean' }, id: { type: 'string' }, status: { type: 'string' } },
      },
      render: (_args: unknown, value: unknown) => {
        const row = value as { id?: string; status?: string }
        return [{ type: 'text', text: `${String(row.id ?? '')} → ${String(row.status ?? '')}` }]
      },
    },
    async execute(args: unknown, exec?: unknown): Promise<unknown> {
      const input = (args ?? {}) as { id?: string; status?: string }
      const id = (input.id ?? '').trim()
      const status = (input.status ?? '').trim()
      if (id === '' || !['claimed', 'done'].includes(status)) throw new Error('id 要有，status 只能是 claimed 或 done')
      const rows = await readOrders()
      const target = rows.find(row => row.id === id)
      if (target === undefined) throw new Error(`没有这张单：${id}`)
      const next: ShopOrder[] = rows.map(row => row.id === id ? { ...row, status: status as ShopOrder['status'] } : row)
      await mkdir(dirname(ORDERS_PATH), { recursive: true })
      await writeFile(ORDERS_PATH, JSON.stringify(next, null, 2), 'utf8')
      /**
       * 履历记三笔，都是**从前后的状态差**来的，不猜：
       * - 走到 done：办成一件事；
       * - done 又被改回 claimed：返工（这张单出过厂又被退回）；
       * - 每改一次：记"改过"，它是"用户改口"的近似——但谁发起分不清，
       *   所以**不叫改口**，就叫改过几次。
       */
      const who = deps.entityOf?.(agentIdOf(exec)) ?? ''
      if (deps.noteFact !== undefined && who !== '') {
        if (target.status !== 'done' && status === 'done') deps.noteFact(who, 'done')
        if (target.status === 'done' && status !== 'done') deps.noteFact(who, 'rework')
        deps.noteFact(who, 'updates')
      }
      return { ok: true, id, status }
    },
  })

  /**
   * **短期状态**（2026-12-15 15:40，P1）：这会儿答应过老板什么 / 手上办什么 / 刚发生的事。
   * 带 TTL 自动过期；只记这三类（key 白名单）。
   */
  ctx.tools.register({
    name: 'shop_memo',
    description: '记/查/清一条短期状态（会话级、会过期）：current_task（手上正办的事，约 2 小时）/ pending_question（答应了要问老板的事，约 24 小时）/ recent_event（刚发生的事，约 72 小时）。不传 summary 就是查。',
    parameters: {
      key: { type: 'string', description: 'current_task / pending_question / recent_event' },
      summary: { type: 'string', description: '一句话记下来；传空串等于清掉这条' },
      ttlHours: { type: 'number', description: '有效小时数（不超过该 key 上限）' },
    },
    output: {
      schema: {
        type: 'object', additionalProperties: false, required: ['ok'],
        properties: {
          ok: { type: 'boolean' },
          memos: {
            type: 'array', items: {
              type: 'object', additionalProperties: false, required: ['key', 'summary'],
              properties: { key: { type: 'string' }, summary: { type: 'string' }, until: { type: 'number' } },
            },
          },
        },
      },
      render: (_a: unknown, v: unknown) => {
        const row = v as { memos?: readonly { key: string; summary: string }[]; error?: string }
        if (row.error !== undefined) return [{ type: 'text', text: row.error }]
        const lines = (row.memos ?? []).map(m => `${m.key}: ${m.summary}`)
        return [{ type: 'text', text: lines.length === 0 ? '（现在没有短期状态记着）' : lines.join('\n') }]
      },
    },
    async execute(args: unknown, exec: unknown): Promise<unknown> {
      const input = (args ?? {}) as { key?: string; summary?: string; ttlHours?: number }
      const who = deps.speakerOf(agentIdOf(exec)) || 'anon'
      if (typeof input.summary === 'string') {
        const key = (input.key ?? '').trim()
        if (key === '') throw new Error('要记哪一类？current_task / pending_question / recent_event')
        const res = await writeMemo(who, key, input.summary, input.ttlHours)
        if (!res.ok) throw new Error(res.error ?? '记不下')
      }
      const memos = await readMemos(who)
      return {
        ok: true,
        memos: (Object.keys(memos) as (keyof typeof memos)[]).map(key => ({
          key, summary: memos[key]?.summary ?? '', until: memos[key]?.until ?? 0,
        })),
      }
    },
  })

  ctx.tools.register({
    name: 'shop_quote',
    description: '把方案念成清单：货架上现在有谁、各能干什么、后厂能造几岗配几种记忆引擎。'
      + '只读，不改任何东西。用户问到"有什么/多少钱/多久"时用它，别凭印象答。',
    parameters: {
      forWhat: { type: 'string', description: '用户想办的事（一句话），用来挑重点。' },
    },
    output: {
      schema: {
        type: 'object', additionalProperties: false,
        required: ['lines', 'shelfCount'],
        properties: {
          lines: { type: 'array', items: { type: 'string' } },
          shelfCount: { type: 'integer' },
        },
      },
      render: (_args: unknown, value: unknown) => {
        const row = value as { lines?: readonly string[] }
        return [{ type: 'text', text: (row.lines ?? []).join('\n') }]
      },
    },
    async execute(): Promise<unknown> {
      const shelf = await deps.listShelf()
      const shop = await deps.workshop()
      const lines = shelf.length === 0
        ? ['货架上现在空的：要人只能去后厂现造。']
        : shelf.map(item => `${item.name}：${item.role}，${item.hands === 0 ? '只会说话' : `有 ${item.hands} 样本事`}`)
      lines.push(`后厂：${shop.roles} 个岗位 × ${shop.engines} 种记忆引擎。`)
      return { lines, shelfCount: shelf.length }
    },
  })

  return {
    pointAt(agentId, name, why) {
      const entity = deps.findEntity(name)
      if (entity === undefined) return false
      // 同一轮别重复指同一个人：模型调用一次、服务端补一次，攒两条动作会让界面连跳两下
      const already = (actions.get(agentId) ?? []).some(row => row.type === 'selectEntity' && row.entityId === entity.id)
      if (already) return false
      push(agentId, { type: 'selectEntity', entityId: entity.id, why })
      return true
    },
    pointAtFactory(agentId, room, why) {
      const already = (actions.get(agentId) ?? []).some(row => row.type === 'openFactory')
      if (already) return false
      push(agentId, { type: 'openFactory', room, why })
      return true
    },
    takeActions(agentId) {
      const rows = actions.get(agentId) ?? []
      actions.delete(agentId)
      return rows
    },
    listOrders: readOrders,
  }
}
