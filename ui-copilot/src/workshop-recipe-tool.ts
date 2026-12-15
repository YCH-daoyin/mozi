/** 鲁班里间 `workshop_recipe` 工具（P3）：查配方/教训、记一条教训。 */
import { recordRecipe, searchRecipes } from './workshop-recipes.js'

export function registerWorkshopRecipeTool(
  ctx: { tools: { register(definition: unknown): () => void } },
): void {
  ctx.tools.register({
    name: 'workshop_recipe',
    description: '里间：查/记造物配方与教训。不传 note 就是查（可按 keyword / kind 过滤）；传了 note 就记一条（kind=lesson 记教训，kind=craft 记一次造物经验）。',
    parameters: {
      kind: { type: 'string', description: 'craft / lesson（查时可空）' },
      keyword: { type: 'string', description: '关键词（查用）' },
      note: { type: 'string', description: '要记的一条教训/经验（不传就是查）' },
      want: { type: 'string', description: '记的时候：需求一句话（可空，默认取 keyword/note）' },
      outcome: { type: 'string', description: 'ok / failed（可空）' },
      orderId: { type: 'string', description: '关联的单号（可空）' },
    },
    output: {
      schema: { type: 'object', additionalProperties: false, required: ['ok', 'entries'], properties: { ok: { type: 'boolean' }, entries: { type: 'array', items: { type: 'object', additionalProperties: true } } } },
      render: (_a: unknown, v: unknown) => {
        const rows = (v as { entries?: readonly { kind?: string; want?: string; note?: string; outcome?: string }[] }).entries ?? []
        return [{ type: 'text', text: rows.length === 0 ? '（没有记录）' : rows.map(r => `[${r.kind}] ${r.want ?? ''}${r.outcome === undefined ? '' : ' → ' + r.outcome}${r.note === undefined ? '' : '｜' + r.note}`).join('\n') }]
      },
    },
    async execute(args: unknown): Promise<unknown> {
      const input = (args ?? {}) as { kind?: string; keyword?: string; note?: string; want?: string; outcome?: string; orderId?: string }
      if (typeof input.note === 'string' && input.note.trim() !== '') {
        const kind = input.kind === 'craft' ? 'craft' : 'lesson'
        const outcome = input.outcome === 'ok' ? 'ok' : input.outcome === 'failed' ? 'failed' : undefined
        const entry = await recordRecipe({
          kind,
          want: (input.want ?? input.keyword ?? input.note).trim(),
          note: input.note,
          ...outcome === undefined ? {} : { outcome },
          ...input.orderId === undefined ? {} : { orderId: input.orderId },
        })
        return { ok: true, entries: [entry] }
      }
      const kind = input.kind === 'craft' || input.kind === 'lesson' ? input.kind : undefined
      const rows = await searchRecipes(input.keyword ?? '', kind)
      return { ok: true, entries: rows }
    },
  })
}
