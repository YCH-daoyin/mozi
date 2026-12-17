/** 鲁班源码施工工具（P4+，2026-12-15 16:40）：workshop_patch / workshop_run。 */
import { patchSource, runAllowed } from './workshop-code.js'

export function registerWorkshopCodeTools(
  ctx: { tools: { register(definition: unknown): () => void } },
): void {
  ctx.tools.register({
    name: 'workshop_patch',
    description: '里间施工：改 ui-copilot 的 src/test/docs 里一段文本（oldText 必须唯一匹配，oldText/newText 原样替换）；或改 DSH 的 packages/self、packages/context/self-context 里的文件（路径写 packages/self/...）。oldText 给空串 = 新建文件（父目录自动建；文件已存在会拒）。改前自动备份到 workshop/backup/src/，可人工回滚。不能碰别的 DSH 包、基座与数据。',
    parameters: {
      path: { type: 'string', required: true, description: '相对 ui-copilot 的路径（如 src/companion-self.ts），或 DSH 的 packages/self/...（如 packages/self/self/package.json）' },
      oldText: { type: 'string', required: true, description: '要替换的原文本（唯一匹配）' },
      newText: { type: 'string', required: true, description: '替换后的文本' },
    },
    output: {
      schema: { type: 'object', additionalProperties: false, required: ['ok', 'path'], properties: { ok: { type: 'boolean' }, path: { type: 'string' }, backup: { type: 'string' }, changed: { type: 'number' } } },
      render: (_a: unknown, v: unknown) => [{ type: 'text', text: `已改 ${String((v as { path?: string }).path ?? '')}（备份：${String((v as { backup?: string }).backup ?? '')}）` }],
    },
    async execute(args: unknown): Promise<unknown> {
      const input = (args ?? {}) as { path?: string; oldText?: string; newText?: string }
      const path = (input.path ?? '').trim()
      if (path === '') throw new Error('要改哪个文件？')
      if (typeof input.oldText !== 'string' || typeof input.newText !== 'string') throw new Error('oldText / newText 都要给')
      if (input.oldText === input.newText) throw new Error('oldText 与 newText 一样，没改')
      return await patchSource(path, input.oldText, input.newText)
    },
  })

  ctx.tools.register({
    name: 'workshop_run',
    description: '里间施工验证：只跑白名单命令——build（tsc 后端构建）、client（重建前端 bundle lib/client.js）、test（可带文件名跑 ui-copilot 单测，不带跑全量）、bench（workshop 基准）、dsh-test（跑 DSH 单测：file 写 packages/self/... 或 packages/context/self-context/... 下的路径，cwd 是 DSH 工作树根，npx vitest run）、dsh-check（DSH 单包类型检查：file 写包目录如 packages/self/self，跑 npx tsc -p <包>/tsconfig.json --noEmit）。出结果就把末尾输出拿回来，自己看红不红。',
    parameters: {
      kind: { type: 'string', required: true, description: 'build / client / test / bench' },
      file: { type: 'string', description: 'kind=test 时可指定 ui-copilot 单测文件名（如 workshop-tune）；kind=dsh-test 时给 DSH 路径（如 packages/self/self/tests/self.spec.ts）；kind=dsh-check 时给包目录（如 packages/self/self）' },
    },
    output: {
      schema: { type: 'object', additionalProperties: false, required: ['ok', 'code', 'out'], properties: { ok: { type: 'boolean' }, code: { type: 'number' }, out: { type: 'string' } } },
      render: (_a: unknown, v: unknown) => {
        const out = String((v as { out?: string }).out ?? '')
        const shown = out.length > 1500 ? `${out.slice(0, 400)}\n…\n${out.slice(-1000)}` : out
        return [{ type: 'text', text: `${String((v as { ok?: boolean }).ok === true ? '通过' : '失败')}（exit ${String((v as { code?: number }).code ?? '')}）\n${shown}` }]
      },
    },
    async execute(args: unknown): Promise<unknown> {
      const input = (args ?? {}) as { kind?: string; file?: string }
      return runAllowed(String(input.kind ?? ''), input.file)
    },
  })
}
