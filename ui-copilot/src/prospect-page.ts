/**
 * **侦察兵 · 页面。**
 *
 * 2026-12-12。第一版做成了命令行，老板当场否了：
 * "你这个太不友好了，我希望集成到墨子 web 页面上……并不是所有的动作都要调 llm。"
 *
 * 对。判这件事全是规则能办的——他写没写"每天""三四十单""有没有办法"，
 * `includes` 就够，不需要模型。
 *
 * 这个页面只做四件事：
 *   一、粘贴 → 立刻判（无网络往返之外的等待，也不烧 token）
 *   二、每条都给**判据**，不是分数——她一眼能推翻"你这条依据是错的"
 *   三、给**第一句该问什么**——判断靠她，这是她能直接用的东西
 *   四、历史留在 `~/.dsh/prospect/out/`，一天一个文件，她能回头校准判据
 */

import type { ProspectJudgement } from './prospect.js'

const CSS = `
  :root {
    --paper: #f4efe6; --ink: #2a241d; --ink-soft: #6b6155; --ink-faint: #9a8f80;
    --line: #d8cfc0; --accent: #8a5a2b; --warn: #b4542e; --ok: #5d7a4a; --panel: #faf6ef;
  }
  * { box-sizing: border-box; }
  html, body { height: 100%; margin: 0; }
  body {
    background: var(--paper); color: var(--ink);
    font-family: "Noto Serif SC", "Songti SC", "STSong", serif; font-size: 15px;
    display: flex; flex-direction: column; overflow: hidden;
  }
  #top {
    display: flex; align-items: center; gap: 14px; padding: 10px 20px;
    border-bottom: 1px solid var(--line); background: var(--panel); flex: 0 0 auto;
  }
  #top .brand { font-size: 15px; letter-spacing: .1em; color: var(--accent); }
  #top .hint { font-size: 12.5px; color: var(--ink-faint); }
  #top .spacer { flex: 1; }
  .btn {
    background: transparent; border: 1px solid var(--line); color: var(--ink);
    border-radius: 3px; padding: 6px 14px; font-family: inherit; font-size: 13px; cursor: pointer;
  }
  .btn:hover { border-color: var(--accent); color: var(--accent); }
  .btn.primary { background: var(--accent); color: #fff; border-color: var(--accent); }
  .btn.primary:hover { opacity: .9; color: #fff; }

  /* ── 台子：左边它停在哪，右边跟它说话 ── */
  #stage { flex: 1; display: flex; min-height: 0; }

  #browser {
    flex: 1; min-width: 320px; display: flex; flex-direction: column;
    border-right: 1px solid var(--line); background: #efe9dd;
  }
  #bar {
    display: flex; gap: 6px; padding: 8px 10px;
    border-bottom: 1px solid var(--line); background: var(--panel); flex: 0 0 auto;
  }
  #bar input {
    flex: 1; padding: 6px 10px; border: 1px solid var(--line); border-radius: 3px;
    font-family: inherit; font-size: 13px; background: #fff;
  }
  #shot { flex: 1; min-height: 0; overflow: auto; padding: 10px; display: flex; align-items: flex-start; justify-content: center; }
  #shot img { max-width: 100%; border: 1px solid var(--line); background: #fff; }
  #shot .hint { padding: 40px 10px; color: var(--ink-faint); font-size: 13px; line-height: 2; text-align: center; }
  #status {
    display: flex; align-items: center; gap: 8px; padding: 6px 12px;
    border-top: 1px solid var(--line); background: var(--panel); font-size: 12px; color: var(--ink-soft);
  }
  #status .dot { width: 8px; height: 8px; border-radius: 50%; background: var(--ink-faint); }
  #status .dot.on { background: var(--ok); }

  /**
   * **这一块只管"它停在哪儿"。**
   *
   * 2026-12-12 23:1x 老板："这个新页面里，有两个对话框。分别尝试之后都没有反应。"
   *
   * 两个是因为我在台子里又做了一个——可中间区本来就有 EntityChat。
   * 对话归它，这里不再放第二个。台子只负责一件事：让你看见它在干什么。
   */

  /* ── 判活：折叠在底下 ── */
  #judge-box { flex: 0 0 auto; border-top: 1px solid var(--line); background: var(--panel); }
  #judge-toggle { border: 0; padding: 8px 14px; font-size: 12.5px; color: var(--ink-soft); }
  #judge-body { display: none; padding: 0 14px 12px; }
  #judge-body[data-on="true"] { display: block; }
  #paste {
    width: 100%; height: 96px; resize: vertical; padding: 8px 10px;
    border: 1px solid var(--line); border-radius: 3px; font-family: inherit;
    font-size: 13px; line-height: 1.8; background: #fff;
  }
  #judge-acts { display: flex; gap: 8px; margin: 8px 0; }
  #results { max-height: 30vh; overflow-y: auto; }

  .card {
    background: #fff; border: 1px solid var(--line); border-radius: 4px;
    padding: 12px 14px; margin-bottom: 10px;
  }
  .card .head { display: flex; align-items: baseline; gap: 10px; margin-bottom: 6px; }
  .card .mark { font-size: 15px; }
  .card .verdict { font-size: 14px; letter-spacing: .06em; }
  .card .kind { font-size: 11.5px; color: var(--ink-faint); }
  .card .quote {
    font-size: 13px; color: var(--ink-soft); line-height: 1.8; margin: 6px 0 8px;
    padding-left: 10px; border-left: 2px solid var(--line); white-space: pre-wrap;
  }
  .card ul { margin: 6px 0 8px; padding-left: 18px; }
  .card li { font-size: 13px; line-height: 1.9; color: var(--ink-soft); }
  .card .ask {
    font-size: 13px; line-height: 1.8; background: #f7f3ea;
    border: 1px dashed var(--line); border-radius: 3px; padding: 8px 10px; margin-top: 8px;
  }
  .card .ask b { color: var(--accent); font-weight: normal; }
  .card .stop { font-size: 13px; color: var(--warn); line-height: 1.8; }

  .v-值得回 .mark, .v-值得回 .verdict { color: var(--ok); }
  .v-再看看 .mark, .v-再看看 .verdict { color: var(--accent); }
  .v-别碰 .mark, .v-别碰 .verdict { color: var(--ink-faint); }

  #stat { font-size: 12px; color: var(--ink-faint); padding: 6px 0 10px; }
  #empty { color: var(--ink-faint); font-size: 13px; line-height: 2; padding: 6px 0; }
  .hist-title { font-size: 11.5px; color: var(--ink-faint); letter-spacing: .1em; margin: 12px 0 6px; }
  .hist-row { font-size: 12px; color: var(--ink-soft); line-height: 1.9; }
`

const esc = (text: string): string =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

/** 一条结果卡。判据在上，问句在下——**顺序不能反**：先给凭什么，再给怎么办。 */
export function renderCard(item: { text: string; result: ProspectJudgement }, index: number): string {
  const { text, result } = item
  const quote = text.length > 220 ? `${text.slice(0, 220)}…` : text
  const body = result.stop !== null
    ? `<div class="stop">不碰：${esc(result.stop)}</div>`
    : `<ul>${(result.why.length === 0 ? ['什么都没说清楚（没场景、没量、没在求人）'] : result.why)
      .map(one => `<li>${esc(one)}</li>`).join('')}</ul>`
      + `<div class="ask"><b>第一句问</b>：${esc(result.ask)}</div>`

  return `<div class="card v-${result.verdict}">
  <div class="head">
    <span class="mark">${result.mark}</span>
    <span class="verdict">${result.verdict}</span>
    <span class="kind">#${index + 1} · ${result.kindName}</span>
  </div>
  <div class="quote">${esc(quote)}</div>
  ${body}
</div>`
}

export interface ProspectPageData {
  readonly html: string
}

/** 把一批判定渲染成 HTML 片段（给前端 JS 用，不用整页刷新）。 */
export function renderResults(items: readonly { text: string; result: ProspectJudgement }[]): string {
  if (items.length === 0) return '<div id="empty">上面粘一段别人的话，按「判一下」。</div>'
  const worth = items.filter(one => one.result.verdict === '值得回').length
  const maybe = items.filter(one => one.result.verdict === '再看看').length
  const stat = `<div id="stat">${items.length} 条：值得回 ${worth} · 再看看 ${maybe} · 别碰 ${items.length - worth - maybe}</div>`
  return stat + items.map((one, i) => renderCard(one, i)).join('\n')
}

export function renderProspectHtml(history: readonly string[]): string {
  const hist = history.length === 0
    ? ''
    : `<div class="hist-title">最近判过的</div>${history.map(line => `<div class="hist-row">${esc(line)}</div>`).join('')}`

  return `<!doctype html>
<html lang="zh"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>侦察兵 · 找活</title>
<style>${CSS}</style>
</head><body>
<div id="top">
  <span class="brand">侦察兵</span>
  <span class="hint">它现在停在哪，你看得见；要它去哪儿，下面跟它说</span>
</div>
<div id="stage">
  <!-- 左：它现在停在哪儿 -->
  <div id="browser">
    <div id="bar">
      <input id="url" placeholder="输入网址，或直接说「开小红书」" spellcheck="false">
      <button class="btn" id="go">去</button>
      <button class="btn" id="reload">刷新</button>
    </div>
    <div id="shot"><div class="hint">点「去」或「刷新」打开。<br>第一次要等五秒起浏览器。</div></div>
    <div id="status"><span class="dot" id="dot"></span><span id="state">还没打开</span></div>
  </div>


<!-- 判活：折叠在底下，是台子的一个动作，不是一个独立页面 -->
<div id="judge-box">
  <button class="btn" id="judge-toggle">▸ 判活（把别人的话贴进来）</button>
  <div id="judge-body" data-on="false">
    <textarea id="paste" placeholder="一条一段，多条之间空一行或写一行 ---"></textarea>
    <div id="judge-acts">
      <button class="btn primary" id="judge">判一下</button>
      <button class="btn" id="clear">清空</button>
    </div>
    <div id="results"></div>
    ${hist}
  </div>
</div>

<script>
const $ = (id) => document.getElementById(id);

/* ═══ 它现在停在哪儿 ═══ */

/**
 * 开一个网址，或者只是刷新当前页面。
 *
 * **网址不写死**——老板 12-12 22:5x："根据我给侦察兵的指令，可以登陆任何网站。"
 * 所以这里就是一个输入框，输什么开什么。不传网址就是刷新当前页。
 */
async function peek(url) {
  $('state').textContent = '打开中…';
  $('shot').innerHTML = '<div class="hint">起浏览器中，第一次要几秒…</div>';
  const query = url ? ('?url=' + encodeURIComponent(url)) : '';
  try {
    const res = await fetch('/copilot/prospect/xhs' + query);
    const data = await res.json();
    if (data.ok !== true) {
      $('state').textContent = '打不开';
      $('shot').innerHTML = '<div class="hint" style="color:var(--warn)">' + (data.why || '未知') + '</div>';
      return;
    }
    $('dot').className = 'dot' + (data.loggedIn ? ' on' : '');
    $('state').textContent = (data.loggedIn ? '已登录 · ' : '未登录 · ') + (data.title || '').slice(0, 40);
    $('shot').innerHTML = '<img alt="页面截图" src="data:image/png;base64,' + data.shot + '">';
    /* 地址栏跟着走：它停在哪儿，框里就是哪儿。 */
    if (data.url && document.activeElement !== $('url')) $('url').value = data.url;
  } catch (error) {
    $('state').textContent = '网络错误';
    $('shot').innerHTML = '<div class="hint" style="color:var(--warn)">' + error + '</div>';
  }
}

$('go').addEventListener('click', () => {
  const raw = $('url').value.trim();
  if (raw === '') return;
  /**
   * 补上协议头。
   *
   * **这里原来写的是正则**。源码看着没问题，但这一整段 JS 装在一个 TS 模板字符串里——
   * 求值时转义又剥一层，到浏览器变成 /^https?:///i，当场
   * SyntaxError: missing ) after argument list。
   *
   * 后果不是"这一个按钮不灵"：**整个页面的 JS 全都不执行**——
   * 点「去」没反应、地址栏不跟着走、判活按了也不动。老板说"页面还是没有打开"，
   * 看到的就是这个。
   *
   * 用 startsWith 就没有转义这回事。
   */
  const withScheme = raw.startsWith('http://') || raw.startsWith('https://') ? raw : 'https://' + raw
  peek(withScheme);
});
$('url').addEventListener('keydown', (event) => {
  if (event.key === 'Enter') { event.preventDefault(); $('go').click(); }
});

/* ═══ 它动一下，这里就跟着动一下 ═══ */

/**
 * **轮询：让它看起来像有人在操作。**
 *
 * 2026-12-12 23:3x 老板："当 agent 去页面搜索内容的时候，我应该能及时看到自动刷新，
 * 也就是说页面的跳转，看起来页面就好像有人在操作一样。"
 *
 * 原来只有"说完话刷一次"——它中间调了六次工具（开、读、滚、再读），
 * 老板一次都看不见，等回复来了画面才跳一下，像断片。
 *
 * 现在只要这一格还开着，就每 1.2 秒拍一张。注意三点：
 *   - **用 setTimeout 链，不用 setInterval**：一拍要 1-5 秒（起浏览器/渲染），
 *     setInterval 会把请求堆起来，最后一屏显示的是十秒前的画面。
 *   - **标签页不可见时停**：切走了还一直截图，白烧 CPU。
 *   - **静默刷新**：不动 #shot 的 innerHTML，只换 img.src——否则每 1.2 秒闪一下白。
 */
let polling = true
let pollTimer = null

async function pollOnce() {
  if (!polling) return
  if (document.visibilityState !== 'visible') { pollTimer = setTimeout(pollOnce, 3000); return }
  try {
    const res = await fetch('/copilot/prospect/xhs')
    const data = await res.json()
    if (data.ok === true) {
      const box = $('shot')
      let img = box.querySelector('img')
      if (!img) { box.innerHTML = '<img alt="页面截图">'; img = box.querySelector('img') }
      img.src = 'data:image/jpeg;base64,' + data.shot
      $('dot').className = 'dot' + (data.loggedIn ? ' on' : '')
      $('state').textContent = (data.loggedIn ? '已登录 · ' : '未登录 · ') + (data.title || '').slice(0, 40)
      if (data.url && document.activeElement !== $('url')) $('url').value = data.url
    }
  } catch (error) { /* 一拍失败不算事，下一拍接着来 */ }
  pollTimer = setTimeout(pollOnce, 1200)
}

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') {
    if (pollTimer !== null) clearTimeout(pollTimer)
    pollTimer = setTimeout(pollOnce, 200)
  }
})

/* 开张第一拍 */
pollTimer = setTimeout(pollOnce, 300)
$('reload').addEventListener('click', () => peek());

/* ═══ 判活（折叠的） ═══ */

$('judge-toggle').addEventListener('click', () => {
  const body = $('judge-body');
  const on = body.dataset.on === 'true';
  body.dataset.on = on ? 'false' : 'true';
  $('judge-toggle').textContent = (on ? '▸' : '▾') + ' 判活（把别人的话贴进来）';
});

$('judge').addEventListener('click', async () => {
  const text = $('paste').value.trim();
  if (text === '') return;
  $('results').innerHTML = '<div id="stat">判中…</div>';
  const res = await fetch('/copilot/prospect/judge', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text }),
  });
  const data = await res.json();
  $('results').innerHTML = data.ok === true
    ? data.html
    : '<div id="stat">判不了：' + (data.error || '未知') + '</div>';
});

$('clear').addEventListener('click', () => { $('paste').value = ''; $('results').innerHTML = ''; });

/* 进页面就把当前画面拉一次——它可能已经开着了。 */
/* 开张那一拍交给 pollOnce——两处都调会同一秒打两个请求。 */
</script>
</body></html>`
}
