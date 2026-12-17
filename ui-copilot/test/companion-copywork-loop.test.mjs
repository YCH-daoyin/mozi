/**
 * **把"没柴没处弄、没钱没处挣"那个环补上**（2026-12-17，老板点头、红队复核）。
 *
 * 王语嫣那一轮之后查出来三处真断：
 * 一、`ACTIONS` 里没有 `copy`——接活与交稿之间少一步，"抄三段"永远做不到，工钱拿不到；
 *    交稿那 20~30 文原来直接 `purse.coins + pay` 凭空加，还混在 `paid` 里被后面当"花掉"扣回去；
 * 二、米铺/菜市的 `does` 没写"买柴"，她不知道哪儿有柴；老世界的 places.json 也没人补；
 * 三、缺柴又没钱时，care-chain 只把人送到米铺 `buyWood` → 一句"找不开"就死在柜前；
 * 四、她嘴里的"城边捡枯枝"世上没有这个动作、没有那个地方。
 *
 * 这一组守四件：抄一段（并把工钱从书铺账上划）、地方写上买柴、
 * 渡口拾柴（不花钱、二十分钟、两把）、缺柴缺钱先去金银铺换钱。
 */
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'

import {
  ACTIONS,
  actionCatalogue,
  actionNamed,
  actionOf,
  actionsAt,
  lackErrand,
} from '../lib/companion-actions.js'
import { seedPlacesIfEmpty } from '../lib/companion-place.js'
import { changeAtShop, readPurse, seedPurse, writePurse } from '../lib/companion-money.js'
import { appendTrace, readPromises } from '../lib/companion-life.js'
import { EMPTY_LEDGER, readLedger, transfer, writeLedger } from '../lib/companion-ledger.js'
import { registerCompanionTools } from '../lib/companion-tools.js'

const ROOT = join(fileURLToPath(new URL('.', import.meta.url)), '..')
const NOW = new Date('2026-12-17T10:00:00+08:00').getTime()

/** 造一只"她"：人就在书铺、身上两锭银零文钱、书铺柜上二百文。 */
const makeHer = async () => {
  const root = await mkdtemp(join(tmpdir(), 'copywork-'))
  const tools = new Map()
  const ctx = { tools: { register: def => { tools.set(def.name, def); return () => {} } } }
  const deps = { roster: async () => ['妲己'], root: () => root, entityOf: async () => '妲己' }
  registerCompanionTools(ctx, deps)
  await writePurse(root, '妲己', seedPurse(NOW))
  await mkdir(join(root, 'world'), { recursive: true })
  await writeFile(join(root, 'world', 'presence.json'), JSON.stringify({
    '妲己': { place: 'bookshop', since: NOW, why: '去做抄一段', until: 0, from: 'room' },
  }), 'utf8')
  const seeded = transfer(EMPTY_LEDGER, {
    from: 'outside', to: 'shop:bookshop', amount: 200, kind: 'walkin', memo: '开店的底本', at: NOW,
  })
  assert.equal(seeded.ok, true)
  await writeLedger(root, seeded.ledger)
  return { root, act: tools.get('act'), exec: { agent: { id: 'a' } }, done: () => rm(root, { recursive: true, force: true }) }
}

test('CW-01 动作表补上「抄一段」与「拾柴」：一个在书铺，一个在渡口', () => {
  const copy = actionOf('copy')
  assert.ok(copy !== undefined, 'ACTIONS 里必须有 id=copy 这一条')
  assert.equal(copy.name, '抄一段')
  assert.deepEqual(copy.where, ['bookshop'])
  assert.equal(actionNamed('抄一段')?.id, 'copy')
  assert.ok(actionsAt('bookshop').some(row => row.id === 'copy'), '书铺里做得成抄一段')
  assert.match(actionCatalogue(), /抄一段/)
  assert.ok(ACTIONS.some(row => row.id === 'copy'))

  const pick = actionOf('pickWood')
  assert.ok(pick !== undefined, 'ACTIONS 里必须有 id=pickWood 这一条')
  assert.equal(pick.name, '拾柴')
  assert.deepEqual(pick.where, ['ferry'])
  assert.equal(pick.cost ?? 0, 0, '拾柴不花钱')
  assert.equal(pick.minutes, 20)
  assert.equal(pick.gain?.firewood, 2)
  assert.equal(actionNamed('城边捡枯枝')?.id, 'pickWood')
})

test('CW-02 米铺、菜市的地方说明写了「买柴（十二文六把）」，渡口写了「拾柴（两把）」', async () => {
  const root = await mkdtemp(join(tmpdir(), 'places-new-'))
  try {
    const places = await seedPlacesIfEmpty(root)
    const grain = places.find(row => row.id === 'grain')
    const market = places.find(row => row.id === 'market')
    const ferry = places.find(row => row.id === 'ferry')
    assert.ok(grain?.does?.some(one => one.includes('买柴') && one.includes('十二文六把')))
    assert.ok(market?.does?.some(one => one.includes('买柴') && one.includes('十二文六把')))
    assert.ok(ferry?.does?.some(one => one.includes('拾柴')))
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('CW-03 老世界的 places.json 也补上这几条 does：只加缺的，原有的一字不动', async () => {
  const root = await mkdtemp(join(tmpdir(), 'places-old-'))
  try {
    await mkdir(join(root, 'world'), { recursive: true })
    await writeFile(join(root, 'world', 'places.json'), JSON.stringify([
      { id: 'grain', name: '米铺', note: '老样子', public: true, does: ['买米', '我加的一条'] },
    ]), 'utf8')
    const places = await seedPlacesIfEmpty(root)
    const grain = places.find(row => row.id === 'grain')
    assert.ok(grain?.does?.includes('我加的一条'), '她自己添的那条不能被改掉')
    assert.ok(grain?.does?.includes('买米'), '原有的不能被删')
    assert.ok(grain?.does?.some(one => one.includes('买柴')), '缺的「买柴」要补进来')
    const ferry = places.find(row => row.id === 'ferry')
    assert.ok(ferry?.does?.some(one => one.includes('拾柴')), '新地方也带着拾柴')
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('CW-04 抄稿换钱走通：接活 → 抄三段 → 交稿 → 20~30 文到账，钱从书铺账上划', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: NOW })
  const her = await makeHer()
  try {
    const take = await her.act.execute({ what: '接抄书的活' }, her.exec)
    assert.equal(take.ok, true)
    assert.match(take.line, /三天/)

    const early = await her.act.execute({ what: '交抄稿' }, her.exec)
    assert.match(early.line, /才抄了 0 段/, '没抄完交不上去')

    let last = ''
    for (let i = 1; i <= 3; i += 1) {
      const one = await her.act.execute({ what: '抄一段' }, her.exec)
      assert.equal(one.ok, true)
      assert.match(one.line, /抄/)
      last = one.line
    }
    assert.match(last, /最后一段抄完/)

    const hand = await her.act.execute({ what: '交抄稿' }, her.exec)
    assert.equal(hand.ok, true)
    const purse = await readPurse(her.root, '妲己', NOW)
    assert.ok(purse.coins >= 20 && purse.coins <= 30, `工钱该落在 20~30 文，实际 ${purse.coins}`)
    assert.equal(purse.silver, 2, '整银没动')

    const ledger = await readLedger(her.root)
    const wage = ledger.entries.find(row => row.kind === 'wage')
    assert.ok(wage !== undefined, '账上要有一笔工钱')
    assert.equal(wage.from, 'shop:bookshop')
    assert.equal(wage.to, 'her')
    assert.equal(wage.amount, purse.coins)
    assert.equal(ledger.accounts['shop:bookshop'], 200 - purse.coins, '柜上少的正好是她拿到的')
    assert.equal(ledger.accounts.her, purse.coins)

    const promises = await readPromises(her.root, '妲己')
    assert.equal(promises.length, 1)
    assert.ok((promises[0].doneAt ?? 0) > 0, '交完稿，那件应下的事要销掉')
  } finally {
    await rm(her.root, { recursive: true, force: true })
  }
})

test('CW-05 缺柴缺钱时下一站是金银铺换钱；有钱就去米铺买柴', () => {
  const poor = lackErrand('firewood', { coins: 0, silver: 2 })
  assert.equal(poor.place, 'goldsmith')
  assert.equal(poor.act, 'exchange')
  assert.match(poor.why, /去取/)

  const rich = lackErrand('firewood', { coins: 667, silver: 0 })
  assert.equal(rich.place, 'grain')
  assert.equal(rich.act, 'buyWood')

  const broke = lackErrand('firewood', { coins: 0, silver: 0 })
  assert.equal(broke.place, 'grain', '没有整银就不白跑金银铺')
  assert.equal(broke.act, 'buyWood')

  assert.equal(lackErrand('water', { coins: 0, silver: 0 }).place, 'well')
  assert.equal(lackErrand('rice', { coins: 0, silver: 0 }).act, 'buyRice')
})

test('CW-06 金银铺换钱落盘：一两整银铰成铜钱（没问过价 600，问过 770），钱袋与银数都对', async () => {
  const root = await mkdtemp(join(tmpdir(), 'exchange-'))
  try {
    await writePurse(root, '妲己', seedPurse(NOW))
    const first = await changeAtShop(root, '妲己', NOW)
    assert.equal(first.ok, true)
    const afterOne = await readPurse(root, '妲己', NOW)
    assert.equal(afterOne.silver, 1)
    assert.equal(afterOne.coins, 600)

    await appendTrace(root, '妲己', {
      at: NOW, kind: 'act_done', summary: '问价', payload: { knows: 'silver-rate' },
    })
    const second = await changeAtShop(root, '妲己', NOW)
    assert.equal(second.ok, true)
    const afterTwo = await readPurse(root, '妲己', NOW)
    assert.equal(afterTwo.silver, 0)
    assert.equal(afterTwo.coins, 600 + 700, '问过行情按市面的价（SILVER_RATE.market 700）；短陌那句只是掌柜话里的说法')

    const empty = await changeAtShop(root, '妲己', NOW)
    assert.equal(empty.ok, false, '没有整银就换不出来')
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('CW-07 care-chain 接上了：index 里缺料走 lackErrand、金银铺那一步走 changeAtShop', async () => {
  const source = await readFile(join(ROOT, 'src', 'index.ts'), 'utf8')
  assert.match(source, /lackErrand\(lack, mineNow\)/)
  assert.match(source, /changeAtShop\(COMPANION_LIFE_ROOT, entityId, now\)/)
  assert.match(source, /companion\.care-exchange/)
})
