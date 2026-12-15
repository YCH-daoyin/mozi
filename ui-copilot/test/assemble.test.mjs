import assert from 'node:assert/strict'
import { test } from 'node:test'

import { armorOf, assembleExpert, personaSection } from '../lib/index.js'

/**
 * The factory's armour, and the order it is put on.
 *
 * The important test here is the negative one: an expert with no rbac role must not be
 * assembled at all. Everything else (persona in the agent's own scope, tool whitelist)
 * is a consequence of that decision.
 */

const FACTS = { rbacRole: 'finance-audit', budgetMounted: true, auditMounted: true }
const SPEC = { name: '财务审计', persona: '你是一名审计员。先看证据，再说结论。', tools: ['read', 'grep'], roleId: 'finance-audit' }

const fakeHarness = () => {
  const calls = { agents: 0, sections: [], restricted: [], sessionIds: [], guards: [] }
  return {
    calls,
    agents: {
      async create({ sessionId, meta, setup }) {
        calls.meta = meta
        calls.setupUsed = typeof setup === 'function'
        calls.agents += 1
        calls.sessionIds.push(sessionId)
        assert.match(sessionId, /^session-mozhi-/)
        const scope = {
          systemPrompt: {
            section(section) { calls.sections.push(section); return () => {} },
            getSectionOrder(name) {
              // 现在两处都要：身份段用 HARNESS_IDENTITY，人设段用 DEPLOYMENT_PERSONA_SUFFIX
              if (name === 'HARNESS_IDENTITY') return -1000
              assert.equal(name, 'DEPLOYMENT_PERSONA_SUFFIX')
              return 900
            },
          },
          tools: {
            restrict(filter) { calls.restricted.push(filter); return () => {} },
            guard(guard) { calls.guards.push(guard); return () => {} },
            definitions() { return [{ name: 'read' }, { name: 'grep' }] },
            // 假 scope：不分层，读什么都是同一张表。
            checkGuards(exec) {
              for (const guard of calls.guards) {
                const reason = guard(exec)
                if (reason !== undefined) return reason
              }
              return undefined
            },
          },
        }
        // 宿主的顺序：agentCtx 造好 → 跑 setup → 才把句柄交回来
        if (typeof setup === 'function') setup(scope, { id: sessionId })
        return {
          agent: {
            id: sessionId,
            followup() {},
            async whenIdle() {},
            ctx: { inject(_deps, apply) { apply(scope); return {} } },
          },
        }
      },
    },
  }
}

test('the armour panel reports what is true, never a guess', () => {
  const full = armorOf(FACTS)
  assert.deepEqual(full.map(line => [line.id, line.ok]), [['rbac', true], ['budget', true], ['audit', true]])
  assert.equal(full[0].detail, 'finance-audit', 'the role id is the evidence, not a word')

  const bare = armorOf({ rbacRole: null, budgetMounted: false, auditMounted: false })
  assert.deepEqual(bare.map(line => line.ok), [false, false, false])
  assert.deepEqual(bare.map(line => line.detail), ['no-role', 'absent', 'absent'])
})

test('an expert with no role is not assembled — a rule, not a warning', async () => {
  const harness = fakeHarness()
  await assert.rejects(
    () => assembleExpert(harness, SPEC, { rbacRole: null, budgetMounted: true, auditMounted: true }),
    /cannot assemble an expert without an rbac role/,
  )
  assert.equal(harness.calls.agents, 0, 'nothing was created before the refusal')
})

test('assembly puts the persona in the agent\'s own scope and whitelists its tools', async () => {
  const harness = fakeHarness()
  const result = await assembleExpert(harness, SPEC, FACTS)

  assert.match(result.sessionId, /^session-mozhi-/)
  assert.equal(harness.calls.agents, 1, 'the factory creates the session; we do not')

  /**
   * 三段：自己的身份段 + 专家人设 + 人格状态。
   *
   * 2026-12-03 起不再去遮蔽 `harness:identity`（同名重复注册会抛、resume 后抢不回位置），
   * 改用本插件自己的名字 `mozhi:identity:…` / `mozhi:persona:…`，各排在宿主那两段
   * 后面半格——不覆盖，只把话补在最后。段的数量不变（仍是 3）。
   */
  assert.equal(harness.calls.sections.length, 3)
  const identity = harness.calls.sections.find(section => section.name === 'mozhi:identity:财务审计')
  assert.ok(identity, '必须有自己的一段身份，否则 agent 会说自己是被 Harness 驱动的编码代理')
  assert.match(identity.text, /你是「财务审计」/)
  const personaSection = harness.calls.sections.find(section => section.name === 'mozhi:persona:财务审计')
  /**
   * 人设段 = 他这个人 + **他的手**。
   *
   * 出厂的人也必须知道自己手里只有哪几样：嘴比手大的人，第一次交付就会失信。
   * 所以断言不再等于原人设，而是"以人设开头，且带上白名单的可读说法"。
   */
  assert.ok(personaSection.text.startsWith(SPEC.persona), '人设本身必须在最前面')
  assert.match(personaSection.text, /你的手：/, '必须带上他的手')
  assert.match(personaSection.text, /读文件/, '白名单要翻成人话')
  const bioSection = harness.calls.sections.find(section => section.name === 'persona:bio')
  assert.ok(bioSection, '人格状态段必须挂上')
  assert.equal(typeof bioSection.text, 'function', '状态段必须是函数，不能写死')
  assert.match(bioSection.text(), /## 生理状态/)
  assert.equal(personaSection.order, 900.5, 'placed by the host (+ half a slot after its persona spot), not by a magic number')

  /**
   * 授予的形态变了，断言跟着变**但断言的是同一个意图**：她拿不到岗位工具，别的照给。
   *
   * 2026-11-22 起 `grantTools` 从 `restrict({ allow })` 改成 `restrict({ deny })`：
   * 白名单连内置工具（read/bash/web_fetch）一起裁，resume 路径补不回来——
   * "重启后她只剩两只手"踩了三次。现在只裁插件那一拨。
   * 所以这条不再对着 `allow: ['read','grep']` 比字面，而是守住两件事：
   *   ① 岗位工具（开会话、派活、转交）一定在 deny 里；
   *   ② 内置工具不出现在 deny 里（它不该被这次授予碰到）。
   */
  const restricted = harness.calls.restricted[0]
  assert.ok(restricted.deny !== undefined, '必须是 deny 形态，不是 allow 白名单')
  assert.ok(restricted.deny.includes('team_task_create'), '岗位工具必须被禁：她没有开会的嘴')
  assert.ok(!restricted.deny.includes('read'), '内置工具不进 deny，否则重启后她的手会消失')
  assert.deepEqual(result.armor.map(line => line.ok), [true, true, true])
})

test('the section name is namespaced so two experts can coexist', () => {
  const a = personaSection({ ...SPEC, name: '甲' }, 900)
  const b = personaSection({ ...SPEC, name: '乙' }, 900)
  assert.notEqual(a.name, b.name)
  assert.match(a.name, /^factory:expert:/)
})

test('an expert with no tools is not given a whitelist of nothing', async () => {
  const harness = fakeHarness()
  await assembleExpert(harness, { ...SPEC, tools: [] }, FACTS)
  assert.deepEqual(harness.calls.restricted, [], 'empty means "not restricted here", and that is logged as such')
})
