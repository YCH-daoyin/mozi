/**
 * `pg` 是运行时装的（`npm install pg`），不带类型。
 *
 * 为什么不在代码里到处 `as any`：那会把"驱动没有类型"这个事实
 * 扩散到每一处调用；集中在这里声明一次，别处就能照常写。
 * 只声明我们真的用到的那三样（Pool / query / end）。
 */
declare module 'pg' {
  export class Pool {
    constructor(config: Record<string, unknown>)
    query(sql: string, params?: readonly unknown[]): Promise<{ rows: Record<string, unknown>[] }>
    end(): Promise<void>
  }
}
