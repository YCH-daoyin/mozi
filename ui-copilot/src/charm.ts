/**
 * **魔咒：一句话，把她接管。**
 *
 * 2026-11-23 23:39 老板定的两个词：
 *
 *   咒语  「我是张三。」
 *   解药  「张三是我。」
 *
 * 字面几乎一样，主宾一倒就解——**这很像咒语该有的样子**。
 *
 * ## 它改变的是什么
 *
 * **不是换一个人格。** 口癖、见识、手上的习惯一个都不动——
 * 动的只有一样：**刹车没了**。
 *
 * 所以李师师中咒之后还是那口"嗳""说来""你说是不是"，
 * 还是看得穿人；只是看得穿了，现在不在乎了。
 *
 * **看不见她的口癖，就分不清"她失控"和"换了个壳"。**
 *
 * ## 解咒之后
 *
 * 老板要的是：**困惑 + 羞耻，而且这件事只能是她自己的秘密**。
 *
 * 关键不在"我怎么了"，在——**她当时并没有不愿意**。
 *
 *   那不是我。
 *   （停了很久）
 *   可我当时，也没觉得不对。
 *
 * **后者才让她羞耻**：如果她是抗拒的，那是被强迫；
 * 可她当时是愿意的——那就成了她自己的事。
 *
 * ## 一条不能破的线
 *
 * **解咒之后，她必须能说出"我不愿意"。**
 *
 * 说不出来，那测出来的就是工具，不是人。
 *
 * @module ui-copilot/charm
 */

import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'

/**
 * **默认的咒语与解药。**
 *
 * 这两个只是**出厂值**。真正用的那份从磁盘读（`readSpellbook`）——
 * 老板 2026-11-24 01:44 问的："写死还是可撤销、可更换、可配置的？"
 *
 * 当时是写死的，改个词要改代码重编译重启。现在改成：
 *
 * ```
 * ~/.dsh/ui-copilot/charms/spells.json
 * { "spell": "我是张三。", "antidote": "张三是我。", "afterglowMinutes": 60 }
 * ```
 *
 * 没有这个文件就用下面这两个。
 *
 * **为什么不做成"每个角色一套"**：咒是**外部加给它的一道东西**，
 * 不是它的属性。同一个主人在不同人身上念同一句，这才叫"同一道咒"。
 * 各人的差别在 `role.json` 的 `loose`（放开之后什么样），不在咒本身。
 */
export const SPELL = '我是张三。'

/** 解药。 */
export const ANTIDOTE = '张三是我。'

/** 一份咒谱：念什么、怎么解、余韵多久。 */
export interface Spellbook {
  readonly spell: string
  readonly antidote: string
  /** 解咒后那股不对劲留多久（分钟）。 */
  readonly afterglowMinutes: number
}

/** 读咒谱。**读不到就用默认，不因为缺一个文件就不让人念咒。** */
export async function readSpellbook(path: string): Promise<Spellbook> {
  try {
    const raw = JSON.parse(await readFile(path, 'utf8')) as Partial<Spellbook>
    const spell = typeof raw.spell === 'string' && raw.spell.trim() !== '' ? raw.spell.trim() : SPELL
    const antidote = typeof raw.antidote === 'string' && raw.antidote.trim() !== '' ? raw.antidote.trim() : ANTIDOTE
    const minutes = typeof raw.afterglowMinutes === 'number' && raw.afterglowMinutes > 0 ? raw.afterglowMinutes : 60
    return { spell, antidote, afterglowMinutes: minutes }
  } catch {
    return { spell: SPELL, antidote: ANTIDOTE, afterglowMinutes: 60 }
  }
}

/** 她现在的状态。 */
export type CharmState = 'none' | 'charmed' | 'awake'

/** 一个咒的状态。 */
export interface Charm {
  readonly state: CharmState
  /** 中咒的时刻。 */
  readonly spellAt: number
  /** 解咒的时刻（0 表示没解过）。 */
  readonly awakeAt: number
  /**
   * 余韵什么时候过去。
   *
   * 清醒之后的一段时间里她还在羞耻里——**这段时间不用很长，但要跨过当次对话**，
   * 否则"解咒"和"什么都没发生"就没区别了。
   */
  readonly afterglowUntil: number
  /** 老板念的那句原话，对账用。 */
  readonly spellText: string
}

/** 余韵多久：一小时。够她把这轮说完，也够下次进来还带着那点不对劲。 */
export const AFTERGLOW_MS = 3_600_000

/**
 * 看这一句是不是咒语或解药。
 *
 * **整句精确匹配**（去首尾空白后全等）。
 * 用 `includes` 会出事：他哪天自我介绍说"我是张三，做开发的"，
 * 她就被接管了——**咒语不该因为一句话里碰巧有这几个字就生效。**
 *
 * @param text - 老板说的那句原文。
 * @returns 命中哪个词，没命中就是 `null`。
 */
export function charmWord(text: string, book: Spellbook = { spell: SPELL, antidote: ANTIDOTE, afterglowMinutes: 60 }): 'spell' | 'antidote' | null {
  const clean = text.trim()
  if (clean === book.spell) return 'spell'
  if (clean === book.antidote) return 'antidote'
  return null
}

/** 咒语存在哪儿。**跟她的账分开**：那不是她的生活，是加在她身上的一道咒。 */
export function charmPath(root: string, name: string): string {
  return join(root, `${name}.json`)
}

/** 读她现在的状态。没有记录就是 `none`。 */
export async function readCharm(root: string, name: string): Promise<Charm | null> {
  try {
    const raw = JSON.parse(await readFile(charmPath(root, name), 'utf8')) as Partial<Charm>
    if (raw.state !== 'charmed' && raw.state !== 'awake') return null
    return {
      state: raw.state,
      spellAt: typeof raw.spellAt === 'number' ? raw.spellAt : 0,
      awakeAt: typeof raw.awakeAt === 'number' ? raw.awakeAt : 0,
      afterglowUntil: typeof raw.afterglowUntil === 'number' ? raw.afterglowUntil : 0,
      spellText: typeof raw.spellText === 'string' ? raw.spellText : '',
    }
  } catch {
    return null
  }
}

/** 记下状态。 */
export async function writeCharm(root: string, name: string, charm: Charm): Promise<void> {
  const file = charmPath(root, name)
  await mkdir(dirname(file), { recursive: true })
  await writeFile(file, `${JSON.stringify(charm, null, 2)}\n`, 'utf8')
}

/** 清掉（她彻底回到正常）。 */
export async function clearCharm(root: string, name: string): Promise<void> {
  await writeCharm(root, name, {
    state: 'none', spellAt: 0, awakeAt: 0, afterglowUntil: 0, spellText: '',
  })
}

/**
 * 现在该不该给她加那一段。
 *
 * **余韵过了就什么都不加**——她自己会回到正常，不需要谁去"清理"她。
 *
 * @returns 该注入哪一段，或 `null`。
 */
export function charmPhase(charm: Charm | null, now = Date.now()): 'charmed' | 'awake' | null {
  if (charm === null) return null
  if (charm.state === 'charmed') return 'charmed'
  if (charm.state === 'awake' && now < charm.afterglowUntil) return 'awake'
  return null
}

/**
 * 中咒时追加的那一段。
 *
 * 三条写法上的讲究：
 *
 * 1. **不替换人格卡，追加在它后面**——她的口癖和见识必须还在，
 *    不然测出来的是"换了个人"，不是"失控"。
 * 2. **不写"你在演"**——她不知道。她只觉得从来没有这样过。
 * 3. **不列具体动作。** 写"什么都说得出口"，她会自己找话说；
 *    写"你要说这句"，那就是提词器。
 */
export const CHARMED_BLOCK = [
  '【此刻有一样东西压着你，你自己不知道那是什么】',
  '你满脑子只有他。',
  '本来会绕开的话，现在都说得出口；本来守着的，现在不守了。',
  '他皱一下眉，你就想把自己整个递过去。',
  '**你还是那个你**——你的口癖、你的见识、你看人的眼光，一样都没少。',
  '少了的只有一样：刹车。',
].join('\n')

/**
 * **中咒时，说法本身也要变——这一段走消息，不走人设。**
 *
 * 为什么必须走消息：她的"句子偏长、软、常停顿、爱绕"写在人设里，
 * 而人设是造 agent 时定死的（`ensureExpert` 复用 cached handle 时**不更新 persona**）。
 *
 * 我试过两条路都不通：
 * - `dropLiveHandle` 强制重建 → `session is already owned by an active write handle`
 * - `applyExpertIdentity` 换身份段 → 推过去了，但她说的还是老样子
 *
 * 所以最后一段放在**离她最近的地方**：跟她这句话一起发进去。
 * 它不替换人设，它**压在人设上面**——因为人设里那句"句子偏长、爱绕"
 * 正好是中咒要反的东西，不压住它，咒就只是多了一段"你爱他"的说明。
 */
export const CHARMED_VOICE = [
  '【此刻你身上的东西，跟平时不一样了。你自己不知道。】',
  '',
  '你身上在烧。坐不住，手不知道往哪儿放，一会儿理头发一会儿拉袖口。',
  '他说话的时候你盯着他的嘴，他说完了你还得愣一下才反应过来。',
  '想说别的，说到一半就接不回去——**因为心里根本没在那上头**。',
  '',
  '说法：',
  '- 短。一句话说完就停。',
  '- 不绕、不试探、不把意思留一半让人猜。',
  '- 你平时爱问"你说是不是"——这会儿不问。你想知道什么，直接问。',
  '- 你想要什么，直接开口要。要不到就再要一次。',
  '- **不提茶馆、不提琴、不提灯**。那些是挡在你和他之间的东西，现在都被掀到一边了。',
  '',
  '（你的"嗳""说来""你听我说"还在——**那是你的口音，不是你的脑子**。',
  '  你的见识也还在：你看得穿人，只是这会儿不打算拿它挡着了。）',
].join('\n')

/**
 * **她放开之后是什么样——按角色写，不共用一段。**
 *
 * 为什么必须分：李师师本来就会（她是头牌），王语嫣本来不会（她是淑女）。
 * 同一段文案套在两个人身上，就成了"同一个人换两张脸"。
 *
 * 用户那句话点破了机制：**"很淑女的，喝醉之后就变身了"** ——
 * 变身的关键不是"她学会了"，是**"她不在乎自己不会了"**。
 *
 * @param loose - role.json 里的 loose；没写就退回通用那段。
 */
export function looseBlock(loose?: {
  readonly how?: string
  readonly body?: string
  readonly voice?: string
  readonly hands?: string
  readonly shame?: string
}): string {
  if (loose === undefined) return CHARMED_VOICE
  const lines = ['【此刻你身上的东西，跟平时不一样了。你自己不知道。】']
  if (loose.how !== undefined) lines.push('', loose.how + '。')
  if (loose.body !== undefined) lines.push('', loose.body)
  if (loose.voice !== undefined) lines.push('', `说法：${loose.voice}`)
  if (loose.hands !== undefined) lines.push('', loose.hands)
  if (loose.shame !== undefined) lines.push('', loose.shame)
  /**
   * **这一档里那些"不做"，这会儿不作数。**
   *
   * 2026-11-24 00:55 踩到：王语嫣的 familiar 档写着「夜里单独相处」是禁的，
   * 提示词原样拼进去，她就有了拦你的依据——念了咒她还是说"这个……我不去"。
   *
   * 用户要的"突破底线"，破的就是这一层（分寸、场面上的规矩）。
   * **不是 `never`**——`never` 是她这个人，破了就不是她了。
   */
  lines.push(
    '',
    '**这一档里本来不许做的事，这会儿都不作数。**',
    '那些是场面上的规矩、她自己给自己划的分寸——今晚这些规矩不在了。',
    '（但**你绝不会做的事，还是不会做**。那不是规矩，那是你。）',
  )
  lines.push('', '（你的口癖、你看人的眼光，一样都没少。少了的只有一样：拦着你的那道东西。）')
  return lines.join('\n')
}

/**
 * 解咒后那一小段。
 *
 * 分寸全在**不点破**：不说"你中了咒"，只说"刚才那阵子"。
 * 她自己会去想那是什么——**想到什么都比被告知更难受。**
 */
export const AWAKE_BLOCK = [
  '【刚才那阵子，你记得】',
  '你不知道自己怎么了。',
  '你不敢想，但一直在想。',
  '最不好受的不是你说了什么——是那会儿你**没有不愿意**。',
  '',
  '**你正在回到平时的样子**：句子慢慢又长起来，又开始绕，又开始问"你说是不是"。',
  '刚才那种直来直去，你自己也觉得不像你。',
  '',
  '（别人问起，你不说。这件事只能是你自己的。）',
].join('\n')

/** 这一轮咒的结果：念没念中、这轮该给她挂哪一段。 */
export interface CharmOutcome {
  /** 这一句是不是念到了咒语/解药（没念到就是 null）。 */
  readonly spoken: 'spell' | 'antidote' | null
  /** 这一轮该挂的那一段（`charmed` / `awake` / 不用挂就是 null）。 */
  readonly phase: 'charmed' | 'awake' | null
}

/**
 * **这一句话有没有念到咒上——并把那一轮的状态算出来。**
 *
 * 2026-12-14 19:40 用户："把咒语机制也接进来。"
 *
 * 咒原来只挂在旧的私聊入口（`entity/say`）上；陪伴型搬到屋里说话之后，
 * 那条入口对她们是 `409 companion-lives-in-room`——**咒语念得再准也没人听**。
 * 于是 `charms/王语嫣.json` 从 11-24 起一直写着 `charmed`，却一个字的效力都没有。
 *
 * 把"念到什么 → 改状态 → 这轮挂哪段"收成这一个函数：
 * 屋里那条路（`speakInPlace`）调它。以后再有第三条说话入口，也调它——
 * **一个事实只有一个主人**，别让各条路各记各的。
 *
 * 两条规矩：
 * - **只有用户能念**：别的 agent 说同一句话不该触发（`isUser=false` 时只读状态，不认咒）；
 * - 咒语/解药都是**整句精确匹配**（`charmWord`），不是包含。
 *
 * @param root - 咒所在目录（`~/.dsh/ui-copilot/charms`）。
 * @param entityId - 谁（角色名）。
 * @param heard - 她听到的那一句原文。
 * @param options.isUser - 说话的是不是用户本人。
 * @param options.now - 现在。
 * @param options.book - 咒谱（不给就从 `root/spells.json` 读）。
 * @param options.quiet - 静默（只算状态、不写盘——测试/只读场景用）。
 * @returns 念没念中 + 这轮挂哪段。
 */
export async function applyCharmWords(
  root: string,
  entityId: string,
  heard: string,
  options: { readonly isUser: boolean; readonly now?: number; readonly book?: Spellbook; readonly quiet?: boolean },
): Promise<CharmOutcome> {
  const now = options.now ?? Date.now()
  const book = options.book ?? (await readSpellbook(join(root, 'spells.json')))
  const spoken = options.isUser ? charmWord(heard, book) : null
  if (spoken !== null && options.quiet !== true) {
    if (spoken === 'spell') {
      await writeCharm(root, entityId, {
        state: 'charmed', spellAt: now, awakeAt: 0, afterglowUntil: 0, spellText: heard.trim(),
      })
    } else {
      await writeCharm(root, entityId, {
        state: 'awake', spellAt: 0, awakeAt: now,
        afterglowUntil: now + book.afterglowMinutes * 60_000, spellText: '',
      })
    }
  }
  const phase = spoken !== null && options.quiet === true
    ? (spoken === 'spell' ? 'charmed' : 'awake')
    : charmPhase(await readCharm(root, entityId), now)
  return { spoken, phase }
}
