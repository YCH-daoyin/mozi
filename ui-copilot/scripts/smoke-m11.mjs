/**
 * M10 smoke test: from "有几条规矩是摆设" to the rules actually gone.
 *
 * The whole chain, driven through the real UI:
 *
 * 1. the panel notices two dead rules and says so without being asked;
 * 2. its offer opens the policy card, whose suggestion button now carries a
 *    **pre-parsed action** — no model call, so the card cannot come back as a
 *    refusal because of phrasing;
 * 3. the card lists both removals, and its impact table says nothing will change
 *    (which is the entire justification for touching the file);
 * 4. writing reuses the M6 path: backup, atomic replace, reload verification,
 *    rollback on failure — plus one new guard, "this batch must change no verdict";
 * 5. the decorations are gone from the file, the audit trail has one row per rule,
 *    and undo puts them back byte for byte.
 *
 * Usage (host must be running, policy prepared with two dead rules):
 *   node scripts/smoke-m11.mjs --url "http://127.0.0.1:3080/?token=..." --policy /tmp/dsh-m3/rbac.yaml
 *
 * @module dsh-plugin-ui-copilot/scripts/smoke-m11
 */

import { spawn } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { parseDocument } from 'yaml'

const PORT = Number(process.env.CDP_PORT ?? 9344)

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
const outPath = arg('out', '/tmp/m11-card.png')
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

const profile = await mkdtemp(join(tmpdir(), 'chrome-m11-'))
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
  const before = policyPath === undefined ? '' : await readFile(policyPath, 'utf8')
  console.log(`decorations before: ${(before.match(/永远不会执行/g) ?? []).length} reason line(s), ${(before.match(/- tool: read/g) ?? []).length} read rule(s)`)

  // 1. the offer on the grid
  const nudge = await until(client.send, `document.querySelector('[data-ui-copilot="nudge"]') !== null`, 15_000)
  console.log(`nudge: ${nudge === true} — ${await probe(client.send, `document.querySelector('[data-ui-copilot="nudge"]')?.innerText.replace(/\\n+/g, ' | ')`)}`)

  // 2. its action opens the policy card
  await clickText(client.send, '看看是哪几条')
  await until(client.send, `document.querySelector('[data-ui-copilot="panel"]') !== null`, 10_000)

  // 3. the suggestion button carries a pre-parsed action
  console.log(`suggestion clicked: ${await clickText(client.send, '要我这么改吗') === true}`)
  const card = await until(client.send, `document.querySelector('[data-ui-copilot="plan-card"]') !== null`, 30_000)
  console.log(`cleanup card rendered: ${card === true}`)
  console.log(`headline: ${await probe(client.send, `document.querySelector('[data-ui-copilot="plan-card"] h3')?.textContent`)}`)
  console.log(`diff lines: ${await probe(client.send, `document.querySelectorAll('[data-ui-copilot="diff"] [data-kind]').length`)}`)
  console.log(`diff paths: ${await probe(client.send, `document.querySelector('[data-ui-copilot="diff"]')?.innerText.replace(/\\n+/g, ' | ').slice(0, 200)`)}`)
  console.log(`impact rows: ${await probe(client.send, `document.querySelectorAll('[data-ui-copilot="impact-row"]').length`)}`)
  console.log(`confidence line: ${await probe(client.send, `(() => {
    const node = document.querySelector('[data-ui-copilot="plan-card"]');
    const hit = node ? node.innerText.match(/(模型对我这句理解有多确定[^\n]*|这条是按你点的那个动作直接算出来的[^\n]*)/) : null;
    return hit ? hit[0] : null;
  })()`)}`)
  const confidenceLine = await probe(client.send, `(() => {
    const node = document.querySelector('[data-ui-copilot="plan-card"]');
    const hit = node ? node.innerText.match(/(模型对我这句理解有多确定[^\n]*|这条是按你点的那个动作直接算出来的[^\n]*)/) : null;
    return hit ? hit[0] : null;
  })()`)
  check('the card carries no invented percentage', !(await probe(client.send, `document.querySelector('[data-ui-copilot="plan-card"]')?.innerText.includes('50%')`)), confidenceLine)
  console.log(`impact note: ${await probe(client.send, `(() => {
    const node = document.querySelector('[data-ui-copilot="plan-card"]');
    return node ? (node.innerText.match(/没有任何组合的结论会变[^\\n]*/) ?? [''])[0] : '';
  })()`)}`)
  await probe(client.send, `document.querySelector('[data-ui-copilot="plan-card"]')?.scrollIntoView({ block: 'start' })`)
  await new Promise(resolve => setTimeout(resolve, 400))
  await shoot(client, outPath)

  // 4. write it
  console.log(`write clicked: ${await clickText(client.send, '写入这条') === true}`)
  const applied = await until(client.send, `document.querySelector('[data-ui-copilot="apply-applied"]') !== null`, 30_000)
  check('the batch lands', applied === true)
  console.log(`foot: ${await probe(client.send, `document.querySelector('[data-ui-copilot="apply-applied"]')?.innerText.replace(/\\n+/g, ' | ')`)}`)
  await probe(client.send, `document.querySelector('[data-ui-copilot="apply-applied"]')?.scrollIntoView({ block: 'center' })`)
  await new Promise(resolve => setTimeout(resolve, 400))
  await shoot(client, outPath.replace(/\.png$/, '-applied.png'))

  if (policyPath !== undefined) {
    const after = await readFile(policyPath, 'utf8')
    check('both decorations are gone from the file', (after.match(/- tool: read/g) ?? []).length === 3, `${(after.match(/- tool: read/g) ?? []).length} read rule(s) left`)
    check('the header comment survives the batch', after.includes('# M3 演示用的策略'))
  }

  // 5. the audit trail has one row per removed rule
  const audit = await probe(client.send, `fetch('/copilot/welcome?lang=zh&sessionId=' + encodeURIComponent(${JSON.stringify(sessionId ?? '')}), { credentials: 'same-origin' }).then(r => r.json()).then(body => JSON.stringify((body.facts?.audit?.items ?? []).slice(0, 4)))`)
  check('the audit trail has one row per removed rule', (JSON.parse(audit) ?? []).length >= 2, audit)

  // 6. undo puts them back
  console.log(`undo clicked: ${await clickText(client.send, '撤销这次修改') === true}`)
  const undone = await until(client.send, `document.querySelector('[data-ui-copilot="apply-undone"]') !== null`, 30_000)
  console.log(`undo: ${undone === true}`)
  if (policyPath !== undefined) {
    check('undo restores the file byte-for-byte', (await readFile(policyPath, 'utf8')) === before)
  }

  // 7. the manual gear marks the same rules, and follows typing
  await clickText(client.send, '手动挡')
  const editorReady = await until(client.send, `document.querySelector('[data-ui-copilot="manual-editor"]') !== null`, 15_000)
  console.log(`editor rendered: ${editorReady === true}`)
  await new Promise(resolve => setTimeout(resolve, 900))
  const marked = await probe(client.send, `(() => {
    const dead = [...document.querySelectorAll('[data-ui-copilot="manual-frame"] [data-dead="true"]')];
    return JSON.stringify({
      lines: dead.map(node => node.textContent),
      titles: dead.map(node => node.getAttribute('title')),
      note: document.querySelector('[data-ui-copilot="manual-dead"]')?.innerText ?? null,
    });
  })()`)
  console.log(`gutter marks: ${marked}`)
  const parsedMarks = JSON.parse(marked)
  check('the gutter marks both dead rules', parsedMarks.lines.length === 2, parsedMarks.lines.join(','))
  check('the marker explains itself on hover', parsedMarks.titles.every(title => typeof title === 'string' && title.includes('永远不会命中')))
  await shoot(client, outPath.replace(/\.png$/, '-marks.png'))

  // type a brand-new decoration: the marker should arrive without a save
  // The expression is built without any backslash escapes: this string is itself a
  // template literal, so a `\n` here would reach the page as a real newline and turn
  // the injected source into a syntax error (learned the hard way).
  const typed = await probe(client.send, `(() => {
    const el = document.querySelector('[data-ui-copilot="manual-editor"]');
    const nl = String.fromCharCode(10);
    const anchor = '      - tool: write' + nl + '        decision: ask';
    const added = nl + '      - tool: read' + nl + '        decision: deny';
    const original = el.value;
    const text = original.replace(anchor, anchor + added);
    const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set;
    setter.call(el, text);
    el.dispatchEvent(new Event('input', { bubbles: true }));
    return JSON.stringify({ changed: text !== original, before: original.length, after: text.length });
  })()`)
  console.log(`typing applied: ${typed}`)
  await new Promise(resolve => setTimeout(resolve, 1_200))
  const afterTyping = await probe(client.send, `JSON.stringify({
    marks: document.querySelectorAll('[data-ui-copilot="manual-frame"] [data-dead="true"]').length,
    note: document.querySelector('[data-ui-copilot="manual-dead"]')?.innerText ?? null,
  })`)
  console.log(`after typing a new dead rule: ${afterTyping}`)
  check('a freshly typed dead rule gets marked without a save', JSON.parse(afterTyping).marks === 3, afterTyping)

  const logs = client.events
    .filter(event => event.method === 'Runtime.consoleAPICalled' || event.method === 'Runtime.exceptionThrown')
    .map(event => event.method === 'Runtime.exceptionThrown'
      ? `[exception] ${JSON.stringify(event.params.exceptionDetails.exception?.description ?? event.params.exceptionDetails.text).slice(0, 200)}`
      : `[console.${event.params.type}] ${event.params.args.map(item => item.value ?? item.description ?? '').join(' ').slice(0, 200)}`)
    .filter(line => /ui-copilot|exception|error/i.test(line))
  console.log('--- console ---')
  for (const line of logs.slice(0, 8)) console.log(line)
} finally {
  client?.close()
  chrome.kill('SIGKILL')
  await rm(profile, { recursive: true, force: true }).catch(() => {})
}

console.log(failures.length === 0 ? '\nALL CHECKS PASSED' : `\nFAILED: ${failures.join('; ')}`)
if (failures.length > 0) process.exitCode = 1
