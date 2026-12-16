/**
 * **成员档案：站在她对面的人，是谁。**
 *
 * 2026-12-14 16:1x 老板："当然了，这是基本的，怎么改，我建议你还是参考一下
 * 旧项目/old-project。"
 *
 * 起因是井台那场对话：黄蓉把李师师称作**「他」**。
 * 查下来不是模型笨——她的提示词里从来没有一句"李师师是个女人"。
 * 她知道自己在跟谁说话（名字），知道对方说了什么（原话），
 * **唯独不知道对方是什么人**。于是只能顺手用一个"他"。
 *
 * ## 参考实现给的是形状，不是文案
 *
 * `旧项目/src/old-project` 里，每个实体在 `entity` 表里都有一行：
 * 姓名、性别、出生、职业——`prompt_builder` 把它排成
 * "姓名 / 性别 / 年龄 / 职业"四行，摆在身份锚点里（builder.py:1786）。
 * 也就是说：**性别不是性格，是档案。** 它跟"她温婉还是泼辣"不在一层，
 * 它跟"她叫什么"在一层。
 *
 * 所以这里不做"代词替换表"（那种表一写就是硬编码），
 * 只做一件事：**把角色包里登记过的事实，原样摆到该看见它的人面前。**
 *
 * ## 三条规矩
 *
 * 一、**只从角色包读**（`packs/companions/<id>/role.json` 的 `identity`）。
 *    档案里没有的，就是没有——**不猜、不按名字读音推、不按小传语气推**。
 * 二、**没有性别的人不写代词**。名录里只写名字，并在提示词里说清
 *    "这人档案上没有，叫名字就行"。宁可句子糙，不许替人定性别。
 * 三、**称谓也是事实**。`called` 是"旁人怎么叫她"，同一个人的不同叫法
 *    （李姑娘 / 师师）由写包的人定，不由平台按关系档现算——
 *    跨 agent 的关系档这个世界还没有，现算只能算错。
 *
 * @module ui-copilot/companion-members
 */

import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { loadPack } from './companion-pack.js'
import { packDirOf } from './companion-selfimage.js'
import { noteMeet } from './companion-edges.js'
import { appendWorldEvent } from './companion-world-log.js'
import { presenceOf, readPresence } from './companion-place.js'
import type { Presence } from './companion-place.js'
import { readLife, withRelation, writeLife } from './companion-life.js'
import type { LifeState } from './companion-life.js'

/**
 * 一份成员档案。
 *
 * 字段全是**登记过的事实**，没有一个是从别处推出来的。
 * 空串 / 0 表示"没登记"，不是"没有"。
 */
export interface Member {
  /** 她的名字（也是世界里的键）。 */
  readonly name: string
  /** 性别：`女` / `男` / 空串（没登记）。 */
  readonly gender: string
  /**
   * 说到她时用哪个字：`她` / `他` / 空串。
   *
   * 空串的意思是**别用代词**，不是"随便"——见模块头第三条。
   */
  readonly pronoun: string
  /** 旁人怎么叫她；空串 = 就叫名字。 */
  readonly called: string
  /** 靠什么吃饭（`hand`）；空串 = 世界里暂时没人求她这一样。 */
  readonly hand: string
  /** 岁数；0 = 没登记。 */
  readonly age: number
  /**
   * **这会儿倒在地上，起不来**（`life.fall`；2026-12-14 21:10）。
   *
   * 不是档案上的事，是"此刻"的事实——由调用方去 `readLife` 查了再传进来。
   * 给旁人看的那一行写出来：**她倒着，别人要能看见，才谈得上扶。**
   */
  readonly fallen?: boolean
  /**
   * **外客**（第四步 · 陌生人）：从哪儿来、来办什么事。
   *
   * 只有外客才有——名录上的人不写这两样。它摆的是**他自己的事**
   * （基座 §2.2：共此在的判据是"有没有它自己会为之操心的事"），
   * 不是给他加的台词。
   */
  readonly guest?: {
    readonly from: string
    readonly errand: string
  }
  /**
   * **你还没跟这人打过交道**（`world/edges.json` 里没有你这一条）。
   *
   * 这是账上的事实，不是评价——由调用方按边表算好传进来。
   * **初识之后**这条边就有了（`count: 0`），这一栏就不再写着"没打过交道"。
   */
  readonly unmet?: boolean
}

/** 性别 → 代词。没登记就是空串（不猜）。 */
export const pronounOf = (gender: string): string => {
  const clean = gender.trim()
  if (clean === '女' || clean === '女性') return '她'
  if (clean === '男' || clean === '男性') return '他'
  return ''
}

/** 一份"只有名字"的档案：世界里有人，但角色包没登记。 */
export const blankMember = (name: string): Member => ({
  name: name.trim(),
  gender: '',
  pronoun: '',
  called: '',
  hand: '',
  age: 0,
})

/**
 * 查一个人的档案。
 *
 * @param name - 名字（中文，与世界里的键一致）。
 * @returns 档案；角色包不存在或读不了时 undefined（**不编一个出来**）。
 */
export async function memberOf(name: string): Promise<Member | undefined> {
  const clean = name.trim()
  if (clean === '') return undefined
  const dir = await packDirOf(clean).catch(() => '')
  if (dir === '') return undefined
  const pack = await loadPack(dir).catch(() => undefined)
  if (pack === undefined) return undefined
  const identity = pack.role.identity ?? {}
  const gender = typeof identity.gender === 'string' ? identity.gender.trim() : ''
  const called = typeof identity.called === 'string' ? identity.called.trim() : ''
  const age = typeof identity.age === 'number' && Number.isFinite(identity.age) ? identity.age : 0
  return {
    name: pack.role.name.trim(),
    gender,
    pronoun: pronounOf(gender),
    called: called === pack.role.name.trim() ? '' : called,
    hand: typeof pack.role.hand === 'string' ? pack.role.hand.trim() : '',
    age,
  }
}

/**
 * 查一批人；没有档案的按"只有名字"补上。
 *
 * 为什么要补而不是丢掉：**他们在场是事实**。丢掉之后她会以为屋里只有她和他，
 * 又回到"平台上替她假设一个不存在的旁人 / 抹掉真实存在的人"那两头错里。
 *
 * @param names - 在场的人（不含她自己）。
 * @returns 与 `names` 同序的档案。
 */
export async function membersOf(names: readonly string[]): Promise<Member[]> {
  const out: Member[] = []
  for (const name of names) {
    const clean = name.trim()
    if (clean === '') continue
    const member = await memberOf(clean)
    out.push(member ?? blankMember(clean))
  }
  return out
}

/** 中文数字只到三十几——再大的岁数直接用阿拉伯数字。 */
const CN_DIGIT = ['零', '一', '二', '三', '四', '五', '六', '七', '八', '九']

/**
 * 岁数写成话里能念的样子。
 *
 * "24 岁"在提示词里很扎眼，"二十四岁"才是人说话的样子。
 * 只做到九十九：再往上（或者 0）就按原数返回，不硬套。
 *
 * @param age - 岁数。
 * @returns 中文岁数；不适用时返回 `''`。
 */
export const ageWord = (age: number): string => {
  if (!Number.isFinite(age) || age <= 0 || age > 99) return ''
  if (age < 10) return `${CN_DIGIT[age]}岁`
  if (age === 10) return '十岁'
  const tens = Math.floor(age / 10)
  const ones = age % 10
  const head = tens === 1 ? '十' : `${CN_DIGIT[tens]}十`
  return `${head}${ones === 0 ? '' : CN_DIGIT[ones]}岁`
}

/**
 * 一份档案 → 一行话。
 *
 * 形状（有就写，没有就不写）：
 * `- 李师师（女，二十四岁，嗓子）：旁人叫她「李姑娘」；说到她用「她」。`
 *
 * **不写"她是个温柔的人"这种话**——那是角色包另一栏的事（voice / signatures），
 * 这里只管"档案上写着的那几项"。
 *
 * @param member - 档案。
 * @returns 一行中文（不以换行结尾）。
 */
export const memberLine = (member: Member): string => {
  const facts: string[] = []
  if (member.gender !== '') facts.push(member.gender)
  const age = ageWord(member.age)
  if (age !== '') facts.push(age)
  if (member.hand !== '') facts.push(member.hand)
  const head = facts.length === 0 ? `- ${member.name}` : `- ${member.name}（${facts.join('，')}）`
  const tail: string[] = []
  if (member.called !== '') tail.push(`旁人叫${member.pronoun === '' ? '' : member.pronoun}「${member.called}」`)
  if (member.pronoun !== '') tail.push(`说到${member.pronoun}用「${member.pronoun}」`)
  if (member.guest !== undefined) {
    const from = member.guest.from.trim()
    const errand = member.guest.errand.trim()
    if (from !== '') tail.push(`从${from}来`)
    if (errand !== '') tail.push(`来办的事：${errand}`)
  }
  if (member.unmet === true) tail.push('你还没跟这人打过交道')
  if (member.fallen === true) tail.push('这会儿倒在地上，起不来')
  return tail.length === 0 ? head : `${head}：${tail.join('；')}。`
}

/**
 * 在场的人 → 给她看的一段话。
 *
 * ## 为什么这一段必须进提示词
 *
 * 井台那场（2026-12-14 上午）黄蓉说"他"，不是她不会用"她"，
 * 是**她手里没有任何一条能让她用"她"的事实**。
 * 人不会对着一屋子陌生人先说"这人是谁我不知道"，她会先叫个名字，
 * 代词随手用一个——这就是错的来源。
 *
 * @param members - 在场的人（不含她自己）。
 * @param title - 这一段叫什么（屋里 / 外头）；默认「这屋里的人」。
 * @returns 一段中文；没人就空串。
 */
export const peoplePrompt = (members: readonly Member[], title = '这屋里的人'): string => {
  const known = members.filter(row => row.gender !== '' || row.hand !== '' || row.age > 0 || row.called !== '')
  const unknown = members.filter(row => !known.includes(row))
  if (members.length === 0) return ''
  const lines = [`【${title}】`]
  for (const member of known) lines.push(memberLine(member))
  if (unknown.length > 0) {
    /**
     * **没档案的人，只给名字。**
     *
     * 这一句是防"顺手编"的：模型看到一份只有名字的名单，
     * 很自然会替每个人补上性别和身份——那就又成了平台替世界编人。
     */
    lines.push(`- ${unknown.map(row => row.name).join('、')}：这几个人档案上没有登记，就叫名字，别替${unknown.length === 1 ? '人' : '他们'}定性别、也别编来历。`)
  }
  const fallenUnknown = unknown.filter(row => row.fallen === true)
  for (const row of fallenUnknown) {
    lines.push(`- ${row.name}：这会儿倒在地上，起不来。`)
  }
  lines.push('（这些是名录上写着的。名录上没有的，你只叫得出名字——那就是实话。）')
  return lines.join('\n')
}

/**
 * 一批人里，该用哪个代词。
 *
 * 一个人 → 她的/他的（查不出来就用"他们"，中文里不指性别时就这么说）；
 * 几个人全女 → 她们；其余（混着、有没登记的）→ 他们。
 *
 * **一个人不许说"她们"**——实测第一版就写了
 * "这屋里还有 黄蓉，她们听得见"，屋里只有一个人，读起来像闹鬼。
 *
 * @param members - 在场的人。
 * @returns `她` / `他` / `她们` / `他们`。
 */
export const groupPronoun = (members: readonly Member[]): string => {
  if (members.length === 0) return '他们'
  const first = members[0]
  if (members.length === 1) return first === undefined || first.pronoun === '' ? '他们' : first.pronoun
  return members.every(row => row.pronoun === '她') ? '她们' : '他们'
}

/**
 * **她认得的人：谁来往过、来过几回、上回谁先开的口。**
 *
 * 2026-12-14 17:34 老板："我很期待她们有了自己的朋友，这样她们就不孤单了，
 * 这一点，将来我从对话中应该能体验出来。"
 * 紧接着一句是给平台的界线："你别忘记你是局外人。"
 *
 * 所以这里**只摆账**，不摆亲疏：
 *
 * - 能写：见过几回、说过几句、通过几封信、最近一回多久前、谁先开的口；
 * - 不能写：朋友、熟人、亲近、她对你不错——**那些是她的判断，不是平台的**。
 *
 * 界线在哪儿：账是两个人的事只有一个版本（她自己也认），
 * 而"这人算不算朋友"两个人可以完全不一样，而且**应该**不一样。
 * 平台一旦替她算亲疏，她那些"我们算什么"就都成了平台的话。
 */
export interface Acquaintance {
  /** 对方是谁（档案）。 */
  readonly member: Member
  /** 第一次往来。 */
  readonly firstAt: number
  /** 最近一次。 */
  readonly lastAt: number
  /** 往来总条数（信 + 当面）。 */
  readonly count: number
  readonly letters: number
  readonly talks: number
  /** 最近一次是谁先开的口。 */
  readonly lastFrom: string
  /**
   * **她跟这个人走到哪一步**（她自己的 `life.relations`，跟老板同一套档位）。
   *
   * 2026-12-14 18:4x。这一栏不是平台的态度，是她的账：
   * 还生 → 熟了 → 亲近 / 有疙瘩。对老板早就有这一档，对别人从来没有过——
   * 所以她跟谁都是"认得"，没有一个"熟"。
   */
  readonly stage?: string
  /** **她自己想明白的一句**（反思写下的原话）。平台不代她总结。 */
  readonly note?: string
  /** 她对这个人的看法（-1..1，只用来选词，不给她看数字）。 */
  readonly regard?: number
}

/** 多久以前，说成话里的样子。 */
const timeAgo = (at: number, now: number): string => {
  const minutes = Math.max(0, Math.round((now - at) / 60_000))
  if (minutes < 2) return '刚才'
  if (minutes < 60) return `${minutes} 分钟前`
  const hours = Math.round(minutes / 60)
  if (hours < 24) return `${hours} 个钟头前`
  const days = Math.round(hours / 24)
  if (days < 30) return `${days} 天前`
  const months = Math.round(days / 30)
  return months < 12 ? `${months} 个月前` : `${Math.round(months / 12)} 年前`
}

/**
 * 一笔往来 → 一行账。
 *
 * 形状：`- 李师师（女，二十四岁，嗓子）：当面说过 6 回、通过 2 封信；最近一回：3 个钟头前；上回是你先开的口。`
 *
 * @param row - 一笔往来。
 * @param now - 现在。
 * @param self - 她自己（用来判"谁先开口的"）。
 * @returns 一行中文（不以换行结尾）。
 */
export const acquaintanceLine = (row: Acquaintance, now: number, self: string): string => {
  const facts: string[] = []
  if (row.member.gender !== '') facts.push(row.member.gender)
  const age = ageWord(row.member.age)
  if (age !== '') facts.push(age)
  if (row.member.hand !== '') facts.push(row.member.hand)
  if (row.member.guest !== undefined) {
    if (row.member.guest.from.trim() !== '') facts.push(`从${row.member.guest.from.trim()}来`)
    if (row.member.guest.errand.trim() !== '') facts.push(`来办的事：${row.member.guest.errand.trim()}`)
  }
  const head = facts.length === 0 ? `- ${row.member.name}` : `- ${row.member.name}（${facts.join('，')}）`
  const ways: string[] = []
  /** **当面**和**留话**分开说：一个是在场说的，一个是隔着日子递过去的。 */
  if (row.talks > 0) ways.push(`当面说过 ${String(row.talks)} 回`)
  if (row.letters > 0) ways.push(`通过 ${String(row.letters)} 封信`)
  if (ways.length === 0) ways.push(`来往过 ${String(row.count)} 回`)
  const who = row.lastFrom === self ? '你' : (row.member.pronoun === '' ? '对方' : row.member.pronoun)
  const called = row.member.called === '' ? '' : `，旁人叫她「${row.member.called}」`
  /**
   * **只见了一面、还没说过话**（第四步 · 陌生人，`noteMeet` 记的那条边）。
   *
   * 不许写成"来往过 0 回；上回是 先开的口"——那是机器拼出来的话。
   */
  if (row.count === 0 && row.talks === 0 && row.letters === 0) {
    return `${head}${called}：见过一面，还没说过话；头一回碰见：${timeAgo(row.firstAt, now)}。`
  }
  /**
   * **用冒号，不用"是"。**
   *
   * "最近一回是1 天前"——"是"和数字挨在一起，读起来像错字（第一版就是这样）。
   * `最近一回：1 天前` / `最近一回：刚才` 两种都顺。
   */
  const head2 = `${head}${called}：${ways.join('、')}；最近一回：${timeAgo(row.lastAt, now)}；上回是${who}先开的口。`
  /**
   * **她跟这个人算什么——只有她自己那边有数才写。**
   *
   * 档位与看法都从 `life.relations` 来（她自己的账）；
   * 看法按词说，不摆数字（基座：她只能被理解，不能被测量）。
   */
  const stageWord = row.stage === 'close' ? '亲近'
    : row.stage === 'friction' ? '有疙瘩'
      : row.stage === 'familiar' ? '熟了'
        : ''
  const regard = typeof row.regard === 'number'
    ? (row.regard >= 0.3 ? '还算认可' : row.regard <= -0.3 ? '留着三分防备' : '说不上好坏')
    : ''
  const tail: string[] = []
  if (stageWord !== '') tail.push(`你们算「${stageWord}」`)
  if (row.note !== undefined && row.note.trim() !== '') tail.push(`你心里对${row.member.pronoun === '' ? '她' : row.member.pronoun}：${row.note.trim().slice(0, 60)}`)
  else if (regard !== '') tail.push(`你心里对${row.member.pronoun === '' ? '她' : row.member.pronoun}：${regard}`)
  if (tail.length === 0) return head2
  /**
   * **她自己那句话末尾已经有句号了，别再补一个。**
   *
   * 实测（2026-12-14 19:0x）读出来是"……我大概还是听着的那一个。。"——
   * 双句号一眼就是机器拼的。
   */
  const trail = tail.join('；')
  return `${head2}${trail}${/[。！？…]$/u.test(trail) ? '' : '。'}`
}

/**
 * 她认得的人 → 给她看的一段话。
 *
 * 两个用法：平常见了（只给账）；心里空的时候（账 + 一句"想说话就去找"，
 * 但**不点名该找谁**——那是她的选择）。
 *
 * @param rows - 一笔一笔往来（已按最近一次排好）。
 * @param now - 现在。
 * @param self - 她自己。
 * @param options.lonely - 她这会儿是不是想找个人说话（由欲望判定，不是平台劝）。
 * @param options.canLetter - 她手上有留话那只手吗（独处有、屋里说话没有）。
 * @param options.total - 跟她有过来往的总人数（`rows` 只是最近的前几条）。
 *   不传就当作 `rows` 是全量；传了且大于 `rows.length`，就明说还有多少人没列。
 * @returns 一段中文；没人往来过就是空串。
 */
export const knownPrompt = (
  rows: readonly Acquaintance[],
  now: number,
  self: string,
  options: { readonly lonely?: boolean; readonly canLetter?: boolean; readonly total?: number } = {},
): string => {
  if (rows.length === 0) return ''
  const lonely = options.lonely === true
  /**
   * **标题不跟着"空不空"改。**
   *
   * 第一版按 lonely 切成【屋里空】/【你认得的人】。实测在井台那一场里，
   * 黄蓉、金镶玉都站在她旁边，标题却写着"屋里空"——她读到的第一句就是假的。
   * 现在标题只说这一段是什么；"心里空"那件事放到末尾一句，那是真的。
   */
  const lines = ['【你认得的人】']
  for (const row of rows) lines.push(acquaintanceLine(row, now, self))
  /**
   * **窗口不是全图。**
   *
   * 提示词只递最近几条（`acquaintancesOf` 默认限 4），但账上跟她有来往的不止这些。
   * 不把这个差额说出来，她会把"我这儿只列了四个"答成"我一共认识四个"——
   * 2026-12-15 实测：她说"四个，算上你五个"，账上是六个 + 老板。
   */
  if (options.total !== undefined && options.total > rows.length) {
    lines.push(`（这里只列了最近有来往的 ${rows.length} 位；你账上跟你有过来往的一共 ${options.total} 位，另外 ${options.total - rows.length} 位没列出来。）`)
  }
  /**
   * **"是不是朋友"不写。**
   *
   * 这一句不是客套：它就是老板那句"你是局外人"落在提示词里的样子。
   * 平台只递账本，剩下那句"我们算什么"，是她自己的事。
   */
  lines.push('（这些只是账：见过几回、说过几句、谁先开的口。**算不算朋友，你心里自有数**。）')
  if (lonely) {
    lines.push(options.canLetter === true
      ? '心里空、想找谁说一句的时候，可以给她留个话（send_to）；找谁、说不说，你定。'
      : '心里空、想找谁说一句的时候——这会儿你们在一处，说不说，你定。')
  }
  return lines.join('\n')
}

/* ------------------------------------------------------------------ *
 * 外客 / 陌生人（第四步 · 2026-12-16）
 *
 * 判据（哲学基座 §18）：原来 36 条边 = 完全图——九个人互相全连上了，没有一对
 * 没往来过，于是没有初识、没有试探、没有提防。
 *
 * 这里放进来的不是"街上的人"（那是常人，只在她问的时候存在），
 * 是**真的人**：有名字、有性别岁数、有自己的事（`errand`），
 * 从哪儿来、什么时候来、什么时候走都记在世界账上（`world/guests.json`），
 * 在场所里和谁同处一屋就真的碰得上。
 *
 * 两条界线：
 * 一、**外客的存在与去处由世界数据说话，不由模型现编**；
 * 二、**"初识"是客观的**（`noteMeet` 记一条 count=0 的边），
 *    她心里那一份（`life.relations` 里"还生"档）从初识这一刻起有账可记——
 *    往后变成什么关系，还是她自己的事。
 * ------------------------------------------------------------------ */

/**
 * 一位外客。
 *
 * 字段全是**世界账上登记过的事实**，不是给她加的台词。
 * `errand` 是这个人自己的操心（基座 §2.2 拿来判"是不是共此在"的那一条）。
 */
/**
 * 外客这一趟的一段路：在哪个地方待多久（分钟）。
 * 第四步 `陌生人` 的尾巴（2026-12-16）：让他们**自己走动**——按 `since` 起算走完。
 */
export interface GuestStop {
  readonly place: string
  readonly stayMin: number
  /** 到站时自己做的那件事（一句人话；写进 `events.jsonl` 的 `deal`）。缺省 = 只是到了。 */
  readonly what?: string
}

export interface Guest {
  readonly id: string
  readonly name: string
  readonly gender: string
  readonly age: number
  readonly hand: string
  readonly called?: string
  /** 从哪儿来（一句事实）。 */
  readonly from: string
  /** 他自己要办的事。 */
  readonly errand: string
  /** 此刻在哪个地方（地点 id）。 */
  readonly place: string
  /** 什么时候到的；到点之前不算在场。 */
  readonly since: number
  /** 待到什么时候；0 = 没定。到点之后就不在场所里了。 */
  readonly until: number
  /**
   * 这一趟的走法（`since` 起按顺序，每处待 `stayMin` 分钟）。
   * 缺省 = 不动（待在 `place`）；走完了就停在最后一站。
   */
  readonly plan?: readonly GuestStop[]
}

/** 外客账放在世界目录下（不属于任何一个人）。 */
export const guestsFile = (root: string): string => join(root, 'world', 'guests.json')

const guestText = (value: unknown): string => (typeof value === 'string' ? value.trim() : '')
const guestNum = (value: unknown): number => (typeof value === 'number' && Number.isFinite(value) ? value : 0)

/** 读外客账；坏了、没建过都当空（**不编一个出来**）。 */
export async function readGuests(root: string): Promise<Guest[]> {
  try {
    const raw = JSON.parse(await readFile(guestsFile(root), 'utf8')) as unknown
    if (!Array.isArray(raw)) return []
    const out: Guest[] = []
    for (const item of raw) {
      if (item === null || typeof item !== 'object') continue
      const row = item as Record<string, unknown>
      const name = guestText(row['name'])
      const place = guestText(row['place'])
      const since = guestNum(row['since'])
      const until = guestNum(row['until'])
      if (name === '' || place === '' || since <= 0) continue
      const rawPlan = row['plan']
      const plan: GuestStop[] = []
      if (Array.isArray(rawPlan)) {
        for (const step of rawPlan) {
          if (step === null || typeof step !== 'object') continue
          const stopPlace = guestText((step as Record<string, unknown>)['place'])
          const stayMin = guestNum((step as Record<string, unknown>)['stayMin'])
          const stopWhat = guestText((step as Record<string, unknown>)['what'])
          if (stopPlace === '' || stayMin <= 0) continue
          plan.push({ place: stopPlace, stayMin, ...(stopWhat === '' ? {} : { what: stopWhat }) })
        }
      }
      out.push({
        id: guestText(row['id']) || name,
        name,
        gender: guestText(row['gender']),
        age: guestNum(row['age']),
        hand: guestText(row['hand']),
        ...(guestText(row['called']) === '' ? {} : { called: guestText(row['called']) }),
        from: guestText(row['from']),
        errand: guestText(row['errand']),
        place,
        since,
        until,
        ...(plan.length === 0 ? {} : { plan }),
      })
    }
    return out
  } catch {
    return []
  }
}

/** 写外客账（原子写）。 */
export async function writeGuests(root: string, rows: readonly Guest[]): Promise<void> {
  const file = guestsFile(root)
  await mkdir(dirname(file), { recursive: true })
  const temp = `${file}.${process.pid}.tmp`
  await writeFile(temp, JSON.stringify(rows, null, 2), 'utf8')
  await rename(temp, file)
}

/**
 * 世界的第一批外客（只在账还空着时放进去一次）。
 *
 * 两个人，各办各的事：一个赶路收菌子，一个来寻活计、打听失散的妹子。
 * 他们不是为谁来的——**外客有自己的日子，顺路才撞得上**。
 */
export function seedGuests(now: number): Guest[] {
  const hour = 3_600_000
  return [
    {
      id: 'waike-liu',
      name: '柳三',
      gender: '男',
      age: 36,
      hand: '跑单帮',
      from: '南边渡口',
      errand: '把一担干菌子送到布庄，落雪前搭船回去',
      place: 'street',
      since: now,
      until: now + 48 * hour,
      /** 自己的路：街 → 布庄（交货）→ 街 → 渡口（等船）。 */
      plan: [
        { place: 'street', stayMin: 25 },
        { place: 'cloth', stayMin: 90, what: '柳三把一担干菌子交割给了布庄' },
        { place: 'street', stayMin: 30 },
        { place: 'ferry', stayMin: 240 },
      ],
    },
    {
      id: 'waike-shen',
      name: '沈姑',
      gender: '女',
      age: 27,
      hand: '绣活',
      called: '沈姑娘',
      from: '府城',
      errand: '寻绣庄的活计，顺道打听失散的妹子',
      place: 'teahouse',
      since: now,
      until: now + 72 * hour,
      /** 自己的路：茶楼（歇脚打听）→ 布庄（问活计）→ 茶楼。 */
      plan: [
        { place: 'teahouse', stayMin: 40 },
        { place: 'cloth', stayMin: 60, what: '沈姑问过绣庄的活计，人家说再看看' },
        { place: 'teahouse', stayMin: 90 },
      ],
    },
  ]
}

/** 读外客账；头一回（空着）就放第一批进去，之后只读不补。 */
export async function ensureGuests(root: string, now: number): Promise<Guest[]> {
  const rows = await readGuests(root)
  if (rows.length > 0) return rows
  const seeded = seedGuests(now)
  await writeGuests(root, seeded).catch(() => undefined)
  return seeded
}

/** 此刻还在这儿的外客（`since ≤ now < until`；until=0 算一直待到另有交代）。 */
export const activeGuests = (rows: readonly Guest[], now: number): Guest[] =>
  rows.filter(row => row.since <= now && (row.until === 0 || now < row.until))

/**
 * 这一刻外客该在哪儿：从 `since` 起按 `plan` 走；plan 走完就停在最后一站。
 * 没有 plan → `undefined`（待在 `place` 不动）。
 */
export function guestStopAt(guest: Guest, now: number): { readonly place: string; readonly index: number } | undefined {
  if (guest.plan === undefined || guest.plan.length === 0) return undefined
  let elapsed = Math.max(0, (now - guest.since) / 60_000)
  for (let index = 0; index < guest.plan.length; index += 1) {
    const stop = guest.plan[index]
    if (stop === undefined) continue
    if (elapsed < stop.stayMin) return { place: stop.place, index }
    elapsed -= stop.stayMin
  }
  const last = guest.plan[guest.plan.length - 1]
  return last === undefined ? undefined : { place: last.place, index: guest.plan.length - 1 }
}

/** 外客离场之后隔多久再来（再访）。 */
export const GUEST_REVISIT_GAP_MS = 12 * 3_600_000

/** 一次外客的走动：`moved` 换了地方；`left` 走了（并排好下一趟再来）。 */
export interface GuestStep {
  readonly guest: string
  readonly what: 'moved' | 'left'
  readonly place: string
}

/**
 * **让外客自己走动**（第四步 · 陌生人尾巴，2026-12-16）。
 *
 * 原来：外客只有一块 `place`，从头待到 `until`——站着不动。
 * 现在：按 `plan` 在城里走（街 → 布庄 → 渡口），到 `until` 就走（并排好下一趟：
 * `since = until + GUEST_REVISIT_GAP_MS`，`until = since + 原窗口`，回到第一站——**再访**）。
 * 每次走动 / 离场都往 `world/events.jsonl` 记一条 `visit` 事件（`who` 是外客，`what` 是人话）。
 *
 * 只改变化了的那几位（没变不写盘）。
 *
 * @param root - 陪伴型根目录。
 * @param now - 现在。
 * @param labelOf - 地点 id → 人话名字（给事件用；缺省就用 id）。
 * @returns 最新的外客账。
 */
export async function advanceGuests(
  root: string,
  now: number,
  labelOf: (placeId: string) => string = id => id,
): Promise<readonly Guest[]> {
  const rows = await readGuests(root)
  if (rows.length === 0) return rows
  let changed = false
  const next: Guest[] = []
  for (const row of rows) {
    let guest = row
    if (guest.until > 0 && now >= guest.until) {
      /** 到点：走（记一条），并排下一趟再来。 */
      const windowMs = Math.max(0, guest.until - guest.since)
      const nextSince = guest.until + GUEST_REVISIT_GAP_MS
      const firstPlace = guest.plan?.[0]?.place ?? guest.place
      await appendWorldEvent(root, {
        at: now, place: guest.place, who: guest.name, kind: 'visit',
        what: `${guest.name}走了（${guest.errand}）`,
      }).catch(() => false)
      guest = { ...guest, place: firstPlace, since: nextSince, until: nextSince + windowMs }
      changed = true
    } else if (guest.since <= now && (guest.until === 0 || now < guest.until)) {
      const stop = guestStopAt(guest, now)
      if (stop !== undefined && stop.place !== guest.place) {
        /**
         * 到站：这一站有 `what`（外客自己的那件事，例如柳三去布庄交货）就记一条 `deal`；
         * 没有就只记一条 `visit`（"从哪儿走到哪儿"）。
         */
        const stopWhat = guest.plan?.[stop.index]?.what
        await appendWorldEvent(root, stopWhat === undefined
          ? {
              at: now, place: stop.place, who: guest.name, kind: 'visit',
              what: `${guest.name}从${labelOf(guest.place)}走到${labelOf(stop.place)}（${guest.errand}）`,
            }
          : { at: now, place: stop.place, who: guest.name, kind: 'deal', what: stopWhat },
        ).catch(() => false)
        guest = { ...guest, place: stop.place }
        changed = true
      }
    }
    next.push(guest)
  }
  if (changed) await writeGuests(root, next).catch(() => undefined)
  return next
}

/** 此刻在某个地方的外客。 */
export const guestsAt = (rows: readonly Guest[], place: string, now: number): Guest[] =>
  activeGuests(rows, now).filter(row => row.place === place)

/** 外客的档案（给在场名单看：性别、岁数、手艺、称谓 + 他从哪儿来、要办什么）。 */
export const guestMember = (guest: Guest): Member => ({
  name: guest.name,
  gender: guest.gender,
  pronoun: pronounOf(guest.gender),
  called: guest.called ?? '',
  hand: guest.hand,
  age: guest.age,
  guest: { from: guest.from, errand: guest.errand },
})

/**
 * 把还在这儿的外客并进 `presence`（读的时候合，**不写回** presence.json）。
 *
 * 为什么要合：屋里/场子里的"还有谁"全从 presence 读；不合进来，
 * 外客就算站在茶楼里，她也看不到——那等于"存在但不被遇上"。
 */
export function withGuestPresence(
  all: Readonly<Record<string, Presence>>,
  guests: readonly Guest[],
  now: number,
): Record<string, Presence> {
  const out: Record<string, Presence> = { ...all }
  for (const guest of activeGuests(guests, now)) {
    out[guest.name] = {
      place: guest.place,
      since: guest.since,
      why: guest.errand,
      until: guest.until,
      from: '',
    }
  }
  return out
}

/** 一次初识：谁跟哪位外客碰上了。 */
export interface Meeting {
  readonly guest: string
  readonly who: string
  /** 是不是头一回碰见（边是这一下才建起来的）。 */
  readonly first: boolean
}

/**
 * **碰上了就算初识。**
 *
 * 只对"此刻在同一处"的人生效（位置读的是同一个 presence）。
 * 头一回见：
 * - 客观账 `world/edges.json` 建一条 `count: 0` 的边（还没说话，但已照过面）；
 * - 她心里那一份 `life.relations[外客]` 落下"还生"档（`since` = 碰面时刻）。
 * 第二次再碰上什么也不改——**初识只有一次**。
 *
 * @param root - 陪伴型根目录。
 * @param guests - 外客账。
 * @param people - 可能在场的人（传陪伴型的名字与 `owner`；外客自己会跳过）。
 * @param now - 现在。
 * @returns 这一下发生的碰面（含不是头一回的）。
 */
export async function meetGuests(
  root: string,
  guests: readonly Guest[],
  people: readonly string[],
  now: number,
): Promise<readonly Meeting[]> {
  const active = activeGuests(guests, now)
  if (active.length === 0) return []
  const presence = await readPresence(root).catch(() => ({} as Record<string, Presence>))
  const out: Meeting[] = []
  for (const guest of active) {
    for (const raw of people) {
      const who = raw.trim()
      if (who === '' || who === guest.name) continue
      if (presenceOf(presence, who, now).place !== guest.place) continue
      const met = await noteMeet(root, who, guest.name, now).catch(() => undefined)
      if (met === undefined) continue
      out.push({ guest: guest.name, who, first: met.fresh })
      if (!met.fresh || who === 'owner') continue
      const life = await readLife(root, who, now).catch(() => undefined as LifeState | undefined)
      if (life === undefined || life.relations[guest.name] !== undefined) continue
      await writeLife(root, withRelation(life, guest.name, { stage: 'stranger', since: now, evidence: 0 }))
        .catch(() => undefined)
    }
  }
  return out
}
