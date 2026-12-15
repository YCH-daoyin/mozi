/**
 * **她开口之前，先把「念什么」和「念多长」算清楚。**
 *
 * 这一层只做三件事，全是不需要网络的纯函数：
 *
 *   一、**旁白不念**。她写「（把茶往你那边推了推）」是给自己看的动作，
 *       念出来就是字幕音——听过的人都知道那股味。
 *   二、**按句切**。豆包单次文本上限 1024 字节（官方建议 <300 字符），
 *       而且流式要一句一句灌，不切就没法"第一句一到就开口"。
 *   三、**按字记账**。TTS 按字符收费，账要能算到"哪个实体、哪一句、多少字"。
 *
 * 为什么单独一个模块：这三件事都要能被测试。埋在 12000 行的装配路径里，
 * 只能靠人耳听出来"有个括号被念了"——那太晚，也太贵（按字收钱）。
 */

/** 单句上限（字）。中文 1 字约 3 字节，60 字 ≈ 180 字节，离 1024 很远，留足余量。 */
export const SENTENCE_MAX = 60

/** 中文正常语速（字/分钟）。用来把字数折算成秒数——只用于估算与记账，不用于对齐。 */
export const CHARS_PER_MINUTE = 250

/**
 * 去掉不该念出来的东西：动作旁白、平台标记。
 *
 * @param text - 她的原文。
 * @returns 只剩"说出口的话"。
 */
export function speechOnly(text: string): string {
  return text
    /** HTML 注释里是平台标记（`<!--feel:-->`、`<!--to:-->`、`<!--did:-->`），一个字都不该念。 */
    .replace(/<!--[\s\S]*?-->/g, '')
    /** 动作/旁白：`（…）`、`(…)`、`【…】`、`[…]`。半角方括号也一并去掉，她偶尔会用。 */
    .replace(/[（(【\[][^）)】\]]*[）)】\]]/g, '')
    /** markdown 的装饰符号念不出来，只会变成怪停顿。 */
    .replace(/\*\*|__|`/g, '')
    .replace(/^[ \t]*[-*+][ \t]+/gm, '')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{2,}/g, '\n')
    .trim()
}

/**
 * 按句切，单句不超过 `SENTENCE_MAX` 字。
 *
 * 三条硬规矩：
 * 一、**不许丢字**。切完拼回去（去掉空白）必须等于 `speechOnly` 的结果——
 *    这是这个函数唯一的正确性标准，别的都是手感。
 * 二、**省略号不切碎**。`……` 是她的呼吸，切开就成了一句一停的机器人。
 * 三、**太长的句子按逗号切，不许硬砍**。硬砍会把"你今儿怎么才来"切成
 *    "你今儿怎么才" + "来"——按字收钱的时候，这种错最贵。
 *
 * @param text - 原文（可以带旁白，会先过 `speechOnly`）。
 * @param max - 单句上限。
 * @returns 一句一条；没话可说就是空数组。
 */
export function splitSentences(text: string, max = SENTENCE_MAX): string[] {
  const clean = speechOnly(text)
  if (clean === '') return []
  const out: string[] = []
  /** 先按句末标点切；`……`、`——` 留在原句里，不当切口。 */
  const rough = clean.split(/(?<=[。！？!?；;])|\n+/).map(row => row.trim()).filter(row => row !== '')
  for (const piece of rough) {
    if (piece.length <= max) {
      out.push(piece)
      continue
    }
    /**
     * 超长：按逗号/顿号切成小段，再攒到接近上限。
     * 攒的规则很土但稳——**宁可多一句，不许丢一个字**。
     */
    const parts = piece.split(/(?<=[，、,])/).map(row => row.trim()).filter(row => row !== '')
    let buffer = ''
    for (const part of parts) {
      if (buffer !== '' && buffer.length + part.length > max) {
        out.push(buffer)
        buffer = part
        continue
      }
      buffer += part
    }
    if (buffer !== '') out.push(buffer)
  }
  return out
}

export interface Metered {
  /** 要念的字数（不含旁白、不含标点空白）。 */
  readonly chars: number
  /** 估算秒数（按 `CHARS_PER_MINUTE`）。 */
  readonly seconds: number
  /** 分成了几句。 */
  readonly sentences: number
}

/**
 * 这一段的账：多少字、大约几秒、分几句。
 *
 * 为什么不算标点：TTS 按字符收费，标点也算字符，但"念多久"只跟字有关。
 * 两个数分开，记账用前者、估算延迟用后者。
 *
 * @param text - 原文。
 * @param max - 单句上限。
 * @returns 见 `Metered`。
 */
export function meterOf(text: string, max = SENTENCE_MAX): Metered {
  const sentences = splitSentences(text, max)
  const clean = speechOnly(text)
  const chars = clean.replace(/[\s，。！？、；：,.!?;:…—－\-"'“”‘’（）()【】[\]]/g, '').length
  return {
    chars,
    seconds: Math.round((chars / CHARS_PER_MINUTE) * 60 * 10) / 10,
    sentences: sentences.length,
  }
}

/**
 * 把切好的句子**攒成几大块**再送合成。
 *
 * 为什么需要这一步（2026-11-24 实测，花了钱也花了时间才明白）：
 * edge-tts 这类"一次请求一合成"的引擎，**每次都有固定开销**（约 1.2–1.7 秒，
 * 是握手不是合成）。一句话一次调用的话，4 句就要 4 次，总时间反而比整段还长。
 *
 * 所以分两种用法：
 *   - 引擎**能真流式**（豆包 V3 双向流）：按句送，首音最早；
 *   - 引擎**只能整次合成**（edge）：攒到大块再送，少付几次固定开销。
 *
 * 这不是偷懒，是**按引擎的物理特性决定切多碎**。
 *
 * @param sentences - `splitSentences` 的结果。
 * @param maxChars - 每块最多多少分（大约）。
 * @returns 块；拼起来与 `sentences` 完全一致。
 */
export function groupSentences(sentences: readonly string[], maxChars = 100): string[] {
  const groups: string[] = []
  let buffer = ''
  for (const sentence of sentences) {
    if (buffer !== '' && buffer.length + sentence.length > maxChars) {
      groups.push(buffer)
      buffer = sentence
      continue
    }
    buffer += sentence
  }
  if (buffer !== '') groups.push(buffer)
  return groups
}
