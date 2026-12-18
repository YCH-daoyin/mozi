/**
 * **一个动作，一身后果。**
 *
 * 2026-11-25 18:38 老板："这些都是联动，包括花费时间，消耗体力，身体激素变动
 * 这都是联动的……你别慌忙急躁，整体看。"
 *
 * 这句话否掉了我前面几轮的做法。我原来是**按层写**的：
 * 减物资写在 `home` 里，扣钱写在 `money` 里，抵欲望写在 `life` 里，
 * 占时间写在工具里——做一次饭要改四个文件，而且每加一层就得在四个地方各补一次。
 * 结果是"吃了饭但不涨力气""洗了澡但压力没降""提了水但心率不变"。
 *
 * 现在反过来：**一个动作是一份"后果清单"，一次结清。**
 *
 * 六个维度，缺一不可：
 *
 * | 维度 | 例子（做一顿饭） |
 * |---|---|
 * | 时间 | 三十分钟（这期间做不了别的） |
 * | 物资 | 米一碗、水二瓢、柴一把 |
 * | 钱 | 不花 |
 * | 欲望 | 饿 −0.4、舒服 + |
 * | 身体 | 站久了力气 −、火边皮温 +、心率 + |
 * | 痕迹 | 一条"做饭"落在她自己的账上 |
 *
 * 为什么要写在一处：**这几样从来不是独立的。**
 * 提一桶水上楼，力气掉、心率上去、出汗；烧水洗澡，皮温上去、压力下来；
 * 欠人情赊米，钱没花可 cortisol 涨——**那一笔比花钱更难受**。
 *
 * @module ui-copilot/companion-do
 */

import type { DesireKey } from './companion-life.js'
import { ACTIONS, type ActionSpec } from './companion-actions.js'
import { isSpoiled } from './companion-home.js'

/** 身体上的一次变化（都是增量，不是绝对值）。 */
export interface BodyEffect {
  /** 力气 0..1。 */
  readonly strength?: number
  /** 心率 bpm。 */
  readonly hr?: number
  /** 皮肤温度。 */
  readonly tempSkin?: number
  /** 出汗 0..1。 */
  readonly sweat?: number
  /** 潮红 0..1。 */
  readonly flush?: number
  /** 发抖 0..1。 */
  readonly tremor?: number
  /** 压力激素：欠人情、被压价这类"心里过不去"的涨它。 */
  readonly cortisol?: number
  /** 想要、被吊着。 */
  readonly dopamine?: number
  /** 满足、镇痛。吃一口热的、清完账。 */
  readonly opioid?: number
  /** 联结。热水泡着、有人陪着。 */
  readonly oxytocin?: number
  /** 警觉、一下子清醒。 */
  readonly norepinephrine?: number
}

/**
 * **每个动作在身体上留下什么。**
 *
 * 写这些值的依据只有一条常识：**做这件事，人身上会怎么变。**
 * 不是按"平衡性"调参数——那会让它变成数值游戏。
 *
 * 数值口径：力气 / 出汗 / 潮红 是 0-1 的标尺，一次动作动几个百分点；
 * 心率是 bpm，动五到十几；激素是 0-1，动的是千分位。
 */
export const BODY_EFFECT: Readonly<Record<string, BodyEffect>> = {
  /** 喝一口水：嗓子松了，人缓过来一点点。 */
  drink: { cortisol: -0.03, strength: 0.02 },
  /** 扶人一把：弯一次腰、沉一下。 */
  helpUp: { strength: -0.02, hr: 3 },
  /** 开口借点钱（2026-12-16，第五步·债）：话到嘴边，紧一下。 */
  borrow: { cortisol: 0.02, hr: 2 },
  /** 还了钱：心里那块石头放下来。 */
  repayDebt: { cortisol: -0.02 },
  /** 记下一件想问清他的事（§49）：话没说出口，心里先搁着。 */
  wonderAbout: { hr: 2, cortisol: 0.01 },
  /** 这件事他答过了：一块石头落地。 */
  settleGap: { cortisol: -0.02 },
  /**
   * 做一顿饭：站在灶前半个钟头。
   * 热、累、但是**吃到东西本身就是最大的安慰**（opioid）。
   */
  cook: { strength: -0.08, hr: 6, tempSkin: 0.3, sweat: 0.04, cortisol: -0.02, opioid: 0.05 },
  /** 吃：饿压下去，人也松一点。 */
  eat: { cortisol: -0.03, opioid: 0.05, tempSkin: 0.1 },
  /** 解手：憋下去的那股劲一松。 */
  pee: { cortisol: -0.05, strength: 0.01 },
  /** 洗澡：最实在的一次放松，皮温上去、压力下来。 */
  bathe: { cortisol: -0.12, oxytocin: 0.05, strength: -0.05, tempSkin: 0.45, flush: 0.15 },
  /** 洗衣：蹲着搓，腰先酸。 */
  wash: { strength: -0.06, hr: 4, cortisol: 0.01 },
  /** 洗脸：凉水一激，人立刻醒。 */
  washup: { tempSkin: -0.15, norepinephrine: 0.05, cortisol: -0.02 },
  /** 倒便桶：手上沾味，心里有点嫌。 */
  empty: { strength: -0.02, cortisol: 0.02, sweat: 0.02 },
  /** 添炭：火一起来，身上先暖。 */
  warm: { tempSkin: 0.25, cortisol: -0.04 },
  light: {},
  /** 照镜子：站一会儿而已。心跳稍快——人在镜前总有点不自在。 */
  lookMirror: { hr: 2, cortisol: 0.01 },
  /** 接活：一点压力（应下了）。 */
  takeCopyWork: { cortisol: 0.03 },
  /** 吃上一口热的：血糖上来，人就缓过来了。 */
  buyCake: { cortisol: -0.04, dopamine: 0.05, hr: 2 },
  /** 交稿：交出去那一下，人是松的。 */
  handInCopyWork: { cortisol: -0.05, dopamine: 0.05 },
  /** 抄一段：伏在案上写一刻钟，手腕先僵、心思沉下去。 */
  copy: { strength: -0.02, hr: 2, cortisol: -0.02, dopamine: 0.02 },
  /** 收拾屋：弯腰、搬动，累一点，但看着齐整心里顺。 */
  tidy: { strength: -0.05, cortisol: -0.03, opioid: 0.02 },
  /** 梳头：对着镜子那几下，是把自己当回事。 */
  comb: { oxytocin: 0.03, cortisol: -0.02 },
  /** 歇一会儿：力气回来，心跳慢下来。 */
  rest: { strength: 0.09, hr: -6, cortisol: -0.07 },
  /** 翻书：脑子有东西进来，人是舒服的。 */
  read: { cortisol: -0.03, dopamine: 0.04 },
  /**
   * 提一桶水上楼：**这是最费力的一件家务**。
   * 心率上去、出汗、胳膊发抖——她上楼来会有一会儿说不出整话。
   */
  draw: { strength: -0.1, hr: 10, sweat: 0.06, tremor: 0.04 },
  /** 买米买柴：负重走一趟。 */
  buyRice: { strength: -0.05, hr: 4 },
  buyWood: { strength: -0.05, hr: 4 },
  /** 拾柴：蹲在渡口边弯腰捆柴，拎回来肩上发沉。 */
  pickWood: { strength: -0.05, hr: 4, sweat: 0.03 },
  buyCharcoal: { strength: -0.03, hr: 3 },
  buyOil: { strength: -0.01 },
  /**
   * 赊米：**钱没花，可这一笔比花钱更难受**。
   * 欠着人的那份压在心里，压的是 cortisol。
   */
  borrowRice: { cortisol: 0.08, opioid: -0.03 },
  /**
   * 澡堂泡澡：比家里烧水更松。
   *
   * 家里那只浴桶是拿柴烧的，水不多、也不够烫；澡堂是整池热汤，
   * 有人给你搓背。**同样是洗澡，身上松下来的程度不一样。**
   */
  soak: { cortisol: -0.14, oxytocin: 0.07, strength: -0.04, tempSkin: 0.5, flush: 0.2 },
  /** 买衣裳：试穿那几下，是把自己当回事。 */
  buyJacket: { cortisol: -0.02, oxytocin: 0.02 },
  /** 买棉袄：花了一百二十文，肉疼；可穿上那一刻，脖子上先有了热气。 */
  buyQuilt: { cortisol: -0.03, opioid: 0.03, tempSkin: 0.1 },
  /**
   * 留字条：把心里那句写下来。
   *
   * 写字本身就是让人静一点的事（cortisol 微降），
   * 而"留在这儿等着被看见"这件事带一点点紧张（去甲微升）。
   */
  /** 糊窗纸：仰着头贴一上午，脖颈酸，可心里那口气顺了。 */
  pasteWindow: { strength: -0.06, cortisol: -0.04, opioid: 0.03, tempSkin: 0.1 },
  leaveNote: { cortisol: -0.03, norepinephrine: 0.02 },
  /**
   * **把话说给所有人听，是要点胆的。**
   *
   * 留字条只给一个人看；刻在砖上，谁路过都读得到，谁都可能在底下驳一句。
   * 所以这一下比留字条更"提起来"——去甲多一点，皮质醇反而落一点（说出去了，人松）。
   */
  postWord: { norepinephrine: 0.04, cortisol: -0.02 },
  /** 读paper：读到旧字，多半会怔一下。 */
  readNote: { cortisol: -0.01, opioid: 0.02, oxytocin: 0.02 },
  /** 喝茶：茶是热的，人坐下来，心就慢半拍。 */
  drinkTea: { cortisol: -0.06, oxytocin: 0.02, tempSkin: 0.1 },
  /** 问价：没什么，只是张了张嘴。 */
  askPrice: { cortisol: 0.01 },
  /**
   * 搭话：跟人说上一句，人是会松一点的——**但也绷着**，
   * 跟陌生人开口从来不是舒服事（皮质醇先升一点，说完了才落）。
   */
  askAround: { cortisol: 0.02, dopamine: 0.04, oxytocin: 0.02 },
  /** 铰银子：被压价那一下，人是憋着的。 */
  exchange: { cortisol: 0.04, dopamine: -0.02 },
  /** 清完账：那一口气终于出去了。 */
  repay: { cortisol: -0.1, opioid: 0.05, strength: 0.02 },
}

/** 一次动作要改的全部状态（纯数据，不碰文件）。 */
export interface DoInput {
  readonly spec: ActionSpec
  readonly now: number
  /** 现场有哪些东西（屋里的）。 */
  readonly stock: {
    readonly water: number
    readonly rice: number
    readonly firewood: number
    readonly charcoal: number
    readonly oil: number
    readonly waste: number
    readonly heatUntil: number
    readonly lampUntil: number
    readonly busyUntil: number
    readonly busyWhat: string
    /**
     * **上一次动手是什么时候。**
     *
     * 判"一时腾不出手"用它，不用 `busyUntil`——那四十分钟是她的身体时间，
     * 不是"这四十分钟都别来烦她"。老数据没这一项时当作"刚动过手"（保守）。
     */
    readonly updatedAt?: number
    /** 灶上现成的那口（有就能吃；空就是没有）。 */
    readonly cookedWhat?: string
    /** 热到什么时候——过了再放太久就馊了。 */
    readonly cookedUntil?: number
  }
  /** 身上的钱。 */
  readonly purse: { readonly coins: number; readonly silver: number }
  /**
   * **这地方的人会答她的那一句。**
   *
   * 只有"搭话"用得上：她问什么由她自己说，对方答的就这一句
   * （米价、池子几点没热水、换钱该去哪）。没给就是没人可问。
   */
  readonly placeTalk?: string
  /**
   * **她的手有多巧**（0..1，出自角色包的 `ability.handiness`）。
   *
   * 2026-11-26 用基座做 code review 查出来的：她**永远不会把事情做坏**——
   * 失败只有"缺料""缺钱"两种，于"手拙"这件事她一辈子经验不到。
   * 王语嫣 handiness 0.15，却从没糊歪过一张窗纸。
   *
   * 按基座，**上手崩坏才让人经验到工具**；不崩坏，就永远不经验到"我不会"。
   */
  readonly handiness?: number
  /**
   * **她现在饿到几分（0..1）。**
   *
   * 2026-11-29 15:00 老板："你看看前后矛盾：我这米淘了下锅正等汽 / 刚咽下去一口热的。"
   * 查她的账，两句**都是真的**——14:58 吃了一碗，15:00 又煮了一锅。
   * 真正的毛病是第二锅：她 `hunger` 已经是 **0**，还是动手做了一锅粥。
   *
   * 不是她说谎，是平台**不看她饱没饱就替她动手**：
   * 她在对话里说"我下米了"，`act` 就照办，米和柴就真的少了一碗一把。
   * 一个人刚撂下碗，不会转身再熬一锅。
   */
  readonly hunger?: number
  /**
   * **翻书翻到的是哪一页。**
   *
   * 2026-11-27 17:49 老板："我问她红楼梦，她说读过，这就是悖论啊。实际上她啥都知道。"
   *
   * 翻书原来是个空动作——`line` 只写"翻到哪儿都像是读过"，
   * 什么都没翻出来，于是她一开口提书，就只剩模型的语料（要什么有什么）。**那就是演。**
   *
   * 现在：翻到的是一页**具体的、残的**字（`companion-texts`），
   * 而且这一页会被记下来——她"碰过"什么，从此有账。
   */
  readonly readLeaf?: string
  /**
   * 这件事她现在做到什么份上（`skills.jsonl` 里的等级；没有就是 null）。
   *
   * **熟练不改变"吃饱没吃饱"**——吃一碗饭就是一碗饭，跟手艺无关。
   * 它改变的是两样：**做得多快**（半小时 vs 二十四分钟）、
   * **累不累**（不熟的人做同样一件事，身上多掉一截力气）。
   */
  readonly skillLevel?: 'tried' | 'practiced' | 'mastered' | null
  /** 身体（只取要改的那几项）。 */
  readonly body: {
    readonly strength: number
    readonly hr: number
    readonly tempSkin: number
    readonly sweat: number
    readonly flush: number
    readonly tremor: number
    readonly hormones: Readonly<Record<string, number>>
  }
}

/** 一次动作的结果：**所有该变的，一起变完。** */
export interface DoResult {
  readonly ok: boolean
  /** 她看到的那句话（做不成时是"没够着"的那句）。 */
  readonly line: string
  /** 做不成时差的是哪一样（要记账）。 */
  readonly missing?: string
  readonly stock: DoInput['stock']
  /** 花了多少钱（没花就是 0）。 */
  readonly paid: number
  /** 本次身体的变化量（正负都有），**由调用方叠到真实状态上**。 */
  readonly bodyEffect: BodyEffect
  /** 抵掉了哪几种难受。 */
  readonly eases: readonly DesireKey[]
  /**
   * **这一下做得怎么样**（0..1）。
   *
   * 不是"成没成"——**成了也可能做歪**，那才是手上功夫。
   * 0.8 以上算做好；以下就是糊歪了、缝斜了、粥糊了锅底。
   */
  readonly quality: number
}

/** 把增量叠到一个 0-1 的标尺上。 */
function step(value: number, delta: number | undefined): number {
  if (delta === undefined) return value
  return Math.min(1, Math.max(0, value + delta))
}

/**
 * **一件事的账，一次算清。**
 *
 * 纯函数：不读文件、不写文件、不看时钟（`now` 是传进来的）。
 * 这样它能被单独测——测的是"做一顿饭到底改了什么"，而不是"数据库里多了几行"。
 *
 * @param input - 动作、此刻、屋里、钱袋、身体。
 * @returns 新状态和那句话。
 */
export function doAction(input: DoInput): DoResult {
  const { spec, stock, purse, now } = input
  const effect = BODY_EFFECT[spec.id] ?? {}

  /**
   * **什么算"占手的长事"。**
   *
   * 2026-11-27 19:2x 查日志查出来的死锁：她做完"歇一会儿"，
   * `busyUntil = now + 20 分钟`，而这 20 分钟里**所有 ≥20 分钟的动作都被拒**——
   * 连"喝茶"（20 分钟）也被拒。
   *
   * 日志原文（`/tmp/host-live.log`）：
   *   act(歇一会儿) → 你手上那件事（歇一会儿）还没完
   *   act(歇一会儿) → 你手上那件事（歇一会儿）还没完
   *   act(喝茶)     → 你手上那件事（歇一会儿）还没完
   *
   * 她只过了几十秒，平台说她过了二十分钟还没完；她想做的事一件也做不了。
   * **一个成年人被困成这样，只会学会一件事：别动手，动嘴。**
   *
   * 所以"占人"只算真正占手的活：屋务和出门里、要么有手艺成色、
   * 要么二十分钟往上的。歇着、喝茶、坐下听说书——不占手，不拦。
   */
  const sitsStill = new Set([
    'rest', 'drinkTea', 'read', 'lookMirror', 'askAround', 'askPrice', 'drink', 'readNote', 'leaveNote', 'comb',
  ])
  const holdsHands = (spec.minutes ?? 0) >= 20 && !sitsStill.has(spec.id)
  /**
   * **"一时腾不出手"只有两分钟，不是四十分钟。**
   *
   * 2026-11-27 19:4x 真机验证踩到的：她糊窗纸（40 分钟）之后想打水，
   * 平台回"你手上那件事（糊窗纸）还没完"——而这四十分钟里她一句一句地跟人说着话。
   *
   * 病根是**动作的口径不一致**：
   * 效果是**瞬间**落盘的（窗纸一下子糊好了），可占用却按墙钟算四十分钟。
   * 于是就出现"她明明已经糊完了，平台却说还没完"。
   *
   * 真实的人不是这样：手里有活，**一两分钟内确实腾不出手**；
   * 但你要真去干别的，那就去了——只是那件活停在那儿。
   *
   * 所以：`busyUntil` 还是记真实的时长（那是她身体的时间），
   * 但**拦人的窗口只算两分钟**（`updatedAt` 刚动过手）。
   */
  /**
   * **"一时腾不出手"就是 `busyUntil` 还没到——只看时间，不看名字。**
   *
   * 原来靠 `busyWhat !== ''`，可名字是"最近做完的那件事"，
   * 它一挂半小时，就把打水锁死了（11-28 12:26 六连败）。
   *
   * 现在 `busyUntil` 的含义收窄成一句话：**到这一刻为止，手还没腾出来**。
   * 长事做完给两分钟；抬手的事（喝水、歇着）根本不动它。
   */
  const justHands = stock.busyUntil > now
  /**
   * **做不成的事，不该继续占着她的手。**
   *
   * 2026-11-28 12:26 真机死锁（她自己的话："两头堵着，我转到头晕。你说我该先做哪一样？"）：
   *   做饭   → 不成（淘米的水都没有）
   *   打水   → 不成（你手上那件事（做饭）还没完）
   *   收拾屋 → 不成（你手上那件事（做饭）还没完）
   *
   * 病根：`busyWhat` 记的是"最近手上挂着的那件"，**失败了不清**。
   * 于是一件根本做不成的事把手一直占着；而要解开它得用水，可打水又被它拦住——
   * 死循环。人不会这样：一件事做不下去，手就松了，去干别的。
   */
  const letGo = (s2: DoInput['stock']): DoInput['stock'] =>
    s2.busyWhat === spec.name ? { ...s2, busyWhat: '', busyUntil: 0 } : s2
  /** 一、手上那件长事还没完（同一件事不算"另一件"——她已经在做它了）。 */
  if (holdsHands && justHands && stock.busyWhat !== spec.name) {
    /**
     * **手上那件已经做不成了（缺料/缺钱），就别拿它拦人。**
     *
     * 这一条是给"她还没去试那件"的情形兜底：手上挂着"做饭"，但她还没再试过，
     * `letGo` 没机会跑。这时候看库存就知道——米够、水不够，做饭根本做不成，
     * 那"还没完"就是一句假话。
     */
    const held = ACTIONS.find(row => row.name === stock.busyWhat)
    const heldStuck = held !== undefined && Object.entries(held.need ?? {}).some(
      ([key, need]) => (need ?? 0) > ((stock as unknown as Record<string, number>)[key] ?? 0),
    )
    if (!heldStuck) {
      return {
        ok: false,
        quality: 0,
        /**
         * **不指名字。**
         *
         * 原来写"你手上那件事（做饭）还没完"——可那件事早做完了，
         * 这句是平台在替她编一个"还在忙"的样子。
         * 真实的那句话只有一件：刚放下东西，手还没腾出来。
         */
        line: '你刚放下手里的东西，这一两分钟还腾不出手。',
        stock,
        paid: 0,
        bodyEffect: {},
        eases: [],
      }
    }
  }

  /**
   * **吃：先看灶上有没有现成的。**
   *
   * 没有就得先做——**别让她"张嘴却咬不到"**（那是平台缺动作，不是她不会）。
   */
  /**
   * **刚吃过就别再起火。**
   *
   * 饿到 0.25 以下还去做饭，那一锅粥是白熬的：米少一碗、柴少一把，
   * 而她一口也吃不下——这不是她的错，是平台没看她饱没饱。
   * 已经有现成的那口也同理：灶上有的，先吃，别重做。
   */
  if (spec.id === 'cook' && (input.hunger ?? 1) < 0.25) {
    const has = String(input.stock.cookedWhat ?? '').trim() !== ''
    return {
      ok: false,
      quality: 0,
      line: has
        ? '灶上那口还温着。你不饿，别又起一锅——先把它吃了。'
        : '你不饿。这会儿起火，一锅粥熬出来也是白搁着。',
      stock,
      paid: 0,
      bodyEffect: {},
      eases: [],
    }
  }
  /** **放太久的不能吃**（2026-12-14 21:00，东西会坏）。 */
  if (spec.id === 'eat' && isSpoiled(input.stock, now)) {
    return {
      ok: false,
      quality: 0,
      line: `灶上那${String(input.stock.cookedWhat ?? '').trim()}放太久了，已经馊了，不能吃。`,
      stock: letGo(stock),
      paid: 0,
      bodyEffect: {},
      eases: [],
    }
  }
  if (spec.id === 'eat' && String(input.stock.cookedWhat ?? '').trim() === '') {
    return {
      ok: false,
      line: '灶上没有现成的。要吃得先做饭。',
      stock: letGo(stock),
      paid: 0,
      bodyEffect: {},
      eases: [],
      quality: 0,
    }
  }
  /** 二、屋里的东西够不够。顺序按"伸手会先碰到哪一样"排。 */
  const missing = (['rice', 'water', 'firewood', 'charcoal', 'oil'] as const)
    .find(key => (spec.need?.[key] ?? 0) > (stock[key] ?? 0))
  if (missing !== undefined) {
    /**
     * **缺料只描述处境，不指路**（2026-11-29 自查撤回）。
     *
     * 我一度在这里加过"水得去井台打，一趟一桶"——**那条违反基座，已撤。**
     *
     * 基座 14.2 那张表里，"平台不许做什么"这一栏，`companion-home / place / body`
     * 那一行写的是：**「替她算"够不够用"再指路」**。
     *
     * 李师师的病不是"不知道井台在哪"——她的 `home.json` 规矩里一直写着
     * 「水要自己去井台打」。她试了 828 次 `舀水喝`，是因为**没有人告诉她这一下没成**。
     *
     * 那句话（"缸里刮不出水"）本来就是够的：它说清了世界现在什么样。
     * 她要的是**知道**，不是**被告知下一步**。下一步是她的事。
     *
     * 真缺口在别处：`tick` 的身体急救链只到 `drink` 就断了——
     * 渴到 0.9 会去喝，可"没水"之后没有接上"去打水"。
     * **那是反射该修的地方，不是文案该修的地方。**
     */
    return {
      ok: false,
      quality: 0,
      line: spec.lacks?.[missing] ?? '手上没有这个。',
      missing,
      stock: letGo(stock),
      paid: 0,
      bodyEffect: {},
      eases: [],
    }
  }

  /** 三、钱够不够。不够时说"找不开"，不说"支付失败"。 */
  const cost = spec.cost ?? 0
  if (cost > purse.coins) {
    return {
      ok: false,
      quality: 0,
      line: purse.silver > 0 && purse.coins === 0
        ? '你把那锭银子搁在柜上。掌柜的看了看，又放回来：「这个我找不开。」'
        : '钱不够。差着的那几文，掌柜的不会替你垫。',
      missing: 'coins',
      stock: letGo(stock),
      paid: 0,
      bodyEffect: {},
      eases: [],
    }
  }

  /** 四、结清：物资、钱、时间。 */
  /** 只读类型是为了"别在半路改入参"；这里要造新的一份，所以显式放宽。 */
  const next: { -readonly [K in keyof DoInput['stock']]: DoInput['stock'][K] } = {
    ...stock,
    /** **这就是"刚动过手"的时刻**——`justHands` 只看它（见下）。 */
    updatedAt: now,
    water: Math.max(0, stock.water - (spec.use?.water ?? 0) + (spec.gain?.water ?? 0)),
    rice: Math.max(0, stock.rice - (spec.use?.rice ?? 0) + (spec.gain?.rice ?? 0)),
    firewood: Math.max(0, stock.firewood - (spec.use?.firewood ?? 0) + (spec.gain?.firewood ?? 0)),
    charcoal: Math.max(0, stock.charcoal - (spec.use?.charcoal ?? 0) + (spec.gain?.charcoal ?? 0)),
    oil: Math.max(0, stock.oil - (spec.use?.oil ?? 0) + (spec.gain?.oil ?? 0)),
  }
  /** 解手攒在桶里；倒桶要真攒够才值得拎出去。 */
  if (spec.id === 'pee') next.waste = Math.min(1, stock.waste + 0.18)
  if (spec.id === 'empty') {
    if (stock.waste < 0.5) {
      return { ok: false, line: '便桶才铺了个底，拎出去倒不值当。', stock: letGo(stock), paid: 0, bodyEffect: {}, eases: [], quality: 0 }
    }
    next.waste = 0
  }
  if (spec.id === 'warm') next.heatUntil = now + 20 * 3600_000
  if (spec.id === 'light') next.lampUntil = now + 8 * 3600_000
  /**
   * 熟练程度改两样：时间、力气。
   * - 会了的做得快（×0.8）：熟手不用盯着锅看。
   * - 不会的更累（力气消耗 ×1.25）：生手做同一件事多花两成力。
   * **不改"吃饱没吃饱"**——那就把日子过成了绩效。
   */
  const mastered = input.skillLevel === 'mastered'
  const clumsy = input.skillLevel === null || input.skillLevel === undefined || input.skillLevel === 'tried'
  /**
   * **这一下做得怎么样。**
   *
   * 三样东西决定：她的手（handiness）、这件事有多细（spec.fine）、她练到哪一步。
   *
   * 为什么不用随机：随机会让"做歪"变成运气，而手上功夫不是运气。
   * 手笨的人做细活，**每次都会歪一点**——这比偶尔失败更像真的，
   * 而且她自己能看出来歪在哪儿（事件行按 quality 措辞）。
   *
   * 为什么 0.8 是"做好"的线：糊窗纸的边角翘起一指宽，肉眼看得出来；
   * 低于这条线，才算这一下没做好（进技能账时不算"成"）。
   */
  const hand = Math.min(1, Math.max(0, input.handiness ?? 0.5))
  const fine = Math.min(1, Math.max(0, spec.fine ?? 0.3))
  const skillBonus = mastered ? 0.25 : input.skillLevel === 'practiced' ? 0.12 : 0
  const quality = Math.min(1, Math.max(0, 0.5 + (hand - fine) * 0.8 + skillBonus))
  /**
   * **做歪了，得让她自己看见。**
   *
   * 只说看得见的是什么，不评价好还是不好——"边角按下去又翘起来"是事实，
   * "你做得不好"是判词。她自己会想那一下。
   * 粗活（fine 0.3 以下）不给这句：舀水扫地，手笨也做不出花来。
   */
  const rough = quality >= 0.8
    ? ''
    : fine < 0.4
      ? ''
      : quality < 0.5
        ? '可手底下不听使唤——边角总有一处按不平，按下去又翘起来。'
        : '做完又看了一遍，有一处不太顺眼，一时说不上是哪儿。'
  const minutes = Math.round((spec.minutes ?? 0) * (mastered ? 0.8 : 1))
  const strain = clumsy ? 1.25 : 1

  /**
   * **长事占人——但只占"手上"那部分。**
   *
   * 歇着、喝茶、听说书不占手：这些事本来就可以叠着做，
   * 拦它们只会让她觉得"我什么都不能做"。
   */
  if (holdsHands && minutes >= 20) {
    /**
     * **做完了，手就该空——`busyWhat` 不该记着一个已经做完的名字。**
     *
     * 2026-11-28 12:4x 真机（老板贴的对话）：
     *   "米买了六碗，十八文。柴六把，十二文。缸也灌满了。
     *     可要做饭，还是被一句打水没完拦着，拦了三回。"
     *
     * 打水早就做完了（水进缸了，`water 0→6`），可 `busyWhat='打水'`、
     * `busyUntil=now+25分钟` 还挂着，于是接下来两分钟里做什么都被拦。
     * **她提水进门、放下桶、就去开火——这才是人。**
     *
     * 动作的效果是**瞬间**落盘的（水就在缸里），所以"手上那件事"并不存在：
     * 留下的只有"刚放下手里的东西，这一两分钟腾不出手"（`updatedAt` 管这个）。
     */
    /**
     * **一分钟，不是两分钟。**
     *
     * 2026-11-28 19:2x 真机：黄蓉接了抄书的活，可她一连四轮都在说"手还腾不出来"——
     * 因为每一轮都落在"刚放下手里东西"的两分钟里。
     * 人放下一桶水，喘一口气就去干下一件；两分钟是"还在忙"，一分钟才是"刚放下"。
     */
    next.busyUntil = now + 60_000
    next.busyWhat = ''
  }

  /**
   * 五、身体：力气、心率、皮温、出汗，和那几种激素。
   *
   * 只把**变化量**带出去，不改绝对值——绝对值由身体那层自己算，
   * 这里硬改会和它的日节律、恢复、适应打架。
   */
  return {
    ok: true,
    quality,
    /**
     * **搭话的回应是当场给的，不是写死的。**
     *
     * 别的事（舀水、做饭）后果固定，`line` 写死没问题；
     * 但"问一句"的回话得看她问的是哪儿、那儿当着谁。
     */
    /**
     * **说出口的那一句，按"最具体的那一处"来。**
     *
     * 翻到的那一页（书上真有这句）> 这地方的人答的那句 > 动作册里写死的那句。
     * 顺序不能倒：写死的那句是"翻书这个动作长什么样"，翻到的那页才是"翻出了什么"。
     */
    line: (spec.id === 'read' && (input.readLeaf ?? '') !== ''
      ? (input.readLeaf ?? '')
      : spec.id === 'askAround' && (input.placeTalk ?? '') !== ''
        ? (input.placeTalk ?? '')
        : spec.line) + rough,
    stock: next,
    paid: cost,
    /** 生手更累：同样的活，身上多掉一截力气。 */
    bodyEffect: effect.strength === undefined
      ? effect
      : { ...effect, strength: effect.strength * strain },
    eases: spec.eases ?? [],
  }
}

/**
 * 把一次身体变化叠到真实状态上（供调用方落盘用）。
 *
 * @param body - 现在的身体。
 * @param effect - 本次变化。
 * @returns 新的几个值 + 新的激素表（都是新的对象，不改入参）。
 */
export function applyBodyEffect(
  body: DoInput['body'],
  effect: BodyEffect,
): { strength: number; hr: number; tempSkin: number; sweat: number; flush: number; tremor: number; hormones: Record<string, number> } {
  const hormones: Record<string, number> = { ...body.hormones }
  for (const key of ['cortisol', 'dopamine', 'opioid', 'oxytocin', 'norepinephrine'] as const) {
    const delta = effect[key]
    if (delta === undefined) continue
    hormones[key] = step(hormones[key] ?? 0.3, delta)
  }
  return {
    strength: step(body.strength, effect.strength),
    hr: Math.min(180, Math.max(40, body.hr + (effect.hr ?? 0))),
    tempSkin: Math.min(42, Math.max(28, body.tempSkin + (effect.tempSkin ?? 0))),
    sweat: step(body.sweat, effect.sweat),
    flush: step(body.flush, effect.flush),
    tremor: step(body.tremor, effect.tremor),
    hormones,
  }
}
