/**
 * **§49 缺口账：她想知道他什么。**
 *
 * 这一组守 §49.5 那几条可机判的：
 *   - 缺口账读写：她自己写得进（wonderAbout），平台不代写；
 *   - 同一缺口 7 天不重问、每天最多开一次口；
 *   - 他答过 → 移进 done、有原话才成线头；对不上原话不提；
 *   - 他没回 24 小时 → 记一回被晾，两回就这条不再问；
 *   - 硬闸：倒地不问、23:00–07:00 不问、看法 ≤ -0.3 不问、没刚聊也不在屋不问；
 *   - 提示词 `【关于他，你还不知道的】` 只有她写了才有，空账整段不出。
 */
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import {
  DONE_MAX,
  EMPTY_ABOUT_HIM,
  GAP_IGNORE_AFTER_MS,
  GAP_MAX,
  GAP_REASK_MS,
  THREAD_MAX,
  aboutHimPath,
  aboutHimPrompt,
  ageGapIgnores,
  ageGapIgnoresIn,
  liveThreads,
  markAskedIn,
  markGapAsked,
  pickGapToAsk,
  readAboutHim,
  recordGapTry,
  recordTryIn,
  settleGap,
  settleIn,
  threadTexts,
  wonderAbout,
  wonderIn,
  writeAboutHim,
} from '../lib/companion-about-him.js'
import { actionNamed, actionsAt } from '../lib/companion-actions.js'
import { BODY_EFFECT } from '../lib/companion-do.js'
import { gapSystemPrompt } from '../lib/companion-proactive.js'
import { CONTEXT_PARTS } from '../lib/context-map.js'
import { SELF_PARTS } from '../lib/companion-self.js'

const DAY = 24 * 60 * 60 * 1000
const at = (h, m = 0) => new Date(2026, 11, 18, h, m, 0).getTime()
const NOW = at(10)

const withRoot = async () => {
  const root = await mkdtemp(join(tmpdir(), 'about-him-'))
  return { root, done: () => rm(root, { recursive: true, force: true }) }
}

const gateCtx = (patch = {}) => ({
  now: NOW,
  lastTalkAt: NOW - 10 * 60 * 1000,
  regard: 0,
  fallen: false,
  /** 心里那股劲（好奇/归属/亲密里最高的那个）；默认过线。 */
  pull: 0.8,
  ...patch,
})

const oneGap = (what = '他到底做什么的', patch = {}) => ({
  ...EMPTY_ABOUT_HIM,
  gaps: [{ id: 'g-1', what, at: NOW - 2 * DAY, ...patch }],
})

test('Q-01 空账是空账：平台不代写，只有她自己 wonderAbout 才记得进', async () => {
  const { root, done } = await withRoot()
  try {
    const empty = await readAboutHim(root, '甲')
    assert.deepEqual(empty, EMPTY_ABOUT_HIM)
    assert.equal(aboutHimPrompt(empty, [], NOW), '', '空账时提示词里不许出这一段')

    /** 平台的判闸、老化都不许往 gaps 里塞东西。 */
    assert.equal(pickGapToAsk(empty, gateCtx()).ask, false)
    const aged = await ageGapIgnores(root, '甲', NOW, 0)
    assert.equal(aged.gaps.length, 0, '平台不代写缺口')
    await assert.rejects(() => import('node:fs/promises').then(fs => fs.stat(aboutHimPath(root, '甲'))))

    const wrote = await wonderAbout(root, '甲', '他到底做什么的', NOW)
    assert.equal(wrote.gap?.what, '他到底做什么的')
    const back = await readAboutHim(root, '甲')
    assert.equal(back.gaps.length, 1)
    const text = aboutHimPrompt(back, [], NOW)
    assert.match(text, /【关于他，你还不知道的】/)
    assert.match(text, /他到底做什么的/)

    /** 空着写不进去。 */
    const blank = wonderIn(back, '   ', NOW)
    assert.equal(blank.gap, undefined)
    assert.equal(blank.book.gaps.length, 1)
  } finally {
    await done()
  }
})

test('Q-02 写新顶旧：gaps ≤3、threads ≤3、done ≤20；settleGap 销账并留原话线头', async () => {
  const { root, done } = await withRoot()
  try {
    let book = EMPTY_ABOUT_HIM
    for (const what of ['一', '二', '三', '四']) {
      book = wonderIn(book, `想问他的第${what}件事`, NOW).book
    }
    assert.equal(book.gaps.length, GAP_MAX, 'gaps 最多 3 条')
    assert.deepEqual(book.gaps.map(row => row.what), ['想问他的第二件事', '想问他的第三件事', '想问他的第四件事'])

    /** 读回也要规整：塞 4 条进去，只留后 3 条。 */
    await writeAboutHim(root, '甲', { ...book, gaps: [...book.gaps, { id: 'g-x', what: '多出来的一条', at: NOW }] })
    const trimmed = await readAboutHim(root, '甲')
    assert.equal(trimmed.gaps.length, GAP_MAX)

    /** 他答过了：那条从 gaps 进 done，原话照记成线头。 */
    const quote = '我在做木工，下周交货'
    const settled = settleIn(trimmed, '第三件事', quote, NOW)
    assert.ok(settled.gap !== undefined)
    assert.equal(settled.book.gaps.some(row => row.what === '想问他的第三件事'), false, '销掉的那条不在 gaps 里了')
    assert.equal(settled.book.done.at(-1)?.what, '想问他的第三件事')
    assert.equal(settled.book.threads.at(-1)?.quote, quote, '原话照原话摘，不改写')

    /** 没原话就不记（别替他说）；对不上哪一条也不销账。 */
    assert.equal(settleIn(settled.book, '', '', NOW).gap, undefined)
    const twoGaps = { ...settled.book, gaps: [{ id: 'g-a', what: '甲事', at: NOW }, { id: 'g-b', what: '乙事', at: NOW }] }
    assert.equal(settleIn(twoGaps, '对不上的话', quote, NOW).gap, undefined)

    /** 线头最多 3 条（不同的原话）。 */
    for (let i = 0; i < 4; i += 1) {
      const next = settleIn({
        ...EMPTY_ABOUT_HIM,
        gaps: [{ id: `g-${i}`, what: `第${i}问`, at: NOW }],
        threads: settled.book.threads,
      }, '', `原话之${i}`, NOW + i).book
      assert.ok(next.threads.length <= THREAD_MAX)
    }

    /** done 最多 20 条。 */
    let many = EMPTY_ABOUT_HIM
    for (let i = 0; i < DONE_MAX + 3; i += 1) {
      const withGap = { ...many, gaps: [{ id: `g-${i}`, what: `问${i}`, at: NOW + i }] }
      many = settleIn(withGap, '', `答${i}`, NOW + i + 1).book
    }
    assert.equal(many.done.length, DONE_MAX)

    /** 读→改→写的 wrapper 也通。 */
    await wonderAbout(root, '乙', '他住在哪儿', NOW)
    await settleGap(root, '乙', '他住在哪儿', '住楼后头那排', NOW + 1)
    const back = await readAboutHim(root, '乙')
    assert.equal(back.gaps.length, 0)
    assert.equal(back.done.at(-1)?.what, '他住在哪儿')
    assert.equal(back.threads.at(-1)?.quote, '住楼后头那排')
  } finally {
    await done()
  }
})

test('Q-03 同一缺口 7 天内不重问（过了 7 天可以再问）', () => {
  const asked = oneGap('他到底做什么的', { lastAskedAt: NOW - (GAP_REASK_MS - 60 * 60 * 1000) })
  assert.equal(pickGapToAsk(asked, gateCtx()).ask, false, '差一个钟头满 7 天，不问')
  const old = oneGap('他到底做什么的', { lastAskedAt: NOW - GAP_REASK_MS - 60 * 60 * 1000 })
  assert.equal(pickGapToAsk(old, gateCtx()).ask, true, '过了 7 天可以再问')
})

test('Q-04 每天最多开一次口（按自然日）', () => {
  const today = { ...oneGap(), lastTryAt: at(9) }
  assert.equal(pickGapToAsk(today, gateCtx()).ask, false, '今天已经开过口')
  const yesterday = { ...oneGap(), lastTryAt: at(9) - DAY }
  assert.equal(pickGapToAsk(yesterday, gateCtx()).ask, true, '昨天开过口，今天还可以')

  /** 记一次尝试之后，同一天再判就不行。 */
  const tried = recordTryIn(oneGap(), NOW)
  assert.equal(pickGapToAsk(tried, gateCtx()).ask, false)
})

test('Q-05 他答过 → done；线头只有 quote 字面对得上近 7 天 heard 才出现', () => {
  const quote = '我在做木工，下周交货'
  const book = {
    ...EMPTY_ABOUT_HIM,
    gaps: [{ id: 'g-1', what: '他靠什么吃饭', at: NOW - DAY }],
  }
  const settled = settleIn(book, '', quote, NOW).book
  const heard = [{ at: NOW - 1000, kind: 'heard', summary: `今天累死了。${quote}，到时候给你留一把` }]
  const text = aboutHimPrompt(settled, heard, NOW)
  assert.match(text, /【关于他，你还不知道的】/)
  assert.match(text, /他提过、还没完/)
  assert.ok(text.includes(quote), '对得上原话就列出来')
  assert.equal(liveThreads(settled, heard, NOW).length, 1)

  /** 对不上原话：整条不提（宁可不提，别记岔）。 */
  const wrong = [{ at: NOW - 1000, kind: 'heard', summary: '我在做木工，明天交货' }]
  assert.equal(liveThreads(settled, wrong, NOW).length, 0)
  assert.equal(aboutHimPrompt(settled, wrong, NOW), '', '既没缺口又对不上原话 → 整段不出')
  assert.equal(liveThreads(settled, [], NOW).length, 0)

  /** 过了 7 天的原话不算数。 */
  const stale = [{ at: NOW - 8 * DAY, kind: 'heard', summary: quote }]
  assert.equal(liveThreads(settled, stale, NOW).length, 0)
  assert.equal(threadTexts(settled, heard, NOW).length, 1)
  assert.ok(threadTexts(settled, heard, NOW)[0].includes(quote))
})

test('Q-06 问过 24 小时没回 → ignored+1；两回就这条不再主动问；他说了新话不算被晾', () => {
  const asked = oneGap('他到底做什么的', { lastAskedAt: NOW - GAP_IGNORE_AFTER_MS - 60 * 1000 })
  const once = ageGapIgnoresIn(asked, NOW, 0)
  assert.equal(once.gaps[0].ignored, 1)
  /** 同一问只记一次（再跑不涨）。 */
  const again = ageGapIgnoresIn(once, NOW, 0)
  assert.equal(again.gaps[0].ignored, 1)

  /** 他说了新话（但没 settle）→ 不算被晾。 */
  const spoke = ageGapIgnoresIn(asked, NOW, NOW - 30 * 60 * 1000)
  assert.equal(spoke.gaps[0].ignored ?? 0, 0)

  /** 第二次被晾 → ignored = 2 → 不再就这条开口。 */
  const twice = ageGapIgnoresIn(
    oneGap('他到底做什么的', { lastAskedAt: NOW - GAP_IGNORE_AFTER_MS - 60 * 1000, ignored: 1 }),
    NOW,
    0,
  )
  assert.equal(twice.gaps[0].ignored, 2)
  const gate = pickGapToAsk(twice, gateCtx())
  assert.equal(gate.ask, false)
  assert.match(gate.why, /晾|不管|不问/)
})

test('Q-07 硬闸：倒地不开口、23:00–07:00 不问、看法 ≤ -0.3 不问、没近前也不在屋不问', () => {
  const book = oneGap()
  assert.equal(pickGapToAsk(book, gateCtx()).ask, true, '基线：白天、刚聊过、有缺口 → 能开口')

  const fallen = pickGapToAsk(book, gateCtx({ fallen: true }))
  assert.equal(fallen.ask, false)
  assert.match(fallen.why, /倒/)

  const ctxAt = (h, m) => gateCtx({ now: at(h, m), lastTalkAt: at(h, m) - 10 * 60 * 1000 })
  assert.equal(pickGapToAsk(book, ctxAt(23, 30)).ask, false, '23:30 不问')
  assert.equal(pickGapToAsk(book, ctxAt(6, 30)).ask, false, '06:30 不问')
  assert.equal(pickGapToAsk(book, ctxAt(7, 0)).ask, true, '07:00 可以')
  assert.equal(pickGapToAsk(book, ctxAt(22, 59)).ask, true, '22:59 可以')

  assert.equal(pickGapToAsk(book, gateCtx({ regard: -0.3 })).ask, false, '看法 ≤ -0.3 不问')
  assert.equal(pickGapToAsk(book, gateCtx({ regard: -0.2 })).ask, true)

  assert.equal(pickGapToAsk(book, gateCtx({ lastTalkAt: NOW - 61 * 60 * 1000 })).ask, false)
  assert.equal(pickGapToAsk(book, gateCtx({ lastTalkAt: NOW - 60 * 60 * 1000 })).ask, true, '60 分钟内算刚聊过')
  assert.equal(pickGapToAsk(book, gateCtx({ lastTalkAt: 0 })).ask, false, '没刚聊过就没由头——不再凭“人在屋里”凭空问')

  /** 2026-12-18 补：心里那股劲（好奇/归属/亲密）不过线 → 不开口（不是本子上有账就得到点问）。 */
  assert.equal(pickGapToAsk(book, gateCtx({ pull: 0.54 })).ask, false, '心里没那股劲不问')
  assert.equal(pickGapToAsk(book, gateCtx({ pull: 0.55 })).ask, true, '过线（0.55）可以问')
})

test('Q-08 开口走 speakProactively 那条：提示词有缺口，规矩写全了', () => {
  const text = gapSystemPrompt({
    base: '人设',
    state: '此刻',
    gap: '他到底做什么的',
    threads: ['下周交货（他说过：「我在做木工，下周交货」）'],
    today: ['抄了一段书'],
  })
  assert.match(text, /【关于他，你还不知道的】/)
  assert.match(text, /他到底做什么的/)
  assert.match(text, /我在做木工/)
  assert.match(text, /一次只问一个/)
  assert.match(text, /具体/)
  assert.match(text, /接住/)
  assert.match(text, /查户口/)
  assert.match(text, /\[不说\]/)
  assert.equal(text.includes('分钟没回'), false, '这是缺口开口，不是沉默追问')
})

test('Q-09 两条手在册里、身上留痕；新段进两张表', () => {
  assert.equal(actionNamed('想问清他一件事')?.id, 'wonderAbout')
  assert.equal(actionNamed('这件事他答过了')?.id, 'settleGap')
  const home = actionsAt('room').map(row => row.id)
  assert.ok(home.includes('wonderAbout'))
  assert.ok(home.includes('settleGap'))
  assert.ok(BODY_EFFECT.wonderAbout !== undefined, '每个动作身上留痕')
  assert.ok(BODY_EFFECT.settleGap !== undefined, '每个动作身上留痕')
  assert.ok(SELF_PARTS.some(row => row.id === 'future.aboutHim'))
  assert.ok(CONTEXT_PARTS.some(row => row.id === 'future.aboutHim'))
})

test('Q-10 读→改→写的三件 wrapper：老化、记尝试、记问出口', async () => {
  const { root, done } = await withRoot()
  try {
    await wonderAbout(root, '丙', '他家里还有谁', NOW - GAP_IGNORE_AFTER_MS - 60 * 1000)
    const marked = await markGapAsked(root, '丙', (await readAboutHim(root, '丙')).gaps[0].id, NOW - GAP_IGNORE_AFTER_MS - 60 * 1000)
    assert.equal(marked.gaps[0].lastAskedAt, NOW - GAP_IGNORE_AFTER_MS - 60 * 1000)

    const aged = await ageGapIgnores(root, '丙', NOW, 0)
    assert.equal(aged.gaps[0].ignored, 1)

    const tried = await recordGapTry(root, '丙', NOW)
    assert.equal(tried.lastTryAt, NOW)
    const back = await readAboutHim(root, '丙')
    assert.equal(back.lastTryAt, NOW)
    assert.equal(back.gaps[0].ignored, 1)
  } finally {
    await done()
  }
})

test('Q-11 空账在跟他说话时给一行“入口”（不然她不知道有这本账可记）；独处之外仍空、真账仍按原样', async () => {
  const { aboutHimPrompt: promptOf } = await import('../lib/companion-about-him.js')
  assert.equal(promptOf(EMPTY_ABOUT_HIM, [], NOW), '', '默认（不传 hint）空账仍是空串——老卷子不变')
  const hinted = promptOf(EMPTY_ABOUT_HIM, [], NOW, true)
  assert.match(hinted, /【关于他，你还不知道的】/)
  assert.match(hinted, /想问清他一件事/, '入口：告诉她能用「想问清他一件事」记下')
  assert.match(hinted, /不是欠条/, '不是任务、不是欠条；不想记、不想问都随你')
  const withGap = promptOf(wonderIn(EMPTY_ABOUT_HIM, '他到底做什么的', NOW).book, [], NOW, true)
  assert.match(withGap, /你还想问清：他到底做什么的/)
  assert.equal(/还没记下什么/.test(withGap), false, '有账时不显示入口')
})
