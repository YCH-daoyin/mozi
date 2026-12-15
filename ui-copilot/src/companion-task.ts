/**
 * **一件"她要去做的事"——从说出口，到真的做成。**
 *
 * 2026-11-27 19:53 老板一句把病说穿了：
 *
 *   "每次她答应要去干什么说完之后，必须从她说的话里面识别出动作，
 *    然后交给她自己的主动性线程，然后按照有限状态机比如 langgraph 的流程
 *    来把这个事情干完啊。我觉得你现在的问题是把一个动作设定成机械的
 *    去干某事要花多少时间，而没有设计成真正的函数。如果是函数，
 *    那么主动性一旦调用就真的去做了，怎么可能有手口不一致呢？"
 *
 * 他说得对，而且说到了根上。
 *
 * ## 过去的病
 *
 * `act` 是"**一次调用 + 一个时长字段**"：
 * 效果瞬间落盘，占用按墙钟算（`minutes` / `busyUntil`）。
 * **它不是过程，是一个带数字的描述。**
 *
 * 于是"一件事"被切成了三段互不相干的东西：
 *
 * | 段 | 在哪儿 | 谁负责 |
 * |---|---|---|
 * | 她说要去做 | 一句自然语言 | 没有人 |
 * | 真的去做 | 一次工具调用（可能永远不发生） | 模型的心情 |
 * | 做成之后的样子 | 瞬间改完的数值 | 平台 |
 *
 * 中间那一段**没有主人**——这就是手口不一致的全部原因。
 *
 * ## 现在：一件事是一个推进中的状态
 *
 * ```
 *   want ──(到点)──▶ going ──(做完)──▶ done
 *                         └──(做不成)──▶ failed
 * ```
 *
 * - **起意**由她自己那句话生（`intentionsOf` 认出来的动作）；
 * - **推进**由她自己的心跳（`companionTick`）做，**不需要他在场、不需要模型再调一次工具**；
 * - **每一步落盘**，所以重启也能接着走；
 * - **做成做成不成都有话**，下一轮把结果摆回她面前。
 *
 * 这才是"主动性一旦调用就真的去做了"：**调用的是过程，不是描述。**
 *
 * ## 不做什么
 *
 * - 不替她决定做什么——只替她**把已经说出口的那件事做完**。
 * - 不在她说不清的时候猜：认不出动作，就不建这件事。
 * - 不追着她问：做不成就是做不成，记下来，下次她自己看见。
 */

import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

import type { ActionSpec } from './companion-actions.js'

/**
 * **一件事里的一个步骤。**
 *
 * 2026-11-27 20:17 老板："她现在作为一个 agent，还是只有简单的 todo list，
 * 但是仍然没有把拆分复杂任务、验证任务完成这个机制用好。"
 *
 * 他说得对。原先一件事只有一个状态（want → done），
 * 而"去打水"不是一步：下楼、排队、摇上来、提上楼、倒进缸。
 * **每一步都可能不成，每一步她都摸得着。**
 *
 * 所以步骤写在这里，而不是写进代码分支：
 * - `what`：她看见的（"在井台等前头那只桶"），不是流程节点名；
 * - `minutes`：这一步真花多久；
 * - `risk`：这一步可能出什么事（世界给的，不是随机数）。
 */
export interface Step {
  readonly key: string
  /** 她看见的这一下。 */
  readonly what: string
  readonly minutes: number
  /** 这一步可能不成的原因（她到时候会撞见）。 */
  readonly risk?: string
}

/** 一件事走到哪一步了。 */
export type TaskState = 'want' | 'going' | 'done' | 'failed'

/** 一件她要去做的事。 */
export interface Task {
  /** 编号（她自己的账，从 1 起）。 */
  readonly id: number
  /** 动作 id（`ActionSpec.id`）——真身从动作表来，这里不另写一份。 */
  readonly kind: string
  /** 她怎么叫这件事（"打水"）。 */
  readonly what: string
  readonly state: TaskState
  /** 去哪儿做（地点 id，比如 `well`）。 */
  readonly place: string
  /** 她为什么去（她自己的话；没有就空）。 */
  readonly why: string
  /** 起意是什么时候。 */
  readonly at: number
  /** 几点该做完（按这件事真实要花的时间算）。 */
  readonly dueAt: number
  /** 她当时说的那句原话（留着对账）。 */
  readonly said: string
  /**
   * **走到第几步了**（0 起）。没有 `steps` 的事一直是 0。
   *
   * 有它，一件"复杂事"才不会一口气跳到底：
   * 楼下、井台、桶里、缸里——一处一处走过去。
   */
  readonly step?: number
  /** 下一步从什么时候开始（没到点就停在这一步上）。 */
  readonly nextAt?: number
  /**
   * **试过几回了。**
   *
   * 人不会一次不成就算了：水不够就先去打水，柴湿就先烘一烘。
   * 但也不能无限试——试两回还不成，才认它是"没做成"。
   */
  readonly tries?: number
  /** 做成/做不成之后的一句话。 */
  readonly line?: string
  /**
   * **这件事是从她哪句"想做的事"来的。**
   *
   * 空 = 从她跟人说的话来的；有 = 从她自己认下的 aims 来的。
   * 用它对账：同一条 aim 只变成一件事，不许一遍一遍地重来。
   */
  readonly aimText?: string
  /**
   * **她说的是一件有条件的事。**
   *
   * "见了底我就去打一趟"——不是"一定去打"，是"底了才去"。
   * 到点先看一眼：还够用就不去（去了反而假）。
   */
  readonly ifNeeded?: boolean
}

/** 只留最近几条做成/没做成的，免得账越滚越长。 */
const KEEP_DONE = 6

/** 存哪儿：跟 life / creed 同级。 */
export function tasksPath(root: string, entityId: string): string {
  return join(root, entityId, 'tasks.json')
}

/** 读。坏了当空——**不补、不猜、不替她记**。 */
export async function readTasks(root: string, entityId: string): Promise<readonly Task[]> {
  try {
    const raw = await readFile(tasksPath(root, entityId), 'utf8')
    const rows = JSON.parse(raw) as unknown
    if (!Array.isArray(rows)) return []
    return rows.filter((row): row is Task => {
      if (typeof row !== 'object' || row === null) return false
      const item = row as Record<string, unknown>
      return typeof item.id === 'number' && typeof item.kind === 'string'
        && typeof item.state === 'string' && typeof item.at === 'number'
    })
  } catch {
    return []
  }
}

/** 写。 */
export async function writeTasks(root: string, entityId: string, tasks: readonly Task[]): Promise<void> {
  await mkdir(join(root, entityId), { recursive: true })
  await writeFile(tasksPath(root, entityId), `${JSON.stringify(tasks, null, 2)}\n`, 'utf8')
}

/**
 * 从她的动作表生成一件事。
 *
 * @param spec - 动作（真身从 `ACTIONS` 来）。
 * @param now - 她起意的时候。
 * @param said - 她当时那句话。
 * @param id - 编号（她自己那本账的下一个号）。
 * @returns 一件刚起意的事。
 */
export function newTask(
  spec: ActionSpec,
  now: number,
  said: string,
  id: number,
  ifNeeded = false,
): Task {
  const minutes = Math.max(1, spec.minutes ?? 10)
  return {
    id,
    kind: spec.id,
    what: spec.name,
    state: 'want',
    place: spec.where[0] ?? 'room',
    why: '',
    at: now,
    dueAt: now + minutes * 60_000,
    said: said.slice(0, 120),
    ...ifNeeded ? { ifNeeded: true } : {},
  }
}

/**
 * **她自己认下的事，什么时候去做。**
 *
 * aims 不是"现在就去"——那是筹划（§2.2.3 b 领会＝筹划）。
 * 夜里认下的，第二天早上去做；白天认下的，一个时辰后去做。
 * **不给她一个半夜三点去米铺的时刻**，那不是她的日子。
 *
 * @param now - 她认下的时候。
 * @returns 该去做的时候。
 */
export function dueOfAim(now: number): number {
  const at = new Date(now)
  const hour = at.getHours()
  if (hour >= 7 && hour < 19) return now + 60 * 60_000
  const next = new Date(now)
  if (hour >= 19) next.setDate(next.getDate() + 1)
  next.setHours(8, 0, 0, 0)
  return Math.max(now + 60 * 60_000, next.getTime())
}

/**
 * **这一步走完了，下一步什么时候开始。**
 *
 * @param task - 这件事。
 * @param steps - 它的步骤表（空 = 一步到底）。
 * @param now - 此刻。
 * @returns 新的事（step 往后挪一格）+ 刚走完的那一步；走完了就是 `final: true`。
 */
export function advanceStep(
  task: Task,
  steps: readonly Step[],
  now: number,
): { readonly task: Task; readonly step: Step | undefined; readonly final: boolean } {
  const index = task.step ?? 0
  if (steps.length === 0) return { task, step: undefined, final: true }
  const step = steps[index]
  if (step === undefined) return { task, step: undefined, final: true }
  const next = index + 1
  const done = next >= steps.length
  return {
    task: {
      ...task,
      step: next,
      /**
       * **下一步什么时候开始，由这一步的时长定。**
       * 不是"一拍一步"——那是钟表的拍子，不是她的日子。
       */
      dueAt: now + (steps[next]?.minutes ?? 1) * 60_000,
    },
    step,
    final: done,
  }
}

/** 这件事的步骤（从动作表来；老数据没有就是一步到底）。 */
export function stepsOf(spec: { readonly steps?: readonly Step[] }): readonly Step[] {
  return spec.steps ?? []
}

/** 下一件事的编号。 */
export function nextId(tasks: readonly Task[]): number {
  return tasks.reduce((max, row) => Math.max(max, row.id), 0) + 1
}

/**
 * 这件事是不是该动身了。
 *
 * `want` → `going` 的条件只有一条：**它是件真事，而且她还没在做别的同一件**。
 * 不看她此刻在不在说话——**说话不该拦住她去做**。
 */
export function readyTasks(tasks: readonly Task[], now: number): readonly Task[] {
  return tasks.filter(row => row.state === 'want' && now >= row.at)
}

/**
 * 到点该收尾的事。
 *
 * 时间到了就执行——**不问她在不在、也不问她还想不想**。
 * 她当时说了要做，这句话就是她的承诺；平台替她把承诺做完。
 */
export function dueTasks(tasks: readonly Task[], now: number): readonly Task[] {
  return tasks.filter(row => (row.state === 'want' || row.state === 'going') && now >= row.dueAt)
}

/**
 * 把一件事记成做成 / 没做成。
 *
 * @param tasks - 原来的账。
 * @param id - 哪一件。
 * @param state - 做成（`done`）还是没做成（`failed`）。
 * @param line - 一句话（她会看到的）。
 * @returns 新的账（旧账不删，做成的最多留 6 条）。
 */
export function closeTask(
  tasks: readonly Task[],
  id: number,
  state: 'done' | 'failed',
  line: string,
): readonly Task[] {
  const next = tasks.map(row => (row.id === id ? { ...row, state, line } : row))
  const open = next.filter(row => row.state === 'want' || row.state === 'going')
  const closed = next.filter(row => row.state === 'done' || row.state === 'failed').slice(-KEEP_DONE)
  /** 保持原来的先后：按 id 排。 */
  return [...open, ...closed].sort((left, right) => left.id - right.id)
}

/** 还有几件没做完。 */
export function openTasks(tasks: readonly Task[]): readonly Task[] {
  return tasks.filter(row => row.state === 'want' || row.state === 'going')
}

/**
 * 她手上那几件事（进提示词的形态）。
 *
 * 只给未完成的——做成的不必每轮提醒（她自己记得，或者记不住才是她的事）。
 *
 * @param tasks - 她的账。
 * @param now - 此刻。
 * @returns 一段；没有就是空字符串。
 */
export function taskPrompt(tasks: readonly Task[], now: number): string {
  const open = openTasks(tasks)
  if (open.length === 0) return ''
  const rows = open.map(row => {
    const left = Math.round((row.dueAt - now) / 60_000)
    const when = left <= 0 ? '该做完了，还没做成' : `还要 ${left} 分钟`
    return `- ${row.what}（${when}）${row.said === '' ? '' : `——你自己说的：「${row.said}」`}`
  })
  return [
    '【你说了要做、还没做成的事】',
    ...rows,
    '（这些不是谁派给你的，是你自己说出口的。平台会替你动手，但做没做成要看事情本身。）',
  ].join('\n')
}
