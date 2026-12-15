/**
 * **引用索引：谁在第几节第几段出现过。**
 *
 * 2026-12-03，调研三条线得出同一个结论：
 * 影视工业的"变更影响分析"，技术内核只有一个——**元素级 breakdown + 反向索引**。
 * 每个道具、每个角色、每条设定，在每一场的位置都被标出；改一处，靠它反查全部引用点。
 *
 * 而所有写作软件在这件事上都是零：Scrivener 的全局替换没有影响面预览，
 * World Anvil 改了名字链接不断、但正文里的描写不会跟着变。
 *
 * 这个模块补的就是这一格。它**不做语义判断**，只做字符串匹配——
 * 0 token、可解释、能指回"第几节第几段第几个字"。语义层面的矛盾留给检查器。
 *
 * 三条设计取舍：
 * 1. **随入库自动重建**（`syncChapter` 里调）。作者改完正文不必记得再跑一次索引，
 *    否则"索引过期"会变成新的假数据来源。
 * 2. **只认真名与别名**。别名来自 `thing_alias` 表；没有别名就只认本名。
 *    宁少不错——把"小二"当成实体名会污染索引。
 * 3. **位置精确到字符**（start/end），这样"改这一处"能定位到具体几个字。
 *
 * @module ui-copilot/writing-mention
 */

import type { PgChannel } from './writing-store.js'

/** 建表（幂等）。与 `chapter_meta` 一样，手工 DDL 之外留一份可重放的语句。 */
export const MENTION_DDL = `
create table if not exists thing_alias (
  novel_id text not null,
  entity   text not null,
  alias    text not null,
  primary key (novel_id, entity, alias)
);
create table if not exists mention (
  novel_id text not null,
  entity   text not null,
  chapter  integer not null,
  seq      integer not null,
  alias    text not null,
  start_at integer not null,
  end_at   integer not null,
  primary key (novel_id, entity, chapter, seq, alias, start_at)
);
create index if not exists mention_by_entity on mention (novel_id, entity, chapter);
create index if not exists mention_by_chapter on mention (novel_id, chapter, seq);
`

/**
 * 从库里取这个作品的"实体名单"。
 *
 * 三处来源，去重后合并：
 * - `setting.subject`：作者定过属性的人/物/地
 * - `person.role`：写进人物表的人
 * - `workshop` 的 subject：她记过的人、地、物、打算（不限 kind——
 *   器物也该被索引，"算盘"就是个词，它不因为是 prop 就不该被查）
 *
 * 排掉明显不是实体的（"第一章""全书结构""开篇"这类），
 * 也排掉过短的（一个字的名字匹配起来噪音太大）。
 */
async function entitiesOf(pg: PgChannel, novel: string): Promise<string[]> {
  /**
   * **先看 `entity` 表**（2026-12-03 事实层升级后）。
   * 它是正名 + 别名的唯一权威；没有它时才退回 setting/person/workshop 拼凑。
   */
  const explicit = await pg.query(
    'select name from entity where novel_id = $1', [novel])
  if (explicit.length > 0) {
    return [...explicit].map(row => String(row.name ?? '')).filter(name => name !== '')
  }
  const rows = await pg.query(
    `select subject as name from setting where novel_id = $1
     union
     select role as name from person where status = 'active'
     union
     select subject as name from workshop where novel_id = $1`, [novel])
  const out = new Set<string>()
  for (const row of rows) {
    const name = String(row.name ?? '').trim()
    if (name.length < 2 || name.length > 12) continue
    if (/^(第.章|第.节|全书|开篇|主角|众人|店里|酒肆众人)/.test(name)) continue
    out.add(name)
  }
  return [...out]
}

/** 这个名字有没有被登记成实体（setting / person / workshop 里出现过）。 */
export async function isEntityKnown(pg: PgChannel, novel: string, entity: string): Promise<boolean> {
  const list = await entitiesOf(pg, novel)
  return list.includes(entity)
}

/** 实体名 + 它的别名，一起当匹配词。 */
async function aliasesOf(pg: PgChannel, novel: string): Promise<Map<string, string[]>> {
  const map = new Map<string, string[]>()
  for (const name of await entitiesOf(pg, novel)) map.set(name, [name])
  /** `entity.aliases` 是逗号分隔的字符串；它和 `thing_alias` 一起构成匹配词。 */
  const rows0 = await pg.query('select name, aliases from entity where novel_id = $1', [novel])
  for (const row of rows0) {
    const name = String(row.name ?? '').trim()
    for (const one of String(row.aliases ?? '').split(/[,，]/)) {
      const alias = one.trim()
      if (alias === '' || name === '') continue
      const list = map.get(name)
      if (list === undefined) map.set(name, [alias])
      else if (!list.includes(alias)) list.push(alias)
    }
  }
  const rows = await pg.query(
    'select entity, alias from thing_alias where novel_id = $1', [novel])
  for (const row of rows) {
    const entity = String(row.entity ?? '').trim()
    const alias = String(row.alias ?? '').trim()
    if (entity === '' || alias === '') continue
    const list = map.get(entity)
    if (list === undefined) map.set(entity, [alias])
    else if (!list.includes(alias)) list.push(alias)
  }
  return map
}

/**
 * 重建某一节的引用索引。
 *
 * **先删后插**，与 `paragraph` 的入库同一节奏：这一节以这次为准，
 * 不保留上一版的位置（位置一变，旧索引就是错的）。
 */
export async function indexMentions(pg: PgChannel, novel: string, chapter: number): Promise<number> {
  await pg.query('delete from mention where novel_id = $1 and chapter = $2', [novel, chapter])
  const paras = await pg.query(
    'select seq, text from paragraph where novel_id = $1 and chapter = $2 order by seq', [novel, chapter])
  if (paras.length === 0) return 0

  const words = await aliasesOf(pg, novel)
  if (words.size === 0) return 0

  let wrote = 0
  for (const row of paras) {
    const seq = Number(row.seq)
    const text = String(row.text ?? '')
    for (const [entity, list] of words) {
      for (const alias of list) {
        if (alias === '') continue
        let at = text.indexOf(alias)
        while (at >= 0) {
          await pg.query(
            `insert into mention (novel_id, entity, chapter, seq, alias, start_at, end_at)
             values ($1,$2,$3,$4,$5,$6,$7)
             on conflict do nothing`,
            [novel, entity, chapter, seq, alias, at, at + alias.length])
          wrote += 1
          at = text.indexOf(alias, at + alias.length)
        }
      }
    }
  }
  return wrote
}

export interface MentionHit {
  readonly chapter: number
  readonly seq: number
  readonly alias: string
  readonly text: string
  /**
   * **同一段里这个实体被提到了几次**（缺省 1）。
   *
   * 索引按 `(entity, chapter, seq, alias, start_at)` 存，一段里"小铃"和"铃"
   * 都命中时会各存一行——**那是两个写法，不是两次提到**。
   * `mentionsOf` 按段合并，这一格记真实次数。
   */
  readonly hits?: number
}

/**
 * 查一个实体出现过哪些地方——**这就是"改一处，看影响面"**。
 *
 * 返回的 `text` 是整段，因为只给位置作者还得再翻一遍；
 * 但截到 80 字，免得一个实体出现两百次时把上下文撑爆。
 */
export async function mentionsOf(pg: PgChannel, novel: string, entity: string): Promise<MentionHit[]> {
  const rows = await pg.query(
    `select m.chapter, m.seq, m.alias, p.text
       from mention m
       join paragraph p
         on p.novel_id = m.novel_id and p.chapter = m.chapter and p.seq = m.seq
      where m.novel_id = $1 and m.entity = $2
      order by m.chapter, m.seq`, [novel, entity])
  const hits: MentionHit[] = []
  for (const row of rows) {
    const text = String(row.text ?? '')
    const chapter = Number(row.chapter)
    const seq = Number(row.seq)
    const alias = String(row.alias ?? '')
    /**
     * **同一段只算一处，写法合起来记。**
     *
     * 踩过（2026-12-05，她自己发现的）：查「铃」返回 7 处，
     * 可段 32 和段 104 各被记了两遍——同一句话里"小铃"和"铃"两个写法都命中，
     * 索引就各存一行（主键里带 alias）。
     *
     * 她当时说：「实际只有 5 段。这不影响判断，但数目会虚高。
     * 往后我要是拿它数'这件东西被提过几次'，就会被这个虚数带跑。」
     *
     * 所以按 `(chapter, seq)` 合并：alias 变成"小铃/铃"，`hits` 记这一段提到几次。
     * **下面查不出"7 处里有 5 段"这种数，她会当真。**
     */
    const prev = hits.find(hit => hit.chapter === chapter && hit.seq === seq)
    if (prev !== undefined) {
      const merged = prev.alias.split('/')
      if (!merged.includes(alias)) merged.push(alias)
      hits[hits.indexOf(prev)] = {
        ...prev,
        alias: merged.join('/'),
        hits: (prev.hits ?? 1) + 1,
      }
      continue
    }
    hits.push({
      chapter,
      seq,
      alias,
      hits: 1,
      text: text.length > 80 ? `${text.slice(0, 80)}…` : text,
    })
  }
  return hits
}
