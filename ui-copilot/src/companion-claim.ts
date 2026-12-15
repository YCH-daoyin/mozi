/**
 * **她说过的事，要能落到账上。**
 *
 * 2026-11-27 00:0x 现场：我问妲己"那你去照一下，告诉我你看见什么"，她答
 *
 * > 照了。比我以为的还要瘦，下巴尖。眉毛挺浓，眼睛在灯下看着是暗的。
 *
 * 而当天的痕迹里只有一个动作——`act_done 从街回来`。她没有走到镜子前过，
 * `world-seen.json` 连文件都没生成。她不但说了，还**写进了日记**：
 * "回来照了一回镜子。镜子里的人瘦，下巴尖，眉浓……"
 *
 * 这不是"她说错了一句"，是**她能用嘴造一件没发生过的物理动作，然后造进记忆仓库**。
 * 记忆仓库是本账，账上不许有假账。
 *
 * ## 为什么不校验"她说的每句话"
 *
 * 那是审查她的表达，等于平台替她开口（基座第一、五条）。
 * 这里只判一件事：**她声称自己做过的、世界上有账可查的动作**。
 * 有账可查的动作极少，一格一格加；没账可查的（心里怎么想、觉得冷、闻见什么），
 * 一个字都不管。
 *
 * ## 加了哪些、为什么只有这条
 *
 * 现在只有一条：**照镜子**。理由不是它最重要，是它有唯一的主人——
 * 照过是有痕迹的（`act lookMirror` 或 `examine 镜`），没照过就是没有。
 * 别的动作（出门、买东西、做饭）虽然也有账，但判"她是不是在声称做过"很容易误伤，
 * 一轮只动一格（基座用法第三条），等这条稳了再说。
 *
 * @module ui-copilot/companion-claim
 */

/** 一条痕（只要 `readTrace` 给的那几个字段）。 */
export interface ClaimTrace {
  readonly at: number
  readonly kind: string
  readonly summary: string
  readonly payload?: unknown
}

/** 一条"能被账判定"的声称。 */
interface Claim {
  /** 这一格叫什么（只给 trace 看，不进提示词）。 */
  readonly id: string
  /** 她这么写，就是在说"我做过"。宁窄不宽——误伤了要她重写一句，代价是她觉得别扭。 */
  readonly pattern: RegExp
  /** 账上有没有。 */
  readonly met: (rows: readonly ClaimTrace[]) => boolean
  /** 账上没有时，说给她听的那句话。**人话，不带一个字平台术语。** */
  readonly hint: string
}

const payloadOf = (row: ClaimTrace): Record<string, unknown> => {
  const raw = row.payload
  if (raw === null || typeof raw !== 'object') return {}
  return raw as Record<string, unknown>
}

/** 她真的走到镜子前过。两条路都算：`act 照镜子`，或者伸手看那面镜。 */
const sawMirror = (rows: readonly ClaimTrace[]): boolean => rows.some(row => {
  const data = payloadOf(row)
  if (row.kind === 'act_done' && data.id === 'lookMirror') return true
  if (row.kind === 'world' && data.probe === 'mirror') return true
  return false
})

/**
 * **今天真吃到嘴里的东西。**
 *
 * 2026-11-27 12:0x：七个人中午醒来，五个写日记说"在街边食摊吃了一碗热汤面"。
 * 可食摊卖的是炊饼（三个钱一个）和不要钱的热汤，**世上没有面**；
 * 而 `world/events.jsonl` 一条 deal 都没有——谁也没买过。
 *
 * 这就是"照镜子"那一类：她说了算。所以加这一格，判据是活干没干：
 * 买过饼、做过饭、舀过水喝——都算；只写了一句话，不算。
 */
const ateSomething = (rows: readonly ClaimTrace[]): boolean => rows.some(row => {
  if (row.kind !== 'act_done') return false
  const id = payloadOf(row).id
  return id === 'buyCake' || id === 'cook' || id === 'drink' || id === 'drinkTea'
})

const CLAIMS: readonly Claim[] = [
  {
    id: 'mirror',
    /**
     * "照了镜子""对镜自照""镜子里那个人""镜前站住"——都算声称照过。
     * 不含"镜子"单独出现（"屋里那面镜子"是描述，不是做了）。
     */
    pattern: /(照|对镜|看)[^。，！？；]{0,4}镜|镜[^。，！？；]{0,4}(照|前|里头|里那个人|里的我)/,
    met: sawMirror,
    hint: '今天你没走到那面镜子前过。',
  },
  {
    id: 'meal',
    /**
     * "吃了一碗面""要了碗热汤""喝了口茶"——碗、份、个在中间，后面跟个能吃的。
     * 太窄了会漏（"我吃过了"不管），太宽了会误伤（"屋里没水喝"、"想喝碗汤"）。
     * 宁可漏：漏了她只是少一句，误伤是她被冤枉。
     */
    pattern: /(吃|喝|要|买|煮|盛|端)[了]?[^。，！？；]{0,6}(碗|份|个|盘|口|壶|杯|盏)[^。，！？；]{0,4}(面|汤|饼|饭|粥|茶|水|酒|点心)/,
    met: ateSomething,
    hint: '今天你还没在哪儿吃到过东西。',
  },
]

/**
 * **"想去照"不是"照了"。**
 *
 * 第一版只看有没有"照镜子"三个字，于是"我想去照镜子，走到一半又回来了"
 * 被判成编造——她明明说了没照。这是假阳性，代价是她被冤枉一次。
 *
 * 意愿与未完成的说法就那么几个，写在紧挨着的那一截里（往前八个字）。
 * 更远的不管：远到那个程度，那句话已经不是这句话的修饰了。
 */
const WILLING = /(想要?|打算|准备|该|得|没|不|差点|本来|若|要是|想到|要不要)/

/** 这一处提到的事，前面是不是挂着"想/没/该"这类字。 */
function isWilling(said: string, index: number): boolean {
  const head = said.slice(Math.max(0, index - 8), index)
  return WILLING.test(head)
}

/** 她是不是真的在说"我做过这件事"（而不是想要、没做、或只是提了一句）。 */
function claimsDone(said: string, pattern: RegExp): boolean {
  const re = new RegExp(pattern.source, 'g')
  for (const hit of said.matchAll(re)) {
    if (!isWilling(said, hit.index ?? 0)) return true
  }
  return false
}

/** 账上缺的声称（空数组 = 她说的都有落点）。 */
export function missingClaims(text: string, rows: readonly ClaimTrace[]): readonly { id: string, hint: string }[] {
  const said = text.trim()
  if (said === '') return []
  return CLAIMS
    .filter(claim => claimsDone(said, claim.pattern) && !claim.met(rows))
    .map(claim => ({ id: claim.id, hint: claim.hint }))
}

/**
 * 落盘前的那一问：**你说的这件事，今天发生过吗。**
 *
 * @param text - 她要记的那句话。
 * @param rows - **同一天**的痕迹（调用方负责按天筛好）。
 * @returns 缺账时的完整说法；不缺就空串。
 */
export function claimGate(text: string, rows: readonly ClaimTrace[]): string {
  const missing = missingClaims(text, rows)
  if (missing.length === 0) return ''
  return `${missing.map(row => row.hint).join('')}那不是写一句就算的事——先动手做了，再写。`
}
