/** 鲁班 `workshop_tune` 工具（P4）：看/改/回滚自己的里间手面。 */
import { rollbackTune, setTune, readTuneSync, TUNE_ALLOWED, TUNE_MANDATORY } from './workshop-tune.js'

export function registerWorkshopTuneTool(
  ctx: { tools: { register(definition: unknown): () => void } },
): void {
  ctx.tools.register({
    name: 'workshop_tune',
    description: '里间：改自己的手面（只限里间可选工具的开/关），带回滚。action=show 查看；disable 传要关掉的可选工具名单；action=rollback 回到上一版。店里的手不许关。',
    parameters: {
      action: { type: 'string', description: 'show / set / rollback（默认 show）' },
      disable: { type: 'array', items: { type: 'string' }, description: 'action=set 时要关掉的里间工具名' },
    },
    output: {
      schema: { type: 'object', additionalProperties: false, required: ['ok'], properties: { ok: { type: 'boolean' }, version: { type: 'number' }, disabled: { type: 'array', items: { type: 'string' } }, error: { type: 'string' } } },
      render: (_a: unknown, v: unknown) => {
        const row = v as { ok?: boolean; error?: string; version?: number; disabled?: string[] }
        if (row.ok === false) return [{ type: 'text', text: row.error ?? '不成' }]
        return [{ type: 'text', text: `手面版本 v${String(row.version ?? 0)}；关掉的可选工具：${(row.disabled ?? []).join('、') || '无'}` }]
      },
    },
    async execute(args: unknown): Promise<unknown> {
      const input = (args ?? {}) as { action?: string; disable?: string[] }
      if (input.action === 'set') {
        const res = await setTune(Array.isArray(input.disable) ? input.disable : [])
        if (!res.ok) return { ok: false, error: res.error ?? '门禁拒绝' }
        return { ok: true, version: res.state?.version ?? 0, disabled: res.state?.disabled ?? [] }
      }
      if (input.action === 'rollback') {
        const res = await rollbackTune()
        if (!res.ok) return { ok: false, error: res.error ?? '回滚失败' }
        return { ok: true, version: res.state?.version ?? 0, disabled: res.state?.disabled ?? [] }
      }
      const cur = readTuneSync()
      return { ok: true, version: cur.version, disabled: cur.disabled, allowed: [...TUNE_ALLOWED], mandatory: [...TUNE_MANDATORY] }
    },
  })
}
