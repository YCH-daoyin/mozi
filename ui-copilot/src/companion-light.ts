/**
 * **屋里有多亮。**
 *
 * ## 为什么不做"清早/晌午/傍晚"三格
 *
 * 那是把时间切成槽。柏格森说真实时间是连续的质，不是可分的量——
 * 一切段，时间就变成了空间。
 *
 * 她不该知道"现在是第几段"。她只知道**窗纸还亮着**、**光退到墙根了**、
 * **得把灯点上**。这三件事都是抬眼看得到的，没有一个名字叫"傍晚"。
 *
 * ## 光是算出来的，不是编的
 *
 * 日照长度按太阳赤纬算（北纬三十五度，中原），所以：
 * 十一月下旬七点过天亮、五点前就黑；冬至更短；夏至能长到十五个小时。
 * **这不是设定，这是那天真的会亮多久。**
 *
 * ## 一条规矩：光只给事实
 *
 * 不写"天黑了，该歇了"。写"窗纸上的光退到墙根了"。
 * 至于歇不歇、点不点灯，是她的事。
 *
 * @module ui-copilot/companion-light
 */

import { hourOf as clockHour, minuteOf } from './companion-clock.js'

/** 中原一带的纬度（弧度）。 */
const LATITUDE = (35 * Math.PI) / 180

/** 一年里第几天。 */
function dayOfYear(at: number): number {
  const date = new Date(at)
  const start = new Date(date.getFullYear(), 0, 1).getTime()
  return Math.floor((date.getTime() - start) / 86_400_000) + 1
}

/**
 * 今天天亮、天黑分别是几点（小时的小数形式，如 7.05 = 七点零三分）。
 *
 * 用太阳赤纬算，不查表：`cos ω = −tan φ · tan δ`，昼长 = 2ω。
 * 冬天昼短夜长，这不是"氛围"，是天文。
 *
 * @param at - 现在。
 * @returns 天亮与天黑（本地小时数）。
 */
export function sunOf(at: number): { rise: number; set: number } {
  const declination = (23.44 * Math.PI / 180) * Math.sin((2 * Math.PI * (dayOfYear(at) - 81)) / 365)
  const cosOmega = -Math.tan(LATITUDE) * Math.tan(declination)
  /** 极昼极夜（中原不会遇到，但不能让 acos 拿到越界值）。 */
  const clamped = Math.min(1, Math.max(-1, cosOmega))
  const omega = Math.acos(clamped)
  const dayLength = (24 * omega) / Math.PI
  return { rise: 12 - dayLength / 2, set: 12 + dayLength / 2 }
}

/** 此刻几点（小时的小数形式）。钉在她的时区上，不读宿主机。 */
function hourOf(at: number): number {
  return clockHour(at) + minuteOf(at) / 60
}

/**
 * **窗纸有多亮**（0 = 全黑，1 = 晃眼）。
 *
 * 不是"昼夜二值"。天亮前那一阵窗纸是灰的，黄昏那一阵是黄的——
 * 这两段恰恰是人最容易记错时间的时候，也是最好看的时候，不能砍成开关。
 *
 * @param at - 现在。
 * @returns 0 到 1。
 */
export function windowLight(at: number): number {
  const { rise, set } = sunOf(at)
  const hour = hourOf(at)
  /** 晨昏各留三刻钟（0.75 小时）。 */
  const twilight = 0.75
  if (hour <= rise - twilight || hour >= set + twilight) return 0
  if (hour < rise) return 0.35 * (1 - (rise - hour) / twilight)
  if (hour > set) return 0.35 * (1 - (hour - set) / twilight)
  /** 白天：中午最亮，刚到日出日落那会儿还有五成半。 */
  const mid = (rise + set) / 2
  const half = Math.max(0.1, (set - rise) / 2)
  return 0.55 + 0.45 * Math.cos((Math.PI * (hour - mid)) / (2 * half))
}

/**
 * 窗纸上的光，用眼睛看到的话说。
 *
 * **不许出现"早晨""傍晚""夜里"这几个词。** 那是时段名，是骨架。
 * 只写光本身：灰的、黄的、退到墙根、影子在缩还是在长。
 *
 * @param light - 窗纸的亮度。
 * @param at - 现在（用来判光是斜着进来还是直着进来）。
 * @param lamp - 屋里点着灯没有。
 * @returns 一句话；大白天不用说话。
 */
export function lightLine(light: number, at: number, lamp: boolean): string {
  if (lamp) return '灯芯拨得短短的，光只到桌边，再远就散了。'
  if (light < 0.04) return '窗纸上一点光都没有，屋里的东西只剩个轮廓。'
  /**
   * **判断是"晨"还是"昏"，看的是时间，不是亮度。**
   *
   * 踩过（2026-11-25 18:10）：原先按亮度分档（<0.4 才算"斜光"），
   * 可日出后半小时窗纸已经很亮（0.59）——那正是影子最清楚的时候，
   * 平台却写"窗纸是白的"。亮度说的是"多亮"，不是"光从哪个方向来"。
   *
   * 而且**不许据此说东西南北**：窗朝哪边，她自己都没提过。
   * 只说影子在缩、还是在长。
   */
  const { rise, set } = sunOf(at)
  const hour = hourOf(at)
  if (hour >= rise - 0.75 && hour <= rise + 1) return '窗纸发青，光从低处横进来，影子往后缩。'
  if (hour >= set - 1 && hour <= set + 0.75) return '窗纸发黄，光从低处横进来，影子往前长。'
  if (light < 0.16) return '窗纸是灰的，字看不清，得凑近了。'
  if (light < 0.85) return '窗纸是白的，屋里不用点灯。'
  return '窗纸亮得晃眼，得眯一下。'
}

/**
 * 屋里还看不看得清细活（认字、穿针、写字）。
 *
 * 她不会被告知"光线不足"——她只是在傍晚发现字糊了。
 *
 * @param light - 窗纸亮度。
 * @param lamp - 有没有点灯。
 * @returns 够不够看。
 */
export function canSeeFine(light: number, lamp: boolean): boolean {
  return lamp || light >= 0.4
}
