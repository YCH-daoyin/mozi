/**
 * M17a smoke: the shell — two regions, and four cards re-homed.
 *
 * What it drives:
 *
 * 1. the shop is what you see first, and it has **two shelves** (experts, teams);
 * 2. the factory has rooms, and the old four cards live in two of them —
 *    quality (rules, health, audit) and finance (the ledger);
 * 3. nothing was lost in the move: every card still opens its panel;
 * 4. the assembly room says what it is (a placeholder), and "not on the shelf"
 *    leads there.
 *
 * Usage (host must be running):
 *   node scripts/smoke-shell.mjs --url "http://127.0.0.1:3080/?token=..." --policy /tmp/dsh-m3/rbac.yaml
 *
 * @module dsh-plugin-ui-copilot/scripts/smoke-shell
 */

import { spawn } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { parseDocument } from 'yaml'

const PORT = Number(process.env.CDP_PORT ?? 9345)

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

async function click(send, selector) {
  return probe(send, `(() => { const node = document.querySelector(${JSON.stringify(selector)}); if (node) node.click(); return !!node })()`)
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
  const shot = await client.send('Page.captureScreenshot', { format: 'png' })
  await writeFile(file, Buffer.from(shot.data, 'base64'))
  console.log(`screenshot: ${file}`)
}

const profile = await mkdtemp(join(tmpdir(), 'chrome-shell-'))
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

  const sessionId = await until(client.send, `(() => {
    const node = document.querySelector('[data-sidebar-right-session]');
    return node ? node.getAttribute('data-sidebar-right-session') : null;
  })()`, 40_000)
  if (policyPath !== undefined && typeof sessionId === 'string' && sessionId !== '') {
    await mapSessionToAdmin(policyPath, sessionId)
    await new Promise(resolve => setTimeout(resolve, 900))
  }

  // 1. the shop is the landing, with two shelves
  const store = await until(client.send, `document.querySelector('[data-ui-copilot="store"]') !== null`, 30_000)
  check('the shop is what you see first', store === true)
  check('shelf A is for experts', (await probe(client.send, `document.querySelector('[data-ui-copilot="shelf-experts"]') !== null`)) === true)
  check('shelf B is for teams', (await probe(client.send, `document.querySelector('[data-ui-copilot="shelf-teams"]') !== null`)) === true)
  check('placeholders admit they are empty', (await probe(client.send, `document.body.innerText.includes('待上架')`)) === true)
  check('and there is a way to the factory', (await probe(client.send, `document.querySelector('[data-ui-copilot="store-to-factory"]') !== null`)) === true)
  await shoot(client, join(outDir, 'm17a-store.png'))

  // 2. the factory: quality desk owns the rules, health and audit
  await click(client.send, '[data-ui-copilot="nav-factory"]')
  const quality = await until(client.send, `document.querySelector('[data-ui-copilot="nav-room-quality"]') !== null`, 15_000)
  check('the factory has rooms', quality === true)
  const qualityText = await probe(client.send, `document.querySelector('[data-ui-copilot="welcome"]')?.innerText ?? ''`)
  check('quality desk shows the rules card', qualityText.includes('帮我定几条规矩'))
  check('and the health card', qualityText.includes('现在有什么不妥吗'))
  check('and the audit card', qualityText.includes('今天都发生了什么'))
  check('quality desk does not show the ledger', !qualityText.includes('看看今天花了多少'))
  await shoot(client, join(outDir, 'm17a-quality.png'))

  // 3. finance: the ledger moved here, the board too
  await click(client.send, '[data-ui-copilot="nav-room-finance"]')
  await until(client.send, `document.body.innerText.includes('财务室')`, 10_000)
  const financeText = await probe(client.send, `document.querySelector('[data-ui-copilot="welcome"]')?.innerText ?? ''`)
  check('finance shows the ledger card', financeText.includes('看看今天花了多少'))
  check('finance does not show the rules card', !financeText.includes('帮我定几条规矩'))
  check('and the board keeps a door here', (await probe(client.send, `document.querySelector('[data-ui-copilot="board-entry"]') !== null`)) === true)
  await shoot(client, join(outDir, 'm17a-finance.png'))

  // 4. nothing was lost: the card still opens its panel
  await clickText(client.send, '看看今天花了多少')
  const panel = await until(client.send, `document.querySelector('[data-ui-copilot="panel"]') !== null`, 10_000)
  check('the moved card still opens its panel', panel === true)
  await clickText(client.send, '回到财务室')
  await new Promise(resolve => setTimeout(resolve, 500))

  // 5. the assembly room is honest about being a placeholder
  await click(client.send, '[data-ui-copilot="nav-room-assembly"]')
  const assembly = await until(client.send, `document.querySelector('[data-ui-copilot="assembly"]') !== null`, 10_000)
  check('assembly says what it is not yet', assembly === true)
  check('and names the next step', (await probe(client.send, `document.querySelector('[data-ui-copilot="assembly"]')?.innerText.includes('下一步')`)) === true)
  await shoot(client, join(outDir, 'm17a-assembly.png'))

  // 6. the raw file is still reachable — now as a factory room
  await click(client.send, '[data-ui-copilot="nav-room-manual"]')
  const manual = await until(client.send, `document.querySelector('[data-ui-copilot="manual"]') !== null && document.querySelector('[data-ui-copilot="manual-editor"]') !== null`, 20_000)
  check('the raw policy file is a room, not a mode switch', manual === true)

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
