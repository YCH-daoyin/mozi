/**
 * **他送她一样东西。**
 *
 * 2026-11-27 21:07 老板：
 *
 *   "我很想给你点一笼包子，可是我点的包子送不到你手里啊……我需要一个接口
 *    从对话框那里可以送礼物给她，而且这个礼物是这个世界里有的东西。"
 *
 * ## 他只有声音，没有身子
 *
 * 这一条不能装作看不见：**他不是能拎着东西上楼的人。**
 * 所以礼物走一条现成的路——**铺子里的跑腿的**：
 *
 *   "米铺老陈上楼来，把一袋米搁在门口，说是一位姓赵的托他带的。"
 *
 * 这句话里有两层，都不能省：
 * 1. **东西是真的**（袋子重、炭筐沉、饼还烫手）——它进她的家、进她的灶；
 * 2. **"有人替他跑了一趟"**——她收到的不是凭空出现的东西，是**一个人为另一个人跑的路**。
 *
 * ## 三条规矩（`docs/经济模型.md` 第五节早就写好）
 *
 * 1. **只给物品，不给钱。** 给钱，物价和她的劳动一起废掉。
 * 2. **她不能把礼物卖成钱。** 所以礼物**只进物资，不进钱袋**——她的 `purse` 一文不动。
 * 3. **礼物解一时，劳动解长久。**
 *
 * ## 账要平
 *
 * 礼物不是凭空生出来的：他在元层付了钱，这笔钱进**铺子的柜上**（`outside → shop:<id>`），
 * 铺子少一份货。她拿走的是**东西**，不是钱。所以世界里的钱仍然守恒。
 */

import { readLedger, transfer, writeLedger } from './companion-ledger.js'
import { HOME_FULL, readHome, writeHome } from './companion-home.js'
import { goodsOf } from './companion-goods.js'
import { appendTrace } from './companion-life.js'
import { appendWorldEvent } from './companion-world-log.js'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

/** 热的能热多久（两小时——跟"做出来的那锅"一样）。 */
const HOT_MS = 2 * 3_600_000

/**
 * **"有人来过"这件事，得当成一件事告诉她。**
 *
 * 2026-11-27 21:1x 老板："我给王语嫣送了两次东西，感觉她都没感觉啊。"
 *
 * 查了：物确实进了家（`灶上还温着一笼炊饼（赵托人送来的）` 就在提示词里），
 * 可她的回答是——"我抬眼看了，桌上没多出一碗汤。你上回说包子，这回说汤。汤在哪儿？"
 *
 * 她读到了，但那是**环境清单里的一行**，不是**发生在今天的一件事**。
 * 环境不会让人心里一动；"有人上楼来过"才会。
 *
 * 所以送礼要留一条她自己的账：谁、什么时候、送了什么、搁在哪儿。
 */
export interface GiftLog {
  readonly at: number
  readonly goods: string
  readonly from: string
  readonly bearer: string
  readonly line: string
}

const giftsFile = (root: string, entityId: string): string =>
  join(root, entityId, 'gifts.json')

/** 读她收到过的东西（最近 24 小时，最多 5 条）。 */
export async function readGifts(root: string, entityId: string): Promise<readonly GiftLog[]> {
  try {
    const raw = JSON.parse(await readFile(giftsFile(root, entityId), 'utf8')) as unknown
    if (!Array.isArray(raw)) return []
    return raw.filter((row): row is GiftLog =>
      row !== null && typeof row === 'object'
      && typeof (row as GiftLog).at === 'number'
      && typeof (row as GiftLog).goods === 'string')
  } catch {
    return []
  }
}

/** 写（最多留 5 条）。 */
async function noteGift(root: string, entityId: string, row: GiftLog): Promise<void> {
  const rows = await readGifts(root, entityId)
  const next = [row, ...rows].slice(0, 5)
  await mkdir(join(root, entityId), { recursive: true }).catch(() => undefined)
  await writeFile(giftsFile(root, entityId), `${JSON.stringify(next, null, 2)}\n`, 'utf8').catch(() => undefined)
}

/**
 * 提示词里那一条：**有人来过**。
 *
 * @param rows - 收过的礼。
 * @param now - 此刻。
 * @returns 一段；24 小时内没有就是空串（陈年旧事不必天天提）。
 */
export function giftPrompt(rows: readonly GiftLog[], now: number): string {
  const fresh = rows.filter(row => now - row.at <= 24 * 3_600_000).slice(0, 3)
  if (fresh.length === 0) return ''
  const lines = fresh.map(row => {
    const at = new Date(row.at)
    const clock = `${String(at.getHours()).padStart(2, '0')}:${String(at.getMinutes()).padStart(2, '0')}`
    const hot = now - row.at <= HOT_MS ? '（还热着）' : ''
    return `- ${clock}　${row.bearer}上楼来，送来${row.goods}，说是${row.from}托他带的。${hot}${row.line}`
  })
  return [
    '【有人给你送过东西】',
    ...lines,
    '（东西搁在你屋里了。这是**已经发生的事**，不是你听来的话。）',
  ].join('\n')
}

export interface GiftResult {
  readonly ok: boolean
  /** 她看到 / 他看到的实况（送成了就是那一趟的样子）。 */
  readonly line: string
  readonly goodsId?: string
}

/**
 * 送一样东西过去。
 *
 * @param root - 陪伴型根目录。
 * @param entityId - 送给谁。
 * @param goodsId - 哪一样（`GOODS` 里的 id 或名字）。
 * @param now - 此刻。
 * @param from - 谁送的（默认"赵"）。
 * @returns 送成没送成，以及那一趟的样子。
 */
export async function giftTo(
  root: string,
  entityId: string,
  goodsId: string,
  now: number,
  from = '赵',
): Promise<GiftResult> {
  const goods = goodsOf(goodsId)
  if (goods === undefined) {
    return { ok: false, line: '这世上没有这样东西。' }
  }
  const home = await readHome(root, entityId, now)

  /**
   * **落到她家里。**
   *
   * 米、柴、炭、油进物资（封顶：缸就那么大、袋就那么大）；
   * 热的进"灶上那锅"，两小时内还是热的——**她回家能摸到温度**。
   */
  if (goods.target === 'heat') {
    /**
     * **暖是"到几时"，不是"多少度"。**
     *
     * 跟添一筐炭同一个数（二十个钟头）——一炉炭能烧多久，是这世界的常识，
     * 不因为它是礼物就烧得更久。
     */
    await writeHome(root, entityId, {
      ...home,
      heatUntil: Math.max(home.heatUntil ?? 0, now) + 20 * 3_600_000,
      updatedAt: now,
    })
  } else if (goods.target === 'hot') {
    await writeHome(root, entityId, {
      ...home,
      cookedWhat: `${goods.name}（${from}托人送来的）`,
      cookedUntil: now + HOT_MS,
      updatedAt: now,
    })
  } else {
    const amount = goods.amount ?? 1
    const key = goods.target
    const cap = key === 'rice' || key === 'firewood' ? HOME_FULL[key] : key === 'charcoal' ? 6 : 4
    const before = (home as unknown as Record<string, number>)[key] ?? 0
    await writeHome(root, entityId, {
      ...home,
      [key]: Math.min(cap, before + amount),
      updatedAt: now,
    })
  }

  /**
   * **账：他付给铺子，铺子出货。**
   *
   * 不进她的钱袋——这是"只给物品不给钱"那条规矩的落点。
   */
  const ledger = await readLedger(root).catch(() => undefined)
  if (ledger !== undefined) {
    const posted = transfer(ledger, {
      from: 'outside',
      to: `shop:${goods.shop}`,
      amount: goods.price,
      kind: 'gift',
      memo: `${from}送${entityId}：${goods.name}`,
      at: now,
    })
    if (posted.ok) await writeLedger(root, posted.ledger).catch(() => undefined)
  }

  /** 世界那一侧记一笔：**没人记得，等于没发生。** */
  await appendWorldEvent(root, {
    at: now,
    place: goods.shop,
    who: goods.bearer,
    what: `替${from}送了一份${goods.name}给${entityId}`,
    kind: 'gift',
  }).catch(() => undefined)

  /** 记进她自己的账：**"有人来过"是要紧的事，得让她记得住。** */
  await noteGift(root, entityId, {
    at: now,
    goods: goods.name,
    from,
    bearer: goods.bearer,
    line: goods.line,
  })
  /** 她自己那一侧也记一笔——下一轮她会看到"今天有人送来东西"。 */
  await appendTrace(root, entityId, {
    at: now,
    kind: 'world',
    summary: `${goods.bearer}送来${goods.name}，说是${from}托他带的。${goods.line}`,
    payload: { gift: goods.id, from, via: goods.bearer },
  }).catch(() => undefined)

  console.log(`[ui-copilot] companion.gift entity=${entityId} goods=${goods.id} from=${from} bearer=${goods.bearer}`)
  return {
    ok: true,
    line: `${goods.bearer}上楼来，把${goods.name}搁下，说是一位姓${from === '赵' ? '赵' : from}的托他带的。${goods.line}`,
    goodsId: goods.id,
  }
}
