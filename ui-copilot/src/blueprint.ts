/**
 * 装配蓝图：**一个人身上到底有几层，哪一层由你定、哪一层出厂就有。**
 *
 * 老板的原话：装配线不能只有"精确记忆/模糊记忆"两个选项，那是上个世纪的机器人木偶。
 * 所以这里把"造一个人"拆成八层，每层标清楚**谁来填**：
 *
 * - `required`：出厂就有，不由用户勾选（边界、状态）——**不可关闭**；
 * - `choose`：用户必须做一次选择（本体、人设、记性）；
 * - `optional`：可以空着，空了就是"没有那只手"（手、关系）。
 *
 * 陪伴（companion）这类岗位还要能指定性别、名字、年龄、性格、说话风格——
 * 它们是"人"的第一层与第二层，不是可选项。
 *
 * @module ui-copilot/blueprint
 */

import { SKILLS } from './skills.js'
import { KNOB_OPTIONS } from './mem-profile.js'

/** 这一层由谁填。 */
export type LayerFilling = 'required' | 'choose' | 'optional'

/** 一个可选值。 */
export interface LayerOption {
  readonly value: string
  readonly label: string
  /** 选它意味着什么（人话）。 */
  readonly note?: string
  /**
   * 选它需要先有哪几只手（工具）。
   *
   * 没有刀就别教鸳鸯刀：这一项让界面能如实标出"暂时选不了、缺哪只手"，
   * 而不是让人勾一堆用不了的招式。
   */
  readonly needs?: readonly string[]
}

/** 一层上要用户填的字段。 */
export interface LayerField {
  readonly key: string
  readonly label: string
  /**
   * `long` = 多行文本。**只在陪伴型用**：签名、四档分寸这类东西，
   * 一句一行地写，塞进单行输入框里没法看。
   */
  readonly kind: 'text' | 'long' | 'number' | 'select' | 'multi'
  /**
   * **这个字段只给哪种用途看。**
   *
   * 层级别已经有一个 `onlyFor`（整层只给某类岗位）。
   * 字段级别的是另一种情况：这一层谁都看，但其中几项只有陪人型需要——
   * 比如"情境签名"，干活的 agent 填了也没地方用。
   */
  readonly onlyFor?: readonly string[]
  readonly placeholder?: string
  readonly options?: readonly LayerOption[]
  readonly required?: boolean
}

/** 一层。 */
export interface Layer {
  /** 稳定 id（出货时按它取字段）。 */
  readonly id: 'identity' | 'persona' | 'hands' | 'skill' | 'boundary' | 'memory' | 'state' | 'world'
  /** 第几层（从 1 起）。 */
  readonly order: number
  readonly name: string
  /** 一句话：这层管什么。 */
  readonly what: string
  readonly filling: LayerFilling
  /** 谁填（给用户看的短句）。 */
  readonly owner: string
  /** 这层缺了会怎样。 */
  readonly ifMissing: string
  readonly fields: readonly LayerField[]
  /**
   * 这层建好没有。
   *
   * `not-built` 的意思不是"这层不重要"，而是**它还没有货可挑**：
   * 武功库还没有一门招式。界面要如实标出来，不能给一个空下拉框冒充"你挑"。
   */
  readonly stage?: 'ready' | 'not-built'
  /**
   * 这一层依赖哪几层先做完。
   *
   * 顺序是有道理的：没有手就没有招式（能力 → 武功），
   * 没定"他是谁"就谈不上"他怎么说话"。**上面的没选好，下面的不开放。**
   */
  readonly requires?: readonly string[]
  /** 只有这些岗位才显示（不填=所有岗位都显示）。 */
  readonly onlyFor?: readonly string[]
}

/** 性格候选（人话，不是心理学术语）。 */
const TEMPERAMENTS: readonly LayerOption[] = [
  { value: 'warm', label: '热心肠', note: '先接住情绪，再谈事' },
  { value: 'dry', label: '直脾气', note: '不绕弯，先说结论' },
  { value: 'calm', label: '稳当', note: '慢一点，但不出错' },
  { value: 'playful', label: '爱逗', note: '会接梗，也会抬杠' },
  { value: 'strict', label: '较真', note: '认规矩，不给模糊结论' },
]

/**
 * 「手」的能力包：老板按**能干什么**选，而不是按工具名选。
 *
 * 一个包背后可能是一个工具，也可能是"工具 + 目录白名单 + 边界默认决定"。
 * 这样他选的是"能不能上网、能不能写文件、写到哪儿"，不是 `web_fetch` 这种黑话。
 */
export interface HandPack {
  readonly id: string
  readonly label: string
  /** 一句话：给了之后他能干什么。 */
  readonly means: string
  /** 背后的工具名（装配时用）。 */
  readonly tools: readonly string[]
  /** 危险等级：给了它就要有对应的边界。 */
  readonly risk: 'low' | 'medium' | 'high'
  /** 需要额外参数（比如目录范围）。 */
  readonly needsPathScope?: boolean
}

/** 六个能力包。 */
export const HAND_PACKS: readonly HandPack[] = [
  { id: 'speak', label: '说话', means: '跟你说、跟别人说（出厂就有，关不掉）', tools: [], risk: 'low' },
  /**
   * 读写文件：**必须连同 read/write/edit/glob/grep 一起给**。
   *
   * 踩过一次：这一包原来只有 `working_directory`——那只是个"看/切当前目录"的工具，
   * 既读不了文件也写不了。于是"给了读写文件"的专家实际上什么文件都碰不到，
   * 界面上却写着"能读写"。这是最坏的一种：**手是假的，人还信了**。
   */
  { id: 'files', label: '读写文件', means: '看目录、读、写、改、搜内容；可以限定在某个项目目录里', tools: ['read', 'write', 'edit', 'glob', 'grep', 'working_directory'], risk: 'medium', needsPathScope: true },
  { id: 'web', label: '上网', means: '搜网页、打开网页读内容', tools: ['web_search', 'web_fetch'], risk: 'medium' },
  { id: 'shell', label: '跑命令', means: '在这台机器上执行命令——**最危险的一只手**', tools: ['bash'], risk: 'high' },
  { id: 'tasks', label: '团队任务板', means: '开任务、看任务、改任务状态', tools: ['team_task_create', 'team_task_list', 'team_task_get', 'team_task_update'], risk: 'low' },
  { id: 'shop', label: '店面经办', means: '指人、开单、查单、请人（掌柜那种岗位用）', tools: ['shop_point', 'shop_order', 'shop_order_list', 'shop_order_update', 'shop_quote', 'staff_hire'], risk: 'medium' },
  { id: 'handoff', label: '引荐', means: '把用户带到另一位同事那里（不传话）', tools: ['entity_handoff'], risk: 'low' },
]

/** 说话风格候选。 */
const STYLES: readonly LayerOption[] = [
  { value: 'short', label: '短句、少废话' },
  { value: 'story', label: '爱打比方、讲故事' },
  { value: 'formal', label: '正式、书面' },
  { value: 'street', label: '街面上说话的口气' },
]

/** 性别。 */
const GENDERS: readonly LayerOption[] = [
  { value: 'female', label: '女' },
  { value: 'male', label: '男' },
  { value: 'neutral', label: '中性 / 不指定' },
]

/**
 * 八层。
 *
 * 人分三处：**身（能做什么、会做什么）、心（怎么想、记得什么、什么不肯做）、
 * 身外（归谁、多少钱、干过什么）**。八层落在这三处。
 *
 * 顺序是有讲究的：先是他这个人（本体/人设），再是他的身（兵器/武功），
 * 然后是他的心（边界/记性/状态），最后是身外——**身外不是造出来的，是用出来的**。
 *
 * 武功单列一层，是因为它和兵器、和人格都不是一回事：
 * - 兵器是"能动手到什么程度"（基座授予）；
 * - 武功是"遇到什么情况怎么动手"（经验，判断权在模型）；
 * - 人格是"他是怎么说话的"（口气）。
 * 把武功塞进人格，人格会变成操作手册；塞进兵器，又变成"有手没手艺"。
 */
export const LAYERS: readonly Layer[] = [
  {
    id: 'identity', order: 1, name: '本体', filling: 'choose',
    what: '他是谁：名字、性别、年龄、什么岗位',
    owner: '你定（必须有一次）',
    ifMissing: '没本体就没有"人"，只是一段提示词',
    fields: [
      { key: 'name', label: '名字', kind: 'text', placeholder: '比如：黄蓉 / 老陈 / 阿蓝', required: true },
      { key: 'gender', label: '性别', kind: 'select', options: GENDERS },
      { key: 'age', label: '年龄', kind: 'number', placeholder: '比如：24' },
      {
        key: 'purpose', label: '他是干什么的', kind: 'select', required: true,
        options: [
          { value: 'work', label: '干活', note: '被叫一次动一次：领活、办完、交差' },
          { value: 'companion', label: '陪人', note: '有心跳：该不该自己开口由他自己判断' },
          { value: 'crew', label: '手艺人', note: '记得住上一场，但不主动找人说话——编剧、导演这类' },
        ],
      },
    ],
  },
  {
    id: 'persona', order: 2, name: '人设', filling: 'choose', requires: ['identity'],
    what: '他的脾气与说话方式：遇事先接哪一头、话长话短。**只管口气，不管手法**——手法是第 4 层',
    owner: '你定（可以不细填，但要选一次）',
    ifMissing: '没脾气的人只会念标准答案',
    fields: [
      { key: 'temperament', label: '性格', kind: 'select', options: TEMPERAMENTS, required: true },
      { key: 'style', label: '说话风格', kind: 'select', options: STYLES },
      { key: 'background', label: '一句话来历', kind: 'text', placeholder: '比如：在仓库干了七年，最怕对不上账' },
      /**
       * **以下四项只有陪人型才出现。**
       *
       * 干活型选个性格原型就够了——他主要是办事，不是做人。
       * 陪人型不一样：她的分寸长在句子里，不长在原型里。
       * 妲己的"你退她不退，往前半步，说一句别的事"这种东西，
       * 五个性格下拉框里挑不出来。
       */
      /**
       * **骨架：她在乎什么、绝不做什么。**
       *
       * 这两项是"她是谁"的地基。没有它们，一个人可以有分寸、有口气，
       * 但**不知道自己为什么这么活**——阿箬第一版就是这样：签名齐了、四档齐了，
       * 可问她"你最怕什么"，她只能现编。
       *
       * 妲己的这两项长这样：
       *   最在乎的：她先动手，不是等你来、享受被看、被想要——这是她的乐子，不是她的活儿
       *   绝不做的事：端着。她要什么就伸手，不绕弯子／因为被碰了一下就翻脸
       * 一行一条，**写成她能拿来做决定的句子**，别写形容词。
       */
      {
        key: 'core', label: '她最在乎什么', kind: 'long', onlyFor: ['companion'],
        placeholder: '一行一条。写成"她要什么、为什么"，不要写"善良""温柔"这种词。'
          + '\n例：她先动手，不是等你来——这是她的乐子，不是她的活儿',
      },
      {
        key: 'never', label: '她绝不做的事', kind: 'long', onlyFor: ['companion'],
        placeholder: '一行一条。写成具体的动作或场面，不是"不撒谎"这种大词。'
          + '\n例：端着。她要什么就伸手，不绕弯子',
      },
      {
        key: 'voiceDetail', label: '说话的样子（写细一点）', kind: 'long', onlyFor: ['companion'],
        placeholder: '句子长短、气声、停顿在哪、打比方从哪儿取、口头禅、绝不说哪种腔调。'
          + '\n例：短，软，气声多。一句话常常只走一半，剩下用眼睛和一个手上的动作补。',
      },
      {
        key: 'signatures', label: '情境签名：这种场面，她就这样', kind: 'long', onlyFor: ['companion'],
        placeholder: '一行一条，写成"什么场面 → 她怎么做"。**要具体到动作**，别写形容词。'
          + '\n例：你退 → 她不退，往前半步，说一句关于别的事的话（"你身上凉"）',
      },
      {
        key: 'relationLines', label: '关系四档的分寸', kind: 'long', onlyFor: ['companion'],
        placeholder: '一行一档，写成"档名：可以…；不要…"。'
          + '\n例：熟了：可以碰你的袖子、把杯子递到你嘴边；不要说自己的事',
      },
      {
        key: 'attachment', label: '她怎么依附人', kind: 'select', onlyFor: ['companion'],
        options: [
          { value: 'secure', label: '踏实', note: '你走开一会儿，她不会慌' },
          { value: 'anxious', label: '怕被丢下', note: '你冷淡半句，她会反复想' },
          { value: 'avoidant', label: '怕被贴近', note: '你一热，她先退半步' },
        ],
      },
      /**
       * **以下三项只有手艺人（`crew`）才出现。**
       *
       * 为什么不复用上面那六项：那六项是**依恋**（她要什么、怎么依附人），
       * 编导要的是**审美**（什么样的戏他受不了）。给导演配一个"怕被丢下"，
       * 他会把这场戏拍成讨好——那正好是"四平八稳"的来源。
       */
      {
        key: 'taste', label: '他受不了什么样的戏', kind: 'long', onlyFor: ['crew'],
        placeholder: '一行一条。写成"看到……我就坐不住"，不是"追求高级"这种词。'
          + '\n例：把话说明白的戏／两个人抢着解释自己／一场里塞三件事',
      },
      {
        key: 'refuse', label: '他绝不写什么样的台词', kind: 'long', onlyFor: ['crew'],
        placeholder: '一行一条。写成具体的句子类型，不是"不写烂台词"。'
          + '\n例：心里怎么想的直接说出来／用"其实"开头／一句里两个转折',
      },
      {
        key: 'habit', label: '这种场面，他这么处理', kind: 'long', onlyFor: ['crew'],
        placeholder: '一行一条，写成"什么场面 → 他怎么处理"。要具体到一个手法。'
          + '\n例：两个人都不肯先开口 → 给他们一件小东西（茶/灯/窗），让他们围着它说话',
      },
    ],
  },
  {
    id: 'hands', order: 3, name: '能力', filling: 'optional', requires: ['identity', 'persona'],
    what: '他的**兵器**：看和改文件、上网看东西、跑命令、开任务、指人开单。给的是手，不是会用手的本事——**会用，看下一层**',
    owner: '你挑（可以一样都不给）',
    ifMissing: '没有能力：不会闯祸，也帮不上忙',
    fields: [
      {
        key: 'packs', label: '给他哪几只手', kind: 'multi',
        options: HAND_PACKS.map(pack => ({ value: pack.id, label: pack.label, note: pack.means })),
      },
      {
        key: 'pathScope', label: '文件范围（只对"读写文件"有效）', kind: 'text',
        placeholder: '比如 /path/to/mozi/项目A；多个用逗号分开',
      },
      {
        key: 'shellPolicy', label: '跑命令这件事', kind: 'select',
        options: [
          { value: 'ask', label: '每次都要我点头（建议）' },
          { value: 'allow', label: '直接放行' },
          { value: 'deny', label: '不给这只手' },
        ],
      },
    ],
  },
  {
    /**
     * 武功 = skill：**遇到什么情况，该怎么用手**。
     *
     * 三家（Anthropic 的 Agent Skills、OpenClaw、Claude Code）说的是同一件事：
     * 给 agent 读的、教它"何时、如何"用工具的经验，判断权留在模型手里。
     * 写死"一律 A→B→C"的该进代码，不该进这一层。
     *
     * 现在**还没有货**：武功库一门招式都没建。所以标 not-built，
     * 界面上如实说"还没建"，不给空下拉框冒充"你挑"。
     */
    id: 'skill', order: 4, name: '武功', filling: 'optional', requires: ['hands'],
    what: '他的**手艺**：遇到什么情况、按什么手法办、什么情况该换招。写的是**判断依据**，不是死流程——能写死成 A→B→C 的，本来就该进代码',
    owner: '三个来源：平台给通用手法、业务包给行规、他自己从经历里练出来',
    ifMissing: '兵器再多也是"有手没手艺"：会给文件但不知道什么时候该改，会开单但不知道怎么开口',
    fields: [
      {
        key: 'skills', label: '给他哪几手', kind: 'multi',
        options: SKILLS.map(skill => ({
          value: skill.id, label: skill.name, note: skill.when, needs: skill.needs,
        })),
      },
    ],
  },
  {
    id: 'boundary', order: 5, name: '边界', filling: 'required', requires: ['hands'],
    /**
     * 边界是**他自己的克制**：做之前要不要问你、问谁。
     *
     * 钱不在这里。钱是"兜里有多少"，是身外之物（第 8 层）；
     * 把额度和胆量混成一层，就会出现"额度高的人被当成胆大的人"这种荒唐。
     */
    what: '能力决定"他能做什么"，边界决定"做之前要不要先问你"——这是他的克制，不是他的钱包',
    owner: '你选一档"听谁的"，其余出厂自带',
    ifMissing: '没有边界：他会替你动手，而且事后没记录',
    fields: [
      {
        key: 'roleId', label: '他听谁的（危险动作怎么处理）', kind: 'select', required: true,
        options: [
          {
            value: 'operator', label: '每件危险事都问我',
            note: '改文件、跑命令、花钱之前先停下来问你一次（最稳）',
          },
          {
            value: 'admin', label: '我让他办就直接办',
            note: '按你给的能力放手做，不等你点头（开发档默认）',
          },
          {
            value: 'viewer', label: '只准看，不准动',
            note: '能读、能查，不能改任何东西',
          },
        ],
      },
    ],
  },
  {
    /**
     * 记性：**两套预设 + 三根旋钮**，不给引擎。
     *
     * 上一版让人选"联想 / 精确"——那是在卖实现细节：用户感受不到 sqlite 和向量
     * 的区别，只感受得到"它是记得住我，还是把我记成档案"。
     * 现在：先跟着"他是干什么的"走（干活 / 陪人），再给三个能说出后果的旋钮。
     * 引擎是部署决策，进高级模式，不在这层。
     */
    id: 'memory', order: 6, name: '记性', filling: 'choose', requires: ['boundary'],
    what: '他怎么记事：先跟着**干什么**走（干活的讲"别漏事"，陪人的讲"别像档案"），再调两根旋钮。引擎不在这里，它是部署的事',
    owner: '你选一次（不选就按岗位预设）',
    ifMissing: '没有记性，他每轮都从零开始',
    fields: [
      {
        key: 'remember', label: '记多少', kind: 'select',
        options: KNOB_OPTIONS.remember.map(row => ({ value: row.value, label: row.label, note: row.note })),
      },
      {
        key: 'mentionOld', label: '提不提旧事', kind: 'select',
        options: KNOB_OPTIONS.mentionOld.map(row => ({ value: row.value, label: row.label, note: row.note })),
      },
      {
        key: 'fade', label: '会不会淡忘', kind: 'select',
        options: KNOB_OPTIONS.fade.map(row => ({ value: row.value, label: row.label, note: row.note })),
      },
    ],
  },
  {
    id: 'state', order: 7, name: '状态', filling: 'required', requires: ['memory'],
    what: '他的情绪与困意：说话的松紧、累了会变短。**出厂自带，不可关**',
    owner: '平台给（会随使用变化）',
    ifMissing: '没有状态的人，凌晨三点和早上九点一个口气',
    fields: [],
  },
  {
    /**
     * 身外：**不是他的属性，是别人对他的处置**。
     *
     * 四样：归谁门下、班表、钱（家底/配额/赏金）、履历。
     * 造的时候全空着——这些是后来用出来的，不该在装配线上填。
     * 能变、能撤、能查账，且**不该由他自己改**。
     */
    id: 'world', order: 8, name: '身外', filling: 'optional', requires: ['state'],
    what: '他在世上的位置：**归谁**门下、**班表**（跟谁、什么时候上班）、兜里有多少**钱**（家底／配额／赏金）、干过什么（**履历**）。这一层是**用出来的**，不是造出来的',
    owner: '你事后决定（装配时全空着）',
    ifMissing: '没有身外的人只能待在货架上：没人雇、没班上、没钱花、没有履历',
    fields: [],
  },
]

/** 陪伴岗位的额外字段：性别、名字、年龄、性格、说话风格都要能选。 */
export const COMPANION_EXTRA: readonly LayerField[] = [
  { key: 'name', label: '名字', kind: 'text', placeholder: '给她/他起个名字', required: true },
  { key: 'gender', label: '性别', kind: 'select', options: GENDERS, required: true },
  { key: 'age', label: '年龄', kind: 'number', placeholder: '比如：26' },
  { key: 'temperament', label: '性格', kind: 'select', options: TEMPERAMENTS, required: true },
  { key: 'style', label: '说话风格', kind: 'select', options: STYLES, required: true },
]

/** 出货时按层提交的字段。 */
export interface BlueprintInput {
  readonly identity?: { readonly name?: string; readonly gender?: string; readonly age?: number }
  readonly persona?: {
    readonly temperament?: string
    readonly style?: string
    readonly background?: string
    /** 手艺人专有（`onlyFor: ['crew']`）：审美，不是依恋。一行一条。 */
    readonly taste?: string
    readonly refuse?: string
    readonly habit?: string
  }
  readonly hands?: { readonly tools?: readonly string[] }
  readonly boundary?: { readonly roleId?: string }
  readonly memory?: { readonly provider?: string; readonly tier?: string }
  /** 武功：选哪几手（id）。 */
  readonly skill?: { readonly skills?: readonly string[] }
}

/** 把选项 value 翻成人话（拼人设用）。 */
const labelOf = (options: readonly LayerOption[], value: string | undefined): string | undefined =>
  value === undefined ? undefined : options.find(row => row.value === value)?.label

/**
 * 把用户填的那几层拼成一段人设（第一人称，交给出货接口）。
 *
 * 只写**已经给的事实**：没填性别就不提性别，没填年龄就不提年龄——
 * 编一个年龄，这个人从第一天起就是假的。
 * @param spec - 用户填的层。
 * @returns 人设文本。
 */
export function composePersona(spec: BlueprintInput): string {
  const name = spec.identity?.name?.trim()
  const gender = spec.identity?.gender
  const age = spec.identity?.age
  const temper = labelOf(TEMPERAMENTS, spec.persona?.temperament)
  const style = labelOf(STYLES, spec.persona?.style)
  const background = spec.persona?.background?.trim()

  const lines: string[] = []
  lines.push(name === undefined || name === '' ? '你是这个岗位上的人。' : `你是${name}。`)
  const facts: string[] = []
  if (gender === 'female') facts.push('女性')
  if (gender === 'male') facts.push('男性')
  if (typeof age === 'number' && Number.isFinite(age)) facts.push(`${age}岁`)
  if (facts.length > 0) lines.push(`你的基本情况：${facts.join('，')}。`)
  if (background !== undefined && background !== '') lines.push(`你的来历：${background}。`)
  if (temper !== undefined) lines.push(`你的脾气：${temper}。`)
  if (style !== undefined) lines.push(`你说话：${style}。`)
  /**
   * **手艺人的三样：审美、禁区、手法。**
   *
   * 为什么单独拼而不是揉进"脾气"：脾气说的是"遇事先接哪一头"，
   * 这三样说的是"什么样的戏不合格"。前者管口气，后者管判断。
   *
   * 一行一条，原文照搬——**不替他归类，也不替他润色**。
   * 这类东西一改写就变成了"追求艺术性"这种谁都能说的话。
   */
  const rows = (text: string | undefined): string[] =>
    String(text ?? '').split(/\n+/).map(line => line.trim()).filter(line => line !== '')
  const taste = rows(spec.persona?.taste)
  const refuse = rows(spec.persona?.refuse)
  const habit = rows(spec.persona?.habit)
  if (taste.length > 0) lines.push(`你受不了的戏：${taste.join('；')}。看到这些，你会当场说不行。`)
  if (refuse.length > 0) lines.push(`你绝不写的台词：${refuse.join('；')}。`)
  if (habit.length > 0) lines.push(`你的手法：${habit.join('；')}。`)
  lines.push('用第一人称说话，称对方为「你」。做不到的事当场说做不到，别应承。')
  return lines.join('')
}
