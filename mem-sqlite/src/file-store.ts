/**
 * A file-backed `RecordStore`, so the light provider actually survives a restart.
 *
 * The package ships an in-memory `MemoryStore` for tests, but a shopkeeper whose
 * memory dies with the process is not a shopkeeper. This adapter is deliberately
 * simple — one JSONL file, loaded once, rewritten atomically on change:
 *
 * - **append-only on write** for humans reading it with `tail`;
 * - **atomic replace** on prune/forget, because deleting from an append log means
 *   rewriting it anyway.
 *
 * Concurrency is single-writer: one DSH process owns the file. A lock file would be
 * pretending otherwise.
 *
 * @module @mozhi/mem-sqlite/file-store
 */

import { existsSync, readFileSync } from 'node:fs'
import { mkdir, rename, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'

import type { MemoryRecord } from '@mozhi/mem-provider'
import type { RecordStore } from './index.js'

/** One JSONL file holding every record. */
export class FileStore implements RecordStore {
  private readonly path: string
  private readonly rows: Map<string, MemoryRecord>
  private dirty = false

  /**
   * @param path - absolute path of the JSONL file; created on first write.
   */
  constructor(path: string) {
    this.path = path
    this.rows = new Map()
    if (existsSync(path)) {
      for (const line of readFileSync(path, 'utf8').split('\n')) {
        const trimmed = line.trim()
        if (trimmed === '') continue
        try {
          const record = JSON.parse(trimmed) as MemoryRecord
          if (typeof record.id === 'string') this.rows.set(record.id, record)
        } catch {
          // A torn last line (crash mid-write) is skipped, not fatal: one lost record
          // beats a provider that refuses to start.
        }
      }
    }
  }

  /** How many records are loaded. */
  get size(): number {
    return this.rows.size
  }

  get(key: string): MemoryRecord | undefined {
    return this.rows.get(key)
  }

  async set(key: string, value: MemoryRecord): Promise<void> {
    this.rows.set(key, value)
    this.dirty = true
    await this.flush()
  }

  async delete(key: string): Promise<boolean> {
    const existed = this.rows.delete(key)
    if (existed) {
      this.dirty = true
      await this.flush()
    }
    return existed
  }

  all(): readonly MemoryRecord[] {
    return [...this.rows.values()]
  }

  /**
   * Write the whole file atomically (temp + rename).
   *
   * Rewriting rather than appending on every change costs a little I/O; the
   * alternative is two code paths (append for set, rewrite for delete) and a file
   * whose format depends on which happened last. One path is worth the bytes.
   */
  private async flush(): Promise<void> {
    if (!this.dirty) return
    this.dirty = false
    await mkdir(dirname(this.path), { recursive: true })
    const body = [...this.rows.values()].map(row => JSON.stringify(row)).join('\n')
    const temp = `${this.path}.${process.pid}.tmp`
    await writeFile(temp, body === '' ? '' : `${body}\n`, { mode: 0o600 })
    await rename(temp, this.path)
  }
}
