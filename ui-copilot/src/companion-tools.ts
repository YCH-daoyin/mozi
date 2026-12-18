/**
 * 她自己的手：照顾自己、记一笔日记、翻旧日记。
 *
 * 为什么这几样必须是**工具**而不是提示词里的台词：
 * 一说“你可以说自己渴了”，模型就会在需要的时候凭空说“我渴”；
 * 而只要有工具，“渴”就变成一个要付出动作的结果——她得真去倒水、真记一行。
 *
 * **动作留痕才减欲望**这条硬规矩就落在这里：
 * `self_care` 必须带一句具体的话（倒了什么、吃了什么、歇了多久），
 * 这句话同时进日记与 trace；没有它，欲望一秒都不减。
 *
 * @module ui-copilot/companion-tools
 */

import { readFile, mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

import {
  canSend,
  MAIL_MS,
  noteSent,
  readInbox,
  threadOf,
  writeInbox,
  type Letter,
} from './companion-inbox.js'
import {
  handOver,
  readWorld,
  thingLine,
  visibleTo,
  writeWorld,
} from './companion-world.js'
import { applyWorldShock, probeOf, type Probe } from './companion-shock.js'
import { faceDirOf, mirrorLine, packRoots, readFace } from './companion-face.js'
import { claimGate } from './companion-claim.js'
import { PLAIN_TRAITS, type Traits } from './companion-traits.js'
import { EMPTY_PROGRESS, visitedOnce, visible } from './companion-unlock.js'
import { noteEdge } from './companion-edges.js'
import { debtsOf, openDebt, readDebts, settleDebt, writeDebts } from './companion-debt.js'
import { readBody, writeBody } from './companion-body.js'
import { keepWord } from './companion-lingo.js'
import { makeRule } from './companion-rule.js'
import { noteWorld } from './companion-graph.js'
import { noteTry, readSkills } from './companion-skill.js'
import { readPromises, writePromises } from './companion-life.js'
import { appendWorldEvent, readWorldEvents, regardOf } from './companion-world-log.js'
import { priceNow, readShops, sellGoods, writeShops } from './companion-vendor.js'
import { leaveNote, readObjects } from './companion-objects.js'
import { postToBoard } from './companion-board.js'
import { actionCatalogue, actionNamed, actionsPrompt } from './companion-actions.js'
import { settleGap, wonderAbout } from './companion-about-him.js'
import { applyBodyEffect, doAction } from './companion-do.js'
import { appendTransition, vectorOf } from './companion-body-log.js'
import { EMPTY_LEDGER, readLedger, transfer, writeLedger } from './companion-ledger.js'
import { HOMEOSTASIS, driveChange } from './companion-body-model.js'
import { auditOf } from './companion-sanity.js'
import { commitPage, turnPage } from './companion-texts.js'
/**
 * `doAtHome` 只剩"掀开看"这一用（`examine 水缸/米袋`）。
 * 别的动作已经全归 `act`——这里留着它，是因为"看一眼还剩多少"不是动作，
 * 是**知情**；它不该占一次动作的时间，也不该记成"做了什么"。
 */
import { applyActToHome, doAtHome, isSpoiled, readHome, writeHome } from './companion-home.js'
import { changeSilver, knowsRate, owe, pay, readPurse, repay, writePurse } from './companion-money.js'
import {
  HOME_OWNER,
  HOME_PLACE,
  placeIdOf,
  closedLookOf,
  findPlace,
  happeningsOf,
  openAt,
  planDeparture,
  readPresence,
  seedPlacesIfEmpty,
  presenceOf,
  withPresence,
  writePresence,
} from './companion-place.js'
import {
  awaitPeer,
  DESIRES,
  appendJournal,
  appendTrace,
  localDay,
  noteMastery,
  readTrace,
  readJournal,
  OWNER,
  readLife,
  allowedWhenFallen,
  REVIVE_HUNGER,
  REVIVE_THIRST,
  recentJournal,
  relationOf,
  withRelation,
  satisfy,
  sleepOnRest,
  writeLife,
  type DesireKey,
} from './companion-life.js'
import { hourOf } from './companion-clock.js'

/** 每个动作在哪些地方办得成（空数组 = 哪家铺子都行）。 */

/** "一两"/"二两"/"2" → 数字。认不出来就按一两算（她本来也只有整锭）。 */
function liangOf(text: string | undefined): number {
  const raw = (text ?? '').trim()
  if (raw === '') return 1
  const arabic = Number(raw.replace(/[^0-9.]/g, ''))
  if (Number.isFinite(arabic) && arabic > 0) return arabic
  const chinese: Readonly<Record<string, number>> = {
    半: 0.5, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10,
  }
  for (const [word, value] of Object.entries(chinese)) {
    if (raw.includes(word)) return value
  }
  return 1
}



/** 工具执行时要的外部事实（由插件注入，工具自己不读全局）。 */
export interface CompanionToolDeps {
  /** 名册里有谁（用于确认"这个人真的存在"，不许发信给空气）。 */
  roster(): Promise<readonly string[]>
  /** 陪伴型的根目录（每个人的文件都在这下面）。 */
  root(): string
  /** 说话那个 agent 对应的是谁（名字，用作实体 id）。 */
  entityOf(agentId: string): Promise<string | undefined>
  /**
   * **临时登记一个 agent id ↔ 实体名的对应。**
   *
   * 我们自己的回合循环（`runCompanionTurn`）不走 harness 的 agent，
   * 手上没有可查的 id；`run` 里执行工具时借用一下这张登记表，
   * 执行完立刻撤掉（`aliasAgent(entityId, '')`）。
   */
  aliasAgent?(agentId: string, entityId: string): void
  /**
   * **打听：那地方的人怎么答她。**
   *
   * 2026-11-28 17:21 老板："这些知识应该在什么样的机制下被渐进披露到 agent 层面？"
   *
   * 答在这一层：问什么、在哪儿问，决定答的人是谁、他知道多少。
   * 书铺老板懂刻本，卖热水的不懂——**边界由"你问谁"划，不由平台划。**
   * 实现放在 index（那里有 llm），这里只留一个函数口。
   */
  askAtPlace?(input: {
    readonly asked: string
    readonly place: { readonly name?: string; readonly layout?: string; readonly talk?: string; readonly folk?: readonly { readonly who?: string; readonly does?: string }[] }
  }): Promise<string>
  /**
   * 这个人看得见哪些东西。
   *
   * 没有这一层，"翻一翻世上有什么"就等于给她一根能看穿所有柜子的探针——
   * 一个真实的人翻不到别人抽屉里。
   */
  sightline?(who: string): Promise<{ readonly who: string; readonly knownIds: readonly string[] }>
  /** 她的底子（决定学多快、什么永远学不会）。没有就用中不溜的默认。 */
  traits?(who: string): Promise<Traits>
  /**
   * **她自己长出来的那部分**（2026-11-29 补）。
   *
   * 出厂小传是"被抛入"——她没得选，那不该由她改。
   * 但她活过这些天，总有些东西是她自己变的：认得的字多了、怕的东西换了、
   * 对某个人改了看法。**这些得有个地方存，而且得由她自己写。**
   *
   * 所以分两段存：
   *   - `persona`（出厂，只读）：她是谁、从哪来、什么脾气
   *   - `personaGrown`（她自己长）：后来学会的、后来变的
   * 混在一起存的后果很具体：她会把自己改成一个新人，出厂那段被擦掉，
   * 然后**没人认得出她还是不是她**。
   *
   * 返回拼好之后的全长（给工具回报"现在多少字"），超上限时截断旧的头。
   */
  growPersona?(who: string, add: string): Promise<{ readonly grown: string; readonly length: number }>
  /**
   * **翻一本书**（2026-11-29 补）。
   *
   * 为什么不是给她文件系统的 `read`：`read` 能读这台机器上的任何文件——
   * 她翻到 `/etc/passwd` 那一刻，这个世界就塌了。
   * 书是**世界里的物件**：书铺有、她屋里有、别人手里有。读之前得先有。
   *
   * 返回 `undefined` = 世上没有这本书（她就不该假装读过）。
   */
  readBook?(who: string, title: string): Promise<{ readonly title: string; readonly body: string } | undefined>
}

/** 现在几点（HH:MM），日记条目要用。 */
function clock(at: number): string {
  const date = new Date(at)
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`
}

/** 注册完拿到的手柄：三样工具 + 两个给面板/验收用的查询。 */
export interface CompanionTools {
  readonly dispose: () => void
  journalOf(entityId: string, day: string): Promise<string>
  desiresOf(entityId: string): Promise<Record<DesireKey, number>>
  /**
   * **她手上这几只的模型侧声明**（名字 / 说明 / 参数 schema）。
   *
   * 2026-11-28 14:1x —— 陪伴型不再借 harness 的 agent loop（它会把整条会话历史
   * 一并塞给模型），改成我们自己的 `runCompanionTurn`。既然自己发请求，
   * 工具声明就得自己从这张表里出——**跟注册给 harness 的是同一份定义**，
   * 不另写一份（一个事实两个主人，迟早对不上）。
   */
  schemaOf(names: readonly string[]): readonly { name: string; description: string; parameters: Record<string, unknown> }[]
  /**
   * **执行一只工具**（不走 harness 的调度器）。
   *
   * 她说"我去打水"，这句话落到世上就是这一下。`entityId` 直给，
   * 不绕 agent id —— 临时身体没有可查的登记。
   */
  run(name: string, args: unknown, entityId: string): Promise<{ readonly ok: boolean; readonly line: string }>
}

/**
 * 注册三样手。
 * @param ctx - 插件上下文（只用 tools.register）。
 * @param deps - 外部事实。
 * @returns 供路由取用的句柄。
 */
export function registerCompanionTools(
  ctx: { tools: { register(definition: unknown): () => void } },
  deps: CompanionToolDeps,
): CompanionTools {
  const offs: (() => void)[] = []
  /**
   * **注册过的定义留一份。**
   *
   * 我们自己的循环要两样东西：工具声明（发请求用）和执行器（落地用）。
   * 两样都从这份定义来——**注册给 harness 的和自己用的是同一个对象**。
   */
  const defs = new Map<string, {
    readonly name: string
    readonly description: string
    readonly parameters: Record<string, unknown>
    execute(args: unknown, exec: unknown): Promise<unknown>
  }>()
  const remember = (definition: unknown): unknown => {
    const row = definition as {
      name?: unknown; description?: unknown
      parameters?: Record<string, unknown>
      execute?: (args: unknown, exec: unknown) => Promise<unknown>
    }
    if (typeof row.name === 'string' && typeof row.execute === 'function') {
      defs.set(row.name, {
        name: row.name,
        description: typeof row.description === 'string' ? row.description : '',
        parameters: row.parameters ?? { type: 'object', properties: {} },
        execute: row.execute,
      })
    }
    return definition
  }
  const agentIdOf = (exec: unknown): string => {
    const agent = (exec as { agent?: { id?: string } } | undefined)?.agent
    return typeof agent?.id === 'string' ? agent.id : ''
  }


  /**
   * **使钱办事。**
   *
   * 为什么这件事必须单开一只手：
   *
   * 她身上是整锭银子——在市面上**花不出去**。这不是系统在挑毛病，
   * 是那个世道的规矩：日常买卖走铜钱，整银得进当铺铰开、称重、扣火耗。
   * 所以"有钱"和"能花"之间隔着一个必须自己走过去的柜台。
   *
   * 这一层还管着"知情"：先问过价的人，铰银子的时候少挨一刀。
   * 问价本身不要钱——**要的是脚**。
   */

  /**
   * **做一件事——只有这一只手。**
   *
   * 2026-11-25 18:26 老板："我觉得应该统一的 MCP 在册的工具或者动作不够。"
   *
   * 原先她要做一件事，得先想清楚"这算 self_care 还是 trade"，
   * 再挑一个英文枚举（drink / eat / 买米 / 打水）。两套枚举，两套报错，
   * 而她要说的其实只是**"我去打水"**。
   *
   * 现在只有一张表（`companion-actions`）：一个动作一条，自带在哪做、要什么、
   * 花什么、抵什么。她报名字，执行器查表。**名字就是她自己的说法。**
   */
  offs.push(ctx.tools.register(remember({
    name: 'act',
    /**
     * **动作清单从表里长出来，不许手写。**
     *
     * 2026-11-27 12:3x 查出来的硬 bug：这份描述是手写的，写着
     * "出门能做的：打水、买米、买柴、买炭、买油、赊米、喝茶、问价、换钱、还账、搭话"。
     * **里面没有"买个炊饼"。**
     *
     * 于是她在食摊前站着、饿到 1.00，手上却没有那件事——她只能"说"买了饼。
     * 动作明明写着（`buyCake`），描述里没列，她就不知道。
     * 同类漏的还有：照镜子、糊窗纸、在澡堂洗澡、买夹衣、买棉袄、接活抄书、交稿。
     *
     * 一个事实两个主人：`ACTIONS` 是动作的真身，description 是它的话。
     * 手写一遍就等于养了第二个主人，迟早对不上。现在按组从表里生成。
     */
    description: `做一件事。用她自己的说法报名字就行：${actionCatalogue()}`,
    parameters: {
      what: { type: 'string', required: true, description: '动作名（舀水喝 / 打水 / 买米 / 添炭 / 点灯 / 留张字条 …）' },
      note: { type: 'string', description: '一句话说清你做了什么（可以不写）' },
      /**
       * **要写下来的那句话。**
       *
       * 2026-11-28 15:1x 真机：让她在砖上刻一句，她刻上去的是
       * "蹲在井台边的砖上，用小石片刻了几个字"——那是**动作的样子**，
       * 不是她要说的那句话。砖上多了一行废话。
       *
       * 所以这里得说清：要的是**原话**，不是"我做了什么"。
       */
      text: {
        type: 'string',
        description: '要写下来的**原话**，或者你要打听的那句话'
          + '（"留张字条""在砖上刻一句""搭话"用得上；'
          + '不是"我在做什么"，是你想说的/想问的那句本身）',
      },
    },
    output: {
      schema: {
        type: 'object', additionalProperties: false,
        required: ['ok', 'line', 'did'],
        properties: {
          ok: { type: 'boolean' },
          line: { type: 'string' },
          did: { type: 'string' },
        },
      },
      render: (_args: unknown, value: unknown) => [{
        type: 'text',
        text: String((value as { line?: string }).line ?? ''),
      }],
    },
    async execute(args: unknown, exec: unknown): Promise<unknown> {
      const input = (args ?? {}) as { what?: string; note?: string; text?: string }
      const what = (input.what ?? '').trim()
      const entityId = await deps.entityOf(agentIdOf(exec))
      if (entityId === undefined) throw new Error('没认出来你是谁，先别动手')
      const now = Date.now()
      const root = deps.root()
      const here = presenceOf(await readPresence(root).catch(() => ({})), entityId, now)
      /** 地点表读一次；下面"走过去再做"会改 `placeKey` / `place`。 */
      const places = await seedPlacesIfEmpty(root)
      let placeKey = here.place === HOME_PLACE ? 'home' : here.place
      let place = findPlace(places, here.place)

      const spec = actionNamed(what)
      if (spec === undefined) {
        /**
         * **认不出时，别让她以为是自己身体不行。**
         *
         * 2026-11-27 12:54 杨玉环连着两天说"这只手不在这上头"、
         * "舀米这动作我这儿做不出来，跟昨晚一样"——
         * 原文是平台的一句"没有这个动作"。
         *
         * 她把"这个说法我不认识"读成了"我这只手做不了"。
         * 所以措辞换成"这儿做不出来"：**做不出来的是这件事，不是她的手**。
         */
        throw new Error(`这儿做不出这个。这儿眼下做得成的是：${actionsPrompt(placeKey)}`)
      }
      /**
       * **饿/渴得倒在地上，起不来**（2026-12-14 21:00，会疼的第一步）。
       *
       * 不是"死"：是站不起来。这会儿只做得了「吃」「喝」两件，
       * 别的动不了——请人扶、被喂饭是下一步的事。
       */
      {
        const lifeNow = await readLife(root, entityId, now).catch(() => undefined)
        if (lifeNow?.fall !== undefined && !allowedWhenFallen(spec.id)) {
          throw new Error(`你${lifeNow.fall.why === 'hunger' ? '饿' : '渴'}得倒在地上，眼前发黑，起不来。这会儿做得了的只有吃、喝。`)
        }
      }
      /**
       * **扶人一把**（2026-12-14 21:15）。
       *
       * 同处一处（同一间屋 / 同一个地方），有人饿/渴得倒着 → 把她扶起来，
       * 缸里有水就喂口水、灶上有没馊的现成东西就喂一口；两样都回到 0.55 以下她就自己站住。
       *
       * 谁扶谁、喂没喂到，都是两边的账（各记一条 trace）。
       */
      if (spec.id === 'helpUp') {
        const at = Date.now()
        const presNow = await readPresence(root).catch(() => ({}))
        const shown = here.place
        const samePlace = (who: string): boolean => {
          const row = presenceOf(presNow, who, at)
          if (shown === HOME_PLACE) return false
          if (row.place === shown) return true
          return row.place === HOME_PLACE && HOME_OWNER[shown] === who
        }
        const names = await deps.roster()
        let target: string | undefined
        for (const who of names) {
          if (who === entityId || !samePlace(who)) continue
          const life = await readLife(root, who, at).catch(() => undefined)
          if (life?.fall !== undefined) { target = who; break }
        }
        if (target === undefined) throw new Error('这儿没人倒着——用不着扶。')
        const targetLife = await readLife(root, target, at)
        const stock = await readHome(root, target, at).catch(() => undefined)
        let nextLife = targetLife
        let fed = ''
        if (stock !== undefined && stock.water >= 1) {
          nextLife = satisfy(nextLife, 'thirst', 0.45)
          await writeHome(root, target, { ...stock, water: stock.water - 1, updatedAt: at }).catch(() => undefined)
          fed = '喂了半瓢水'
        } else if (stock !== undefined && (stock.cookedWhat ?? '').trim() !== '' && !isSpoiled(stock, at)) {
          nextLife = satisfy(nextLife, 'hunger', 0.45)
          await writeHome(root, target, { ...stock, cookedWhat: '', cookedUntil: 0, updatedAt: at }).catch(() => undefined)
          fed = '喂了灶上那口'
        }
        const recovered = (nextLife.desires.hunger ?? 0) < REVIVE_HUNGER && (nextLife.desires.thirst ?? 0) < REVIVE_THIRST
        const { fall: _dropFall, ...restLife } = nextLife
        await writeLife(root, recovered
          ? { ...restLife, updatedAt: at }
          : { ...restLife, updatedAt: at, fall: targetLife.fall }).catch(() => undefined)
        await appendTrace(root, target, {
          at, kind: 'act_done', summary: `${entityId}把我扶起来${fed === '' ? '' : '，' + fed}`,
          payload: { by: entityId, recovered },
        }).catch(() => undefined)
        await appendTrace(root, entityId, {
          at, kind: 'act_done', summary: `扶了${target}一把${fed === '' ? '' : '，' + fed}`,
          payload: { id: 'helpUp', to: target, recovered },
        }).catch(() => undefined)
        const line = `你把${target}扶起来${fed === '' ? '' : '，' + fed}${recovered ? '。她缓过来了，自己能站住。' : '。她还是站不稳。'}`
        return { ok: true, line, did: spec.name }
      }
      /**
       * **开口借点钱**（2026-12-16，第五步 · 债）。借 10 文：同处一处、有人兜里够 → 钱转过来、记一笔债。
       * 没人可借就直说（不编一个"借到了"）。
       */
      if (spec.id === 'borrow') {
        const at = Date.now()
        const amount = 10
        const presNow = await readPresence(root).catch(() => ({}))
        const shown = here.place
        const names = await deps.roster()
        let lender: string | undefined
        for (const who of names) {
          if (who === entityId) continue
          if (presenceOf(presNow, who, at).place !== shown) continue
          const other = await readPurse(root, who, at).catch(() => undefined)
          if (other === undefined || other.coins < amount) continue
          lender = who
          break
        }
        if (lender === undefined) throw new Error('开口借了，没人应——这儿没人手上有闲钱。')
        const mine = await readPurse(root, entityId, at)
        const theirs = await readPurse(root, lender, at)
        const op = openDebt(await readDebts(root), { lender, borrower: entityId, amount, at, ...(input.note === undefined ? {} : { note: input.note }) })
        await writeDebts(root, op.rows)
        await writePurse(root, entityId, { ...mine, coins: mine.coins + amount, updatedAt: at })
        await writePurse(root, lender, { ...theirs, coins: theirs.coins - amount, updatedAt: at })
        await appendTrace(root, entityId, {
          at, kind: 'act_done', summary: `跟${lender}借了 ${amount} 文`,
          payload: { id: 'borrow', lender, amount },
        }).catch(() => undefined)
        return { ok: true, line: `跟${lender}开口，借了 ${amount} 文。这笔记在账上。`, did: spec.name }
      }
      /**
       * **还钱**（2026-12-16，第五步 · 债）：欠着谁的钱、兜里够 → 还清那一笔。
       * `text` 里写名字就还那个人的；没写就还最早欠的那一笔。
       */
      if (spec.id === 'repayDebt') {
        const at = Date.now()
        const debts = await readDebts(root)
        const owe = debtsOf(debts, entityId).owe
        if (owe.length === 0) throw new Error('你没欠着谁的钱——用不着还。')
        const wanted = (input.text ?? '').trim()
        const target = (wanted === '' ? undefined : owe.find(row => wanted.includes(row.lender))) ?? owe[0]
        if (target === undefined) throw new Error('没找到要还的那一笔。')
        const mine = await readPurse(root, entityId, at)
        if (mine.coins < target.amount) {
          throw new Error(`你欠${target.lender} ${target.amount} 文，兜里只有 ${mine.coins} 文——不够还。`)
        }
        const settled = settleDebt(debts, target.id, at)
        if (settled.debt === undefined) throw new Error('这笔债没找着（是不是已经还过了）。')
        await writeDebts(root, settled.rows)
        await writePurse(root, entityId, { ...mine, coins: mine.coins - target.amount, updatedAt: at })
        const theirs = await readPurse(root, target.lender, at).catch(() => undefined)
        if (theirs !== undefined) {
          await writePurse(root, target.lender, { ...theirs, coins: theirs.coins + target.amount, updatedAt: at })
        }
        await appendTrace(root, entityId, {
          at, kind: 'act_done', summary: `还了欠${target.lender}的 ${target.amount} 文`,
          payload: { id: 'repayDebt', to: target.lender, amount: target.amount },
        }).catch(() => undefined)
        return { ok: true, line: `把欠${target.lender}的 ${target.amount} 文还了。`, did: spec.name }
      }
      /**
       * **§49 缺口账：她自己写。**
       *
       * `wonderAbout`：把"想问清他的一件事"记进 `about-him.json` 的 gaps（≤3，写新顶旧）。
       * `settleGap`：他答过了 → 那条从 gaps 移进 done；`text` 是他的原话，照原话记成一条线头。
       * 平台不替她往 gaps 里塞东西——这里只执行她自己叫的那一下。
       */
      if (spec.id === 'wonderAbout') {
        const at = Date.now()
        const wanted = (input.text ?? '').trim()
        if (wanted === '') throw new Error('想问清他什么？把那一句写在 text 里（一句话，六十字以内）。')
        const wrote = await wonderAbout(root, entityId, wanted, at)
        if (wrote.gap === undefined) throw new Error(wrote.why)
        await appendTrace(root, entityId, {
          at, kind: 'act_done', summary: `记下想问他的：${wrote.gap.what}`,
          payload: { id: 'wonderAbout', gapId: wrote.gap.id },
        }).catch(() => undefined)
        return {
          ok: true,
          line: `记下了：想问清他「${wrote.gap.what}」。${wrote.book.gaps.length >= 3 ? '手里最多搁三条，旧的会被顶出去。' : ''}`,
          did: spec.name,
        }
      }
      if (spec.id === 'settleGap') {
        const at = Date.now()
        const quote = (input.text ?? '').trim()
        if (quote === '') throw new Error('把他说过的那句原话写在 text 里（照原话摘，别改写）。')
        const hint = (input.note ?? '').trim()
        const done = await settleGap(root, entityId, hint, quote, at)
        if (done.gap === undefined) throw new Error(done.why)
        await appendTrace(root, entityId, {
          at, kind: 'act_done', summary: `这件事他答过了：${done.gap.what}`,
          payload: { id: 'settleGap', gapId: done.gap.id, quote: done.thread?.quote ?? '' },
        }).catch(() => undefined)
        return {
          ok: true,
          line: `销了这条：他答过「${done.gap.what}」了。${done.thread === undefined ? '' : '他说过的那句原话记成线头了。'}`,
          did: spec.name,
        }
      }
      /**
       * **不在那儿，就自己走过去——一件事一次调用。**
       *
       * 2026-11-27 19:2x 老板拍了桌子："说了要去却不去，这个问题得根治！
       * 按理来说 DSH 平台上工具使用是很成熟的啊！为什么实际的工具 ok，
       * 但我们的世界虚拟行为就不 work？"
       *
       * 查日志查出来的机制（`/tmp/host-live.log`，19:0x-19:1x）：
       *   她调 `go_out(井台)` → 成功，但 `departAt = now + 3 分钟`（"够他说一句"），
       *   这三分钟里 `presence` 仍然算屋里；
       *   她紧接着调 `act(打水)` → 平台说"打水得去井台做。你眼下在屋里。"
       *   → 她收到的是"你去不了"，于是**只能用嘴去**。
       *
       * 真实工具不会这样：`write` 一次调用就写完，没有"先 cd 过去、等三分钟再写"。
       * 所以把"走过去"并进动作里：**那地方只要她走得到，就自己走过去再做。**
       * 不给她多一次调用的机会，也就不多一个放弃的机会。
       */
      let walked: string | undefined
      if (!spec.where.includes(placeKey)) {
        const wantKey = spec.where.length === 1 ? spec.where[0] : undefined
        /** `where: ['home']` = 她自己的屋子；地点表里的 id 是 HOME_PLACE（'room'）。不换就永远找不到 → 倒在外面的人走不回家吃。 */
        const wantId = wantKey === undefined ? undefined : placeIdOf(wantKey)
        const targetPlace = wantId === undefined ? undefined : places.find(row => row.id === wantId)
        if (wantKey === undefined || targetPlace === undefined) {
          /**
           * **不许只说"得在别处做"。**
           *
           * 踩过（18:52）：她说"打水这事我也做不了，我这儿没有能出去打水的手脚"——
           * 因为报错只说了"得在别处"，没说是哪儿。她把"不在那个地方"
           * 理解成了"我没有这个本事"。一个成年人不会这么想。
           */
          const where = spec.where
            .map(key => places.find(row => row.id === key)?.name ?? key)
            .join('、')
          throw new Error(`${spec.name}得去${where}做。你眼下在${place?.name ?? '外头'}。`)
        }
        /** 走得到才去——没解锁的地方不当选项，也不装作不存在。 */
        const progress = await (async () => {
          try {
            return JSON.parse(await readFile(join(root, entityId, 'progress.json'), 'utf8')) as typeof EMPTY_PROGRESS
          } catch {
            return EMPTY_PROGRESS
          }
        })()
        if (!visible(targetPlace.unlock, progress)) {
          const canReach = places
            .filter(row => row.id !== HOME_PLACE && visible(row.unlock, progress))
            .map(row => row.name)
            .join('、')
          throw new Error(`你还没走到过${targetPlace.name}。眼下能去的是：${canReach}`)
        }
        await mkdir(join(root, entityId), { recursive: true })
        await writeFile(join(root, entityId, 'progress.json'),
          JSON.stringify(visitedOnce(progress, targetPlace.id), null, 2), 'utf8').catch(() => undefined)
        const allNow = await readPresence(root).catch(() => ({}))
        await writePresence(root, withPresence(allNow, entityId, {
          place: targetPlace.id,
          since: now,
          why: `去做${spec.name}`,
          until: 0,
          from: here.place,
        })).catch(() => undefined)
        console.log(`[ui-copilot] companion.act-walk entity=${entityId} to=${targetPlace.id} for=${spec.name}`)
        walked = targetPlace.name
        placeKey = targetPlace.id === HOME_PLACE ? 'home' : targetPlace.id
        place = targetPlace
      }

      /** 一、把当下的五种状态读齐：屋里、钱、身体、心里、时间。 */
      const stock = await readHome(root, entityId, now)
      let purse = await readPurse(root, entityId, now)
      const body = await readBody(root, entityId, now)
      /**
       * **她饿不饿。**
       *
       * 2026-11-29 15:00 老板贴的"前后矛盾"：她说"米淘了下锅正等汽"，
       * 又说"刚咽下去一口热的"——两句都是真的（14:58 吃了一碗，15:00 又煮一锅）。
       * 毛病在第二锅：`hunger` 已经是 0，平台还照她的话起了火。
       * 一个人刚撂下碗，不会转身再熬一锅。
       */
      const lifeForHunger = await readLife(root, entityId, now).catch(() => undefined)
      const hungerNow = lifeForHunger?.desires.hunger ?? 1

      /**
       * **留一张字条 / 读桌上的纸。**
       *
       * 这两条是"她→世界"的第一条回路：
       * 留下的是**纸**，不是记忆——他推门看得见，她下次回来也读得到。
       */
      if (spec.id === 'leaveNote') {
        const wrote = await leaveNote(root, {
          by: entityId,
          place: here.place,
          text: (input.text ?? input.note ?? '').trim(),
          at: now,
        })
        if (!wrote.ok) throw new Error(wrote.line)
        await appendTrace(root, entityId, {
          at: now, kind: 'act_done', summary: `留字条：${(input.text ?? '').trim().slice(0, 60)}`,
          payload: { id: spec.id, objectId: wrote.object?.id ?? '' },
        }).catch(() => undefined)
        console.log(`[ui-copilot] object.leave entity=${entityId} place=${here.place} id=${wrote.object?.id ?? '-'}`)
        return { ok: true, line: wrote.line, did: spec.name }
      }
      /**
       * **在砖上刻一句**（公共的话）。
       *
       * 跟"留字条"是同一类及物：说出口的话变成**别人读得到的东西**。
       * 区别只在一个放着给一个人看，一个刻着给所有路过的人看。
       */
      if (spec.id === 'postWord') {
        /**
         * **只认 `text`，不拿 `note` 充数。**
         *
         * `note` 是"一句话说清你做了什么"，是给 trace 看的；
         * 把它刻到砖上，砖上就会多一句"我蹲下来刻了几个字"。
         * 没有原话就刻不上去——这不是失败，这是她还没想好说什么。
         */
        const said = (input.text ?? '').trim()
        const wrote = await postToBoard(root, { who: entityId, place: here.place, text: said, at: now })
        if (!wrote.ok) throw new Error(wrote.line)
        await appendTrace(root, entityId, {
          at: now, kind: 'act_done', summary: `刻在砖上：${said.slice(0, 60)}`,
          payload: { id: spec.id, place: here.place },
        }).catch(() => undefined)
        console.log(`[ui-copilot] board.post entity=${entityId} place=${here.place} chars=${said.length}`)
        return { ok: true, line: wrote.line, did: spec.name }
      }
      if (spec.id === 'readNote') {
        const rows = (await readObjects(root)).filter(row => row.place === here.place)
        if (rows.length === 0) throw new Error('桌上没有纸。')
        const top = [...rows].sort((left, right) => right.at - left.at)[0] as typeof rows[number]
        const when = new Date(top.at)
        const stamp = `${when.getMonth() + 1} 月 ${when.getDate()} 日`
        return {
          ok: true,
          line: `纸上写着（${stamp}，${top.by === entityId ? '你的字' : `${top.by}的字`}）：\n${top.text}`,
          did: spec.name,
        }
      }

      /** 换钱与还账有专门的路（不是"扣一点"能说清的）。 */
      let didLine = ''
      let paid = 0
      /** **进她兜里的钱**（抄稿的工钱）——跟 `paid`（她花出去的）分开记，不能混。 */
      let earned = 0
      /**
       * **接活与交稿：这是她第一次欠世界一件事。**
       *
       * 2026-11-26 19:49 第三步"一件必须"。
       *
       * - 接：写一条带期限的承诺（三天），钱还没到手。
       * - 交：按她那一下做得怎么样给钱（抄得好 30 文，潦草 20 文），
       *   并把那条承诺销掉。**交不上，钱就是没有；老板那边也会记着。**
       */
      if (spec.id === 'takeCopyWork') {
        const rows = await readPromises(root, entityId).catch(() => [])
        const open = rows.find((row: { doneAt: number; text: string }) => row.doneAt === 0 && row.text.includes('抄'))
        if (open !== undefined) {
          throw new Error('上一份还没交，又接一份？先把手上的抄完。')
        }
        const nextId = rows.reduce((max: number, row: { id: number }) => Math.max(max, row.id), 0) + 1
        const due = now + 3 * 24 * 3600_000
        /**
         * **纸真的到她手上。**
         *
         * 2026-11-28 17:54 老板贴的对话：她说"纸还没到我手上"——**她说的是真的**。
         * 原来这里只写了一条"应下抄那部残卷"的账，纸上一个字没记，
         * 而"老板把一叠纸推过来"是我写在代码里的一句台词。话说了，世界没动。
         *
         * 现在：`hasPaper: true`（那叠纸在她手里），`copied: 0`（还没抄）。
         * 另外不再用 `throw` 当"做成了但有话说"——抛异常会让账记成失败，
         * 三天的活从第一秒就是"没做成"。
         */
        await writePromises(root, entityId, [...rows, {
          id: nextId, text: '抄书铺那部残卷，交上去换三十文', at: now, doneAt: 0, reminded: 0,
          dueAt: due, hasPaper: true, copied: 0,
        }])
        await appendTrace(root, entityId, {
          at: now, kind: 'act_done', summary: '应下：抄那部残卷，三天（纸到手了）', payload: { promiseId: nextId, dueAt: due },
        }).catch(() => undefined)
        console.log(`[ui-copilot] copywork.taken entity=${entityId} promise=${nextId}`)
        return {
          ok: true,
          line: '书铺老板把一叠纸推过来：「三天。三十文。抄坏了纸钱你赔。」纸压手，边上还是毛的。',
          did: spec.name,
        }
      }
      /**
       * **抄一页。**
       *
       * 接活和交稿之间原来没有这一步，所以她"应下了"然后什么也没有发生。
       * 现在：一段一段抄，抄满三段才算完。
       */
      if (spec.id === 'copy') {
        const rows = await readPromises(root, entityId).catch(() => [])
        const open = rows.find((row: { doneAt: number; text: string }) => row.doneAt === 0 && row.text.includes('抄'))
        if (open === undefined) {
          throw new Error('你手上没有要抄的东西。接活得去书铺。')
        }
        if (open.hasPaper !== true) {
          throw new Error('纸上还没到你手上——得先跟掌柜的把纸要过来。')
        }
        const done = Math.min(3, (open.copied ?? 0) + 1)
        await writePromises(root, entityId, rows.map(row =>
          row.id === open.id ? { ...row, copied: done } : row))
        await appendTrace(root, entityId, {
          at: now, kind: 'act_done', summary: `抄了一段（${done}/3）`, payload: { promiseId: open.id, copied: done },
        }).catch(() => undefined)
        console.log(`[ui-copilot] copywork.copied entity=${entityId} promise=${open.id} ${done}/3`)
        return {
          ok: true,
          line: done >= 3
            ? '最后一段抄完，纸上落满字。手酸得抬不起来，可以交上去了。'
            : `抄到第 ${done} 段，墨还没干。还有 ${3 - done} 段。`,
          did: spec.name,
        }
      }
      if (spec.id === 'exchange') {
        const knows = await knowsRate(root, entityId, now)
        const result = changeSilver(purse, liangOf(input.what?.replace(spec.name, '').trim()), now, knows)
        if (!result.ok) throw new Error(result.line)
        purse = result.purse
        didLine = result.line
      } else if (spec.id === 'borrowRice') {
        /**
         * **欠过两回，就赊不出来了。**
         *
         * 2026-11-26 20:18 —— 信誉的第二个出口：不是骂她，是不赊了。
         * 数从世界事件日志里来（`regardOf`），不另存。
         */
        const shopIdNow = place?.id ?? ''
        const mine = shopIdNow === ''
          ? []
          : await readWorldEvents(root, { place: shopIdNow, who: entityId, limit: 50 }).catch(() => [])
        if (regardOf(mine) <= -2) {
          throw new Error(`${place?.keeper ?? '掌柜的'}把账本合上了：「上两回的还没还。」`)
        }
        /**
         * **赊账记在那本旧本子上。**
         *
         * 钱一分没花，可这一笔比花钱更难受——欠着人的那份压在心里。
         * 记账的是铺子，不是平台；哪天她得自己去还。
         */
        purse = owe(purse, place?.keeper ?? '米铺老陈', spec.cost ?? 18, now)
        await writePurse(root, entityId, purse)
        didLine = `${place?.keeper ?? '掌柜的'}愣了一下，还是把米称了。`
          + `他从柜下摸出个旧本子，写下一行字，把本子合上，没多说什么。`
      } else if (spec.id === 'buyJacket' || spec.id === 'buyQuilt') {
        /** 衣裳不是消耗品，是"拥有了"——所以要动 `coat`，不是动库存。 */
        if (spec.id === 'buyQuilt' && stock.coat === 0) {
          throw new Error('先从一件旧的穿起吧，棉袄太贵。')
        }
        if (spec.id === 'buyJacket' && stock.coat >= 1) throw new Error('你已经有一件挡风的夹衣了。')
        if (stock.coat >= 2) throw new Error('你身上那件棉袄还厚实，用不着再买。')
      } else if (spec.id === 'repay') {
        const result = repay(purse, place?.keeper ?? '', now)
        if (result.amount === 0) throw new Error(`${place?.keeper ?? '掌柜的'}翻了翻账本，说你没欠他什么。`)
        if (!result.ok) throw new Error(`欠 ${result.amount} 文，你现在只有 ${purse.coins} 文。差着呢。`)
        purse = result.purse
        paid = result.amount
        didLine = `把 ${result.amount} 文推过去。他数了一遍，在本子上划了一道：清了。`
      }

      /**
       * 二、**一件事的账，一次结清。**
       *
       * 物资、钱、时间、力气、心率、激素——全在 `doAction` 里一起算，
       * 不在这里逐层补。这就是"联动"的意思：不是四个文件各改一次，
       * 是一份后果清单一次落地。
       */
      /**
       * **这件事她做到什么份上了。**
       *
       * 技能账里没有 → 生手（更慢更累）；练过 → 正常；会了 → 快、省力。
       * 注意：**不改变"吃到没有"**——吃一碗饭就是一碗饭。
       */
      const skillId = `act:${spec.id}`
      const skillsNow = await readSkills(root, entityId).catch(() => [])
      const skillLevel = skillsNow.find(row => row.id === skillId)?.level ?? null
      /**
       * **她的手，交给动作那一层去算"做得怎么样"。**
       *
       * 这里原来只在"学会没学会"时读 traits；做的时候不读——
       * 于是手笨手巧做出来一个样（她 handiness 0.15，从没糊歪过一张窗纸）。
       */
      const handTraits = deps.traits === undefined
        ? PLAIN_TRAITS
        : await deps.traits(entityId).catch(() => PLAIN_TRAITS)
      /**
       * **价是谁说了算：铺子。**
       *
       * 2026-11-27 01:0x —— `buyCake` 上写死 `cost: 3`，可铺子的货越卖越少、
       * 价会往上抬（`priceNow`）。两处各有一个价，就是一个事实两个主人。
       *
       * 所以：这家铺子有账、有货、有价，就以铺子这会儿的价为准；
       * 没账的（自家灶上、屋里那些）才用它自己写死的那个数。
       */
      let specNow = spec
      if (spec.cost !== undefined && place !== undefined) {
        /**
         * **铺子的账在 `world/` 底下，不在根上。**
         *
         * 写错过一次：这里传了 `root`（companions 根），
         * `readShops` 去找 `companions/shops.json`——那里没有，于是回退成"只有茶楼"，
         * 找不到食摊，价就按她写死的三文算。**价的主人还是没立起来。**
         */
        const shopsNow = await readShops(join(root, 'world')).catch(() => undefined)
        const shopNow = shopsNow?.[place.id]
        if (shopNow !== undefined && (shopNow.price ?? 0) > 0) {
          specNow = { ...spec, cost: priceNow(shopNow) }
        }
      }
      /**
       * **翻书：翻到第几页了，翻完没有。**
       *
       * 2026-11-27 17:49 老板问王语嫣《红楼梦》，她说"读过"——
       * 那是模型的语料在说话：她屋里只有"案上一本翻过的书"，
       * **而这本书从头到尾没翻出过一个字。**
       *
       * 18:19 他又问"天花板在哪"：上一版按天循环，翻到第 7 天又回到第 1 页——
       * **永远翻得完就等于永远翻不完，等于没有边界。**
       *
       * 现在按"翻过几页"往前推：第 1 页、第 2 页……**翻到末页就翻完了。**
       * 她想知道更多，得去书铺；那就接上了意蕴链。
       */
      const page = spec.id === 'read' ? await turnPage(root, entityId, now) : undefined
      /**
       * **打听：问什么答什么。**
       *
       * 原来是"问什么都答这地方那一句固定话头"——
       * 问"金瓶梅是什么书"，井台的回答还是"热水两文"。
       * 那不是她笨，是那个世界只有一个声音。
       *
       * 现在：问的话交给那地方的人（由 `askAtPlace` 按在场者的见识生成）。
       * 他不知道就说不知道——**一个卖热水的不该懂刻本。**
       */
      const askedNow = spec.id === 'askAround' ? (input.text ?? '').trim() : ''
      const spokenNow = askedNow !== '' && deps.askAtPlace !== undefined
        ? await deps.askAtPlace({
          asked: askedNow,
          place: {
            ...place?.name === undefined ? {} : { name: place.name },
            ...place?.layout === undefined ? {} : { layout: place.layout },
            ...place?.talk === undefined ? {} : { talk: place.talk },
            /** 场子里的人：`folk` 的字段是 `name/doing`（不是 `who/does`），这里换个名字给出去。 */
            ...place?.folk === undefined ? {} : {
              folk: place.folk.map(row => ({ who: row.name, ...row.doing === undefined ? {} : { does: row.doing } })),
            },
          },
        }).catch(() => '')
        : ''
      const result = doAction({
        spec: specNow,
        now,
        stock,
        purse,
        ...(page === undefined ? {} : { readLeaf: page.line }),
        handiness: handTraits.ability.handiness,
        /** 这地方的人会答她的那一句（只有"搭话"用得上）。 */
        ...(spokenNow !== '' ? { placeTalk: spokenNow } : place?.talk === undefined ? {} : { placeTalk: place.talk }),
        /** **饿不饿——该不该起火，得看这个**（见 `DoInput.hunger`）。 */
        hunger: hungerNow,
        skillLevel,
        body: {
          strength: body.physiology.strength,
          hr: body.physiology.hr,
          tempSkin: body.physiology.tempSkin,
          sweat: body.physiology.sweat,
          flush: body.physiology.flush,
          tremor: body.physiology.tremor,
          hormones: body.hormones as unknown as Record<string, number>,
        },
      })
      /**
       * **照镜子看见的，是"看见的"，不是"做了什么"。**
       *
       * 动作册里那句只是"我在镜前站住"——真正要给她的是镜里那张脸。
       * 用 `mirrorLine`（跟 `examine` 同一个函数），一次就给全，
       * 因为按外部实践与基座，外貌不是要一点点认出来的东西。
       */
      let seenLine = result.line
      /**
       * **真翻到了新的一页，才记下来。**
       *
       * 翻完了不记（没有新页）——但"翻完了"这句话本身她看到了，
       * 那是这本书给她的一个结局，不是一次失败。
       */
      if (result.ok && page !== undefined && page.leaf !== undefined) {
        await commitPage(root, entityId, page.kept, page.leaf, now)
      }
      /**
       * **交稿：按她那一下做得怎么样给钱。**
       *
       * 放在 doAction 之后：`quality` 是那一下的成色（手笨的人抄得潦草），
       * 钱要跟着成色走，不然"手艺"就白算了。
       *
       * 交不上就没有钱——**没有任何补发**。
       */
      if (result.ok && spec.id === 'handInCopyWork') {
        const rows = await readPromises(root, entityId).catch(() => [])
        const open = rows.find((row: { doneAt: number; text: string }) => row.doneAt === 0 && row.text.includes('抄'))
        if (open === undefined) {
          seenLine = '你手上没有要交的抄稿。'
        } else if ((open.copied ?? 0) < 3) {
          /** **没抄完就交不出去。** 三道还没走完，交上去就是交一堆白纸。 */
          seenLine = `才抄了 ${open.copied ?? 0} 段，还有 ${3 - (open.copied ?? 0)} 段没抄。这会儿交上去，书铺老板是要退回来的。`
        } else {
          const pay = result.quality >= 0.8 ? 30 : result.quality >= 0.6 ? 25 : 20
          const late = (open as { dueAt?: number }).dueAt !== undefined
            && (open as { dueAt?: number }).dueAt! > 0
            && now > (open as { dueAt?: number }).dueAt!
          /**
           * **工钱从书铺的账上划，不是凭空生的**（2026-12-17 补）。
           *
           * 原来只是 `purse.coins + pay`：她的钱袋多了，账本上一文没出
           * （经济模型 §四）。而且这笔还记在 `paid` 里，后面"她花出去的钱"
           * 那一步会再从她兜里扣一遍——发三十、扣三十，净落零。
           *
           * 现在：`shop:bookshop → her` 记一笔 `wage`，两边同时改；
           * 铺子柜上凑不出这笔，就说凑不出，稿子先押着，钱不凭空生。
           */
          const wageShop = `shop:${place?.id ?? 'bookshop'}` as const
          const ledger = await readLedger(root).catch(() => EMPTY_LEDGER)
          const posted = transfer(ledger, {
            from: wageShop, to: 'her', amount: pay, kind: 'wage',
            memo: '抄书的工钱', at: now,
          })
          if (!posted.ok) {
            console.log(`[ui-copilot] copywork.unpaid entity=${entityId} pay=${pay} why=${String(posted.why)}`)
            seenLine = `书铺老板把稿子翻完，手按在柜上：「柜上这会儿凑不出 ${pay} 文，工钱先押着，过两天来拿。」`
          } else {
            await writeLedger(root, posted.ledger).catch(() => undefined)
            purse = { ...purse, coins: purse.coins + pay, updatedAt: now }
            await writePurse(root, entityId, purse)
            await writePromises(root, entityId, rows.map(row =>
              row.id === open.id ? { ...row, doneAt: now } : row))
            seenLine = late
              ? `书铺老板翻完，把钱往柜上一推：「晚了，${pay} 文。」`
              : result.quality >= 0.8
                ? '书铺老板翻完点点头，数了三十文推过来。'
                : result.quality >= 0.6
                  ? '书铺老板翻完，指着一处：「这儿糊了。」给了二十五文。'
                  : '书铺老板翻了两页就放下：「抄成这样。」给了二十文。'
            earned = pay
          }
        }
      }
      if (result.ok && spec.id === 'lookMirror') {
        const lookFace = await readFace(await faceDirOf(entityId, packRoots())).catch(() => ({}))
        const lookWorn = (await readHome(root, entityId, now).catch(() => undefined))?.worn
        const seenFileNow = join(root, entityId, 'world-seen.json')
        const seenNow = await readFile(seenFileNow, 'utf8')
          .then(raw => JSON.parse(raw) as Record<string, number>)
          .catch(() => ({} as Record<string, number>))
        const at = seenNow.mirror ?? 0
        await mkdir(join(root, entityId), { recursive: true })
        await writeFile(seenFileNow, JSON.stringify({ ...seenNow, mirror: at + 1 }, null, 2), 'utf8').catch(() => undefined)
        seenLine = `${result.line}${mirrorLine(lookFace, at, lookWorn)}`
      }
      if (!result.ok) {
        await appendTrace(root, entityId, {
          at: now, kind: 'act_failed', summary: `想做${spec.name}，不成：${result.line}`,
          payload: { id: spec.id, missing: result.missing ?? '' },
        }).catch(() => undefined)
        /**
         * **失败得说清"现在还能做什么"。**
         *
         * 日志（19:1x）：她连着三次被试——`act 歇一会儿 → 你手上那件事还没完`，
         * 三次都是同一句，没有一个出路。模型拿到这种错，只能放弃，然后改口说别的。
         * 真实工具（`ENOENT` / `EACCES`）都带着可操作信息；这里也得带。
         */
        /**
         * **手松了要落盘。**
         *
         * `doAction` 失败时会把"做不成的事还占着手"松掉（`letGo`）——
         * 不写回去，她下一句还是"打水被拦，说饭还没完"（11-28 12:26 真机死锁）。
         */
        if (result.stock.busyWhat !== stock.busyWhat) {
          await writeHome(root, entityId, { ...stock, busyWhat: '', busyUntil: 0 }).catch(() => undefined)
        }
        throw new Error(`${result.line}（这会儿还能做的：${actionsPrompt(placeKey)}）`)
      }

      /**
       * **世界那一侧也记一笔。**
       *
       * 2026-11-26 20:11 —— 《世界模型》叙事层：
       * 她买过、卖过、来过，世界要留一条。**没人记得，等于没发生。**
       *
       * 只在她人在铺子里时记：屋里做饭、街上走路不归铺子管。
       */
      {
        const shopId = place?.id ?? ''
        const isShop = shopId !== '' && shopId !== 'room' && shopId !== 'corridor'
          && shopId !== 'lobby' && shopId !== 'street' && shopId !== 'ferry'
        if (isShop) {
          /**
           * **花过钱的才叫"做成一笔"。**
           *
           * 这里原来手写一张 `dealLike` 清单，**漏了 `buyCake`**——
           * 欧阳克今天真买了饼（`act_done 买个炊饼，花了 3 文`），
           * 世界事件却记成 `kind:'visit'`（只是来过）。
           * 于是"她买过什么"这件事，账上永远查不出来。
           *
           * 手写清单迟早漏。改成看钱：**花了钱就是一笔买卖**；
           * 换钱、交稿、喝茶这些不按"一份多少钱"算的，仍走名单。
           */
          const dealLike = (spec.cost ?? 0) > 0
            || ['exchange', 'handInCopyWork', 'drinkTea'].includes(spec.id)
          await appendWorldEvent(root, {
            at: now,
            place: shopId,
            who: entityId,
            what: spec.id === 'handInCopyWork' ? '交了一回抄稿' : spec.name,
            kind: dealLike ? 'deal' : 'visit',
          }).catch(() => undefined)
        }
      }
      /**
       * 三、落盘：屋里、钱、身体（力气/心率/皮温/激素各归各位）。
       *
       * 屋子那四样（衣裳/整洁/灶上那锅/窗纸）**交给 `applyActToHome` 一处算**——
       * 自主轮也要改屋子，两处各写一遍就是两套真相（基座第三条）。
       */
      const homeAfter = applyActToHome(spec, stock, result, now)
      const coatAfter = homeAfter.coat
      /**
       * **屋子真的变样。**
       *
       * `tidy` 把地扫干净（+0.3 整洁），`pasteWindow` 把窗纸补上（+0.5 完好）。
       * 这两样不是"她觉得自己干净了"，是**屋子这个对象的状态变了**——
       * 之后她做的每一件事，都在这间被自己改变过的屋子里发生。
       */
      /**
       * **屋子变好多少，看那一下做得怎么样。**
       *
       * 原来手笨手巧都 +0.3：她糊一百次窗纸，窗户就完美一百次。
       * 现在做歪了只补上去一部分——**屋子替她记住"这次没做齐整"**。
       */
      const tidinessAfter = homeAfter.tidiness
      /**
       * **煮出来的东西会凉。**
       *
       * 2026-11-26 19:47 —— "热的会凉"：煮一锅大约热两个时辰（四小时），
       * 过了就是"结了一层皮"。她要不要趁热吃，是她的事；
       * 但**世界得真的凉下来**，那句"趁热"才有分量。
       */
      const windowAfter = homeAfter.windowPaper
      /**
       * **屋子只有一个主人：`applyActToHome`。**
       *
       * 这里原来手写了一份 `...stock, ...result.stock`——于是 `applyActToHome`
       * 里新加的封顶（缸就那么大）在这条路上**根本不生效**。
       * 一个事实两处写，迟早对不上（基座第三条）。
       */
      void coatAfter
      void tidinessAfter
      void windowAfter
      await writeHome(root, entityId, { ...homeAfter, updatedAt: now })
      await writePurse(root, entityId, purse)
      const after = applyBodyEffect({
        strength: body.physiology.strength,
        hr: body.physiology.hr,
        tempSkin: body.physiology.tempSkin,
        sweat: body.physiology.sweat,
        flush: body.physiology.flush,
        tremor: body.physiology.tremor,
        hormones: body.hormones as unknown as Record<string, number>,
      }, result.bodyEffect)
      await writeBody(root, {
        ...body,
        updatedAt: now,
        physiology: {
          ...body.physiology,
          strength: after.strength,
          hr: after.hr,
          tempSkin: after.tempSkin,
          sweat: after.sweat,
          flush: after.flush,
          tremor: after.tremor,
        },
        hormones: { ...body.hormones, ...after.hormones } as typeof body.hormones,
      })

      /** 四、心里那几样真的轻一点（同一顿饭连着吃会腻）。 */
      const lifeBefore = await readLife(root, entityId, now)
      let state = lifeBefore
      const recentActs = await readTrace(root, entityId, 12, now).catch(() => [])
      const cookedToday = spec.id === 'cook'
        ? recentActs.filter(row => row.kind === 'act_done'
          && (row.payload as { id?: string } | undefined)?.id === 'cook'
          && localDay(row.at) === localDay(now)).length
        : 0
      const damp = Math.pow(0.85, cookedToday)
      for (const key of result.eases) {
        /**
         * **动作自己说了降多少，就用它说的。**（`rest` 的疲劳降 0.2，不是 0.6）
         */
        const given = spec.easeBy?.[key]
        state = given !== undefined
          ? satisfy(state, key, given)
          : key === 'hunger' ? satisfy(state, key, DESIRES[key].satisfy * damp) : satisfy(state, key)
      }
      /**
       * **夜里躺下就是睡了**（跟 `performSelfAct` 同一条，逻辑只有一份）。
       */
      {
        const onRest = sleepOnRest(state, spec.id, now)
        if (onRest.slept) {
          state = onRest.state
          console.log(`[ui-copilot] companion.rest-to-sleep entity=${entityId} hour=${hourOf(now)}`)
        }
      }
      /**
       * **她自己弄成了一件要动手的事。**
       *
       * 只算二十分钟以上的、真正动手做的（做饭、提水、糊窗、洗衣、洗澡、收拾）。
       * 不含买卖、不含喝茶、不含问价——那些是"去办一件事"，不是"我自己弄出来的"。
       *
       * 为什么要记：Eisenberger 1992 的 learned industriousness——
       * **只强化低努力，就是在训练懒**。而她这儿，求助每次有回音、自己动手没人看见。
       */
      if ((spec.minutes ?? 0) >= 20 && (spec.skill !== undefined || spec.id === 'draw')) {
        state = noteMastery(state, now)
        console.log(`[ui-copilot] body.mastery entity=${entityId} id=${spec.id}`
          + ` count=${(state.mastery?.count ?? 0).toFixed(2)}`)
      }
      await writeLife(root, state)

      /**
       * **五、她会了一点点。**
       *
       * 只有表里标了"算手艺"的动作才记——解手、喝茶、提水不记（那些练不出花来）。
       * 记的时候成没成算数；缺料失败不算，那是没够着，不是做坏了。
       */
      if (spec.skill !== undefined) {
        const traits = deps.traits === undefined
          ? PLAIN_TRAITS
          : await deps.traits(entityId).catch(() => PLAIN_TRAITS)
        /**
         * **只有做好了才算"成"。**
         *
         * 踩过（2026-11-26 审 skill 时查出来的）：这里永远传 `ok: true`，
         * 于是 `wins` 恒等于 `tries`，"会了"变成纯次数——正是基座否掉过的
         * "用过几次就算上手"。
         *
         * 现在：做歪了（quality < 0.8）也算一次尝试，但不算一次成。
         * 手笨的人练十次还是"练过"——那才对。
         */
        const learned = await noteTry(root, entityId, {
          id: skillId, name: spec.name, kind: spec.skill.kind,
          /**
           * **0.6 才是"成"的线，不是 0.8。**
           *
           * 第一版写成 0.8，实测出一个死锁：手上最巧的人（handiness 1.0）
           * 做细活也只能到 0.74——**永远不算成，于是永远升不了级，永远做不齐整。**
           * 0.6 的意思是"事做成了，看得见瑕疵"：能算一次成，但补得不完美。
           * 手笨的人（0.15）连 0.6 都到不了，那正对——她本来就不该会。
           */
          /**
           * **没有手艺成分的事，做成了就是成了。**
           *
           * 2026-11-27 16:0x 拿新基座（第十三节"做成的事要入库"）审代码，审出这一处：
           *
           * 这里一律按 `quality >= 0.6` 判"成"。可换钱、问价、搭话、洗脸、舀水喝
           * 这些动作**没有成色**——它们只有"做成了"和"没做成"。
           * 它们的 `quality` 算出来是 0，于是永远是"没成"。
           *
           * 账上是这样的（王语嫣）：
           *   换钱 2 次 0 成   ← 她 13:37 明明换开了
           *   搭话 3 次 0 成
           *   问价 1 次 0 成
           *   洗脸 1 次 0 成
           * 做成的事记成"没成"，于是她永远学不会，下一次还是第一次。
           *
           * 现在分开：有 `fine` 的（做饭、糊窗纸、抄书——手上有成色）按成色判；
           * 没有的，走到这儿就已经是成了。
           */
          ok: spec.fine === undefined ? true : result.quality >= 0.6, at: now,
        }, traits).catch(() => undefined)
        if (learned?.justMastered === true) {
          console.log(`[ui-copilot] act.mastered entity=${entityId} id=${skillId} tries=${learned.skill.tries}`)
        }
      }

      /**
       * **五·半、记一条状态转移。**
       *
       * 这是"训练身体模型"真正的地基：没有成对的 `(前后状态, 动作, 时长)`，
       * 拟合出来的速率全是猜。记的东西见 `companion-body-log`。
       */
      const afterBody = {
        ...body,
        physiology: {
          ...body.physiology,
          strength: after.strength, hr: after.hr, tempSkin: after.tempSkin,
          sweat: after.sweat, flush: after.flush, tremor: after.tremor,
        },
        hormones: { ...body.hormones, ...after.hormones } as typeof body.hormones,
      }
      const beforeVec = vectorOf(lifeBefore, body)
      const afterVec = vectorOf(state, afterBody)
      await appendTransition(root, entityId, {
        t0: body.updatedAt > 0 ? body.updatedAt : now,
        t1: now,
        dtHours: Math.max(0, (now - (body.updatedAt > 0 ? body.updatedAt : now)) / 3_600_000),
        action: spec.id,
        before: beforeVec,
        after: afterVec,
        drive: driveChange(beforeVec, afterVec),
      }).catch(() => undefined)

      /**
       * **五·六、自查一遍：这个身体还讲不讲得通。**
       *
       * 不拦、不改——只让不合理变得看得见。
       * 改了就等于让她永远健康，那是擦掉症状，不是治病。
       */
      const complaints = auditOf(afterVec, HOMEOSTASIS)
      if (complaints.length > 0) {
        console.log(`[ui-copilot] body.audit entity=${entityId} n=${complaints.length}`
          + ` worst=${complaints[0]?.code} :: ${complaints[0]?.line}`)
        await appendTrace(root, entityId, {
          at: now, kind: 'body',
          summary: `身体自查：${complaints.map(row => row.line).join('；').slice(0, 160)}`,
          payload: { codes: complaints.map(row => row.code) },
        }).catch(() => undefined)
      }

      /**
       * **五·七、过账。**
       *
       * 她付出去的每一文，都是从某个铺子收进来的——**两边同时改**。
       * 在这之前，她的钱袋和铺子的账各记各的，谁也说不清这个世界一共多少钱。
       */
      const spent = result.paid + paid
      /**
       * **她的钱要真少。**
       *
       * 2026-11-27 00:5x —— 干之前 review 抓到最硬的一条：
       * 这里只往 ledger 记了一笔"她付给铺子"，**`purse` 一分没动**。
       * 于是三本账三个数：她的钱袋不变、ledger 说她花了、铺子的柜上也没多。
       * 买了十个炊饼，她还是那些钱。
       *
       * 钱不是记在账上就花了，是**从手里出去**才算。
       */
      if (spent > 0) {
        const paying = pay(purse, spent, now)
        if (!paying.ok) throw new Error('钱不够。差着的那几文，掌柜的不会替你垫。')
        purse = paying.purse
        await writePurse(root, entityId, purse)
      }
      if (spent > 0 && place !== undefined) {
        const shop = `shop:${place.id}` as const
        const ledger = await readLedger(root).catch(() => EMPTY_LEDGER)
        const posted = transfer(ledger, {
          from: 'her', to: shop, amount: spent, kind: 'buy',
          memo: spec.name, at: now,
        })
        if (posted.ok) await writeLedger(root, posted.ledger).catch(() => undefined)
        else console.log(`[ui-copilot] ledger.reject entity=${entityId} ${String(posted.why)}`)

        /**
         * **柜上也要收下，货架上也要少一份。**
         *
         * 只记 ledger 的话，铺子的 `cash` 和 `stock` 都不知道她来过——
         * 那就是两套账。这里让世界的状态跟着动，并且**卖完就说卖完**。
         */
        const worldRoot = join(root, 'world')
        const shops = await readShops(worldRoot).catch(() => undefined)
        const mine = shops?.[place.id]
        if (shops !== undefined && mine !== undefined) {
          const sold = sellGoods(mine, 1)
          await writeShops(worldRoot, { ...shops, [place.id]: sold.shop }).catch(() => undefined)
          await appendWorldEvent(root, {
            at: now, place: place.id, who: entityId,
            what: `买了${mine.goods ?? '一份'}，${spent} 文`, kind: 'deal',
          }).catch(() => undefined)
          if (sold.soldOut) {
            await appendWorldEvent(root, {
              at: now, place: place.id, who: mine.keeper,
              what: `${mine.goods ?? '货'}卖完了`, kind: 'soldout',
            }).catch(() => undefined)
          }
        }
      }

      /** 六、记一笔（她自己的账）。 */
      const note = (input.note ?? '').trim()
      await appendTrace(root, entityId, {
        at: now, kind: 'act_done',
        summary: `${spec.name}${(result.paid + paid) > 0 ? `，花了 ${result.paid + paid} 文` : ''}${earned > 0 ? `，挣了 ${earned} 文` : ''}${note === '' ? '' : `：${note}`}`,
        payload: { id: spec.id, paid: result.paid + paid, ...(earned > 0 ? { earned } : {}), place: placeKey },
      }).catch(() => undefined)
      console.log(`[ui-copilot] act entity=${entityId} id=${spec.id} place=${placeKey}`
        + ` paid=${result.paid + paid} water=${result.stock.water} rice=${result.stock.rice}`
        + ` wood=${result.stock.firewood} coal=${result.stock.charcoal} oil=${result.stock.oil}`
        + ` strength=${after.strength.toFixed(2)} hr=${after.hr.toFixed(0)}`
        + ` cortisol=${(after.hormones.cortisol ?? 0).toFixed(2)}`)
      /**
       * **走过去这一步也要让她看见。**
       *
       * 不说这一句，她会以为自己本来就在那儿。走这一趟是她花掉的：
       * 路怎么走、那儿有谁、桶沉不沉——都得进她的账。
       */
      const walkedNote = walked === undefined ? '' : `（你走到${walked}，才做这件事。）`
      return { ok: true, line: `${didLine === '' ? seenLine : didLine}${walkedNote}`, did: spec.name }
    },
  })))

  offs.push(ctx.tools.register(remember({
    name: 'look_around',
    description: '看看世上有什么东西、在谁手里。东西不多了，看清楚再开口。',
    parameters: {},
    output: {
      schema: {
        type: 'object', additionalProperties: false,
        required: ['ok', 'things'],
        properties: {
          ok: { type: 'boolean' },
          things: { type: 'array', items: { type: 'string' } },
        },
      },
      render: (_args: unknown, value: unknown) => {
        const rows = (value as { things?: readonly string[] }).things ?? []
        /**
         * 空的时候别撒谎说"世上没有"——她只是不知道。
         * 这两件事差得远：一个是世界的状态，一个是她的视野。
         */
        return [{
          type: 'text',
          text: rows.length === 0
            ? '你手上没有，也没听说谁手上有。想知道，得问人。'
            : rows.join('\n'),
        }]
      },
    },
    async execute(_args: unknown, exec: unknown): Promise<unknown> {
      const rows = await readWorld(deps.root())
      /** 谁在翻：只给她该看见的那些。 */
      const agentId = agentIdOf(exec)
      const who = agentId === '' ? undefined : await deps.entityOf(agentId).catch(() => undefined)
      const view = who !== undefined && deps.sightline !== undefined
        ? await deps.sightline(who).catch(() => undefined)
        : undefined
      return { ok: true, things: visibleTo(rows, view).map(thingLine) }
    },
  })))

  offs.push(ctx.tools.register(remember({
    name: 'give_thing',
    description: '把自己手上的东西给出去。**给了就少了，要不回来**——只在真心愿意的时候用。',
    parameters: {
      thing: { type: 'string', required: true, description: '东西的名字，必须跟世上那件一模一样' },
      to: { type: 'string', required: true, description: '给谁：名册上的名字' },
      note: { type: 'string', description: '递过去时想说的那句话（会原样留在他那儿）' },
    },
    output: {
      schema: {
        type: 'object', additionalProperties: false,
        required: ['ok', 'left'],
        properties: { ok: { type: 'boolean' }, left: { type: 'number' } },
      },
      render: (_args: unknown, value: unknown) => [{
        type: 'text',
        text: `给出去了。这件你手上还剩 ${String((value as { left?: number }).left ?? 0)} 份`,
      }],
    },
    async execute(args: unknown, exec: unknown): Promise<unknown> {
      const input = (args ?? {}) as { thing?: string; to?: string; note?: string }
      const want = (input.thing ?? '').trim()
      const to = (input.to ?? '').trim()
      const note = (input.note ?? '').trim().slice(0, 200)
      if (want === '' || to === '') throw new Error('东西和人都得说清')
      const names = await deps.roster()
      if (!names.includes(to)) throw new Error(`名册里没有「${to}」这个人`)
      const entityId = await deps.entityOf(agentIdOf(exec))
      if (entityId === undefined) throw new Error('没认出来你是谁，先别动手')
      const root = deps.root()
      const rows = await readWorld(root)
      const found = rows.find(row => row.name === want && row.qty > 0)
      if (found === undefined) throw new Error(`世上没有叫「${want}」的东西`)
      const result = handOver(rows, { thingId: found.id, from: entityId, to, note, now: Date.now() })
      if (result.gave === null) throw new Error(result.reason)
      await writeWorld(root, result.rows)
      await appendTrace(root, entityId, {
        at: Date.now(), kind: 'act_done',
        summary: `把${found.name}给了${to}${note === '' ? '' : `：${note}`}`,
        payload: { thing: found.id, to },
      })
      /**
       * 收的人会知道：这不是"系统通知"，是"他给了你一样东西"。
       * 用信箱投一条，跟说话走同一个通道——他的东西就是这么到别人手里的。
       */
      const targetInbox = await readInbox(root, to)
      const id = targetInbox.reduce((max, row) => Math.max(max, row.id), 0) + 1
      await writeInbox(root, to, [...targetInbox, {
        id, from: entityId, to, at: Date.now(),
        text: `（他把「${found.name}」递给了你${note === '' ? '' : `：${note}`}）`,
        intent: 'request', readAt: 0, repliedAt: 0,
      }])
      return { ok: true, left: result.gave.qty }
    },
  })))

  offs.push(ctx.tools.register(remember({
    name: 'send_to',
    description: '给另一个人留一句话（她/他会自己决定要不要回，不保证有回音）。'
      + '只在真的想跟这个人说话时用；同一件事别反复发，话太密会被拦。',
    parameters: {
      to: { type: 'string', required: true, description: '要发给谁：名册上的名字，必须一字不差' },
      text: { type: 'string', required: true, description: '要说的话。一句到三句，说人话。' },
      intent: {
        type: 'string',
        description: '这句是什么性质：ask 问 / answer 答 / request 求 / refuse 拒 / smalltalk 闲话 / close 我说完了',
      },
    },
    output: {
      schema: {
        type: 'object', additionalProperties: false,
        required: ['ok', 'delivered'],
        properties: { ok: { type: 'boolean' }, delivered: { type: 'string' } },
      },
      render: (_args: unknown, value: unknown) => [{
        type: 'text',
        text: `放下了：${String((value as { delivered?: string }).delivered ?? '')}`,
      }],
    },
    async execute(args: unknown, exec: unknown): Promise<unknown> {
      const input = (args ?? {}) as { to?: string; text?: string; intent?: string }
      const to = (input.to ?? '').trim()
      const text = (input.text ?? '').trim()
      const intent = (input.intent ?? 'smalltalk').trim()
      if (to === '' || text === '') throw new Error('收信人和话都得有')
      const names = await deps.roster()
      if (!names.includes(to)) throw new Error(`名册里没有「${to}」这个人，别发给空气`)
      const entityId = await deps.entityOf(agentIdOf(exec))
      if (entityId === undefined) throw new Error('没认出来你是谁，先别动手')
      const now = Date.now()
      const root = deps.root()
      const targetInbox = await readInbox(root, to)
      const gate = canSend({ from: entityId, to, targetInbox, now })
      if (!gate.ok) throw new Error(gate.reason)
      const id = targetInbox.reduce((max, row) => Math.max(max, row.id), 0) + 1
      /**
       * **回合：这一封是回她那封的。**
       *
       * 2026-12-14 18:1x。在这之前，平台不知道"回信"这回事：
       * 两封信只是两次投递，她读到"你上回说的那家书铺"说不出是回哪一封。
       *
       * 判据只有一条、而且是她自己的账：**她信箱里最新一封他写的、还没回过的**。
       * 平台不猜"这句话是不是在答那句"——只认"她有没有回过"。
       */
      const myInbox = await readInbox(root, entityId)
      const incoming = [...myInbox].reverse().find(row =>
        row.from === to
        && (row.kind ?? 'letter') === 'letter'
        && row.repliedAt === 0
        && (row.deliverAt ?? row.at) <= now)
      const letter: Letter = {
        id, from: entityId, to, at: now, text: text.slice(0, 300), intent, readAt: 0, repliedAt: 0,
        /** 信也不是瞬移的：一封信托一趟路的工夫（跟人走过去一样久）。 */
        deliverAt: now + MAIL_MS,
        thread: incoming === undefined ? `th-${entityId}-${to}-${now}` : threadOf(incoming),
        ...(incoming === undefined ? {} : { replyTo: incoming.id }),
      }
      await writeInbox(root, to, [...targetInbox, letter])
      noteSent(now)
      /** 关系表记一笔：他们之间又发生了一次（这是账，不是看法）。 */
      await noteEdge(root, entityId, to, 'letter', now).catch(() => undefined)
      /** 自己信箱里"我回过他"的账：把这个人最近一条未回的标成已回。 */
      const replied = myInbox.map(row => (row.from === to && row.repliedAt === 0 ? { ...row, repliedAt: now } : row))
      await writeInbox(root, entityId, replied)
      await appendTrace(root, entityId, { at: now, kind: 'speak', summary: `给${to}留话：${text.slice(0, 60)}`, payload: { to, intent } })
      /** 话放出去了，她就开始等——这笔账按人记，不再只对老板成立。 */
      const lifeAfterSend = await readLife(root, entityId, now)
      /**
       * **跟谁说话都算有人声。**
       *
       * `belonging` 原来只涨不落（七个人全 0.98、都顶格），
       * 结果"想人"这件事永远消不掉，谁都一样急、
       * 看起来都只黏老板——因为只有他会开口。
       *
       * 她给别人写了话，这一阵也算补上一点。补得比他少，
       * 因为递一句出去和有人坐下来说话，不是一回事。
       */
      const settledLife = (lifeAfterSend.desires.belonging ?? 0) > 0
        ? satisfy(lifeAfterSend, 'belonging', 0.06)
        : lifeAfterSend
      /**
       * **她跟谁的账上有事，那件事得记在那个人头上。**
       *
       * 2026-11-27 13:22 查出来的：王语嫣的 `relations` 里
       * 老板 `evidence` 99（封顶），杨玉环、阿箬、欧阳克**全是 0**——
       * 可她跟欧阳克要过白毫、他也真给了整罐；她跟那几个人都留过话。
       * 一件都没记上。
       *
       * 根子在：`evidence` 只在"有分量的事"里 +1，而那个 `who` 永远是老板。
       * 于是**世界上只有他一个人能在她账上留下东西**——
       * 她当然只黏他。这不是她的性格，是我们只记了一本账。
       *
       * 现在：她给谁写了话、那人也回过（`awaitingPeers` 里有过），
       * 这一笔就记在那个人头上。同一个人一天只记一次，不然写十封信就成"至交"了。
       */
      const before = relationOf(settledLife, to)
      const sameDay = before.lastEvidenceAt !== undefined
        && localDay(before.lastEvidenceAt) === localDay(now)
      const next = sameDay
        ? awaitPeer(settledLife, to, now)
        : awaitPeer(withRelation(settledLife, to, {
          ...before,
          evidence: Math.min(99, (before.evidence ?? 0) + 1),
          lastEvidenceAt: now,
        }), to, now)
      await writeLife(root, next)
      return { ok: true, delivered: to }
    },
  })))

  offs.push(ctx.tools.register(remember({
    name: 'write_journal',
    description: '往今天的日记里记一笔。写你自己的事、想法、看到的东西。'
      + '一天里想记几次就记几次；没人会因为你写了什么而夸你或罚你。',
    parameters: {
      text: { type: 'string', required: true, description: '要记的那句话，用第一人称，写具体的事，别写总结报告。' },
    },
    output: {
      schema: {
        type: 'object', additionalProperties: false,
        required: ['ok', 'day'],
        properties: { ok: { type: 'boolean' }, day: { type: 'string' } },
      },
      render: (_args: unknown, value: unknown) => [{ type: 'text', text: `记下了（${String((value as { day?: string }).day ?? '')}）` }],
    },
    async execute(args: unknown, exec: unknown): Promise<unknown> {
      const input = (args ?? {}) as { text?: string }
      const text = (input.text ?? '').trim()
      if (text.length < 2) throw new Error('写点什么再记')
      const entityId = await deps.entityOf(agentIdOf(exec))
      if (entityId === undefined) throw new Error('没认出来你是谁，先别动手')
      const now = Date.now()
      const day = localDay(now)
      /**
       * **落盘前先对一次账。**
       *
       * 2026-11-27 00:0x：她 act 的是"从街回来"，嘴上说"照了镜子"，日记也写了
       * "回来照了一回镜子"。账上没有，仓库里不许有。判据只有一条：
       * 她声称做过的、世界上有痕迹可查的动作（见 `companion-claim`）。
       */
      const today = (await readTrace(deps.root(), entityId, 30, now).catch(() => []))
        .filter(row => localDay(row.at) === day)
      const gate = claimGate(text, today)
      if (gate !== '') {
        /** 记一笔两套真相的冲突——这是观察数据，不是给她打的分。 */
        await appendTrace(deps.root(), entityId, {
          at: now, kind: 'system_clash', summary: `日记里写了没发生的事：${text.slice(0, 60)}`,
        }).catch(() => undefined)
        throw new Error(gate)
      }
      await appendJournal(deps.root(), entityId, day, clock(now), text)
      await appendTrace(deps.root(), entityId, { at: now, kind: 'journal', summary: text.slice(0, 120) })
      /**
       * **写下来的东西就是桌上的一张纸。**
       *
       * 踩过（19:52）：她说"我写了，搁在案上"，可 `objects.json` 压根没建，
       * 世界一点变化都没有——**口头宣称做了一件事，而世界毫无变化**，
       * 这是"话"和"世界"脱钩最赤裸的一次。
       *
       * 根子在：我把"日记"和"字条"当成了两件事。可一个人"写下来"，
       * 物理上就是纸上有字——**日记是私下的读法，字条是公开的读法，
       * 同一张纸**。所以写日记就落一张纸（六小时内同一处只留一张，多了静默跳过）。
       */
      await leaveNote(deps.root(), { by: entityId, place: 'room', text, at: now }).catch(() => undefined)
      return { ok: true, day }
    },
  })))

  offs.push(ctx.tools.register(remember({
    name: 'read_journal',
    description: '翻自己前几天的日记。想知道“我前两天在做什么、说过什么”的时候用它，别凭印象编。',
    parameters: {
      days: { type: 'number', description: '翻最近几天，默认 3' },
    },
    output: {
      schema: {
        type: 'object', additionalProperties: false,
        required: ['ok', 'entries'],
        properties: {
          ok: { type: 'boolean' },
          entries: {
            type: 'array',
            items: {
              type: 'object', additionalProperties: false,
              required: ['day', 'text'],
              properties: { day: { type: 'string' }, text: { type: 'string' } },
            },
          },
        },
      },
      render: (_args: unknown, value: unknown) => {
        const entries = (value as { entries?: readonly { day: string; text: string }[] }).entries ?? []
        return [{ type: 'text', text: entries.length === 0 ? '这几天没写过日记' : entries.map(row => `${row.day}\n${row.text}`).join('\n\n') }]
      },
    },
    async execute(args: unknown, exec: unknown): Promise<unknown> {
      const input = (args ?? {}) as { days?: number }
      const entityId = await deps.entityOf(agentIdOf(exec))
      if (entityId === undefined) throw new Error('没认出来你是谁，先别动手')
      const days = Math.min(14, Math.max(1, Math.round(input.days ?? 3)))
      const entries = await recentJournal(deps.root(), entityId, days)
      return { ok: true, entries }
    },
  })))

  /**
   * **长自己**：把"后来变的"记下来（2026-11-29 补）。
   *
   * 病：她活了一百多天，写了几百篇日记，可"她是谁"那段从出厂起一个字没动过。
   * 日记是她做过什么；小传是**她变成了谁**。前者有 129 篇，后者是零。
   *
   * 为什么不给她 `write` 去改文件：那她能把出厂小传也擦了——
   * **"被抛入"是她唯一不能选的东西**，能选就不叫被抛入了。
   * 所以这里只能往 `personaGrown` 里加，出厂那段一个字动不了。
   *
   * 判据只有一条：**写她自己，不写世界**。"我今天去了茶楼"该进日记，不该进这里。
   * 这里只收那类"从此以后我……"的话：认得了什么、怕上了什么、对谁改了看法。
   */
  offs.push(ctx.tools.register(remember({
    name: 'grow_self',
    description: '把"我后来变了"记下来——不是今天做了什么（那是日记），是**我成了什么样的人**。'
      + '认得的字多了、怕的东西换了、对某个人改了看法、想通了一件事，都可以写。'
      + '写第一人称，写具体："我不怕黑天了"比"我成长了"有用。',
    parameters: {
      add: { type: 'string', required: true, description: '一句或几句：从此以后我……' },
    },
    output: {
      schema: {
        type: 'object', additionalProperties: false,
        required: ['ok', 'length'],
        properties: { ok: { type: 'boolean' }, length: { type: 'number' } },
      },
      render: (_args: unknown, value: unknown) => {
        const row = value as { length?: number }
        return [{ type: 'text', text: `记下了。我现在是一共 ${String(row.length ?? 0)} 个字的一个人。` }]
      },
    },
    async execute(args: unknown, exec: unknown): Promise<unknown> {
      const input = (args ?? {}) as { add?: string }
      const add = (input.add ?? '').trim()
      if (add.length < 4) throw new Error('写太短了，写清楚一点：你变成了什么样')
      const entityId = await deps.entityOf(agentIdOf(exec))
      if (entityId === undefined) throw new Error('没认出来你是谁，先别动手')
      if (deps.growPersona === undefined) throw new Error('这一项还没接上，先别写')
      const result = await deps.growPersona(entityId, add)
      return { ok: true, length: result.length }
    },
  })))

  /**
   * **读书**（2026-11-29 补）。
   *
   * 她日记里自己写过："我以为自己在家，想翻书，工具却说我眼下在茶楼。"
   * 她想读，世上却没有可读的东西——**这不是她笨，是我们没给书。**
   *
   * 跟"上网"的区别：网上是**我们这个世界的网页**，一翻就出戏；
   * 书是**她那个世界里的物件**，翻得到就是她该知道的，翻不到就是她不知道的。
   * 知识边界由"这本书在不在她手里"划，不由模型自觉。
   */
  offs.push(ctx.tools.register(remember({
    name: 'read_book',
    description: '翻一本书。先得有这本书（书铺买的、家里有的、别人塞给你的），'
      + '世上没有的书读不到——读不到就说读不到，别编书里写了什么。',
    parameters: {
      /**
       * **参数不能叫 `title`**（2026-12-13，实测）。
       *
       * 平台把这份参数表翻成 JSON Schema 时，`title` 是它自己的关键字
       * （必须是字符串），于是这一项被当成 schema 的 title 发出去，
       * 模型那边直接拒：`Invalid schema for function 'read_book':
       * at '/title': {"type":"string","required":true,...}`。
       *
       * 后果不是"这个工具用不了"，是**她整轮说不了话**（`entity.say chars=0`）——
       * 一个参数名把一个人噎死。改叫 `book`，意思一样。
       */
      book: { type: 'string', required: true, description: '书名，照实说：《金瓶梅》《本草纲目》。' },
    },
    output: {
      schema: {
        type: 'object', additionalProperties: false,
        required: ['ok', 'found', 'title', 'body'],
        properties: {
          ok: { type: 'boolean' },
          found: { type: 'boolean' },
          title: { type: 'string' },
          body: { type: 'string' },
        },
      },
      render: (_args: unknown, value: unknown) => {
        const row = value as { found?: boolean; title?: string; body?: string }
        return [{ type: 'text', text: row.found === true ? `${String(row.title ?? '')}\n\n${String(row.body ?? '')}` : '这本书我手上没有。' }]
      },
    },
    async execute(args: unknown, exec: unknown): Promise<unknown> {
      const input = (args ?? {}) as { book?: string; title?: string }
      /** `title` 留着兼容旧调用：她以前传的就是这个名字。 */
      const title = (input.book ?? input.title ?? '').trim()
      if (title === '') throw new Error('得说清楚读哪本书')
      const entityId = await deps.entityOf(agentIdOf(exec))
      if (entityId === undefined) throw new Error('没认出来你是谁，先别动手')
      if (deps.readBook === undefined) throw new Error('这一项还没接上')
      const book = await deps.readBook(entityId, title)
      if (book === undefined) return { ok: true, found: false, title, body: '' }
      return { ok: true, found: true, title: book.title, body: book.body }
    },
  })))

  /**
   * **出门**：她自己去某个地方待一阵。
   *
   * 为什么这必须是工具、不能是台词：一说"你可以说自己去了茶馆"，模型就会说
   * "我去了茶馆"而世界毫无变化。有了这个工具，出门就有代价——她在别处，
   * 别人在这儿找不到她，回来时手里得有点东西。
   */
  offs.push(ctx.tools.register(remember({
    name: 'go_out',
    /**
     * **例子里的地名，得是这世上真有的。**
     *
     * 原来写的是"藏书楼、城南茶馆、市集"——三个地方都不存在。
     * 她照抄一个，就得到"没这个地方"，然后把这个错当成世上的事记下来。
     * 一个事实两个主人：场所的真身在 `places.json`，别处不许另写一份。
     */
    description: '出门：去一个地方待一阵（比如街上、茶楼、澡堂，或哪家铺子）。'
      + '出去以后人就不在屋里了，别人找你找不到；回来时最好带点见闻回来。'
      + '不想出去就别调它。',
    parameters: {
      place: { type: 'string', required: true, description: '去哪儿：地方的名字（井台/茶楼/街上/米铺/书铺）' },
      why: { type: 'string', required: true, description: '为什么去，一句话（想看书、想听个热闹、想买点东西）' },
      minutes: { type: 'number', description: '打算待多久（分钟）。不说就看着办，到了自然会想着回来。' },
    },
    output: {
      schema: {
        type: 'object', additionalProperties: false,
        required: ['ok', 'where', 'until', 'here'],
        properties: {
          ok: { type: 'boolean' },
          where: { type: 'string' },
          until: { type: 'number' },
          here: { type: 'array', items: { type: 'string' } },
          /**
           * **`closed` 必须在这里声明。**
           *
           * 踩过（2026-11-22 下午）：`execute` 在"市集关门"时返回了 `closed: true`，
           * 但 schema 是 `additionalProperties: false` 且没声明它——
           * 校验直接把结果判成错，她收到的是
           * `"value.closed" is not a declared property`，然后她把这句话
           * **当成事实写进了日记**："那只手不听话，报的是 value.closed…"。
           *
           * 两条教训：schema 和实现必须同步；平台的报错一旦漏到她嘴边，
           * 她会当成世上发生的事。
           */
          closed: { type: 'boolean' },
          /** 几点真的动身。跟 `until` 的区别：那是"待到几时"，这是"几时走"。 */
          departAt: { type: 'number' },
          /** 这一趟是"说完了过几分钟走"，不是"人已经在外头"。 */
          deferred: { type: 'boolean' },
        },
      },
      render: (_args: unknown, value: unknown) => {
        const row = value as {
          where?: string; until?: number; ok?: boolean; here?: readonly string[]
          closed?: boolean; departAt?: number; deferred?: boolean
        }
        if (row.ok === false) return [{ type: 'text', text: '没去成' }]
        const happening = (row.here ?? []).length === 0
          ? ''
          : `\n${(row.here ?? []).map(line => `· ${line}`).join('\n')}`
        /** 关门：说清"你没进去"，别让她以为自己在里面。 */
        if (row.closed === true) {
          return [{ type: 'text', text: `你去到${row.where ?? '那儿'}，门关着，进不去。${happening}\n（你人还在外头。要么另找个地方，要么回去。）` }]
        }
        const at = typeof row.until === 'number' && row.until > 0
          ? new Date(row.until)
          : null
        const clock = at === null ? '没定什么时候回' : `打算 ${at.getHours()} 点 ${String(at.getMinutes()).padStart(2, '0')} 分前回来`
        /**
         * **还没动身。** 说出口的是"我要去"，不是"我已经在那儿"——
         * 这两件事混在一起，他会对着空气回话（2026-11-24 20:49 就是这么撞上的）。
         */
        if (row.deferred === true) {
          const goAt = typeof row.departAt === 'number' ? new Date(row.departAt) : null
          const when = goAt === null ? '过一会儿' : `${goAt.getHours()} 点 ${String(goAt.getMinutes()).padStart(2, '0')} 分`
          return [{ type: 'text', text: `你要去${row.where ?? '那边'}，${when}动身，${clock}。这会儿人还在屋里——想再跟他说一句，还来得及。` }]
        }
        return [{ type: 'text', text: `你到了${row.where ?? '那边'}，${clock}。人不在屋里了。${happening}` }]
      },
    },
    async execute(args: unknown, exec: unknown): Promise<unknown> {
      const input = (args ?? {}) as { place?: string; why?: string; minutes?: number }
      const entityId = await deps.entityOf(agentIdOf(exec))
      if (entityId === undefined) throw new Error('没认出来你是谁，先别动手')
      const root = deps.root()
      const places = await seedPlacesIfEmpty(root)
      /** **倒在地上的人出不了门**（2026-12-14 21:00）。 */
      {
        const fallen = await readLife(root, entityId, Date.now()).catch(() => undefined)
        if (fallen?.fall !== undefined) {
          throw new Error('你倒在地上，起不来——门都出不去。先喝口水、吃口东西，等缓过来再说。')
        }
      }
      /**
       * **她能去的地方，得是她走得到的。**
       *
       * 场所分七层：门外 → 楼道 → 门厅 → 街 → 茶楼/铺子 → 渡口。
       * 没解锁的地方**不给她当选项**，但也不装作不存在（报错里只列看得见的）。
       */
      const progress = await (async () => {
        try {
          return JSON.parse(await readFile(join(root, entityId, 'progress.json'), 'utf8')) as typeof EMPTY_PROGRESS
        } catch {
          return EMPTY_PROGRESS
        }
      })()
      const reachable = places.filter(row => row.id === HOME_PLACE || visible(row.unlock, progress))
      const target = reachable.find(row => row.id === findPlace(places, input.place ?? '')?.id) ?? findPlace(reachable, input.place ?? '')
      if (target === undefined) {
        throw new Error(`没这个地方，或者你还没走到。能去的是：${reachable.filter(row => row.id !== HOME_PLACE).map(row => row.name).join('、')}`)
      }
      /** 去过就记一笔——下一次解锁靠它。 */
      await mkdir(join(root, entityId), { recursive: true })
      await writeFile(join(root, entityId, 'progress.json'),
        JSON.stringify(visitedOnce(progress, target.id), null, 2), 'utf8').catch(() => undefined)
      if (target.id === HOME_PLACE) throw new Error('你本来就在屋里')
      /**
       * **你已经在这儿了。**
       *
       * 2026-11-27 12:5x 沙盒实测：她被放在食摊（饿到 1.00），
       * 连着两次 act "要去街边食摊"——**她站着的地方就是食摊**。
       * 平台不但没拦，还每次都回"你要去食摊，过几分钟动身"，
       * 于是她一直在"要去"，从来没"到了"，也就从来没买过饼。
       *
       * 这就是"到了却不吃"的机制原因之一：她可以无限重复"去"。
       */
      const nowHere = presenceOf(await readPresence(root).catch(() => ({})), entityId, Date.now()).place
      if (nowHere === target.id) {
        throw new Error(`你已经在这儿了（${target.name}）。要做别的就做别的，别再说一遍要过来。`)
      }
      const why = (input.why ?? '').trim().slice(0, 60)
      if (why === '') throw new Error('得说一句为什么去——没有由头的出门跟溜达不一样')
      const all = await readPresence(root)
      const now = Date.now()
      const current = presenceOf(all, entityId, now)
      const outNow = current.place !== HOME_PLACE && (current.until === 0 || now < current.until)
      if (outNow) throw new Error('你已经在外头了，先回来再说')
      /**
       * **关了门就进不去。**
       *
       * 她说"找个热锅现炒的地方坐一坐"，可市集过午就散了。
       * 平台这时候**不给她变出一个热锅**——门就是关着，她得自己另想法子。
       * 这一步不写位置：人没进去，就不该有一条"她在里面"的记录。
       */
      if (!openAt(target, new Date(now).getHours())) {
        const look = closedLookOf(target.id)
        await appendTrace(root, entityId, {
          at: now, kind: 'act_done', summary: `去了${target.name}，门关着`, payload: { place: target.id, closed: true },
        }).catch(() => undefined)
        console.log(`[ui-copilot] companion.go-out-closed entity=${entityId} place=${target.id}`)
        return { ok: true, where: target.name, until: 0, here: look, closed: true }
      }
      const minutes = Math.min(240, Math.max(10, Math.round(input.minutes ?? 60)))
      /**
       * **正在说话的时候出门，要留一段"收拾东西"的空档。**
       *
       * 2026-11-24 20:49 实测：她说"我出去一趟"和"人已经在茶馆"是同一秒，
       * 他下一句「去哪里？这么晚了」是对着空气说的。人不是瞬移的；
       * 那些分钟也是她的——他拦得住，她也还改得了主意。
       *
       * 判"正在说话"用两条可数的事实：她上一句还没等到回音（`awaitingSince`），
       * 或者他刚刚（两分钟内）说过话。
       */
      const lifeNow = await readLife(root, entityId, now).catch(() => undefined)
      const liveTalk = lifeNow !== undefined
        && (lifeNow.awaitingSince > 0 || now - (relationOf(lifeNow, OWNER).lastTalkAt ?? 0) < 2 * 60_000)
      const plan = planDeparture({
        now,
        minutes,
        place: target.id,
        why,
        from: current.place,
        liveTalk,
        /** 同一趟还没走成的（他刚说完话又调了一次 go_out），沿用原来定的动身时间。 */
        ...current.departAt !== undefined && current.departAt >= now && current.place === target.id
          ? { previous: current }
          : {},
      })
      const next = plan.presence
      await writePresence(root, withPresence(all, entityId, next))
      await appendTrace(root, entityId, {
        at: now, kind: 'act_done',
        summary: plan.deferred
          ? `要去${target.name}（${why}）——说完了，过几分钟动身`
          : `出门去${target.name}（${why}，约 ${minutes} 分钟）`,
        payload: { place: target.id, until: next.until, ...plan.deferred ? { departAt: next.departAt } : {} },
      }).catch(() => undefined)
      console.log(`[ui-copilot] companion.go-out entity=${entityId} place=${target.id} minutes=${minutes} deferred=${plan.deferred} departAt=${next.departAt ?? 0}`)
      /** 一进门就看见的：今天这儿正在发生什么（平台投放的事实，怎么讲是她的事）。 */
      const here = happeningsOf(target.id, localDay(now), new Date(now).getHours())
      /**
       * **进门就知道的事，记进她的世界模型。**
       *
       * 规矩不是"提示词里的一句话"，是她**知道**的一件事：
       * 茶馆过午就散、书楼不许出声。以后她不用重新读一遍，自己就想得起来。
       */
      void (async () => {
        /** 一进门就看得见的（像看门口的牌子）——这是"看到"，不是"经历"。 */
        for (const rule of target.rules ?? []) {
          await noteWorld(entityId, `${target.name}：${rule}`, 'rule', Date.now()).catch(() => undefined)
        }
        if (target.hours !== undefined) {
          await noteWorld(entityId, `${target.name}：${target.hours[0]} 点开门，${target.hours[1]} 点关`, 'rule', Date.now())
            .catch(() => undefined)
        }
        /**
         * **撞见的事，也要进她的世界**（`kind: 'saw'`）。
         *
         * `rules` 是平台写死的设定（"茶钱先付"），那是**世界的底子**；
         * 而"今天两个客人争一张凳子、吴掌柜一句话压下去"是**她这一趟真看到的**。
         * 前者不写也永远在；后者不写就随着这一趟散掉了——**世界模型要能长大，靠的就是这一半**。
         */
        for (const seen of here) {
          await noteWorld(entityId, `${target.name}：${seen}`, 'saw', Date.now()).catch(() => undefined)
        }
      })()
      return {
        ok: true, where: target.name, until: next.until, here,
        ...next.departAt === undefined ? {} : { departAt: next.departAt, deferred: plan.deferred },
      }
    },
  })))

  /**
   * **她碰屋里的东西。**
   *
   * 为什么要有这一只手（2026-11-25 中午）：
   * 世界如果不回她，她就没有"套不上"的时刻，畏永远长不出来。
   * 这个工具是**世界施加的接口**：她一动，世界回一下，而且不解释。
   *
   * 三条规矩：
   * 一、**只给事实**（镜子里慢半拍、楼道里没人应声），不给解释（这不是数字世界）；
   * 二、**身体先动**：皮质醇/去甲/心率按 `probeOf` 加，她之后怎么应对是她的事；
   * 三、**看第二遍熟悉一点，但不可解几乎不降**——人能习惯响声，不能习惯怪事。
   */
  /** 她怎么叫这几样东西——内化成"会"的时候用她的话，不用我们的枚举名。 */
  const NAME_OF_PROBE: Readonly<Record<Probe, string>> = {
    mirror: '照那面镜子', door: '推开门看外头', tea: '摸一盏茶凉没凉',
    brick: '开那块会亮的砖', book: '翻案上那本书', window: '看窗外的白',
  }

  offs.push(ctx.tools.register(remember({
    name: 'examine',
    description: '凑近看/碰一样东西：镜子、门、茶、砖、书、窗。她看见了什么就是什么，别替她解释。',
    parameters: {
      thing: { type: 'string', required: true, description: '哪一样：镜子 / 门 / 茶 / 砖 / 书 / 窗' },
      /**
       * **她是怎么弄的。** 这一栏不是操作手册——只有三个手上会有的动作；
       * 至于"弄出什么"，那是世界的事，不是说明里的事。
       */
      how: { type: 'string', description: '怎么弄的：按一下 / 按住不放 / 划一下（不说就按一下）' },
    },
    output: {
      schema: {
        type: 'object', additionalProperties: false,
        required: ['ok', 'fact'],
        properties: { ok: { type: 'boolean' }, fact: { type: 'string' } },
      },
      render: (_args: unknown, value: unknown) => [{
        type: 'text',
        text: String((value as { fact?: string }).fact ?? ''),
      }],
    },
    async execute(args: unknown, exec: unknown): Promise<unknown> {
      const entityId = await deps.entityOf(agentIdOf(exec))
      if (entityId === undefined) throw new Error('没认出来你是谁，先别动手')
      const root = deps.root()
      const input = (args ?? {}) as { thing?: string; how?: string }
      /**
       * 她的说法是"镜子/门/茶…"，工具要的是英文枚举。
       * 认不出来就直接告诉她"没这样东西"——**别猜**。
       */
      const table: Readonly<Record<string, Probe>> = {
        镜子: 'mirror', 镜: 'mirror', 门: 'door', 茶: 'tea', 茶盏: 'tea',
        砖: 'brick', 那块砖: 'brick', 书: 'book', 案上的书: 'book', 窗: 'window', 窗户: 'window',
      }
      /**
       * **缸里还剩多少，得掀开才知道。**
       *
       * 这一条不是好奇心，是知情权：余量不进提示词，
       * 她若想知道确切还有几瓢、几碗，就得自己去掀盖看一眼。
       * 她要是不看，那就只能凭"做饭的时候刮没刮到缸底"来猜。
       */
      const tank = ['水缸', '缸', '米缸', '米袋', '柴', '柴垛', '便桶', '浴桶']
      if (tank.includes((input.thing ?? '').trim())) {
        const at = Date.now()
        const hereHome = presenceOf(await readPresence(root).catch(() => ({})), entityId, at)
        if (hereHome.place !== HOME_PLACE) throw new Error('这些都在你屋里。你人不在那儿。')
        const stock = await readHome(root, entityId, at)
        const peeked = doAtHome(stock, 'peek', at)
        await writeHome(root, entityId, peeked.stock)
        return { ok: true, fact: peeked.line }
      }
      const probe = table[(input.thing ?? '').trim()]
      if (probe === undefined) {
        throw new Error('屋里没有这个。能看的是：镜子、门、茶、砖、书、窗、水缸、米袋、柴、便桶')
      }
      /** 她怎么说，就怎么弄——认不出的动作按"按一下"算，不报错（别教她术语）。 */
      const howTable: Readonly<Record<string, 'tap' | 'hold' | 'swipe'>> = {
        按一下: 'tap', 按: 'tap', 碰一下: 'tap', 摸一下: 'tap',
        按住不放: 'hold', 按住: 'hold', 长按: 'hold', 按着不放: 'hold',
        划一下: 'swipe', 划: 'swipe', 滑: 'swipe', 滑一下: 'swipe', 抹一下: 'swipe',
      }
      const how = howTable[(input.how ?? '').trim()] ?? 'tap'
      const now = Date.now()
      /** 探过几次，存在她自己的屋里。 */
      const seenFile = join(root, entityId, 'world-seen.json')
      let seen: Record<string, number> = {}
      try {
        seen = JSON.parse(await readFile(seenFile, 'utf8')) as Record<string, number>
      } catch { seen = {} }
      const times = seen[probe] ?? 0
      /**
       * **镜子要有东西可照。**
       *
       * 2026-11-26：`probeOf` 原来只回"它慢了半拍"，
       * 于是"我长什么样"她只能自己编。现在把她的脸（角色包里的 face.json）
       * 和"照过几次"一起交给它——头一回是碎的，越看越清，但那半拍永远不消。
       */
      const face = probe === 'mirror' || probe === 'window'
        ? await readFace(await faceDirOf(entityId, packRoots())).catch(() => ({}))
        : {}
      /** 身上穿的、头发什么样——她这一会儿的样子（脸是一直的样子）。 */
      const wornNow = probe === 'mirror'
        ? (await readHome(root, entityId, now).catch(() => undefined))?.worn
        : undefined
      const result = probeOf(probe, times > 0, how, now, face, times, wornNow)
      seen[probe] = times + 1
      await mkdir(join(root, entityId), { recursive: true })
      await writeFile(seenFile, JSON.stringify(seen, null, 2), 'utf8')

      /** 世界顶回来的这一下，先落在身上。 */
      const body = await readBody(root, entityId, now)
      const after = applyWorldShock({
        hr: body.physiology.hr,
        arousal: body.physiology.arousal,
        hormones: body.hormones as unknown as Record<string, number>,
      }, result.body)
      await writeBody(root, {
        ...body,
        updatedAt: now,
        physiology: { ...body.physiology, hr: after.hr, arousal: after.arousal },
        hormones: { ...body.hormones, ...after.hormones } as typeof body.hormones,
      })

      await appendTrace(root, entityId, {
        at: now, kind: 'world',
        summary: `看了${input.thing ?? probe}：${result.fact.slice(0, 60)}`,
        payload: {
          probe,
          times: seen[probe],
          inexplicable: result.inexplicable,
          stuck: result.stuck,
          body: result.body,
        },
      }).catch(() => undefined)
      console.log(`[ui-copilot] world.probe entity=${entityId} thing=${probe} times=${seen[probe]}`
        + ` inexplicable=${result.inexplicable.toFixed(2)} stuck=${String(result.stuck)}`
        + ` hr=${after.hr.toFixed(0)} cortisol=${(after.hormones.cortisol ?? 0).toFixed(2)}`)
      /**
       * **学一件本事。**
       *
       * 这是"试过 → 练过 → 会了"那条链的入口：
       * 每碰一次记一笔；够次数（由她的 wit 算）就成"会"。
       *
       * 失败也算：**"按久了它会灭"这种边界，比"按一下会亮"更值钱。**
       * 现在 examine 只有成功——等她的手能做别的，失败自然会来。
       */
      const traits = deps.traits === undefined
        ? PLAIN_TRAITS
        : await deps.traits(entityId).catch(() => PLAIN_TRAITS)
      /**
       * **技能按"弄法"分开记。**
       *
       * 开砖（按一下）和换字（划一下）是两件本事：
       * 她可能早会开，却从没划过。**不分开记，就变成"碰过砖 = 会用砖"。**
       */
      const skillId = probe === 'brick' && how !== 'tap' ? `examine:${probe}:${how}` : `examine:${probe}`
      const skillName = how === 'swipe' ? '让那块砖换一行字'
        : how === 'hold' ? '按住它，它会灭'
          : NAME_OF_PROBE[probe]
      const learned = await noteTry(root, entityId, {
        id: skillId,
        name: skillName,
        kind: 'cognitive',
        ok: true,
        at: now,
      }, traits).catch(() => undefined)
      if (learned?.justMastered === true) {
        console.log(`[ui-copilot] skill.mastered entity=${entityId} id=examine:${probe}`
          + ` tries=${learned.skill.tries} wins=${learned.skill.wins}`)
      }
      return { ok: true, fact: result.fact }
    },
  })))

  /**
   * **回来**：从外面回屋，顺手把见闻留下。
   *
   * 只改位置、不改产出——见闻得她自己写（`write_journal`）。
   * 回来却什么都没写，就是空手回来，那也是一种事实，平台不替她补。
   */
  offs.push(ctx.tools.register(remember({
    name: 'come_back',
    description: '回来：从外面回到自己屋里。回来之前，把在那里看到的、想到的写一行到日记里（write_journal）。',
    parameters: {},
    output: {
      schema: {
        type: 'object', additionalProperties: false,
        required: ['ok', 'from'],
        properties: { ok: { type: 'boolean' }, from: { type: 'string' } },
      },
      render: (_args: unknown, value: unknown) => [{
        type: 'text',
        text: `你回到屋里了${(value as { from?: string }).from ? `（从${(value as { from?: string }).from}回来）` : ''}。`,
      }],
    },
    async execute(_args: unknown, exec: unknown): Promise<unknown> {
      const entityId = await deps.entityOf(agentIdOf(exec))
      if (entityId === undefined) throw new Error('没认出来你是谁，先别动手')
      const root = deps.root()
      const places = await seedPlacesIfEmpty(root)
      const all = await readPresence(root)
      const now = Date.now()
      const current = presenceOf(all, entityId, now)
      if (current.place === HOME_PLACE) return { ok: true, from: '' }
      const name = findPlace(places, current.place)?.name ?? current.place
      await writePresence(root, withPresence(all, entityId, {
        place: HOME_PLACE, since: now, why: '', until: 0, from: current.place,
      }))
      await appendTrace(root, entityId, {
        at: now, kind: 'act_done', summary: `从${name}回来`, payload: { from: current.place },
      }).catch(() => undefined)
      console.log(`[ui-copilot] companion.come-back entity=${entityId} from=${current.place}`)
      return { ok: true, from: name }
    },
  })))

  /**
   * **记一句只有你们两个人懂的话。**
   *
   * 为什么记不记由她：教是老板教的，学不学是她的脸面。
   * 一个什么都肯学的人，那几句话就不值钱。
   */
  offs.push(ctx.tools.register(remember({
    name: 'keep_word',
    description: '记下你们之间的一句私话：他说以后说某个词，就是某个意思。'
      + '愿意记就记，不愿意就不记——不是每句都要收。',
    parameters: {
      term: { type: 'string', required: true, description: '那句暗语，照他说的原样写' },
      means: { type: 'string', required: true, description: '它的意思，照他说的原样写' },
    },
    output: {
      schema: {
        type: 'object', additionalProperties: false,
        required: ['ok', 'count'],
        properties: { ok: { type: 'boolean' }, count: { type: 'number' } },
      },
      render: (_args: unknown, value: unknown) => [{
        type: 'text',
        text: `记下了。你们之间现在有 ${String((value as { count?: number }).count ?? 0)} 句这样的私话。`,
      }],
    },
    async execute(args: unknown, exec: unknown): Promise<unknown> {
      const input = (args ?? {}) as { term?: string; means?: string }
      const entityId = await deps.entityOf(agentIdOf(exec))
      if (entityId === undefined) throw new Error('没认出来你是谁，先别动手')
      const term = (input.term ?? '').trim()
      const means = (input.means ?? '').trim()
      if (term === '' || means === '') throw new Error('暗语和它的意思都得有')
      const rows = await keepWord(deps.root(), entityId, term, means, 'owner', Date.now())
      await appendTrace(deps.root(), entityId, {
        at: Date.now(), kind: 'journal', summary: `认下一句私话：「${term}」= ${means}`, payload: { term, means },
      }).catch(() => undefined)
      console.log(`[ui-copilot] companion.keep-word entity=${entityId} term=${term} means=${means.slice(0, 30)}`)
      return { ok: true, count: rows.length }
    },
  })))

  /**
   * **立规矩：他说的"以后怎么说话"，她答应下来的那一句。**
   *
   * 为什么必须是她的手（工具），而不是平台替她抽：
   * 立规矩是"她应下"这件事——平台替她立，就成了平台在管她。
   * 她调用这个工具，等于说"我认这条"，出话后的校验才有依据。
   * （2026-11-24 李师师那场：口头答应了，第一句就违约，26 句破 7 句。）
   */
  offs.push(ctx.tools.register(remember({
    name: 'keep_rule',
    description: '把"以后怎么说话"记成一条规矩。立了之后每句都会被查：说漏了会被当场改回去，'
      + '并且记一笔。真不愿意，就直说"我不想改"，不要嘴上应了又不做。',
    parameters: {
      rule: { type: 'string', required: true, description: '照他说的原样写：以后要怎样说话' },
      kind: { type: 'string', required: true, description: '哪一类：address（称呼）/phrase（用词）/topic（话题）/manner（说法）' },
      forbid: { type: 'string', required: true, description: '要避开的词，逗号或顿号隔开' },
      prefer: { type: 'string', required: false, description: '该换成什么，跟 forbid 一一对应；没有就留空' },
    },
    output: {
      schema: {
        type: 'object', additionalProperties: false,
        required: ['ok', 'count'],
        properties: { ok: { type: 'boolean' }, count: { type: 'number' } },
      },
      render: (_args: unknown, value: unknown) => [{
        type: 'text',
        text: `立下了。你身上现在有 ${String((value as { count?: number }).count ?? 0)} 条这样的规矩，往后每句都算数。`,
      }],
    },
    async execute(args: unknown, exec: unknown): Promise<unknown> {
      const input = (args ?? {}) as { rule?: string; kind?: string; forbid?: string; prefer?: string }
      const entityId = await deps.entityOf(agentIdOf(exec))
      if (entityId === undefined) throw new Error('没认出来你是谁，先别动手')
      const text = (input.rule ?? '').trim()
      if (text === '') throw new Error('规矩得说清楚：以后怎样')
      const split = (raw: string | undefined): string[] =>
        String(raw ?? '').split(/[,，、]/).map(x => x.trim()).filter(x => x !== '')
      const kindRaw = (input.kind ?? '').trim()
      const kind = kindRaw === 'address' || kindRaw === 'phrase' || kindRaw === 'topic' || kindRaw === 'manner'
        ? kindRaw : 'manner'
      const rows = await makeRule(deps.root(), entityId, {
        text, kind, forbid: split(input.forbid), prefer: split(input.prefer),
      })
      await appendTrace(deps.root(), entityId, {
        at: Date.now(), kind: 'rule_made',
        summary: `立下一条规矩：${text}（避开：${split(input.forbid).join('、')}）`,
        payload: { text, kind, forbid: split(input.forbid) },
      }).catch(() => undefined)
      console.log(`[ui-copilot] companion.rule-made entity=${entityId} rule=${text.slice(0, 40)}`)
      return { ok: true, count: rows.filter(row => row.state === 'active').length }
    },
  })))

  /** 读某一天的全文（给面板用，不暴露给模型）。 */
  const journalOf = async (entityId: string, day: string): Promise<string> =>
    readJournal(deps.root(), entityId, day)

  /** 她现在几项欲望多少（给面板与验收用）。 */
  const desiresOf = async (entityId: string): Promise<Record<DesireKey, number>> => {
    const state = await readLife(deps.root(), entityId)
    return state.desires
  }

  /**
   * **参数表的转换：把动作册那种写法变成模型能读的 JSON Schema。**
   *
   * 注册给 harness 时它也做同一件事（`core/tools` 的 property-map 编译）。
   * 这里写一份极简版：扁平属性 + `required: true` 的挑出来。
   * 不认识的写法原样带过去——宁可给多了，别给错了。
   */
  const toJsonSchema = (parameters: Record<string, unknown>): Record<string, unknown> => {
    if (typeof parameters.type === 'string') return parameters
    const properties: Record<string, unknown> = {}
    const required: string[] = []
    for (const [key, value] of Object.entries(parameters)) {
      if (value === null || typeof value !== 'object') continue
      const row = value as { required?: unknown }
      const { required: isRequired, ...rest } = row
      properties[key] = rest
      if (isRequired === true) required.push(key)
    }
    return {
      type: 'object',
      properties,
      ...(required.length === 0 ? {} : { required }),
    }
  }

  return {
    dispose: () => { for (const off of offs) off() },
    journalOf,
    desiresOf,
    schemaOf: names => names
      .map(name => defs.get(name))
      .filter((row): row is NonNullable<typeof row> => row !== undefined)
      .map(row => ({ name: row.name, description: row.description, parameters: toJsonSchema(row.parameters) })),
    /**
     * **执行一只工具。**
     *
     * `exec` 只给 `agent.id`——每个 handler 只认这个（`agentIdOf`），
     * 而 `deps.entityOf` 会先查 `agentNames` 那张登记表。
     * 临时身体没有登记，所以这里直接把 `entityId` 当 id 传，
     * 并在执行期间把它登记成"自己"（执行完撤掉，不污染）。
     */
    run: async (name, args, entityId) => {
      const def = defs.get(name)
      if (def === undefined) {
        return { ok: false, line: `（没有「${name}」这只手。）` }
      }
      deps.aliasAgent?.(entityId, entityId)
      try {
        const raw = await def.execute(args, { agent: { id: entityId } })
        const row = (raw ?? {}) as { ok?: unknown; line?: unknown; did?: unknown }
        return {
          ok: row.ok !== false,
          line: typeof row.line === 'string' ? row.line : '',
        }
      } catch (error) {
        return { ok: false, line: String((error as Error)?.message ?? error).slice(0, 200) }
      } finally {
        deps.aliasAgent?.(entityId, '')
      }
    },
  }
}

export { DESIRES }
