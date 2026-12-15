/**
 * M10 smoke test: the panel that notices a rule is a decoration.
 *
 * A policy can be safe and still lie to its reader: a rule behind a rule that already
 * matches everything looks like a restriction and does nothing. This drives that
 * reading end to end — the sentence on the grid, the check-up row behind it, and the
 * offer that opens the card where the detail is.
 *
 * The policy used here is prepared by the caller (one `read` rule that is already
 * allowed above it), because a smoke that invents policy silently is worse than one
 * that takes a file.
 *
 * Usage (host must be running):
 *   node scripts/smoke-m10.mjs --url "http://127.0.0.1:3080/?token=..." [--out /tmp/m10-nudge.png]
 *
 * @module dsh-plugin-ui-copilot/scripts/smoke-m10
 */

import { spawn } from 'node:child_process'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const PORT = Number(process.env.CDP_PORT ?? 9343)

/** Read `--name value` from argv. */
function arg(name, fallback) {
  const index = process.argv.indexOf(`--${name}`)
  return index === -1 ? fallback : process.argv[index + 1]
}

const targetUrl = arg('url')
const outPath = arg('out', '/tmp/m10-nudge.png')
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
    await new Promise(resolve => setTimeout(resolve, 300))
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
    const hit = [...document.querySelectorAll('button')].find(b => (b.textContent || '').includes(${JSON.stringify(text)}));
    if (hit) hit.click();
    return !!hit;
  })()`)
}

/** Open the panel and pick the Copilot capsule, retrying the open. */
async function openCopilot(send) {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    await probe(send, `(() => { const b = document.querySelector('button[aria-label="打开右侧边栏"]'); if (b) b.click(); return !!b })()`)
    await new Promise(resolve => setTimeout(resolve, 2_000))
    const picked = await until(send, `(() => {
      const hit = [...document.querySelectorAll('button')].find(b => (b.textContent || '').trim().startsWith('Copilot'));
      if (hit) { hit.click(); return true; }
      return false;
    })()`, 8_000)
    if (picked === true) return true
  }
  return false
}

const profile = await mkdtemp(join(tmpdir(), 'chrome-m10-'))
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
  await client.send('Page.navigate', { url: targetUrl })

  await until(client.send, `document.body.innerText.includes('新会话')`, 40_000)
  await clickText(client.send, '新会话')
  await until(client.send, `document.querySelector('button[aria-label="发送消息"]') !== null`, 30_000)
  await new Promise(resolve => setTimeout(resolve, 3_000))
  console.log(`panel opened: ${await openCopilot(client.send) === true}`)
  await until(client.send, `document.querySelector('[data-ui-copilot="welcome"]') !== null`, 40_000)

  // 1. The grid says it out loud, without being asked.
  const nudge = await until(client.send, `document.querySelector('[data-ui-copilot="nudge"]') !== null`, 15_000)
  console.log(`nudge shown: ${nudge === true}`)
  console.log(`nudge text: ${await probe(client.send, `(() => {
    const node = document.querySelector('[data-ui-copilot="nudge"]');
    return node ? node.innerText.replace(/\\n+/g, ' | ') : null;
  })()`)}`)
  console.log(`nudge tone: ${await probe(client.send, `document.querySelector('[data-ui-copilot="nudge"]')?.getAttribute('data-tone')`)}`)
  console.log(`health card line still names it: ${await probe(client.send, `document.body.innerText.includes('永远不会命中')`)}`)
  const shot = await client.send('Page.captureScreenshot', { format: 'png' })
  await writeFile(outPath, Buffer.from(shot.data, 'base64'))
  console.log(`screenshot: ${outPath}`)

  // 2. The offer opens the card where the detail is.
  console.log(`action clicked: ${await clickText(client.send, '看看是哪几条') === true}`)
  const panel = await until(client.send, `document.querySelector('[data-ui-copilot="panel"]') !== null`, 10_000)
  console.log(`policy panel opened: ${panel === true}`)
  console.log(`check-up rows: ${await probe(client.send, `(() => {
    const node = document.querySelector('[data-ui-copilot="panel"]');
    return node ? node.innerText.replace(/\\n+/g, ' | ').slice(0, 400) : null;
  })()`)}`)
  const rowShot = await client.send('Page.captureScreenshot', { format: 'png' })
  await writeFile(outPath.replace(/\.png$/, '-panel.png'), Buffer.from(rowShot.data, 'base64'))
  console.log(`screenshot: ${outPath.replace(/\.png$/, '-panel.png')}`)

  const logs = client.events
    .filter(event => event.method === 'Runtime.consoleAPICalled' || event.method === 'Runtime.exceptionThrown')
    .map(event => event.method === 'Runtime.exceptionThrown'
      ? `[exception] ${JSON.stringify(event.params.exceptionDetails.exception?.description ?? event.params.exceptionDetails.text).slice(0, 200)}`
      : `[console.${event.params.type}] ${event.params.args.map(item => item.value ?? item.description ?? '').join(' ').slice(0, 200)}`)
    .filter(line => /ui-copilot|exception|error/i.test(line))
  console.log('--- console ---')
  for (const line of logs.slice(0, 8)) console.log(line)
  if (logs.length === 0) console.log('(none)')
} finally {
  client?.close()
  chrome.kill('SIGKILL')
  await rm(profile, { recursive: true, force: true }).catch(() => {})
}
