/**
 * The client's words.
 *
 * These assertions are the "no jargon" rule made executable: if someone later
 * renders a fact by stringifying it, or leaves a host sentence on the screen, a
 * test here fails.
 */

import assert from 'node:assert/strict'
import { test } from 'node:test'

import {
  COPY,
  auditOutcomeWord,
  budgetForecastLine,
  cardLine,
  formatClock,
  healthTone,
  roleLabels,
} from '../src/client/copy.js'
import { planHeadline, refusalText, riskLines } from '../src/client/plan-copy.js'

test('the greeting is a constant, so it cannot be waiting on a request', () => {
  assert.equal(COPY.greeting.headline, '嗨，我是你的智能副驾')
  assert.equal(COPY.greeting.sub, '别管底下多复杂，你直接说你想干啥就行。')
  assert.equal(COPY.footer, '点进去只是看看，最后改不改你说了算。')
})

test('the banned vocabulary is absent from every string', () => {
  // 「预扣」不在禁词里：额度确认那句是产品负责人指定的原话，说的正是重载期间先按最大额度
  // 计费这件事；换个词读者就不知道钱是怎么走的。
  const banned = /Agent|智能体|RBAC|策略引擎|结算|熔断|降级|兜底|个性化推荐/
  assert.equal(banned.test(JSON.stringify(COPY)), false)
})

test('policy and budget lines are rendered from numbers', () => {
  assert.equal(cardLine('policy', { state: 'ready', roles: 3, rules: 9 }), '3 个身份、9 条规矩')
  assert.equal(cardLine('policy', { state: 'unavailable' }), COPY.policy.unavailable)
  assert.equal(
    cardLine('budget', { state: 'ready', limit: 50_000, used: 32_000, reserved: 0, available: 18_000 }),
    '额度 50000，用了 32000，还剩 18000',
  )
  assert.equal(cardLine('budget', { state: 'timeout' }), COPY.budget.timeout)
  assert.equal(cardLine('budget', { state: 'unavailable' }), COPY.budget.unavailable)
})

test('health reasons are mapped by code, with an unnamed role kept honest', () => {
  assert.equal(
    cardLine('health', { state: 'ready', tone: 'alert', reasons: [{ code: 'default-allow' }] }),
    '现在所有没单独指定身份的人，都能做任何事。这通常是临时设置忘了改。',
  )
  assert.equal(
    cardLine('health', {
      state: 'ready',
      tone: 'warn',
      reasons: [{ code: 'wildcard-role', roles: [{ name: 'admin', description: '管理员' }] }],
    }),
    '「管理员」这个身份几乎什么都能做。要不要收紧一点？',
  )
  assert.equal(
    cardLine('health', { state: 'ready', tone: 'warn', reasons: [{ code: 'wildcard-role', roles: [{ name: 'ops' }] }] }),
    '「ops（未命名角色）」这个身份几乎什么都能做。要不要收紧一点？',
  )
  assert.equal(cardLine('health', { state: 'ready', tone: 'ok', reasons: [] }), COPY.health.ok)
  assert.equal(cardLine('health', { state: 'unavailable' }), COPY.health.unavailable)
})

test('roleLabels joins names and marks the unnamed ones', () => {
  assert.equal(roleLabels([{ name: 'a', description: '甲' }, { name: 'b' }]), '甲、b（未命名角色）')
  assert.equal(roleLabels(undefined), '')
})

test('the three empty-audit states stay distinct', () => {
  assert.equal(
    cardLine('audit', { state: 'ready', total: 4, blocked: 0, items: [] }),
    '最近 4 条，没有需要拦的操作。',
  )
  assert.equal(
    cardLine('audit', { state: 'ready', total: 4, blocked: 1, items: [] }),
    '最近 4 条，其中 1 次被拦。',
  )
  assert.equal(cardLine('audit', { state: 'empty' }), COPY.audit.empty)
  assert.equal(cardLine('audit', { state: 'unavailable', reason: 'channel-off' }), '审计通道未开启，所以这里没有流水可看。')
  assert.equal(cardLine('audit', { state: 'unavailable', reason: 'tenant-unknown' }), '分不清你属于哪个租户，先不显示流水。')
  assert.equal(cardLine('audit', { state: 'unavailable', reason: 'read-failed' }), '流水这会儿读不到。')
})

test('the health tone drives colour, not wording', () => {
  assert.equal(healthTone({ state: 'ready', tone: 'ok', reasons: [] }), 'ok')
  assert.equal(healthTone({ state: 'ready', tone: 'alert', reasons: [] }), 'danger')
  assert.equal(healthTone({ state: 'unavailable' }), 'muted')
})

test('clocks are zero-padded so a column lines up', () => {
  const at = new Date(2026, 10, 16, 9, 5).getTime()
  assert.equal(formatClock(at), '09:05')
})

test('the manual gear describes what saving actually does', () => {
  assert.equal(COPY.manual.title, '手动挡')
  // It used to promise nothing ("先给你留个位置"); now it has to say the truth: the
  // box is the file, and saving goes through the same write path as the guide.
  assert.match(COPY.manual.body, /原文/)
  assert.match(COPY.manual.body, /备份/)
  assert.match(COPY.manual.scopeHint, /一次只提交一处/)
  // Every refusal the host can return has a sentence a person can act on.
  for (const code of ['no-change', 'not-parseable', 'multiple-changes', 'shape-changed', 'unsupported-change']) {
    assert.equal(typeof COPY.manual.editErrors[code], 'string', `missing copy for ${code}`)
  }
})

test('the forecast names its window, and admits when the window is too young', () => {
  const now = Date.UTC(2026, 10, 16, 12, 0)
  const hour = 3_600_000

  const fresh = budgetForecastLine({
    state: 'ready', limit: 100_000, used: 40_000, reserved: 0, available: 60_000,
    observedSince: now - 6 * hour,
  }, now)
  assert.match(fresh, /不到一天/, 'a six-hour ledger cannot support a daily rate')
  assert.match(fresh, /估速度还太早/)

  const aged = budgetForecastLine({
    state: 'ready', limit: 100_000, used: 40_000, reserved: 0, available: 60_000,
    observedSince: now - 4 * 24 * hour,
  }, now)
  assert.match(aged, /按账本这 4 天的平均速度/)
  assert.match(aged, /还能撑 6 天/)

  assert.equal(
    budgetForecastLine({ state: 'ready', limit: 100, used: 0, reserved: 0, available: 100, observedSince: now }, now),
    COPY.panels.budget.noSpendYet,
  )
})


test('the voice rules hold: first person, second person, no broadcast tone', async () => {
  const prose = JSON.stringify(COPY)
  // 播报腔一律不许出现。
  for (const banned of ['已为您', '检测到', '正在处理', '请稍候', '本功能', '我们']) {
    assert.equal(prose.includes(banned), false, `broadcast tone found: ${banned}`)
  }
  // 面板的引导句必须先给判断。
  assert.match(COPY.panels.policy.intro, /有一件事得说/)
  assert.match(COPY.panels.health.intro, /你可能想知道/)
  // 建议按钮是问句，不是名词短语。
  assert.match(COPY.panels.policy.suggestion, /吗$/)
  assert.match(COPY.panels.budget.suggest, /吗$/)
  assert.match(COPY.panels.health.suggest, /吗$/)
})

test('every risk row sentence lives in copy.js, not in a component', () => {
  const risks = COPY.panels.policy.risks
  assert.equal(risks['default-allow'].title, '没写规则就默认放行')
  assert.match(risks['default-allow'].hint, /忘了改回来/)
  assert.equal(typeof risks['wildcard-role'].title, 'function')
  assert.equal(
    risks['wildcard-role'].title({ code: 'wildcard-role', roles: [{ name: 'admin', description: '管理员' }] }),
    '「管理员」几乎什么都能做',
  )
  assert.equal(
    risks['never-fires'].title({ code: 'never-fires', count: 3, items: [] }),
    '有 3 条规矩永远不会命中',
  )
  assert.match(risks['never-fires'].hint, /删掉不影响任何结果/)
})

test('the plan view starts from copy, not from an undefined section', () => {
  // Regression: `plan:` was once nested inside `panels.panels`, so the view read
  // `COPY.plan.placeholder` of undefined and crashed the whole slot.
  assert.equal(typeof COPY.plan, 'object')
  assert.match(COPY.plan.placeholder, /跟我说你想改什么/)
  assert.equal(COPY.panels.plan, undefined)
  assert.equal(typeof COPY.plan.probeNote, 'function')
  assert.match(COPY.plan.confidence(0.82), /82%/)
})

test('an audit row says which gear changed the rules', () => {
  assert.equal(auditOutcomeWord({ outcome: 'policy', source: 'plan' }), '改了规矩')
  assert.equal(auditOutcomeWord({ outcome: 'policy', source: 'manual' }), '手动修改')
  assert.equal(auditOutcomeWord({ outcome: 'policy' }), '改了规矩', 'a missing source reads as the guide')
  assert.equal(auditOutcomeWord({ outcome: 'blocked' }), '被拦')
  assert.equal(auditOutcomeWord({ outcome: 'made-up' }), '正常', 'an unknown outcome never renders undefined')
})

test('the proactive screens speak like a person who noticed something', () => {
  assert.match(COPY.nudge.alertTitle, /窟窿/)
  assert.match(COPY.nudge.alertBody, /放行/, 'the body says why it is a hole, not just that it is one')
  assert.equal(COPY.nudge.seeds['default-allow'], '把没写规则的调用改成直接拒绝')
  assert.match(COPY.nudge.seeds['wildcard-role']('管理员'), /管理员/)
  assert.match(COPY.veteran.title, /老手/)
})

test('the banned words stay banned in the new copy', () => {
  const text = JSON.stringify({ nudge: COPY.nudge, veteran: COPY.veteran, manual: COPY.manual })
  for (const word of ['Agent', '智能体', 'RBAC', '策略引擎', '预扣', '结算', '熔断', '降级', '兜底', '已为您', '检测到']) {
    assert.equal(text.includes(word), false, `banned word leaked into the new copy: ${word}`)
  }
})

test('a cleanup card says it in one sentence, and its refusals have a next step', () => {
  const batch = { action: 'rbac.remove-dead-rules', patches: [{}, {}], paths: ['a', 'b'] }
  assert.equal(planHeadline(batch), '这 2 条规矩永远不会命中，我把它们一起删掉。')
  assert.equal(planHeadline({ ...batch, patches: [{}], paths: ['a'] }), '这条规矩永远不会命中，我把它删掉。')

  const refusal = refusalText({ code: 'no-dead-rules' })
  assert.match(refusal.title, /没有可删的/)
  assert.match(refusal.body, /已经清过了/)

  const risk = riskLines([{ code: 'dead-rule-disputed', count: 2 }])[0]
  assert.equal(risk.level, 'info')
  assert.match(risk.text, /2 条/)
})

test('a confidence number says what it measures, or the card admits it has none', () => {
  assert.match(COPY.plan.confidence(0.5), /模型对我这句理解有多确定：50%/)
  assert.match(COPY.plan.confidenceNote, /不是结果的把握/)
  assert.match(COPY.plan.confidenceNote, /可以当准/, 'the trustworthy half has to be named')
  assert.match(COPY.plan.confidenceNone, /没有"理解你那句话"这一步/)
})

test('the budget confirmation says what it costs, before it costs it', () => {
  const b = COPY.budgetWrite
  assert.match(b.confirmTitle, /所有正在运行的调用/)
  assert.match(b.confirmTitle, /系统重载/)
  assert.match(b.pending, /预扣/, 'the reload window has to be named, not glossed over')
  assert.match(b.pending, /对账退回/)
  assert.match(b.appliedBlast, /都会被拒/)
  assert.equal(typeof b.errors['budget-sharded-unsupported'], 'string')
})

test('the editor says the same number is not a change, and the wallet says whose money it is not', () => {
  // Typing the total that is already in force would buy a reload and nothing else.
  assert.equal(COPY.budgetWrite.errors['total-unchanged'], '这和现在的额度一样，不用改。')

  // The strip above the editor must not imply that saving the file moves the money.
  assert.match(COPY.manual.wallet.current(50_000), /当前上限 50000/)
  assert.match(COPY.manual.wallet.usage(38_734, 11_266), /已用 38734，还剩 11266/)
  assert.match(COPY.manual.wallet.hint, /不动这个数/)
  assert.match(COPY.manual.wallet.other, /读不到额度/)
})
