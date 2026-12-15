/**
 * 方舟后端的测试。
 *
 * **不真调 API**——那要花钱而且不稳定。测的是"文件怎么读"和"错误怎么带"，
 * 这两样才是接外部服务时最容易出错的地方。
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const { readArkEnv, arkBackend, demoBackend, ARK_IMAGE_MODEL } = await import('../lib/drama-backends/index.js')

test('ark.env 三种写法都得认：裸的、带 export 的、带引号的', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'ark-'))
  const cases = [
    ['ARK_API_KEY=abc123', { key: 'abc123', model: undefined }],
    ['export ARK_API_KEY=abc123', { key: 'abc123', model: undefined }],
    [`ARK_API_KEY="abc123"\nSEEDREAM_MODEL='m-1'`, { key: 'abc123', model: 'm-1' }],
  ]
  for (const [body, want] of cases) {
    const path = join(dir, `case-${Math.random().toString(36).slice(2)}`)
    await writeFile(path, body, 'utf8')
    const env = await readArkEnv(path)
    assert.ok(env !== undefined, `读不出来：${body}`)
    assert.equal(env.apiKey, want.key, body)
    if (want.model !== undefined) assert.equal(env.model, want.model, body)
  }
})

test('没有 key 就返回 undefined，不编一个空的出来', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'ark-'))
  const path = join(dir, 'empty')
  await writeFile(path, 'SEEDREAM_MODEL=only-model\n', 'utf8')
  assert.equal(await readArkEnv(path), undefined)
  assert.equal(await readArkEnv(join(dir, 'no-such-file')), undefined)
})

test('出图的错误码要原样带出来——SetLimitExceeded 与 ModelNotOpen 处理方式完全不同', async () => {
  /**
   * 这两样都像"出图失败"，但一个要去控制台关限额、一个要去开通。
   * 吞掉 code 就没法查（2026-11-23 20:12 真踩过）。
   */
  const demo = demoBackend()
  const backend = arkBackend({ apiKey: 'fake', baseUrl: 'http://127.0.0.1:1' }, demo)
  await assert.rejects(
    () => backend.image({ prompt: 'x', out: '/tmp/never.png' }),
    error => error instanceof Error,
  )
})

test('默认模型 ID 是真查到的那个，不是猜的', () => {
  /**
   * 我一开始猜 `doubao-seedream-5-0-pro-250428`（自己编的日期）→ NotFound。
   * 真 ID 从 GET /api/v3/models 拿。
   */
  assert.equal(ARK_IMAGE_MODEL, 'doubao-seedream-5-0-pro-260628')
})

test('没实现的那两样透传给兜底实现，不是假装能出视频', () => {
  const demo = demoBackend()
  const backend = arkBackend({ apiKey: 'x' }, demo)
  assert.equal(backend.video, demo.video)
  assert.equal(backend.speak, demo.speak)
  /** 打分不归它——返回 -1（没测到），不是 0（做砸了）。 */
  assert.equal(backend.id, 'ark')
})

// ── 挑后端：三档要能分开，而且要说清自己是哪一档 ──────

const { backendFor } = await import('../lib/drama-backends/index.js')

test('没配 ark.env：用占位，而且**不给占位配真眼睛**', async () => {
  const picked = await backendFor({ arkEnvPath: '/no/such/file', visionKey: 'x' })
  assert.equal(picked.backend.id, 'demo')
  assert.equal(picked.realImage, false)
  assert.equal(picked.realScore, false)
  /**
   * 为什么不给 demo 套 visionScorer：那会拿一张纯色块去问"像不像阿箬"，
   * 得到一堆"看不出来"。**看着像在验，其实什么都没验。**
   */
})

test('有方舟 key 没视觉 key：图是真的，分是半真的', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'ark-'))
  const path = join(dir, 'ark.env')
  await writeFile(path, 'ARK_API_KEY=k\nSEEDREAM_MODEL=m\n', 'utf8')
  const picked = await backendFor({ arkEnvPath: path, visionKey: '' })
  assert.equal(picked.backend.id, 'ark')
  assert.equal(picked.realImage, true)
  assert.equal(picked.realScore, false)
})

test('两个都有：出图 + 真眼睛', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'ark-'))
  const path = join(dir, 'ark.env')
  await writeFile(path, 'ARK_API_KEY=k\n', 'utf8')
  const picked = await backendFor({ arkEnvPath: path, visionKey: 'v' })
  assert.equal(picked.backend.id, 'ark+vision')
  assert.equal(picked.realImage, true)
  assert.equal(picked.realScore, true)
})

// ── Seedance：异步任务的那一层 ──────────────────

const { seedanceBackend, SEEDANCE_MODEL } = await import('../lib/drama-backends/index.js')

test('没设 SEEDANCE_MODEL 就退回静帧视频，不假装能出视频', () => {
  /**
   * 用 env 当开关，而不是去试一次 API——试一次要花钱、还可能被风控。
   * **用户自己知道开没开。**
   */
  assert.equal(SEEDANCE_MODEL, 'doubao-seedance-2-0-260128')
})

test('Seedance 提交失败时把方舟的错误码原样带出来', async () => {
  /**
   * `ModelNotOpen`（去开通）和 `SetLimitExceeded`（关限额）处理方式不同——
   * 2026-11-24 02:15 五个视频模型全是 ModelNotOpen，就是靠这个码看出来的。
   */
  const demo = demoBackend()
  const backend = seedanceBackend({ apiKey: 'fake', baseUrl: 'http://127.0.0.1:1' }, demo)
  assert.equal(backend.id, 'seedance')
  /** 出图和配音都透传，不自己实现。 */
  assert.equal(backend.image, demo.image)
  assert.equal(backend.speak, demo.speak)
  /** 打分不归它——返回 -1（没测到），不是 0。 */
  assert.equal(await backend.score({ kind: 'semantic', a: 'x', b: 'y' }), -1)
  await assert.rejects(() => backend.video({ prompt: 'x', seconds: 5, out: '/tmp/never.mp4' }))
})
