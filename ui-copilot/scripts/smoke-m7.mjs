/**
 * M7 smoke test: drive the manual gear over CDP, and read the audit line it leaves.
 *
 * What it proves:
 *
 * 1. **the identity comes from the supported place** — the panel logs
 *    `session source=slot`, i.e. the Session id arrived as a standard prop from the
 *    session-scoped slot, not from the DOM fallback;
 * 2. **the editor holds the real document** — the textarea's value is compared with
 *    the file on disk, character for character;
 * 3. **a hand edit goes through the same write path** — saving produces
 *    `✓ 已生效` with the same facts the card shows, and the file on disk changes;
 * 4. **undo still works from the editor**, through the same route;
 * 5. **the write leaves an audit row** — the first screen's activity card shows
 *    `改了规矩` against the policy file, which is what makes the change findable
 *    later.
 *
 * Usage (host must be running):
 *   node scripts/smoke-m7.mjs --url "http://127.0.0.1:3080/?token=..." --policy /tmp/dsh-m3/rbac.yaml
 *
 * @module dsh-plugin-ui-copilot/scripts/smoke-m7
 */

import { spawn } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { parseDocument } from 'yaml'

const PORT = Number(process.env.CDP_PORT ?? 9338)

/** Read `--name value` from argv. */
function arg(name, fallback) {
  const index = process.argv.indexOf(`--${name}`)
  return index === -1 ? fallback : process.argv[index + 1]
}

const targetUrl = arg('url')
const policyPath = arg('policy')
const outPath = arg('out', '/tmp/m7-manual.png')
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

const profile = await mkdtemp(join(tmpdir(), 'chrome-m7-'))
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
  }

  // Into the manual gear.
  await clickText(client.send, '手动挡')
  const editorReady = await until(client.send, `document.querySelector('[data-ui-copilot="manual-editor"]') !== null`, 15_000)
  console.log(`editor rendered: ${editorReady === true}`)

  const shown = await probe(client.send, `document.querySelector('[data-ui-copilot="manual-editor"]').value`)
  const onDisk = policyPath === undefined ? undefined : await readFile(policyPath, 'utf8')
  console.log(`editor shows the file: ${shown === onDisk}`)
  console.log(`editor bytes: ${typeof shown === 'string' ? shown.length : 'n/a'}`)

  // One hand edit: the first `decision: ask` under operator/bash becomes deny.
  const edited = typeof shown === 'string' ? shown.replace('decision: ask', 'decision: deny') : ''
  const applied = await probe(client.send, `(() => {
    const el = document.querySelector('[data-ui-copilot="manual-editor"]');
    if (!el) return false;
    const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set;
    setter.call(el, ${JSON.stringify(edited)});
    el.dispatchEvent(new Event('input', { bubbles: true }));
    return el.value !== '';
  })()`)
  console.log(`edit typed: ${applied === true}`)
  await new Promise(resolve => setTimeout(resolve, 300))

  console.log(`save clicked: ${await clickText(client.send, '保存这次修改') === true}`)
  const outcome = await until(client.send, `(() => {
    if (document.querySelector('[data-ui-copilot="manual-applied"]')) return 'applied';
    if (document.querySelector('[data-ui-copilot="manual-refused"]')) return 'refused';
    if (document.querySelector('[data-ui-copilot="manual-conflict"]')) return 'conflict';
    if (document.querySelector('[data-ui-copilot="manual-rolled-back"]')) return 'rolled-back';
    return '';
  })()`, 30_000)
  console.log(`save outcome: ${outcome ?? '(none)'}`)
  console.log(`foot: ${await probe(client.send, `(() => {
    const node = document.querySelector('[data-ui-copilot="manual-applied"], [data-ui-copilot="manual-refused"]');
    return node ? node.innerText.replace(/\\n+/g, ' | ') : null;
  })()`)}`)

  await probe(client.send, `(() => {
    const node = document.querySelector('[data-ui-copilot="manual-applied"]') ?? document.querySelector('[data-ui-copilot="manual"]');
    // Minimal scroll: the header and the way back must stay in frame.
    if (node) node.scrollIntoView({ block: 'nearest' });
    return !!node;
  })()`)
  await new Promise(resolve => setTimeout(resolve, 400))
  const shot = await client.send('Page.captureScreenshot', { format: 'png' })
  await writeFile(outPath, Buffer.from(shot.data, 'base64'))
  console.log(`screenshot: ${outPath}`)

  if (policyPath !== undefined) {
    const after = await readFile(policyPath, 'utf8')
    console.log(`policy changed on disk: ${after !== onDisk}`)
    console.log(`policy still has its header comment: ${after.includes('# M3 演示用的策略')}`)
  }

  // Undo from the editor.
  console.log(`undo clicked: ${await clickText(client.send, '撤销这次修改') === true}`)
  const undone = await until(client.send, `document.querySelector('[data-ui-copilot="manual-undone"]') !== null`, 30_000)
  console.log(`undo outcome: ${undone === true ? 'undone' : '(none)'}`)
  if (policyPath !== undefined) {
    const restored = await readFile(policyPath, 'utf8')
    console.log(`policy restored byte-for-byte: ${restored === onDisk}`)
  }

  // The audit card: the write must be findable as "someone changed the rules".
  const facts = await probe(client.send, `fetch('/copilot/welcome?lang=zh&sessionId=' + encodeURIComponent(${JSON.stringify(sessionId ?? '')}), { credentials: 'same-origin' }).then(r => r.json()).then(body => JSON.stringify(body.facts?.audit ?? null))`)
  console.log(`audit card facts: ${facts}`)

  await clickText(client.send, '回到向导')
  await clickText(client.send, '回到四张卡')
  await until(client.send, `document.querySelector('[data-ui-copilot="card-grid"]') !== null`, 15_000)
  await clickText(client.send, '今天都发生了什么')
  const auditOpen = await until(client.send, `document.querySelector('[data-ui-copilot="panel"]') !== null`, 10_000)
  console.log(`audit panel opened: ${auditOpen === true}`)
  if (auditOpen === true) {
    console.log(`audit panel text: ${await probe(client.send, `(() => {
      const node = document.querySelector('[data-ui-copilot="panel"]');
      return node ? node.innerText.replace(/\\n+/g, ' | ').slice(0, 400) : null;
    })()`)}`)
    const auditShot = await client.send('Page.captureScreenshot', { format: 'png' })
    await writeFile(outPath.replace(/\.png$/, '-audit.png'), Buffer.from(auditShot.data, 'base64'))
    console.log(`screenshot: ${outPath.replace(/\.png$/, '-audit.png')}`)
  }

  const logs = client.events
    .filter(event => event.method === 'Runtime.consoleAPICalled')
    .map(event => event.params.args.map(item => item.value ?? item.description ?? '').join(' '))
    .filter(line => /ui-copilot/.test(line))
  console.log('--- console (ui-copilot) ---')
  for (const line of logs.slice(0, 10)) console.log(line)
  if (logs.length === 0) console.log('(none)')
} finally {
  client?.close()
  chrome.kill('SIGKILL')
  await rm(profile, { recursive: true, force: true }).catch(() => {})
}
