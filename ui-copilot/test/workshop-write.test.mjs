/** P2：里间写手——暂存不碰正式目录；提交进手艺库并备份；回滚还原旧版。 */
import assert from 'node:assert/strict'
import { mkdtemp, rm, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

test('workshop-write：暂存→提交→覆盖→回滚', async () => {
  const fakeHome = await mkdtemp(join(tmpdir(), 'write-home-'))
  const prevHome = process.env.HOME
  process.env.HOME = fakeHome
  try {
    const mod = await import(`../lib/workshop-write.js?home=${encodeURIComponent(fakeHome)}`)
    const { stageWrite, commitTx, rollbackTx, readTxLog, skillsRoot } = mod
    await stageWrite('tx1', 'SKILL.md', '# 合同查风险\n第一步…')
    // 还没提交：正式目录里没有
    await assert.rejects(() => readFile(join(skillsRoot(), '合同', 'SKILL.md'), 'utf8'))
    const c1 = await commitTx('tx1', '合同')
    assert.equal(c1.ok, true)
    assert.equal(await readFile(join(skillsRoot(), '合同', 'SKILL.md'), 'utf8'), '# 合同查风险\n第一步…')
    // 第二轮覆盖：旧版备份
    await stageWrite('tx2', 'SKILL.md', '# 合同查风险 v2')
    const c2 = await commitTx('tx2', '合同')
    assert.ok(typeof c2.backup === 'string')
    assert.equal(await readFile(join(skillsRoot(), '合同', 'SKILL.md'), 'utf8'), '# 合同查风险 v2')
    const rb = await rollbackTx('tx2')
    assert.equal(rb.ok, true)
    assert.equal(await readFile(join(skillsRoot(), '合同', 'SKILL.md'), 'utf8'), '# 合同查风险\n第一步…')
    // 越界路径拒绝
    await assert.rejects(() => stageWrite('tx3', '../evil.md', 'x'), /路径不合法/)
    await assert.rejects(() => stageWrite('tx3', 'a.md', 'x').then(() => commitTx('tx3', '../x')), /路径不合法/)
    const log = await readTxLog()
    assert.ok(log.some(row => row.action === 'commit' && row.ok === true))
  } finally {
    process.env.HOME = prevHome
    await rm(fakeHome, { recursive: true, force: true })
  }
})
