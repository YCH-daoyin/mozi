/**
 * 武功库：**遇到什么情况、按什么手法办**的经验。
 *
 * 它和"兵器"（工具）不是一回事：
 * - 兵器是"能做什么"（read/bash/web_fetch），由基座授予；
 * - 武功是"什么时候该用哪只手、先做什么后做什么、什么情况别这么做"，判断权在模型。
 *
 * 形态沿用 Claude Agent Skills / OpenClaw 的做法：**给模型读的文本**，不是代码。
 * 写死成流程的（一律 A→B→C）应该进代码，不该进这里——那会变成"看起来像经验"的
 * 流水线，模型只会照背，不会判断。
 *
 * 三个来源（老板定的）：
 * 1. `platform`：平台给的通用手法，任何岗位都适用；
 * 2. `business`：业务包给的行规（掌柜的店规就属于这类）；
 * 3. `learned`：他自己从经历里练出来的（现在还没有，占位）。
 *
 * @module ui-copilot/skills
 */

/** 一门武功的来历。 */
export type SkillSource = 'platform' | 'business' | 'learned' | 'imported'

/** 一门武功。 */
export interface Skill {
  /** 稳定 id（出厂记录与界面上都用它）。 */
  readonly id: string
  /** 名字：给人看的，最好一眼知道是干什么的。 */
  readonly name: string
  /** 一句话：什么时候该用（这是模型决定"用不用"的唯一依据）。 */
  readonly when: string
  /**
   * 手法正文：怎么写、先做什么、遇到什么改主意。
   *
   * 必须写**判断依据**，不能写死顺序——「先问 A 再问 B」是流程，
   * 「A 不清楚就先问 A，清楚了直接办」才是手艺。
   */
  readonly how: string
  /** 明确不该做的（防"只学形不学神"）。 */
  readonly dont: string
  /** 这门手艺要哪几只手；一只都没有时它会说"我做不到"，而不是编。 */
  readonly needs: readonly string[]
  readonly source: SkillSource
  /** 导入的手艺：手册（SKILL.md）的绝对路径；平台自写的那几门没有它。 */
  readonly entry?: string
}

/**
 * 平台**不再提供**"武功"。
 *
 * 之前这里有三门（接活先问清、汇报说结果、想不起来就查），它们是**底线**不是本事：
 * 正常人不用教就会，教了也只是"别犯蠢"。真正的手艺是"不教就一定做错"的东西——
 * 比如 xlsx 的"零公式错误、必须用公式不写死数、改别人的文件先找它标的输入格"。
 *
 * 所以那三条降级进了 `limits.ts` 的底线段（人人都有，不算可选），
 * 这里只留**导入的手艺**（`skills-imported/`）。
 */
export const PLATFORM_SKILLS: readonly Skill[] = []

/** 全部可选的武功（业务包自带的在 `packs/` 里，不在这里）。 */
export const SKILLS: readonly Skill[] = [...PLATFORM_SKILLS]

/**
 * 运行时注册表：导入的武功启动时才读得到，静态常量装不下它们。
 * 查表先查这里，再查静态那几门——导入的优先级更高（同名时以导入的为准）。
 */
const runtime = new Map<string, Skill>()

/**
 * 注册一批武功（导入用）。
 * @param rows - 武功。
 */
export function registerSkills(rows: readonly Skill[]): void {
  for (const row of rows) runtime.set(row.id, row)
}

/** 当前可用的全部武功（静态 + 导入）。 */
export function allSkills(): readonly Skill[] {
  return [...SKILLS, ...runtime.values()]
}

/**
 * 按 id 取武功。
 * @param id - 武功 id。
 * @returns 武功；没有就是 undefined（不编一门出来）。
 */
export function skillById(id: string): Skill | undefined {
  return runtime.get(id) ?? SKILLS.find(skill => skill.id === id)
}

/**
 * 把选中的武功拼成一段**给模型读**的提示词。
 *
 * 为什么整段塞进人设而不是"只给目录、让他自己读文件"：
 * 现在一门武功的正文只有几百字，塞进去最省事、也最不容易出错（不需要它先学会
 * 用 read 去翻自己的手册）。等武功多了、一段塞不下时，再改成"目录 + 按需读"——
 * 那时候要改的是这里，不是每一门武功。
 *
 * @param ids - 选中的武功 id。
 * @returns 一段中文；一门都没选时返回空串（不占上下文）。
 */
export function skillsPrompt(ids: readonly string[], entryOverride?: Readonly<Record<string, string>>): string {
  const picked = ids.map(skillById).filter((skill): skill is Skill => skill !== undefined)
  if (picked.length === 0) return ''
  const blocks = picked.map(skill => {
    /**
     * 导入的手艺：手册**已经拷进这个人的工作区**（出厂时拷的），
     * 所以这里用拷贝后的路径，而不是仓库里的源路径——
     * 源路径在他手伸不到的地方，写了也读不了（实测被 guard 拦下）。
     */
    const landed = entryOverride?.[skill.id]
    const how = skill.entry !== undefined && landed !== undefined
      ? `这门手艺的完整做法写在 ${landed}。动手之前先读它，按它写的顺序和判据做；脚本在 ${landed.replace(/SKILL\.md$/, 'scripts')}。`
      : skill.how
    return [
      `【${skill.name}】`,
      `什么时候用：${skill.when}`,
      `怎么做：\n${how}`,
      `不该做的：${skill.dont}`,
    ].join('\n')
  })
  return [
    '你会下面这几手（是**判断依据**，不是让你照背的流程；情况不对就换办法）：',
    '',
    ...blocks,
  ].join('\n')
}

/**
 * 导入的武功（外部世界真有的手艺）。
 *
 * 和上面那几门的区别：那几门是**常识**（防蠢），这些是**手艺**（增能）——
 * 判据具体、带可执行脚本、做错了有代价。
 *
 * 为什么只把"名字 + 何时用 + 手册路径"放进提示词：
 * 一门真手艺的正文可能上万字（xlsx 那份 9.7KB），全塞进去会挤掉真正的上下文。
 * 所以这里只给**目录**，要用手艺时它自己去 `read` 那份 SKILL.md——
 * 这就是渐进式披露，抄的是人家的设计。
 *
 * @param dir - 导入目录（每个子目录一门武功，含 SKILL.md）。
 * @returns 武功列表；目录不存在或读不了就是空数组（不编）。
 */
export async function loadImportedSkills(dir: string): Promise<readonly Skill[]> {
  const { readdir, readFile } = await import('node:fs/promises')
  const { join } = await import('node:path')
  let names: string[] = []
  try {
    names = (await readdir(dir, { withFileTypes: true })).filter(row => row.isDirectory()).map(row => row.name)
  } catch {
    return []
  }
  const out: Skill[] = []
  for (const name of names) {
    const file = join(dir, name, 'SKILL.md')
    let text = ''
    try { text = await readFile(file, 'utf8') } catch { continue }
    const front = /^---\n([\s\S]*?)\n---\n/.exec(text)
    if (front === null) continue
    const head = front[1] ?? ''
    const field = (key: string): string => {
      const line = head.split('\n').find(row => row.startsWith(`${key}:`)) ?? ''
      return line.replace(new RegExp(`^${key}:\\s*`), '').replace(/^["']|["']$/g, '').trim()
    }
    const id = field('name') || name
    /**
     * "什么时候用"取 description 的第一句：它本来就是写给"决定用不用"的人看的。
     * 不自己概括——概括会丢判据，那正是我们该抄的东西。
     */
    const description = field('description').replace(/\s+/g, ' ')
    const when = description.split(/(?<=[.。])\s/)[0] ?? description
    out.push({
      id: `imported:${id}`,
      name: id,
      when: when.slice(0, 300),
      /**
       * 正文不在这里。这里是**手册**：要用这门手艺，先读它。
       * 路径写死为绝对路径，因为 agent 的工作目录可能不同。
       */
      how: `这门手艺的完整做法写在 ${file}。动手之前先读它，按它写的顺序和判据做；脚本在 ${join(dir, name, 'scripts')}。`,
      dont: '不要凭印象做：没读手册就先读；手册里说必须先重算/先验证的步骤，不许跳过。',
      needs: ['bash', 'read', 'write', 'working_directory'],
      source: 'imported',
      entry: file,
    })
  }
  return out
}
