/**
 * **念什么、念多长**——这一组是"装声音"的第一道地基。
 *
 * 三条不变量，每条都能被一条真实事故解释：
 *   一、**旁白不许念**。她的「（把茶往你那边推了推）」是动作，念出来是字幕音。
 *   二、**切完不许丢字**。按字收费，丢字不会报错，只会让一句话莫名断掉。
 *   三、**超长不硬砍**。豆包单次 1024 字节、官方建议 <300 字符；
 *       但按字节砍会把"你今儿怎么才来"砍成"你今儿怎么才"+"来"。
 *
 * 为什么先写这一组再写引擎：换引擎只是换个 adapter，切句如果错了，
 * 换什么引擎都是错的——而且错一次就多花一次钱。
 */
import assert from 'node:assert/strict'
import test from 'node:test'

import {
  CHARS_PER_MINUTE,
  SENTENCE_MAX,
  groupSentences,
  meterOf,
  speechOnly,
  splitSentences,
} from '../lib/companion-voice.js'

/** 线上真话，一字未改。 */
const LISHISHI = '赵，来了。坐这边来吧，靠窗，风小些。\n\n……累就累着说，不必先把话说圆。我给你添一盏热的，你慢慢讲。'

test('V-01 旁白不念：动作、平台标记、markdown 一个都不许进语音', () => {
  const raw = '（把茶往你那边推了推）赵，来了。\n<!--feel:p+0.1,why=高兴-->\n**坐这边**吧。'
  const clean = speechOnly(raw)
  assert.ok(!clean.includes('推了推'), '动作被念了，这就是字幕音')
  assert.ok(!clean.includes('feel'), '平台标记被念出来了')
  assert.ok(!clean.includes('**'), 'markdown 装饰没去掉')
  assert.ok(clean.includes('赵，来了。'), '该念的不能被误删')
  assert.ok(clean.includes('坐这边吧'))
})

test('V-02 切完不许丢字：拼回去必须等于清理后的原文', () => {
  const clean = speechOnly(LISHISHI)
  const joined = splitSentences(LISHISHI).join('').replace(/\s/g, '')
  assert.equal(joined, clean.replace(/\s/g, ''), '切句丢了字或多了字')
})

test('V-03 单句不超过上限——这是接口限制，不是风格', () => {
  for (const sentence of splitSentences(LISHISHI)) {
    assert.ok(sentence.length <= SENTENCE_MAX, `这句 ${sentence.length} 字，超了：${sentence}`)
  }
})

test('V-04 超长句子按逗号切，不许把词砍断', () => {
  const long = '我跑了三趟市集都白跑，藏书楼也锁着门板上了，茶馆里那个卖字画的后生一张也没卖出去，'
    + '我站了一炷香他还不收摊，日头都斜到西墙上了，我这才想着该回来了。'
  assert.ok(long.length > SENTENCE_MAX, '夹具本身得超长，否则这条什么都没测')
  const parts = splitSentences(long)
  assert.ok(parts.length >= 2, '这么长应该切成至少两句')
  for (const part of parts) {
    assert.ok(part.length <= SENTENCE_MAX)
    /** 切口必须落在标点后面，不能落在半个词上。 */
    assert.match(part, /[，。！？、]$/, `这句不是按标点断的：${part}`)
  }
  assert.equal(parts.join('').replace(/\s/g, ''), long.replace(/\s/g, ''))
})

test('V-04 没超长就别切：一句里多停两下，比切成碎片像人', () => {
  /** 53 字，在上限之内。硬切成三句，她会一句一喘，像机器人念稿。 */
  const fit = '我跑了三趟市集都白跑，藏书楼也锁着门板上了，茶馆里那个卖字画的后生一张也没卖出去。'
  assert.ok(fit.length <= SENTENCE_MAX)
  assert.equal(splitSentences(fit).length, 1, '没超限就不该拆')
})

test('V-04 省略号不切碎：那是她的呼吸，不是句号', () => {
  const parts = splitSentences('我在这儿站了一炷香了。……一张也没卖出去。')
  assert.equal(parts.length, 2, `省略号被当成了切口：${JSON.stringify(parts)}`)
  assert.ok(parts[1].startsWith('……'))
})

test('V-05 没话可说就是空的，不许塞一句"嗯"', () => {
  assert.deepEqual(splitSentences(''), [])
  assert.deepEqual(splitSentences('（只是站着，没说话）'), [], '只有旁白 = 没说话')
  assert.deepEqual(splitSentences('<!--to:him-->'), [])
})

test('V-06 记账：字数是按字收钱的字，标点不算；秒数拿来估延迟', () => {
  const meter = meterOf('赵，来了。坐这边吧。')
  assert.equal(meter.chars, 7, '标点与空白不该算进计费字数（赵/来/了/坐/这/边/吧）')
  assert.equal(meter.sentences, 2)
  assert.ok(meter.seconds > 0 && meter.seconds < 5)
  /** 折算自检：一分钟的语速就是 CHARS_PER_MINUTE 那么多字。 */
  assert.equal(meterOf('字'.repeat(CHARS_PER_MINUTE)).seconds, 60)
})

test('V-06 旁白不算钱：只写动作的那一段，计费是 0', () => {
  assert.equal(meterOf('（低头笑了一下）').chars, 0)
  assert.equal(meterOf('（低头笑了一下）').sentences, 0)
})

test('V-07 中英混排不按字节切：英文单词与数字要保持完整', () => {
  const parts = splitSentences('他说 2026 年那支 Bordeaux 还行，我记下了。')
  assert.ok(parts[0].includes('Bordeaux'))
  assert.ok(parts[0].includes('2026'))
})

test('V-08 攒块：拼起来不许变，块数要少（少付几次固定开销）', () => {
  const text = '赵，来了。坐这边来吧，靠窗，风小些。……累就累着说，不必先把话说圆。我给你添一盏热的，你慢慢讲。'
  const sentences = splitSentences(text)
  const groups = groupSentences(sentences, 100)
  assert.ok(groups.length < sentences.length, '攒块之后块数必须比句数少，否则这个函数没有意义')
  assert.equal(groups.join(''), sentences.join(''), '攒块不许丢字、不许改字')
  for (const group of groups) assert.ok(group.length <= 100, `这块 ${group.length} 字，超了上限`)
})

test('V-08 一句话就超上限时，单独成块——不许为了凑块把两句硬粘一起', () => {
  const long = '字'.repeat(SENTENCE_MAX)
  const groups = groupSentences([long, long], 80)
  assert.equal(groups.length, 2)
  assert.equal(groups[0], long)
})
