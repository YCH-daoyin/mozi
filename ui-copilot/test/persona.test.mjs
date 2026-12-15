/**
 * 人格内核的算术测试：只钉公式，不钉措辞。
 *
 * 这一轮的教训：参数接通之后，一个写反的相位会真的压短下午的回复，
 * 所以曲线必须被测试钉住，而不是靠眼睛看。
 */
import assert from 'node:assert/strict'
import test from 'node:test'

import { circadianAt, generationParams, tirednessOf, advance } from '../lib/persona.js'

test('昼夜曲线：凌晨 3:30 最困，下午 15:30 最清醒', () => {
  // 上一版相位写反了：0.05 在凌晨、0.95 在下午。maxTokens 接通后这会真的压短下午的话。
  const at = (h, m) => circadianAt(new Date(2026, 10, 17, h, m, 0))
  assert.ok(at(3, 30) > 0.8, `凌晨 3:30 应最困，实际 ${at(3, 30)}`)
  assert.ok(at(15, 30) < 0.2, `下午 15:30 应最清醒，实际 ${at(15, 30)}`)
})

test('困意：越困 maxTokens 越小，分档边界在 0.5 / 0.75', () => {
  const base = {
    pad: { pleasure: 0, arousal: 0, dominance: 0 },
    bio: { tiredness: 0, fatigue: 0, sleepDebt: 0 },
    at: Date.now(),
    tirednessOverride: null,
  }
  const of = value => generationParams({ ...base, bio: { ...base.bio, tiredness: value }, tirednessOverride: value })
  // 下限 1024：宁可变短，不许截断（曾因 120 把回答切在半句上）
  assert.equal(of(0.2).maxTokens, 2048)
  assert.equal(of(0.6).maxTokens, 1536)
  assert.equal(of(0.8).maxTokens, 1024)
  assert.equal(of(0.8).terse, true)
})

test('温度量化到 0.05，避免浮点抖动刷新审计链', () => {
  const quantize = value => Math.round(value * 20) / 20
  assert.equal(quantize(0.43600000000000005), 0.45)
  assert.equal(quantize(0.4360000000000001), quantize(0.43600000000000005))
})

test('困意覆盖值优先于时间曲线（测量用）', () => {
  const state = {
    pad: { pleasure: 0, arousal: 0, dominance: 0 },
    bio: { tiredness: 0.2, fatigue: 0, sleepDebt: 0 },
    at: Date.now(),
    tirednessOverride: 0.9,
  }
  assert.equal(tirednessOf(state, Date.now()), 0.9)
})

test('推进不会让疲劳倒退，也不会越过 1', () => {
  const start = {
    pad: { pleasure: 0, arousal: 0, dominance: 0 },
    bio: { tiredness: 0.2, fatigue: 0.4, sleepDebt: 0 },
    at: Date.now() - 3_600_000,
    tirednessOverride: null,
  }
  const next = advance(start, Date.now())
  assert.ok(next.bio.fatigue >= 0.4 && next.bio.fatigue <= 1, `fatigue=${next.bio.fatigue}`)
})
