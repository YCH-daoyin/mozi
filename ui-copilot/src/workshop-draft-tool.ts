/**
 * 鲁班里间的 `workshop_draft` 工具（P1，2026-12-15 15:42）：把需求写成规格草稿，不出发货。
 */
import { saveDraft, type DraftLayers } from './workshop-drafts.js'

export function registerWorkshopDraftTool(
  ctx: { tools: { register(definition: unknown): () => void } },
): void {
  ctx.tools.register({
    name: 'workshop_draft',
    description: '里间：把需求写成一份装配规格草稿（七层 layers: identity/persona/hands/boundary/memory/skill），存起来给老板看。**不出发货**，出厂仍要人/装配线那一步。',
    parameters: {
      want: { type: 'string', required: true, description: '需求原话（不改写）' },
      orderId: { type: 'string', description: '从哪张单来的（可空）' },
      must: { type: 'array', items: { type: 'string' }, description: '必须满足的条件（可选）' },
      layers: { type: 'object', description: '七层草稿：identity/persona/hands/boundary/memory/skill', additionalProperties: true },
      notes: { type: 'string', description: '为什么这么配 / 还差什么（一句话）' },
    },
    output: {
      schema: {
        type: 'object', additionalProperties: false, required: ['ok', 'id'],
        properties: { ok: { type: 'boolean' }, id: { type: 'string' } },
      },
      render: (_a: unknown, v: unknown) => [{ type: 'text', text: `草稿已存：${String((v as { id?: string }).id ?? '')}（还没出厂）` }],
    },
    async execute(args: unknown): Promise<unknown> {
      const input = (args ?? {}) as { want?: string; orderId?: string; must?: string[]; layers?: DraftLayers; notes?: string }
      const want = (input.want ?? '').trim()
      if (want === '') throw new Error('草稿里得写需求原话')
      const layers = (input.layers ?? {}) as DraftLayers
      if (typeof layers !== 'object' || layers === null) throw new Error('layers 要是对象')
      const draft = await saveDraft({
        want,
        ...input.orderId === undefined ? {} : { orderId: input.orderId },
        ...Array.isArray(input.must) ? { must: input.must } : {},
        layers,
        ...input.notes === undefined ? {} : { notes: input.notes },
      })
      return { ok: true, id: draft.id }
    },
  })
}
