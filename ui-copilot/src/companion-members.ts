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

import { loadPack } from './companion-pack.js'
import { packDirOf } from './companion-selfimage.js'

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
  const head = facts.length === 0 ? `- ${row.member.name}` : `- ${row.member.name}（${facts.join('，')}）`
  const ways: string[] = []
  /** **当面**和**留话**分开说：一个是在场说的，一个是隔着日子递过去的。 */
  if (row.talks > 0) ways.push(`当面说过 ${String(row.talks)} 回`)
  if (row.letters > 0) ways.push(`通过 ${String(row.letters)} 封信`)
  if (ways.length === 0) ways.push(`来往过 ${String(row.count)} 回`)
  const who = row.lastFrom === self ? '你' : (row.member.pronoun === '' ? '对方' : row.member.pronoun)
  const called = row.member.called === '' ? '' : `，旁人叫她「${row.member.called}」`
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
