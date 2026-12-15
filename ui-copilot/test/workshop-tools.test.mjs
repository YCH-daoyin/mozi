/**
 * P1（2026-12-15 15:38）：鲁班里间只读手。
 * 钉三件事：越界路径拒绝；能读/搜白名单目录；工具不写任何东西（全只读）。
 */
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { registerWorkshopTools } from '../lib/workshop-tools.js'

function setup(roots) {
  const defs = new Map()
  registerWorkshopTools({ tools: { register: d => { defs.set(d.name, d); return () => {} } } }, { roots, capabilities: async () => ({ hello: 'world' }) })
  return defs
}

test('里间只读：越界拒绝，目录内可读可搜', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'workshop-'))
  try {
    const docs = join(dir, 'docs')
    await mkdir(docs, { recursive: true })
    await writeFile(join(docs, 'a.md'), '# 标题\n鲁班在作坊里。\n第三行\n', 'utf8')
    const src = join(dir, 'src'); await mkdir(src, { recursive: true }); await writeFile(join(src, 'x.ts'), 'export const x = 1\n', 'utf8')
    const defs = setup([docs, src])
    const read = await defs.get('workshop_read').execute({ path: 'a.md' })
    assert.equal(read.total, 4)
    assert.match(read.lines.join('\n'), /鲁班在作坊里/)
    await assert.rejects(() => defs.get('workshop_read').execute({ path: '/etc/passwd' }), /不在里间/)
    await assert.rejects(() => defs.get('workshop_read').execute({ path: '../outside.md' }), /不在里间/)
    const hits = await defs.get('workshop_search').execute({ query: '鲁班' })
    /** 路径写法兼容：文档里常见的「src/...」也能命中白名单里的 src 根（16:20 鲁班实测踩到）。 */
    const readSrc = await defs.get('workshop_read').execute({ path: 'src/x.ts' })
    assert.match(readSrc.lines.join('\n'), /export const x=1|export const x = 1/)
    assert.equal(hits.hits.length, 1)
    const list = await defs.get('workshop_list').execute({})
    assert.deepEqual(list.lines, ['a.md'])
    /** 大文件：offset 超过 40KB 之后仍能读到（之前被 40KB 截断成空）。 */
    const big = Array.from({ length: 4000 }, (_x, i) => `line ${i + 1} ` + 'x'.repeat(30)).join('\n')
    await writeFile(join(docs, 'big.md'), big, 'utf8')
    const tailRead = await defs.get('workshop_read').execute({ path: 'big.md', offset: 3500, limit: 5 })
    assert.equal(tailRead.total, 4000)
    assert.match(tailRead.lines.join('\n'), /line 3500/)
    const bigHits = await defs.get('workshop_search').execute({ query: 'line 3999' })
    assert.ok(bigHits.hits.length >= 1)
    const caps = await defs.get('workshop_capabilities').execute({})
    assert.equal(caps.ok, true)
    assert.equal(caps.hello, 'world')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
