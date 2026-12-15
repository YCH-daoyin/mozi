/**
 * **她会什么——程序性记忆。**
 *
 * 2026-11-25 下午，老板问："学到的怎么一步一步变成她身上的本事？写文件吗？还是用记忆库？"
 *
 * 答案是第三种：**存成技能账，够了就压缩成一句"会"**。
 *
 * ```
 * ① 第一次试 → trace 记一条（她回想时用）
 * ② 第三次成 → skills.jsonl 记一笔（平台判"该不该内化"）
 * ③ 内化   → 提示词里出现一句"你会：…"（此后不用想）
 * ```
 *
 * 三条硬规矩：
 * 一、**只在她自己试过之后才内化**——我们写进去的"会"是设定，不是本事；
 * 二、**内化后要压缩，最多一句**——攒成操作手册，她就开始念手册；
 * 三、**允许永远学不会**——`handiness` 太低的人，手上的活练一辈子也成不了"会"。
 *
 * 为什么不用向量库：向量库按"像不像"检索，记不住"第 3 次""成了 2 次"。
 * **技能要计数，计数必须精确。** 向量库留给"她记得什么话"。
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

import { learningCost, neverMastered, type LearnKind, type Traits } from './companion-traits.js'

/** 一条技能。 */
export interface Skill {
  /** 稳定 id，例如 `examine:brick`。 */
  readonly id: string
  /** 她怎么叫这件事（一句人话）。 */
  readonly name: string
  readonly kind: LearnKind
  /** 试过几次。 */
  readonly tries: number
  /** 成过几次。 */
  readonly wins: number
  /** 试过 / 练过 / 会了。 */
  readonly level: 'tried' | 'practiced' | 'mastered'
  readonly lastAt: number
  /** 哪几次试出来的（trace 时间戳）。**没有出处就是我们从外面塞的。** */
  readonly from: readonly string[]
}

/** 提示词里"会"的最多条数——多了就成操作手册。 */
export const MASTERED_LIMIT = 5

export function skillsPath(root: string, entityId: string): string {
  return join(root, entityId, 'skills.jsonl')
}

/**
 * 读她的技能账。
 * @param root - 陪伴型根目录。
 * @param entityId - 谁。
 * @returns 技能列表；读坏了当空，不抛。
 */
export async function readSkills(root: string, entityId: string): Promise<Skill[]> {
  try {
    const text = await readFile(skillsPath(root, entityId), 'utf8')
    const rows: Skill[] = []
    for (const line of text.split('\n')) {
      const trimmed = line.trim()
      if (trimmed === '') continue
      try {
        const row = JSON.parse(trimmed) as Skill
        if (typeof row.id === 'string' && typeof row.name === 'string') rows.push(row)
      } catch { /* 坏行丢掉 */ }
    }
    return rows
  } catch {
    return []
  }
}

/**
 * 记一次尝试，并判断有没有到"会"。
 *
 * @param root - 同上。
 * @param entityId - 谁。
 * @param input - 这次试的是什么、成没成、什么时候。
 * @param traits - 她的底子（决定几次算会）。
 * @returns 更新后的那条技能 + 这一次是不是刚好"学会"。
 */
export async function noteTry(
  root: string,
  entityId: string,
  input: { readonly id: string; readonly name: string; readonly kind: LearnKind; readonly ok: boolean; readonly at: number },
  traits: Traits,
): Promise<{ readonly skill: Skill; readonly justMastered: boolean }> {
  const all = await readSkills(root, entityId)
  const index = all.findIndex(row => row.id === input.id)
  const before = all[index]
  const tries = (before?.tries ?? 0) + 1
  const wins = (before?.wins ?? 0) + (input.ok ? 1 : 0)
  const cost = learningCost(traits, input.kind)
  /**
   * 内化要两个条件：成过 `cost` 次；而且这一类她不是"永远学不会"。
   *
   * 手上功夫太低的人，成多少次都停在"练过"——**她可以勉强做，但那不叫会。**
   */
  const level: Skill['level'] = wins >= cost && !neverMastered(traits, input.kind)
    ? 'mastered'
    : wins >= 2
      ? 'practiced'
      : 'tried'
  const skill: Skill = {
    id: input.id,
    name: input.name,
    kind: input.kind,
    tries,
    wins,
    level,
    lastAt: input.at,
    from: [...(before?.from ?? []), String(input.at)].slice(-6),
  }
  const next = index < 0 ? [...all, skill] : all.map((row, at) => (at === index ? skill : row))
  await mkdir(join(root, entityId), { recursive: true })
  await writeFile(skillsPath(root, entityId), `${next.map(row => JSON.stringify(row)).join('\n')}\n`, 'utf8')
  return { skill, justMastered: level === 'mastered' && before?.level !== 'mastered' }
}

/**
 * 把技能账翻成提示词。
 *
 * **两句分开**：
 * - 「你已经会的」——直接做，不用想（这才叫上手）
 * - 「你在学的」——要试一下（这才叫人）
 *
 * @param skills - 技能账。
 * @returns 一段提示词；空账返回空字符串。
 */
export function skillsPrompt(skills: readonly Skill[]): string {
  const mastered = skills.filter(row => row.level === 'mastered').slice(-MASTERED_LIMIT)
  const learning = skills.filter(row => row.level !== 'mastered').slice(-3)
  const lines: string[] = []
  if (mastered.length > 0) {
    lines.push('【你已经会的（不用想，直接做）】', ...mastered.map(row => `- ${row.name}`))
  }
  if (learning.length > 0) {
    lines.push('【你在学的（还得试一下）】', ...learning.map(row => `- ${row.name}`))
  }
  return lines.join('\n')
}
