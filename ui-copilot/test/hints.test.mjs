/**
 * 从观察到一句话。
 *
 * 这里守的是"什么时候该开口"和"开口说什么"——纯函数，不碰存储、不碰 React，
 * 所以可以逐条审：有没有证据、证据够不够、有没有更好的话可说。
 */

import assert from 'node:assert/strict'
import { test } from 'node:test'

import { planHint, welcomeHint } from '../src/client/hints.js'

const NOW = 1_800_000_000_000

/** A fresh observation set. */
function sense(overrides = {}) {
  const card = value => ({ opens: 0, quietCloses: 0, dwells: 0, lastAt: 0, ...value })
  return {
    cards: {
      policy: card(overrides.policy),
      budget: card(overrides.budget),
      health: card(),
      audit: card(),
    },
    planAbandons: overrides.planAbandons ?? [],
    chooseAbandons: overrides.chooseAbandons ?? [],
  }
}

/** Budget facts with a ledger that started two days ago and is nearly spent. */
function tightBudget() {
  return {
    state: 'ready',
    limit: 50_000,
    used: 45_000,
    reserved: 0,
    available: 5_000,
    observedSince: NOW - 2 * 86_400_000,
  }
}

const facts = budget => ({ budget })

test('a long hover on the policy card earns one sentence, not a lecture', () => {
  const hint = welcomeHint({ sense: sense({ policy: { dwells: 1, lastAt: NOW } }), facts: facts({ state: 'unavailable' }), now: NOW })
  assert.equal(hint.kind, 'policy')
  assert.equal(hint.action, 'policy')
  assert.match(hint.body, /最稳妥/)
})

test('one quiet look at the budget is not enough evidence', () => {
  const hint = welcomeHint({ sense: sense({ budget: { opens: 1, quietCloses: 1, lastAt: NOW } }), facts: facts(tightBudget()), now: NOW })
  assert.equal(hint, undefined)
})

test('two quiet visits to the budget do earn a sentence, with a number when there is one', () => {
  const hint = welcomeHint({
    sense: sense({ budget: { opens: 2, quietCloses: 2, lastAt: NOW } }),
    facts: facts(tightBudget()),
    now: NOW,
  })
  assert.equal(hint.kind, 'budget')
  assert.equal(hint.action, 'budget')
  assert.ok(hint.suggestion.amount >= 100_000, 'doubling a 50k limit, rounded to 万')
  assert.match(hint.body, /还能撑/)
  assert.match(hint.body, new RegExp(String(hint.suggestion.amount)))
})

test('without evidence of scarcity the budget hint refuses to invent a number', () => {
  const roomy = { state: 'ready', limit: 500_000, used: 1_000, reserved: 0, available: 499_000, observedSince: NOW - 5 * 86_400_000 }
  const hint = welcomeHint({
    sense: sense({ budget: { opens: 3, quietCloses: 3, lastAt: NOW } }),
    facts: facts(roomy),
    now: NOW,
  })
  assert.equal(hint.kind, 'budget')
  assert.equal(hint.suggestion, undefined)
  assert.doesNotMatch(hint.body, /\d{4,}/, 'no invented amounts')
})

test('the harder screen wins a tie, and stale evidence is no evidence', () => {
  const both = sense({
    policy: { dwells: 2, lastAt: NOW },
    budget: { opens: 2, quietCloses: 2, lastAt: NOW },
  })
  assert.equal(welcomeHint({ sense: both, facts: facts(tightBudget()), now: NOW }).kind, 'policy')

  const stale = sense({ policy: { dwells: 3, lastAt: NOW - 8 * 86_400_000 } })
  assert.equal(welcomeHint({ sense: stale, facts: facts({ state: 'unavailable' }), now: NOW }), undefined,
    'a hover from last week is history, not a feeling')
})

test('a plan put away is worth mentioning for half an hour, not forever', () => {
  const fresh = planHint({ sense: sense({ planAbandons: [NOW - 60_000] }), now: NOW })
  assert.equal(fresh.kind, 'plan')
  assert.match(fresh.body, /只限制删库/)

  assert.equal(planHint({ sense: sense({ planAbandons: [NOW - 31 * 60_000] }), now: NOW }), undefined)
  assert.equal(planHint({ sense: sense(), now: NOW }), undefined, 'no abandonment, nothing to say')
})

test('leaving without picking a candidate gets the candidate sentence', () => {
  const hint = planHint({ sense: sense({ planAbandons: [NOW - 120_000], chooseAbandons: [NOW - 60_000] }), now: NOW })
  assert.equal(hint.kind, 'choose')
  assert.match(hint.body, /挑不出来|工具名/)
})

test('a silenced kind is filtered out of the ranking, not vetoed after it wins', () => {
  const both = sense({
    policy: { dwells: 3, lastAt: NOW },
    budget: { opens: 2, quietCloses: 2, lastAt: NOW },
  })

  // Policy outscores budget, so it wins the ranking…
  assert.equal(welcomeHint({ sense: both, facts: facts(tightBudget()), now: NOW }).kind, 'policy')

  // …but once the policy offer has been waved off, the budget one must still arrive.
  // Filtering the pick *after* the ranking would have silenced both.
  const budgetOnly = welcomeHint({
    sense: both,
    facts: facts(tightBudget()),
    allowed: { policy: false, budget: true },
    now: NOW,
  })
  assert.equal(budgetOnly.kind, 'budget')

  assert.equal(welcomeHint({ sense: both, facts: facts(tightBudget()), allowed: { policy: false, budget: false }, now: NOW }), undefined)
})
