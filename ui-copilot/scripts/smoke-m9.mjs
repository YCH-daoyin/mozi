/**
 * M9 smoke test: the panel that reads the room — pointer, keyboard, and touch.
 *
 * What it drives, all of it for real except the two things noted below:
 *
 * 1. **keyboard** — the policy card is focused for 2.3 s (the Tab landing, emulated
 *    with `focus()` because the handler is the same event), and the sentence appears
 *    without a mouse ever touching it;
 * 2. **×** — the refusal is recorded, and the same subject stays quiet;
 * 3. **touch** — a 1.2 s long-press is recorded at the touch threshold, and because the
 *    subject is silenced it does **not** produce a second sentence (both facts at once);
 * 4. **pointer below threshold** — a 1 s hover records nothing;
 * 5. **budget** — two look-and-leave visits earn a sentence with a number in it;
 * 6. **plan** — an abandoned card earns a gentler opening line next time, and typing
 *    makes it get out of the way (seeded, because a real abandoned card needs a model
 *    call and the point here is the surface);
 * 7. **clearing** — after a write lands, the hesitation about that subject is gone.
 *
 * Usage (host must be running):
 *   node scripts/smoke-m9.mjs --url "http://127.0.0.1:3080/?token=..." --policy /tmp/dsh-m3/rbac.yaml
 *
 * @module dsh-plugin-ui-copilot/scripts/smoke-m9
 */

import { spawn } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { parseDocument } from 'yaml'

const PORT = Number(process.env.CDP_PORT ?? 9340)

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
const outPath = arg('out', '/tmp/m9-hint.png')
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

/** The centre of a card, found by its title. */
async function cardBox(send, title) {
  const raw = await probe(send, `(() => {
    const node = [...document.querySelectorAll('[data-ui-copilot="card-grid"] button')]
      .find(b => (b.textContent || '').includes(${JSON.stringify(title)}));
    if (node === undefined) return null;
    const rect = node.getBoundingClientRect();
    return JSON.stringify({ x: Math.round(rect.left + rect.width / 2), y: Math.round(rect.top + rect.height / 2) });
  })()`)
  return raw === null || raw === undefined ? null : JSON.parse(raw)
}

/** The hint currently on screen, as `{ kind, text }` or null. */
async function currentHint(send) {
  const raw = await probe(send, `(() => {
    const node = document.querySelector('[data-ui-copilot="hint"]');
    return node === null ? null : JSON.stringify({ kind: node.getAttribute('data-kind'), text: node.innerText.replace(/\\n+/g, ' | ') });
  })()`)
  return raw === null || raw === undefined ? null : JSON.parse(raw)
}

/** One card's tally, straight out of the browser's own storage. */
async function senseCard(send, kind) {
  const raw = await probe(send, `(() => {
    const sense = JSON.parse(window.localStorage.getItem('ui-copilot.sense') || '{}');
    return JSON.stringify(sense.cards?.[${JSON.stringify(kind)}] ?? null);
  })()`)
  return raw === null || raw === undefined ? null : JSON.parse(raw)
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

const profile = await mkdtemp(join(tmpdir(), 'chrome-m9-'))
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
  // Headless pages are "not focused" by default, and Chromium then suppresses
  // focus/blur entirely: `activeElement` moves but no event reaches the component.
  // Without this, the keyboard check below measures nothing.
  await client.send('Emulation.setFocusEmulationEnabled', { enabled: true })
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
    await new Promise(resolve => setTimeout(resolve, 900))
  }

  console.log(`hint on first look: ${JSON.stringify(await currentHint(client.send))}`)

  // ── 1. keyboard: focus the policy card for 2.3 s, no mouse involved ────────
  await probe(client.send, `(() => {
    const node = [...document.querySelectorAll('[data-ui-copilot="card-grid"] button')]
      .find(b => (b.textContent || '').includes('帮我定几条规矩'));
    if (node === undefined) return false;
    node.focus();
    return true;
  })()`)
  await new Promise(resolve => setTimeout(resolve, 2_300))
  await probe(client.send, `document.activeElement?.blur()`)
  const keyboardHint = await until(client.send, `document.querySelector('[data-ui-copilot="hint"][data-kind="policy"]') !== null`, 8_000)
  const keyboardTally = await senseCard(client.send, 'policy')
  check('keyboard dwell (2.3 s) is recorded', keyboardTally?.dwells === 1, JSON.stringify(keyboardTally))
  check('keyboard dwell earns the policy hint', keyboardHint === true)
  console.log(`hint text: ${JSON.stringify(await currentHint(client.send))}`)
  if (keyboardHint === true) await shoot(client, outPath)

  // ── 2. the × is the one and only refusal ───────────────────────────────────
  await probe(client.send, `(() => {
    const node = document.querySelector('[data-ui-copilot="hint"] [aria-label]');
    if (node) node.click();
    return !!node;
  })()`)
  await new Promise(resolve => setTimeout(resolve, 600))
  console.log(`after ×: ${JSON.stringify(await currentHint(client.send))}`)
  console.log(`quiet: ${await probe(client.send, `window.localStorage.getItem('ui-copilot.quiet')`)}`)

  // ── 3. touch: a 1.2 s long-press counts, but the subject is silenced ───────
  await client.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 1 })
  const policyBox = await cardBox(client.send, '帮我定几条规矩')
  if (policyBox !== null) {
    await client.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: policyBox.x, y: policyBox.y }] })
    await new Promise(resolve => setTimeout(resolve, 1_250))
    await client.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  }
  await new Promise(resolve => setTimeout(resolve, 700))
  await client.send('Emulation.setTouchEmulationEnabled', { enabled: false })
  const touchTally = await senseCard(client.send, 'policy')
  check('touch long-press (1.2 s) is recorded at its own threshold', touchTally?.dwells === 2, JSON.stringify(touchTally))
  check('a silenced kind does not speak twice', (await currentHint(client.send)) === null)
  // A long press on a button also opens it; come back to the grid if it did.
  await clickText(client.send, '回到四张卡')
  await until(client.send, `document.querySelector('[data-ui-copilot="card-grid"]') !== null`, 8_000)

  // ── 4. pointer below threshold records nothing ────────────────────────────
  const before = await senseCard(client.send, 'policy')
  await probe(client.send, `(() => {
    const node = [...document.querySelectorAll('[data-ui-copilot="card-grid"] button')]
      .find(b => (b.textContent || '').includes('帮我定几条规矩'));
    node?.dispatchEvent(new PointerEvent('pointerenter', { bubbles: true, pointerType: 'mouse' }));
    return true;
  })()`)
  await new Promise(resolve => setTimeout(resolve, 1_000))
  await probe(client.send, `(() => {
    const node = [...document.querySelectorAll('[data-ui-copilot="card-grid"] button')]
      .find(b => (b.textContent || '').includes('帮我定几条规矩'));
    node?.dispatchEvent(new PointerEvent('pointerleave', { bubbles: true, pointerType: 'mouse' }));
    return true;
  })()`)
  await new Promise(resolve => setTimeout(resolve, 400))
  const after = await senseCard(client.send, 'policy')
  check('pointer 1.0 s is below threshold and adds nothing', before.dwells === after.dwells, `${before.dwells} → ${after.dwells}`)

  // ── 5. budget: two look-and-leave visits ──────────────────────────────────
  for (let visit = 1; visit <= 2; visit += 1) {
    await clickText(client.send, '看看今天花了多少')
    await until(client.send, `document.querySelector('[data-ui-copilot="panel"]') !== null`, 8_000)
    await new Promise(resolve => setTimeout(resolve, 700))
    await clickText(client.send, '回到四张卡')
    await until(client.send, `document.querySelector('[data-ui-copilot="card-grid"]') !== null`, 8_000)
    await new Promise(resolve => setTimeout(resolve, 700))
    console.log(`budget visit ${visit} done`)
  }
  console.log(`budget tally: ${JSON.stringify(await senseCard(client.send, 'budget'))}`)
  console.log(`quiet before budget hint: ${await probe(client.send, `window.localStorage.getItem('ui-copilot.quiet')`)}`)
  const budgetHint = await until(client.send, `document.querySelector('[data-ui-copilot="hint"][data-kind="budget"]') !== null`, 8_000)
  check('two quiet budget visits earn a hint', budgetHint === true)
  console.log(`hint text: ${JSON.stringify(await currentHint(client.send))}`)
  if (budgetHint === true) await shoot(client, outPath.replace(/\.png$/, '-budget.png'))
  await probe(client.send, `document.querySelector('[data-ui-copilot="hint"] [aria-label]')?.click()`)
  await new Promise(resolve => setTimeout(resolve, 500))

  // ── 6. an abandoned plan gets a gentler opening line ──────────────────────
  await probe(client.send, `(() => {
    const key = 'ui-copilot.sense';
    const raw = JSON.parse(window.localStorage.getItem(key) || '{}');
    raw.planAbandons = [Date.now() - 60_000];
    window.localStorage.setItem(key, JSON.stringify(raw));
    return true;
  })()`)
  await client.send('Page.reload')
  await until(client.send, `document.body.innerText.includes('新会话')`, 40_000)
  await clickText(client.send, '新会话')
  await until(client.send, `document.querySelector('button[aria-label="发送消息"]') !== null`, 30_000)
  await new Promise(resolve => setTimeout(resolve, 3_000))
  await openCopilot(client.send)
  await until(client.send, `document.querySelector('[data-ui-copilot="welcome"]') !== null`, 30_000)
  await probe(client.send, `(() => {
    const entry = document.querySelector('[data-ui-copilot="plan-entry"]');
    if (entry) entry.click();
    return !!entry;
  })()`)
  const planHint = await until(client.send, `document.querySelector('[data-ui-copilot="hint"][data-kind="plan"]') !== null`, 10_000)
  check('an abandoned plan is remembered on reopen', planHint === true)
  console.log(`hint text: ${JSON.stringify(await currentHint(client.send))}`)
  if (planHint === true) await shoot(client, outPath.replace(/\.png$/, '-plan.png'))

  await probe(client.send, `(() => { const el = document.querySelector('[data-ui-copilot="plan-view"] input'); if (el) el.focus(); return !!el })()`)
  await client.send('Input.insertText', { text: '运维' })
  await new Promise(resolve => setTimeout(resolve, 500))
  check('typing silences hints', (await currentHint(client.send)) === null)

  // ── 7. a write forgets the hesitation it just resolved ────────────────────
  if (policyPath !== undefined) {
    const seeded = await probe(client.send, `(() => {
      const key = 'ui-copilot.sense';
      const raw = JSON.parse(window.localStorage.getItem(key) || '{}');
      raw.cards = raw.cards || {};
      raw.cards.policy = { opens: 3, quietCloses: 2, dwells: 4, lastAt: Date.now() };
      raw.planAbandons = [Date.now() - 60_000];
      window.localStorage.setItem(key, JSON.stringify(raw));
      return JSON.stringify(raw.cards.policy);
    })()`)
    console.log(`seeded hesitation: ${seeded}`)

    await clickText(client.send, '← 回去')
    await clickText(client.send, '手动挡')
    const editorReady = await until(client.send, `document.querySelector('[data-ui-copilot="manual-editor"]') !== null`, 15_000)
    console.log(`editor rendered: ${editorReady === true}`)
    const onDisk = await readFile(policyPath, 'utf8')
    const shown = await probe(client.send, `document.querySelector('[data-ui-copilot="manual-editor"]').value`)
    const edited = typeof shown === 'string' ? shown.replace('decision: ask', 'decision: deny') : ''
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
    // The evidence the review asked for: the raw store, read straight out of the
    // browser after the write landed.
    const stored = await probe(client.send, `window.localStorage.getItem('ui-copilot.sense')`)
    console.log(`sense store after write: ${stored}`)
    const afterWrite = await senseCard(client.send, 'policy')
    check('a landed write zeroes the hesitation it resolved', afterWrite?.dwells === 0 && afterWrite?.opens === 0, JSON.stringify(afterWrite))
    const abandons = await probe(client.send, `(() => {
      const sense = JSON.parse(window.localStorage.getItem('ui-copilot.sense') || '{}');
      return JSON.stringify({ planAbandons: sense.planAbandons ?? null, chooseAbandons: sense.chooseAbandons ?? null });
    })()`)
    check('and forgets the abandoned plan', abandons.includes('"planAbandons":[]'), abandons)

    await clickText(client.send, '撤销这次修改')
    const undone = await until(client.send, `document.querySelector('[data-ui-copilot="manual-undone"]') !== null`, 30_000)
    console.log(`undo: ${undone === true}`)
    check('undo restores the file byte-for-byte', (await readFile(policyPath, 'utf8')) === onDisk)
  }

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

console.log(failures.length === 0 ? '\nALL CHECKS PASSED' : `\nFAILED: ${failures.join('; ')}`)
if (failures.length > 0) process.exitCode = 1
