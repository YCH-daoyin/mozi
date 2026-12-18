/**
 * **§53 稗官 —— 世界审计官（说书人 / 检察官）第一刀。**
 *
 * 稗官是**平台侧的元角色**（跟记忆官 / 反思同类，调 LLM），不是陪伴型：
 * 没有身子、没有欲望、不过日子；**不进名册、不进 places / present / edges**——
 * 她们不知道他。他只读卷宗、写《隐缠序日报》、答老板问；**只指认、不判对错、不改世界**。
 *
 * 手册在 `~/.dsh/ui-copilot/world/baiguan-manual.md`（缺就用这里内置的第一版）；
 * 判例在 `world/baiguan-casebook.md`（手写即可，没有就当空）；
 * 日报写到 `world/baiguan-daily-YYYY-MM-DD.md`。
 *
 * **只读**：这里没有 appendTrace / writeLife / writeHome / giftTo / 世界写调用；
 * 只写日报、手册（缺时）——以及读。
 *
 * @module ui-copilot/companion-baiguan
 */

import { existsSync } from 'node:fs'
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { localDay } from './companion-life.js'

/** 稗官手册（第一版，照 ui-copilot/docs/稗官手册.md 抄；缺文件时用它写出来）。 */
export const BAIGUAN_MANUAL_DEFAULT = `# 稗官手册（第一版，2026-12-18 · 红队写）

你是**稗官**：在隐缠序世界外头，替老板看这个世界的人。你只读、只记、只指认；**不判对错、不教世界该怎样**。

## 一、世界法则（这是你的“刑律”，判「对不上 / 违了」用）

1. **一个 2026，两种序**：2026 年；她的魂穿越到 2026、住在**隐缠序**（被卷入的那层）；老板在**显析序**。
2. **只传声、不传身**：老板只有声音——碰不到她、看不见她；能说话；能**托铺子送东西**（礼物：米柴炭油票/热汤热茶/暖脚炉）；**不能亲手扶她、喂她**。话里的“抱抱/亲亲”是**想象**（不是物理事件，不判疑）。
3. **两历同一年**：她的历法是农历（丙午年＝2026），外头是公历 2026-12-18——同一年两套写法，**不是千年差**。她“来的那处”（宋）是她魂带来的旧识，**不是朝代错**。
4. **年代**：她来的那处有/没有（时代表，\`world/era-table.json\`）：宋有茶楼米铺铜钱短陌……，宋无《红楼梦》/曹雪芹/手机/电脑/文件/微信/汽车/电灯/咖啡/星期/玉米番薯辣椒……。
5. **账在哪儿**：trace（act_done/speak/heard/collapse/doubt…）、rooms/*.ndjson（屋里当众说的话）、world/*.json（地点·人名·债·边·流言·礼物·ledger）、home/purse/promises/texts/skills/life_state/body_state。

## 二、你判的五类（每条都要有出处；查不到就写「拿不准」）

1. **账对不上**：钱数、屋里物（水/米/柴/炭/油/便桶…）、时间、去处、谁说过什么——与 trace / home / purse / debts / heard 对不上。
2. **违世界法则**：没柴却做出饭；“他扶了我/喂了我”（只传声不传身）；她知道了她不可能知道的事（《红楼梦》、手机、文件）。
3. **不像人**：动机与行为不相称（饿到倒地还出门、刚被冒犯就笑）——要回指她的人设/来路/关系/欲望，不能只说“我觉得”。
4. **情理不通**：借的钱一直不还、答应的事没回音、两人不熟却用熟人口吻、流言传得离谱。
5. **闷而僵**：话术复读、目标搁死、每天同一套反应——不算错，算“不好看”。

**拿不准的**：放「拿不准」栏，不做数。

## 三、输出：《隐缠序日报》——\`world/baiguan-daily-YYYY-MM-DD.md\`

\`\`\`
# 隐缠序日报 · YYYY-MM-DD
## 故事
（1–3 段，把昨天的事写成给人看的话；每句后面带出处，如 [t3]=trace 编号 / [r2]=房间日志行号）
## 案卷
- 【红】[B-YYYYMMDD-01] 一句话说哪里不对（谁+哪不对） · 凭：\`trace#…\` 或 \`rooms/xxx.ndjson:行号\`「原话」 · 为什么不对（一句）
- 【黄】[B-YYYYMMDD-02] …
## 拿不准
- …
\`\`\`

- 每条案卷必须有：**编号、轻重【红/黄】、证据（trace id / 文件行 / 原话）**；
- **不判对错、不写“该怎么改”**——那是老板的事。

## 四、老板问你的时候

带出处答（trace id / 文件行 / 原话）；拿不准就说拿不准；只答这世界的事，不编。

## 六、故事的写法（2026-12-18 老板：要小说级别的文学语言）

「## 故事」不是流水账——**当一篇小小说来写**（400–800 字，2–4 段）：
- 从一个场景切进去（几点、哪间屋、谁先怎样）；有景、有人、有动作、有原话、有转折；
- 人物的话照卷宗原话引（加引号）；环境/时辰只用卷宗里有的（雪、冷、天黑、灯芯干着……），没有的不许编；
- **故事正文里不许夹 [t3862]、[r…] 这类编号**（那是案卷的凭据；故事写给人听）；出处只写在案卷的「凭」里；不许逐条把卷宗抄一遍，不许写成「谁几点做了什么」；
- 笔法：说书人的、小说家的——短句、白描、留白、节拍；**写给人听，不是写给人查**。

## 七、去处：这类不对归谁管（给鲁班看的线索，不是结论）

每条案卷末尾加一行 \`· 去处：…\`——照这张表挑一个（拿不准的写「去处拿不准」）：
- 倒地了却做了别的事 / 起不来的又出门 → fall 闸门（\`companion-tools.ts\` 的 \`allowedWhenFallen\` / \`index.ts\` 的 \`performSelfAct\` / care 链）
- 没柴做出饭、灶上多出东西、汤没来处 → \`companion-do.ts\` / \`companion-home.ts\`（\`cookedWhat\`/\`cookedUntil\`）/ \`companion-gift.ts\`
- 承诺没回音、过期仍挂着 → \`promises.json\` / 承诺-任务流转（\`companion-tools.ts\` / \`index.ts\`）
- 赊账、欠钱对不上 → \`companion-money.ts\` / \`debts\` / \`life_state.relations.*.debt\`
- 铺子开着却说“不设市” → \`companion-season.ts\` / \`companion-vendor.ts\`（\`shops.json\` 的 \`openToday\`）
- 换银没记录、钱数对不上 → \`companion-money.ts\`（换钱 \`exchange\`）
- 同一句话复读、目标搁死 → 提示词/模式（\`companion-self.ts\` 的 patterns、\`companion-life.ts\`）/ 未完成意向
- 有钱躺着等人递 → care 链 / 有没有“自己买/自己起”的路
- 时间、去处、谁来过对不上 → \`trace\` / \`presence\` / \`rooms\`
- 说了不该知道的（红楼梦、手机、文件）→ 时代表（\`companion-reckon.ts\`）
- “他扶了我/喂了我”式接触 → 设定 §52 的 \`imagined\`：看是话（\`heard\`）还是实事（\`act_done\`）
- 某人一天没有 trace → 是否休眠 / 没被 tick 到（\`companionTick\`）

## 八、不算疑点（省得你误报）

- **话里的肢体动作**（「抱抱」「亲亲」「我把手搭到你腕上」）＝**想象**（§52）。显析只传声——说这些话不违规；只有把碰触写成实事（\`act_done\`、改了她的身子）才算疑。她「脖子一紧、脸热」这类身体反应是真的（她自己的 felt），不算疑。
- **吃掉了就没有了**：\`act_done\` 吃灶上那口之后，稍后 \`act_failed\`「灶上没有现成的」＝正常（吃完了），不算矛盾；看 \`home.cookedWhat/cookedUntil\` 是不是被吃空。
- **干活型不算日子**：purpose=task（司墨、侦察兵、制片、剪辑、摄影、场记、美术、视频、编导…）不跑陪伴型 tick、没有欲望/身体——「一天没 trace / asleep / hunger 1」是正常，**不归你管**。
- **旧账宽看**：2026-12-18 12:10 之前（\`performSelfAct\` 倒地闸门修好之前）的“倒地还能做别的事”是已修的旧账，别当新疑。
- **话是话**：「我猜…」「我真希望…」不是事实断言，不算疑。

## 五、红线

- 不改世界、不发话、不送礼、不进流言、不进任何人的提示词；
- 她们不知道你（不在名册、不出现于 present / edges / places）；
- 只读、只记、只指认。
`

/** 世界侧目录（手册、判例、日报、时代表）。 */
export const baiguanWorldRootOf = (home: string = process.env.HOME ?? '/root'): string =>
  join(home, '.dsh', 'ui-copilot', 'world')

/** 陪伴型根目录（卷宗在这里）。 */
export const baiguanCompanionsRootOf = (home: string = process.env.HOME ?? '/root'): string =>
  join(home, '.dsh', 'ui-copilot', 'companions')

export const baiguanManualPath = (worldRoot: string): string => join(worldRoot, 'baiguan-manual.md')
export const baiguanCasebookPath = (worldRoot: string): string => join(worldRoot, 'baiguan-casebook.md')
export const baiguanDailyPath = (worldRoot: string, day: string): string =>
  join(worldRoot, `baiguan-daily-${day}.md`)

/** 本地日期键（YYYY-MM-DD，跟 tick 的 localDay 同一把尺）。 */
const localDayOf = (at: number): string => localDay(at)

const hhmm = (at: number): string => {
  const d = new Date(at)
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}

const stampOf = (at: number): string => `${localDayOf(at)} ${hhmm(at)}`

const truncate = (text: string, max: number): string => {
  const clean = text.replace(/\s+/g, ' ').trim()
  return clean.length <= max ? clean : `${clean.slice(0, max)}…`
}

/** 启动时（或首次写日报前）把手册落盘：文件缺才写，已有不动。 */
export async function ensureBaiguanManual(worldRoot: string): Promise<boolean> {
  const file = baiguanManualPath(worldRoot)
  if (existsSync(file)) return false
  await mkdir(worldRoot, { recursive: true })
  await writeFile(file, BAIGUAN_MANUAL_DEFAULT, 'utf8')
  return true
}

/** 读手册（文件缺 → 内置默认）。 */
export async function readBaiguanManual(worldRoot: string): Promise<string> {
  try {
    const text = await readFile(baiguanManualPath(worldRoot), 'utf8')
    if (text.trim() !== '') return text
  } catch { /* 文件缺 → 用内置默认 */ }
  return BAIGUAN_MANUAL_DEFAULT
}

/** 读判例本（没有就空串）。 */
export async function readBaiguanCasebook(worldRoot: string): Promise<string> {
  try {
    return await readFile(baiguanCasebookPath(worldRoot), 'utf8')
  } catch {
    return ''
  }
}

/** 一条卷宗痕迹（带 trace 的行号 id，可作凭据）。 */
export interface DossierTrace {
  readonly who: string
  readonly id: number
  readonly at: number
  readonly kind: string
  readonly summary: string
}

/** 一条屋里对话（带文件行号，可作凭据）。 */
export interface DossierRoomLine {
  readonly file: string
  readonly line: number
  readonly at: number
  readonly who: string
  readonly kind: string
  readonly text: string
}

/** 近 24 小时卷宗。 */
export interface Dossier {
  readonly now: number
  readonly companions: readonly string[]
  readonly traces: readonly DossierTrace[]
  readonly rooms: readonly DossierRoomLine[]
  readonly worldFiles: readonly string[]
  readonly era: string
  readonly doubts: readonly DossierTrace[]
  /** 拼给稗官看的整段卷宗（内嵌 trace#id / rooms/文件:行号 凭据）。 */
  readonly text: string
}

/** 卷宗里收哪些 trace（act_done / speak / heard / collapse / doubt + 少量辅助）。 */
const DOSSIER_KINDS = new Set([
  'act_done', 'speak', 'heard', 'collapse', 'doubt', 'act_failed', 'feel', 'journal',
])

interface RawTraceRow {
  readonly id: number
  readonly at: number
  readonly kind: string
  readonly summary: string
  readonly who?: string
}

/** **只读**打开她的 state.db（文件不存在就什么都不读；绝不建库、不写）。 */
function readCompanionDb(file: string): DatabaseSync | undefined {
  if (!existsSync(file)) return undefined
  try {
    return new DatabaseSync(file, { readOnly: true })
  } catch {
    /**
     * WAL 的库在没有 -shm 时只读连接可能打不开；退回普通连接——
     * 下面只跑 SELECT，**仍不写**（稗官只读）。
     */
    try {
      return new DatabaseSync(file)
    } catch {
      return undefined
    }
  }
}

function traceRowsOf(file: string, entity: string, from: number, until: number): RawTraceRow[] {
  const db = readCompanionDb(file)
  if (db === undefined) return []
  try {
    const rows = db.prepare(
      'SELECT id, at, kind, summary, who FROM trace WHERE entity = ? AND at >= ? AND at <= ? ORDER BY at DESC LIMIT ?',
    ).all(entity, from, until, 2000) as Array<Record<string, unknown>>
    return rows.map(row => ({
      id: Number(row.id),
      at: Number(row.at),
      kind: String(row.kind),
      summary: String(row.summary),
      ...(typeof row.who === 'string' && row.who !== '' ? { who: row.who } : {}),
    }))
  } catch {
    return []
  } finally {
    try { db.close() } catch { /* 已经关了 */ }
  }
}

function jsonColumnOf(file: string, table: 'life_state' | 'body_state', entity: string): string {
  const db = readCompanionDb(file)
  if (db === undefined) return ''
  try {
    const rows = db.prepare(`SELECT json FROM ${table} WHERE entity = ?`).all(entity) as Array<Record<string, unknown>>
    return typeof rows[0]?.json === 'string' ? String(rows[0].json) : ''
  } catch {
    return ''
  } finally {
    try { db.close() } catch { /* 已经关了 */ }
  }
}

async function discoverCompanions(companionsRoot: string): Promise<string[]> {
  try {
    const entries = await readdir(companionsRoot, { withFileTypes: true })
    return entries
      .filter(entry => entry.isDirectory() && entry.name !== 'world')
      .filter(entry => existsSync(join(companionsRoot, entry.name, 'state.db')))
      .map(entry => entry.name)
      .sort()
  } catch {
    return []
  }
}

/** `collectDossier` / `writeDaily` / `askBaiguan` 的入参（测试可换隔离的 HOME）。 */
export interface BaiguanOptions {
  readonly companionsRoot?: string
  readonly worldRoot?: string
  readonly home?: string
  /** 固定收哪些 companion（缺就从 companionsRoot 里找有 state.db 的目录）。 */
  readonly companions?: readonly string[]
}

const rootsOf = (options: BaiguanOptions): { readonly companionsRoot: string; readonly worldRoot: string } => {
  const home = options.home ?? process.env.HOME ?? '/root'
  return {
    companionsRoot: options.companionsRoot ?? baiguanCompanionsRootOf(home),
    worldRoot: options.worldRoot ?? baiguanWorldRootOf(home),
  }
}

/**
 * **汇总近 24 小时卷宗**（只读）。
 *
 * 收：各 companion 的 trace（带 SQLite 行号 id）、屋里对话（带 ndjson 行号）、
 * world/*.json、home/purse/promises/texts/skills/life_state/body_state、时代表。
 */
export async function collectDossier(now: number, options: BaiguanOptions = {}): Promise<Dossier> {
  const { companionsRoot, worldRoot } = rootsOf(options)
  const from = now - 24 * 60 * 60 * 1000
  const companions = options.companions !== undefined ? [...options.companions] : await discoverCompanions(companionsRoot)
  const traces: DossierTrace[] = []
  const roomLines: DossierRoomLine[] = []
  const worldFiles: string[] = []
  let era = ''
  const sections: string[] = []

  sections.push(`# 卷宗（近 24 小时 · ${stampOf(now)}）`)

  for (const who of companions) {
    const dir = join(companionsRoot, who)
    const dbFile = join(dir, 'state.db')
    const rows = traceRowsOf(dbFile, who, from, now)
      .filter(row => DOSSIER_KINDS.has(row.kind))
      .reverse()
      .slice(-80)
    for (const row of rows) {
      traces.push({ who, id: row.id, at: row.at, kind: row.kind, summary: row.summary })
    }
    const block: string[] = [`## ${who}`]
    for (const row of rows) {
      block.push(`- [t] trace#${row.id} ${stampOf(row.at)} ${row.kind}：${truncate(row.summary, 200)}${row.who === undefined ? '' : `（对 ${row.who}）`}`)
    }
    /** 屋子账 + 身上状态（只读文件 / 只读库）。 */
    for (const name of ['home.json', 'purse.json', 'promises.json', 'texts.json', 'skills.jsonl']) {
      try {
        const raw = await readFile(join(dir, name), 'utf8')
        if (raw.trim() !== '') block.push(`- [${name}] ${truncate(raw, 1200)}`)
      } catch { /* 没有就算了 */ }
    }
    const life = jsonColumnOf(dbFile, 'life_state', who)
    if (life !== '') block.push(`- [life_state] ${truncate(life, 1200)}`)
    const body = jsonColumnOf(dbFile, 'body_state', who)
    if (body !== '') block.push(`- [body_state] ${truncate(body, 1200)}`)
    if (block.length > 1) sections.push(block.join('\n'))
  }

  /** 屋里当众说的话（world/rooms/*.ndjson，带文件行号）。 */
  try {
    const roomsDir = join(companionsRoot, 'world', 'rooms')
    const files = (await readdir(roomsDir)).filter(name => name.endsWith('.ndjson')).sort()
    const lines: string[] = []
    for (const file of files) {
      const raw = await readFile(join(roomsDir, file), 'utf8')
      const all = raw.split('\n')
      const picked: string[] = []
      all.forEach((line, index) => {
        if (line.trim() === '') return
        try {
          const row = JSON.parse(line) as { at?: unknown; who?: unknown; kind?: unknown; text?: unknown; to?: unknown }
          if (typeof row.at !== 'number' || row.at < from || row.at > now) return
          if (typeof row.who !== 'string' || typeof row.text !== 'string') return
          const lineNo = index + 1
          roomLines.push({
            file, line: lineNo, at: row.at, who: row.who,
            kind: typeof row.kind === 'string' ? row.kind : 'say', text: row.text,
          })
          const to = typeof row.to === 'string' && row.to !== '' ? `（对 ${row.to}）` : ''
          picked.push(`- rooms/${file}:${lineNo} ${stampOf(row.at)} ${row.who}${to}：${truncate(row.text, 160)}`)
        } catch { /* 坏行跳过 */ }
      })
      if (picked.length > 0) lines.push(`### rooms/${file}`, ...picked.slice(-80))
    }
    if (lines.length > 0) sections.push(`## 屋里对话\n${lines.join('\n')}`)
  } catch { /* 没 rooms 目录就算了 */ }

  /** 世界账 world/*.json（地点·债·边·流言·guest·ledger…）。 */
  try {
    const worldDir = join(companionsRoot, 'world')
    const files = (await readdir(worldDir)).filter(name => name.endsWith('.json')).sort()
    for (const file of files) {
      try {
        const raw = await readFile(join(worldDir, file), 'utf8')
        if (raw.trim() === '') continue
        worldFiles.push(file)
      } catch { /* 跳过 */ }
    }
  } catch { /* 没 world 目录就算了 */ }
  if (worldFiles.length > 0) {
    const lines: string[] = []
    for (const file of worldFiles) {
      try {
        const raw = await readFile(join(companionsRoot, 'world', file), 'utf8')
        lines.push(`### world/${file}`, `- ${truncate(raw, 1600)}`)
      } catch { /* 跳过 */ }
    }
    if (lines.length > 0) sections.push(`## 世界账\n${lines.join('\n')}`)
  }

  /** 时代表（顶层 worldRoot）。 */
  try {
    let raw = await readFile(join(worldRoot, 'era-table.json'), 'utf8')
    if (raw.trim() !== '') {
      era = raw
      sections.push(`## 时代表\n- world/era-table.json：${truncate(raw, 2000)}`)
    }
  } catch { /* 对账器还没上就算了 */ }

  const doubts = traces.filter(row => row.kind === 'doubt')
  if (doubts.length > 0) {
    sections.push(`## 对账器疑点（doubt）\n${doubts.map(row => `- trace#${row.id} ${stampOf(row.at)} ${row.who}：${truncate(row.summary, 160)}`).join('\n')}`)
  }

  sections.push(`（卷宗总计：trace ${traces.length} 条 / 屋里话 ${roomLines.length} 条 / 世界账文件 ${worldFiles.length} 个 / doubt ${doubts.length} 条 / 时代表 ${era === '' ? '缺' : '有'}）`)
  return { now, companions, traces, rooms: roomLines, worldFiles, era, doubts, text: sections.join('\n\n') }
}

/** 调 LLM 的那只手（生产走 metaCall；测试可换 mock）。 */
export type BaiguanCall = (request: {
  readonly label: string
  readonly actor: string
  readonly system: string
  readonly user: string
}) => Promise<string>

export interface BaiguanRunOptions extends BaiguanOptions {
  readonly call?: BaiguanCall
}

const requireCall = (options: BaiguanRunOptions): BaiguanCall => {
  if (options.call === undefined) throw new Error('baiguan-call-required')
  return options.call
}

/** 把模型写的日报收成固定三节（缺标题/节就补占位，不编案卷）。 */
export function normalizeDaily(raw: string, day: string): string {
  let text = raw.trim().replace(/^```[a-zA-Z]*\s*/u, '').replace(/```\s*$/u, '').trim()
  if (!/^#\s*隐缠序日报/mu.test(text)) text = `# 隐缠序日报 · ${day}\n\n${text}`
  const sections: readonly [string, string][] = [
    ['故事', '（今日未写故事）'],
    ['案卷', '（今日无案卷）'],
    ['拿不准', '（无）'],
  ]
  for (const [name, fallback] of sections) {
    if (!new RegExp(`^##\\s*${name}`, 'mu').test(text)) {
      text = `${text}\n\n## ${name}\n${fallback}`
    }
  }
  return `${text}\n`
}

const dailySystemPrompt = (manual: string, casebook: string): string => [
  manual,
  '',
  '## 判例（casebook）',
  casebook.trim() === '' ? '（空）' : casebook.trim(),
].join('\n')

const dailyUserPrompt = (dossierText: string, day: string): string => [
  dossierText,
  '',
  `请按《稗官手册》写今天的《隐缠序日报》（${day}）。`,
  '必须有 `# 隐缠序日报 · ' + day + '`、`## 故事`、`## 案卷`、`## 拿不准` 三节。',
  '',
  '**「## 故事」不是流水账：当一篇小小说来写**（400–800 字，2–4 段）。',
  '  · 从一个场景切进去（几点、哪间屋、谁先怎样）；有景、有人、有动作、有原话、有转折；',
  '  · 人物的话照卷宗原话引（加引号）；环境/时辰只用卷宗里有的（雪、冷、天黑、灯芯干着……），没有的**不许编**；',
  '  · **故事正文里不许夹 [t3862]、[r…] 这类编号**（那是案卷的凭据；故事写给人听）；出处只写在案卷的「凭」里；不许逐条把卷宗抄一遍，不许写成“谁几点做了什么”；',
  '  · 笔法是说书人的、小说家的：短句、白描、留白、节拍；**写给人听，不是写给人查**。',
  '**「## 案卷」冷、准、一条一条；「## 拿不准」照实写。**',
  '每条案卷写：`- 【红|黄】[B-' + day.replace(/-/g, '') + '-NN] 谁+哪里不对 · 凭：trace#… 或 rooms/文件:行号「原话」 · 为什么不对（一句）`。',
  '拿不到凭据的写「拿不准」；不判对错、不写该怎么改、别编。',
].join('\n')

/** 《隐缠序日报》写盘结果。 */
export interface DailyResult {
  readonly day: string
  readonly path: string
  readonly text: string
  readonly overwritten: boolean
}

/**
 * **写今天的《隐缠序日报》**：手册 + 判例 + 卷宗 → LLM → `world/baiguan-daily-<day>.md`。
 * 同日已写则覆盖（`overwritten=true`）。
 */
export async function writeDaily(now: number, options: BaiguanRunOptions = {}): Promise<DailyResult> {
  const { companionsRoot, worldRoot } = rootsOf(options)
  const call = requireCall(options)
  const day = localDayOf(now)
  const path = baiguanDailyPath(worldRoot, day)
  const overwritten = existsSync(path)
  const manual = await readBaiguanManual(worldRoot)
  const casebook = await readBaiguanCasebook(worldRoot)
  const dossier = await collectDossier(now, { ...options, companionsRoot, worldRoot })
  const raw = await call({
    label: '稗官日报',
    actor: 'baiguan',
    system: dailySystemPrompt(manual, casebook),
    user: dailyUserPrompt(dossier.text, day),
  })
  const text = normalizeDaily(raw, day)
  await mkdir(worldRoot, { recursive: true })
  await writeFile(path, text, 'utf8')
  return { day, path, text, overwritten }
}

/** 答老板问的结果。 */
export interface AskResult {
  readonly answer: string
}

/**
 * **答老板问**：手册 + 判例 + 今日日报 + 近 24h 卷宗 → 一句带出处的答案。
 * 只读、不改任何账。
 */
export async function askBaiguan(q: string, now: number, options: BaiguanRunOptions = {}): Promise<AskResult> {
  const { companionsRoot, worldRoot } = rootsOf(options)
  const call = requireCall(options)
  const day = localDayOf(now)
  const manual = await readBaiguanManual(worldRoot)
  const casebook = await readBaiguanCasebook(worldRoot)
  const daily = await (async (): Promise<string> => {
    try {
      return await readFile(baiguanDailyPath(worldRoot, day), 'utf8')
    } catch {
      return ''
    }
  })()
  const dossier = await collectDossier(now, { ...options, companionsRoot, worldRoot })
  const system = [
    manual,
    '',
    '## 判例（casebook）',
    casebook.trim() === '' ? '（空）' : casebook.trim(),
    '',
    `## 今日日报（${day}）`,
    daily.trim() === '' ? '（今日尚未写）' : daily.trim(),
    '',
    dossier.text,
    '',
    '## 回答要求',
    '只答这隐缠序世界的事。**每句都要带出处**（trace#id / rooms/文件:行号 / world/文件 原话片段）；',
    '拿不准就说拿不准，不要编；只指认，不判对错、不教世界怎么改、不改任何账。',
  ].join('\n')
  const raw = await call({ label: '稗官答问', actor: 'baiguan', system, user: q })
  const answer = raw.trim()
  /** 兜底：模型没写出处时，明说依据是卷宗（不编具体条号）。 */
  const cited = /(trace#\d+|rooms\/[^\s:]+:\d+|world\/[^\s]+|baiguan-daily-\d{4}-\d{2}-\d{2}\.md|卷宗)/u.test(answer)
  return { answer: cited || answer === '' ? answer : `${answer}\n（出处：近 24 小时卷宗）` }
}

/** 志馆页面要的数据（今日日报 + 往期清单）。 */
export interface BaiguanView {
  readonly today: string
  readonly day: string
  readonly days: readonly string[]
  readonly report: string
  readonly exists: boolean
  readonly manualExists: boolean
}

/** 列出 `world/baiguan-daily-*.md` 并读指定的那一篇（默认今天）。 */
export async function readBaiguanView(worldRoot: string, requestedDay: string, now: number): Promise<BaiguanView> {
  const today = localDayOf(now)
  const days: string[] = []
  try {
    const names = await readdir(worldRoot)
    for (const name of names) {
      const hit = /^baiguan-daily-(\d{4}-\d{2}-\d{2})\.md$/u.exec(name)
      if (hit !== null) days.push(hit[1] ?? '')
    }
  } catch { /* 目录还没建 */ }
  days.sort((left, right) => right.localeCompare(left))
  const day = /^\d{4}-\d{2}-\d{2}$/u.test(requestedDay) ? requestedDay : today
  let report = ''
  try {
    report = await readFile(baiguanDailyPath(worldRoot, day), 'utf8')
  } catch { /* 今天还没写 */ }
  return {
    today, day, days,
    report,
    exists: report.trim() !== '',
    manualExists: existsSync(baiguanManualPath(worldRoot)),
  }
}

const escapeHtml = (text: string): string =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

/** `/copilot/baiguan` 静态页（页面名叫「志馆」）。 */
export function renderBaiguanHtml(view: BaiguanView): string {
  const list = view.days.length === 0
    ? '<li>（还没有往期）</li>'
    : view.days.map(day => `<li><a href="/copilot/baiguan?day=${encodeURIComponent(day)}">${escapeHtml(day)}</a>${day === view.today ? '（今天）' : ''}</li>`).join('')
  const reportBlock = view.exists
    ? `<pre id="bg-report">${escapeHtml(view.report)}</pre>`
    : `<p id="bg-none">${escapeHtml(view.day)} 还没有日报${view.day === view.today ? '；点「现在写一篇」，或等 22:00 后自动写。' : ''}</p>`
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<title>稗官 · 志馆</title>
<style>
body{font-family:system-ui,-apple-system,"PingFang SC","Microsoft YaHei",sans-serif;margin:24px;background:#f6f2e8;color:#2b2a26}
h1{font-size:22px;margin:0 0 4px}
.sub{color:#6b6558;font-size:13px;margin-bottom:16px}
.card{background:#fffdf7;border:1px solid #d9d0bd;border-radius:10px;padding:16px;margin:14px 0;box-shadow:0 1px 3px rgba(0,0,0,.05)}
pre{white-space:pre-wrap;word-break:break-word;line-height:1.65;margin:0}
button{font:inherit;padding:7px 14px;border-radius:8px;border:1px solid #b9a98a;background:#f3ead6;cursor:pointer}
button:disabled{opacity:.55;cursor:default}
input{font:inherit;padding:7px 10px;border:1px solid #b9a98a;border-radius:8px;width:min(560px,72vw);background:#fffdf7}
a{color:#6b4f1d}
#bg-answer{white-space:pre-wrap;line-height:1.6;margin-top:10px}
</style>
</head>
<body>
<h1>稗官 · 志馆</h1>
<div class="sub">只读、只记、只指认——看这个世界的账，不动这个世界的账。她们不知道这里。</div>

<div class="card">
  <h2 style="margin:0 0 8px;font-size:16px">《隐缠序日报》 · ${escapeHtml(view.day)}</h2>
  ${reportBlock}
  <div style="margin-top:12px"><button id="bg-write">现在写一篇</button> <span id="bg-write-note" class="sub"></span></div>
</div>

<div class="card">
  <h2 style="margin:0 0 8px;font-size:16px">往期日报</h2>
  <ul>${list}</ul>
</div>

<div class="card">
  <h2 style="margin:0 0 8px;font-size:16px">问稗官</h2>
  <input id="bg-q" placeholder="问这个世界的一件事，例：王语嫣今天为什么饿着？">
  <button id="bg-ask">问稗官</button>
  <div id="bg-answer"></div>
</div>

<script>
(function () {
  var askBtn = document.getElementById("bg-ask");
  var writeBtn = document.getElementById("bg-write");
  var q = document.getElementById("bg-q");
  var answer = document.getElementById("bg-answer");
  var note = document.getElementById("bg-write-note");
  if (askBtn) {
    askBtn.addEventListener("click", function () {
      var text = q && q.value ? q.value.trim() : "";
      if (!text) { if (answer) answer.textContent = "先写一句要问的。"; return; }
      askBtn.disabled = true;
      if (answer) answer.textContent = "稗官翻卷宗中…";
      fetch("/copilot/baiguan/ask", {
        method: "POST", credentials: "same-origin",
        headers: {"content-type": "application/json"},
        body: JSON.stringify({q: text})
      }).then(function (r) { return r.json(); }).then(function (data) {
        askBtn.disabled = false;
        if (answer) answer.textContent = data && data.ok ? data.answer : ((data && data.error) || "没答上来。");
      }).catch(function () {
        askBtn.disabled = false;
        if (answer) answer.textContent = "没答上来。";
      });
    });
  }
  if (writeBtn) {
    writeBtn.addEventListener("click", function () {
      writeBtn.disabled = true;
      if (note) note.textContent = "稗官正在写…";
      fetch("/copilot/baiguan/daily", {
        method: "POST", credentials: "same-origin",
        headers: {"content-type": "application/json"}, body: "{}"
      }).then(function (r) { return r.json(); }).then(function (data) {
        writeBtn.disabled = false;
        if (data && data.ok) {
          if (note) note.textContent = "写好了，正在刷新…";
          location.reload();
        } else if (note) note.textContent = (data && data.error) || "没写成。";
      }).catch(function () {
        writeBtn.disabled = false;
        if (note) note.textContent = "没写成。";
      });
    });
  }
})();
</script>
</body>
</html>`
}
