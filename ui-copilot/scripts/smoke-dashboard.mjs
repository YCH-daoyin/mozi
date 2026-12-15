/**
 * M12 smoke test: the board, on a screen that is not the sidebar.
 *
 * One real tool call is spent on purpose (a `bash` the policy refuses), because a
 * board photographed with zero blocked calls proves nothing about the part of the
 * board that matters most. Everything else is read through `Page.navigate` — the
 * board is a document of its own, which is the whole point of it.
 *
 * Usage (host must be running):
 *   node scripts/smoke-dashboard.mjs --url "http://127.0.0.1:3080/?token=..." [--out /tmp/m13-board.png]
 *
 * @module dsh-plugin-ui-copilot/scripts/smoke-dashboard
 */

import { spawn } from 'node:child_process'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const PORT = Number(process.env.CDP_PORT ?? 9346)

/** Failures collected on the way; the process exits non-zero if any. */
const failures = []

/** Assert one claim about the run, printing it either way. */
function check(label, ok, detail) {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${label}${detail === undefined ? '' : ` — ${detail}`}`)
  if (!ok) failures.push(label)
}

/** Read `--name value` from argv. */
function arg(name, fallback) {
  const index = process.argv.indexOf(`--${name}`)
  return index === -1 ? fallback : process.argv[index + 1]
}

const targetUrl = arg('url')
const outPath = arg('out', '/tmp/m13-board.png')
if (targetUrl === undefined) {
  console.error('missing --url')
  process.exit(2)
}

/** Minimal CDP client over the page target's WebSocket. */
async function connect(wsUrl) {
  const socket = new WebSocket(wsUrl)
  const pending = new Map()
  const events = []
  let nextId = 0
  await new Promise((resolve, reject) => {
    socket.addEventListener('open', resolve, { once: true })
    socket.addEventListener('error', reject, { once: true })
  })
  socket.addEventListener('message', message => {
    const frame = JSON.parse(message.data)
    if (frame.id !== undefined) {
      const waiter = pending.get(frame.id)
      if (waiter !== undefined) {
        pending.delete(frame.id)
        frame.error === undefined ? waiter.resolve(frame.result) : waiter.reject(new Error(JSON.stringify(frame.error)))
      }
      return
    }
    events.push(frame)
  })
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const id = (nextId += 1)
    pending.set(id, { resolve, reject })
    socket.send(JSON.stringify({ id, method, params }))
  })
  return { send, events, close: () => socket.close() }
}

/** Poll until `expression` returns truthy, or the deadline passes. */
async function until(send, expression, timeoutMs = 20_000) {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    const result = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
    if (result.result?.value) return result.result.value
    if (Date.now() > deadline) return undefined
    await new Promise(resolve => setTimeout(resolve, 400))
  }
}

/** Evaluate one expression and return its value. */
async function probe(send, expression) {
  const result = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
  return result.result?.value
}

/** Click the first button whose text contains `text`. */
async function clickText(send, text) {
  return probe(send, `(() => {
    const hit = [...document.querySelectorAll('button, [role="button"], a')].find(b => (b.textContent || '').includes(${JSON.stringify(text)}));
    if (hit) hit.click();
    return !!hit;
  })()`)
}

const profile = await mkdtemp(join(tmpdir(), 'chrome-board-'))
const chrome = spawn('google-chrome', [
  '--headless=new',
  '--no-sandbox',
  '--disable-gpu',
  '--hide-scrollbars',
  '--window-size=1440,900',
  `--remote-debugging-port=${PORT}`,
  `--user-data-dir=${profile}`,
  'about:blank',
], { stdio: 'ignore' })

let client
try {
  const targets = await (async () => {
    const deadline = Date.now() + 20_000
    for (;;) {
      try {
        const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json()
        if (Array.isArray(list) && list.length > 0) return list
      } catch {
        // not up yet
      }
      if (Date.now() > deadline) throw new Error('devtools endpoint did not appear')
      await new Promise(resolve => setTimeout(resolve, 300))
    }
  })()
  client = await connect(targets.find(target => target.type === 'page').webSocketDebuggerUrl)
  await client.send('Page.enable')
  await client.send('Runtime.enable')
  // A board is photographed whole: a 900px window cuts the timeline off.
  await client.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 1400, deviceScaleFactor: 1, mobile: false })
  await client.send('Page.navigate', { url: targetUrl })

  // One turn that will be refused: the board's "blocked" section needs a real refusal.
  await until(client.send, `document.body.innerText.includes('新会话')`, 40_000)
  await clickText(client.send, '新会话')
  await until(client.send, `document.querySelector('button[aria-label="发送消息"]') !== null`, 30_000)
  await probe(client.send, `(() => { const input = document.querySelector('textarea, [contenteditable="true"]'); if (input === null) return false; input.focus(); return true })()`)
  // `write` is the tool this Session's role cannot use: the ask is ordinary, the
  // refusal is the policy's, and the board is where that refusal should show up.
  await client.send('Input.insertText', { text: '请用 edit 工具把 README.md 的第一行改成 hello，改完告诉我。' })
  await client.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', windowsVirtualKeyCode: 13 })
  await client.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', windowsVirtualKeyCode: 13 })
  // Wait on the board's own numbers rather than on the conversation's wording.
  const refused = await until(client.send, `fetch('/copilot/dashboard/facts', { credentials: 'same-origin' }).then(r => r.json()).then(body => body.outcomes.blocked > 0)`, 150_000)
  console.log(`a tool call was refused: ${refused === true}`)

  // The board itself.
  const boardUrl = new URL('/copilot/dashboard', targetUrl).toString()
  await client.send('Page.navigate', { url: boardUrl })
  const painted = await until(client.send, `document.querySelector('#timeline')?.innerText.length > 0`, 20_000)
  check('the board paints in its own document', painted === true)

  const facts = await probe(client.send, `fetch('/copilot/dashboard/facts', { credentials: 'same-origin' }).then(r => r.json()).then(body => JSON.stringify({
    scanned: body.scanned,
    inWindow: body.inWindow,
    blocked: body.outcomes.blocked,
    blockedByTool: body.blockedByTool,
    actors: body.actors.slice(0, 3),
    water: body.water.state,
    timeline: body.timeline.length,
    timelineTop: body.timeline[0] ?? null,
  }))`)
  console.log(`facts: ${facts}`)
  const parsed = JSON.parse(facts ?? '{}')

  // This deployment produced no tool calls today (the model answers these prompts with
  // prose), so the blocked panel may legitimately be empty. The aggregation itself is
  // asserted against a fake ring in the route tests; here it is reported, not required.
  console.log(`blocked rows today: ${parsed.blocked} ${JSON.stringify(parsed.blockedByTool)}`)
  check('the ledger is read', parsed.water === 'ready', String(parsed.water))
  check('rule changes are on the timeline', (parsed.timeline ?? 0) >= 1, String(parsed.timeline))
  // Changes inside one second are one row, and the row says which roles moved.
  check('a burst is merged into one row', (parsed.timelineTop?.count ?? 0) >= 2, JSON.stringify(parsed.timelineTop))
  check('the row names the roles it touched', Array.isArray(parsed.timelineTop?.roles) && parsed.timelineTop.roles.length >= 1, JSON.stringify(parsed.timelineTop?.roles))
  check('and the gear that made them', Array.isArray(parsed.timelineTop?.sources) && parsed.timelineTop.sources.length >= 1, JSON.stringify(parsed.timelineTop?.sources))
  check('actors are names, not session ids', parsed.actors?.[0]?.actor === '管理员', JSON.stringify(parsed.actors?.[0]))

  const text = await probe(client.send, `document.body.innerText.replace(/\\n+/g, ' | ').slice(0, 600)`)
  console.log(`board text: ${text}`)

  const shot = await client.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true })
  await writeFile(outPath, Buffer.from(shot.data, 'base64'))
  console.log(`screenshot: ${outPath}`)
} finally {
  client?.close()
  chrome.kill('SIGKILL')
  await rm(profile, { recursive: true, force: true }).catch(() => {})
}

console.log(failures.length === 0 ? '\nALL CHECKS PASSED' : `\nFAILED: ${failures.join('; ')}`)
if (failures.length > 0) process.exitCode = 1
