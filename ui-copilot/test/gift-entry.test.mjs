/**
 * **送礼物通道接进隐缠序世界**（2026-12-17 红队派活，老板 17:04 定）。
 *
 * 后端两条路一直在（GET /copilot/expert/goods、POST /copilot/expert/gift），
 * 老专家页（ExpertChat）也接过；老板用的世界（`world-page` 屋里说话条）与
 * 新对话框（`EntityChat`）没有入口。这一组守三件：
 * - 点 🎁 能拿到这世上 8 样货（含名字、价、一句 line）；
 * - 选一样送出去，POST 的 body 恰好是 `{ expertId, goods }`；
 * - 两个界面都接上了，而且屋里不止一个人时先让老板点谁（不默认第一个）。
 */
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'

import { GOODS } from '../lib/companion-goods.js'
import { GIFT_GOODS_PATH, GIFT_POST_PATH, loadGoods, sendGift } from '../src/client/gift.js'

const ROOT = join(fileURLToPath(new URL('.', import.meta.url)), '..')

test('G-01 点 🎁 拿到这世上 8 样货：GET /copilot/expert/goods', async () => {
  const calls = []
  const answer = {
    ok: true,
    goods: GOODS.map(row => ({ id: row.id, name: row.name, unit: row.unit, price: row.price, line: row.line })),
  }
  const goods = await loadGoods(async (url, options) => {
    calls.push({ url, options })
    return { json: async () => answer }
  })
  assert.equal(GIFT_GOODS_PATH, '/copilot/expert/goods')
  assert.equal(calls.length, 1)
  assert.equal(calls[0].url, '/copilot/expert/goods')
  assert.equal(calls[0].options.credentials, 'same-origin')
  assert.equal(goods.length, 8, `这世上该有 8 样货，实际 ${goods.length}`)
  for (const row of goods) {
    assert.equal(typeof row.name, 'string')
    assert.equal(typeof row.price, 'number')
    assert.equal(typeof row.line, 'string')
  }
})

test('G-02 选一样送出去：POST /copilot/expert/gift，body 恰好 { expertId, goods }', async () => {
  const seen = []
  const said = await sendGift('王语嫣', 'rice', async (url, options) => {
    seen.push({ url, options })
    return { json: async () => ({ ok: true, line: '米铺老陈上楼来，把一袋米搁下，说是一位先生托他带的。六碗米倒进米袋，袋口重新扎上。' }) }
  })
  assert.equal(GIFT_POST_PATH, '/copilot/expert/gift')
  assert.equal(seen.length, 1)
  assert.equal(seen[0].url, '/copilot/expert/gift')
  assert.equal(seen[0].options.method, 'POST')
  assert.equal(seen[0].options.headers['content-type'], 'application/json')
  assert.deepEqual(JSON.parse(seen[0].options.body), { expertId: '王语嫣', goods: 'rice' })
  assert.match(said, /米铺老陈/)
})

test('G-03 没送成 / 网络挂了：原话回一行，不自己编、不知道送谁就不发', async () => {
  const refused = await sendGift('王语嫣', 'unicorn', async () => ({ json: async () => ({ ok: false, line: '这世上没有这样东西。' }) }))
  assert.equal(refused, '这世上没有这样东西。')
  const bad = await sendGift('王语嫣', 'rice', async () => ({ json: async () => ({ ok: false, error: 'missing: expertId / goods' }) }))
  assert.equal(bad, 'missing: expertId / goods')
  const down = await sendGift('王语嫣', 'rice', async () => { throw new Error('offline') })
  assert.equal(down, '没送成。')
  let touched = 0
  const noOne = await sendGift('', 'rice', async () => { touched += 1; return { json: async () => ({}) } })
  assert.equal(noOne, '没送成。')
  assert.equal(touched, 0, '不知道送给谁就别发请求')
})

test('G-04 两个界面都接上了：world-page 屋里说话条 + EntityChat composerLeft', async () => {
  const world = await readFile(join(ROOT, 'src', 'world-page.ts'), 'utf8')
  assert.match(world, /id="room-gift"/, '屋里说话条旁边要有 🎁')
  assert.ok(world.includes('/copilot/expert/goods') && world.includes('/copilot/expert/gift'), '屋里走同两条后端路')
  assert.match(world, /expertId:\s*giftTarget,\s*goods:\s*goodsId/, 'POST 的 body 是 { expertId, goods }')
  assert.match(world, /giftOthers\.length === 1 \? giftOthers\[0\] : null/, '屋里不止一个人时先让老板点谁，不默认第一个')

  const chat = await readFile(join(ROOT, 'src', 'client', 'EntityChat.jsx'), 'utf8')
  assert.match(chat, /data-ui-copilot="gift-toggle"/, 'EntityChat 的 composerLeft 要有 🎁')
  assert.match(chat, /active !== 'shopkeeper'/, '只给世界里的人（不是鲁班/shopkeeper）')
  assert.match(chat, /sendGift\(active, goodsId\)/, 'expertId 用 active')
  assert.match(chat, /loadGoods\(\)/, '走同一个 loadGoods')
})

/**
 * **老板真正聊天的屋子页是 RoomChat**（2026-12-17 红队更正）。
 * 上一轮把入口接去了 world-page（旧 HTML 世界页）与 EntityChat；
 * 主应用里 `room !== ''` 整页渲染的是这个组件——它的 composer 原来只有 input + 「说」。
 */
test('G-05 RoomChat 的 composer 也接了礼物：同一对 loadGoods/sendGift、多人先问送给谁、没人不发请求', async () => {
  const room = await readFile(join(ROOT, 'src', 'client', 'RoomChat.jsx'), 'utf8')
  assert.match(room, /import \{ loadGoods, sendGift \} from '\.\/gift\.js'/, '要共用 gift.js 那一对，不自己再造')
  assert.match(room, /data-ui-copilot="room-gift-toggle"/, 'composer 里要有 🎁 按钮')
  assert.match(room, /data-ui-copilot="room-gift-item"/, '清单上每样货是一个能点的按钮（名字 + 价，title 放 line）')
  assert.match(room, /giftOthers\.length === 1 \? giftOthers\[0\] : ''/, '一人直接送、多人不默认第一个')
  assert.match(room, /送给谁？/, '多人时先问「送给谁？」')
  assert.match(room, /屋里没别人，没得送。/, '没人时一行话，不发请求')
  assert.match(room, /filter\(who => who !== 'owner'\)/, '只把非 owner 的在场者当可送对象')
  assert.match(room, /sendGift\(giftTarget, goodsId\)/, '真的送：expertId 用点中的那个人，goods 用货的 id')
  assert.match(room, /loadGoods\(\)/, '真的拿清单：走 loadGoods')
  assert.match(room, /!giftOthers\.includes\(giftTarget\)/, '15 秒刷新后目标已不在场 → 清掉关面板')
})


test('G-06 礼物清单自己会滚（2026-12-18 老板：点开礼物框拉不下去、下面遮住）', async () => {
  const world = await readFile(join(ROOT, 'src', 'world-page.ts'), 'utf8')
  assert.match(world, /#room-gift-list\s*\{[\s\S]*?max-height:\s*28vh;\s*overflow-y:\s*auto/, '八样货的清单卡在对话框里、自己滚')
})
