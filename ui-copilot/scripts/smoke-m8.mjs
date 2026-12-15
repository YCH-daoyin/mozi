/**
 * M8 smoke test: the screens that speak first.
 *
 * Three things this drives, none of which needs the model:
 *
 * 1. **the proactive card** — with a policy that leaves the default open, the panel
 *    opens with the risk already said out loud (`data-ui-copilot="nudge"`), instead
 *    of waiting for someone to ask "是不是有问题";
 * 2. **the veteran hint** — with three writes in `localStorage`, the same panel greets
 *    a returning user differently; the counter is seeded here rather than by driving
 *    three real writes, because the point is the *screen*, not the counter (which has
 *    unit tests);
 * 3. **the editor with a gutter** — line numbers match the document, and the caret's
 *    line is marked; then a save + undo, to read the audit row back with business
 *    names (`管理员`) and the gear (`手动修改`).
 *
 * Usage (host must be running):
 *   node scripts/smoke-m8.mjs --url "http://127.0.0.1:3080/?token=..." --policy /tmp/dsh-m3/rbac.yaml
 *
 * @module dsh-plugin-ui-copilot/scripts/smoke-m8
 */

import { spawn } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { parseDocument } from 'yaml'

const PORT = Number(process.env.CDP_PORT ?? 9339)

/** Read `--name value` from argv. */
function arg(name, fallback) {
  const index = process.argv.indexOf(`--${name}`)
  return index === -1 ? fallback : process.argv[index + 1]
}

const targetUrl = arg('url')
const policyPath = arg('policy')
const outPath = arg('out', '/tmp/m8-nudge.png')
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

/** Shoot the current viewport. */
async function shoot(client, file) {
  const shot = await client.send('Page.captureScreenshot', { format: 'png' })
  await writeFile(file, Buffer.from(shot.data, 'base64'))
  console.log(`screenshot: ${file}`)
}

const profile = await mkdtemp(join(tmpdir(), 'chrome-m8-'))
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
  await client.send('Log.enable')
  await client.send('Page.navigate', { url: targetUrl })

  await until(client.send, `document.body.innerText.includes('新会话')`, 40_000)
  await clickText(client.send, '新会话')
  await until(client.send, `document.querySelector('button[aria-label="发送消息"]') !== null`, 30_000)
  await new Promise(resolve => setTimeout(resolve, 3_000))
  console.log(`panel opened: ${await openCopilot(client.send) === true}`)
  console.log(`welcome rendered: ${await until(client.send, `document.querySelector('[data-ui-copilot="welcome"]') !== null`, 40_000) === true}`)

  const sessionId = await probe(client.send, `(() => {
    const node = document.querySelector('[data-ui-copilot="welcome"]');
    const host = node && node.closest('[data-sidebar-right-session]');
    return host ? host.getAttribute('data-sidebar-right-session') : null;
  })()`)
  if (policyPath !== undefined && typeof sessionId === 'string' && sessionId !== '') {
    await mapSessionToAdmin(policyPath, sessionId)
    console.log(`policy: mapped ${sessionId} → admin`)
    await new Promise(resolve => setTimeout(resolve, 900))
    // Re-read the facts so the nudge reflects the document we just wrote.
    await clickText(client.send, '再试一次')
    await new Promise(resolve => setTimeout(resolve, 1_200))
  }

  // 1. The risk, said without being asked.
  const nudge = await until(client.send, `document.querySelector('[data-ui-copilot="nudge"]') !== null`, 15_000)
  console.log(`nudge shown: ${nudge === true}`)
  console.log(`nudge text: ${await probe(client.send, `(() => {
    const node = document.querySelector('[data-ui-copilot="nudge"]');
    return node ? node.innerText.replace(/\\n+/g, ' | ') : null;
  })()`)}`)
  console.log(`nudge tone: ${await probe(client.send, `(() => {
    const node = document.querySelector('[data-ui-copilot="nudge"]');
    return node ? node.getAttribute('data-tone') : null;
  })()`)}`)
  await shoot(client, outPath)

  // 2. A returning user gets a different opening line.
  await probe(client.send, `window.localStorage.setItem('ui-copilot.progress', JSON.stringify({ writes: 3, firstSeenAt: Date.now(), dismissedRisk: '', veteranDismissed: false }))`)
  await client.send('Page.reload')
  await until(client.send, `document.body.innerText.includes('新会话')`, 40_000)
  await clickText(client.send, '新会话')
  await until(client.send, `document.querySelector('button[aria-label="发送消息"]') !== null`, 30_000)
  await new Promise(resolve => setTimeout(resolve, 3_000))
  await openCopilot(client.send)
  const veteran = await until(client.send, `document.querySelector('[data-ui-copilot="veteran"]') !== null`, 30_000)
  console.log(`veteran hint shown: ${veteran === true}`)
  console.log(`veteran text: ${await probe(client.send, `(() => {
    const node = document.querySelector('[data-ui-copilot="veteran"]');
    return node ? node.innerText.replace(/\\n+/g, ' | ') : null;
  })()`)}`)
  await shoot(client, outPath.replace(/\.png$/, '-veteran.png'))

  // 3. The editor: gutter, caret band, then a save the audit card can show off.
  await clickText(client.send, '手动挡')
  const editorReady = await until(client.send, `document.querySelector('[data-ui-copilot="manual-editor"]') !== null`, 15_000)
  console.log(`editor rendered: ${editorReady === true}`)

  const gutter = await probe(client.send, `(() => {
    const numbers = document.querySelectorAll('[data-ui-copilot="manual-frame"] [class*="lineNo"]');
    const text = document.querySelector('[data-ui-copilot="manual-editor"]').value;
    return JSON.stringify({
      numbers: numbers.length,
      lines: text.split('\\n').length,
      last: numbers.length ? numbers[numbers.length - 1].textContent : null,
      current: [...numbers].filter(n => n.getAttribute('data-current') === 'true').length,
    });
  })()`)
  console.log(`gutter: ${gutter}`)

  // Put the caret on line 12 **with a real mouse click**: a synthetic `select` event
  // does not reach React's handler, and a check that only works in the test would be
  // a check that proves nothing about the editor.
  const target = await probe(client.send, `(() => {
    const el = document.querySelector('[data-ui-copilot="manual-editor"]');
    const box = el.getBoundingClientRect();
    return JSON.stringify({ x: Math.round(box.left + 40), y: Math.round(box.top + 12 + 11 * 22 + 11) });
  })()`)
  const point = JSON.parse(target)
  for (const type of ['mousePressed', 'mouseReleased']) {
    await client.send('Input.dispatchMouseEvent', { type, x: point.x, y: point.y, button: 'left', clickCount: 1 })
  }
  await new Promise(resolve => setTimeout(resolve, 400))
  console.log(`caret line marked: ${await probe(client.send, `(() => {
    const current = [...document.querySelectorAll('[data-ui-copilot="manual-frame"] [class*="lineNo"]')]
      .filter(n => n.getAttribute('data-current') === 'true')
      .map(n => n.textContent);
    const band = document.querySelector('[data-ui-copilot="manual-frame"] [class*="band"]');
    return JSON.stringify({ current, bandTransform: band ? band.style.transform : null });
  })()`)}`)
  await shoot(client, outPath.replace(/\.png$/, '-editor.png'))

  // A hand edit, so the audit row has business names to show.
  if (policyPath !== undefined) {
    const before = await readFile(policyPath, 'utf8')
    const edited = before.replace('decision: ask', 'decision: deny')
    await probe(client.send, `(() => {
      const el = document.querySelector('[data-ui-copilot="manual-editor"]');
      const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set;
      setter.call(el, ${JSON.stringify(edited)});
      el.dispatchEvent(new Event('input', { bubbles: true }));
      return true;
    })()`)
    await new Promise(resolve => setTimeout(resolve, 300))
    await clickText(client.send, '保存这次修改')
    const applied = await until(client.send, `document.querySelector('[data-ui-copilot="manual-applied"]') !== null`, 30_000)
    console.log(`manual save applied: ${applied === true}`)

    const sessionIdNow = await probe(client.send, `(() => {
      const node = document.querySelector('[data-ui-copilot="manual"]');
      const host = node && node.closest('[data-sidebar-right-session]');
      return host ? host.getAttribute('data-sidebar-right-session') : null;
    })()`)
    const facts = await probe(client.send, `fetch('/copilot/welcome?lang=zh&sessionId=' + encodeURIComponent(${JSON.stringify(sessionIdNow ?? '')}), { credentials: 'same-origin' }).then(r => r.json()).then(body => JSON.stringify(body.facts?.audit?.items?.[0] ?? null))`)
    console.log(`newest audit entry: ${facts}`)

    await clickText(client.send, '撤销这次修改')
    const undone = await until(client.send, `document.querySelector('[data-ui-copilot="manual-undone"]') !== null`, 30_000)
    console.log(`undo: ${undone === true}`)
    console.log(`file restored: ${(await readFile(policyPath, 'utf8')) === before}`)
  }

  // The audit card, with names on it.
  await clickText(client.send, '回到向导')
  await clickText(client.send, '回到四张卡')
  await until(client.send, `document.querySelector('[data-ui-copilot="card-grid"]') !== null`, 15_000)
  await clickText(client.send, '今天都发生了什么')
  const auditOpen = await until(client.send, `document.querySelector('[data-ui-copilot="panel"]') !== null`, 10_000)
  if (auditOpen === true) {
    console.log(`audit panel text: ${await probe(client.send, `(() => {
      const node = document.querySelector('[data-ui-copilot="panel"]');
      return node ? node.innerText.replace(/\\n+/g, ' | ').slice(0, 400) : null;
    })()`)}`)
    await shoot(client, outPath.replace(/\.png$/, '-audit.png'))
  }

  const logs = client.events
    .filter(event => event.method === 'Runtime.consoleAPICalled')
    .map(event => event.params.args.map(item => item.value ?? item.description ?? '').join(' '))
    .filter(line => /ui-copilot/.test(line))
  console.log('--- console (ui-copilot) ---')
  for (const line of logs.slice(0, 10)) console.log(line)
} finally {
  client?.close()
  chrome.kill('SIGKILL')
  await rm(profile, { recursive: true, force: true }).catch(() => {})
}
