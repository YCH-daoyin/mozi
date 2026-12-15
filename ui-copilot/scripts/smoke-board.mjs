/**
 * M16 smoke test: the board tells rules and money apart.
 *
 * What it drives:
 *
 * 1. one real policy change (a hand edit through `/copilot/apply`), then its undo;
 * 2. one real budget change, then its undo — same routes the UI uses;
 * 3. the board's own facts endpoint: both kinds must appear, money must carry its
 *    amounts, and the two families must not be folded into one another;
 * 4. a screenshot of the board, for the record.
 *
 * Usage (host must be running):
 *   node scripts/smoke-board.mjs --url "http://127.0.0.1:3080/?token=..." --policy /tmp/dsh-m3/rbac.yaml
 *
 * @module dsh-plugin-ui-copilot/scripts/smoke-board
 */

import { spawn } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { parseDocument } from 'yaml'

const PORT = Number(process.env.CDP_PORT ?? 9346)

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
const policyPath = arg('policy')
const outPath = arg('out', '/tmp/m17-board.png')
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

async function clickText(send, text) {
  return probe(send, `(() => {
    const hit = [...document.querySelectorAll('button')].find(b => (b.textContent || '').includes(${JSON.stringify(text)}));
    if (hit) hit.click();
    return !!hit;
  })()`)
}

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

async function mapSessionToAdmin(path, sessionId) {
  const doc = parseDocument(await readFile(path, 'utf8'))
  doc.setIn(['sessions'], doc.createNode({ [sessionId]: 'admin', '*': 'viewer' }))
  await writeFile(path, doc.toString(), { mode: 0o600 })
}

async function shoot(client, file) {
  const shot = await client.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true })
  await writeFile(file, Buffer.from(shot.data, 'base64'))
  console.log(`screenshot: ${file}`)
}

const profile = await mkdtemp(join(tmpdir(), 'chrome-board-'))
const chrome = spawn('google-chrome', [
  '--headless=new',
  '--no-sandbox',
  '--disable-gpu',
  '--hide-scrollbars',
  '--window-size=1440,1500',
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

  const sessionId = await probe(client.send, `(() => {
    const node = document.querySelector('[data-ui-copilot="welcome"]');
    const host = node && node.closest('[data-sidebar-right-session]');
    return host ? host.getAttribute('data-sidebar-right-session') : null;
  })()`)
  if (policyPath !== undefined && typeof sessionId === 'string' && sessionId !== '') {
    await mapSessionToAdmin(policyPath, sessionId)
    await new Promise(resolve => setTimeout(resolve, 900))
  }

  const limitOf = async () => Number(await probe(client.send, `fetch('/copilot/welcome?lang=zh&sessionId=' + encodeURIComponent(${JSON.stringify(sessionId ?? '')}), { credentials: 'same-origin' }).then(r => r.json()).then(body => body.facts?.budget?.limit ?? null)`))
  const before = await limitOf()
  const target = before + 10_000

  // 1. one real rule change, and its undo — through the route the manual gear uses
  const flipped = await probe(client.send, `(async () => {
    const base = await fetch('/copilot/policy', { credentials: 'same-origin' }).then(r => r.json()).then(body => body.text);
    const text = base.replace('decision: allow', 'decision: ask');
    if (text === base) return 'nothing-to-flip';
    const first = await fetch('/copilot/apply', {
      method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ base, text, sessionId: ${JSON.stringify(sessionId ?? '')}, intent: { source: 'manual' } }),
    }).then(r => r.json());
    if (first.kind !== 'applied') return 'apply:' + first.kind;
    const after = await fetch('/copilot/policy', { credentials: 'same-origin' }).then(r => r.json()).then(body => body.text);
    const back = await fetch('/copilot/apply', {
      method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ base: after, text: base, sessionId: ${JSON.stringify(sessionId ?? '')}, intent: { source: 'manual', undo: true } }),
    }).then(r => r.json());
    return 'applied:' + back.kind;
  })()`)
  check('a rule change and its undo both landed', flipped === 'applied:applied', String(flipped))

  // 2. one budget change, and its undo — same author, so the two families sit together
  const budgetApplied = await probe(client.send, `fetch('/copilot/budget/apply', {
    method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ total: ${target}, sessionId: ${JSON.stringify(sessionId ?? '')}, source: 'plan' }),
  }).then(r => r.json()).then(body => body.kind)`)
  check('the ceiling moved', budgetApplied === 'applied', String(budgetApplied))

  const budgetUndone = await probe(client.send, `fetch('/copilot/budget/apply', {
    method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ total: ${before}, sessionId: ${JSON.stringify(sessionId ?? '')}, undo: true, source: 'plan' }),
  }).then(r => r.json()).then(body => body.kind)`)
  check('and went back', budgetUndone === 'applied', String(budgetUndone))

  // 3. the board's own view of what just happened
  const facts = await probe(client.send, `fetch('/copilot/dashboard/facts', { credentials: 'same-origin' }).then(r => r.json())`)
  check('the board answers', typeof facts === 'object' && Array.isArray(facts.timeline))

  const policyRows = facts.timeline.filter(item => item.kind === 'policy')
  const budgetRows = facts.timeline.filter(item => item.kind === 'budget')
  check('rule changes are on the timeline', policyRows.length > 0, `${policyRows.length}`)
  check('money changes are on the timeline', budgetRows.length > 0, `${budgetRows.length}`)
  check('money is tallied apart from rules', facts.outcomes.budget >= 2, `${facts.outcomes.budget}`)

  const moved = budgetRows.find(item => item.after === target)
  check('the money row carries both amounts', moved !== undefined && moved.before === before, JSON.stringify(moved ?? null))
  check('and its amounts are numbers, not strings', typeof moved?.after === 'number' && typeof moved?.before === 'number')
  check('no money row was merged into a batch', budgetRows.every(item => item.count === 1))

  // 4. the page, rendered
  await client.send('Page.navigate', { url: new URL('/copilot/dashboard', targetUrl).toString() })
  const rendered = await until(client.send, `document.body.innerText.includes('额度变更')`, 30_000)
  check('the page labels a money row', rendered === true)
  const pageText = await probe(client.send, `document.body.innerText.replace(/\\n+/g, ' | ')`)
  const seenBudget = pageText.includes('额度变更')
  const seenPolicy = pageText.includes('规则变更')
  check('and a rule row next to it', seenBudget && seenPolicy)
  await shoot(client, outPath)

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
