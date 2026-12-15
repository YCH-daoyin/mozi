/**
 * **她自己起头——不经过"等消息的那一层"。**
 *
 * 2026-11-27 17:35 老板翻出了旧项目的架构，我读完才看清自己错在哪：
 *
 * 它那边的主动性是这样转的：
 *
 * ```
 * Heart（一个常驻线程，60 秒一拍）
 *   空闲超过 idle_timeout → 掷骰（initiative_bias）→ 发一个事件
 *     ↓ mind.submit_event(event)      ← 进程内队列，一次普通方法调用
 *   Mind._handle_initiative()
 *     ↓ social_state_machine.process_event(event)
 *     事件 → 局面 → get_legal_actions()  ← **这个局面下能做的那几件**
 *     → 挑一件 → _execute_action(action, sender=None)  ← 直接执行，不等谁
 * ```
 *
 * 三个要害，我一个都没有：
 *
 * 一、**它不等消息**。Heart 是常驻线程，事件走进程内队列。
 *    而我把自主动作做成 `agent.followup("你想干点什么就去干")`——
 *    DSH 的 agent 是应答器，没人说话它不开这一轮。**我在应答器上找自启动。**
 *
 * 二、**它给的不是"自由"，是"这个局面下能做的几件事"**。
 *    我给的是"随便干点什么"——那不是处境，是一张空白纸。
 *    沙盒里验证过：具体那句（"该回去了…写完调 come_back"）她动了；
 *    空白那句她沉默 90 秒。
 *
 * 三、**它要掷骰**。有口子不等于一定动，按人格偏置掷一下。
 *    我们这边是"压力到了必动"，所以才有"每 30 分钟准时动一次"的机械感。
 *
 * 所以这个模块只做一件事：**给她三到五件"此刻真做得出的事"，让她挑一件。**
 * 挑出来的那件由 `performSelfAct` 直接执行——不经过 agent，也不解析她的话。
 *
 * @module ui-copilot/companion-will
 */

/** 一件她此刻做得成的事。 */
export interface WillChoice {
  /** 动作 id（对应 `ACTIONS` 里的 id）。 */
  readonly id: string
  /** 她的说法（也是她回复时用的那个词）。 */
  readonly say: string
  /** 为什么这一件摆在眼前（**只给她看，不给平台打分**）。 */
  readonly why: string
}

/**
 * **她眼前那几件事。**
 *
 * 全部从已经算出来的东西里取，不新造：
 * - 屋里的口子（粥凉了、米少了、缸浅了）
 * - 她自己认下的、还没办成的事（`aims`）
 * - 她答应过还没办的（`promises`）
 *
 * **最多四件**。多了她就挑不动；一件也没有，那就是真没事，不许凑。
 *
 * @param input - 屋里余量、欲望、她自己挂着的事。
 * @returns 她此刻做得到的几件（可能为空）。
 */
export function willChoicesOf(input: {
  readonly rice: number
  readonly water: number
  readonly firewood: number
  readonly cookedWhat?: string
  readonly cookedUntil?: number
  readonly hunger?: number
  readonly thirst?: number
  /**
   * **想有人说话**（归属）。
   *
   * 2026-11-28 17:03 老板："你不是怕寂寞吗？守在屋子里觉得空，
   * 觉得空也不出去交际，这怎么行。"
   *
   * 查了：这张表原来五个选项**全在屋里**——做饭、舀水、糊窗、洗脸、收拾屋。
   * 她自己那段注释写得很清楚："她自己认下的那些想做的事，先不放进这张表：
   * 那些要真的出门……不是屋里三分钟能办完的一件。"
   *
   * 于是她想说话的时候，能做的只有洗脸和收拾屋。
   * **不是她不想出去，是表里没有"出去"这一项。**
   */
  readonly belonging?: number
  /** 兜里有多少钱——出门喝茶要四文。 */
  readonly coins?: number
  readonly windowPaper?: number
  readonly aims?: readonly { readonly text: string, readonly doneAt?: number }[]
  readonly now?: number
}): WillChoice[] {
  const now = input.now ?? Date.now()
  const out: WillChoice[] = []
  const hungry = (input.hunger ?? 0) >= 0.5
  const thirsty = (input.thirst ?? 0) >= 0.5
  const coldFood = (input.cookedWhat ?? '').trim() !== '' && (input.cookedUntil ?? 0) < now

  /** 一、灶上有锅凉的——热一热就能吃，这是最省力的一件。 */
  if (coldFood && !hungry) {
    out.push({ id: 'cook', say: '做饭', why: '灶上那锅凉了，热一热就够一顿' })
  }
  /** 二、饿且米够——下米。 */
  if (hungry && input.rice >= 1 && input.water >= 2 && input.firewood >= 1) {
    out.push({ id: 'cook', say: '做饭', why: '你饿了，米和柴都还在手边' })
  }
  /** 三、渴且缸里有水——舀一瓢。 */
  if (thirsty && input.water >= 1) {
    out.push({ id: 'drink', say: '舀水喝', why: '嗓子干着，缸里有水' })
  }
  /** 四、窗纸破了——糊它。 */
  if ((input.windowPaper ?? 1) < 0.6) {
    out.push({ id: 'pasteWindow', say: '糊窗纸', why: '窗纸破着，风从那儿进来' })
  }
  /**
   * 六、什么都对不上，但人还醒着——洗把脸、把屋子收拾一下也算过日子。
   *
   * （她自己认下的那些"想做的事"，先不放进这张表：那些要真的出门、花钱、
   *   跟人打交道，不是"屋里三分钟能办完"的一件。等这一条稳了再说。）
   */
  /**
   * **五、屋里空得慌——出去。**
   *
   * 这条原来没有，所以"想有人说话"永远只能落成"洗脸""收拾屋"。
   * 三个去处都是真的有人：茶楼（坐着喝茶的）、井台（守摊的、等水的）、街上（搭话）。
   * 不说"你该出去散心"——只说那儿有人；去不去、跟谁开口，是她的事。
   */
  if ((input.belonging ?? 0) >= 0.5) {
    if ((input.coins ?? 0) >= 4) {
      out.push({ id: 'drinkTea', say: '去茶楼坐坐', why: '屋里太静；茶楼这个钟头总有人坐着' })
    }
    out.push({ id: 'draw', say: '去井台', why: '井台有人守着摊子，等水的人也会说话' })
    out.push({ id: 'askAround', say: '出去搭句话', why: '街上这会儿有人，问一句也算是跟人说过话' })
  }
  if (out.length === 0) {
    out.push({ id: 'washFace', say: '洗脸', why: '水还清，撩一把' })
    out.push({ id: 'tidy', say: '收拾屋', why: '地上落了灰' })
  }
  return out.slice(0, 4)
}

/**
 * **掷骰：有口子，不等于一定动。**
 *
 * 旧项目那边写的是 `random() < initiative_bias`（人格给的偏置，默认 0.5）。
 * 这一步最像人——**想不想动，是性格里的事，不是阈值到了就必动**。
 *
 * @param bias - 她的主动偏置（0..1）。
 * @param roll - 掷出来的数（测试时可传定值）。
 * @returns 动不动。
 */
export function willRoll(bias: number, roll = Math.random()): boolean {
  const value = Number.isFinite(bias) ? Math.max(0, Math.min(1, bias)) : 0.5
  return roll < value
}
