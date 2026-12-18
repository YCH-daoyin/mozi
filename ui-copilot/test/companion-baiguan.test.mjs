import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  BAIGUAN_MANUAL_DEFAULT,
  askBaiguan,
  baiguanCasebookPath,
  baiguanDailyPath,
  baiguanManualPath,
  collectDossier,
  ensureBaiguanManual,
  normalizeDaily,
  readBaiguanManual,
  readBaiguanView,
  renderBaiguanHtml,
  writeDaily,
} from '../lib/companion-baiguan.js'
import { appendTrace } from '../lib/companion-life.js'
import { seedPlacesIfEmpty } from '../lib/companion-place.js'
import { SELF_PARTS } from '../lib/companion-self.js'
import { CONTEXT_PARTS } from '../lib/context-map.js'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const NOW = new Date(2026, 11, 18, 12, 0, 0).getTime()
const DAY = '2026-12-18'

const tempDir = (prefix) => mkdtemp(join(tmpdir(), `baiguan-${prefix}-`))
const read = (rel) => readFile(join(ROOT, rel), 'utf8')

async function seedWorld() {
  const home = await tempDir('home')
  const companionsRoot = join(home, '.dsh', 'ui-copilot', 'companions')
  const worldRoot = join(home, '.dsh', 'ui-copilot', 'world')
  const dir = join(companionsRoot, '王语嫣')
  await mkdir(join(companionsRoot, 'world', 'rooms'), { recursive: true })
  await mkdir(dir, { recursive: true })
  await mkdir(worldRoot, { recursive: true })
  await writeFile(join(dir, 'home.json'), JSON.stringify({ water: 4, rice: 2, firewood: 1 }), 'utf8')
  await writeFile(join(dir, 'purse.json'), JSON.stringify({ coins: 7, silver: 0, bits: 0 }), 'utf8')
  await writeFile(join(companionsRoot, 'world', 'debts.json'), JSON.stringify([{ id: 'd1', lender: '黄蓉', borrower: '王语嫣', amount: 5, repaidAt: 0 }]), 'utf8')
  await writeFile(join(companionsRoot, 'world', 'rooms', 'home.ndjson'), [
    JSON.stringify({ at: NOW - 500, who: '王语嫣', kind: 'say', text: '水缸见底了。' }),
    JSON.stringify({ at: NOW - 30 * 3600_000, who: '王语嫣', kind: 'say', text: '很久以前的话' }),
    '{坏行',
  ].join('\n') + '\n', 'utf8')
  await writeFile(join(worldRoot, 'era-table.json'), JSON.stringify({ entries: [{ term: '红楼梦', has: '宋无', source: '测试' }] }), 'utf8')
  await writeFile(join(worldRoot, 'baiguan-casebook.md'), '- 2026-12-17 [B-20261217-01] 裁定：合理 · 老板：算不得错\n', 'utf8')
  await appendTrace(companionsRoot, '王语嫣', { at: NOW - 2000, kind: 'doubt', summary: '对不上：你说「我读过红楼梦」——时代表：宋无「红楼梦」' })
  await appendTrace(companionsRoot, '王语嫣', { at: NOW - 1000, kind: 'act_done', summary: '买柴，花了十二文' })
  await appendTrace(companionsRoot, '王语嫣', { at: NOW - 30 * 3600_000, kind: 'act_done', summary: '三十小时前的旧事' })
  return { home, companionsRoot, worldRoot }
}

test('BZ-01 手册：启动缺文件就落盘；已有不动；默认照 docs 抄', async () => {
  const worldRoot = await tempDir('manual')
  try {
    assert.equal(await ensureBaiguanManual(worldRoot), true)
    const wrote = await readFile(baiguanManualPath(worldRoot), 'utf8')
    assert.equal(wrote, BAIGUAN_MANUAL_DEFAULT)
    assert.equal(await ensureBaiguanManual(worldRoot), false)
    await writeFile(baiguanManualPath(worldRoot), '改过的\n', 'utf8')
    assert.equal(await ensureBaiguanManual(worldRoot), false)
    assert.equal(await readBaiguanManual(worldRoot), '改过的\n')
    /** 默认手册跟 docs 那一份一致（照抄）。 */
    const docs = await readFile(join(ROOT, 'docs', '稗官手册.md'), 'utf8')
    assert.equal(BAIGUAN_MANUAL_DEFAULT.trim(), docs.trim())
    /** 文件缺时读手册用内置默认（不写盘）。 */
    const empty = await tempDir('manual-empty')
    try {
      assert.equal(await readBaiguanManual(empty), BAIGUAN_MANUAL_DEFAULT)
      assert.equal(existsSync(baiguanManualPath(empty)), false)
    } finally { await rm(empty, { recursive: true, force: true }) }
  } finally {
    await rm(worldRoot, { recursive: true, force: true })
  }
})

test('BZ-02 卷宗：近 24h trace（带 trace#id）/rooms 行号/world json/时代表/doubt', async () => {
  const { home, companionsRoot, worldRoot } = await seedWorld()
  try {
    const dossier = await collectDossier(NOW, {
      companionsRoot, worldRoot, companions: ['王语嫣'],
    })
    assert.deepEqual(dossier.companions, ['王语嫣'])
    assert.ok(dossier.traces.some(row => row.kind === 'act_done' && row.summary.includes('买柴')))
    assert.ok(dossier.traces.some(row => row.kind === 'doubt'))
    assert.ok(!dossier.traces.some(row => row.summary.includes('三十小时前')), '24h 之外的旧 trace 不进')
    assert.equal(dossier.doubts.length, 1)
    const act = dossier.traces.find(row => row.kind === 'act_done')
    assert.ok(typeof act.id === 'number' && act.id > 0, 'trace 带 SQLite 行号 id')
    assert.ok(dossier.text.includes(`trace#${act.id}`), '卷宗里写得出 trace#id')
    assert.ok(dossier.text.includes('trace#') && dossier.text.includes('act_done'))
    assert.ok(dossier.text.includes('home.json') && dossier.text.includes('"water":4') || dossier.text.includes('water'))
    assert.ok(dossier.text.includes('world/debts.json') && dossier.text.includes('黄蓉'))
    assert.ok(dossier.text.includes('rooms/home.ndjson:1'))
    assert.ok(!dossier.text.includes('很久以前的话'), '24h 之前的屋里话不进')
    assert.ok(dossier.text.includes('era-table.json') && dossier.text.includes('红楼梦'))
    assert.equal(dossier.rooms[0]?.file, 'home.ndjson')
    assert.equal(dossier.rooms[0]?.line, 1)
    assert.ok(dossier.text.includes('对账器疑点') && dossier.text.includes('doubt'))
    /** 再收一次：没有写任何东西（只读）。 */
    const again = await collectDossier(NOW, { companionsRoot, worldRoot, companions: ['王语嫣'] })
    assert.equal(again.traces.length, dossier.traces.length)
  } finally {
    await rm(home, { recursive: true, force: true })
  }
})

const SAMPLE_DAILY = `# 隐缠序日报 · 2026-12-18
## 故事
王语嫣在屋里说水缸见底了。[t1]
## 案卷
- 【红】[B-20261218-01] 王语嫣说缸里有水，账上是空的 · 凭：\`trace#1\`「水缸见底了」 · 为什么不对：home.json 里 water=0
## 拿不准
- 她为什么没去打水——卷宗里看不出来。
`

test('BZ-03 写日报：prompt = 手册 + 判例 + 卷宗；落盘三节齐、带编号轻重凭据', async () => {
  const { home, companionsRoot, worldRoot } = await seedWorld()
  try {
    const calls = []
    const result = await writeDaily(NOW, {
      companionsRoot, worldRoot, companions: ['王语嫣'],
      call: async (request) => { calls.push(request); return SAMPLE_DAILY },
    })
    assert.equal(calls.length, 1)
    assert.equal(calls[0].actor, 'baiguan')
    assert.match(calls[0].system, /你是\*\*稗官\*\*/)
    assert.match(calls[0].system, /裁定：合理/, '判例进 prompt')
    assert.match(calls[0].user, /trace#\d+/, '卷宗进 prompt')
    assert.match(calls[0].user, /隐缠序日报/)
    assert.equal(result.day, DAY)
    assert.equal(result.overwritten, false)
    assert.equal(result.path, baiguanDailyPath(worldRoot, DAY))
    const saved = await readFile(result.path, 'utf8')
    assert.equal(saved, result.text)
    for (const heading of ['# 隐缠序日报 · 2026-12-18', '## 故事', '## 案卷', '## 拿不准']) {
      assert.ok(saved.includes(heading), heading)
    }
    assert.match(saved, /【红】\[B-20261218-01\]/)
    assert.match(saved, /凭：[^\n]*trace#\d+/)
    assert.match(saved, /为什么不对/)
  } finally {
    await rm(home, { recursive: true, force: true })
  }
})

test('BZ-04 normalizeDaily：缺的节补占位；同日重写 overwritten=true', async () => {
  const bare = normalizeDaily('## 故事\n只有一句话。', DAY)
  assert.ok(bare.includes('# 隐缠序日报 · 2026-12-18'))
  assert.ok(bare.includes('## 故事') && bare.includes('## 案卷') && bare.includes('## 拿不准'))

  const { home, companionsRoot, worldRoot } = await seedWorld()
  try {
    const options = { companionsRoot, worldRoot, companions: ['王语嫣'], call: async () => SAMPLE_DAILY }
    const first = await writeDaily(NOW, options)
    assert.equal(first.overwritten, false)
    const second = await writeDaily(NOW + 60_000, options)
    assert.equal(second.overwritten, true)
  } finally {
    await rm(home, { recursive: true, force: true })
  }
})

test('BZ-05 答老板问：prompt 带手册/判例/今日日报/卷宗；mock 回答带出处', async () => {
  const { home, companionsRoot, worldRoot } = await seedWorld()
  try {
    await writeFile(baiguanDailyPath(worldRoot, DAY), SAMPLE_DAILY, 'utf8')
    let seen
    const result = await askBaiguan('王语嫣今天为什么饿着？', NOW, {
      companionsRoot, worldRoot, companions: ['王语嫣'],
      call: async (request) => {
        seen = request
        return '王语嫣说水缸见底了，home 里水只剩 4 瓢（trace#1 / home.json）。'
      },
    })
    assert.ok(seen !== undefined)
    assert.equal(seen.label, '稗官答问')
    assert.equal(seen.user, '王语嫣今天为什么饿着？')
    assert.match(seen.system, /你是\*\*稗官\*\*/)
    assert.match(seen.system, /裁定：合理/)
    assert.match(seen.system, /隐缠序日报 · 2026-12-18/)
    assert.match(seen.system, /trace#\d+/)
    assert.match(result.answer, /trace#1/)
    /** 模型没写出处时，兜底写明依据是卷宗（不编条号）。 */
    const fallback = await askBaiguan('她怎么了？', NOW, {
      companionsRoot, worldRoot, companions: ['王语嫣'],
      call: async () => '她今天没出门。',
    })
    assert.match(fallback.answer, /（出处：近 24 小时卷宗）/)
  } finally {
    await rm(home, { recursive: true, force: true })
  }
})

test('BZ-06 志馆页：今日日报 + 往期清单 + 问稗官 + 现在写一篇；HTML 转义', async () => {
  const { home, worldRoot } = await seedWorld()
  try {
    await writeFile(baiguanDailyPath(worldRoot, '2026-12-17'), '# 隐缠序日报 · 2026-12-17\n## 故事\n昨天的事。\n', 'utf8')
    await writeFile(baiguanDailyPath(worldRoot, DAY), '# 隐缠序日报 · 2026-12-18\n## 故事\n<script>坏</script>\n', 'utf8')
    const view = await readBaiguanView(worldRoot, '', NOW)
    assert.equal(view.today, DAY)
    assert.equal(view.day, DAY)
    assert.equal(view.exists, true)
    assert.deepEqual(view.days, [DAY, '2026-12-17'])
    const other = await readBaiguanView(worldRoot, '2026-12-17', NOW)
    assert.match(other.report, /昨天的事/)
    const html = renderBaiguanHtml(view)
    assert.ok(html.includes('志馆'))
    assert.ok(html.includes('问稗官'))
    assert.ok(html.includes('现在写一篇'))
    assert.ok(html.includes('隐缠序日报 · 2026-12-18'))
    assert.ok(html.includes('/copilot/baiguan?day=2026-12-17'))
    assert.ok(!html.includes('<script>坏</script>'))
    assert.ok(html.includes('&lt;script&gt;坏&lt;/script&gt;'))
  } finally {
    await rm(home, { recursive: true, force: true })
  }
})

test('BZ-07 红线：稗官模块没有对世界的写调用，也不进名册', async () => {
  const source = await read('src/companion-baiguan.ts')
  for (const forbidden of [
    'appendTrace(', 'writeLife(', 'writeHome(', 'giftTo(', 'writePresence(', 'writeWorld(',
    'appendWorldEvent(', 'sayInRoom(', 'writeTasks(', 'writePurse(', 'readRegistry(',
  ]) {
    assert.ok(!source.includes(forbidden), `稗官不该有 ${forbidden}`)
  }
  assert.ok(source.includes('readOnly: true'), '读她的库是只读连接')
  /** places 里没有志馆。 */
  const root = await tempDir('places')
  try {
    const places = await seedPlacesIfEmpty(root)
    assert.ok(!places.some(place => place.name.includes('志馆') || place.id.includes('baiguan')))
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('BZ-08 接线（源码）：路由 / 定时 / 启动落手册；提示词段数不动', async () => {
  const index = await read('src/index.ts')
  assert.match(index, /path: '\/copilot\/baiguan'/)
  assert.match(index, /path: '\/copilot\/baiguan\/ask'/)
  assert.match(index, /path: '\/copilot\/baiguan\/daily'/)
  assert.match(index, /renderBaiguanHtml\(view\)/)
  assert.match(index, /res\.writeHead\(200, \{[\s\S]{0,200}text\/html/)
  assert.match(index, /askBaiguan\(q\.slice\(0, 2000\), Date\.now\(\)/)
  assert.match(index, /sendJson\(res, 200, \{ ok: true, answer: result\.answer \}\)/)
  assert.match(index, /writeDaily\(Date\.now\(\)/)
  assert.match(index, /sendJson\(res, 200, \{ ok: true, day: result\.day/)
  /** 启动时落手册；tick 里 22:00 后异步写、失败只记日志。 */
  assert.match(index, /ensureBaiguanManual\(BAIGUAN_WORLD_ROOT\)/)
  assert.match(index, /maybeBaiguanDaily\(now\)/)
  assert.match(index, /new Date\(now\)\.getHours\(\) < 22/)
  assert.match(index, /baiguan\.daily-failed/)
  /** 没有把稗官注册进名册 / 当成 Entity。 */
  assert.ok(!/name:\s*['"]稗官['"]/.test(index))
  assert.ok(!/id:\s*['"]baiguan['"]/.test(index))
  /** 不碰提示词段数。 */
  assert.equal(SELF_PARTS.length, 62)
  assert.equal(CONTEXT_PARTS.length, 80)
})
