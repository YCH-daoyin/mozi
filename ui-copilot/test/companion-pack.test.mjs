/**
 * 角色包：换一个人，只换数据，不换代码。
 *
 * 这一组防的是"包写了但没生效"——那等于又回到手搓。
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { loadPack, packPersona } from '../lib/companion-pack.js'

const HERE = fileURLToPath(new URL('.', import.meta.url))
const PACK = join(HERE, '..', 'packs', 'companions', 'huangrong')

test('黄蓉的包能加载，骨架与示例都在', async () => {
  const pack = await loadPack(PACK)
  assert.ok(pack !== undefined, '包没加载到')
  assert.equal(pack.role.name, '黄蓉')
  /**
   * **`identity.core` 不再是"该有"的东西（2026-11-28 12:1x）。**
   *
   * 老板 11-27 23:17："core 你凭什么给他们定？"——那是别人替她写的价值观，
   * 全部删掉了。现在该有的是一段**她自己的自传**（`backstory.md`），
   * 那是她反思时的素材，不是人设里的结论。
   */
  assert.ok((pack.history ?? '').length > 200, '自传该读到——她从哪儿来在这段里')
  assert.equal((pack.role.identity.core ?? []).length, 0, 'core 是别人替她写的结论，不该再有')
  /**
   * 关系四档（stranger/familiar/close/friction 各自 allow/forbid）**已经废弃**。
   * 2026-11-26 重做角色包时统一去掉：她跟他到哪一层，由 life 里的
   * `【你跟他现在】` 给，不再由 role.json 写死四段许可。
   * 所以这里改测"性格真的读得到"——那才是这一版要保住的。
   */
  const traits = pack.role.traits
  assert.ok(traits !== undefined, '新格式该带 traits')
  assert.equal(typeof traits?.ability?.wit, 'number', 'wit 要读到（学得快慢靠它）')
  assert.equal(typeof traits?.temperament?.openness, 'number', '大五要读到（情绪深浅靠它）')
  assert.match(pack.examples, /靖哥哥/, '示例里该有称呼变化的样本')
})

test('人设不再由平台先报名字/岁数/底线（2026-11-27～12-13 删）', async () => {
  const pack = await loadPack(PACK)
  const text = packPersona(pack, { turns: 1 })
  /**
   * 老板的几刀：`core`/`never` "你凭什么给他们定？"、`voice`/`examples`
   * "样本从哪里来，是不是又是你给的？"、"你是X 这句不写了"、"三条底线全删除"。
   * 名字、岁数、底线、腔调样本都不再进人设；黄蓉这个包此刻只剩"刚开始"那一句。
   */
  assert.doesNotMatch(text, /黄蓉/, '名字是目录索引，不由平台先说出来')
  assert.doesNotMatch(text, /19岁/, '岁数不该由平台先报出来')
  assert.ok(!text.includes('不许编造事实'), '三条护栏不再写进自我')
  assert.ok(!text.includes('学腔调、学分寸'), 'voice 样本不再注入')
  assert.match(text, /刚开始说话/, 'turns=1 时只提醒别装熟')
})

test('称呼换了就写进人设，且要求不再改回去', async () => {
  const pack = await loadPack(PACK)
  const text = packPersona(pack, { turns: 3, address: '靖哥哥' })
  assert.match(text, /靖哥哥/)
  assert.match(text, /别改回去/)
})

test('没有包就不编一个', async () => {
  assert.equal(await loadPack(join(HERE, 'no-such-pack')), undefined)
})
