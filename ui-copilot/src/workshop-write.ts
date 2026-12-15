/**
 * 鲁班里间的**写手**（P2 / P2.5，2026-12-15 15:44）。
 *
 * 三条硬约束（定格的 P2.5）：
 * 1. 先写**暂存目录**（`~/.dsh/ui-copilot/workshop/staging/<txId>/`），不直接动正式目录；
 * 2. 提交只允许进 **`~/.dsh/ui-copilot/skills/<name>/`**（手艺库，见设计文档第六节）；
 *    提交前若有旧版先备份到 `workshop/backup/<txId>/`，失败/反悔可回滚；
 * 3. 每次暂存/提交/回滚都记审计（`workshop/tx.ndjson`）——谁、什么路径、多大、结果。
 *
 * 不碰源码（src）、不碰基座、不碰伴随数据；要改源码仍走人/学徒以外的正式提交。
 */
import { cp, mkdir, readFile, rm, stat, writeFile, appendFile, readdir } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'

function baseDir(): string {
  return join(process.env.HOME ?? '/root', '.dsh', 'ui-copilot', 'workshop')
}
export const stagingRoot = (): string => join(baseDir(), 'staging')
export const backupRoot = (): string => join(baseDir(), 'backup')
export const skillsRoot = (): string => join(process.env.HOME ?? '/root', '.dsh', 'ui-copilot', 'skills')
const txLog = (): string => join(baseDir(), 'tx.ndjson')

export interface TxRecord {
  readonly at: number
  readonly txId: string
  readonly action: 'stage' | 'commit' | 'rollback'
  readonly path?: string
  readonly target?: string
  readonly ok: boolean
  readonly detail?: string
}

async function noteTx(row: TxRecord): Promise<void> {
  await mkdir(baseDir(), { recursive: true })
  await appendFile(txLog(), JSON.stringify(row) + '\n', 'utf8')
}

export async function readTxLog(): Promise<TxRecord[]> {
  try {
    const raw = await readFile(txLog(), 'utf8')
    return raw.split('\n').filter(Boolean).map(line => { try { return JSON.parse(line) as TxRecord } catch { return null } })
      .filter((row): row is TxRecord => row !== null && typeof row.txId === 'string')
  } catch { return [] }
}

function safeRel(path: string): string {
  const clean = path.replace(/\\/g, '/').replace(/^\/+/, '')
  if (clean === '' || clean.includes('..') || clean.startsWith('~')) throw new Error(`路径不合法：${path}`)
  return clean
}

/** 暂存：把一段内容写进这次事务的暂存目录。返回 txId。 */
export async function stageWrite(txId: string, path: string, content: string): Promise<{ txId: string; path: string; bytes: number }> {
  const clean = safeRel(path)
  if (!/^[a-zA-Z0-9_\u4e00-\u9fa5./-]+$/.test(clean)) throw new Error(`路径里有不允许的字符：${path}`)
  const dir = join(stagingRoot(), txId)
  const file = resolve(dir, clean)
  if (!file.startsWith(resolve(dir) + '/')) throw new Error('路径越出暂存目录')
  await mkdir(dirname(file), { recursive: true })
  await writeFile(file, content, 'utf8')
  await noteTx({ at: Date.now(), txId, action: 'stage', path: clean, ok: true, detail: `${Buffer.byteLength(content, 'utf8')} bytes` })
  return { txId, path: clean, bytes: Buffer.byteLength(content, 'utf8') }
}

/** 提交：把暂存目录里的所有文件放进手艺库 `skills/<name>/`；旧版先备份。 */
export async function commitTx(txId: string, name: string): Promise<{ ok: boolean; target: string; files: string[]; backup?: string }> {
  const cleanName = safeRel(name).replace(/\//g, '_')
  if (!/^[a-zA-Z0-9_\u4e00-\u9fa5.-]+$/.test(cleanName) || cleanName === '.' || cleanName === '..') throw new Error(`手艺名不合法：${name}`)
  const stage = join(stagingRoot(), txId)
  const files: string[] = []
  const walk = async (dir: string, pad: string): Promise<void> => {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      if (entry.isDirectory()) await walk(join(dir, entry.name), pad + entry.name + '/')
      else files.push(pad + entry.name)
    }
  }
  await walk(stage, '')
  if (files.length === 0) throw new Error(`暂存里没有东西（txId=${txId}）`)
  const target = join(skillsRoot(), cleanName)
  let backup: string | undefined
  if ((await stat(target).catch(() => undefined))?.isDirectory() === true) {
    backup = join(backupRoot(), `${txId}-${cleanName}`)
    await mkdir(dirname(backup), { recursive: true })
    await rm(backup, { recursive: true, force: true })
    await cp(target, backup, { recursive: true })
  }
  await mkdir(dirname(target), { recursive: true })
  await rm(target, { recursive: true, force: true })
  await cp(stage, target, { recursive: true })
  await rm(stage, { recursive: true, force: true })
  await noteTx({ at: Date.now(), txId, action: 'commit', path: cleanName, target, ok: true, ...backup === undefined ? {} : { detail: `backup=${backup}` } })
  return { ok: true, target, files, ...backup === undefined ? {} : { backup } }
}

/** 回滚：删暂存；若已提交且有备份，把旧版还原回去。 */
export async function rollbackTx(txId: string): Promise<{ ok: boolean; detail: string }> {
  const stage = join(stagingRoot(), txId)
  await rm(stage, { recursive: true, force: true })
  let restored = ''
  try {
    const entries = await readdir(backupRoot())
    for (const entry of entries) {
      if (!entry.startsWith(`${txId}-`)) continue
      const name = entry.slice(txId.length + 1)
      const backup = join(backupRoot(), entry)
      const target = join(skillsRoot(), name)
      await rm(target, { recursive: true, force: true })
      await cp(backup, target, { recursive: true })
      restored = target
    }
  } catch { /* 没有备份目录：说明没提交过 */ }
  await noteTx({ at: Date.now(), txId, action: 'rollback', ok: true, detail: restored === '' ? 'staging removed' : `restored ${restored}` })
  return { ok: true, detail: restored === '' ? 'staging removed' : `restored ${restored}` }
}
