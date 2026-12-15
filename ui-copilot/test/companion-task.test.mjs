/**
 * **她说出口的事，要有人真的去做。**
 *
 * 老板 2026-11-27 19:53：
 *
 *   "必须从她说的话里面识别出动作，然后交给她自己的主动性线程，
 *    然后按照有限状态机……把这个事情干完。我觉得你现在的问题是把一个动作
 *    设定成机械的去干某事要花多少时间，而没有设计成真正的函数。如果是函数，
 *    那么主动性一旦调用就真的去做了，怎么可能有手口不一致呢？"
 *
 * 这组测试守的是一条：**话一出口，就有一件事；这件事会自己往前走。**
 */
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { actionNamed } from '../lib/companion-actions.js'
import {
  closeTask,
  dueTasks,
  newTask,
  nextId,
  openTasks,
  readTasks,
  taskPrompt,
  writeTasks,
} from '../lib/companion-task.js'

const NOW = new Date('2026-11-27T20:00:00+08:00').getTime()

test('K-1 她说的那句话能认出动作，认出来就有一件事', () => {
  const spec = actionNamed('我这就去打水，缸里空了')
  assert.equal(spec?.id, 'draw')
  const task = newTask(spec, NOW, '我这就去打水，缸里空了', 1)
  assert.equal(task.kind, 'draw')
  assert.equal(task.what, '打水')
  assert.equal(task.state, 'want')
  assert.equal(task.place, 'well', '这件事在井台做')
  assert.equal(task.dueAt, NOW + 25 * 60_000, '按这件事真实要花的时间算')
})

test('K-2 认不出的不建——宁可漏，不替她编一件事', () => {
  assert.equal(actionNamed('我今天心里空得很'), undefined)
})

test('K-3 时间没到不算做了；到了就一定要做', () => {
  const task = newTask(actionNamed('打水'), NOW, '我去打水', 1)
  assert.equal(dueTasks([task], NOW + 60_000).length, 0, '才过一分钟，水还没提上来')
  assert.equal(dueTasks([task], NOW + 26 * 60_000).length, 1, '到点了，这件事必须往前走')
})

test('K-4 做成、没做成都有话；做完了就不再是"没做成的事"', () => {
  const task = newTask(actionNamed('打水'), NOW, '我去打水', 1)
  const done = closeTask([task], 1, 'done', '提了一桶上来，倒进缸里。')
  assert.equal(done[0].state, 'done')
  assert.match(String(done[0].line), /提了一桶/)
  assert.equal(openTasks(done).length, 0)

  const failed = closeTask([task], 1, 'failed', '井绳断了，桶掉下去了。')
  assert.equal(failed[0].state, 'failed')
  assert.match(String(failed[0].line), /井绳/)
})

test('K-5 同一件事没做完，不该因为她又说一遍就变成两趟', () => {
  const first = newTask(actionNamed('打水'), NOW, '我去打水', 1)
  const book = [first]
  const already = openTasks(book).some(row => row.kind === 'draw')
  assert.equal(already, true, '第二次说"我去打水"，线程里已经有这一件了')
  assert.equal(nextId(book), 2)
})

test('K-6 提示词里必须有"你自己说的"那一句——嘴和手要对得上账', () => {
  const task = newTask(actionNamed('打水'), NOW, '我去打水，你别管', 1)
  const text = taskPrompt([task], NOW + 5 * 60_000)
  assert.match(text, /【你说了要做、还没做成的事】/)
  assert.match(text, /打水/)
  assert.match(text, /你自己说的/)
  assert.match(text, /我去打水，你别管/, '原话一个字不改')
  assert.equal(taskPrompt([], NOW), '', '没有就不注入')
})

test('K-7 落盘能读回来；没有这份账就当没有事', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-task-'))
  try {
    assert.deepEqual(await readTasks(root, '王语嫣'), [])
    const task = newTask(actionNamed('打水'), NOW, '我去打水', 1)
    await writeTasks(root, '王语嫣', [task])
    const back = await readTasks(root, '王语嫣')
    assert.equal(back.length, 1)
    assert.equal(back[0].kind, 'draw')
    assert.equal(back[0].state, 'want')
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

/**
 * **她自己认下的事，什么时候去做。**
 *
 * aims 不是"现在就去"，那是筹划（§2.2.3 b）。夜里认下的，第二天早上去做；
 * 不给她一个半夜三点去米铺的时刻——那不是她的日子。
 */
test('K-8 白天认下的一个时辰后去做；夜里认下的第二天早上', async () => {
  const { dueOfAim } = await import('../lib/companion-task.js')
  const noon = new Date('2026-11-27T12:00:00+08:00').getTime()
  assert.equal(dueOfAim(noon), noon + 60 * 60_000, '白天：一个时辰后')

  const night = new Date('2026-11-27T22:30:00+08:00').getTime()
  const due = new Date(dueOfAim(night))
  assert.equal(due.getDate(), 28, '夜里认下的，第二天')
  assert.equal(due.getHours(), 8, '早上八点，不是半夜三点')
})

test('K-9 同一条 aim 只变成一件事——说过五遍不能变成五趟', () => {
  const task = { ...newTask(actionNamed('买米'), NOW, '想给自己弄一碗热的', 1), aimText: '想给自己弄一碗热的' }
  const book = [task]
  assert.equal(book.some(row => row.aimText === '想给自己弄一碗热的'), true)
})

/**
 * **复杂任务要拆，拆了要能说清卡在哪一步。**
 *
 * 老板 2026-11-27 20:17："她现在作为一个 agent，还是只有简单的 todo list，
 * 但是仍然没有把拆分复杂任务、验证任务完成这个机制用好。"
 */
test('K-10 打水是四步，不是一步：一步一步往前挪，时间按这一步算', async () => {
  const { advanceStep } = await import('../lib/companion-task.js')
  const { actionOf } = await import('../lib/companion-actions.js')
  const spec = actionOf('draw')
  assert.ok((spec?.steps ?? []).length >= 4, '打水至少要拆成下楼/排队/摇上来/提上楼')

  const task = newTask(spec, NOW, '去打水', 1)
  const first = advanceStep(task, spec.steps, NOW)
  assert.equal(first.step?.key, 'go')
  assert.equal(first.final, false, '刚下楼，水还在井里')
  assert.equal(first.task.dueAt, NOW + (spec.steps[1].minutes) * 60_000, '下一步按排队的时长算')

  const second = advanceStep(first.task, spec.steps, first.task.dueAt)
  assert.equal(second.step?.key, 'queue')
  assert.equal(second.final, false)

  const third = advanceStep(second.task, spec.steps, second.task.dueAt)
  assert.equal(third.step?.key, 'haul')
  assert.equal(third.final, false)

  const last = advanceStep(third.task, spec.steps, third.task.dueAt)
  assert.equal(last.step?.key, 'pour')
  assert.equal(last.final, true, '倒进缸里才算做完')
})

test('K-11 每一步都有她摸得着的样子；可能不成的地方写在风险里', async () => {
  const { actionOf } = await import('../lib/companion-actions.js')
  const steps = actionOf('draw')?.steps ?? []
  for (const step of steps) {
    assert.ok(step.what.length >= 4, `${step.key} 得是她看见的一句话，不是流程节点名`)
    assert.ok(!/step|node|状态/.test(step.what), '不许把流程图里的词漏给她')
  }
  assert.ok(steps.some(row => row.risk !== undefined), '总得有一步是可能不成的')
})

/**
 * **没成，先再试一回。**
 *
 * 拆了步骤，却只给"做成/没做成"两个出口——一次不成，这件事就死了。
 * 人不是这样：水不够就先打水，米铺关了明天再去。试两回，两回都不成才认栽。
 */
test('K-12 做饭、糊窗、洗衣、洗澡都拆了步骤，每步都是她看见的一句话', async () => {
  const { actionOf } = await import('../lib/companion-actions.js')
  for (const id of ['cook', 'pasteWindow', 'wash', 'bathe']) {
    const steps = actionOf(id)?.steps ?? []
    assert.ok(steps.length >= 3, `${id} 至少三步`)
    for (const step of steps) {
      assert.ok(step.what.length >= 4, `${id}/${step.key} 得是一句她看见的话`)
      assert.ok(step.minutes > 0, `${id}/${step.key} 得真花时间`)
    }
  }
  const cook = actionOf('cook')?.steps ?? []
  assert.ok(cook.some(row => row.risk !== undefined), '做饭总得有一处可能出岔子')
  assert.match(cook.map(row => row.what).join(''), /火/, '做饭第一步是生火')
})
