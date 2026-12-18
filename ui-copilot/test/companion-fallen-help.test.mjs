/**
 * **老板有一只手：「搭把手」**（2026-12-18，老板：“我要她活的像一个人”）。
 *
 * 病：王语嫣饿倒在地上（life.fall），老板说“我扶你”——世界接不住：
 * 老板不在名册、没有身子，`helpUp` 只认名册里同处一处的另一个人；
 * 而 tick 那条线又不看 fall（倒着还被写“去粮铺取柴”，还“解了手”）。
 *
 * 这一组守四件：
 * - 倒地闸门两处同一套（`act` 工具与 tick 的 `performSelfAct` 都只许 eat/drink）；
 * - tick 的 care 链不再把倒着的人“送出门”；
 * - 新路 `/copilot/world/room/help` 在，房里的人倒着时老板只能**出声**（只写一条 heard trace，
 *   不改 fall/home/饭水——按基座 §22「只传声、不传身」）；
 * - 两个屋子页（RoomChat 与 world-page）都接上了「喊她一声」；room 接口带 fallen。
 */
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'

import { allowedWhenFallen } from '../lib/companion-life.js'

const ROOT = join(fileURLToPath(new URL('.', import.meta.url)), '..')
const read = (rel) => readFile(join(ROOT, rel), 'utf8')

test('FH-01 倒地时只许吃/喝：闸门两处一套（act 工具 + performSelfAct）', async () => {
  assert.equal(allowedWhenFallen('eat'), true)
  assert.equal(allowedWhenFallen('drink'), true)
  assert.equal(allowedWhenFallen('cook'), false)
  assert.equal(allowedWhenFallen('pee'), false)
  assert.equal(allowedWhenFallen('buyWood'), false)

  const tools = await read('src/companion-tools.ts')
  assert.match(tools, /allowedWhenFallen\(spec\.id\)/, 'act 工具那边早就有闸门')

  const index = await read('src/index.ts')
  assert.match(index, /if \(life\.fall !== undefined && !allowedWhenFallen\(actionId\)\)/, 'tick 的 performSelfAct 也要同一道闸门')
  assert.match(index, /companion\.self-act-blocked/)
})

test('FH-02 tick 的 care 链不再把倒着的人送出门；只喂吃不喂别的', async () => {
  const index = await read('src/index.ts')
  assert.match(index, /const fallenNow = careLife\?\.fall !== undefined/)
  assert.match(index, /if \(!fallenNow && away && forLack\)/, '倒着就不办“到了就取/送回”那一套')
  assert.match(index, /if \(fallenNow && urgent !== undefined\)/)
  assert.match(index, /companion\.fallen-care/)
  assert.match(index, /const hasHot = String\(careStockNow\.cookedWhat \?\? ''\)\.trim\(\) !== '' && !isSpoiled\(careStockNow, now\)/, '饿→灶上有没馊的才吃')
})

test('FH-03 新路 /copilot/world/room/help：房里有人倒着才出声；只写一条 heard trace', async () => {
  const index = await read('src/index.ts')
  assert.match(index, /path: '\/copilot\/world\/room\/help'/)
  assert.match(index, /这儿没人倒着——用不着喊。/, '没人倒着就照实说')
  assert.match(index, /kind: 'heard'/, '只写 heard')
  assert.match(index, /summary: '他喊了我一声：「撑住，起来。」'/, '她的 trace：他喊了我一声')
  assert.match(index, /const line = '你喊了她一声——她听见了。'/)
  assert.match(index, /sendJson\(res, 200, \{ ok: true, line, target: whoever \}\)/)
  const start = index.indexOf("path: '/copilot/world/room/help'")
  const end = index.indexOf('const offPlaces', start)
  const route = index.slice(start, end)
  assert.ok(!route.includes('satisfy('), '不再替她 satisfy')
  assert.ok(!route.includes('writeLife('), '不再改她的 life（含 fall）')
  assert.ok(!route.includes('writeHome('), '不再扣水/清灶')
  /** room 快照与 say 都带 fallen（屋里页靠它决定亮不亮「喊她一声」）。 */
  assert.ok((index.match(/fallen[,:]\s*fallenHere|fallen,\n/g) ?? []).length >= 2, 'room 与 room/say 都把 fallen 递出来')
})

test('FH-04 两个屋子页都接上「喊她一声」', async () => {
  assert.match(await read('src/client/RoomChat.jsx'), /喊她一声/)
  assert.match(await read('src/world-page.ts'), />喊她一声</)
  const chat = await read('src/client/RoomChat.jsx')
  assert.match(chat, /data-ui-copilot="room-help"/)
  assert.match(chat, /fetch\('\/copilot\/world\/room\/help'/)
  assert.match(chat, /Array\.isArray\(state\.data\?\.fallen\)/, '看 data.fallen 决定亮不亮')

  const world = await read('src/world-page.ts')
  assert.match(world, /id="room-help"/)
  assert.match(world, /fetch\("\/copilot\/world\/room\/help"/)
  assert.match(world, /r\.fallen === true/, '按 here 里的 fallen 亮')
  assert.match(world, /Array\.isArray\(body\.fallen\)/, '说完话也保留 fallen')
})
