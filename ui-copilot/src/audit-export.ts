/**
 * 审计 / 复盘导出（issue #3，2026-12-16）。
 *
 * 文章 02 讲红蓝队与审计，但「最近改了什么」原来只在屏幕的 feed 里
 * （`auditBus.recent()` → 欢迎屏），**没有能导出的视图**。
 *
 * 这里只做两件事：把 `ActivityEntryFace` **白名单成行**（字段固定、不往外带别的），
 * 再序列化成 JSON / CSV。**只导这几个字段**：谁（actor）、什么时候（at/iso）、
 * 什么类型（type）、结果（outcome）、工具（tool）、来源（source）、租户（tenantId）——
 * 其它字段一律不带（防哪天 feed 上多了敏感字段被顺手导出去）。
 *
 * 没有 `auditBus`（没挂 kafka-audit-bridge）时 `entries` 就是空数组，导出的是空表——如实说没有，不编。
 *
 * @module ui-copilot/audit-export
 */
import type { ActivityEntryFace } from './onboarding.js'

/** 导出格式。 */
export type AuditFormat = 'json' | 'csv'

/** 列（固定顺序）。 */
export const AUDIT_COLUMNS = ['at', 'iso', 'type', 'outcome', 'actor', 'tool', 'source', 'tenantId'] as const

const iso = (at: number): string => {
  const date = new Date(at)
  return Number.isNaN(date.getTime()) ? '' : date.toISOString()
}

/**
 * 白名单成行：一条活动 → 一个只有固定键的对象。
 * @param entries - `auditBus.recent()` 给的条目。
 * @returns 行（字段都是 string）。
 */
export function auditRows(entries: readonly ActivityEntryFace[]): Record<string, string>[] {
  return entries.map(entry => {
    const at = Number(entry.at) || 0
    return {
      at: at === 0 ? '' : String(at),
      iso: iso(at),
      type: entry.type ?? '',
      outcome: entry.outcome ?? '',
      actor: entry.actor ?? '',
      tool: entry.tool ?? '',
      source: entry.source ?? '',
      tenantId: entry.tenantId ?? '',
    }
  })
}

const csvCell = (value: string): string =>
  /[",\n\r]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value

/**
 * CSV：表头 + 每行；有逗号/引号/换行的格子加引号（RFC 4180）。
 * @param entries - 活动条目。
 * @returns 带 UTF-8 BOM 头？不要 —— 纯文本，Excel 打开中文乱码是 Excel 的事。
 */
export function auditCsv(entries: readonly ActivityEntryFace[]): string {
  const lines = [AUDIT_COLUMNS.join(',')]
  for (const row of auditRows(entries)) lines.push(AUDIT_COLUMNS.map(column => csvCell(row[column] ?? '')).join(','))
  return `${lines.join('\n')}\n`
}

/**
 * 选格式导出。
 * @param entries - 活动条目。
 * @param format - `json`（默认，可读）或 `csv`。
 * @returns 字节串。
 */
export function auditExport(entries: readonly ActivityEntryFace[], format: AuditFormat = 'json'): string {
  return format === 'csv' ? auditCsv(entries) : `${JSON.stringify(auditRows(entries), null, 2)}\n`
}
