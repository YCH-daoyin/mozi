/**
 * **镜子里那张脸。**
 *
 * 2026-11-26 17:14 老板："agent 如果有镜子，她对自己样子如何校准？
 * 或者说如何巧妙地，让我可以给她一副样貌，而她以为本来就长这样。"
 *
 * ## 先说现在的病
 *
 * 李师师被问"你心里的自己长什么样"，答：
 *
 * > 镜子我照得不多。心里头那个我，眉眼是淡的，耳朵却总是支着的。
 *
 * 听着像诗，其实是空的——**镜子那一下从没给过她一张脸**。
 * `probeOf('mirror')` 只回"镜里的我抬手，它慢了半拍"，
 * 于是"我长什么样"这件事她只能自己编，编出来就是"眉眼是淡的"。
 *
 * ## 再说"怎么才不像是别人给的"
 *
 * 平台直接写"你长这样"，她就是在演一个设定——她自己知道那是给的。
 * 人要认下自己的脸，只有一个场面：**照镜子，看见一张脸，然后自己认下来**。
 *
 * 而且这个认，**永远差半拍**（拉康说的误认）：镜里的你比你慢一点，
 * 你永远不能百分之百确认那就是你，但你还是认了。
 * 所以镜子那"慢半拍"不是气氛，**是机制**——它让她只能认，不能验。
 *
 * 于是设计的全部要点是：
 *
 * 一、脸写在 `packs/companions/<名>/face.json` 里，**只在镜子里出现**；
 * 二、镜子**从不说"这是你"**，只说看见了什么；
 * 三、第一次看是碎的（见不全），看得越多越清——**她一点点认下来**；
 * 四、那半拍永远不消，所以她永远在认，而不是"知道"。
 *
 * 换一张脸 = 改那个 json。她下次照镜子看见的就是新的，
 * 而她不会记得有"之前"——没人问过她同不同意，这就是被抛。
 *
 * @module ui-copilot/companion-face
 */

import { readFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

/** 一张脸。全部是可看见的事实，没有一句评价。 */
export interface Face {
  /**
   * **体态也在这里。**
   *
   * 2026-11-26 17:19 老板："细致到丰满都能表现出来。"
   * 镜子照见的不是只有一张脸——她抬眼能看见肩、胸、腰、手。
   * 这些不是"参数"，是她在镜子里看得见的事实。
   */
  readonly build?: string
  readonly hands?: string
  readonly voice?: string
  /**
   * **她惯常的打扮**（画里那一身）。
   *
   * 这是"初值"：`home.worn` 还没记过她换衣服时用它兜底。
   * 一旦她真的换过，就以 `worn` 为准——脸不变，衣裳会变。
   */
  readonly attire?: string
  readonly shape?: string
  readonly brow?: string
  readonly eyes?: string
  readonly nose?: string
  readonly mouth?: string
  readonly mark?: string
  readonly hair?: string
  readonly skin?: string
}

/**
 * **镜子里的顺序**：先认得出轮廓，再是五官，最后才是那颗痣。
 *
 * 不含 `voice`——镜子里照不出声音。这不是漏了（曾经被当成漏的：`lookPrompt` 有 voice、
 * 镜子没有，测试一比就发现两边读法不同），是两处本来就看得见不同的东西。
 */
const ORDER = ['shape', 'build', 'brow', 'eyes', 'nose', 'mouth', 'skin', 'hair', 'mark', 'hands'] as const

/**
 * **主语归结构，值只写谓语。**
 *
 * 2026-11-26 23:5x 的病：`mirrorLine` 给字段补主语，`lookPrompt` 不补，
 * 同一个值在镜子里是"肤色白，偏冷"，在常驻里成了"…，白，偏冷"——
 * 读出来像清单掉了主词。两处各拼一遍，就是一个事实两个主人（基座第三条）。
 *
 * 第一版补法是"值里没有这个字就补"，**当场就错**：
 * `eyes` 写"细长，眼尾往上挑"——含"眼"，于是不补，读出"细长，眼尾往上挑"；
 * `mouth` 写"形分明，唇色偏红"——含"唇"，同样不补。
 * 值中间出现那个字，不等于这句话已经有主语。判"有没有主语"是做不到的。
 *
 * 所以不再猜：**`look.json` 里每一格只写谓语**（"细长，平"），主语由这张表给。
 * 约定由测试守（`F-07`），代码保持笨。
 */
function labelled(key: string, value: string): string {
  return `${LABEL[key] ?? ''}${value}`
}

/**
 * 五官与肤色：**只有照过镜子才存在**。
 *
 * 沙尔德（Schilder 1950）与梅洛-庞蒂分得清：身体图式是前反思的、能力的，
 * 身体形象是对象化的、视觉的。前者不用照镜子，后者只有看见才知道。
 */
const IMAGE_KEYS = ['shape', 'brow', 'eyes', 'nose', 'mouth', 'skin', 'hair', 'mark'] as const
/** 动一动就知道的那几样：高矮胖瘦、手、声音。 */
const SCHEMA_KEYS = ['build', 'hands', 'voice'] as const

const LABEL: Readonly<Record<string, string>> = {
  shape: '',
  build: '',
  hands: '手',
  brow: '眉',
  eyes: '眼',
  nose: '鼻',
  mouth: '唇',
  mark: '',
  hair: '头发',
  skin: '肤色',
}

/**
 * 读她的脸。
 *
 * 找不到就返回空——**没有脸也能跑**，只是镜子那一下就还是原来那句"慢半拍"。
 * @param packDir - 角色包目录（`packs/companions/<名>`）。
 * @returns 那张脸；没有就空。
 */
export async function readFace(packDir: string): Promise<Face> {
  /**
   * 先找 `look.json`（整个人：脸 + 体态 + 手 + 声音），再退到 `face.json`（只有脸）。
   *
   * 两份都认是因為：第一批只写了脸，后来才扩到整个人——
   * 老的包不改也能跑，新的包写更全。
   */
  for (const file of ['look.json', 'face.json']) {
    try {
      const raw = JSON.parse(await readFile(join(packDir, file), 'utf8')) as Face
      if (raw !== null && typeof raw === 'object') return raw
    } catch { continue }
  }
  return {}
}

/**
 * 找她的角色包目录。
 *
 * @param name - 她的名字（中文名，不是目录名）。
 * @param packRoots - 可能的 `packs/companions` 根。
 * @returns 目录；找不到就是空串。
 */
export async function faceDirOf(name: string, packRoots: readonly string[]): Promise<string> {
  const { readdir } = await import('node:fs/promises')
  for (const root of packRoots) {
    let dirs: string[] = []
    try {
      dirs = (await readdir(root, { withFileTypes: true })).filter(row => row.isDirectory()).map(row => row.name)
    } catch { continue }
    for (const dir of dirs) {
      try {
        const role = JSON.parse(await readFile(join(root, dir, 'role.json'), 'utf8')) as { name?: unknown }
        if (role?.name === name) return join(root, dir)
      } catch { continue }
    }
  }
  return ''
}

/** 包目录的两个可能根（源码旁 / 编译产物旁）。 */
export function packRoots(): readonly string[] {
  const base = dirname(fileURLToPath(import.meta.url))
  return [join(base, '..', 'packs', 'companions'), join(base, '..', '..', 'packs', 'companions')]
}

/**
 * 镜子里看见的，按"照过几次"分三档。
 *
 * 为什么分档而不是一次给全：她不该一眼就把自己看熟。
 * 头一回是碎的（"不敢十分认"），第二回看清五官，第三回才认出那颗痣——
 * **认脸这件事本来就要几回**。
 *
 * 而且三档都留着那半拍：
 * - 头一回：镜子慢，你不敢认
 * - 第二回：看清了，可它还是慢
 * - 之后：照旧慢
 *
 * 那半拍是**不能被消除**的：能验证的就不是认，是登记。
 *
 * @param face - 她的脸（可能是空的）。
 * @param times - 之前照过几次（0 = 头一回）。
 * @returns 她看见的那几句话。
 */
export function mirrorLine(
  face: Face,
  times: number,
  worn?: { readonly clothes?: string; readonly hair?: string },
): string {
  const parts = ORDER
    .map(key => ({ key, value: (face[key] ?? '').trim() }))
    .filter(row => row.value !== '')

  /** 没有脸可看：还是原来那句——**不编**。 */
  if (parts.length === 0) {
    return times <= 0
      /**
       * **镜子里那个人，不一定是"她"。**
       *
       * 2026-11-27 14:1x：欧阳克照镜子看见"我抬手，**她**慢了半拍才抬"——
       * 一个二十八岁的男人，被平台叫成了"她"。
       * 这一层不该由平台认性别，也不必认：镜子里那个就是"那人"。
       */
      ? '镜子里有个人。我抬手，那人慢了半拍才抬。'
      : '照旧。我抬手，那人慢一点才抬。'
  }

  const lines = parts.map(row => labelled(row.key, row.value))

  /**
   * **照一次就够了。**
   *
   * 2026-11-26 17:25 老板让我去外面看别人怎么做。查完回来，我原来那套
   * "第一回三成、第二回七成、第三回全给"的递进是错的：
   * 她没有"之前没有这张脸"的对照记忆，所以递进**没有任何模型侧收益**，
   * 只对读者有效——那是写小说的手法，不是造人的手法。
   *
   * 业界与学界一致：外貌该是**常驻的自我描述**（角色卡写在 description 里，
   * 图片一律不喂模型），而且要出现在"当下"这个高显著位置。
   * 镜子因此只做一件事：**把"我长这样"写进她自己的对话史，日后可以被引用**。
   *
   * 那半拍留着——它不是认知设计，是氛围，而且很好用。
   */
  const dressed = [
    (worn?.hair ?? '') === '' ? '' : `头发${worn?.hair}`,
    ((worn?.clothes ?? '') === '' ? (face.attire ?? '') : (worn?.clothes ?? '')) === ''
      ? ''
      : `身上是${(worn?.clothes ?? '') === '' ? (face.attire ?? '') : (worn?.clothes ?? '')}`,
  ].filter(part => part !== '').join('，')

  const body = lines.join('，')
  return times <= 0
    ? `镜子里有个人。${body}。${dressed === '' ? '' : `${dressed}。`}我抬手，那人慢了半拍才抬。`
    : `照旧是那张脸：${body}。${dressed === '' ? '' : `${dressed}。`}我抬手，那人慢一点才抬。`
}

/**
 * **她知道自己长什么样——每轮都在，不靠照镜子。**
 *
 * 2026-11-26 17:25 查完外部实践后改的：
 * 外貌是**坐标**（跟他叫什么同一级），不是"被撞才浮现的情景"。
 * 东西湖的两层设计我一开始用错了层——所以她会没脸可认。
 *
 * 写成长短适中的一段：只给看得见的，不给评价；不给"你该觉得自己好看"。
 *
 * @param face - 她的样子。
 * @param worn - 此刻穿的（可空）。
 * @returns 一段；没有 look 就是空串。
 */
export function lookPrompt(
  face: Face,
  worn?: { readonly clothes?: string; readonly hair?: string },
  hasSeenMirror = false,
): string {
  /**
   * **知道的，和看见的，是两回事。**
   *
   * 2026-11-26 17:52 老板："这个跟我们的哲学基座冲突不冲突？"
   *
   * 冲突，在一条上：我把"看见的"当成了"知道的"。
   *
   * 沙尔德（Schilder 1950）与梅洛-庞蒂分得清楚：
   * - **身体图式**（body schema）：前反思的、能力的、碎片的。
   *   我知道我瘦、我手上有茧、我力气小——不用照镜子，动一动就知道。
   * - **身体形象**（body image）：对象化的、视觉的、整体的。
   *   "我笑起来眼睛先弯""我眼角有颗痣"——**只有看见才知道**。
   *
   * 现在按这条分：
   * - 常驻只给身体图式那几样（高矮胖瘦、手、声音、力气）；
   * - 眼睛、鼻子、嘴、肤色、那颗痣——**照过镜子才有**。
   *   `hasSeenMirror` 就是"她见过没有"，来自 `world-seen.json` 里 mirror 的次数。
   *
   * 这样一来常驻不抹掉她的陌生感：她知道自己的身子，却不知道自己看起来什么样——
   * 那正是人对自己最真实的状态。
   */
  const keys: readonly (keyof Face)[] = hasSeenMirror ? [...SCHEMA_KEYS, ...IMAGE_KEYS] : [...SCHEMA_KEYS]
  const body = keys
    .map(key => ({ key, value: (face[key] ?? '').trim() }))
    .filter(row => row.value !== '')
    .map(row => labelled(row.key, row.value))
    .join('，')
  if (body === '') return ''
  const clothes = (worn?.clothes ?? '') === '' ? (face.attire ?? '') : (worn?.clothes ?? '')
  const hair = hasSeenMirror && (worn?.hair ?? '') !== '' ? `这会儿头发${worn?.hair}。` : ''
  /** 没照过镜子：明说她不知道——这是她的处境，不是缺数据。 */
  /**
   * **"一面"不是"几面"。**
   *
   * 2026-11-27 00:0x：写完这句就实测问她"你照过镜子吗"，她答
   * "屋里有几面镜子，我一直没走近过"——屋里其实只有墙边**一面**等身镜。
   * 提示词写"这一屋子镜子"，她照着说了个"几面"。措辞含混，她就会自己补。
   */
  const blind = hasSeenMirror
    ? ''
    : '（屋里墙边立着一面等身镜，你没走近照过。你自己长什么样，你说不出来。）'
  return `【你的样子】${body}。${hair}${clothes === '' ? '' : `身上${clothes}。`}${blind}`
}

/**
 * 水缸里那张脸。
 *
 * 低头舀水时水里会有个影子，晃，看不真——**比镜子更不可靠**。
 * 所以只给一句轮廓，不给细节：认脸这件事，水帮不上忙。
 *
 * @param face - 她的脸。
 * @returns 一句；没脸就空。
 */
export function waterLine(face: Face): string {
  const shape = (face.shape ?? '').trim()
  if (shape === '') return ''
  return `水一晃，水里也有一张脸，${shape}——眨眼就散了，看不真。`
}
