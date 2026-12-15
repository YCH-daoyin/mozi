/**
 * **回放层：把真事的时间线冻起来，改任何一处都立刻红。**
 *
 * 为什么需要这一层（单元测试守不住的原因）：
 * 2026-11-24 晚那三个问题，623 条测试全绿也没发现一个——
 * 因为坏掉的不是某个函数，是**一条流水线上的接缝**：
 *   模型输出 → 闸门 → 落盘 → 面板
 * 每一段都算对了，合起来把一句独白递到了他面前。
 *
 * 所以剧本不模拟函数，模拟**一段真事**：
 * 线上抓到的原话（一个标点都不改）+ 当时的状态 + 最终产物该长什么样。
 * 模型那一端用 cassette 打桩（`test/cassettes/*.json`）：**不调 LLM，确定性、秒级**。
 *
 * 加剧本的规矩：
 * 一、**原文照抄**，不许"顺手改通顺"——改过一个字，它就不再是那次事故；
 * 二、一条剧本只钉**一件**事，名字写清钉的是哪条接缝；
 * 三、改坏了要能看懂：断言的消息里要有"人话"，不是 `expected true`。
 */
import assert from 'node:assert/strict'
import { readFile, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'

import {
  addressInSpeech,
  parseTo,
  pickProactive,
  pushProactive,
  checkAddressedToHim,
  readProactive,
} from '../lib/companion-proactive.js'
import { planDeparture, presenceOf } from '../lib/companion-place.js'
import { readRoom, roomPrompt, sayInRoom } from '../lib/companion-room.js'

const HERE = fileURLToPath(new URL('.', import.meta.url))
const CASSETTES = join(HERE, 'cassettes')

const cassette = async (name) => JSON.parse(await readFile(join(CASSETTES, `${name}.json`), 'utf8'))

const fresh = async () => {
  const root = await mkdtemp(join(tmpdir(), 'replay-'))
  return { root, done: () => rm(root, { recursive: true, force: true }) }
}

/**
 * 把 `speakProactively` 那一小段流水线原样跑一遍。
 *
 * 和 `src/index.ts` 里的写法**一一对应**：最多两遍、每遍过同一道闸、
 * 过了就落盘、最后留痕。这里不做"更聪明的处理"——
 * 回放一旦比线上聪明，它就测不到线上。
 */
const replayProbe = async (script, root) => {
  const address = addressInSpeech(script.lastSaid)
  const rejected = []
  for (const turn of script.turns) {
    const picked = pickProactive([turn.text], { address })
    if (picked !== null) {
      await pushProactive(root, script.entity, picked.text, script.why, Date.parse(script.recordedAt))
      return { sent: picked.text, rejected, silent: false }
    }
    const { text, to } = parseTo(turn.text)
    rejected.push({
      text,
      why: to === 'self' ? '她自己标了这是心里话' : checkAddressedToHim(turn.text, { address }).why,
    })
  }
  return { sent: '', rejected, silent: true }
}

test('回放 · 李师师沉默追问：独白被拦下，重写那句进了队列', async () => {
  const { root, done } = await fresh()
  try {
    const script = await cassette('lishishi-probe')
    const out = await replayProbe(script, root)

    assert.equal(out.silent, false, '第二遍是合格的一句，不该判沉默')
    assert.equal(out.sent, '姚，你今儿还来么', '入队的必须是去掉标记的那句正文')
    assert.equal(out.rejected.length, 1, '第一遍那条独白要留痕，不然事后查不出根因')

    const queue = await readProactive(root, script.entity)
    assert.equal(queue.length, 1)
    assert.equal(queue[0].text, '姚，你今儿还来么')
    assert.ok(!/[（(【[]/.test(queue[0].text), '队列里不许再有动作标记——这正是他昨晚收到的那条')
    assert.equal(queue[0].why, '她说了话，57 分钟没回音', '为什么开口这件事要留着')
  } finally {
    await done()
  }
})

test('回放 · 两遍都是独白：宁可不说，而且说得出为什么', async () => {
  const { root, done } = await fresh()
  try {
    const script = await cassette('lishishi-probe-dead')
    const out = await replayProbe(script, root)

    assert.equal(out.silent, true, '一条合格都没有时，宁可不推')
    assert.equal((await readProactive(root, script.entity)).length, 0, '队列里一条都不许有')
    assert.equal(out.rejected.length, 2)
    for (const row of out.rejected) assert.notEqual(row.why, '', '每一条被拒都要有理由')
  } finally {
    await done()
  }
})

test('回放 · 妲己出门：说走那一秒她还在屋里，他拦得住', async () => {
  const script = await cassette('daji-leave')
  const spokeAt = Date.parse(script.lines.at(-1).at)
  const plan = planDeparture({
    now: spokeAt,
    minutes: script.minutes,
    place: script.place,
    why: script.why,
    liveTalk: true,
  })

  const right = presenceOf({ [script.entity]: plan.presence }, script.entity, spokeAt)
  assert.equal(right.place, 'room', '说完"我出去一趟"的那一秒，人还得在屋里')
  assert.equal(plan.deferred, true)

  /** 他那句「去哪里？这么晚了」落地时（约 +20 秒），她还在屋里。 */
  const asked = presenceOf({ [script.entity]: plan.presence }, script.entity, spokeAt + 20_000)
  assert.equal(asked.place, 'room', '他问"去哪里"的时候，她不能已经走了')

  /**
   * **动身之后还不是"到"，是"在路上"（2026-12-13 23:5x）。**
   *
   * 老板："去打水的路上能被看到。"
   * 所以 `departAt` 只是抬脚，`since` 才是到达；
   * 中间这段按出发地算（她确实还没到茶馆），地图拿时间窗把她画在路上。
   */
  const walking = presenceOf({ [script.entity]: plan.presence }, script.entity, plan.presence.departAt + 1_000)
  assert.equal(walking.place, 'room', '抬脚之后人还在路上，没到茶馆')
  const gone = presenceOf({ [script.entity]: plan.presence }, script.entity, plan.presence.since + 1_000)
  assert.equal(gone.place, 'teahouse')
  assert.equal(gone.until - plan.presence.since, script.minutes * 60_000, '待多久从到的那一刻算')
})

test('回放 · 茶馆相遇：话共享，座位表不共享', async () => {
  const { root, done } = await fresh()
  try {
    const script = await cassette('teahouse-two')
    for (const line of script.lines) {
      await sayInRoom(root, script.place, {
        who: line.who, text: line.text, at: Date.parse(line.at), kind: 'say',
      })
    }
    const log = await readRoom(root, script.place, 40)
    const hers = roomPrompt(log, '黄蓉')
    const his = roomPrompt(log, '欧阳克')

    assert.ok(hers.includes('话就浮上来'), '黄蓉的上下文里得有欧阳克那句')
    assert.ok(his.includes('值钱的就是这点人声'), '欧阳克的上下文里得有黄蓉那句')
    /** 那一场的妙处就在分歧：她说"人影都没一个"，他说"这半张桌是我占着"。 */
    assert.ok(hers.includes('人影都没一个'), '她原话要原样在（这是那一场的证据）')
    assert.ok(!/在座|座位/.test(hers), '平台不许贴座位表，否则那场戏就没了')
    assert.match(hers, /从话里认/, '但"谁在这儿得自己认"必须写明')
  } finally {
    await done()
  }
})
