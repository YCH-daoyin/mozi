/**
 * M6 smoke test: drive the real Web shell over CDP through one policy write.
 *
 * What it proves, in the order the user meets it:
 *
 * 1. **the plan still works** — one sentence in, one card out (this spends one
 *    model call; the demo policy must be loadable);
 * 2. **the write is authorized by role, not by presence** — the Session the panel
 *    is attached to is mapped to `admin` in the policy file by this script, so the
 *    request carries a Session id and the host answers with that Session's role;
 * 3. **the card ends in a terminal state** (`✓ 已生效`) rather than disappearing;
 * 4. **undo goes back through the same route** and leaves the file as it was.
 *
 * Two Chromium lessons are inherited from `smoke-m2.mjs` and must not be
 * "simplified" away: `--headless=new` never settles with `--virtual-time-budget`
 * on this SPA (a WebSocket keeps virtual time alive), and every headless run here
 * needs `--no-sandbox`.
 *
 * Usage (host must be running):
 *   node scripts/smoke-m6.mjs --url "http://127.0.0.1:3080/?token=..." \
 *     --policy /tmp/dsh-m3/rbac.yaml [--out /tmp/m6.png] [--no-undo]
 *
 * @module dsh-plugin-ui-copilot/scripts/smoke-m6
 */

import { spawn } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { parseDocument } from 'yaml'

const CHROME = process.env.CHROME_BIN ?? 'google-chrome'
const PORT = Number(process.env.CDP_PORT ?? 9334)

/** Read `--name value` from argv. */
function arg(name, fallback) {
  const index = process.argv.indexOf(`--${name}`)
  return index === -1 ? fallback : process.argv[index + 1]
}

const targetUrl = arg('url')
const outPath = arg('out', '/tmp/m6-apply.png')
const policyPath = arg('policy')
const wantUndo = !process.argv.includes('--no-undo')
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
async function until(send, expression, timeoutMs = 30_000) {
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

/** Click the first element matching a CSS selector. */
async function click(send, selector) {
  return probe(send, `(() => { const hit = document.querySelector(${JSON.stringify(selector)}); if (hit) hit.click(); return !!hit; })()`)
}

/** Click the first button whose text contains `text`. */
async function clickText(send, text) {
  return probe(send, `(() => {
    const hit = [...document.querySelectorAll('button')].find(b => (b.textContent || '').includes(${JSON.stringify(text)}));
    if (hit) hit.click();
    return !!hit;
  })()`)
}

/**
 * Open the panel and pick the Copilot capsule, retrying the open.
 *
 * The panel's first open races the session view's mount, so one attempt is a coin
 * flip; three attempts with a visible wait each is deterministic enough to trust
 * the rest of the run.
 * @param send - CDP sender.
 * @returns whether the capsule was clicked.
 */
async function openCopilot(send) {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    await click(send, 'button[aria-label="打开右侧边栏"]')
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
  const text = await readFile(path, 'utf8')
  const doc = parseDocument(text)
  doc.setIn(['sessions'], doc.createNode({ [sessionId]: 'admin', '*': 'viewer' }))
  await writeFile(path, doc.toString(), { mode: 0o600 })
}

const profile = await mkdtemp(join(tmpdir(), 'chrome-m6-'))
const chrome = spawn(CHROME, [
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
  const page = targets.find(target => target.type === 'page')
  if (page === undefined) throw new Error('no page target')
  client = await connect(page.webSocketDebuggerUrl)

  await client.send('Page.enable')
  await client.send('Runtime.enable')
  await client.send('Log.enable')
  await client.send('Page.navigate', { url: targetUrl })

  console.log(`shell ready: ${await until(client.send, `document.body.innerText.includes('新会话')`, 40_000) === true}`)
  await clickText(client.send, '新会话')
  await until(client.send, `document.querySelector('button[aria-label="发送消息"]') !== null`, 30_000)

  // Let the session view finish mounting before touching the panel: a click that
  // arrives during the first paint is swallowed, and the failure looks like "the
  // panel never opened" three steps later.
  await new Promise(resolve => setTimeout(resolve, 3_000))
  const capsule = await openCopilot(client.send)
  console.log(`capsule opened: ${capsule === true}`)
  console.log(`welcome rendered: ${await until(client.send, `document.querySelector('[data-ui-copilot="welcome"]') !== null`, 40_000) === true}`)

  // The identity the write will be authorized against: the Session this panel is
  // attached to, read from the host's own marker rather than invented.
  const sessionId = await probe(client.send, `(() => {
    const node = document.querySelector('[data-ui-copilot="welcome"]');
    const host = node && node.closest('[data-sidebar-right-session]');
    return host ? host.getAttribute('data-sidebar-right-session') : null;
  })()`)
  console.log(`panel session: ${sessionId ?? '(none)'}`)

  if (policyPath !== undefined && typeof sessionId === 'string' && sessionId !== '') {
    await mapSessionToAdmin(policyPath, sessionId)
    console.log(`policy: mapped ${sessionId} → admin (other Sessions stay viewer)`)
    // The guard debounces reloads by 100ms; give it a moment before planning, so
    // the card is built against the file that also carries this mapping.
    await new Promise(resolve => setTimeout(resolve, 900))
  }

  // Plan: one example sentence, one model call.
  await click(client.send, '[data-ui-copilot="plan-entry"]')
  await until(client.send, `(() => {
    const chip = [...document.querySelectorAll('button')].find(b => (b.textContent || '').trim() === '运维执行命令直接拒绝');
    if (chip) chip.click();
    return !!chip;
  })()`, 10_000)

  const cardKind = await until(client.send, `(() => {
    if (document.querySelector('[data-ui-copilot="plan-choose"]')) return 'choose';
    if (document.querySelector('[data-ui-copilot="plan-refuse"]')) return 'refuse';
    if (document.querySelector('[data-ui-copilot="plan-card"]')) return 'card';
    return '';
  })()`, 120_000)
  console.log(`plan kind: ${cardKind ?? '(none)'}`)
  if (cardKind !== 'card') {
    const shot = await client.send('Page.captureScreenshot', { format: 'png' })
    await writeFile(outPath.replace(/\.png$/, '-plan-failed.png'), Buffer.from(shot.data, 'base64'))
    throw new Error(`expected a card, got ${cardKind ?? 'nothing'}`)
  }

  console.log(`write button present: ${await clickText(client.send, '写入这条') === true}`)

  const terminal = await until(client.send, `(() => {
    if (document.querySelector('[data-ui-copilot="apply-applied"]')) return 'applied';
    if (document.querySelector('[data-ui-copilot="apply-rolled-back"]')) return 'rolled-back';
    if (document.querySelector('[data-ui-copilot="apply-conflict"]')) return 'conflict';
    if (document.querySelector('[data-ui-copilot="apply-refused"]')) return 'refused';
    return '';
  })()`, 30_000)
  console.log(`write outcome: ${terminal ?? '(none)'}`)

  const foot = await probe(client.send, `(() => {
    const node = document.querySelector('[data-ui-copilot^="apply-"]');
    return node ? node.innerText.replace(/\\n+/g, ' | ') : null;
  })()`)
  console.log(`foot: ${foot}`)

  // The card is tall; the footer is where the answer is, so bring it into frame
  // before capturing rather than shipping a screenshot of a diff.
  await probe(client.send, `(() => {
    const foot = document.querySelector('[data-ui-copilot^="apply-"]');
    if (foot) foot.scrollIntoView({ block: 'center' });
    return !!foot;
  })()`)
  await new Promise(resolve => setTimeout(resolve, 400))
  const shot = await client.send('Page.captureScreenshot', { format: 'png' })
  await writeFile(outPath, Buffer.from(shot.data, 'base64'))
  console.log(`screenshot: ${outPath}`)

  if (policyPath !== undefined) {
    const text = await readFile(policyPath, 'utf8')
    const bashLines = text.split('\n').filter(line => line.includes('bash') || line.includes('decision: deny'))
    console.log(`policy after write: ${bashLines.join(' / ').trim()}`)
  }

  if (terminal === 'applied' && wantUndo) {
    console.log(`undo clicked: ${await clickText(client.send, '撤销这次修改') === true}`)
    const undone = await until(client.send, `document.querySelector('[data-ui-copilot="apply-undone"]') !== null`, 30_000)
    console.log(`undo outcome: ${undone === true ? 'undone' : '(none)'}`)
    await probe(client.send, `(() => {
      const foot = document.querySelector('[data-ui-copilot^="apply-"]');
      if (foot) foot.scrollIntoView({ block: 'center' });
      return !!foot;
    })()`)
    await new Promise(resolve => setTimeout(resolve, 400))
    const undoShot = await client.send('Page.captureScreenshot', { format: 'png' })
    await writeFile(outPath.replace(/\.png$/, '-undo.png'), Buffer.from(undoShot.data, 'base64'))
    console.log(`screenshot: ${outPath.replace(/\.png$/, '-undo.png')}`)
    if (policyPath !== undefined) {
      const text = await readFile(policyPath, 'utf8')
      const bashLines = text.split('\n').filter(line => line.includes('bash') || line.includes('decision:'))
      console.log(`policy after undo: ${bashLines.join(' / ').trim()}`)
    }
  }

  if (terminal === 'rolled-back' && policyPath !== undefined) {
    // The rollback must leave the file exactly as the card found it.
    const text = await readFile(policyPath, 'utf8')
    console.log(`policy after rollback contains "decision: ask": ${text.includes('decision: ask')}`)
  }

  const logs = client.events
    .filter(event => event.method === 'Runtime.consoleAPICalled' || event.method === 'Log.entryAdded')
    .map(event => event.method === 'Runtime.consoleAPICalled'
      ? `[console.${event.params.type}] ${event.params.args.map(arg => arg.value ?? arg.description ?? '').join(' ')}`
      : `[log.${event.params.entry.level}] ${event.params.entry.text}`)
    .filter(line => /ui-copilot|error/i.test(line))
  console.log('--- console (ui-copilot / errors) ---')
  for (const line of logs.slice(0, 12)) console.log(line)
  if (logs.length === 0) console.log('(none)')
} finally {
  client?.close()
  chrome.kill('SIGKILL')
  await rm(profile, { recursive: true, force: true }).catch(() => {})
}
