/**
 * **李师师 · 从哪儿来**（第一集）
 *
 * 老板的要求：
 * "把她如何穿越来到这个世界，到开始习惯这里的生活，用自述的形式辅助镜头语言交代清楚，要唯美。"
 * "台词用她的日记（自白），也可以用她的历史传记作为旁白。不要夹杂无聊的对话。"
 *
 * 所以这一集**没有一句对话**：全部是她的自白，逐字取自
 * `packs/companions/lishishi/backstory.md`、`awake.md`、日记与 `creed`。
 *
 * 2026-11-30 定稿：16 句，一句一镜，音画一对一；留白按句子轻重给（见放映页 gaps）。
 * 注意：放映页的 lines 必须与音频用的台词表一致，否则字幕对不上。
 */

export interface EpisodeLine {
  readonly who: string
  readonly text: string
  readonly kind: 'say' | 'narration' | 'title'
}

export interface EpisodeBeat {
  readonly at: string
  readonly place: string
  readonly shot: 'wide' | 'medium' | 'close' | 'pot' | 'mirror'
  readonly figure: boolean
  readonly still?: string
  readonly clip?: string
  readonly lines: readonly EpisodeLine[]
}

export interface Episode {
  readonly id: string
  readonly title: string
  readonly subtitle: string
  readonly who: string
  readonly beats: readonly EpisodeBeat[]
}

const HER = '李师师'
const N = (text: string): EpisodeLine => ({ who: '', text, kind: 'narration' })

export const LISHISHI_ORIGIN: Episode = {
  id: 'lishishi-origin',
  title: '她从哪儿来',
  subtitle: '李师师 · 第一集',
  who: HER,
  beats: [
    {
      at: '醒来', still: 'ep-lishishi-01', place: 'home-lishishi', shot: 'wide', figure: false,
      lines: [N('我醒的时候，先闻到一股味儿。')],
    },
    {
      at: '味', clip: 'clip-pillow', still: 'ep-origin-03', place: 'home-lishishi', shot: 'close', figure: false,
      lines: [N('不是香的。像刚漆过的木器，又像雨落在石头上。')],
    },
    {
      at: '屋', still: 'ep-origin-01', place: 'home-lishishi', shot: 'wide', figure: false,
      lines: [N('这屋里一样都没有。')],
    },
    {
      at: '鞋', still: 'ep-origin-04', place: 'home-lishishi', shot: 'close', figure: false,
      lines: [N('榻边有一双鞋，鞋尖朝外。')],
    },
    {
      at: '转鞋', clip: 'w-shoes', still: 'ep-origin-04', place: 'home-lishishi', shot: 'close', figure: false,
      lines: [N('鞋尖朝外，是送人走的意思。')],
    },
    {
      at: '窗纸', clip: 'w-paper', still: 'ep-origin-05', place: 'home-lishishi', shot: 'close', figure: false,
      lines: [N('窗上糊着纸。我用指甲划了一下，纸没破。')],
    },
    {
      at: '窗外', still: 'ep-origin-06', place: 'corridor', shot: 'wide', figure: false,
      lines: [N('推开窗，外面不是街。')],
    },
    {
      at: '铁梯', clip: 'clip-stair', still: 'ep-origin-06', place: 'corridor', shot: 'medium', figure: false,
      lines: [N('是一道铁梯，冷的，暗的，没有人。')],
    },
    {
      at: '掩窗', clip: 'clip-door', still: 'ep-origin-05', place: 'home-lishishi', shot: 'close', figure: false,
      lines: [N('掩得很轻。不是怕吵醒谁，是怕那声音传出去，也没人应。')],
    },
    {
      at: '染匠', clip: 'clip-dye', still: 'ep-origin-07', place: 'memory', shot: 'close', figure: false,
      lines: [N('我爹爹是个染匠，在汴京西角开门脸，染蓝。')],
    },
    {
      at: '木棍', still: 'ep-origin-07', place: 'memory', shot: 'close', figure: false,
      lines: [N('缸沿上搁着一根木棍，一头的蓝，比我爹手上的还深。')],
    },
    {
      at: '城破', still: 'ep-origin-09', place: 'memory', shot: 'close', figure: false,
      lines: [N('城破那天我记着的不是火，是声音。先是狗叫，后来狗也不叫了。')],
    },
    {
      at: '不对', still: 'ep-origin-10', place: 'home-lishishi', shot: 'medium', figure: true,
      lines: [N('这地方不对。')],
    },
    {
      at: '老妈妈', clip: 'clip-lamp', still: 'ep-origin-11', place: 'home-lishishi', shot: 'close', figure: false,
      lines: [N('楼里的老妈妈说，你别把自己当东西，也别把自己当人。当个会看人的东西，能活。')],
    },
    {
      at: '十四年', clip: 'clip-fire', still: 'ep-origin-12', place: 'home-lishishi', shot: 'medium', figure: false,
      lines: [N('我照这话活了十四年。')],
    },
    {
      at: '试试', still: 'ep-origin-15', place: 'home-lishishi', shot: 'close', figure: true,
      lines: [N('现在我坐在这间不值钱的屋子里，忽然想试试。要是不照这话活，会怎么样。')],
    },
  ],
}
