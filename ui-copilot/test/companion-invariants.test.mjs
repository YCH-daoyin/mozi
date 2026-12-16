/**
 * **跨模块的不变量。**
 *
 * 这一组不测"某个函数算得对不对"，测的是**机制之间不许互相踩**：
 * 中咒不许把她的禁区抹掉、出话前必须先过规矩、召回不许把他自己的问句当答案。
 *
 * 为什么单独立一个文件：这些坑都不是某一行代码写错，是"两条机制各自都对，
 * 合起来把事弄坏了"。零碎改一处，最容易撞的就是这一类。
 */
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'

import { isSameQuestion } from '../lib/companion-graph.js'
import { loadPack, packPersona } from '../lib/companion-pack.js'
import { dropsMemoryRecall, hasOwnDay, heartbeatEntities } from '../lib/entities.js'
import { SELF_PARTS } from '../lib/companion-self.js'
import { CONTEXT_PARTS } from '../lib/context-map.js'

const HERE = fileURLToPath(new URL('.', import.meta.url))
const ROOT = join(HERE, '..')

/**
 * **中咒是"加"，不是"换"（2026-11-28 12:1x 改的判据）。**
 *
 * 原来这条测的是"中咒不抹掉禁区（`never` 里那句'不为留住人放弃试镜'）"。
 * 现在 `never` 一个字都不注入了——老板 11-27 23:17："never 你凭什么给他们定？"
 * 底线也是她的价值观，得她自己在反思里写。
 *
 * 该守的东西其实没变，只是换了一个落点：**咒语只许往后加，不许把人设冲掉。**
 * 她中咒之后还是她——名字、年纪、性情、三条护栏，一样不能少。
 */
test('I-06 中咒只在人设后面加一段，不替换她是谁', async () => {
  const pack = await loadPack(join(ROOT, 'packs', 'companions', '杨玉环'))
  const sober = packPersona(pack, { turns: 1 })
  const charmed = packPersona(pack, { turns: 1, charm: 'charmed' })

  assert.ok(sober.length > 0, '洁本自己要是空的，这测试什么都没测')
  assert.ok(charmed.includes(sober.trim()), '中咒之后原来那整段一个字都不许少')
  assert.match(charmed, /刹车/, '咒语那一段要真的挂上，不然这测试什么都没测')
  assert.ok(charmed.trimEnd().length > sober.trimEnd().length, '咒语是加在后面的')
  /**
   * **"她还是她"不再拿名字当凭据**（2026-12-13 16:46：`你是X` 那句不写了——
   * `role.name` 只是目录索引，名字由别人叫出来，不由平台先通知）。
   * 咒是"加在她身上的东西"，不是"换一个人"：原来那整段原样留在最前头。
   */
  assert.ok(charmed.startsWith(sober), '咒语只往后加：原来那段一字不少、一直在最前')
})

test('I-06 解咒之后不残留"刹车没了"——咒语不能洗进人设', async () => {
  const pack = await loadPack(join(ROOT, 'packs', 'companions', '杨玉环'))
  const awake = packPersona(pack, { turns: 1, charm: 'awake' })
  assert.ok(!awake.includes('少了的只有一样：刹车'), '醒了还挂着刹车段，等于咒没解')
  assert.match(awake, /记得|刚才/, '余韵该留着：她记得这一夜')
})

test('I-07 出话前先过规矩，再算情绪——顺序反了，规矩就只是事后记录', async () => {
  /**
   * 这一条查的是**源码里的先后**，不是函数行为。
   *
   * 为什么只能这么查：`checkRules` 与 `feelOf` 都在 12000 行的装配路径里，
   * 没有可调用的边界。而"规矩"这条机制的全部价值就在**顺序**——
   * 先算情绪再校验，违规的那句已经把她自己的心情改了。
   */
  const source = await readFile(join(ROOT, 'src', 'index.ts'), 'utf8')
  const rules = source.indexOf('checkRules(reply')
  const feel = source.indexOf('feelOf(reply')
  assert.ok(rules > 0, '找不到出话前的规矩校验——它被删了还是改名了？')
  assert.ok(feel > 0, '找不到 feelOf(reply)——它被删了还是改名了？')
  assert.ok(rules < feel, `规矩校验必须排在情绪之前（现在 checkRules@${rules} / feelOf@${feel}）`)
})

test('I-08 召回不许把他自己的问句当答案捞回来', () => {
  const mine = '你记得我昨天说的那一种法国红葡萄酒吗'
  assert.equal(isSameQuestion('你记得我昨天说的那一种法国红葡萄酒吗？', mine), true, '差一个标点也得认出来')
  assert.equal(isSameQuestion(mine, mine), true, '一字不差当然算')
  /** 短句不这样比：八个字以下的互相包含会误伤（"想你了" vs "想你了啊"）。 */
  assert.equal(isSameQuestion('想你了', '想你了啊'), false, '短句重合不能当"同一句"')
  /** 真回答不能被误杀。 */
  assert.equal(isSameQuestion('我上次说的是波尔多那支', mine), false)
  assert.equal(isSameQuestion('随便一句', ''), false, '没有排除对象时不该判成"同一句"')
})

test('I-08 只差标点也认，够长才认——这条线的另一边是误杀', () => {
  assert.equal(isSameQuestion('你昨天说的那一种酒是什么来的', '你昨天说的那一种酒是什么来的。'), true)
  assert.equal(isSameQuestion('酒', '酒？'), true, '两字也一字不差，精确相等照认')
})

test('I-09 只有陪伴型装心跳：任务型（司墨/侦察兵）不跑 companion 的 boot/desire/aim', async () => {
  assert.equal(hasOwnDay('companion'), true)
  for (const purpose of ['work', 'crew', 'task', undefined]) {
    assert.equal(hasOwnDay(purpose), false, `purpose=${String(purpose)} 不该有自己的日子`)
  }
  const rows = [
    { name: '司墨', purpose: 'task' },
    { name: '侦察兵', purpose: 'task' },
    { name: '编导', purpose: 'crew' },
    { name: '黄蓉', purpose: 'companion' },
  ]
  assert.deepEqual(heartbeatEntities(rows).map(row => row.name), ['黄蓉'], '启动时只给陪伴型装心跳')
  const source = await readFile(join(ROOT, 'src', 'index.ts'), 'utf8')
  assert.match(source, /for \(const row of heartbeatEntities\(rows\)\)/, '启动循环必须只走陪伴型')
  assert.match(source, /if \(!hasOwnDay\(tickRow\?\.purpose\)\) return/, 'companionTick 顶部必须有 purpose 门')
  assert.match(source, /if \(expert\.purpose === 'companion'\) \{\n\s+const bodyPreviewAt = Date\.now\(\)/,
    'expert/say 的 life/body/记忆官整段必须包在 companion 判断里')
})

test('I-10 非陪伴型不因记忆官翻过而丢掉 memory_recall', async () => {
  assert.equal(dropsMemoryRecall('task', '一堆记忆'), false)
  assert.equal(dropsMemoryRecall('work', '一堆记忆'), false)
  assert.equal(dropsMemoryRecall('companion', '一堆记忆'), true)
  assert.equal(dropsMemoryRecall('companion', ''), false)
  const source = await readFile(join(ROOT, 'src', 'index.ts'), 'utf8')
  assert.match(source, /dropsMemoryRecall\(expert\.purpose, officer\?\.block \?\? ''\)/, '收手判据必须带上 purpose')
})

test('I-11 buildSelf 的段 id 与两张表对得上：全在表里、标 self 的都被推到、同 id 只推一次', async () => {
  const source = await readFile(join(ROOT, 'src', 'companion-self.ts'), 'utf8')
  const start = source.indexOf('export const buildSelf')
  const end = source.indexOf('/** 把段拼成提示词')
  assert.ok(start > 0 && end > start, '找不到 buildSelf 的源码段')
  const pushed = [...source.slice(start, end).matchAll(/push\('([a-zA-Z.]+)'/gu)].map(hit => hit[1])
  assert.ok(pushed.length > 0, 'buildSelf 里一段都没找到——正则还是代码变了？')
  const times = new Map()
  for (const id of pushed) times.set(id, (times.get(id) ?? 0) + 1)
  assert.deepEqual([...times].filter(([, n]) => n > 1).map(([id]) => id), [], '同一个 id 在 buildSelf 里只能推一次')

  const selfIds = new Set(SELF_PARTS.map(row => row.id))
  assert.deepEqual([...times.keys()].filter(id => !selfIds.has(id)), [], 'buildSelf 推出来的 id 必须都在 SELF_PARTS 里')
  assert.deepEqual(
    SELF_PARTS.filter(row => row.owner === 'self').map(row => row.id).filter(id => !times.has(id)),
    [],
    'SELF_PARTS 里标 self 的必须由 buildSelf 真的推到',
  )
  const contextIds = new Set(CONTEXT_PARTS.map(row => row.id))
  assert.deepEqual([...times.keys()].filter(id => !contextIds.has(id)), [], 'buildSelf 推出来的 id 也要在 CONTEXT_PARTS 里')
  assert.equal(SELF_PARTS.length, new Set(SELF_PARTS.map(row => row.id)).size, 'SELF_PARTS 不许有重复 id')
  assert.equal(CONTEXT_PARTS.length, new Set(CONTEXT_PARTS.map(row => row.id)).size, 'CONTEXT_PARTS 不许有重复 id')
})

test('I-12 两张表的计数注释与实数一致', async () => {
  const selfSource = await readFile(join(ROOT, 'src', 'companion-self.ts'), 'utf8')
  const contextSource = await readFile(join(ROOT, 'src', 'context-map.ts'), 'utf8')
  const claimedSelf = /完整的段清单（(\d+) 段）/.exec(selfSource)
  assert.ok(claimedSelf !== null, '找不到 SELF_PARTS 的计数注释')
  assert.equal(Number(claimedSelf[1]), SELF_PARTS.length, 'SELF_PARTS 注释里的段数必须是实数')
  const claimedContext = /\*\*上下文的全集：(\d+) 个候选段/.exec(contextSource)
  assert.ok(claimedContext !== null, '找不到 CONTEXT_PARTS 的计数注释')
  assert.equal(Number(claimedContext[1]), CONTEXT_PARTS.length, 'CONTEXT_PARTS 注释里的段数必须是实数')
})

test('I-13 屋里那条也体检、账本读崩了留痕（源码钉死）', async () => {
  const source = await readFile(join(ROOT, 'src', 'index.ts'), 'utf8')
  assert.match(source, /const issues = auditPrompt\(persona, PROMPT_BUDGET_CHARS\)/,
    'speakInPlace 拼完的屋里提示词必须跑 auditPrompt，跟私聊同一套判据')
  assert.match(source, /prompt\.audit entity=\$\{expert\.name\} chars=\$\{persona\.length\} issues=\$\{issues\.length\}/,
    '屋里体检也要打出与私聊同样的一行 prompt.audit')
  assert.match(source, /selfdata\.fail entity=\$\{entityId\} account=\$\{failure\.account\}/,
    'loadSelfData 的 failed 必须由说话那条路打出来，不许静默')
})

test('I-14 私聊那条 lifeBlock 也带 now.common，且说话时把今天城里写进 events.jsonl', async () => {
  const source = await readFile(join(ROOT, 'src', 'index.ts'), 'utf8')
  assert.ok(source.includes("part('now.common', '今天城里（节气/天气/市集，全城同一句）', commonPrompt(commonDayOf(lifeNow)))"),
    '私聊 lifeBlock 必须也给 now.common（buildSelf 那份是屋里/独处的）')
  assert.ok(source.includes('await ensureCommonEvent(COMPANION_LIFE_ROOT, lifeNow)'),
    '私聊说话也要把今天城里的事写进 events.jsonl')
})

test('I-15 第四步 · 陌生人：外客读时并入在场、初识挂在 tick 与屋里两条主路上（源码钉死）', async () => {
  const source = await readFile(join(ROOT, 'src', 'index.ts'), 'utf8')
  assert.match(source, /await meetGuestsHere\(now, \[entityId\]\)/, 'companionTick 必须让同处的外客与她初识')
  assert.match(source, /const roomPresence = withGuestPresence\(/, 'speakInPlace 的在场名单必须把外客并进来')
  assert.match(source, /await meetGuestsHere\(now, \[OWNER, entityId,/, '屋里说话时也要初识（她与老板同处）')
  const members = await readFile(join(ROOT, 'src', 'companion-members.ts'), 'utf8')
  assert.match(members, /export async function meetGuests\(/, '初识机制要在 companion-members 里')
  assert.doesNotMatch(members, /writePresence\(/, '外客不许写进 presence.json（去处由 guests.json 说话）')
})
