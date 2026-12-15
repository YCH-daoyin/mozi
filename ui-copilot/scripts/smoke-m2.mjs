/**
 * M2 smoke test: drive the real Web shell over CDP and collect evidence.
 *
 * Why CDP instead of `chrome --screenshot`:
 *
 * - M2 must *click* (create a session, so the right column exists). A one-shot
 *   `--screenshot` run cannot.
 *
 * Two Chromium flags carry hard-won lessons — do not "simplify" them away:
 *
 * 1. **`--headless=new` + `--virtual-time-budget` never settles** on this app.
 *    The shell holds a WebSocket open, so virtual time never runs out and the
 *    process hangs (observed as a 124 timeout). The one-shot screenshot path must
 *    therefore use `--headless=old --timeout=15000` instead. This CDP path avoids
 *    the flag entirely and drives the page by explicit waits.
 * 2. Any headless run needs `--no-sandbox` here; without it Chromium exits before
 *    painting and every assertion looks like "the UI did not render".
 *
 * Usage (host must already be running):
 *   node scripts/smoke-m2.mjs --url "http://127.0.0.1:3080/?token=..." [--out /tmp/m2.png]
 *
 * @module dsh-plugin-ui-copilot/scripts/smoke-m2
 */

import { spawn } from 'node:child_process'
import { writeFile, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const CHROME = process.env.CHROME_BIN ?? 'google-chrome'
const PORT = Number(process.env.CDP_PORT ?? 9333)

/** Read `--name value` from argv. */
function arg(name, fallback) {
  const index = process.argv.indexOf(`--${name}`)
  return index === -1 ? fallback : process.argv[index + 1]
}

/** When set, the run asks the model for one harmless tool call so the audit feed
 *  has a real row. Demo environments only: this spends tokens and touches the
 *  workspace, so it is never enabled from a deployment config. */
const allowSpend = process.argv.includes('--allow-spend')

const targetUrl = arg('url')
const outPath = arg('out', '/tmp/m2-copilot.png')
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

/** Poll until `probe` returns a truthy value or the deadline passes. */
async function until(send, expression, timeoutMs = 30_000) {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    const result = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
    if (result.result?.value) return result.result.value
    if (Date.now() > deadline) return undefined
    await new Promise(resolve => setTimeout(resolve, 500))
  }
}

const profile = await mkdtemp(join(tmpdir(), 'chrome-m2-'))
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
  // Wait for the DevTools endpoint, then open a page target.
  const wsEndpoint = await (async () => {
    const deadline = Date.now() + 20_000
    for (;;) {
      try {
        const response = await fetch(`http://127.0.0.1:${PORT}/json/version`)
        const body = await response.json()
        if (typeof body.webSocketDebuggerUrl === 'string') return body.webSocketDebuggerUrl
      } catch {
        // not up yet
      }
      if (Date.now() > deadline) throw new Error('devtools endpoint did not appear')
      await new Promise(resolve => setTimeout(resolve, 300))
    }
  })()
  void wsEndpoint

  const targets = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json()
  const page = targets.find(target => target.type === 'page')
  if (page === undefined) throw new Error('no page target')
  client = await connect(page.webSocketDebuggerUrl)

  await client.send('Page.enable')
  await client.send('Runtime.enable')
  await client.send('Log.enable')

  await client.send('Page.navigate', { url: targetUrl })

  // Shell ready: the sidebar's New Session button is present.
  const shellReady = await until(client.send, `document.body.innerText.includes('新会话')`, 40_000)
  console.log(`shell ready: ${shellReady === true}`)

  // Create a session so the right column has something to attach to.
  await client.send('Runtime.evaluate', {
    expression: `(() => {
      const nodes = [...document.querySelectorAll('button, [role="button"], a')];
      const hit = nodes.find(node => (node.textContent || '').trim() === '新会话');
      if (hit) hit.click();
      return !!hit;
    })()`,
    returnByValue: true,
  })
  console.log('clicked 新会话, waiting for the panel…')

  // Open the right panel through the control a user actually has, then pick the
  // Copilot capsule out of the guide's entry list.
  // The session view takes a moment to mount; wait for its composer, then look for
  // the panel control (it exists only in that view).
  await until(client.send, `document.querySelector('button[aria-label="发送消息"]') !== null`, 30_000)
  const openButton = await until(client.send, `(() => {
    const open = document.querySelector('button[aria-label="打开右侧边栏"]');
    if (open === null) return false;
    open.click();
    return true;
  })()`, 15_000)
  console.log('opened right panel:', openButton === true)
  await new Promise(resolve => setTimeout(resolve, 1500))
  const picked = await client.send('Runtime.evaluate', {
    expression: `(() => {
      const hit = [...document.querySelectorAll('button')]
        .find(b => (b.textContent || '').trim().startsWith('Copilot'));
      if (hit) hit.click();
      return hit ? (hit.textContent || '').trim().slice(0, 30) : null;
    })()`,
    returnByValue: true,
  })
  console.log('guide capsule picked:', picked.result.value ?? 'not found')

  const rendered = await until(client.send, `document.querySelector('[data-ui-copilot="welcome"]') !== null`, 40_000)
  console.log(`welcome rendered: ${rendered === true}`)

  const probe = await client.send('Runtime.evaluate', {
    expression: `(() => {
      const root = document.querySelector('[data-ui-copilot="welcome"]');
      const tokens = document.head.querySelector('style[data-ui-copilot-tokens="tokens.global.css"]');
      const style = document.head.querySelector('style[data-ui-copilot-css="Welcome.module.css"]');
      const sidebarButton = [...document.querySelectorAll('button')].find(node => (node.textContent || '').trim() === '新会话');
      return JSON.stringify({
        found: !!root,
        className: root ? root.className : null,
        hashInDom: root ? /uic-root-[a-z0-9]+/i.test(root.className) : false,
        styleInHead: !!style,
        tokensInHead: !!tokens,
        tokensSample: tokens ? tokens.textContent.slice(0, 60) : null,
        greeting: document.body.innerText.includes('嗨，我是你的智能副驾'),
        fourCards: ['帮我定几条规矩', '看看今天花了多少', '系统现在健康吗', '今天都发生了什么']
          .filter(text => document.body.innerText.includes(text)).length,
        modeToggle: [...document.querySelectorAll('button')].some(b => (b.textContent || '').trim() === '手动挡'),
        hostButtonClass: sidebarButton ? sidebarButton.className : null,
        hostButtonTouched: sidebarButton ? /ui-copilot-/i.test(sidebarButton.className) : null,
      });
    })()`,
    returnByValue: true,
  })
  console.log('DOM probe:', probe.result.value)


  const shot = await client.send('Page.captureScreenshot', { format: 'png' })
  await writeFile(outPath, Buffer.from(shot.data, 'base64'))
  console.log(`screenshot: ${outPath}`)

  // Panels: open the budget card (water bar + forecast), then the policy card
  // (check-up + disclosure), capturing each.
  for (const [label, file] of [['看看今天花了多少', 'budget'], ['帮我定几条规矩', 'policy'], ['现在有什么不妥吗', 'health']]) {
    const clicked = await client.send('Runtime.evaluate', {
      expression: `(() => {
        const hit = [...document.querySelectorAll('button')].find(b => (b.textContent || '').includes(${JSON.stringify(label)}));
        if (hit) hit.click();
        return !!hit;
      })()`,
      returnByValue: true,
    })
    const opened = await until(client.send, `document.querySelector('[data-ui-copilot="panel"]') !== null`, 6_000)
    console.log(`panel ${file}: clicked=${clicked.result.value === true} opened=${opened === true}`)
    if (opened === true) {
      const panelShot = await client.send('Page.captureScreenshot', { format: 'png' })
      await writeFile(outPath.replace(/\.png$/, `-${file}.png`), Buffer.from(panelShot.data, 'base64'))
      console.log(`panel screenshot: ${outPath.replace(/\.png$/, `-${file}.png`)}`)
      // Disclosure, then back to the grid for the next card.
      await client.send('Runtime.evaluate', {
        expression: `(() => {
          const toggle = [...document.querySelectorAll('button')].find(b => (b.textContent || '').includes('展开看底层配置'));
          if (toggle) toggle.click();
          return !!toggle;
        })()`,
        returnByValue: true,
      })
      await new Promise(resolve => setTimeout(resolve, 400))
      const openShot = await client.send('Page.captureScreenshot', { format: 'png' })
      await writeFile(outPath.replace(/\.png$/, `-${file}-detail.png`), Buffer.from(openShot.data, 'base64'))
      await client.send('Runtime.evaluate', {
        expression: `(() => {
          const back = [...document.querySelectorAll('button')].find(b => (b.textContent || '').includes('回到四张卡'));
          if (back) back.click();
          return !!back;
        })()`,
        returnByValue: true,
      })
      await new Promise(resolve => setTimeout(resolve, 300))
    }
  }

  // Plan flow: one sentence in, a card with a diff and an impact table out.
  // This spends one model call, so it only runs with --allow-spend.
  if (allowSpend) {
    const openedPlan = await client.send('Runtime.evaluate', {
      expression: `(() => {
        const entry = document.querySelector('[data-ui-copilot="plan-entry"]');
        if (entry) entry.click();
        return !!entry;
      })()`,
      returnByValue: true,
    })
    console.log('plan entry clicked:', openedPlan.result.value === true)
    const example = await until(client.send, `(() => {
      const chip = [...document.querySelectorAll('button')]
        .find(b => (b.textContent || '').trim() === '运维执行命令直接拒绝');
      if (chip) chip.click();
      return !!chip;
    })()`, 8_000)
    console.log('example submitted:', example === true)
    const card = await until(client.send, `document.querySelector('[data-ui-copilot="plan-card"], [data-ui-copilot="plan-choose"], [data-ui-copilot="plan-refuse"]') !== null`, 90_000)
    console.log('plan rendered:', card === true)
    if (card === true) {
      const probe = await client.send('Runtime.evaluate', {
        expression: `JSON.stringify({
          kind: document.querySelector('[data-ui-copilot="plan-card"]') ? 'card'
            : document.querySelector('[data-ui-copilot="plan-choose"]') ? 'choose' : 'refuse',
          diffLines: document.querySelectorAll('[data-ui-copilot="diff"] [data-kind]').length,
          added: document.querySelectorAll('[data-kind="add"]').length,
          removed: document.querySelectorAll('[data-kind="remove"]').length,
          impactRows: document.querySelectorAll('[data-ui-copilot="impact"] span').length,
          headline: (document.querySelector('[data-ui-copilot="plan-card"] h3') || {}).textContent || null,
        })`,
        returnByValue: true,
      })
      console.log('plan probe:', probe.result.value)
      const planShot = await client.send('Page.captureScreenshot', { format: 'png' })
      await writeFile(outPath.replace(/\.png$/, '-plan.png'), Buffer.from(planShot.data, 'base64'))
      console.log(`plan screenshot: ${outPath.replace(/\.png$/, '-plan.png')}`)

      // Jump: click an impact row, then confirm a diff line carries the highlight.
      const jumped = await client.send('Runtime.evaluate', {
        expression: `(() => {
          const row = document.querySelectorAll('[data-ui-copilot="impact-row"]')[0];
          if (!row) return false;
          row.click();
          return true;
        })()`,
        returnByValue: true,
      })
      await new Promise(resolve => setTimeout(resolve, 500))
      const jumpProbe = await client.send('Runtime.evaluate', {
        expression: `JSON.stringify({
          clicked: ${'${'}jumped.result.value === true${'}'},
          hitLines: document.querySelectorAll('[data-ui-copilot="diff"] [class*="hit"]').length,
          activeRows: document.querySelectorAll('[data-ui-copilot="impact-row"][data-active="true"]').length,
        })`,
        returnByValue: true,
      })
      console.log('jump probe:', jumpProbe.result.value)
      const jumpShot = await client.send('Page.captureScreenshot', { format: 'png' })
      await writeFile(outPath.replace(/\.png$/, '-plan-jump.png'), Buffer.from(jumpShot.data, 'base64'))
      console.log(`jump screenshot: ${outPath.replace(/\.png$/, '-plan-jump.png')}`)
      // Candidate path: type a request that names two tools, which the planner can
      // only answer with a pick-one list.
      await client.send('Runtime.evaluate', {
        expression: `(() => {
          const input = document.querySelector('[data-ui-copilot="plan-view"] input');
          if (!input) return false;
          input.focus();
          input.select();
          return true;
        })()`,
        returnByValue: true,
      })
      await client.send('Input.insertText', { text: '把运维执行命令和写文件这两条规矩都改成直接拒绝' })
      await client.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', windowsVirtualKeyCode: 13 })
      await client.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', windowsVirtualKeyCode: 13 })

      const choose = await until(client.send, `document.querySelector('[data-ui-copilot="plan-choose"]') !== null`, 90_000)
      console.log('choose rendered:', choose === true)
      if (choose === true) {
        const chooseShot = await client.send('Page.captureScreenshot', { format: 'png' })
        await writeFile(outPath.replace(/\.png$/, '-plan-choose.png'), Buffer.from(chooseShot.data, 'base64'))
        const candidates = await client.send('Runtime.evaluate', {
          expression: `document.querySelectorAll('[data-ui-copilot="candidate"]').length`,
          returnByValue: true,
        })
        console.log('candidates:', candidates.result.value)
        await client.send('Runtime.evaluate', {
          expression: `document.querySelectorAll('[data-ui-copilot="candidate"]')[0]?.click()`,
          returnByValue: true,
        })
        const picked = await until(client.send, `document.querySelector('[data-ui-copilot="plan-card"]') !== null`, 20_000)
        console.log('after pick, card rendered:', picked === true)
        if (picked === true) {
          const pickedShot = await client.send('Page.captureScreenshot', { format: 'png' })
          await writeFile(outPath.replace(/\.png$/, '-plan-picked.png'), Buffer.from(pickedShot.data, 'base64'))
          console.log(`picked screenshot: ${outPath.replace(/\.png$/, '-plan-picked.png')}`)
        }
      }

      await client.send('Runtime.evaluate', {
        expression: `(() => {
          const back = [...document.querySelectorAll('button')].find(b => (b.textContent || '').includes('回去'));
          if (back) back.click();
          return !!back;
        })()`,
        returnByValue: true,
      })
      await new Promise(resolve => setTimeout(resolve, 400))
    }
  }

  // The other gear: prove the switch and the reserved surface, then come back.
  const manual = await client.send('Runtime.evaluate', {
    expression: `(() => {
      const hit = [...document.querySelectorAll('button')].find(b => (b.textContent || '').trim() === '手动挡');
      if (hit) hit.click();
      return !!hit;
    })()`,
    returnByValue: true,
  })
  const manualReady = await until(client.send, `document.querySelector('[data-ui-copilot="manual"]') !== null`, 6_000)
  if (manualReady === true) {
    const manualShot = await client.send('Page.captureScreenshot', { format: 'png' })
    await writeFile(outPath.replace(/\.png$/, '-manual.png'), Buffer.from(manualShot.data, 'base64'))
    console.log(`manual screenshot: ${outPath.replace(/\.png$/, '-manual.png')}`)
  }
  console.log(`manual mode: ${manual.result.value === true && manualReady === true}`)
  await client.send('Runtime.evaluate', {
    expression: `(() => {
      const hit = [...document.querySelectorAll('button')].find(b => (b.textContent || '').trim() === '向导');
      if (hit) hit.click();
      return !!hit;
    })()`,
    returnByValue: true,
  })
  // Third seat: the guide's action list. The tab strip's add control opens the
  // guide (`aria-label="新标签页"`), whose More menu renders `guide.actions`.
  const openedGuide = await client.send('Runtime.evaluate', {
    expression: `(() => {
      const hit = document.querySelector('button[aria-label="新标签页"]');
      if (hit) hit.click();
      return !!hit;
    })()`,
    returnByValue: true,
  })
  // The guide's overflow control is labelled 「更多工具」— not 「更多」, which is what
  // cost three rounds of looking in the wrong place.
  const openedMore = await client.send('Runtime.evaluate', {
    expression: `(() => {
      const hit = document.querySelector('button[aria-label="更多工具"]');
      if (hit) hit.click();
      return hit ? '更多工具' : null;
    })()`,
    returnByValue: true,
  })
  const guideRow = await until(client.send, `document.querySelector('[data-ui-copilot="guide-action"]') !== null`, 6_000)
  console.log(`add control clicked: ${openedGuide.result.value === true}, more menu: ${openedMore.result.value ?? 'not found'}, guide action row: ${guideRow === true}`)
  if (guideRow === true) {
    const menuShot = await client.send('Page.captureScreenshot', { format: 'png' })
    await writeFile(outPath.replace(/\.png$/, '-guide-menu.png'), Buffer.from(menuShot.data, 'base64'))
    console.log(`guide menu screenshot: ${outPath.replace(/\.png$/, '-guide-menu.png')}`)
  }

  // Spend runs last: one model turn re-renders the session view and takes the
  // right panel with it, so everything that needs the panel is captured first.
  if (allowSpend) {
    // One real turn: type a harmless request and press Enter, then wait for the
    // audit feed to gain a row. Cost is one small model call.
    await client.send('Runtime.evaluate', {
      expression: `(() => {
        const input = document.querySelector('textarea, [contenteditable="true"]');
        if (input === null) return false;
        input.focus();
        return true;
      })()`,
      returnByValue: true,
    })
    await client.send('Input.insertText', { text: '用 bash 执行 ls 看一下当前目录，只跑这一条命令。' })
    await client.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', windowsVirtualKeyCode: 13 })
    await client.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', windowsVirtualKeyCode: 13 })
    const gotRow = await until(client.send, `document.body.innerText.includes('被拦') || document.body.innerText.includes('正常')`, 90_000)
    console.log(`audit row after one turn: ${gotRow === true}`)
    // Re-read the facts so the panel shows the new row.
    await client.send('Runtime.evaluate', { expression: `document.querySelector('button[aria-label="关闭"]')?.click()`, returnByValue: true })
  }

  if (allowSpend) {
    // Re-open the panel after the turn and capture the audit card with real data.
    await client.send('Runtime.evaluate', {
      expression: `(() => {
        const open = document.querySelector('button[aria-label="打开右侧边栏"]');
        if (open) open.click();
        const capsule = [...document.querySelectorAll('button')].find(b => (b.textContent || '').trim().startsWith('Copilot'));
        if (capsule) capsule.click();
        return true;
      })()`,
      returnByValue: true,
    })
    await until(client.send, `document.querySelector('[data-ui-copilot="card-grid"]') !== null`, 15_000)
    await client.send('Runtime.evaluate', {
      expression: `(() => {
        const hit = [...document.querySelectorAll('button')].find(b => (b.textContent || '').includes('今天都发生了什么'));
        if (hit) hit.click();
        return !!hit;
      })()`,
      returnByValue: true,
    })
    const auditOpen = await until(client.send, `document.querySelector('[data-ui-copilot="panel"]') !== null`, 8_000)
    if (auditOpen === true) {
      const auditShot = await client.send('Page.captureScreenshot', { format: 'png' })
      await writeFile(outPath.replace(/\.png$/, '-audit.png'), Buffer.from(auditShot.data, 'base64'))
      console.log(`audit panel screenshot: ${outPath.replace(/\.png$/, '-audit.png')}`)
    }
  }

  const logs = client.events
    .filter(event => event.method === 'Runtime.consoleAPICalled' || event.method === 'Log.entryAdded')
    .map(event => event.method === 'Runtime.consoleAPICalled'
      ? `[console.${event.params.type}] ${event.params.args.map(arg => arg.value ?? arg.description ?? '').join(' ')}`
      : `[log.${event.params.entry.level}] ${event.params.entry.text}`)
  const relevant = logs.filter(line => /ui-copilot|error/i.test(line))
  console.log('--- console (ui-copilot / errors) ---')
  for (const line of relevant.slice(0, 20)) console.log(line)
  if (relevant.length === 0) console.log('(none)')
} finally {
  client?.close()
  chrome.kill('SIGKILL')
  await rm(profile, { recursive: true, force: true }).catch(() => {})
}
