/**
 * **她读自己的一生，写下第一版"我是谁"。**
 *
 * 2026-12-13 16:35，老板：
 *
 *   "应该首先让 llm 从这个小传来确认自我画像（我对我的确认，我对世界的确认，
 *    我对他人的确认，说白了就是从小传先确立第一版带三观的自我画像）"
 *   "生活经验对于三观的改变是有的但是是缓慢的，人的当下来源于历史和当下，当下只是增量。"
 *   "我们做的是机制，对于每个 agent 不需要重复造轮子。"
 *
 * ## 这个机制干什么
 *
 * ```
 * 小传（backstory.md，人造的原始记忆）
 *     ↓ 造好之后、第一次开口之前，读一遍（一次，不是每轮）
 * 第一版三观（self / world / others）
 *     ↓ 存进 creed.json，标 from:'backstory'
 * 之后每一轮都带着，慢慢被生活顶松、改写（from:'lived' 的增量）
 * ```
 *
 * ## 三条边界
 *
 * 一、**只跑一次。** creed 里已经有 `from:'backstory'` 的三格就不再跑——重跑等于让她每轮重新解释自己，
 *    那她就永远没有"我原先是这么想的"这个底。
 * 二、**没有小传就不跑。** 不许拿一句摘要顶替一生——李师师原来那个 37 字的摘要
 *    （"汴京矾楼的头牌…"）是她的全部自我，而真正的小传有 4273 字。
 * 三、**写下的东西标来源。** `from:'backstory'` 是底色（历史），`from:'lived'` 是增量（当下）。
 *    拼提示词时分开写：底色是"你一直是这么看的"，增量是"你后来慢慢改的"。
 *
 * @module ui-copilot/self-image
 */

import { readdir, readFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import type { Creed, CreedKey, CreedLine } from './companion-creed.js'
import { readCreed, writeCreed } from './companion-creed.js'

/** 底色三格：她对自己 / 对世界 / 对他人。 */
export const IMAGE_KEYS = ['self', 'world', 'others'] as const
export type ImageKey = (typeof IMAGE_KEYS)[number]

/** 提示词里怎么说这三格（人话，不是字段名）。 */
export const IMAGE_LABEL: Readonly<Record<ImageKey, string>> = {
  self: '你是个什么人',
  world: '世上是怎么回事',
  others: '人是怎么回事',
}

/**
 * **按名字找她的角色包目录。**
 *
 * 目录名是拼音（`lishishi`），人的名字是中文（`李师师`）——两套。
 * 映射只能从每个包的 `role.json` 里读 `name` 建，不靠"名字转拼音"这种猜法
 * （猜错了就读不到小传，而她不会说自己为什么空着）。
 *
 * 扫一次缓存；扫不到就返回空串，**不编一个路径**。
 */
let packDirCache: Map<string, string> | undefined

const packRoots = (): string[] => {
  const base = dirname(fileURLToPath(import.meta.url))
  return [join(base, '..', 'packs', 'companions'), join(base, '..', '..', 'packs', 'companions')]
}

/**
 * 查某个名字的角色包目录。
 *
 * @param name - 她的名字（中文）。
 * @returns 目录绝对路径；没有就是空串。
 */
export const packDirOf = async (name: string): Promise<string> => {
  if (packDirCache === undefined) {
    const map = new Map<string, string>()
    for (const root of packRoots()) {
      let entries: string[] = []
      try {
        entries = await readdir(root)
      } catch {
        continue
      }
      for (const entry of entries) {
        const dir = join(root, entry)
        try {
          const role = JSON.parse(await readFile(join(dir, 'role.json'), 'utf8')) as { name?: unknown }
          if (typeof role.name === 'string' && role.name.trim() !== '') map.set(role.name.trim(), dir)
        } catch {
          /* 没有 role.json 的目录跳过 */
        }
      }
      if (map.size > 0) break
    }
    packDirCache = map
  }
  return packDirCache.get(name.trim()) ?? ''
}

/**
 * 读她的小传。
 *
 * @param packDir - 角色包目录（`packs/companions/<id>`）。
 * @returns 小传全文；没有就是空串（**不拿摘要顶替**）。
 */
export const readBackstory = async (packDir: string): Promise<string> => {
  try {
    return (await readFile(join(packDir, 'backstory.md'), 'utf8')).trim()
  } catch {
    return ''
  }
}

/**
 * 拼"读小传"那一次请求。
 *
 * **只让她用第一人称写三句**，不要分析、不要总结人生、不要写"我性格开朗"。
 * 判据：写出来的是她认下的话，不是别人给她的评语。
 *
 * @param name - 她的名字（只在"说话的人是谁"这一层用，不写进结论）。
 * @param backstory - 小传全文。
 * @returns system 与 user 两段。
 */
export const buildPrompt = (name: string, backstory: string): { system: string; user: string } => ({
  system: [
    '你在读一个人的自传体回忆。读完之后，**用她自己的口吻**写下她此刻认下的三句话。',
    '',
    '规矩只有四条：',
    '一、**第一人称**，像人心里的话，不要"我性格…""我认为…"这种总结腔。',
    '二、**每句一句，不超过 40 字。** 长了她背不下来，也就不是她的话了。',
    '三、**从她的经历里长出来，不是从性格标签推出来。**',
    '   反例："我是个敏感的人"（标签）。正例："看穿一个人之后，就很难再喜欢他"（经历长出来的）。',
    '四、**写她在这一刻真会认下的话。** 她可能还有犹豫、有没说出口的，不要替她下结论。',
    '',
    '输出严格是这三行 JSON（别的都不要）：',
    '{"self":"你是个什么人","world":"世上是怎么回事","others":"人是怎么回事"}',
  ].join('\n'),
  user: [
    `她的名字（只在你自己心里叫，不要写进结论）：${name}`,
    '',
    '她的回忆：',
    backstory,
  ].join('\n'),
})

/**
 * 把模型那一行 JSON 变成三格。
 *
 * **解析失败就返回空**——宁可没有底色，也不许编三句充数。
 *
 * @param raw - 模型输出（可能带代码围栏）。
 * @returns 三格；解析不出来就是空数组。
 */
export const parseImage = (raw: string): { key: ImageKey; text: string }[] => {
  const match = /\{[\s\S]*\}/u.exec(raw)
  if (match === null) return []
  let parsed: unknown
  try {
    parsed = JSON.parse(match[0])
  } catch {
    return []
  }
  if (parsed === null || typeof parsed !== 'object') return []
  const row = parsed as Record<string, unknown>
  const out: { key: ImageKey; text: string }[] = []
  for (const key of IMAGE_KEYS) {
    const text = typeof row[key] === 'string' ? row[key].trim() : ''
    if (text === '') continue
    out.push({ key, text: text.slice(0, 60) })
  }
  return out
}

/**
 * 确保她有第一版底色。
 *
 * @param options.root - 陪伴型根目录。
 * @param options.name - 她的名字（存 creed 时用的实体 id）。
 * @param options.packDir - 角色包目录。
 * @param options.generate - 调模型的入口（由调用方注入，模块不直接碰 ctx）。
 * @param options.at - 现在。
 * @returns 这次是否真的生成了（false = 已有底色 / 没有小传 / 生成失败）。
 */
export const ensureSelfImage = async (options: {
  readonly root: string
  readonly name: string
  readonly packDir: string
  readonly generate: (system: string, user: string) => Promise<string>
  readonly at: number
}): Promise<boolean> => {
  const creed: Creed = await readCreed(options.root, options.name).catch(() => ({ lines: [] as readonly CreedLine[] }))
  /** 一、已经有底色了就不再跑——她得有"我原先是这么想的"这个底。 */
  if (creed.lines.some(line => line.from === 'backstory')) return false
  /** 二、没有小传就不跑。**不拿摘要顶替一生。** */
  const backstory = await readBackstory(options.packDir)
  if (backstory === '') {
    console.log(`[ui-copilot] self-image.skip name=${options.name} why=no-backstory`)
    return false
  }
  const { system, user } = buildPrompt(options.name, backstory)
  let raw = ''
  try {
    raw = await options.generate(system, user)
  } catch (error) {
    console.log(`[ui-copilot] self-image.failed name=${options.name} detail=${String((error as Error)?.message ?? error).slice(0, 100)}`)
    return false
  }
  const image = parseImage(raw)
  if (image.length === 0) {
    console.log(`[ui-copilot] self-image.bad-json name=${options.name} raw=${raw.slice(0, 120).replace(/\n/g, ' ')}`)
    return false
  }
  /** 三、写进去，标来源：这是底色（历史），不是生活里改出来的增量。 */
  const lines: CreedLine[] = image.map(row => ({
    key: row.key as CreedKey,
    text: row.text,
    at: options.at,
    hits: 0,
    drift: 0,
    from: 'backstory' as const,
  }))
  await writeCreed(options.root, options.name, {
    ...creed,
    lines: [...lines, ...creed.lines],
    backstoryPath: join(options.packDir, 'backstory.md'),
  })
  console.log(`[ui-copilot] self-image.done name=${options.name} lines=${lines.map(row => row.key).join(',')}`)
  return true
}
