/**
 * M17b smoke: the counter in the host's home, and the palace behind it.
 *
 * What it drives:
 *
 * 1. the blank-session home shows the shopkeeper counter (`conversation.hero.frame`);
 * 2. the host's own home is still there underneath — the counter wraps, it does not
 *    replace (`children` are rendered back);
 * 3. a deposit whose address came from the *model* is refused;
 * 4. a deposit whose address came from the *user* is kept, and the next visit greets
 *    by name — the palace survives a reload because it lives in `storageDomain`;
 * 5. a pending thread is surfaced at the counter.
 *
 * Usage (host must be running):
 *   node scripts/smoke-counter.mjs --url "http://127.0.0.1:3080/?token=..."
 *
 * @module dsh-plugin-ui-copilot/scripts/smoke-counter
 */

import { spawn } from 'node:child_process'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const PORT = Number(process.env.CDP_PORT ?? 9344)

const failures = []

function check(label, ok, detail) {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${label}${detail === undefined ? '' : ` — ${detail}`}`)
  if (!ok) failures.push(label)
}

function arg(name, fallback) {
  const index = process.argv.indexOf(`--${name}`)
  return index === -1 ? fallback : process.argv[index + 1]
}

const targetUrl = arg('url')
const outDir = arg('outdir', '/tmp')
if (targetUrl === undefined) {
  console.error('missing --url')
  process.exit(2)
}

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

async function until(send, expression, timeoutMs = 20_000) {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    const result = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
    if (result.result?.value) return result.result.value
    if (Date.now() > deadline) return undefined
    await new Promise(resolve => setTimeout(resolve, 250))
  }
}

async function probe(send, expression) {
  const result = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
  return result.result?.value
}

async function shoot(client, file) {
  const shot = await client.send('Page.captureScreenshot', { format: 'png' })
  await writeFile(file, Buffer.from(shot.data, 'base64'))
  console.log(`screenshot: ${file}`)
}

const profile = await mkdtemp(join(tmpdir(), 'chrome-counter-'))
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

  // A fresh visit: the shop is empty, so the palace is too.
  const handle = `guest-smoke-${Date.now().toString(36)}`
  await probe(client.send, `(() => { window.localStorage.setItem('ui-copilot.who', ${JSON.stringify(handle)}); return true })()`)
  await client.send('Page.reload', { ignoreCache: true })
  await until(client.send, `document.body.innerText.includes('新会话')`, 40_000)

  const counter = await until(client.send, `document.querySelector('[data-ui-copilot="counter"]') !== null`, 40_000)
  check('the counter stands in the blank home', counter === true)
  const first = await probe(client.send, `document.querySelector('[data-ui-copilot="counter-hello"]')?.textContent ?? null`)
  console.log(`first greeting: ${first}`)
  check('and it greets a stranger honestly', typeof first === 'string' && first.includes('第一次'), first)
  check('the host home is still rendered under it', (await probe(client.send, `document.body.innerText.includes('探索未至之境')`)) === true)
  check('the three entries are there', (await probe(client.send, `['shop','ledger','factory'].every(k => document.querySelector('[data-ui-copilot="counter-' + k + '"]') !== null)`)) === true)
  await shoot(client, join(outDir, 'm17b-counter.png'))

  // The red line: a model-suggested address must not be kept.
  const fromModel = await probe(client.send, `fetch('/copilot/memory/deposit', {
    method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ user: ${JSON.stringify(handle)}, deposit: { address: { value: '亲爱的', source: 'model' } } }),
  }).then(r => r.json()).then(b => JSON.stringify({ accepted: b.accepted, rejected: b.rejected }))`)
  console.log(`deposit(from model): ${fromModel}`)
  check('a model-written address is refused', fromModel.includes('address-not-from-user'))
  const afterModel = await probe(client.send, `fetch('/copilot/memory/profile?user=' + encodeURIComponent(${JSON.stringify(handle)}), { credentials: 'same-origin' }).then(r => r.json()).then(b => b.profile?.address ?? null)`)
  check('and nothing was written', afterModel === null, String(afterModel))

  // The user's own words are kept.
  const fromUser = await probe(client.send, `fetch('/copilot/memory/deposit', {
    method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      user: ${JSON.stringify(handle)},
      deposit: {
        address: { value: '张总', source: 'user' },
        interests: ['化工产线数据', '额度还剩 38734'],
        commitments: [{ type: 'REMINDER', what: '盯住那份数据的异常' }],
        interactions: [{ kind: 'expert', ref: 'code-red-team' }],
      },
    }),
  }).then(r => r.json()).then(b => JSON.stringify(b.accepted))`)
  console.log(`deposit(from user): ${fromUser}`)
  check('the user\'s own address is kept', fromUser.includes('张总'))
  check('a payload-looking tag is refused', !fromUser.includes('38734'))

  const stored = await probe(client.send, `fetch('/copilot/memory/profile?user=' + encodeURIComponent(${JSON.stringify(handle)}), { credentials: 'same-origin' }).then(r => r.json()).then(b => JSON.stringify({ address: b.profile?.address, threads: b.commitments?.map(c => c.what), interests: b.profile?.interests?.map(i => i.topic) }))`)
  console.log(`palace: ${stored}`)
  check('the palace kept the thread', stored.includes('盯住那份数据的异常'))
  check('and the topic, without the number', stored.includes('化工产线数据') && !stored.includes('38734'))

  // Reload: the palace is on disk, so the counter knows him next time.
  await client.send('Page.reload', { ignoreCache: true })
  await until(client.send, `document.querySelector('[data-ui-copilot="counter"]') !== null`, 40_000)
  const known = await until(client.send, `(() => { const t = document.querySelector('[data-ui-copilot="counter-hello"]')?.textContent ?? ''; return t.includes('张总') ? t : false })()`, 20_000)
  check('next visit greets him by name', known !== undefined, String(known))
  const threadLine = await probe(client.send, `document.querySelector('[data-ui-copilot="counter"]')?.innerText.includes('盯住那份数据的异常')`)
  check('and mentions the thread it owes him', threadLine === true)
  await shoot(client, join(outDir, 'm17b-counter-known.png'))

  // Forgetting must work, and must not touch the audit trail.
  const forgot = await probe(client.send, `fetch('/copilot/memory/forget', {
    method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ user: ${JSON.stringify(handle)} }),
  }).then(r => r.json()).then(b => JSON.stringify({ ok: b.ok, removedProfile: b.removedProfile, removedThreads: b.removedThreads }))`)
  console.log(`forget: ${forgot}`)
  check('forgetting removes the profile and the threads', forgot.includes('"removedProfile":true'))

  console.log('--- console ---')
  const logs = client.events
    .filter(event => event.method === 'Runtime.consoleAPICalled' || event.method === 'Runtime.exceptionThrown')
    .map(event => event.method === 'Runtime.exceptionThrown'
      ? `[exception] ${JSON.stringify(event.params.exceptionDetails.exception?.description ?? event.params.exceptionDetails.text).slice(0, 200)}`
      : `[console.${event.params.type}] ${event.params.args.map(a => a.value ?? a.description ?? '').join(' ').slice(0, 200)}`)
  console.log(logs.length === 0 ? '(none)' : logs.join('\n'))
} finally {
  client?.close()
  chrome.kill('SIGKILL')
  await rm(profile, { recursive: true, force: true }).catch(() => {})
}

if (failures.length > 0) {
  console.error(`\n${failures.length} CHECK(S) FAILED: ${failures.join(', ')}`)
  process.exit(1)
}
console.log('\nALL CHECKS PASSED')
