/**
 * 从观察到一句话：把犹豫翻译成一次搭手。
 *
 * 这里只做推导，不做记录、不碰存储、不碰 React——输入是观察到的事实，输出是
 * "该不该开口、开口说什么"。这样"什么算犹豫"和"犹豫该说什么"可以分开审。
 *
 * 三条原则：
 *
 * 1. **一次只说一句。** 优先级：风险（M8 的洞）> 犹豫（这里）> 邀请（老手提示）。
 *    屏幕同时说两句话，人就一句都不听了。
 * 2. **只有新鲜的行为才算。** 七天后还为一次悬停开口，是跟踪不是默契。
 * 3. **没得说就不说。** 预算不够紧的时候不编数字；没有犹豫就返回 undefined，
 *    而不是"随便找句话暖场"。
 *
 * @module dsh-plugin-ui-copilot/client/hints
 */

import { budgetRaiseSuggestion, COPY } from './copy.js'
import { FRESH_MS } from './sensing.js'

/** A hint stays relevant for this long after the behaviour that earned it. */
export const PLAN_WINDOW_MS = 30 * 60_000

/** A card tally, if it is still fresh. */
function freshCard(sense, kind, now) {
  const card = sense.cards[kind]
  if (card === undefined || card.lastAt === 0) return undefined
  return now - card.lastAt <= FRESH_MS ? card : undefined
}

/** The most recent timestamp in one list that is still inside the window. */
function latest(list, now, windowMs = FRESH_MS) {
  let newest = 0
  for (const at of list) if (now - at <= windowMs && at > newest) newest = at
  return newest
}

/**
 * What the welcome screen should say, if anything.
 *
 * Only two cards are ever worth commenting on: the policy card (the hard one) and the
 * budget card (the vague one). A long hover means "I am reading and deciding"; two
 * quiet visits mean "I opened it twice and still didn't do anything".
 * @param options.sense - observations.
 * @param options.facts - the screen's facts, for numbers worth naming.
 * @param options.allowed - which kinds may speak right now (a silenced kind must not
 *   win the ranking and then be dropped by the caller: that would hide the *other*
 *   hint too, which is how a "we already talked about policy" turned into silence
 *   about the budget).
 * @param options.now - current epoch ms.
 * @returns one hint, or undefined when there is nothing to say.
 */
export function welcomeHint({ sense, facts, allowed = { policy: true, budget: true }, now = Date.now() }) {
  const policy = freshCard(sense, 'policy', now)
  const budget = freshCard(sense, 'budget', now)

  // "Held my attention" and "I left without doing anything" both count as evidence;
  // dwells are the stronger one, so they are not filtered by a count threshold.
  const policyScore = policy === undefined ? 0 : policy.dwells + (policy.quietCloses >= 2 ? policy.quietCloses : 0)
  const budgetScore = budget === undefined ? 0 : (budget.quietCloses >= 2 ? budget.quietCloses : 0)
  const policyDue = policy !== undefined && allowed.policy !== false
    && (policy.dwells >= 1 || policy.quietCloses >= 2)
  const budgetDue = budget !== undefined && allowed.budget !== false && budget.quietCloses >= 2

  // The higher score speaks; a tie goes to the harder screen.
  const pick = policyDue && (policyScore >= budgetScore || !budgetDue)
    ? 'policy'
    : budgetDue ? 'budget' : undefined

  if (pick === 'policy') {
    return { kind: 'policy', action: 'policy', ...COPY.hints.policy }
  }

  if (pick === 'budget') {
    const suggestion = facts?.budget === undefined ? undefined : budgetRaiseSuggestion(facts.budget, now)
    return {
      kind: 'budget',
      action: 'budget',
      title: COPY.hints.budget.title,
      body: suggestion === undefined
        ? COPY.hints.budget.roomy
        : COPY.hints.budget.tight(suggestion),
      ...suggestion === undefined ? {} : { suggestion },
      actionLabel: COPY.hints.budget.actionLabel,
      dismiss: COPY.hints.budget.dismiss,
    }
  }

  return undefined
}

/**
 * What the plan view should say, if anything.
 *
 * Two ways a plan gets abandoned: the card was put away, or the candidate list was
 * left without a pick. The newer one wins, and both only count for half an hour —
 * after that the moment has passed and mentioning it is just nagging.
 * @param options.sense - observations.
 * @param options.now - current epoch ms.
 * @returns one hint, or undefined.
 */
export function planHint({ sense, now = Date.now() }) {
  const planAt = latest(sense.planAbandons, now, PLAN_WINDOW_MS)
  const chooseAt = latest(sense.chooseAbandons, now, PLAN_WINDOW_MS)

  if (chooseAt === 0 && planAt === 0) return undefined
  if (chooseAt >= planAt) {
    return { kind: 'choose', title: COPY.hints.choose.title, body: COPY.hints.choose.body, dismiss: COPY.hints.choose.dismiss }
  }
  return { kind: 'plan', title: COPY.hints.plan.title, body: COPY.hints.plan.body, dismiss: COPY.hints.plan.dismiss }
}
