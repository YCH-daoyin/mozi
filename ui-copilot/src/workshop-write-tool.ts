/** 鲁班里间写手工具（P2）：暂存 → 提交（进手艺库，有备份）→ 回滚。 */
import { commitTx, rollbackTx, stageWrite } from './workshop-write.js'

let seq = 0
function newTx(): string {
  seq += 1
  return `tx-${Date.now().toString(36)}-${seq}`
}

export function registerWorkshopWriteTools(
  ctx: { tools: { register(definition: unknown): () => void } },
): void {
  ctx.tools.register({
    name: 'workshop_stage',
    description: '里间写手第一步：把内容写进**暂存目录**（不是正式目录），返回 txId。之后可继续 stage 同一 txId 的其它文件，最后 workshop_commit 提交进手艺库。',
    parameters: {
      txId: { type: 'string', description: '已有事务号；第一次写留空会自动生成' },
      path: { type: 'string', required: true, description: '相对路径（例如 SKILL.md 或 scripts/run.py）' },
      content: { type: 'string', required: true, description: '文件内容' },
    },
    output: {
      schema: { type: 'object', additionalProperties: false, required: ['ok', 'txId', 'path', 'bytes'], properties: { ok: { type: 'boolean' }, txId: { type: 'string' }, path: { type: 'string' }, bytes: { type: 'number' } } },
      render: (_a: unknown, v: unknown) => [{ type: 'text', text: `已暂存 ${String((v as { path?: string }).path ?? '')}（tx=${String((v as { txId?: string }).txId ?? '')}，${String((v as { bytes?: number }).bytes ?? 0)} 字节）；正式目录还没动` }],
    },
    async execute(args: unknown): Promise<unknown> {
      const input = (args ?? {}) as { txId?: string; path?: string; content?: string }
      const path = (input.path ?? '').trim()
      if (path === '') throw new Error('要写哪个文件？')
      if (typeof input.content !== 'string') throw new Error('content 要是字符串')
      const txId = (input.txId ?? '').trim() || newTx()
      const res = await stageWrite(txId, path, input.content)
      return { ok: true, ...res }
    },
  })

  ctx.tools.register({
    name: 'workshop_commit',
    description: '里间写手第二步：把这次暂存提交进**手艺库**（~/.dsh/ui-copilot/skills/<name>/）。同名旧版自动备份，可 workshop_rollback 反悔。只允许进手艺库，不进源码/配置。',
    parameters: {
      txId: { type: 'string', required: true, description: '暂存事务号' },
      name: { type: 'string', required: true, description: '手艺名（作为目录名）' },
    },
    output: {
      schema: { type: 'object', additionalProperties: false, required: ['ok', 'target', 'files'], properties: { ok: { type: 'boolean' }, target: { type: 'string' }, files: { type: 'array', items: { type: 'string' } }, backup: { type: 'string' } } },
      render: (_a: unknown, v: unknown) => [{ type: 'text', text: `已提交到手艺库：${String((v as { target?: string }).target ?? '')}（${((v as { files?: string[] }).files ?? []).length} 个文件）` }],
    },
    async execute(args: unknown): Promise<unknown> {
      const input = (args ?? {}) as { txId?: string; name?: string }
      const txId = (input.txId ?? '').trim()
      const name = (input.name ?? '').trim()
      if (txId === '' || name === '') throw new Error('txId 和 name 都要给')
      return await commitTx(txId, name)
    },
  })

  ctx.tools.register({
    name: 'workshop_rollback',
    description: '里间写手回滚：清掉暂存；若该事务已经提交过且有旧版备份，把旧版还原回手艺库。',
    parameters: {
      txId: { type: 'string', required: true, description: '事务号' },
    },
    output: {
      schema: { type: 'object', additionalProperties: false, required: ['ok', 'detail'], properties: { ok: { type: 'boolean' }, detail: { type: 'string' } } },
      render: (_a: unknown, v: unknown) => [{ type: 'text', text: String((v as { detail?: string }).detail ?? '') }],
    },
    async execute(args: unknown): Promise<unknown> {
      const txId = (String(((args ?? {}) as { txId?: string }).txId ?? '')).trim()
      if (txId === '') throw new Error('要回滚哪个事务？')
      return await rollbackTx(txId)
    },
  })
}
