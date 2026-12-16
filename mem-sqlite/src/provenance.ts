/**
 * 原话层（两段记忆的第一段）的文件实现。
 *
 * 为什么单独一个日志文件，而不塞进 `records.jsonl`：结论会被淘汰、会被撤销、
 * 会被重算，原话**不会**。混在一个文件里，一次 `forget` 就可能把原话一起带走——
 * 那就等于"用户要求忘掉一件事，我们把证据也烧了"。
 *
 * 文件里两种行，靠 `kind` 区分：
 * - `raw`：一句原话；
 * - `link`：一条结论挂在哪句原话上（结论可撤销，链接跟着走）。
 *
 * 单写者，跟 `file-store.ts` 同一套取舍：追加写、原子替换、崩溃时丢最后一行不致命。
 *
 * @module @mozhi/mem-sqlite/provenance
 */

import { existsSync, readFileSync } from 'node:fs'
import { mkdir, rename, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'

import type { ProvenancePort, RawEvent, RawEventInput } from '@mozhi/mem-provider'

/** 一行日志。 */
type Line =
  | { readonly kind: 'raw'; readonly event: RawEvent }
  | { readonly kind: 'link'; readonly memoryId: string; readonly rawId: string }

/**
 * 原话 + 链接的内存/文件双模存储。
 *
 * 不给路径时纯内存（测试用），给了路径就落盘。
 */
export class RawJournal {
  private readonly path: string | undefined
  private readonly events = new Map<string, RawEvent>()
  private readonly links = new Map<string, string>()
  private dirty = false

  /**
   * @param path - JSONL 路径；不给则纯内存。
   */
  constructor(path?: string | undefined) {
    this.path = path
    if (path === undefined || !existsSync(path)) return
    for (const line of readFileSync(path, 'utf8').split('\n')) {
      const trimmed = line.trim()
      if (trimmed === '') continue
      try {
        const row = JSON.parse(trimmed) as Line
        if (row.kind === 'raw') this.events.set(row.event.id, row.event)
        else if (row.kind === 'link') this.links.set(row.memoryId, row.rawId)
      } catch {
        // 崩溃留下的半行：跳过，不因此拒绝启动。
      }
    }
  }

  /** 已有的原话条数（审计用）。 */
  get rawCount(): number {
    return this.events.size
  }

  /**
   * 记一句原话。
   * @param event - 原话。
   * @returns id。
   */
  async append(event: RawEventInput): Promise<string> {
    const id = `raw-${event.entityId}-${event.at.toString(36)}-${Math.random().toString(36).slice(2, 8)}`
    const full: RawEvent = { ...event, id }
    this.events.set(id, full)
    await this.write()
    return id
  }

  /** 读一句原话。 */
  read(id: string): RawEvent | undefined {
    return this.events.get(id)
  }

  /** 最近的原话，新的在前。 */
  recent(filter: { tenantId: string; userHandle: string; entityId: string }, limit = 20): readonly RawEvent[] {
    return [...this.events.values()]
      .filter(row =>
        row.tenantId === filter.tenantId
        && row.userHandle === filter.userHandle
        && row.entityId === filter.entityId)
      .sort((left, right) => right.at - left.at)
      .slice(0, Math.max(1, limit))
  }

  /** 一条结论挂上来源句。 */
  async link(memoryId: string, rawId: string): Promise<void> {
    this.links.set(memoryId, rawId)
    await this.write()
  }

  /** 一条结论的来源句。 */
  sourceOf(memoryId: string): RawEvent | undefined {
    const rawId = this.links.get(memoryId)
    return rawId === undefined ? undefined : this.events.get(rawId)
  }

  /** 结论撤销时解链（原话留下）。 */
  async unlink(memoryId: string): Promise<void> {
    if (!this.links.delete(memoryId)) return
    this.dirty = true
    await this.flush()
  }

  /** 擦掉一个人的全部原话与链接（`forget` 用：这次是真的要烧掉）。 */
  async erase(tenantId: string, userHandle: string): Promise<number> {
    let gone = 0
    const dead = new Set<string>()
    for (const [id, event] of this.events) {
      if (event.tenantId !== tenantId || event.userHandle !== userHandle) continue
      this.events.delete(id)
      dead.add(id)
      gone += 1
    }
    for (const [memoryId, rawId] of this.links) {
      if (dead.has(rawId)) this.links.delete(memoryId)
    }
    if (gone > 0) {
      this.dirty = true
      await this.flush()
    }
    return gone
  }

  /** 标脏后整体重写：追加写一次性收益不值得两套路径。 */
  private async write(): Promise<void> {
    this.dirty = true
    await this.flush()
  }

  private async flush(): Promise<void> {
    if (this.path === undefined || !this.dirty) return
    this.dirty = false
    const lines: string[] = []
    for (const event of this.events.values()) lines.push(JSON.stringify({ kind: 'raw', event } satisfies Line))
    for (const [memoryId, rawId] of this.links) lines.push(JSON.stringify({ kind: 'link', memoryId, rawId } satisfies Line))
    await mkdir(dirname(this.path), { recursive: true })
    const temp = `${this.path}.tmp`
    await writeFile(temp, `${lines.join('\n')}\n`, 'utf8')
    await rename(temp, this.path)
  }
}

/**
 * 把一个 `RawJournal` 包装成契约里的 `ProvenancePort`。
 *
 * `revoke` 要同时删结论，所以由 **provider** 传入删除函数——原话层不该知道
 * 结论存在哪里。
 * @param journal - 原话存储。
 * @param removeRecord - 删一条结论（已校验归属）。
 * @returns 端口实现。
 */
export function journalPort(
  journal: RawJournal,
  removeRecord: (memoryId: string, scope: { tenantId: string; userHandle: string }) => Promise<boolean>,
): ProvenancePort {
  return {
    recordRaw: event => journal.append(event),
    readRaw: async id => journal.read(id),
    recentRaw: async (filter, limit) => journal.recent(filter, limit),
    provenanceOf: async memoryId => journal.sourceOf(memoryId),
    revoke: async (memoryId, scope) => {
      /**
       * 先解链再删结论：反过来的话，删成功而解链失败会留下一条
       * "指向已撤销结论"的孤儿链接，下次读到就会以为还在。
       */
      const removed = await removeRecord(memoryId, scope)
      if (removed) await journal.unlink(memoryId)
      return removed
    },
  }
}
