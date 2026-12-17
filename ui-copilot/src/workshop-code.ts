/**
 * 鲁班的**源码施工手**（2026-12-15 16:40）：让她真的能像"我"一样改代码、跑测试
 * （老板：「鲁班的目标是让她具有你的能力，不是给你设计一个 reviewer」）。
 *
 * 边界：
 * - 只许改 `ui-copilot/src`、`ui-copilot/test`、`ui-copilot/docs`（白名单根；不碰基座/数据）；
 * - 改前把原文件备份到 `workshop/backup/src/<ts>/<相对路径>`；审计写 `workshop/tx.ndjson`；
 * - 只跑白名单命令（build / test [文件] / bench），不给任意 shell。
 *
 * —— 2026-12-17（老板选 A：给鲁班一双能伸进 DSH 的手）：再加两个根——
 * `DSH/packages/self` 与 `DSH/packages/context/self-context`（老单 order-mwqxad7m-co3x 的三包），
 * 并且**允许新建文件**（`oldText === ''` → 建文件，已存在就拒）；别的一律不许（DSH 别的包、core 不在白名单）。
 * 只跑白名单命令（build / test [文件] / client / bench / **dsh-test [路径]**），不给任意 shell。
 * DSH 只看 `DSH_ROOT` 环境变量、或当前目录就是工作树（有 `packages/` + `pnpm-workspace.yaml`）——两者都没有就拒，不猜路径。
 */
import { existsSync } from 'node:fs'
import { cp, mkdir, readFile, writeFile } from 'node:fs/promises'
import { appendFile } from 'node:fs/promises'
import { spawnSync } from 'node:child_process'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

function pluginDir(): string {
  return resolve(dirname(fileURLToPath(import.meta.url)), '..')
}
export function codeRoots(): string[] {
  const p = pluginDir()
  return [join(p, 'src'), join(p, 'test'), join(p, 'docs')]
}
function workshopDir(): string {
  return join(process.env.HOME ?? '/root', '.dsh', 'ui-copilot', 'workshop')
}

/** 记一笔施工账（`workshop/tx.ndjson`）；目录不在就先建——新建文件那条路以前没有 backup 的 mkdir 顺带。 */
async function noteTx(row: Record<string, unknown>): Promise<void> {
  const file = join(workshopDir(), 'tx.ndjson')
  await mkdir(dirname(file), { recursive: true })
  await appendFile(file, JSON.stringify(row) + '\n', 'utf8')
}

/**
 * **DSH 工作树在哪**（2026-12-17 给鲁班接的手用）。
 *
 * 只认两处：`DSH_ROOT` 环境变量、或当前工作目录本身（服务从工作树根起：`node apps/cli/lib/bin.js`）。
 * 判定就是「有 `pnpm-workspace.yaml` 且有 `packages/`」——找不到就返回 `undefined`，**不猜路径**。
 */
export function dshRoot(): string | undefined {
  for (const cand of [process.env['DSH_ROOT'] ?? '', process.cwd()]) {
    if (cand === '') continue
    const abs = resolve(cand)
    if (existsSync(join(abs, 'pnpm-workspace.yaml')) && existsSync(join(abs, 'packages'))) return abs
  }
  return undefined
}

/** DSH 里只许他动的根：第一刀三包所在（`packages/self` 含 self + tool-self，`packages/context/self-context`）。 */
export function dshWriteRoots(): string[] {
  const root = dshRoot()
  if (root === undefined) return []
  return [join(root, 'packages', 'self'), join(root, 'packages', 'context', 'self-context')]
}

/** 写手能落到的全部根（ui-copilot 的 + DSH 那两个）。 */
export function writeRoots(): string[] {
  return [...codeRoots(), ...dshWriteRoots()]
}

/** 显示路径：ui-copilot 里的按插件根算相对；DSH 的写成 `dsh:packages/...`（备份也跟着它分目录）。 */
function shownPath(abs: string): string {
  if (resolveAllowed(codeRoots(), abs) !== undefined) return relative(pluginDir(), abs)
  const root = dshRoot()
  if (root !== undefined) {
    const rel = relative(root, abs)
    if (!rel.startsWith('..')) return `dsh:${rel}`
  }
  return relative(pluginDir(), abs)
}

function resolveAllowed(roots: readonly string[], target: string): string | undefined {
  const clean = target.replace(/^\.\//, '')
  const under = (abs: string): boolean => roots.some(root => abs === resolve(root) || abs.startsWith(resolve(root) + '/'))
  /**
   * 相对插件根的写法（src/xxx.ts）与相对根的写法（xxx.ts）都认；结果必须落在白名单根里。
   * **2026-12-17**：加了 DSH 根之后，要先按「相对插件根 → 相对 DSH 根 → 相对各根」的次序试：
   * 以前直接对每个 root 试，`packages/self/...` 会被拼成 `ui-copilot/src/packages/self/...`
   * （前缀一根，也"在白名单里"）——就先撞上了错的根。
   */
  /**
   * `packages/...` 只认 DSH 根那一条——不许被"相对每个白名单根拼一遍"拼成
   * `ui-copilot/src/packages/...`（那儿也在 src 根里，会悄悄落进插件源码目录）。
   */
  if (clean.startsWith('packages/')) {
    const root = dshRoot()
    if (root === undefined) return undefined
    const abs = resolve(root, clean)
    return under(abs) ? abs : undefined
  }
  const bases = [pluginDir(), ...(dshRoot() === undefined ? [] : [dshRoot() as string]), ...roots]
  for (const base of bases) {
    const abs = resolve(base, clean)
    if (under(abs)) return abs
  }
  return undefined
}

/** 改一处源码/文档/测试/DSH 包源码：oldText 必须唯一匹配。返回改动摘要。 */
export async function patchSource(path: string, oldText: string, newText: string): Promise<{ ok: boolean; path: string; backup?: string; changed: number }> {
  const roots = writeRoots()
  const abs = resolveAllowed(roots, path) ?? (path.replace(/^\.\//, '').startsWith('packages/') ? undefined : resolveAllowed(roots, join('..', path)))
  if (abs === undefined) throw new Error(`只能改 ui-copilot 的 src/test/docs，或 DSH 的 packages/self、packages/context/self-context：${path}`)
  const shown = shownPath(abs)
  const inBackup = shown.replace(/^dsh:/, '')
  /**
   * 新建文件（2026-12-17）：`oldText === ''` → 建文件（父目录自动建）；已存在就拒。
   * 免得"新建"变成整文件覆盖；新建的没东西备份，只记一笔账。
   */
  if (oldText === '') {
    if (existsSync(abs)) throw new Error(`文件已经存在，不能当新文件建：${path}（要改它就用 oldText）`)
    await mkdir(dirname(abs), { recursive: true })
    await writeFile(abs, newText, 'utf8')
    await noteTx({ at: Date.now(), txId: 'code', action: 'create', path: shown, ok: true, detail: 'new-file' })
    return { ok: true, path: shown, changed: 1 }
  }
  const before = await readFile(abs, 'utf8')
  const count = before.split(oldText).length - 1
  if (count === 0) throw new Error('没找到要替换的那段文本（oldText 不匹配）')
  if (count > 1) throw new Error(`要替换的那段出现 ${count} 次，不唯一——多写点上下文`)
  const backup = join(workshopDir(), 'backup', 'src', `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, inBackup)
  await mkdir(dirname(backup), { recursive: true })
  await cp(abs, backup)
  await writeFile(abs, before.replace(oldText, newText), 'utf8')
  await noteTx({ at: Date.now(), txId: 'code', action: 'patch', path: shown, ok: true, detail: `backup=${backup}` })
  return { ok: true, path: shown, backup, changed: 1 }
}

/** 白名单命令：build / test [file] / client / bench / dsh-test [路径] / dsh-check [包目录]。 */
export function runAllowed(kind: string, arg?: string): { ok: boolean; code: number; out: string } {
  let cwd = pluginDir()
  let timeout = 120_000
  const env = { ...process.env, PATH: `${process.env.HOME ?? ''}/.nvm/versions/node/v24.24.0/bin:${process.env.PATH ?? ''}` }
  let cmd = ''
  let args: string[] = []
  if (kind === 'build') { cmd = 'npm'; args = ['run', 'build'] }
  else if (kind === 'bench') { cmd = 'npm'; args = ['run', 'bench:workshop'] }
  else if (kind === 'client') { cmd = 'npm'; args = ['run', 'build:client'] }
  else if (kind === 'test') {
    if (arg === undefined || arg === '') { cmd = 'bash'; args = ['-c', 'node --test test/*.test.mjs'] }
    else {
      let clean = arg.replace(/^test\//, '').replace(/[^a-zA-Z0-9._-]/g, '')
      if (!clean.endsWith('.test.mjs')) clean = clean.replace(/\.mjs$/, '') + '.test.mjs'
      if (!/^[a-zA-Z0-9._-]+\.test\.mjs$/.test(clean)) throw new Error('test 文件名不合法（只允许 test/xxx.test.mjs）')
      cmd = 'node'; args = ['--test', `test/${clean}`]
    }
  } else if (kind === 'dsh-check') {
    /**
     * DSH 单包类型检查（2026-12-17 补）：`arg` 写包目录（packages/self/self、
     * packages/self/tool-self、packages/context/self-context 之一），
     * 跑 `npx tsc -p <包>/tsconfig.json --noEmit`。为什么补：鲁班交的 21 条 vitest 全绿，
     * 但 `tsc --noEmit` 报 7 个类型错——跑测试不等于过类型。
     */
    const root = dshRoot()
    if (root === undefined) throw new Error('找不到 DSH 工作树（要设 DSH_ROOT，或当前目录有 packages/ + pnpm-workspace.yaml）')
    const rel = (arg ?? '').trim().replace(/^\.\//, '').replace(/\/+$/, '')
    if (rel === '' || !/^packages\/[A-Za-z0-9._\-/]+$/.test(rel)) throw new Error('dsh-check 要一个包目录，如 packages/self/self')
    if (!(rel.startsWith('packages/self/') || rel === 'packages/context/self-context' || rel === 'packages/context')) {
      throw new Error('dsh-check 只许查 packages/self/* 与 packages/context/self-context')
    }
    cwd = root
    timeout = 180_000
    cmd = 'npx'; args = ['tsc', '-p', `${rel}/tsconfig.json`, '--noEmit']
  } else if (kind === 'dsh-test') {
    /**
     * DSH 的单测（2026-12-17 给鲁班接的手）：`arg` 是相对 DSH 工作树的路径，必须落在
     * `packages/self/` 或 `packages/context/self-context/` 里（白名单同写手），
     * 路径只许 [A-Za-z0-9._/-]——不给 shell 注入的口子。cwd = DSH 工作树根，`npx vitest run <path>`。
     */
    const root = dshRoot()
    if (root === undefined) throw new Error('找不到 DSH 工作树（要设 DSH_ROOT，或当前目录有 packages/ + pnpm-workspace.yaml）')
    const rel = (arg ?? '').trim().replace(/^\.\//, '')
    if (rel === '' || !/^packages\/[A-Za-z0-9._\-/]+$/.test(rel)) throw new Error('dsh-test 要一个 packages/... 的路径，如 packages/self/self/tests/x.spec.ts')
    if (!(rel.startsWith('packages/self/') || rel.startsWith('packages/context/self-context/'))) {
      throw new Error('dsh-test 只许跑 packages/self/ 与 packages/context/self-context/ 里的测试')
    }
    cwd = root
    timeout = 180_000
    cmd = 'npx'; args = ['vitest', 'run', rel]
  } else throw new Error('只允许 kind = build / client / test / bench / dsh-test / dsh-check')
  const res = spawnSync(cmd, args, { cwd, encoding: 'utf8', timeout, env })
  const out = `${res.stdout ?? ''}\n${res.stderr ?? ''}`.trim()
  /**
   * 全量红着的时候，末尾是失败详情——汇总行（tests / pass / fail）在它前面，会被截掉。
   * 单把汇总行提出来放在最前：报数时不用猜，也不用再跑一遍。
   */
  const counts = out.split('\n').filter(line => /^\s*ℹ (tests|suites|pass|fail|cancelled|skipped|todo|duration_ms)\b/u.test(line)).join('\n')
  const tail = out.length > 4000 ? '…' + out.slice(-4000) : out
  return { ok: res.status === 0, code: res.status ?? -1, out: counts === '' ? tail : `${counts}\n${tail}` }
}
