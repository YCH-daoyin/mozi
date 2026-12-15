/**
 * **剧组页面：一页把"人"和"活"都摆出来。**
 *
 * 为什么要单独一页（老板 2026-11-23 17:48 的原话）：
 * "点进去，还是各简单的 agent 对话页面……虚拟的剧组成员不可见"。
 *
 * 那时候点"短剧剧组"走的是 `pick()`——它的语义是"换个人说话"。
 * 于是剧组成了一个只会聊天的空壳：**布景搭好了，演员没请进来。**
 *
 * 这一页分两半，对应老板说的两层可见性：
 *
 * - **左：七个岗位是谁**（人在不在）。每个人的 purpose、记什么、交什么、不许做什么。
 *   `purpose` 那一条最要紧——`crew` 和 `work` 的区别就是"有没有上次"。
 * - **右：活干到哪**（事到哪一步）。八环进度 + 每镜四维分数 + 卡住的原因。
 *
 * 跟 dashboard 一样做成自包含 HTML：不需要打进客户端 bundle，
 * 服务端算数，页面只画。**一页 HTML 比一个新组件更容易先看见效果。**
 *
 * @module ui-copilot/drama-page
 */

/** 阶段的中文名。 */
const STAGE_WORDS: Record<string, string> = {
  plan: '剧本',
  cast: '选角',
  board: '分镜',
  art: '美术',
  shoot: '拍摄',
  select: '挑片',
  repair: '重拍',
  compose: '成片',
}

const STAGES = ['plan', 'cast', 'board', 'art', 'shoot', 'select', 'repair', 'compose']

/** purpose 翻成人话。 */
const PURPOSE_WORDS: Record<string, string> = {
  crew: '手艺人',
  work: '干活',
  companion: '本人',
}

/** 一个自包含的剧组页。数据从 `/copilot/drama/*` 来。 */
export function renderDramaHtml(): string {
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>墨子 · 短剧剧组</title>
<style>
  :root {
    --bg:#fbfaf7; --surface:#fff; --sunken:#f1eee7; --line:#e8e4da; --line2:#d8d2c4;
    --ink:#1d1b17; --soft:#5b564c; --faint:#8a8375;
    --ok:#2f7a58; --warn:#a8721c; --bad:#b0433a;
    --crew:#8a5aa8; --work:#4a6fa5; --comp:#b8863b;
    --font:'Inter',-apple-system,BlinkMacSystemFont,'Segoe UI','PingFang SC','Microsoft YaHei',sans-serif;
    --mono:ui-monospace,SFMono-Regular,'SF Mono',Menlo,monospace;
  }
  *{box-sizing:border-box}
  html,body{margin:0;height:100%}
  body{background:var(--bg);color:var(--ink);font-family:var(--font);font-size:14px;line-height:1.6;padding:28px 32px 48px}
  header{display:flex;align-items:baseline;gap:14px;flex-wrap:wrap;margin-bottom:6px}
  h1{margin:0;font-size:24px;letter-spacing:-0.01em}
  .sub{color:var(--faint);font-size:13px}
  .wrap{display:grid;grid-template-columns:320px minmax(0,1fr);gap:24px;margin-top:22px;align-items:start}
  @media(max-width:900px){.wrap{grid-template-columns:1fr}}
  h2{font-size:13px;letter-spacing:.08em;text-transform:uppercase;color:var(--faint);margin:0 0 10px;font-weight:600}
  .card{background:var(--surface);border:1px solid var(--line);border-radius:8px;padding:12px 14px;margin-bottom:10px}
  .card.focus{border-color:var(--line2);box-shadow:0 1px 3px rgba(0,0,0,.05)}
  .who{display:flex;align-items:center;gap:8px;margin-bottom:4px}
  .name{font-weight:600;font-size:14px}
  .tag{font-size:10px;padding:1px 7px;border-radius:99px;border:1px solid;letter-spacing:.02em}
  .t-crew{color:var(--crew);border-color:var(--crew);background:#f6eefb}
  .t-work{color:var(--work);border-color:var(--work);background:#eef4fb}
  .t-comp{color:var(--comp);border-color:var(--comp);background:#fdf2e4}
  .kv{font-size:12px;color:var(--soft);margin:2px 0}
  .kv b{color:var(--ink);font-weight:600}
  .kv.no b{color:var(--bad)}
  .card.absent{opacity:.45;border-style:dashed}
  .off{font-size:10px;color:var(--bad);border:1px solid var(--bad);border-radius:99px;padding:1px 7px}
  .mismatch{font-size:10px;color:var(--warn);border:1px solid var(--warn);border-radius:99px;padding:1px 7px}
  .row{display:flex;gap:8px;align-items:center;flex-wrap:wrap}
  .pill{font-size:11px;padding:2px 8px;border-radius:99px;background:var(--sunken);color:var(--soft)}
  .drama{background:var(--surface);border:1px solid var(--line);border-radius:8px;padding:10px 12px;margin-bottom:8px;cursor:pointer;transition:border-color .12s}
  .drama:hover{border-color:var(--line2)}
  .drama[data-on="1"]{border-color:var(--work);background:#fafcff}
  .drama .t{font-weight:600}
  .stagebar{display:flex;gap:4px;margin:14px 0 6px;flex-wrap:wrap}
  .st{font-size:11px;padding:3px 9px;border-radius:4px;border:1px solid var(--line2);color:var(--faint);background:var(--surface)}
  .st.done{border-color:var(--ok);color:var(--ok);background:#e8f3ec}
  .st.now{border-color:var(--bad);color:var(--bad);background:#fbeceb;font-weight:600}
  .note{background:#fbeceb;border:1px solid #e6b7b3;border-radius:6px;padding:8px 10px;margin:8px 0;font-size:12.5px}
  .note.warn{background:#fdf6e9;border-color:#e3cfa5}
  .note b{color:var(--bad)}
  .note.warn b{color:var(--warn)}
  table{width:100%;border-collapse:collapse;font-family:var(--mono);font-size:11.5px;margin-top:8px}
  th,td{text-align:left;padding:5px 6px;border-bottom:1px solid var(--line)}
  th{color:var(--faint);font-weight:500;font-size:10.5px;letter-spacing:.03em}
  td.num{text-align:right}
  .bad-n{color:var(--bad);font-weight:600}
  .ok-n{color:var(--ok)}
  .empty{color:var(--faint);font-size:12.5px;padding:10px 0}
  .meta{font-size:11.5px;color:var(--faint);margin-top:4px}
  /* 跟他说话：卡片右下角那个小按钮 */
  .talk-btn{font-size:11px;padding:2px 9px;border-radius:99px;border:1px solid var(--line2);
    background:var(--surface);color:var(--soft);cursor:pointer;margin-top:6px}
  .talk-btn:hover{border-color:var(--work);color:var(--work)}
  .talk-btn:disabled{opacity:.4;cursor:default}
  /* 对话面板：贴在底部 */
  .talk{position:fixed;right:24px;bottom:24px;width:460px;max-width:calc(100vw - 48px);height:400px;
    background:var(--surface);border:1px solid var(--line2);border-radius:10px;display:flex;flex-direction:column;
    box-shadow:0 8px 28px rgba(0,0,0,.14);z-index:50}
  .talk[hidden]{display:none}
  .talk-head{display:flex;align-items:center;justify-content:space-between;padding:9px 12px;border-bottom:1px solid var(--line)}
  .talk-head b{font-size:13px}
  .talk-head button{border:0;background:none;font-size:16px;color:var(--faint);cursor:pointer;line-height:1}
  .talk-log{flex:1;overflow-y:auto;padding:10px 12px;font-size:13px}
  .msg{margin-bottom:9px;white-space:pre-wrap;line-height:1.55}
  .msg.me{color:var(--faint)}
  .msg.me b{color:var(--ink)}
  .msg.them b{color:var(--work)}
  .talk-in{border-top:1px solid var(--line);padding:8px 10px;display:flex;gap:8px}
  .talk-in textarea{flex:1;height:52px;resize:none;border:1px solid var(--line);border-radius:6px;padding:6px 8px;
    font-family:var(--font);font-size:13px;outline:none}
  .talk-in textarea:focus{border-color:var(--line2)}
  .talk-in button{padding:0 16px;border:none;border-radius:6px;background:var(--work);color:#fff;font-size:13px;cursor:pointer}
  .talk-in button:disabled{opacity:.5}
</style>
</head>
<body>
<header>
  <h1>短剧剧组</h1>
  <span class="sub">七个人干活，一个故事变成一条片子</span>
</header>

<div class="wrap">
  <section>
    <h2>剧组成员</h2>
    <div id="crew"><div class="empty">正在读名单…</div></div>
  </section>

  <section>
    <h2>片子</h2>
    <div id="list"><div class="empty">正在读片子…</div></div>
    <div id="detail"></div>
  </section>
</div>

<!-- 跟他说句话。之前没有这一块，所以"人都在、张不开嘴"（老板 18:36："不知道怎么使用"）。 -->
<div class="talk" id="talk" hidden>
  <div class="talk-head"><b id="talk-who">跟他说话</b><button id="talk-close" title="关">×</button></div>
  <div class="talk-log" id="talk-log"></div>
  <div class="talk-in">
    <textarea id="talk-text" placeholder="说一句…（Ctrl+Enter 发送）"></textarea>
    <button id="talk-send">说</button>
  </div>
</div>

<script>
const STAGES = ${JSON.stringify(STAGES)}

/**
 * 卡在哪一环，该找谁。
 *
 * 这一张表就是"怎么用"：**打开页面不用想下一步，看这一行就知道找谁。**
 * 之前没有它，所以人都在、事都在，却不知道从哪儿下手。
 */
const NEXT_WHO = {
  plan: '编导',
  cast: '制片',
  board: '编导',
  art: '美术',
  shoot: '视频',
  select: '视频',
  repair: '编导',
  compose: '剪辑',
}

/** 该说的第一句。带着当前卡在哪，省得他自己再去翻。 */
const NEXT_SAY = {
  plan: '这部片子还没剧本，你看着 brief 给我出个 story.json。',
  cast: '演员表还有空着的，你看这片子要怎么选。',
  board: '镜头表还没过，你看差哪儿。',
  art: '定妆图还缺，你看要怎么出。',
  shoot: '镜头表定了，该出候选了。',
  select: '候选有了，你看该挑哪个。',
  repair: '有几镜没过线，你看是重拍还是就这么用。',
  compose: '都能用了，该剪了。',
}
const STAGE_WORDS = ${JSON.stringify(STAGE_WORDS)}
const PURPOSE_WORDS = ${JSON.stringify(PURPOSE_WORDS)}

const esc = value => String(value ?? '').replace(/[&<>"]/g, ch => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[ch]))
const tagOf = purpose => \`<span class="tag t-\${purpose === 'crew' ? 'crew' : purpose === 'work' ? 'work' : 'comp'}">\${esc(PURPOSE_WORDS[purpose] ?? purpose)}</span>\`

let current = ''

async function getJson(url) {
  const res = await fetch(url, { credentials: 'same-origin' })
  if (!res.ok) throw new Error(url + ' → ' + res.status)
  return res.json()
}

async function loadCrew() {
  const box = document.getElementById('crew')
  try {
    const data = await getJson('/copilot/drama/crew')
    box.innerHTML = (data.crew ?? []).map(role => {
      /**
       * "记得什么"这一行要显眼——那正是"连续性不是技术岗能干的"这句话的落点。
       * 空的就是"（干完就散）"，不是没写。
       */
      const remembers = role.remembers === '' ? '（干完就散，不留记忆）' : esc(role.remembers)
      /**
       * **纸面上有这个人，不等于他真在。**
       * 岗位定义写在代码里，agent 得单独造。没造的话点他也不会说话——
       * 所以没在岗的要灰掉并写明，不能让人以为剧组齐了。
       */
      /** onDuty 为 null 表示"这一行不看货架"（演员由门客本人出演）。 */
      const absent = role.onDuty === false
      const off = absent ? '<span class="off">还没造出来</span>'
        : role.onDuty === null
          ? '<span class="mismatch">由门客本人出演</span>'
          : role.actualPurpose !== role.purpose
            ? \`<span class="mismatch">落成 \${esc(role.actualPurpose ?? '未知')}</span>\`
            : ''
      return \`<div class="card \${absent ? 'absent' : ''}">
        <div class="who"><span class="name">\${esc(role.name)}</span>\${tagOf(role.purpose)}\${off}</div>
        <div class="kv"><b>记得</b> \${remembers}</div>
        <div class="kv"><b>交</b> \${esc(role.hands)}</div>
        <div class="kv"><b>算完</b> \${esc(role.done)}</div>
        <div class="kv no"><b>最容易错</b> \${esc(role.pitfall)}</div>
        <button class="talk-btn" data-who="\${esc(role.name)}" \${absent ? 'disabled' : ''}>
          \${absent ? '还没造出来，说不了话' : '跟他说句话'}
        </button>
      </div>\`
    }).join('')
    /** 点"跟他说句话"就开面板。**这一步原来整个没有，所以人都在也张不开嘴。** */
    box.querySelectorAll('.talk-btn').forEach(node => {
      node.addEventListener('click', () => openTalk(node.dataset.who))
    })
  } catch (error) {
    box.innerHTML = '<div class="empty">读不到名单：' + esc(error.message) + '</div>'
  }
}

async function loadList() {
  const box = document.getElementById('list')
  try {
    const data = await getJson('/copilot/drama/list')
    const rows = data.dramas ?? []
    if (rows.length === 0) { box.innerHTML = '<div class="empty">还没有片子。</div>'; return }
    box.innerHTML = rows.map(v => \`<div class="drama" data-id="\${esc(v.id)}" data-on="\${v.id === current ? '1' : '0'}">
      <div class="t">\${esc(v.title)}</div>
      <div class="meta">\${v.shots} 镜 · \${v.seconds} 秒 · <b>\${v.progress ?? 0}%</b> · 卡在 <b>\${esc(STAGE_WORDS[v.stage] ?? v.stage)}</b></div>
    </div>\`).join('')
    box.querySelectorAll('.drama').forEach(node => {
      node.addEventListener('click', () => show(node.dataset.id))
    })
    if (current === '' && rows.length > 0) show(rows[0].id)
  } catch (error) {
    box.innerHTML = '<div class="empty">读不到片子：' + esc(error.message) + '</div>'
  }
}

/**
 * "下一步找谁"那一行。
 *
 * 这是整页唯一一个**带动作**的地方：点它就打开那个人的对话，并且把
 * 该说的第一句已经填好了。老板不用自己想"我该问谁、问什么"。
 */
function stageNext(stage) {
  const who = NEXT_WHO[stage]
  if (who === undefined) return ''
  return '<div class="row" style="margin-top:10px">'
    + '<button class="talk-btn" data-next="' + esc(who) + '" style="border-color:var(--work);color:var(--work)">'
    + '下一步：找' + esc(who) + ' →</button>'
    + '<span class="meta">他会接着这一环往下干</span></div>'
}

/** 八环，走到哪、卡在哪。 */
function stageBar(stage) {
  const at = STAGES.indexOf(stage)
  return '<div class="stagebar">' + STAGES.map((id, i) => {
    const cls = i < at ? 'done' : i === at && at < STAGES.length - 1 ? 'now' : i === at ? 'done' : ''
    return \`<span class="st \${cls}">\${esc(STAGE_WORDS[id])}\${i < at || (i === at && at === STAGES.length - 1) ? ' ✓' : ''}</span>\`
  }).join('') + '</div>'
}

async function show(id) {
  current = id
  document.querySelectorAll('.drama').forEach(node => {
    node.dataset.on = node.dataset.id === id ? '1' : '0'
  })
  const box = document.getElementById('detail')
  box.innerHTML = '<div class="empty">正在读…</div>'
  try {
    const d = await getJson('/copilot/drama/state?name=' + encodeURIComponent(id))
    const run = d.run?.shots ?? {}
    const shots = d.shots ?? []

    const blocked = (d.blocked ?? []).length === 0 ? '' :
      \`<div class="note"><b>卡住（\${d.blocked.length} 条）</b>\${d.blocked.map(one => '<div>' + esc(one) + '</div>').join('')}</div>\`
    const warn = (d.warn ?? []).length === 0 ? '' :
      \`<div class="note warn"><b>提醒（\${d.warn.length} 条）</b>\${d.warn.map(one => '<div>' + esc(one) + '</div>').join('')}</div>\`

    const rows = shots.map(shot => {
      const r = run[shot.id]
      const pick = value => typeof value === 'number' ? value.toFixed(2) : '—'
      const total = typeof r?.total === 'number' ? r.total : null
      const cls = total === null ? '' : total >= 0.8 ? 'ok-n' : 'bad-n'
      return \`<tr>
        <td>\${esc(shot.id)}</td>
        <td class="num">\${shot.dur}s</td>
        <td class="num">\${r?.cands?.length ?? 0}</td>
        <td>\${esc((r?.picked ?? '').replace('picked/', '') || '—')}</td>
        <td class="num \${cls}">\${pick(total)}</td>
        <td class="num">\${pick(r?.scores?.identity)}</td>
        <td class="num">\${pick(r?.scores?.semantic)}</td>
        <td class="num">\${pick(r?.scores?.temporal)}</td>
        <td class="num">\${pick(r?.scores?.audiovisual)}</td>
        <td>\${total === null ? '—' : total >= 0.8 ? '过' : '修'}</td>
        <td class="meta" style="font-family:var(--font);font-size:10.5px;max-width:220px">\${esc(r?.saw ?? '—')}</td>
        <td style="white-space:nowrap">
          <button class="talk-btn" data-shot="\${esc(shot.id)}" style="padding:2px 8px;font-size:11px">重拍</button>
          <button class="talk-btn" data-try="\${esc(shot.id)}" style="padding:2px 8px;font-size:11px">试</button>
          <button class="talk-btn" data-dub="\${esc(shot.id)}" style="padding:2px 8px;font-size:11px">配</button>
        </td>
      </tr>\`
    }).join('')

    box.innerHTML = \`
      <div class="card focus">
        <div class="row"><span class="name">\${esc(d.title)}</span>
          <span class="pill">\${shots.length} 镜</span>
          <span class="pill">\${shots.reduce((s, x) => s + x.dur, 0)} 秒</span>
          <span class="pill">\${d.progress ?? 0}%</span>
          <span class="pill">卡在 \${esc(STAGE_WORDS[d.stage] ?? d.stage)}</span></div>
        <div style="height:4px;background:var(--sunken);border-radius:99px;margin-top:8px;overflow:hidden">
          <div style="height:100%;width:\${d.progress ?? 0}%;background:var(--work)"></div>
        </div>
        <div class="meta">\${esc(d.brief)}</div>
        \${stageBar(d.stage)}
        \${stageNext(d.stage)}
        <div class="row" style="gap:8px;flex-wrap:wrap;margin-top:12px">
          <button class="talk-btn" data-act="run" style="border-color:var(--work);color:var(--work)">开拍（补齐没拍的镜）</button>
          <button class="talk-btn" data-act="compose">合成成片（720×1080 · 字幕 · 音轨）</button>
          <span class="meta" id="act-msg"></span>
        </div>
        <div class="meta">开拍会真的调用生成服务并计费：单镜 4 秒 720p 约 8.8 万 tokens。
        只想验流程就点某一镜的「重拍」——那一镜走占位后端，不花钱。</div>
      </div>
      \${blocked}\${warn}
      <div class="card">
        <h2 style="margin:0 0 6px">每一镜</h2>
        <table>
          <tr><th>镜号</th><th>时长</th><th>候选</th><th>挑中</th><th>总分</th><th>身份</th><th>语义</th><th>连续</th><th>音画</th><th>结论</th><th>拍成什么样</th><th>动手</th></tr>
          \${rows || '<tr><td colspan="12" class="empty">还没有镜头表</td></tr>'}
        </table>
        <div class="meta">身份 = 是不是同一张脸（没定妆图就是 0.20）；语义 = 画面对不对得上这一镜要做的事；
        连续 = 时长跟这一镜要的对不对得上；音画 = 台词放不放得下。四项加权过 0.80 才算过。</div>
      </div>
      <div class="card">
        <h2 style="margin:0 0 6px">账本</h2>
        <div id="ledger-sum" class="meta">读账本…</div>
        <table id="ledger-table"><tr><th>干了什么</th><th>谁干的</th><th>tokens</th><th>耗时</th><th>结果</th></tr></table>
      </div>
      <div class="card">
        <h2 style="margin:0 0 6px">成片</h2>
        <video id="player" controls playsinline preload="metadata"
          style="width:100%;max-height:460px;background:#000;border-radius:8px"></video>
        <div id="player-msg" class="meta">还没合成过。</div>
      </div>
    \`
    /**
     * "下一步：找谁"——**点了连第一句都替你填好。**
     * 这条是给"不知道怎么用"的人铺的路：不用想该问谁，也不用想怎么开口。
     */
    box.querySelectorAll('[data-next]').forEach(node => {
      node.addEventListener('click', () => {
        const who = node.dataset.next
        openTalk(who, NEXT_SAY[d.stage] ?? '')
      })
    })
    /**
     * **三个动词挂上来。**
     * 大按钮补齐没拍的镜；每镜两个小按钮——「重拍」走真后端要花钱（会先问一句），
     * 「试」走占位后端，用来验流程不给钱。
     */
    box.querySelectorAll('[data-act]').forEach(node => {
      node.addEventListener('click', () => {
        if (node.dataset.act === 'run') void startRun(id, '', false)
        if (node.dataset.act === 'compose') void startCompose(id)
      })
    })
    box.querySelectorAll('[data-shot]').forEach(node => {
      node.addEventListener('click', () => void startRun(id, node.dataset.shot, false))
    })
    box.querySelectorAll('[data-try]').forEach(node => {
      node.addEventListener('click', () => void startRun(id, node.dataset.try, true))
    })
    /** 「配」＝只重配音+重对口型，不动画面。改一句词不该重拍镜头。 */
    box.querySelectorAll('[data-dub]').forEach(node => {
      node.addEventListener('click', () => void startDub(id, node.dataset.dub))
    })
    void loadLedger(id)
    mountPlayer(id)
  } catch (error) {
    box.innerHTML = '<div class="empty">读不到这一部：' + esc(error.message) + '</div>'
  }
}

/** POST 一个 JSON，**不抛异常**——页面上永远要把话说完，不能白屏。 */
async function postJson(url, body) {
  try {
    const res = await fetch(url, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    })
    let data = {}
    try { data = await res.json() } catch { data = {} }
    return { status: res.status, data }
  } catch (error) {
    return { status: 0, data: { ok: false, error: error.message } }
  }
}

function actMsg(text) {
  const el = document.getElementById('act-msg')
  if (el !== null) el.textContent = text
}

/**
 * 开拍/重拍。
 *
 * 长任务不在请求里等（服务端立刻回 202），所以这里只负责"提交 + 再过几秒刷新一次"。
 * **不给用户一个转圈的等待条**——真正该看的是状态下那个百分比在动。
 */
async function startRun(id, shot, demo) {
  const what = shot === '' ? '全部没拍的镜' : shot
  if (!demo && !confirm('会用真后端出片（4 秒 720p 约 8.8 万 tokens）。\n拍：' + what + '\n继续？')) return
  actMsg(demo ? '已提交试跑（占位后端，不花钱）…' : '已提交，正在拍…')
  /**
   * **force 只对"某一镜"生效。**
   * 大按钮是"补齐没拍的镜"——要是也带 force，点一下就会把 9 镜全重拍一遍，
   * 那是 79 万 tokens 的事故，不是一次点击。
   */
  const r = await postJson('/copilot/drama/run', Object.assign(
    { id, perShot: 1 },
    shot === '' ? {} : { shot, force: true },
    demo ? { backend: 'demo' } : {},
  ))
  if (r.status === 202) {
    actMsg(demo ? '试跑已开始，几秒后刷新' : '已开拍，出片要几分钟；进度看上面那个百分比')
    setTimeout(() => show(id), demo ? 6000 : 20000)
    setTimeout(() => show(id), 60000)
    return
  }
  /** 预算超了要**直说数字**，不能只回一句"没提交上"。 */
  if (r.data.error === 'over-budget') {
    actMsg('没开拍：' + r.data.detail + '（已花 ' + r.data.spent + '）')
    return
  }
  actMsg('没提交上：' + (r.data.error ?? r.status))
}

/**
 * 只重配音（+ 重对口型）。
 *
 * 这一条**挂住请求等结果**：TTS 秒级、wav2lip 几秒，够快；
 * 而且操作的人马上要听对不对，等结果比轮询好用。
 */
async function startDub(id, shot) {
  actMsg('正在给 ' + shot + ' 重新配音、对口型…')
  const r = await postJson('/copilot/drama/dub', { id, shot })
  if (r.data.ok === true) {
    actMsg(shot + ' 配好了（' + (Number(r.data.ms) / 1000).toFixed(1) + ' 秒）')
    show(id)
    return
  }
  actMsg('配音失败：' + (r.data.why ?? r.data.error ?? r.status))
}

/** 合成。几十秒，这一条挂住请求等结果——它够快。 */
async function startCompose(id) {
  actMsg('正在合成（统一画布 + 拼接 + 混音 + 字幕）…')
  const r = await postJson('/copilot/drama/compose', { id, subtitles: true })
  if (r.data.ok === true) {
    actMsg('合成好了：' + Number(r.data.seconds).toFixed(2) + ' 秒 / ' + r.data.frames + ' 帧')
    show(id)
    return
  }
  actMsg('合成失败：' + (r.data.error ?? r.status))
}

/** 账本：**页面上这一栏是平台自己算的，不是谁汇报的。** */
async function loadLedger(id) {
  try {
    const d = await getJson('/copilot/drama/ledger?id=' + encodeURIComponent(id))
    const sum = document.getElementById('ledger-sum')
    if (sum !== null) {
      const cap = d.budget && typeof d.budget.maxTokensTotal === 'number'
        ? ' / 总上限 ' + d.budget.maxTokensTotal
        : '（没设总上限）'
      sum.innerHTML = '共 <b>' + d.tokens + '</b> tokens' + cap + ' · <b>' + (d.ms / 60000).toFixed(1)
        + '</b> 分钟机器时间 · ' + d.entries.length + ' 笔 · 失败 ' + d.failed + ' 笔'
    }
    const table = document.getElementById('ledger-table')
    if (table === null) return
    const head = '<tr><th>干了什么</th><th>谁干的</th><th>tokens</th><th>耗时</th><th>结果</th></tr>'
    table.innerHTML = head + d.entries.slice().reverse().map(e => '<tr>'
      + '<td>' + esc(e.what) + ' · ' + esc(e.kind) + '</td>'
      + '<td>' + esc(e.by) + '</td>'
      + '<td class="num">' + e.tokens + '</td>'
      + '<td class="num">' + (e.ms / 1000).toFixed(1) + 's</td>'
      + '<td>' + (e.ok ? '成' : '失败') + '</td></tr>').join('')
  } catch (error) {
    const sum = document.getElementById('ledger-sum')
    if (sum !== null) sum.textContent = '读不到账本：' + error.message
  }
}

/** 从平台自己的接口读成片——**不认磁盘路径，认 id**。 */
function mountPlayer(id) {
  const player = document.getElementById('player')
  const msg = document.getElementById('player-msg')
  if (player === null) return
  player.src = '/copilot/drama/media?id=' + encodeURIComponent(id) + '&file=out/final.mp4&t=' + Date.now()
  player.onerror = () => { if (msg !== null) msg.textContent = '还没有成片（点上面「合成成片」）。' }
  player.onloadedmetadata = () => {
    if (msg !== null) msg.textContent = '成片 ' + player.duration.toFixed(2) + ' 秒（拖进度条走的是 Range 请求）'
  }
}

/** 正在跟谁说话。 */
let talkingTo = ''

function openTalk(who, prefill) {
  /** 换人说话就清空记录——**不同人的话不能混在一个框里**。 */
  if (talkingTo !== who) document.getElementById('talk-log').innerHTML = ''
  talkingTo = who
  document.getElementById('talk-who').textContent = who
  const box = document.getElementById('talk')
  box.hidden = false
  const log = document.getElementById('talk-log')
  if (log.childElementCount === 0) {
    log.innerHTML = '<div class="msg them"><b>' + esc(who) + '</b>　我在这儿。你说。</div>'
  }
  const input = document.getElementById('talk-text')
  input.value = typeof prefill === 'string' ? prefill : ''
  input.focus()
}

/** 往对话里加一条。 */
function say(text, mine) {
  const log = document.getElementById('talk-log')
  const at = document.createElement('div')
  at.className = 'msg ' + (mine ? 'me' : 'them')
  at.innerHTML = '<b>' + esc(mine ? '你' : talkingTo) + '</b>　' + esc(text)
  log.appendChild(at)
  log.scrollTop = log.scrollHeight
}

/**
 * 说一句。
 *
 * 用的是「/copilot/expert/say」——**跟左栏点人聊天是同一个接口**，
 * 不是另开一条路。同一件事只有一个入口，否则两头说法会不一样。
 */
async function send() {
  const input = document.getElementById('talk-text')
  const button = document.getElementById('talk-send')
  const text = input.value.trim()
  if (text === '' || talkingTo === '') return
  input.value = ''
  say(text, true)
  button.disabled = true
  const log = document.getElementById('talk-log')
  const waiting = document.createElement('div')
  waiting.className = 'msg them'
  waiting.textContent = '　…'
  log.appendChild(waiting)
  log.scrollTop = log.scrollHeight
  try {
    const res = await fetch('/copilot/expert/say', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ expertId: talkingTo, text }),
    })
    const data = await res.json()
    waiting.remove()
    if (data.ok === false) { say('（没送出去：' + (data.error ?? res.status) + '）', false); return }
    say(data.reply ?? data.text ?? '（他没说话）', false)
  } catch (error) {
    waiting.remove()
    say('（没送出去：' + error.message + '）', false)
  } finally {
    button.disabled = false
  }
}

document.getElementById('talk-close').addEventListener('click', () => {
  document.getElementById('talk').hidden = true
})
document.getElementById('talk-send').addEventListener('click', send)
document.getElementById('talk-text').addEventListener('keydown', event => {
  if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) { event.preventDefault(); send() }
})

loadCrew()
loadList()
</script>
</body>
</html>`
}
