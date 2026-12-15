/**
 * 她的状态与流水，进库。
 *
 * ## 为什么现在才做
 *
 * 这套东西最初是"给老板看的陪伴功能"，状态落在 `life.json` 里；
 * 后来记忆接了 Neo4j 和 Chroma，**但那是"记忆"，不是"状态"和"流水"**：
 *
 * | 东西 | 形态 | 该放哪 |
 * |---|---|---|
 * | 她记得的事（说过什么、信什么、世界规则） | 语义检索 | 图 / 向量库 |
 * | 她此刻是什么样（life/body） | 单实体状态 | 库（事务） |
 * | 发生过什么（trace/journal/反思/承诺） | 事件流水，按时序扫 | 库（表 + 索引） |
 *
 * 前两轮我把 `body.json` 照抄成文件，还继续用"读全量 + 覆盖写"追加 trace——
 * 结果就是今天那次数据事故：**一整天 276 条痕迹掉到 179 条**，
 * 19:35 到 20:19 那一整场的 feel 全没了。不是磁盘坏了，是我自己把文件写断了。
 *
 * ## 用什么库
 *
 * `node:sqlite`（Node 22 自带，无需额外依赖、无需凭据）。
 * 本机的 PostgreSQL 在跑，但**我们从来没接过它**——没有账号密码，
 * 也没有任何一处代码指向它。所以"一切都是数据库"这个说法，
 * 对记忆是成立的，对状态和流水从来没成立过。这是债，不是设计。
 *
 * 选 SQLite 而不是 PG 的理由：
 * - 无凭据，立刻能用（PG 这条路现在走不通，硬上要先解决认证）；
 * - 事务 + WAL，解决"并发覆盖"和"写一半断掉"这两个真问题；
 * - SQL 可查，能回答"今天她一共被踩了几次边界"这种跨轮问题（文件做不了）；
 * - 单文件，备份就是把文件拷走。
 *
 * 一条边界：**世界设定（places.json / role.json）继续留在文件里**。
 * 那些要人读、要能 diff、要能进 git——进库反而不便。
 */
import { DatabaseSync } from 'node:sqlite'
import { dirname } from 'node:path'
import { mkdirSync } from 'node:fs'

/** 库里的表。以后加表都往这里加，启动时 `CREATE TABLE IF NOT EXISTS` 一次性建好。 */
const SCHEMA = `
PRAGMA journal_mode = WAL;
PRAGMA synchronous = NORMAL;
PRAGMA busy_timeout = 3000;
PRAGMA foreign_keys = ON;

/** 痕迹：她身上发生过的事，按时序扫。 */
CREATE TABLE IF NOT EXISTS trace (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  entity TEXT NOT NULL,
  at INTEGER NOT NULL,
  kind TEXT NOT NULL,
  summary TEXT NOT NULL,
  payload TEXT,
  /*
   * **这句话是谁跟她说的。**
   *
   * 2026-11-23 23:15 加的。原来只有 entity（她的名字），
   * 同一句"我累了"是 A 说的还是 B 说的，库里看不出来——
   * 于是她只有一个人际关系，加第二个人，两个人的话会记成一个人说的。
   *
   * 旧数据没有这一列，NULL 一律当主人（那时候确实只有一个人）。
   */
  who TEXT
);
CREATE INDEX IF NOT EXISTS trace_entity_at ON trace (entity, at);
CREATE INDEX IF NOT EXISTS trace_kind_at ON trace (kind, at);
CREATE INDEX IF NOT EXISTS trace_entity_who_at ON trace (entity, who, at);

/** 日记：一天一段，按她自己的话写。 */
CREATE TABLE IF NOT EXISTS journal (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  entity TEXT NOT NULL,
  day TEXT NOT NULL,
  at INTEGER NOT NULL,
  clock TEXT NOT NULL,
  text TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS journal_entity_day ON journal (entity, day);

/** 反思：她自己回头看出来的结论。只增不改，"改主意"是新写一条并标旧的 superseded。 */
CREATE TABLE IF NOT EXISTS reflection (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  entity TEXT NOT NULL,
  at INTEGER NOT NULL,
  kind TEXT NOT NULL,
  body TEXT NOT NULL,
  cited TEXT,
  extra TEXT,
  superseded INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS reflection_entity_at ON reflection (entity, at);

/**
 * 工作记忆：**认知层的心脏**。
 *
 * 人的记忆分三层：感觉缓冲 → 工作记忆（七来个槽）→ 长时记忆。
 * 这套系统以前只有一头一尾：长期记忆在图里，眼前的在上下文窗口里，
 * 中间那层是空的——所以"她刚才在想什么"根本不存在，每次检索都是换一个脑子。
 * 这里补的就是中间那层：**有限个槽，按显著度抢位，抢不过就被挤出去。**
 */
CREATE TABLE IF NOT EXISTS workmem (
  entity TEXT NOT NULL,
  slot INTEGER NOT NULL,
  content TEXT NOT NULL,
  salience REAL NOT NULL,
  source TEXT NOT NULL,
  at INTEGER NOT NULL,
  PRIMARY KEY (entity, slot)
);

/**
 * 生活状态：**一整块 JSON 存一行**。
 *
 * 为什么不拆成列：状态字段还在长（今天光身体就加了十几项），
 * 每加一项就改一次 schema，迟早改出事故。
 * 拆列的好处（能按字段查）由下面那张 emotion_sample 补上——
 * 真正需要"按时间看曲线"的只有情绪，那就单独存一张窄表。
 */
CREATE TABLE IF NOT EXISTS life_state (
  entity TEXT PRIMARY KEY,
  at INTEGER NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  json TEXT NOT NULL
);

/** 身体同理：整块存，字段随她长。 */
CREATE TABLE IF NOT EXISTS body_state (
  entity TEXT PRIMARY KEY,
  at INTEGER NOT NULL,
  json TEXT NOT NULL
);

/**
 * 情绪采样：**时间序列**，一行一个点。
 *
 * 这张表是为了回答"她这一周怎么走过来的"——
 * 整块 JSON 存不下这种问题，文件更存不下。
 */
CREATE TABLE IF NOT EXISTS emotion_sample (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  entity TEXT NOT NULL,
  at INTEGER NOT NULL,
  pleasure REAL NOT NULL,
  arousal REAL NOT NULL,
  dominance REAL NOT NULL,
  source TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS emotion_entity_at ON emotion_sample (entity, at);

-- 身体采样：激素、欲望、生理的即时数值。
--
-- 老板 2026-12-13 22:06："我们当初给 agent 设计了负责的身体激素参数的消长机制，
-- 我觉不出来起作用啊，切脉的时候能不能把身体各个参数的即时变化曲线也调出来。"
--
-- 他说得对——在这之前，body_state 只有一行（当前快照），
-- 于是"激素在消长"这件事谁也看不见：她说完那句话时皮质醇是多少、和半小时前差多少，
-- 全都没有留痕。看不见变化，就等于没有变化。
--
-- 存整块 JSON（不给每个激素建一列）：指标会加会改，建列等于每次都要迁移。
CREATE TABLE IF NOT EXISTS body_sample (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  entity TEXT NOT NULL,
  at INTEGER NOT NULL,
  json TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS body_entity_at ON body_sample (entity, at);

/** 预测：她每轮顺手猜一下他接下来会做什么，下一轮对账。误差就是"惊讶"的来源。 */
CREATE TABLE IF NOT EXISTS prediction (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  entity TEXT NOT NULL,
  at INTEGER NOT NULL,
  text TEXT NOT NULL,
  settled_at INTEGER,
  error REAL,
  matched INTEGER
);
CREATE INDEX IF NOT EXISTS prediction_open ON prediction (entity, settled_at);
`

const databases = new Map<string, DatabaseSync>()

/**
 * 打开（或复用）一个库。
 *
 * 同步 API 是有意的：这些写入小到微秒级，异步反而给了"并发覆盖"的机会。
 * WAL 模式让读不挡写，`busy_timeout` 让多进程同时开也不至于立刻报错。
 *
 * @param file - 库文件绝对路径。
 * @returns 同一个路径永远返回同一个句柄。
 */
export function stateDb(file: string): DatabaseSync {
  const cached = databases.get(file)
  if (cached !== undefined) return cached
  mkdirSync(dirname(file), { recursive: true })
  const db = new DatabaseSync(file)
  db.exec(SCHEMA)
  databases.set(file, db)
  return db
}

/** 关掉（测试用；运行期不需要）。 */
export function closeDb(file: string): void {
  const cached = databases.get(file)
  if (cached === undefined) return
  try { cached.close() } catch { /* 已经关了就算了 */ }
  databases.delete(file)
}

/* ------------------------------------------------------------------ *
 * 痕迹
 * ------------------------------------------------------------------ */

export interface TraceRow {
  readonly at: number
  readonly kind: string
  readonly summary: string
  readonly payload?: unknown
  /** 这句话是谁跟她说的。不传就是主人（旧调用方和旧数据都是这个意思）。 */
  readonly who?: string | undefined
}

/**
 * 老库补列。
 *
 * `CREATE TABLE IF NOT EXISTS` 对已经存在的表不起作用——库里已经有 trace 表了，
 * 新加的 `who` 列不会自动出现。所以每次开库时查一遍列，缺了就 `ALTER`。
 *
 * 这是 SQLite 的常规做法：加列是廉价的（只改元数据），不用重建表。
 */
function ensureWhoColumn(db: DatabaseSync): void {
  const cols = db.prepare('PRAGMA table_info(trace)').all() as Array<{ name?: string }>
  if (cols.some(col => col.name === 'who')) return
  try {
    db.exec('ALTER TABLE trace ADD COLUMN who TEXT')
  } catch { /* 并发开库时另一个进程刚加过，忽略 */ }
}

export function insertTrace(db: DatabaseSync, entity: string, row: TraceRow): void {
  ensureWhoColumn(db)
  db.prepare('INSERT INTO trace (entity, at, kind, summary, payload, who) VALUES (?, ?, ?, ?, ?, ?)')
    .run(
      entity,
      row.at,
      row.kind,
      row.summary,
      row.payload === undefined ? null : JSON.stringify(row.payload),
      row.who ?? null,
    )
}

export function selectTrace(
  db: DatabaseSync,
  entity: string,
  sinceAt: number,
  now: number,
  limit = 5_000,
  /** 只取某个人相关的（省略就全取；可给一组——同一个人的新旧写法）。 */
  who?: string | readonly string[],
): TraceRow[] {
  ensureWhoColumn(db)
  /**
   * **取窗口里最近的，不是最早的。**
   *
   * 跟 `selectReflections` 同一个毛病（2026-12-14 19:5x 一并改）：
   * `ORDER BY at ASC LIMIT 5000` 一旦窗口里超过五千条，被挤掉的是**最新**那批——
   * 她却刚好在找"刚才发生了什么"。王语嫣的 trace 已经 5860 条，离撞线只差一个长窗口。
   * 先倒序取最新，再翻正：调用方照旧按时间正序拿。
   */
  const whoList = who === undefined ? undefined : (typeof who === 'string' ? [who] : [...who])
  const rows = (whoList === undefined
    ? db.prepare(
      'SELECT at, kind, summary, payload, who FROM trace WHERE entity = ? AND at >= ? AND at <= ? ORDER BY at DESC LIMIT ?',
    ).all(entity, sinceAt, now, limit)
    : db.prepare(
      `SELECT at, kind, summary, payload, who FROM trace WHERE entity = ? AND who IN (${whoList.map(() => '?').join(', ')}) AND at >= ? AND at <= ? ORDER BY at DESC LIMIT ?`,
    ).all(entity, ...whoList, sinceAt, now, limit)) as Array<Record<string, unknown>>
  rows.reverse()
  return rows.map(row => {
    const payload = row.payload
    let parsed: unknown
    if (typeof payload === 'string') {
      try { parsed = JSON.parse(payload) } catch { parsed = undefined }
    }
    return {
      at: Number(row.at),
      kind: String(row.kind),
      summary: String(row.summary),
      ...(parsed === undefined ? {} : { payload: parsed }),
      ...(typeof row.who === 'string' && row.who !== '' ? { who: row.who } : {}),
    }
  })
}

/* ------------------------------------------------------------------ *
 * 日记
 * ------------------------------------------------------------------ */

export function insertJournal(
  db: DatabaseSync,
  entity: string,
  day: string,
  at: number,
  clock: string,
  text: string,
): void {
  db.prepare('INSERT INTO journal (entity, day, at, clock, text) VALUES (?, ?, ?, ?, ?)')
    .run(entity, day, at, clock, text)
}

export function selectJournal(db: DatabaseSync, entity: string, day: string): string {
  const rows = db.prepare('SELECT clock, text FROM journal WHERE entity = ? AND day = ? ORDER BY at ASC')
    .all(entity, day) as Array<Record<string, unknown>>
  if (rows.length === 0) return ''
  return `# ${day}\n\n${rows.map(row => `- ${String(row.clock)} ${String(row.text)}`).join('\n')}\n`
}

/** 最近几天写过日记的日子（新的在前）。 */
export function recentJournalDays(db: DatabaseSync, entity: string, limit = 5): string[] {
  const rows = db.prepare('SELECT day, MAX(at) AS last FROM journal WHERE entity = ? GROUP BY day ORDER BY last DESC LIMIT ?')
    .all(entity, limit) as Array<Record<string, unknown>>
  return rows.map(row => String(row.day))
}

/* ------------------------------------------------------------------ *
 * 反思
 * ------------------------------------------------------------------ */

export interface ReflectionRow {
  readonly at: number
  readonly kind: string
  readonly body: string
  readonly cited: readonly number[]
  readonly extra?: Readonly<Record<string, unknown>>
  readonly superseded?: boolean
}

export function insertReflection(db: DatabaseSync, entity: string, row: ReflectionRow): void {
  db.prepare('INSERT INTO reflection (entity, at, kind, body, cited, extra, superseded) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(
      entity, row.at, row.kind, row.body,
      JSON.stringify(row.cited),
      row.extra === undefined ? null : JSON.stringify(row.extra),
      row.superseded === true ? 1 : 0,
    )
}

export function selectReflections(db: DatabaseSync, entity: string, limit = 300): ReflectionRow[] {
  /**
   * **取最近的，不是最早的。**
   *
   * 2026-12-14 19:5x 查出来的：原来 `ORDER BY at ASC LIMIT 300`。
   * 黄蓉的反思已经攒到 386 条——**最近 86 条从她眼前消失了**：
   * 她自己新写下的判断，反而回不到自己身上（"先想一个人"写的那几句白写了）。
   *
   * 先按时间倒序取最近的 300 条，再翻正——调用方照旧按时间正序拿。
   */
  const rows = db.prepare(
    'SELECT at, kind, body, cited, extra, superseded FROM reflection WHERE entity = ? ORDER BY at DESC, id DESC LIMIT ?',
  ).all(entity, limit) as Array<Record<string, unknown>>
  rows.reverse()
  return rows.map(row => {
    let cited: number[] = []
    try { cited = JSON.parse(String(row.cited ?? '[]')) as number[] } catch { cited = [] }
    let extra: Record<string, unknown> | undefined
    if (typeof row.extra === 'string') {
      try { extra = JSON.parse(row.extra) as Record<string, unknown> } catch { extra = undefined }
    }
    return {
      at: Number(row.at),
      kind: String(row.kind),
      body: String(row.body),
      cited,
      ...(extra === undefined ? {} : { extra }),
      superseded: Number(row.superseded) === 1,
    }
  })
}

/** 把某几条标成被取代（"改主意"是新增 + 标旧，不删）。 */
export function markSuperseded(db: DatabaseSync, entity: string, atList: readonly number[]): void {
  const stmt = db.prepare('UPDATE reflection SET superseded = 1 WHERE entity = ? AND at = ?')
  for (const at of atList) stmt.run(entity, at)
}

/** 整本重写：只在"标记取代"时用，走事务，不会写一半。 */
export function rewriteReflections(
  db: DatabaseSync,
  entity: string,
  rows: readonly ReflectionRow[],
): void {
  db.exec('BEGIN')
  try {
    db.prepare('DELETE FROM reflection WHERE entity = ?').run(entity)
    for (const row of rows) insertReflection(db, entity, row)
    db.exec('COMMIT')
  } catch (error) {
    db.exec('ROLLBACK')
    throw error
  }
}

/* ------------------------------------------------------------------ *
 * 工作记忆
 * ------------------------------------------------------------------ */

export interface WorkSlot {
  readonly slot: number
  readonly content: string
  readonly salience: number
  readonly source: string
  readonly at: number
}

export function readWorkmem(db: DatabaseSync, entity: string): WorkSlot[] {
  const rows = db.prepare('SELECT slot, content, salience, source, at FROM workmem WHERE entity = ? ORDER BY slot ASC')
    .all(entity) as Array<Record<string, unknown>>
  return rows.map(row => ({
    slot: Number(row.slot),
    content: String(row.content),
    salience: Number(row.salience),
    source: String(row.source),
    at: Number(row.at),
  }))
}

/** 整块替换（七个槽一起换，走事务）。 */
export function writeWorkmem(db: DatabaseSync, entity: string, slots: readonly WorkSlot[]): void {
  db.exec('BEGIN')
  try {
    db.prepare('DELETE FROM workmem WHERE entity = ?').run(entity)
    const stmt = db.prepare('INSERT INTO workmem (entity, slot, content, salience, source, at) VALUES (?, ?, ?, ?, ?, ?)')
    for (const slot of slots) stmt.run(entity, slot.slot, slot.content, slot.salience, slot.source, slot.at)
    db.exec('COMMIT')
  } catch (error) {
    db.exec('ROLLBACK')
    throw error
  }
}

/* ------------------------------------------------------------------ *
 * 预测
 * ------------------------------------------------------------------ */

export function insertPrediction(db: DatabaseSync, entity: string, at: number, text: string): void {
  db.prepare('INSERT INTO prediction (entity, at, text) VALUES (?, ?, ?)').run(entity, at, text)
}

/** 还没对账的那条（最近一条）。 */
export function openPrediction(db: DatabaseSync, entity: string): { readonly at: number; readonly text: string } | null {
  const row = db.prepare(
    'SELECT at, text FROM prediction WHERE entity = ? AND settled_at IS NULL ORDER BY at DESC LIMIT 1',
  ).get(entity) as Record<string, unknown> | undefined
  if (row === undefined) return null
  return { at: Number(row.at), text: String(row.text) }
}

export function settlePrediction(
  db: DatabaseSync,
  entity: string,
  at: number,
  error: number,
  matched: boolean,
  now: number,
): void {
  db.prepare('UPDATE prediction SET settled_at = ?, error = ?, matched = ? WHERE entity = ? AND at = ?')
    .run(now, error, matched ? 1 : 0, entity, at)
}

/** 最近的预测误差（给认知层判断"他是不是比我想的更冷/更热"）。 */
export function recentPredictionError(db: DatabaseSync, entity: string, limit = 5): number[] {
  const rows = db.prepare(
    'SELECT error FROM prediction WHERE entity = ? AND error IS NOT NULL ORDER BY at DESC LIMIT ?',
  ).all(entity, limit) as Array<Record<string, unknown>>
  return rows.map(row => Number(row.error)).filter(value => Number.isFinite(value))
}

/* ------------------------------------------------------------------ *
 * 迁移：把以前散在文件里的东西搬进库
 * ------------------------------------------------------------------ */

export interface MigrateReport {
  readonly trace: number
  readonly journal: number
  readonly reflection: number
  readonly skipped: boolean
}

/**
 * 把某个实体目录下的旧文件导入库。
 *
 * 三条规矩：
 * 一、**只导一次**：库里这张表已经有这个实体的数据，就直接跳过（不然每次启动都翻倍）；
 * 二、**坏的跳过，不中断**：旧 trace 里本来就有半截行，那是上一版写坏的，不能因此把整天的记录都丢；
 * 三、**旧文件不删**：迁移是可以重来的，删了就真没了。要不要清理由人定。
 *
 * @param dir - 这个实体的目录（`companions/<名>`）。
 * @param entity - 实体名。
 * @returns 各表导入了多少条；`skipped` 表示库里已有数据、这次什么也没做。
 */
export function migrateEntityFromFiles(
  db: DatabaseSync,
  dir: string,
  entity: string,
  readText: (path: string) => string,
  listDir: (path: string) => readonly string[],
  exists: (path: string) => boolean,
): MigrateReport {
  const count = db.prepare('SELECT COUNT(*) AS n FROM trace WHERE entity = ?').get(entity) as { n: number }
  const hasTrace = Number(count.n) > 0
  if (hasTrace) return { trace: 0, journal: 0, reflection: 0, skipped: true }

  let trace = 0
  const traceDir = `${dir}/trace`
  if (exists(traceDir)) {
    for (const file of listDir(traceDir)) {
      if (!file.endsWith('.ndjson')) continue
      for (const line of readText(`${traceDir}/${file}`).split('\n')) {
        if (line.trim() === '') continue
        try {
          const row = JSON.parse(line) as { at?: unknown; kind?: unknown; summary?: unknown; payload?: unknown }
          if (typeof row.at !== 'number' || typeof row.kind !== 'string') continue
          insertTrace(db, entity, {
            at: row.at,
            kind: row.kind,
            summary: typeof row.summary === 'string' ? row.summary : '',
            ...(row.payload === undefined ? {} : { payload: row.payload }),
          })
          trace += 1
        } catch {
          /* 上一版写坏的半行，跳过 */
        }
      }
    }
  }

  let journal = 0
  const journalDir = `${dir}/journal`
  if (exists(journalDir)) {
    for (const file of listDir(journalDir)) {
      if (!file.endsWith('.md')) continue
      const day = file.replace(/\.md$/, '')
      for (const line of readText(`${journalDir}/${file}`).split('\n')) {
        const match = /^-\s+(\d{1,2}:\d{2})\s+(.*)$/.exec(line.trim())
        if (match === null) continue
        const clock = match[1] ?? ''
        const stamp = Date.parse(`${day}T${clock.length === 4 ? `0${clock}` : clock}:00`) || Date.now()
        insertJournal(db, entity, day, stamp, clock, match[2] ?? '')
        journal += 1
      }
    }
  }

  let reflection = 0
  const reflectFile = `${dir}/reflections.ndjson`
  if (exists(reflectFile)) {
    for (const line of readText(reflectFile).split('\n')) {
      if (line.trim() === '') continue
      try {
        const row = JSON.parse(line) as Record<string, unknown>
        if (typeof row.text !== 'string' || typeof row.at !== 'number') continue
        const extra: Record<string, unknown> = {}
        for (const key of ['target', 'regard', 'meta', 'trust', 'guard', 'debt', 'when', 'then', 'aim']) {
          if (row[key] !== undefined) extra[key] = row[key]
        }
        insertReflection(db, entity, {
          at: row.at,
          kind: String(row.kind ?? 'self'),
          body: row.text,
          cited: Array.isArray(row.cited) ? (row.cited as number[]) : [],
          ...(Object.keys(extra).length === 0 ? {} : { extra }),
          ...(row.superseded === true ? { superseded: true } : {}),
        })
        reflection += 1
      } catch {
        /* 同上 */
      }
    }
  }

  return { trace, journal, reflection, skipped: false }
}


/* ------------------------------------------------------------------ *
 * 单实体状态：整块 JSON，一行一个实体
 * ------------------------------------------------------------------ */

/** 读一整块状态；库里没有就是 null。 */
export function readStateJson(db: DatabaseSync, table: 'life_state' | 'body_state', entity: string): string | null {
  const row = db.prepare(`SELECT json FROM ${table} WHERE entity = ?`).get(entity) as { json?: unknown } | undefined
  return typeof row?.json === 'string' ? row.json : null
}

/**
 * 写一整块状态。
 *
 * **UPSERT 是原子的**：要么整块换成新的，要么一点都不变——
 * 不会出现"文件写了一半，她一半是新的一半是旧的"。
 * `at` 由调用方给（就是她状态的 `updatedAt`），不在这里取 `Date.now()`，
 * 免得"写的时候"和"状态说的时刻"对不上。
 */
export function writeStateJson(
  db: DatabaseSync,
  table: 'life_state' | 'body_state',
  entity: string,
  at: number,
  json: string,
): void {
  if (table === 'life_state') {
    db.prepare(
      'INSERT INTO life_state (entity, at, json) VALUES (?, ?, ?) '
      + 'ON CONFLICT(entity) DO UPDATE SET at = excluded.at, json = excluded.json',
    ).run(entity, at, json)
    return
  }
  db.prepare(
    'INSERT INTO body_state (entity, at, json) VALUES (?, ?, ?) '
    + 'ON CONFLICT(entity) DO UPDATE SET at = excluded.at, json = excluded.json',
  ).run(entity, at, json)
}

/** 记一个情绪采样点。`source` 说明这个点是怎么来的：自己报的 / 心跳推的 / 睡着落的。 */
export function sampleEmotion(
  db: DatabaseSync,
  entity: string,
  at: number,
  pad: { readonly pleasure: number; readonly arousal: number; readonly dominance: number },
  source: string,
): void {
  db.prepare('INSERT INTO emotion_sample (entity, at, pleasure, arousal, dominance, source) VALUES (?, ?, ?, ?, ?, ?)')
    .run(entity, at, pad.pleasure, pad.arousal, pad.dominance, source)
}

/** 一段时间里的情绪曲线（按时间正序），用来回答"她这几天怎么走的"。 */
export function emotionCurve(
  db: DatabaseSync,
  entity: string,
  sinceAt: number,
  until: number,
): Array<{ at: number; pleasure: number; arousal: number; dominance: number; source: string }> {
  const rows = db.prepare(
    'SELECT at, pleasure, arousal, dominance, source FROM emotion_sample '
    + 'WHERE entity = ? AND at >= ? AND at <= ? ORDER BY at ASC',
  ).all(entity, sinceAt, until) as Array<Record<string, unknown>>
  return rows.map(row => ({
    at: Number(row.at),
    pleasure: Number(row.pleasure),
    arousal: Number(row.arousal),
    dominance: Number(row.dominance),
    source: String(row.source),
  }))
}

/**
 * 记一个身体采样点。
 *
 * **只保留最近两天**：曲线是给"她刚才怎么变的"看的，不是档案。
 * 一天约 2880 个点（跟情绪采样同频），两天约 6 MB，删起来不心疼。
 */
export function sampleBody(db: DatabaseSync, entity: string, at: number, json: string): void {
  /**
   * **20 秒一个点就够。**
   *
   * 实测（2026-12-13 22:5x）：`writeBody` 约 3 秒一次，一分钟就落 29 个点，
   * 而同一分钟内所有数值的 Δ 都是 0.000——**采样比变化快一个数量级**，
   * 多出来的点只是把同一条直线画得更密。
   *
   * 20 秒一个点：4 小时 720 个点，两天约 8600 个点（不到 3 MB），
   * 而曲线的形状一点没丢——真正会动的是"分钟到小时"这个尺度。
   */
  const last = db.prepare('SELECT at FROM body_sample WHERE entity = ? ORDER BY at DESC LIMIT 1')
    .get(entity) as { at?: unknown } | undefined
  const lastAt = typeof last?.at === 'number' ? last.at : 0
  if (at - lastAt < 20_000) return
  db.prepare('INSERT INTO body_sample (entity, at, json) VALUES (?, ?, ?)').run(entity, at, json)
  db.prepare('DELETE FROM body_sample WHERE entity = ? AND at < ?').run(entity, at - 2 * 24 * 3_600_000)
}

/** 一段时间里的身体曲线（按时间正序）。 */
export function bodyCurve(
  db: DatabaseSync,
  entity: string,
  sinceAt: number,
  until: number,
): Array<{ at: number; value: Record<string, unknown> }> {
  const rows = db.prepare('SELECT at, json FROM body_sample WHERE entity = ? AND at >= ? AND at <= ? ORDER BY at ASC')
    .all(entity, sinceAt, until) as Array<Record<string, unknown>>
  const out: Array<{ at: number; value: Record<string, unknown> }> = []
  for (const row of rows) {
    try {
      out.push({ at: Number(row.at), value: JSON.parse(String(row.json)) as Record<string, unknown> })
    } catch {
      /* 坏点跳过——一条脏数据不该让整条曲线没有 */
    }
  }
  return out
}
