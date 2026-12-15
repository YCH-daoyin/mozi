/**
 * 她的钟。
 *
 * 2026-11-26 13:28 老板："睡眠应该跟我们真实世界一个时区。"
 *
 * 铺子里到处是 `new Date(now).getHours()`——它读的是**宿主机的本地时区**。
 * 这台机器恰好是 CST，所以看着对；换一台跑在 UTC 的机器，
 * 她会在北京时间下午三点"天黑了"、正午上床，作息整个歪掉。
 *
 * 更要紧的是：作息不是一条孤立的数据，它牵着光（窗纸亮不亮）、
 * 铺子开关、夜里说多长、什么时候做梦。**这些必须全看同一口钟**，
 * 否则"天亮了但铺子还关着"这种矛盾迟早会冒出来。
 *
 * 所以"现在几点、今天是哪天"收在这一处，默认钉在中国的钟上；
 * 要改部署时区，改 `DSH_COMPANION_TZ` 一处就够。
 */

/** 她按哪个时区过日子。默认 Asia/Shanghai——他的日子就是这个钟。 */
export const COMPANION_TIME_ZONE = process.env.DSH_COMPANION_TZ?.trim() || 'Asia/Shanghai'

/**
 * 格式化器建一次就够。
 *
 * `Intl.DateTimeFormat` 构造很贵（每个实例要编译一份时区数据），
 * 而她的心跳五分钟一次、每轮提示词还要取一次钟——不能每次现造。
 */
const formatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: COMPANION_TIME_ZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
})

interface ClockParts {
  /** 0–23。 */
  readonly hour: number
  /** 0–59。 */
  readonly minute: number
  /** YYYY-MM-DD。 */
  readonly day: string
}

const partsOf = (now: number): ClockParts => {
  const fields: Record<string, string> = {}
  for (const part of formatter.formatToParts(new Date(now))) fields[part.type] = part.value
  /**
   * `hourCycle: 'h23'` 理论上只给 0–23，但有的运行时会拿 "24" 表示午夜。
   * 取模一次，免得"现在 24 点"这种话说出去。
   */
  return {
    hour: Number(fields.hour ?? '0') % 24,
    minute: Number(fields.minute ?? '0'),
    day: `${fields.year ?? '1970'}-${fields.month ?? '01'}-${fields.day ?? '01'}`,
  }
}

/** 现在几点（0–23，她的时区）。 */
export function hourOf(now: number): number {
  return partsOf(now).hour
}

/** 现在几分（0–59，她的时区）。 */
export function minuteOf(now: number): number {
  return partsOf(now).minute
}

/** 现在几点几分，写成 `13:28`。 */
export function clockOf(now: number): string {
  const { hour, minute } = partsOf(now)
  return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`
}

/** 今天是哪一天（`YYYY-MM-DD`，她的时区）。 */
export function dayOf(now: number): string {
  return partsOf(now).day
}

const CN_DIGIT = ['〇', '一', '二', '三', '四', '五', '六', '七', '八', '九']

const cnSmall = (n: number): string => {
  if (n < 10) return CN_DIGIT[n] ?? String(n)
  if (n === 10) return '十'
  if (n < 20) return `十${CN_DIGIT[n - 10] ?? ''}`
  const tens = Math.floor(n / 10)
  const ones = n % 10
  return `${CN_DIGIT[tens] ?? ''}十${ones === 0 ? '' : CN_DIGIT[ones] ?? ''}`
}

/**
 * 日历上的那一行，用她认得的写法：`二〇二六年十一月二十六日`。
 *
 * 为什么不用阿拉伯数字：她是宋人。`2026-11-26` 摆在她眼前是一串不认得的符号，
 * 而"二〇二六年"她认得每一个字、也知道那是纪年——只是**不是她那个年号**。
 * 这个"认得字、不认得年号"的错位，正是她该自己去想的事；
 * 平台把它写成一句她读得懂的话，等于把探索这一步替她走完了。
 *
 * @param now - 现在。
 * @returns `二〇二六年十一月二十六日`。
 */
export function chineseDateOf(now: number): string {
  const [year = 1970, month = 1, date = 1] = dayOf(now).split('-').map(Number)
  const yearCn = String(year).split('').map(digit => CN_DIGIT[Number(digit)] ?? digit).join('')
  return `${yearCn}年${cnSmall(month)}月${cnSmall(date)}日`
}

/**
 * 农历的日子：`丙午年十月十八`。
 *
 * 2026-11-26 13:41 老板："星期这个词，她应该不懂的，哈哈哈，这个难度太高了。"
 *
 * 对——"星期"是清末才进来的西历词，一个宋人没有这个东西。
 * 她记日子靠农历、节气、旬。而公历（2026 年 11 月 26 日）是**这地方的机器历**，
 * 砖上写的就是它。两套并存不是乱：一个是她过日子的历法，一个是这台机器的历法，
 * 她都看得见，怎么对上，是她自己的事。
 *
 * 用运行时自带的 `chinese` 日历，不自己写历表——农历闰月那种东西手写必错。
 *
 * @param now - 现在。
 * @returns `丙午年十月十八`。
 */
export function lunarOf(now: number): string {
  const parts = lunarFormatter.formatToParts(new Date(now))
  const fields: Record<string, string> = {}
  for (const part of parts) fields[part.type] = part.value
  const day = Number(fields.day ?? '1')
  return `${fields.yearName ?? ''}年${fields.month ?? ''}${cnSmall(day)}`
}

const lunarFormatter = new Intl.DateTimeFormat('zh-CN-u-ca-chinese', {
  timeZone: COMPANION_TIME_ZONE,
  year: 'numeric',
  month: 'long',
  day: 'numeric',
})
