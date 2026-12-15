/**
 * 鲁班的**源码施工手**（2026-12-15 16:40）：让她真的能像"我"一样改代码、跑测试
 * （老板：「鲁班的目标是让她具有你的能力，不是给你设计一个 reviewer」）。
 *
 * 边界：
 * - 只许改 `ui-copilot/src`、`ui-copilot/test`、`ui-copilot/docs`（白名单根；不碰基座/数据）；
 * - 改前把原文件备份到 `workshop/backup/src/<ts>/<相对路径>`；审计写 `workshop/tx.ndjson`；
 * - 只跑白名单命令（build / test [文件] / bench），不给任意 shell。
 */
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

function resolveAllowed(roots: readonly string[], target: string): string | undefined {
  const clean = target.replace(/^\.\//, '')
  /** 相对插件根的写法（src/xxx.ts）与相对根的写法（xxx.ts）都认；结果必须落在白名单根里。 */
  for (const base of [pluginDir(), ...roots]) {
    const abs = resolve(base, clean)
    if (roots.some(root => abs === resolve(root) || abs.startsWith(resolve(root) + '/'))) return abs
  }
  return undefined
}

/** 改一处源码/文档/测试：oldText 必须唯一匹配。返回改动摘要。 */
export async function patchSource(path: string, oldText: string, newText: string): Promise<{ ok: boolean; path: string; backup?: string; changed: number }> {
  const roots = codeRoots()
  const abs = resolveAllowed(roots, path) ?? resolveAllowed(roots, join('..', path))
  if (abs === undefined) throw new Error(`只能改 ui-copilot 的 src/test/docs：${path}`)
  const before = await readFile(abs, 'utf8')
  const count = oldText === '' ? 0 : before.split(oldText).length - 1
  if (count === 0) throw new Error('没找到要替换的那段文本（oldText 不匹配）')
  if (count > 1) throw new Error(`要替换的那段出现 ${count} 次，不唯一——多写点上下文`)
  const rel = relative(pluginDir(), abs)
  const backup = join(workshopDir(), 'backup', 'src', `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, rel)
  await mkdir(dirname(backup), { recursive: true })
  await cp(abs, backup)
  await writeFile(abs, before.replace(oldText, newText), 'utf8')
  await appendFile(join(workshopDir(), 'tx.ndjson'), JSON.stringify({ at: Date.now(), txId: 'code', action: 'patch', path: rel, ok: true, detail: `backup=${backup}` }) + '\n', 'utf8')
  return { ok: true, path: rel, backup, changed: 1 }
}

/** 白名单命令：build / test [file] / bench。 */
export function runAllowed(kind: string, arg?: string): { ok: boolean; code: number; out: string } {
  const cwd = pluginDir()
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
  } else throw new Error('只允许 kind = build / client / test / bench')
  const res = spawnSync(cmd, args, { cwd, encoding: 'utf8', timeout: 120_000, env })
  const out = `${res.stdout ?? ''}\n${res.stderr ?? ''}`.trim()
  /**
   * 全量红着的时候，末尾是失败详情——汇总行（tests / pass / fail）在它前面，会被截掉。
   * 单把汇总行提出来放在最前：报数时不用猜，也不用再跑一遍。
   */
  const counts = out.split('\n').filter(line => /^\s*ℹ (tests|suites|pass|fail|cancelled|skipped|todo|duration_ms)\b/u.test(line)).join('\n')
  const tail = out.length > 4000 ? '…' + out.slice(-4000) : out
  return { ok: res.status === 0, code: res.status ?? -1, out: counts === '' ? tail : `${counts}\n${tail}` }
}
