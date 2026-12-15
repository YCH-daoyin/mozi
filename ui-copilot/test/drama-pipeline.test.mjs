/**
 * 短剧流水线的测试。
 *
 * 分两层：
 * - **纯逻辑**（校验、阶段判定、打分）：不起进程，秒出
 * - **真文件**（demo 后端出片、拼接）：真跑 ffmpeg，慢一点，但验的是"真能出片"
 *
 * 为什么第二层必须有：假路径骗得过断言，骗不过 ffmpeg。
 * 拼接那一环炸过的人都知道，**"返回成功"和"文件能解"是两件事**。
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mkdtemp, writeFile, mkdir, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const { checkStory, lineSeconds, castFromStory, checkShots } = await import('../lib/drama.js')
const { audit, loadProject, scoreCandidate, shootAndSelect, WEIGHTS, runDemo } = await import('../lib/drama-pipeline.js')
const { demoBackend, probeSeconds } = await import('../lib/drama-backend.js')

/** 一份合规的故事。 */
const story = {
  title: '药铺',
  characters: [
    { id: 'aruo', name: '阿箬', appearance: '二十一岁上下，青布衫，指腹有药渍' },
    { id: 'patient', name: '病人', appearance: '四十上下，一直咳' },
  ],
  scenes: [
    {
      id: 's01',
      environment: '药铺，黄昏，灯下人少',
      emotion: '克制，两个人都等着对方先开口',
      characters: ['aruo', 'patient'],
      duration: 10,
      transition: '切',
      dialogue: [{ who: 'aruo', text: '风对着你。', at: 2 }],
    },
  ],
}

const cast = [
  { role: '阿箬', actor: '阿箬', note: '', look: '二十一岁上下，青布衫' },
  { role: '病人', actor: '某门客', note: '', look: '四十上下，一直咳' },
]

const shots = [
  {
    id: 's01-01', scene: 's01', cast: ['阿箬'], size: 'medium',
    motion: '固定', dur: 6, action: '她把药碾子放下，去掩窗',
  },
  {
    id: 's01-02', scene: 's01', cast: ['阿箬', '病人'], size: 'close',
    motion: '缓慢推近', dur: 4, action: '她回头看他一眼',
    line: { who: '阿箬', text: '风对着你。' },
  },
]

// ── 一、纯逻辑：台词时长 ──────────────────────────────

test('台词时长按 4.5 字/秒估，标点不算字', () => {
  /** "风对着你。" 五个字去掉句号 = 4 字，4/4.5 ≈ 0.89 秒。 */
  const seconds = lineSeconds('风对着你。')
  assert.ok(Math.abs(seconds - 4 / 4.5) < 0.01, `实际 ${seconds}`)
  assert.equal(lineSeconds(''), 0)
})

// ── 二、纯逻辑：故事校验 ──────────────────────────────

test('合规的故事，一条问题都没有', () => {
  assert.deepEqual(checkStory(story), [])
})

test('角色没写长什么样——美术画不出来', () => {
  const bad = { ...story, characters: [{ id: 'a', name: '甲', appearance: '  ' }, story.characters[1]] }
  const issues = checkStory(bad)
  assert.ok(issues.some(one => one.includes('没写长什么样')), issues.join('｜'))
})

test('场景里出现不在角色表里的人', () => {
  const bad = {
    ...story,
    scenes: [{ ...story.scenes[0], characters: ['aruo', 'ghost'] }],
  }
  const issues = checkStory(bad)
  assert.ok(issues.some(one => one.includes('「ghost」不在角色表里')), issues.join('｜'))
})

test('台词开口时这一场已经结束了', () => {
  const bad = {
    ...story,
    scenes: [{
      ...story.scenes[0],
      duration: 5,
      dialogue: [{ who: 'aruo', text: '风对着你。', at: 6 }],
    }],
  }
  const issues = checkStory(bad)
  assert.ok(issues.some(one => one.includes('已经结束')), issues.join('｜'))
})

test('台词说完超出这一场的长度', () => {
  const bad = {
    ...story,
    scenes: [{
      ...story.scenes[0],
      duration: 2,
      dialogue: [{ who: 'aruo', text: '这一句话很长很长很长很长很长很长很长', at: 1 }],
    }],
  }
  const issues = checkStory(bad)
  assert.ok(issues.some(one => one.includes('超过这一场')), issues.join('｜'))
})

test('同一个人的两句话撞在一起', () => {
  const bad = {
    ...story,
    scenes: [{
      ...story.scenes[0],
      duration: 10,
      dialogue: [
        { who: 'aruo', text: '风对着你。', at: 1 },
        { who: 'aruo', text: '把窗掩上。', at: 1.2 },
      ],
    }],
  }
  const issues = checkStory(bad)
  assert.ok(issues.some(one => one.includes('撞在一起')), issues.join('｜'))
})

test('两个人同时开口，不算撞——那是抢话，戏里常有', () => {
  const ok = {
    ...story,
    scenes: [{
      ...story.scenes[0],
      duration: 10,
      dialogue: [
        { who: 'aruo', text: '风对着你。', at: 1 },
        { who: 'patient', text: '不冷。', at: 1.2 },
      ],
    }],
  }
  assert.deepEqual(checkStory(ok), [])
})

test('从故事生成空演员表：每行都在，actor 留空', () => {
  const rows = castFromStory(story)
  assert.equal(rows.length, 2)
  assert.deepEqual(rows.map(row => row.role), ['阿箬', '病人'])
  assert.ok(rows.every(row => row.actor === ''))
  /** look 直接把外观带过来，制片不用再抄一遍。 */
  assert.equal(rows[0].look, '二十一岁上下，青布衫，指腹有药渍')
})

// ── 三、纯逻辑：阶段判定 ──────────────────────────────

/** 造一个能用 `loadProject` 读起来的项目目录。 */
async function makeProject(files = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'drama-'))
  const write = async (name, body) => {
    await writeFile(join(dir, name), typeof body === 'string' ? body : JSON.stringify(body, null, 2), 'utf8')
  }
  await write('brief.md', '拍一条三十秒的，两个人，一场戏。')
  if (files.story !== undefined) await write('story.json', files.story)
  if (files.cast !== undefined) await write('cast.json', files.cast)
  if (files.shots !== undefined) await write('shots.json', files.shots)
  if (files.assets !== undefined) {
    for (const rel of files.assets) {
      const abs = join(dir, 'assets', rel)
      await mkdir(join(abs, '..'), { recursive: true })
      await writeFile(abs, 'placeholder', 'utf8')
    }
  }
  return dir
}

test('只有 brief：卡在 plan，说清缺什么', async () => {
  const dir = await makeProject()
  const { stage, blocked } = audit(await loadProject(dir))
  assert.equal(stage, 'plan')
  assert.ok(blocked[0].includes('没有 story.json'), blocked.join('｜'))
})

test('故事不合格：还卡在 plan，把每条问题都列出来', async () => {
  const dir = await makeProject({ story: { title: '空', characters: [], scenes: [] } })
  const { stage, blocked } = audit(await loadProject(dir))
  assert.equal(stage, 'plan')
  assert.ok(blocked.some(one => one.includes('一个人都没有')), blocked.join('｜'))
})

test('一个演员都没选：卡在 cast', async () => {
  const dir = await makeProject({
    story,
    cast: [{ role: '阿箬', actor: '', note: '', look: '' }],
  })
  const { stage, blocked } = audit(await loadProject(dir))
  assert.equal(stage, 'cast')
  assert.ok(blocked.some(one => one.includes('一个演员都还没选')), blocked.join('｜'))
})

test('部分角色没演员：**能往下走**，但 warn 里点名——脸会飘，不是拍不了', async () => {
  /** 这条只验选角，把台词清掉，免得被 checkCoverage 拦住（那是另一条测试的事）。 */
  const silent = {
    ...story,
    scenes: [{ ...story.scenes[0], dialogue: [] }],
  }
  const dir = await makeProject({
    story: silent,
    cast,
    shots: [shots[0]],
    assets: ['characters/阿箬/front.png'],
  })
  /** 把病人清空，验证"部分空"不拦。 */
  await writeFile(
    join(dir, 'cast.json'),
    JSON.stringify([cast[0], { role: '病人', actor: '', note: '只拍背影', look: '四十上下' }], null, 2),
    'utf8',
  )
  const { stage, blocked, warn } = audit(await loadProject(dir))
  assert.equal(stage, 'shoot', `blocked：${blocked.join('｜')}`)
  /** 病人没进 shots[0]，所以这一版连 warn 都不该有——没拍到就不关他事。 */
  assert.deepEqual(warn, [])

  /** 换成拍到他：这时才该 warn。 */
  const withPatient = { ...shots[1] }
  await writeFile(join(dir, 'shots.json'), JSON.stringify([shots[0], withPatient], null, 2), 'utf8')
  const again = audit(await loadProject(dir))
  assert.ok(again.warn.some(one => one.includes('「病人」还没人演')), again.warn.join('｜'))
  assert.equal(again.stage, 'shoot')
})

test('选完角没分镜：卡在 board', async () => {
  const dir = await makeProject({ story, cast })
  const { stage } = audit(await loadProject(dir))
  assert.equal(stage, 'board')
})

test('镜头表有错：卡在 board，错误来自 checkShots', async () => {
  const dir = await makeProject({
    story,
    cast,
    shots: [{ ...shots[0], dur: 9 }],
  })
  const { stage, blocked } = audit(await loadProject(dir))
  assert.equal(stage, 'board')
  assert.ok(blocked.some(one => one.includes('太长')), blocked.join('｜'))
})

test('镜头表对了但没定妆图：卡在 art，缺的资产点名到文件', async () => {
  const dir = await makeProject({ story, cast, shots })
  const { stage, blocked } = audit(await loadProject(dir))
  assert.equal(stage, 'art')
  assert.ok(blocked.some(one => one.includes('characters/阿箬/front.png')), blocked.join('｜'))
})

test('定妆图齐了：进到 shoot，等候选', async () => {
  const dir = await makeProject({
    story, cast, shots,
    assets: ['characters/阿箬/front.png', 'characters/病人/front.png'],
  })
  const { stage, blocked } = audit(await loadProject(dir))
  assert.equal(stage, 'shoot')
  assert.ok(blocked.every(one => one.includes('还没出候选')), blocked.join('｜'))
})

// ── 四、纯逻辑：打分 ──────────────────────────────────

test('没有首帧图，identity 直接判死——没脸可比', async () => {
  const backend = { id: 'x', image: async () => {}, video: async () => {}, speak: async () => {}, score: async () => 0.9 }
  const scored = await scoreCandidate(backend, {
    shot: shots[0], cand: '/nonexistent.mp4', measured: 6,
  })
  assert.equal(scored.scores.identity, 0.2)
  /** 四维权重加起来必须是 1，否则总分不可比。 */
  const sum = Object.values(WEIGHTS).reduce((a, b) => a + b, 0)
  assert.ok(Math.abs(sum - 1) < 1e-9, `权重和 ${sum}`)
})

test('时长差半秒以内不扣分，差得多按比例扣', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'drama-'))
  const frame = join(dir, 'f.png')
  await writeFile(frame, 'x', 'utf8')
  const backend = { id: 'x', image: async () => {}, video: async () => {}, speak: async () => {}, score: async () => 0.9 }
  const exact = await scoreCandidate(backend, { shot: shots[0], firstFrame: frame, cand: 'x', measured: 6 })
  const off = await scoreCandidate(backend, { shot: shots[0], firstFrame: frame, cand: 'x', measured: 9 })
  assert.equal(exact.scores.temporal, 1)
  assert.ok(off.scores.temporal < 0.7, `实际 ${off.scores.temporal}`)
})

test('台词放不下这一镜，音画分被扣', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'drama-'))
  const frame = join(dir, 'f.png')
  await writeFile(frame, 'x', 'utf8')
  const backend = { id: 'x', image: async () => {}, video: async () => {}, speak: async () => {}, score: async () => 0.9 }
  /** 30 个字要塞进 1 秒——4.5 字/秒，根本说不完。 */
  const tight = { ...shots[0], dur: 1, line: { who: '阿箬', text: '这一句话特别特别长一直说不完根本说不完真的' } }
  const scored = await scoreCandidate(backend, { shot: tight, firstFrame: frame, cand: 'x', measured: 1 })
  assert.ok(scored.scores.audiovisual < 0.9, `实际 ${scored.scores.audiovisual}`)
})

test('定妆图不存在：**不炸**，走纯文生视频，identity 判低', async () => {
  const silent = { ...story, scenes: [{ ...story.scenes[0], dialogue: [] }] }
  const dir = await makeProject({ story: silent, cast, shots: [shots[0]] })
  const files = await loadProject(dir)
  /**
   * 回调故意交一个不存在的路径——模拟"病人没演员、没定妆图"。
   * 旧实现在这里会让 ffmpeg 报 `Error opening input` 然后整条链死掉。
   */
  const ghost = join(dir, 'assets', 'characters', '病人', 'front.png')
  const after = await shootAndSelect(files, demoBackend(), () => ghost, 1)
  assert.equal(after.shots['s01-01']?.cands.length, 1)
  assert.ok(after.shots['s01-01'].scores.identity < 0.5, `实际 ${after.shots['s01-01'].scores.identity}`)
})

// ── 五、真文件：demo 后端 ────────────────────────────

test('demo 出的图是真的 png，不是空文件', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'drama-'))
  const out = join(dir, 'a.png')
  await demoBackend().image({ prompt: '药铺黄昏', out })
  const info = await stat(out)
  assert.ok(info.size > 500, `${info.size} 字节，太小`)
})

test('demo 出的视频长度跟要的一致（误差 0.2 秒内）', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'drama-'))
  const out = join(dir, 'a.mp4')
  await demoBackend().video({ prompt: '推门', seconds: 2, out })
  const seconds = await probeSeconds(out)
  assert.ok(Math.abs(seconds - 2) < 0.2, `实际 ${seconds}`)
})

test('同一个 prompt 两次出同一个颜色（这样测试才稳）', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'drama-'))
  const a = join(dir, 'a.png')
  const b = join(dir, 'b.png')
  const backend = demoBackend()
  await backend.image({ prompt: '同样的字', out: a })
  await backend.image({ prompt: '同样的字', out: b })
  const { readFile } = await import('node:fs/promises')
  assert.deepEqual(await readFile(a), await readFile(b))
})

// ── 六、真文件：全链路 ───────────────────────────────

test('全链路：从镜头表一路出到 final.mp4，时长对得上', async () => {
  const dir = await makeProject({
    story, cast, shots,
    assets: ['characters/阿箬/front.png', 'characters/病人/front.png'],
  })
  /** 先把定妆图换成真 png（美术那一步的产物）。 */
  const backend = demoBackend()
  for (const role of ['阿箬', '病人']) {
    await backend.image({ prompt: role, out: join(dir, 'assets', 'characters', role, 'front.png') })
  }
  const files = await loadProject(dir)
  assert.equal(audit(files).stage, 'shoot')

  const { final, seconds } = await runDemo(dir)
  const info = await stat(final)
  assert.ok(info.size > 1000, `${info.size} 字节，太小`)
  /** 两镜 6 + 4 = 10 秒。 */
  assert.ok(Math.abs(seconds - 10) < 0.6, `成片 ${seconds} 秒`)

  /** 账本要落到 run.json，而且要记下每镜挑的是哪个。 */
  const after = await loadProject(dir)
  assert.equal(after.run.stage, 'compose')
  assert.equal(after.run.shots['s01-01']?.cands.length, 3)
  assert.ok(after.run.shots['s01-02']?.picked.startsWith('picked/'))
  assert.equal(audit(after).stage, 'compose')
})

// ── 七、串行传观测（照 DramaAgent 的做法）────────────────

test('demo 的观测摘要**明说没看画面**，不编造', async () => {
  const dir = await makeProject({ story, cast, shots: [shots[0]] })
  const files = await loadProject(dir)
  const after = await shootAndSelect(files, demoBackend(), () => undefined, 1)
  const saw = after.shots['s01-01']?.saw ?? ''
  /**
   * 这一条是**诚实性测试**。
   * demo 出的是纯色块，它没有真的"看"过画面。
   * 如果摘要里写"画面中她侧身站着"，那就是编的——下一镜会照着假的东西接。
   */
  assert.ok(saw.includes('没有真看画面'), `实际：${saw}`)
})

test('上一镜拍成什么样，会进下一镜的提示词', async () => {
  const dir = await makeProject({ story, cast, shots })
  const files = await loadProject(dir)
  /** 记下每次视频生成的 prompt。 */
  const prompts = []
  const spy = {
    id: 'spy',
    image: async () => {},
    speak: async () => {},
    score: async () => 0.9,
    video: async spec => {
      prompts.push(spec.prompt)
      await demoBackend().video(spec)
    },
  }
  await shootAndSelect(files, spy, () => undefined, 1)
  /** 两镜各 1 个候选 = 2 次调用。 */
  assert.equal(prompts.length, 2)
  assert.ok(!prompts[0].includes('上一镜拍成'), '第一镜不该有前情')
  assert.ok(prompts[1].includes('上一镜拍成'), `第二镜缺前情：${prompts[1]}`)
})

test('每出一镜就记一次进度，百分比只增不减', async () => {
  const dir = await makeProject({ story, cast, shots })
  const files = await loadProject(dir)
  const seen = []
  const { readFile } = await import('node:fs/promises')
  const spy = {
    id: 'spy',
    image: async () => {},
    speak: async () => {},
    score: async () => 0.9,
    video: async spec => {
      await demoBackend().video(spec)
      /** 每出一镜读一次账本，看进度有没有真的落盘。 */
      try {
        const run = JSON.parse(await readFile(join(dir, 'run.json'), 'utf8'))
        seen.push(run.progress ?? 0)
      } catch { seen.push(-1) }
    },
  }
  await shootAndSelect(files, spy, () => undefined, 1)
  assert.equal(seen.length, 2)
  assert.ok(seen.every(v => v >= 50), `进度不该低于开镜的 50：${seen}`)
  assert.ok(seen[1] >= seen[0], `进度不该倒退：${seen}`)
})

// ── 八、不拍脸的镜头（制片 19:40 发现的）──────────────

test('不拍脸的镜头，identity 不参与打分，权重摊给别的维', async () => {
  const backend = { id: 'x', image: async () => {}, video: async () => {}, speak: async () => {}, score: async () => 0.9 }
  /** 同一镜，一次声明 face=false，一次不声明。 */
  const blind = { ...shots[0], face: false }
  const seen = await scoreCandidate(backend, { shot: blind, cand: 'x', measured: 6 })
  const normal = await scoreCandidate(backend, { shot: shots[0], cand: 'x', measured: 6 })

  /**
   * 关键：**这不是"identity 记 0"，是"这一维不算"。**
   * 记 0 等于说"这一镜拍砸了"，可它没砸，它只是不拍脸——
   * 分镜里明写「脸在画外」，拿脸去比就永远过不了线。
   */
  assert.equal(seen.scores.identity, 1)
  assert.ok(seen.total > normal.total, `不拍脸应该更高：${seen.total} vs ${normal.total}`)
  /** 摊权重之后上限仍是 1.0，不是 0.65。 */
  const perfect = await scoreCandidate(
    { ...backend, score: async () => 1 },
    { shot: { ...blind, face: false }, cand: 'x', measured: 6 },
  )
  assert.ok(perfect.total > 0.95, `上限应该还是 1.0：${perfect.total}`)
})

test('不拍脸的镜头在三元结构里也一样摊得开', async () => {
  const backend = { id: 'x', image: async () => {}, video: async () => {}, speak: async () => {}, score: async () => 0.85 }
  const blind = { ...shots[1], face: false }
  const scored = await scoreCandidate(backend, { shot: blind, cand: 'x', measured: 4 })
  assert.ok(scored.total >= 0.8, `该过线：${scored.total}`)
})

// ── 九、"没测到" 与 "做砸了" 不是一回事 ──────────────

test('打分器返回负数=没测到，不拉低总分；返回 0=做砸了，按 0 算', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'drama-'))
  const frame = join(dir, 'f.png')
  await writeFile(frame, 'x', 'utf8')

  /** 只让 semantic 失败（-1），其余正常。 */
  const partial = {
    id: 'partial', image: async () => {}, video: async () => {}, speak: async () => {},
    score: async spec => spec.kind === 'semantic' ? -1 : 0.9,
  }
  const ok = await scoreCandidate(partial, { shot: shots[0], firstFrame: frame, cand: 'x', measured: 6 })
  /**
   * semantic 没测到，剩下三维全 0.9 左右——总分应该还是 0.9 上下，
   * **不能被那个 -1 拉到 0.6 以下。** 那是把"不知道"当成了"很差"。
   */
  assert.ok(ok.total > 0.85, `没测到不该拉低：${ok.total}`)

  /**
   * **不测"四维全没测到"**：那件事其实不可能发生。
   *
   * 因为四维里只有 `semantic` 会去问后端，另外三维是代码算的
   * （identity 看首帧在不在、temporal 量时长、audiovisual 算台词放不放得下）。
   * 代码里那个 `active.length === 0 → -1` 分支是**防御**，留给将来
   * identity 也走 VLM 的那天，现在触发不到。
   *
   * 硬造一个出来测，测到的是假场景。
   */

  /** 语义真是 0（画面废了）：按 0 算，该低就低。 */
  const bad = { ...partial, score: async spec => spec.kind === 'semantic' ? 0 : 0.9 }
  const low = await scoreCandidate(bad, { shot: shots[0], firstFrame: frame, cand: 'x', measured: 6 })
  assert.ok(low.total < 0.75, `真砸了就该低：${low.total}`)
})
