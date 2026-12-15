/**
 * 鲁班的**眼睛**（2026-12-15 21:08）：看日志、探针、带门禁的重启。
 * 之前她只有"读源码 + build/test"，看不见线上日志、不能对运行中的服务/外部接口做实测，
 * 所以 TTS 那种"代码看起来对、线上握手 401"的问题她抓不到。
 */
import { readFile } from 'node:fs/promises'
import { spawn } from 'node:child_process'
import { join } from 'node:path'

const LOG_PATH = process.env.DSH_HOST_LOG ?? '/tmp/host-live.log'

export interface ObserveDeps {
  readonly ttsUrl?: string
  readonly home?: string
}

async function tailLines(lines: number): Promise<string[]> {
  try {
    const raw = await readFile(LOG_PATH, 'utf8')
    return raw.split('\n').filter(l => l !== '').slice(-lines)
  } catch { return [] }
}

export function registerWorkshopObserveTools(
  ctx: { tools: { register(definition: unknown): () => void } },
  deps: ObserveDeps = {},
): void {
  ctx.tools.register({
    name: 'workshop_log',
    description: '里间眼睛：读宿主实时日志 /tmp/host-live.log 的末尾（只读）。可用 grep 关键词/正则过滤；默认最后 80 行、最多 200 行。查线上报错先看这里。',
    parameters: {
      grep: { type: 'string', description: '过滤关键词或正则（可空）' },
      lines: { type: 'number', description: '看最后多少行（默认 80，最多 200）' },
    },
    output: {
      schema: { type: 'object', additionalProperties: false, required: ['ok', 'lines'], properties: { ok: { type: 'boolean' }, lines: { type: 'array', items: { type: 'string' } } } },
      render: (_a: unknown, v: unknown) => [{ type: 'text', text: ((v as { lines?: string[] }).lines ?? []).join('\n').slice(-7000) || '（日志里没有匹配/读不到）' }],
    },
    async execute(args: unknown): Promise<unknown> {
      const input = (args ?? {}) as { grep?: string; lines?: number }
      const n = Math.max(1, Math.min(200, Number.isFinite(input.lines) ? Math.floor(input.lines as number) : 80))
      let rows = await tailLines(Math.max(n * 4, 200))
      const q = (input.grep ?? '').trim()
      if (q !== '') {
        let re: RegExp
        try { re = new RegExp(q) } catch { re = new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')) }
        rows = rows.filter(l => re.test(l))
      }
      return { ok: true, lines: rows.slice(-n) }
    },
  })

  ctx.tools.register({
    name: 'workshop_probe',
    description: '里间探针：对运行中的东西做实测（只读/低风险）。kind=log? no; kind=tts 试一次 DeepSeek 语音合成握手（返回帧数/完成码/错误）；kind=http 访问本机 3080 页面/接口（path 如 /copilot/health，自动用日志里的 token 登录）；kind=models 查 DeepSeek /models 状态。',
    parameters: {
      kind: { type: 'string', required: true, description: 'tts / http / models' },
      text: { type: 'string', description: 'kind=tts 时要说的话' },
      path: { type: 'string', description: 'kind=http 时的本机路径（如 /copilot/health）' },
    },
    output: {
      schema: { type: 'object', additionalProperties: false, required: ['ok'], properties: { ok: { type: 'boolean' }, detail: { type: 'string' } } },
      render: (_a: unknown, v: unknown) => [{ type: 'text', text: String((v as { detail?: string }).detail ?? JSON.stringify(v)).slice(0, 4000) }],
    },
    async execute(args: unknown): Promise<unknown> {
      const input = (args ?? {}) as { kind?: string; text?: string; path?: string }
      const home = deps.home ?? process.env.HOME ?? '/root'
      const enginePath = join(home, '.dsh', 'ui-copilot', 'voice-engine.json')
      let apiKey = ''
      try { apiKey = (JSON.parse(await readFile(enginePath, 'utf8')) as { apiKey?: string }).apiKey ?? '' } catch { /* 下面报 */ }
      if (input.kind === 'models') {
        if (apiKey === '') return { ok: false, detail: 'voice-engine.json 没读到 apiKey' }
        try {
          const r = await fetch('https://api.deepseek.com/models', { headers: { Authorization: `Bearer ${apiKey}` } })
          return { ok: r.status === 200, detail: `GET /models -> ${r.status} ${(await r.text()).slice(0, 300)}` }
        } catch (e) { return { ok: false, detail: `models probe failed: ${String((e as Error).message ?? e)}` } }
      }
      if (input.kind === 'tts') {
        if (apiKey === '') return { ok: false, detail: 'voice-engine.json 没读到 apiKey' }
        const text = (input.text ?? '你好').trim() || '你好'
        const url = deps.ttsUrl ?? 'wss://api.deepseek.com/v1/tools/tts?voice_id=stella&format=pcm'
        const started = Date.now()
        return await new Promise<unknown>((resolve) => {
          let frames = 0, bytes = 0, finish = ''
          let settled = false
          const done = (ok: boolean, detail: string): void => {
            if (settled) return
            settled = true
            clearTimeout(timer)
            try { socket.close() } catch { /* ignore */ }
            resolve({ ok, detail })
          }
          const timer = setTimeout(() => done(false, `tts 超时 ${Date.now() - started}ms frames=${frames} bytes=${bytes} finish=${finish}`), 12_000)
          const Ctor = WebSocket as unknown as new (u: string, o: { protocols?: string[]; headers?: Record<string, string> }) => WebSocket
          const socket = new Ctor(url, { protocols: ['tts'], headers: { Authorization: `Bearer ${apiKey}` } })
          socket.binaryType = 'arraybuffer'
          socket.onopen = () => {
            socket.send(JSON.stringify({ event: 'text', text }))
            socket.send(JSON.stringify({ event: 'finish_text' }))
          }
          socket.onmessage = (ev: MessageEvent) => {
            if (typeof ev.data === 'string') {
              try {
                const p = JSON.parse(ev.data) as { event?: string; code?: string; message?: string }
                if (p.event === 'finish') {
                  finish = p.code ?? 'unknown'
                  done(p.code === 'success' && frames > 0, `tts finish=${finish} frames=${frames} bytes=${bytes} ${Date.now() - started}ms ${p.message ?? ''}`)
                }
              } catch { /* ignore */ }
            } else {
              frames += 1
              bytes += (ev.data as ArrayBuffer).byteLength
            }
          }
          socket.onerror = () => done(false, `tts WebSocket 出错（握手失败/鉴权/网络） ${Date.now() - started}ms frames=${frames}`)
          socket.onclose = (ev: { code?: number }) => { if (!settled) done(false, `tts 关闭 code=${String(ev.code ?? '')} frames=${frames} finish=${finish}`) }
        })
      }
      if (input.kind === 'http') {
        const path = (input.path ?? '/copilot/health').trim()
        if (!path.startsWith('/')) return { ok: false, detail: 'path 要以 / 开头' }
        try {
          const log = await readFile(LOG_PATH, 'utf8').catch(() => '')
          const m = log.match(/token=([A-Za-z0-9_-]+)/g)
          const token = m === null ? '' : (m[m.length - 1] ?? '').replace(/^token=/, '')
          let cookie = ''
          if (token !== '') {
            const login = await fetch(`http://127.0.0.1:3080/?token=${token}`, { redirect: 'manual' })
            cookie = (login.headers.getSetCookie?.() ?? []).map(c => c.split(';')[0]).join('; ')
          }
          const r = await fetch(`http://127.0.0.1:3080${path}`, { headers: cookie === '' ? {} : { cookie } })
          const body = (await r.text()).replace(/\s+/g, ' ').slice(0, 800)
          return { ok: r.ok, detail: `GET ${path} -> ${r.status} ${body}` }
        } catch (e) { return { ok: false, detail: `http probe failed: ${String((e as Error).message ?? e)}` } }
      }
      return { ok: false, detail: 'kind 只能是 tts / http / models' }
    },
  })

  ctx.tools.register({
    name: 'workshop_restart',
    description: '里间带门禁的重启：先跑 npm run build，通过才安排 4 秒后重启宿主（systemctl --user restart mozi-host.service）。重启会让当前会话断一下，重发即可。build 不过会拒绝重启。',
    parameters: { reason: { type: 'string', description: '为什么重启（一句话，进审计日志）' } },
    output: {
      schema: { type: 'object', additionalProperties: false, required: ['ok', 'detail'], properties: { ok: { type: 'boolean' }, detail: { type: 'string' } } },
      render: (_a: unknown, v: unknown) => [{ type: 'text', text: String((v as { detail?: string }).detail ?? '') }],
    },
    async execute(args: unknown): Promise<unknown> {
      const input = (args ?? {}) as { reason?: string }
      const cwd = join(import.meta.dirname, '..')
      const env = { ...process.env, PATH: `${process.env.HOME ?? ''}/.nvm/versions/node/v24.24.0/bin:${process.env.PATH ?? ''}` }
      const build = await new Promise<{ code: number; out: string }>((resolve) => {
        const p = spawn('npm', ['run', 'build'], { cwd, env })
        let out = ''
        p.stdout.on('data', (d: Buffer) => { out += d.toString() })
        p.stderr.on('data', (d: Buffer) => { out += d.toString() })
        p.on('close', code => resolve({ code: code ?? -1, out }))
      })
      if (build.code !== 0) {
        return { ok: false, detail: `build 失败（exit ${build.code}），拒绝重启：\n${build.out.slice(-1200)}` }
      }
      const child = spawn('bash', ['-c', 'sleep 4; systemctl --user restart mozi-host.service'], { detached: true, stdio: 'ignore' })
      child.unref()
      return { ok: true, detail: `build 通过；已安排 4 秒后重启（原因：${(input.reason ?? '未写').slice(0, 80)}）。当前会话会断一下，重启后重发即可。` }
    },
  })
}
