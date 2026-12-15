/**
 * **短剧剧组：项目骨架。**
 *
 * 一条片子的全部状态落在磁盘上，不留在任何 agent 的对话里。
 * 这样"换个人接着干"才不会丢东西——剧组是会散伙的，片子得留下。
 *
 * 目录（`~/.dsh/ui-copilot/dramas/<id>/`）：
 * ```
 * brief.md          老板交的那句话（原文，不改写——以后对账用）
 * script.md         剧本：场次 + 台词
 * cast.json         演员表：哪个门客演哪个角色
 * shots.json        镜头表（**全片唯一真相源**）
 * assets/characters/<角色>/{front,side,back}.png   定妆图，全片复用
 * assets/scenes/<场景>/{day,night}.png
 * clips/<场次>.mp4   每镜一段
 * out/final.mp4     成片
 * ```
 *
 * 为什么镜头表放 JSON 而不是写进剧本：
 * 剧本是给人读的（"她推门进来，屋里冷"），镜头表是给下游干活的
 * （"中景 / 4 秒 / 首帧用 her-front.png / 缓慢推近"）。
 * 两者混在一起，美术和视频就得从散文里猜参数——猜出来的东西没法验收。
 *
 * @module ui-copilot/drama
 */

/** 景别。写这几个够用，多了没人记得住。 */
export const SHOT_SIZES = ['extreme-wide', 'wide', 'medium', 'close', 'extreme-close'] as const
export type ShotSize = typeof SHOT_SIZES[number]

/**
 * 故事里的一个人。
 *
 * **只写"这是什么人"，不写"谁来演"。**
 * 谁来演在 `cast.json`——那件事归制片，这个人归编剧。
 * 两件事写在一处，改的时候一定有人把另一边覆盖掉。
 */
export interface StoryCharacter {
  /** 剧本内部用的短名，如 `aruo`。场景里靠它引用。 */
  readonly id: string
  /** 戏里的名字，如「阿箬」。 */
  readonly name: string
  /** 外观：只写一次，之后所有镜头靠定妆图复用。 */
  readonly appearance: string
}

/** 一句台词。`at` 是**在第几秒开口**（从这一场开头算）。 */
export interface StoryLine {
  /** 说话的**角色 id**（不是门客名）。 */
  readonly who: string
  readonly text: string
  /** 第几秒开口。0 表示一开场就说。 */
  readonly at: number
}

/**
 * 一场戏。
 *
 * **一场 = 一个事件或一个情绪转折**，不是"一个地点"。
 * 两场都在药铺，但一场是"她不肯说"，一场是"她说了"，那就得是两场——
 * 因为情绪不一样，镜头和光都得换。
 */
export interface StoryScene {
  readonly id: string
  /** 在哪、什么时间、什么光。写具体到美术能画出来。 */
  readonly environment: string
  /** 这一场想让观众感觉到什么。**不是剧情摘要**，是情绪。 */
  readonly emotion: string
  /** 这一场有谁（角色 id）。 */
  readonly characters: readonly string[]
  /** 这一场多长（秒）。 */
  readonly duration: number
  /** 怎么接到下一场（切 / 淡出 / 叠化）。最后一场不写。 */
  readonly transition?: string
  readonly dialogue: readonly StoryLine[]
}

/** 一份故事（`story.json`）。 */
export interface Story {
  readonly title: string
  readonly characters: readonly StoryCharacter[]
  readonly scenes: readonly StoryScene[]
}

/**
 * 中文台词的估算时长（秒）。
 *
 * 语速按 **4.5 字/秒**——这是正常对话的中间值（新闻播报约 6、慢说不超过 3.5）。
 * 为什么要估：得知道这句说完还剩多少时间，否则台词会撞到下一场的开头。
 * **估算只用来做粗校验，真时长等 TTS 出了再量。**
 */
export function lineSeconds(text: string): number {
  const chars = [...text.replace(/[\s，。、！？…—（）「」“”]/gu, '')].length
  return chars / 4.5
}

/** 一个镜头。**下游只照这个干活，不看剧本。** */
export interface DramaShot {
  /** 场次-镜号，如 `s01-03`。排序和引用都靠它。 */
  readonly id: string
  /** 第几场（一个"事件"或"情绪点"算一场）。 */
  readonly scene: string
  /** 画面里有谁——写**角色名**（不是门客名），跟 cast.json 对得上。 */
  readonly cast: readonly string[]
  readonly size: ShotSize
  /** 镜头怎么动（固定 / 缓慢推近 / 跟拍 / 手持轻微晃）。写具体，别写"有电影感"。 */
  readonly motion: string
  /** 秒。多数图生视频模型一段 5 秒，超过要拆。 */
  readonly dur: number
  /** 画面里发生什么。**一镜一件事**，写两件就得拆。 */
  readonly action: string
  /** 台词。没台词的镜头（空镜、动作镜）不写这一项。 */
  readonly line?: { readonly who: string; readonly text: string }
  /**
   * **这一镜拍不拍脸。** 不写就是拍。
   *
   * 为什么要这一个字段（2026-11-23 19:40，制片发现的）：
   * 分镜里明写「脸在画外」（只拍手、肩、背影），可打分器还是拿
   * 「像不像定妆图那张脸」去算 identity——那这一镜**永远过不了线**，
   * 因为它压根没有脸可比。制片的原话：
   * "补一张定妆图，也只是把一个常数换成另一个常数，并不会让分变真。"
   *
   * **这件事归分镜判**，不归代码猜。代码要是靠 action 里有没有"画外"
   * 这几个字去猜，那又是拿词表判语义。
   */
  readonly face?: boolean
  /** 转场到下一镜（切 / 淡出 / 叠化）。最后一镜不写。 */
  readonly transition?: string
}

/**
 * 校验：剧本里的台词，镜头表有没有全部落下来。
 *
 * 为什么需要这一条（**这一条是真踩出来的**）：
 * 2026-11-23 的 30 秒 PoC，剧本 s02 里病人有一句「我没说来抓药」，
 * 分镜裁到只剩阿箬两句——`checkStory` 说剧本没问题，`checkShots` 说镜头表没问题，
 * **两个都对，合起来是漏了一句。**
 *
 * 这是 DramaAgent 里 semantic fidelity 最粗的那一层：
 * 剧本写了而画面里没有，观众就是没看到。**先查得出来的，别拿去问模型。**
 *
 * @param story - 剧本。
 * @param shots - 镜头表。
 * @returns 没落进镜头表的台词。
 */
export function checkCoverage(story: Story, shots: readonly DramaShot[]): string[] {
  const issues: string[] = []
  /** 镜头表里的台词，按「戏里的名字|原文」归集——分镜用的是名字，剧本用的是 id。 */
  const covered = new Set(
    shots
      .filter(shot => shot.line !== undefined)
      .map(shot => `${shot.line!.who}|${shot.line!.text}`),
  )
  for (const scene of story.scenes) {
    for (const line of scene.dialogue) {
      const name = story.characters.find(one => one.id === line.who)?.name ?? line.who
      if (!covered.has(`${name}|${line.text}`)) {
        issues.push(`${scene.id}：「${name}」那句「${line.text.slice(0, 10)}」没落进镜头表——剧本有，片子里没有`)
      }
    }
  }
  return issues
}

/** 一份演员表条目：哪个门客，演哪个角色。 */
export interface CastEntry {
  /** 角色名（剧本里用的名字）。 */
  readonly role: string
  /** 门客名（registry 里的 name）。**空串表示"还没选演员"**。 */
  readonly actor: string
  /** 这个角色跟本体差多少：一句话说清"她是李师师，但要演一个民国女招待"。 */
  readonly note: string
  /** 定妆图的统一描述（外观只写一次，之后所有镜头靠 reference 复用）。 */
  readonly look: string
}

/** 一个剧组项目。 */
export interface DramaProject {
  readonly id: string
  readonly title: string
  /** 老板交的那句话，原文。 */
  readonly brief: string
  readonly cast: readonly CastEntry[]
  readonly shots: readonly DramaShot[]
  readonly createdAt: number
}

/**
 * 校验一份故事。
 *
 * 只报**会让下游干不了活**的错，不报"这个情节不够好"——
 * 情节好坏是人的判断，代码判不了，硬判就是拿规则冒充眼光。
 *
 * @param story - 故事。
 * @returns 问题清单；空数组表示可以进分镜。
 */
export function checkStory(story: Story): string[] {
  const issues: string[] = []
  if (story.title.trim() === '') issues.push('没起名字')
  const chars = new Set<string>()
  for (const one of story.characters) {
    if (chars.has(one.id)) issues.push(`角色 id 重复：${one.id}`)
    chars.add(one.id)
    if (one.name.trim() === '') issues.push(`角色 ${one.id}：没写戏里的名字`)
    if (one.appearance.trim() === '') issues.push(`角色 ${one.name || one.id}：没写长什么样（美术画不出来）`)
  }
  if (story.characters.length === 0) issues.push('一个人都没有')
  const sceneIds = new Set<string>()
  for (const scene of story.scenes) {
    if (sceneIds.has(scene.id)) issues.push(`场次 id 重复：${scene.id}`)
    sceneIds.add(scene.id)
    if (scene.environment.trim() === '') issues.push(`${scene.id}：没写在哪、什么光`)
    if (scene.emotion.trim() === '') issues.push(`${scene.id}：没写这一场要让观众感觉到什么`)
    if (scene.characters.length === 0) issues.push(`${scene.id}：这一场一个人都没有`)
    for (const who of scene.characters) {
      if (!chars.has(who)) issues.push(`${scene.id}：出场角色「${who}」不在角色表里`)
    }
    if (!(scene.duration > 0)) issues.push(`${scene.id}：时长要大于 0`)
    /** 台词按人分组，查同一个人的两句有没有叠在一起。 */
    const byWho = new Map<string, { at: number; end: number; text: string }[]>()
    for (const line of scene.dialogue) {
      if (!scene.characters.includes(line.who)) {
        issues.push(`${scene.id}：台词是「${line.who}」说的，但那人不在这一场`)
      }
      if (line.text.trim() === '') issues.push(`${scene.id}：有一句空台词`)
      if (line.at < 0) issues.push(`${scene.id}：台词开始时间不能是负的`)
      const end = line.at + lineSeconds(line.text)
      if (line.at >= scene.duration) {
        issues.push(`${scene.id}：「${line.text.slice(0, 8)}」开口时这一场已经结束了`)
      } else if (end > scene.duration + 0.01) {
        issues.push(
          `${scene.id}：「${line.text.slice(0, 8)}」说完要 ${end.toFixed(1)} 秒，超过这一场的 ${scene.duration} 秒`,
        )
      }
      const list = byWho.get(line.who) ?? []
      list.push({ at: line.at, end, text: line.text })
      byWho.set(line.who, list)
    }
    for (const [who, list] of byWho) {
      const sorted = [...list].sort((a, b) => a.at - b.at)
      for (let i = 1; i < sorted.length; i += 1) {
        const prev = sorted[i - 1]!
        const now = sorted[i]!
        if (now.at < prev.end - 0.01) {
          issues.push(
            `${scene.id}：「${who}」的两句话撞在一起了（「${prev.text.slice(0, 6)}」还没说完就接了「${now.text.slice(0, 6)}」）`,
          )
        }
      }
    }
  }
  if (story.scenes.length === 0) issues.push('一场戏都没有')
  return issues
}

/**
 * 从故事生成一张**空的**演员表。
 *
 * 每个角色一行，`actor` 留空——制片照着这张表去挑人。
 * 为什么不让他自己从零写：**格式交给代码，判断交给他。**
 * 表头和各行的位置是死的，只有"谁来演"那一格要他想。
 */
export function castFromStory(story: Story): CastEntry[] {
  return story.characters.map(one => ({
    role: one.name,
    actor: '',
    note: '',
    look: one.appearance,
  }))
}

/**
 * 校验镜头表。
 *
 * 只报**会让下游干不了活**的错，不报"风格建议"：
 * 1. id 重复 → 引用会串
 * 2. 出场角色不在演员表里 → 美术不知道该出谁的定妆图
 * 3. 一镜超过 6 秒 → 多数图生视频模型一段就 5 秒，超了要拆
 * 4. 没写 action → 视频组不知道拍什么
 * 5. 有台词但 who 不在 cast 里 → 配音不知道谁念
 *
 * @param shots - 镜头表。
 * @param cast - 演员表。
 * @returns 问题清单；空数组表示可以开工。
 */
export function checkShots(
  shots: readonly DramaShot[],
  cast: readonly CastEntry[],
): string[] {
  const issues: string[] = []
  const ids = new Set<string>()
  const roles = new Set(cast.map(entry => entry.role))
  for (const shot of shots) {
    if (ids.has(shot.id)) issues.push(`镜号重复：${shot.id}`)
    ids.add(shot.id)
    for (const who of shot.cast) {
      if (!roles.has(who)) issues.push(`${shot.id}：画面里的「${who}」不在演员表里`)
    }
    if (shot.action.trim() === '') issues.push(`${shot.id}：没写画面里发生什么`)
    if (shot.dur > 6) issues.push(`${shot.id}：${shot.dur} 秒太长，图生视频一段多数只有 5 秒，拆开`)
    if (shot.dur <= 0) issues.push(`${shot.id}：时长要大于 0`)
    if (shot.line !== undefined && !shot.cast.includes(shot.line.who)) {
      issues.push(`${shot.id}：台词是「${shot.line.who}」说的，但那人不在画面里`)
    }
  }
  return issues
}

/**
 * 总时长（秒）。
 *
 * 为什么要算：一条"短剧"到底是 30 秒还是 3 分钟，决定要生成多少个镜头——
 * 3 分钟按 4 秒一镜就是 45 个镜头，成本差十倍。**先看数，再决定拍多长。**
 */
export function totalSeconds(shots: readonly DramaShot[]): number {
  return shots.reduce((sum, shot) => sum + (Number.isFinite(shot.dur) ? shot.dur : 0), 0)
}

/**
 * 还缺哪些资产。
 *
 * 美术这一环的验收标准就是这个函数返回空数组：
 * 每个出场角色的定妆图都有、每个用到的场景都有。
 * **不靠"美术说做完了"，靠数得出来。**
 *
 * @param shots - 镜头表。
 * @param cast - 演员表。
 * @param have - 已经有的资产路径（相对 assets/）。
 * @returns 缺的资产描述。
 */
export function missingAssets(
  shots: readonly DramaShot[],
  cast: readonly CastEntry[],
  have: readonly string[],
): string[] {
  const need = new Set<string>()
  const appearing = new Set(shots.flatMap(shot => shot.cast))
  for (const entry of cast) {
    if (!appearing.has(entry.role)) continue
    /**
     * **没选演员的角色，不该被要定妆图。**
     *
     * 踩过（2026-11-23 下午，阿箬那个 30 秒 PoC）："病人"这一角 `actor` 还是空的
     * （老板还没挑人），可这个函数照样报 `characters/病人/front.png` 缺失——
     * 美术会照单去画一张脸，画完才发现没人演。
     *
     * 该报的是"这角还没选演员"，那是**选角**的事，不是美术的事。
     */
    if (entry.actor.trim() === '') {
      need.add(`（还没选演员）${entry.role}`)
      continue
    }
    need.add(`characters/${entry.role}/front.png`)
  }
  const haveSet = new Set(have)
  return [...need].filter(path => path.startsWith('（') || !haveSet.has(path))
}
