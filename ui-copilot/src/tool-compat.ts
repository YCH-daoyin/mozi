/**
 * 工具清单读取的版本兼容（2026-12-15，DSH 0.3.0-rc.2 升级）。
 *
 * 0.2.2：`ctx.tools.definitions(scope?)`
 * 0.3.0：改名为 `ctx.tools.getAll(scope?)`
 *
 * 两个都试，先新后旧，别让"看不见工具"把她的手脚打残。
 */
export interface ToolLister {
  getAll?(scope?: unknown): readonly { readonly name: string }[]
  definitions?(scope?: unknown): readonly { readonly name: string }[]
}

export function toolDefs(face: ToolLister | undefined, scope?: unknown): readonly { readonly name: string }[] {
  if (face === undefined) return []
  if (typeof face.getAll === 'function') return face.getAll(scope)
  if (typeof face.definitions === 'function') return face.definitions(scope)
  return []
}
