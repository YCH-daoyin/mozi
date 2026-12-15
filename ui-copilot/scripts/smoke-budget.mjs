/**
 * M14 smoke test: the money path, end to end, with the two questions asked out loud.
 *
 * What it drives:
 *
 * 1. the budget panel's number field and 「改额度」;
 * 2. the confirmation card, whose sentence names both consequences (every running call,
 *    and a reload);
 * 3. the reload note while the write is in flight ("先预扣，事后可对账");
 * 4. `✓ 已生效` with the water bar re-read from the host — the refresh is a fact, not a
 *    local state change;
 * 5. undo, which sends the previous total back through the same route.
 *
 * Usage (host must be running):
 *   node scripts/smoke-budget.mjs --url "http://127.0.0.1:3080/?token=..." --policy /tmp/dsh-m3/rbac.yaml
 *
 * @module dsh-plugin-ui-copilot/scripts/smoke-budget
 */

import { spawn } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { parseDocument } from 'yaml'

const PORT = Number(process.env.CDP_PORT ?? 9348)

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
const policyPath = arg('policy')
const outPath = arg('out', '/tmp/m15-budget.png')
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
    await new Promise(resolve => setTimeout(resolve, 250))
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

/** Point one Session at `admin`, leaving every other Session on the fallback role. */
async function mapSessionToAdmin(path, sessionId) {
  const doc = parseDocument(await readFile(path, 'utf8'))
  doc.setIn(['sessions'], doc.createNode({ [sessionId]: 'admin', '*': 'viewer' }))
  await writeFile(path, doc.toString(), { mode: 0o600 })
}

async function shoot(client, file) {
  const shot = await client.send('Page.captureScreenshot', { format: 'png' })
  await writeFile(file, Buffer.from(shot.data, 'base64'))
  console.log(`screenshot: ${file}`)
}

const PROFILE_PATCH = join(process.env.HOME ?? '/root', '.dsh/profiles/web/cordis.patch.yml')

const profile = await mkdtemp(join(tmpdir(), 'chrome-budget-'))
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

  const sessionId = await probe(client.send, `(() => {
    const node = document.querySelector('[data-ui-copilot="welcome"]');
    const host = node && node.closest('[data-sidebar-right-session]');
    return host ? host.getAttribute('data-sidebar-right-session') : null;
  })()`)
  if (policyPath !== undefined && typeof sessionId === 'string' && sessionId !== '') {
    await mapSessionToAdmin(policyPath, sessionId)
    await new Promise(resolve => setTimeout(resolve, 900))
  }

  const limitOf = async () => probe(client.send, `fetch('/copilot/welcome?lang=zh&sessionId=' + encodeURIComponent(${JSON.stringify(sessionId ?? '')}), { credentials: 'same-origin' }).then(r => r.json()).then(body => body.facts?.budget?.limit ?? null)`)
  const before = Number(await limitOf())
  // Value-agnostic on purpose: the demo ledger's total is whatever the last run left.
  const target = before + 40_000
  console.log(`limit before: ${before}, target: ${target}`)

  // 1. the panel (M17: the ledger lives in the factory's finance room)
  await probe(client.send, `(() => { const n = document.querySelector('[data-ui-copilot="nav-factory"]'); if (n) n.click(); return !!n })()`)
  await new Promise(resolve => setTimeout(resolve, 400))
  await probe(client.send, `(() => { const n = document.querySelector('[data-ui-copilot="nav-room-finance"]'); if (n) n.click(); return !!n })()`)
  await new Promise(resolve => setTimeout(resolve, 400))
  await clickText(client.send, '看看今天花了多少')
  await until(client.send, `document.querySelector('[data-ui-copilot="panel"]') !== null`, 10_000)
  await shoot(client, outPath)

  // 2. the box opens on the total that is in force, and re-submitting it is refused
  const boxOpened = await probe(client.send, `document.querySelector('input[aria-label="改额度"]')?.value ?? null`)
  check('the box opens on the total in force', boxOpened === String(before), `${boxOpened}`)

  await clickText(client.send, '改额度')
  const sameRefused = await until(client.send, `document.querySelector('[data-ui-copilot="budget-refused"]')?.innerText.includes('一样') === true`, 8_000)
  check('re-submitting the current total is refused, not re-applied', sameRefused === true)
  check('and the total did not move', Number(await limitOf()) === before, String(await limitOf()))

  // 3. type another number and ask
  const typed = await probe(client.send, `(() => {
    const node = document.querySelector('input[aria-label="改额度"]');
    if (node === null) return false;
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
    setter.call(node, ${JSON.stringify(String(before + 40_000))});
    node.dispatchEvent(new Event('input', { bubbles: true }));
    return true;
  })()`)
  check('the panel offers a number field', typed === true)
  await clickText(client.send, '改额度')
  const confirmed = await until(client.send, `document.querySelector('[data-ui-copilot="budget-confirm"]') !== null`, 8_000)
  check('a confirmation stands between the number and the money', confirmed === true)
  const confirmText = await probe(client.send, `document.querySelector('[data-ui-copilot="budget-confirm"]')?.innerText.replace(/\\n+/g, ' | ')`)
  console.log(`confirm text: ${confirmText}`)
  check('the confirmation names the change', confirmText.includes(String(before)) && confirmText.includes(String(target)), confirmText)
  await shoot(client, outPath.replace(/\.png$/, '-confirm.png'))

  // 3. confirm; catch the reload note if it is still on screen
  await clickText(client.send, '确定改')
  await new Promise(resolve => setTimeout(resolve, 120))
  const pendingNote = await probe(client.send, `document.querySelector('[data-ui-copilot="budget-pending"]')?.innerText ?? null`)
  console.log(`reload note while applying: ${pendingNote}`)

  const applied = await until(client.send, `document.querySelector('[data-ui-copilot="budget-applied"]') !== null`, 40_000)
  check('the write lands and is confirmed by a reload', applied === true)
  console.log(`applied text: ${await probe(client.send, `document.querySelector('[data-ui-copilot="budget-applied"]')?.innerText.replace(/\\n+/g, ' | ')`)}`)
  await shoot(client, outPath.replace(/\.png$/, '-applied.png'))

  const after = await limitOf()
  check('the water line is re-read from the host, not patched locally', Number(after) === target, String(after))

  // The box, the bar and the sentence have to be the same number. A box still holding
  // the previous total is how a screenshot ends up telling two stories.
  const boxApplied = await probe(client.send, `document.querySelector('input[aria-label="改额度"]')?.value ?? null`)
  check('after the write the box shows what is in force', boxApplied === String(target), `${boxApplied}`)


  const patchAfter = await readFile(PROFILE_PATCH, 'utf8').catch(() => '')
  check('the number reached the profile patch', new RegExp('totalLimit:\\s*' + target).test(patchAfter), 'cordis.patch.yml')

  // 4. undo, through the same route
  await clickText(client.send, '撤销这次修改')
  const restored = await until(client.send, `fetch('/copilot/welcome?lang=zh&sessionId=' + encodeURIComponent(${JSON.stringify(sessionId ?? '')}), { credentials: 'same-origin' }).then(r => r.json()).then(body => body.facts?.budget?.limit === ${before})`, 40_000)
  void restored
  const back = await limitOf()
  check('undo sends the previous total back through the same writer', Number(back) === before, String(back))
  const boxUndone = await until(client.send, `document.querySelector('input[aria-label="改额度"]')?.value === '${before}'`, 8_000)
  check('after the undo the box follows the total back', boxUndone === true, String(await probe(client.send, `document.querySelector('input[aria-label="改额度"]')?.value ?? null`)))
  await shoot(client, outPath.replace(/\.png$/, '-undo.png'))

  console.log('--- console ---')
  const logs = client.events
    .filter(event => event.method === 'Runtime.consoleAPICalled' || event.method === 'Runtime.exceptionThrown')
    .map(event => event.method === 'Runtime.exceptionThrown'
      ? `[exception] ${JSON.stringify(event.params.exceptionDetails.exception?.description ?? event.params.exceptionDetails.text).slice(0, 200)}`
      : `[console.${event.params.type}] ${event.params.args.map(item => item.value ?? item.description ?? '').join(' ').slice(0, 200)}`)
    .filter(line => /ui-copilot|exception|error/i.test(line))
  for (const line of logs.slice(0, 8)) console.log(line)
  if (logs.length === 0) console.log('(none)')
} finally {
  client?.close()
  chrome.kill('SIGKILL')
  await rm(profile, { recursive: true, force: true }).catch(() => {})
}

console.log(failures.length === 0 ? '\nALL CHECKS PASSED' : `\nFAILED: ${failures.join('; ')}`)
if (failures.length > 0) process.exitCode = 1
