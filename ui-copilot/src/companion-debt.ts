/**
 * **人与人之间的债**（2026-12-16 新的一层：社会还缺什么 → 债）。
 *
 * 现在这世上有的"欠"只是 `purse.debt` —— **欠铺子的**（赊账，米铺的账）。
 * 那是对店的账，不是人对人的：借了谁一文、答应过还什么，没有地方记。
 * 没有这条，"人情"就只是一句客气话，没法兑现、也没法追。
 *
 * 这一层只做**账**：谁借了谁多少、什么时候、还了没有。
 * **平台不替她开口、不催、不判"该不该借"**——借不借、还不还，是她自己的事；
 * 账只在她心里那一本之外，留一条客观的。
 *
 * 界线：
 * - 债不是"欠着店铺的钱"（那个在 `purse.debt`，是赊账）；
 * - 一笔债是一行，不合并、不改写（连本带利的说法由她自己的话去背，平台不替她算利息）；
 * - `repaidAt === 0` = 还没还（**不是** `at === 0`，那是不存在的账）。
 *
 * @module ui-copilot/companion-debt
 */
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { knownBy } from './companion-known.js'

/** 一笔人和人之间的债。 */
export interface DebtRecord {
  readonly id: string
  /** 借出的人。 */
  readonly lender: string
  /** 借的人。 */
  readonly borrower: string
  /** 多少（文；这一层先只记钱）。 */
  readonly amount: number
  /** 什么时候借的。 */
  readonly at: number
  /** 什么时候还清；0 = 还没还。 */
  readonly repaidAt: number
  /** 一句话：借来做什么（她自己的话，可空）。 */
  readonly note?: string
}

/** 债本放在世界目录下（不属于任何一个人）。 */
export const debtsFile = (root: string): string => join(root, 'world', 'debts.json')

const text = (value: unknown): string => (typeof value === 'string' ? value.trim() : '')
const num = (value: unknown): number => (typeof value === 'number' && Number.isFinite(value) ? value : 0)

/** 读债本；坏了、没建过都当空（**不编**）。 */
export async function readDebts(root: string): Promise<DebtRecord[]> {
  try {
    const raw = JSON.parse(await readFile(debtsFile(root), 'utf8')) as unknown
    if (!Array.isArray(raw)) return []
    const out: DebtRecord[] = []
    for (const item of raw) {
      if (item === null || typeof item !== 'object') continue
      const row = item as Record<string, unknown>
      const id = text(row['id'])
      const lender = text(row['lender'])
      const borrower = text(row['borrower'])
      const amount = num(row['amount'])
      const at = num(row['at'])
      if (id === '' || lender === '' || borrower === '' || amount <= 0 || at <= 0) continue
      const note = text(row['note'])
      out.push({
        id, lender, borrower, amount, at,
        repaidAt: num(row['repaidAt']),
        ...(note === '' ? {} : { note }),
      })
    }
    return out
  } catch {
    return []
  }
}

/** 写债本（原子写）。 */
export async function writeDebts(root: string, rows: readonly DebtRecord[]): Promise<void> {
  const file = debtsFile(root)
  await mkdir(dirname(file), { recursive: true })
  const temp = `${file}.${process.pid}.tmp`
  await writeFile(temp, JSON.stringify(rows, null, 2), 'utf8')
  await rename(temp, file)
}

/**
 * 记一笔债（纯函数：给一行旧账 + 一笔新债，还回新账本）。
 *
 * **同一对（借的人 → 借出的人）没还清时再借：并进那一笔**（amount 相加）——
 * 她心里不会把"借了张三 5 文"和"又借了张三 5 文"记成两笔是两回事；
 * 说一声"我又借你 5 文"就够了。还清了再借的算新的一笔。
 *
 * @param rows - 旧账本。
 * @param input - 谁借谁多少、什么时候、做什么。
 * @returns 新账本 + 这一笔（合并时是合并后的那行）。
 */
export function openDebt(
  rows: readonly DebtRecord[],
  input: {
    readonly lender: string
    readonly borrower: string
    readonly amount: number
    readonly at: number
    readonly note?: string
  },
): { readonly rows: DebtRecord[]; readonly debt: DebtRecord } {
  const lender = input.lender.trim()
  const borrower = input.borrower.trim()
  if (lender === '' || borrower === '' || lender === borrower) throw new Error('债的两头得是两个人')
  if (!(input.amount > 0)) throw new Error('借的数目得大于零')
  const open = rows.find(row => row.lender === lender && row.borrower === borrower && row.repaidAt === 0)
  if (open !== undefined) {
    const merged: DebtRecord = {
      ...open,
      amount: open.amount + input.amount,
      ...(input.note === undefined || input.note.trim() === '' ? {} : { note: input.note.trim() }),
    }
    return { rows: rows.map(row => (row.id === open.id ? merged : row)), debt: merged }
  }
  const debt: DebtRecord = {
    id: `${borrower}:owe:${lender}:${input.at}`,
    lender, borrower,
    amount: input.amount,
    at: input.at,
    repaidAt: 0,
    ...(input.note === undefined || input.note.trim() === '' ? {} : { note: input.note.trim() }),
  }
  return { rows: [...rows, debt], debt }
}

/**
 * 把一笔债还清（`repaidAt` 记上时刻；不删行——还过的事也是发生过的事）。
 * @param rows - 账本。
 * @param id - 那笔债的 id。
 * @param at - 什么时候还的。
 * @returns 新账本 + 还的是哪一笔（找不到就是 undefined）。
 */
export function settleDebt(
  rows: readonly DebtRecord[],
  id: string,
  at: number,
): { readonly rows: readonly DebtRecord[]; readonly debt: DebtRecord | undefined } {
  const hit = rows.find(row => row.id === id && row.repaidAt === 0)
  if (hit === undefined) return { rows, debt: undefined }
  const settled: DebtRecord = { ...hit, repaidAt: at }
  return { rows: rows.map(row => (row.id === id ? settled : row)), debt: settled }
}

/** 她欠谁的（`owe`）与谁欠她的（`due`）——都没还清的。 */
export function debtsOf(
  rows: readonly DebtRecord[],
  who: string,
): { readonly owe: readonly DebtRecord[]; readonly due: readonly DebtRecord[] } {
  /** 信息视野闸门（§44.3 P1）：**账上有她**（借出或借入是她）才看得见这一笔。 */
  const mine = rows.filter(row => row.repaidAt === 0 && knownBy({ kind: 'debt', record: row }, who))
  return {
    owe: mine.filter(row => row.borrower === who),
    due: mine.filter(row => row.lender === who),
  }
}

/**
 * 债 → 给她看的一段话。
 *
 * **只说账，不催、不评**："你欠谁 X 文（借于…，做什么）"——还不还、什么时候还，是她自己的事。
 * 没有就空串（不占位、不写"暂无"）。
 */
export function debtPrompt(rows: readonly DebtRecord[], who: string, now: number): string {
  const { owe, due } = debtsOf(rows, who)
  if (owe.length === 0 && due.length === 0) return ''
  const ago = (at: number): string => {
    const hours = Math.max(0, Math.round((now - at) / 3_600_000))
    return hours < 1 ? '刚才' : hours < 24 ? `${hours} 个钟头前` : `${Math.round(hours / 24)} 天前`
  }
  /** 老板在账上用 `owner` 记；说给她听的时候是「他」（跟别处一致）。 */
  const label = (who: string): string => (who === 'owner' ? '他' : who)
  const line = (row: DebtRecord, other: string): string => {
    const why = row.note === undefined || row.note === '' ? '' : ` · ${row.note}`
    return `- ${label(other)} ${row.amount} 文（${ago(row.at)}借的${why}）`
  }
  const lines: string[] = ['【欠着的】']
  if (owe.length > 0) {
    lines.push('你欠着：')
    for (const row of owe) lines.push(line(row, row.lender))
  }
  if (due.length > 0) {
    lines.push('欠着你的：')
    for (const row of due) lines.push(line(row, row.borrower))
  }
  return lines.join('\n')
}

/**
 * 债 → 反思素材的一段（2026-12-16，P4 · 账 → 反思）。
 *
 * 与 `debtPrompt` 同一套说法：只说账、不催不评，owner 写成「他」；
 * 只取她自己的账（`debtsOf`）；没有欠账就是空串（不占位）。
 * 「该不该还 / 先还谁」是她自己写的事——平台不写。
 */
export function debtMaterial(rows: readonly DebtRecord[], who: string, now: number): string {
  const text = debtPrompt(rows, who, now)
  return text === '' ? '' : `**账**：\n${text}`
}
