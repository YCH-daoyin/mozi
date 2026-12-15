/**
 * **换引擎不该改代码。**
 *
 * 这一组守的是"配置读得对、读坏也不哑"：
 * 引擎切换、音色分配、没配 key 时退回免费版——全是配置与一句话判断，
 * 但它们错了的后果很实在：要么她不出声，要么偷偷按字符收钱。
 */
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { voiceEngineOf, voiceIdFor } from '../lib/companion-tts.js'

/** 临时 HOME：配置文件在 `$HOME/.dsh/ui-copilot/voice-engine.json`。 */
const withHome = async (config) => {
  const home = await mkdtemp(join(tmpdir(), 'voice-home-'))
  const previous = process.env.HOME
  process.env.HOME = home
  delete process.env.DEEPSEEK_API_KEY
  if (config !== undefined) {
    const dir = join(home, '.dsh', 'ui-copilot')
    await mkdir(dir, { recursive: true })
    await writeFile(join(dir, 'voice-engine.json'), typeof config === 'string' ? config : JSON.stringify(config), 'utf8')
  }
  return {
    done: async () => {
      process.env.HOME = previous
      await rm(home, { recursive: true, force: true })
    },
  }
}

test('没配 key 就退回免费版——绝不因为缺凭据让她不出声', async () => {
  const home = await withHome({ engine: 'deepseek', voiceId: 'stella' })
  try {
    const config = await voiceEngineOf()
    assert.equal(config.engine, 'edge', '没有 key 还硬走收费接口，只会每句都失败')
  } finally {
    await home.done()
  }
})

test('配了 key 就走 deepseek；音色默认 stella，写 tide 也认', async () => {
  const home = await withHome({ engine: 'deepseek', apiKey: 'sk-test', voiceId: 'tide' })
  try {
    const config = await voiceEngineOf()
    assert.equal(config.engine, 'deepseek')
    assert.equal(config.voiceId, 'tide')
  } finally {
    await home.done()
  }
})

test('显式写 edge 就是 edge——哪怕配了 key（免费档要能一键回去）', async () => {
  const home = await withHome({ engine: 'edge', apiKey: 'sk-test' })
  try {
    assert.equal((await voiceEngineOf()).engine, 'edge')
  } finally {
    await home.done()
  }
})

test('配置文件坏了退回免费版，不抛', async () => {
  const home = await withHome('{这不是 json')
  try {
    assert.equal((await voiceEngineOf()).engine, 'edge')
  } finally {
    await home.done()
  }
})

test('男声名单默认有欧阳克；不在名单里的都用女声', async () => {
  const home = await withHome({ engine: 'deepseek', apiKey: 'sk-test' })
  try {
    const config = await voiceEngineOf()
    assert.deepEqual([...config.maleVoices], ['欧阳克'])
    assert.equal(voiceIdFor(config, '欧阳克'), 'tide')
    assert.equal(voiceIdFor(config, '李师师'), 'stella')
    assert.equal(voiceIdFor(config, '妲己'), 'stella')
  } finally {
    await home.done()
  }
})
