/**
 * M15 smoke test: the geek edits rules, the wallet stays in view — and stays honest.
 *
 * What it drives:
 *
 * 1. the wallet strip in the manual gear exists and carries the **live** total, not a
 *    number copied into the policy file;
 * 2. editing `totalLimit` inside the YAML editor still goes through the budget route
 *    (confirmation, reload), not through the policy diff;
 * 3. after that write the strip follows the host — the editor and the wallet agree;
 * 4. undo takes it back, and the strip follows again.
 *
 * Usage (host must be running):
 *   node scripts/smoke-wallet.mjs --url "http://127.0.0.1:3080/?token=..." --policy /tmp/dsh-m3/rbac.yaml
 *
 * @module dsh-plugin-ui-copilot/scripts/smoke-wallet
 */

import { spawn } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { parseDocument } from 'yaml'

const PORT = Number(process.env.CDP_PORT ?? 9347)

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
const outPath = arg('out', '/tmp/m16-wallet.png')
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

const profile = await mkdtemp(join(tmpdir(), 'chrome-wallet-'))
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
  const target = before + 10_000
  console.log(`limit before: ${before}, target: ${target}`)

  // 1. into the manual gear (M17: a factory room, not a mode switch)
  await probe(client.send, `(() => { const n = document.querySelector('[data-ui-copilot="nav-factory"]'); if (n) n.click(); return !!n })()`)
  await new Promise(resolve => setTimeout(resolve, 400))
  await probe(client.send, `(() => { const n = document.querySelector('[data-ui-copilot="nav-room-manual"]'); if (n) n.click(); return !!n })()`)
  await new Promise(resolve => setTimeout(resolve, 400))
  const ready = await until(client.send, `document.querySelector('[data-ui-copilot="manual"]') !== null && document.querySelector('[data-ui-copilot="manual-editor"]') !== null`, 30_000)
  check('the manual gear opens', ready === true)

  const walletAt = async () => probe(client.send, `document.querySelector('[data-ui-copilot="manual-wallet"]')?.innerText.replace(/\\n+/g, ' · ') ?? null`)
  await until(client.send, `document.querySelector('[data-ui-copilot="manual-wallet"]') !== null`, 10_000)
  const strip = await walletAt()
  console.log(`wallet: ${strip}`)
  check('the editor shows the money', typeof strip === 'string' && strip.includes('当前上限'), strip)
  check('and it is the live total', typeof strip === 'string' && strip.includes(String(before)), strip)
  check('and it says saving the file will not move it', typeof strip === 'string' && strip.includes('不动这个数'))
  await shoot(client, outPath)

  // 2. a `totalLimit` edit inside the editor is a budget change, not a policy change
  const edited = await probe(client.send, `(() => {
    const node = document.querySelector('[data-ui-copilot="manual-editor"]');
    if (node === null) return false;
    const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set;
    setter.call(node, node.value + '\\ntotalLimit: ${target}');
    node.dispatchEvent(new Event('input', { bubbles: true }));
    return true;
  })()`)
  check('the editor accepts a typed totalLimit', edited === true)
  await clickText(client.send, '保存这次修改')
  const asked = await until(client.send, `document.querySelector('[data-ui-copilot="budget-confirm"]') !== null`, 10_000)
  check('saving asks the money question, not the YAML one', asked === true)
  const question = await probe(client.send, `document.querySelector('[data-ui-copilot="budget-confirm"]')?.innerText.replace(/\\n+/g, ' | ') ?? null`)
  console.log(`confirm text: ${question}`)
  check('the question names both totals', typeof question === 'string' && question.includes(String(before)) && question.includes(String(target)), question)
  await shoot(client, outPath.replace(/\.png$/, '-confirm.png'))

  await clickText(client.send, '确定改')
  const applied = await until(client.send, `document.querySelector('[data-ui-copilot="budget-applied"]') !== null`, 40_000)
  check('the write lands', applied === true)
  const movedTo = await until(client.send, `fetch('/copilot/welcome?lang=zh&sessionId=' + encodeURIComponent(${JSON.stringify(sessionId ?? '')}), { credentials: 'same-origin' }).then(r => r.json()).then(body => body.facts?.budget?.limit)`, 40_000)
  check('the host agrees with the new total', Number(movedTo) === target, String(movedTo))

  const followed = await until(client.send, `document.querySelector('[data-ui-copilot="manual-wallet"]')?.innerText.includes('${target}') === true`, 20_000)
  check('the wallet in the editor follows the host', followed === true, String(await walletAt()))
  check('and the editor still shows the file, not the number', (await probe(client.send, `document.querySelector('[data-ui-copilot="manual-editor"]')?.value.includes('totalLimit')`)) === false)
  await shoot(client, outPath.replace(/\.png$/, '-after.png'))

  // 3. undo, and the strip follows back
  await clickText(client.send, '撤销这次修改')
  const backAt = await until(client.send, `fetch('/copilot/welcome?lang=zh&sessionId=' + encodeURIComponent(${JSON.stringify(sessionId ?? '')}), { credentials: 'same-origin' }).then(r => r.json()).then(body => body.facts?.budget?.limit === ${before})`, 40_000)
  check('undo takes the total back', backAt === true, String(await limitOf()))
  const backInStrip = await until(client.send, `document.querySelector('[data-ui-copilot="manual-wallet"]')?.innerText.includes('当前上限 ${before}') === true`, 20_000)
  check('and the wallet follows it back', backInStrip === true, String(await walletAt()))
  await shoot(client, outPath.replace(/\.png$/, '-undo.png'))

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
