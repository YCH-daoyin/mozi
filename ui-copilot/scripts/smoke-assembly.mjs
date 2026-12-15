/**
 * M18 smoke: the assembly line refuses what the contract forbids.
 *
 * What it drives:
 *
 * 1. the line lists the engines actually mounted (`mem-sqlite`, `mem-neural`);
 * 2. finance audit + exact memory → savable;
 * 3. the same job + associative memory → **red refusal, save blocked**, and the
 *    server agrees (409, not a UI-only disable);
 * 4. a companion job with the same associative engine → allowed, because the
 *    job does not demand exactness.
 *
 * Usage: node scripts/smoke-assembly.mjs --url "http://127.0.0.1:3080/?token=..."
 */

import { spawn } from 'node:child_process'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const PORT = Number(process.env.CDP_PORT ?? 9343)
const failures = []
const check = (label, ok, detail) => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${label}${detail === undefined ? '' : ` — ${detail}`}`)
  if (!ok) failures.push(label)
}
const arg = (name, fallback) => {
  const index = process.argv.indexOf(`--${name}`)
  return index === -1 ? fallback : process.argv[index + 1]
}
const targetUrl = arg('url')
const outDir = arg('outdir', '/tmp')
if (targetUrl === undefined) { console.error('missing --url'); process.exit(2) }

async function connect(wsUrl) {
  const socket = new WebSocket(wsUrl)
  const pending = new Map()
  let nextId = 0
  await new Promise((resolve, reject) => {
    socket.addEventListener('open', resolve, { once: true })
    socket.addEventListener('error', reject, { once: true })
  })
  socket.addEventListener('message', message => {
    const frame = JSON.parse(message.data)
    if (frame.id === undefined) return
    const waiter = pending.get(frame.id)
    if (waiter === undefined) return
    pending.delete(frame.id)
    frame.error === undefined ? waiter.resolve(frame.result) : waiter.reject(new Error(JSON.stringify(frame.error)))
  })
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const id = (nextId += 1)
    pending.set(id, { resolve, reject })
    socket.send(JSON.stringify({ id, method, params }))
  })
  return { send, close: () => socket.close() }
}

const probe = async (send, expression) => {
  const result = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
  return result.result?.value
}
async function until(send, expression, timeoutMs = 20_000) {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    if (await probe(send, expression)) return true
    if (Date.now() > deadline) return false
    await new Promise(resolve => setTimeout(resolve, 250))
  }
}
const click = (send, selector) => probe(send, `(() => { const n = document.querySelector(${JSON.stringify(selector)}); if (n) n.click(); return !!n })()`)
const clickText = (send, text) => probe(send, `(() => { const h = [...document.querySelectorAll('button')].find(b => (b.textContent||'').includes(${JSON.stringify(text)})); if (h) h.click(); return !!h })()`)

const profile = await mkdtemp(join(tmpdir(), 'chrome-assembly-'))
const chrome = spawn('google-chrome', ['--headless=new', '--no-sandbox', '--disable-gpu', '--hide-scrollbars', '--window-size=1440,900', `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`, 'about:blank'], { stdio: 'ignore' })

let client
try {
  const list = await (async () => {
    const deadline = Date.now() + 20_000
    for (;;) {
      try { const l = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json(); if (l.length > 0) return l } catch {}
      if (Date.now() > deadline) throw new Error('devtools did not appear')
      await new Promise(r => setTimeout(r, 300))
    }
  })()
  client = await connect(list.find(t => t.type === 'page').webSocketDebuggerUrl)
  await client.send('Page.enable'); await client.send('Runtime.enable')
  await client.send('Page.navigate', { url: targetUrl })
  await until(client.send, `document.body.innerText.includes('新会话')`, 40_000)
  await clickText(client.send, '新会话')
  await until(client.send, `document.querySelector('button[aria-label="发送消息"]') !== null`, 30_000)
  await new Promise(r => setTimeout(r, 2_500))
  for (let attempt = 0; attempt < 3; attempt += 1) {
    await probe(client.send, `(() => { const b = document.querySelector('button[aria-label="打开右侧边栏"]'); if (b) b.click(); return !!b })()`)
    await new Promise(r => setTimeout(r, 1_500))
    if (await until(client.send, `(() => { const h = [...document.querySelectorAll('button')].find(b => (b.textContent||'').trim().startsWith('Copilot')); if (h) { h.click(); return true } return false })()`, 8_000)) break
  }
  await until(client.send, `document.querySelector('[data-ui-copilot="counter"]') !== null`, 30_000)
  await click(client.send, '[data-ui-copilot="nav-factory"]')
  await click(client.send, '[data-ui-copilot="nav-room-assembly"]')
  await until(client.send, `document.querySelector('[data-ui-copilot="assembly"]') !== null`, 20_000)

  await until(client.send, `document.querySelector('[data-ui-copilot="assembly-provider-mem-neural"]') !== null`, 15_000)
  const providers = await probe(client.send, `[...document.querySelectorAll('[data-ui-copilot^="assembly-provider-"]')].map(n => n.getAttribute('data-ui-copilot').replace('assembly-provider-',''))`)
  console.log(`mounted: ${JSON.stringify(providers)}`)
  check('both engines are on the line', Array.isArray(providers) && providers.includes('mem-sqlite') && providers.includes('mem-neural'))

  // finance audit + exact memory: fine
  await click(client.send, '[data-ui-copilot="assembly-provider-mem-sqlite"]')
  await new Promise(r => setTimeout(r, 700))
  check('an exact job with exact memory is savable', (await probe(client.send, `document.querySelector('[data-ui-copilot="assembly-save"]')?.disabled === false`)) === true)

  // finance audit + associative memory: refused
  await click(client.send, '[data-ui-copilot="assembly-provider-mem-neural"]')
  const refused = await until(client.send, `document.querySelector('[data-ui-copilot="assembly-refusal"]') !== null`, 10_000)
  check('an exact job with associative memory is refused', refused === true)
  const text = await probe(client.send, `document.querySelector('[data-ui-copilot="assembly-refusal"]')?.innerText.replace(/\\n+/g, ' | ') ?? ''`)
  console.log(`refusal: ${text}`)
  check('the refusal says why, in words', String(text).includes('绝对精确') && String(text).includes('mem-neural'))
  check('and save is blocked', (await probe(client.send, `document.querySelector('[data-ui-copilot="assembly-save"]')?.disabled === true`)) === true)
  const serverSays = await probe(client.send, `fetch('/copilot/factory/attach', { method:'POST', credentials:'same-origin', headers:{'content-type':'application/json'}, body: JSON.stringify({ roleId:'finance-audit', provider:'mem-neural' }) }).then(r => r.status)`)
  check('the server refuses too, not just the button', serverSays === 409, String(serverSays))
  const shot = await client.send('Page.captureScreenshot', { format: 'png' })
  await writeFile(join(outDir, 'm18-assembly-blocked.png'), Buffer.from(shot.data, 'base64'))
  console.log('screenshot: /tmp/m18-assembly-blocked.png')

  // companion + associative memory: allowed
  await click(client.send, '[data-ui-copilot="assembly-role-companion"]')
  await new Promise(r => setTimeout(r, 800))
  check('a companion job may use the associative engine', (await probe(client.send, `document.querySelector('[data-ui-copilot="assembly-refusal"]') === null`)) === true)
  const shot2 = await client.send('Page.captureScreenshot', { format: 'png' })
  await writeFile(join(outDir, 'm18-assembly-ok.png'), Buffer.from(shot2.data, 'base64'))
  console.log('screenshot: /tmp/m18-assembly-ok.png')
} finally {
  client?.close()
  chrome.kill('SIGKILL')
  await rm(profile, { recursive: true, force: true }).catch(() => {})
}

if (failures.length > 0) { console.error(`\n${failures.length} FAILED: ${failures.join(', ')}`); process.exit(1) }
console.log('\nALL CHECKS PASSED')
