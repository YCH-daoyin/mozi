/**
 * The dashboard page, as one self-contained document.
 *
 * Why a standalone HTML page instead of another slot: the point of this screen is
 * **the projector**. It opens in its own tab, it needs no shell, and it survives the
 * shell being on another page. Everything it needs is inlined (one CSS block, one
 * script block, no build step), and the numbers arrive from
 * `/copilot/dashboard/facts` — the server computes, the page draws.
 *
 * Words live here rather than in `copy.js` on purpose: this document is not rendered
 * by the client bundle, and a shared copy module would mean shipping the whole bundle
 * to a page that shows four charts.
 *
 * @module dsh-plugin-ui-copilot/dashboard-page
 */

/** The page, with no data in it: a fetch and a render loop. */
export function renderDashboardHtml(): string {
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>墨子 · 安全看板</title>
<style>
  :root {
    --bg: #fbfaf7; --surface: #ffffff; --sunken: #f1eee7; --line: #e8e4da; --line-strong: #d8d2c4;
    --ink: #1d1b17; --soft: #5b564c; --faint: #8a8375;
    --accent: #3f56c8; --ok: #2f7a58; --warn: #a8721c; --danger: #b0433a;
    --font: 'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', 'PingFang SC', 'Microsoft YaHei', sans-serif;
    --mono: ui-monospace, SFMono-Regular, 'SF Mono', Menlo, monospace;
  }
  * { box-sizing: border-box; }
  html, body { margin: 0; height: 100%; }
  body {
    background: var(--bg); color: var(--ink); font-family: var(--font);
    font-size: 16px; line-height: 1.6; padding: 40px 48px 64px;
  }
  header { display: flex; align-items: flex-end; justify-content: space-between; gap: 24px; flex-wrap: wrap; }
  h1 { margin: 0; font-size: 30px; letter-spacing: -0.01em; }
  h1 span { color: var(--faint); font-weight: 400; font-size: 18px; margin-left: 12px; }
  .meta { color: var(--faint); font-size: 13px; text-align: right; }
  .meta b { color: var(--soft); font-weight: 600; }
  main { display: grid; gap: 20px; margin-top: 28px; grid-template-columns: 1.4fr 1fr; }
  @media (max-width: 1100px) { main { grid-template-columns: 1fr; } }
  section {
    background: var(--surface); border: 1px solid var(--line); border-radius: 16px;
    padding: 22px 24px; box-shadow: 0 1px 2px rgba(29,27,23,.04), 0 8px 20px rgba(29,27,23,.05);
  }
  section.wide { grid-column: 1 / -1; }
  h2 { margin: 0 0 4px; font-size: 17px; font-weight: 600; }
  .note { margin: 0 0 18px; color: var(--faint); font-size: 13px; }
  .empty { color: var(--faint); font-size: 14px; padding: 12px 0; }

  /* 水位线 */
  .water-head { display: flex; align-items: baseline; gap: 12px; }
  .water-value { font-size: 40px; font-weight: 600; letter-spacing: -0.02em; }
  .water-unit { color: var(--faint); font-size: 14px; }
  .bar { position: relative; height: 14px; margin: 16px 0 10px; border-radius: 999px; background: var(--sunken); overflow: hidden; }
  .bar > i { position: absolute; inset: 0 auto 0 0; border-radius: 999px; background: var(--accent); }
  .water-foot { display: flex; justify-content: space-between; color: var(--soft); font-size: 14px; }

  /* 结论分布：一条堆叠带就是全部比例，下面只留一行图例 */
  .mix { margin-top: 18px; }
  .mix-bar { display: flex; height: 22px; border-radius: 999px; overflow: hidden; background: var(--sunken); }
  .mix-bar > i { display: block; height: 100%; }
  .mix-bar > i:first-child { border-radius: 999px 0 0 999px; }
  .mix-bar > i:last-child { border-radius: 0 999px 999px 0; }
  .mix-legend { display: flex; flex-wrap: wrap; gap: 18px; margin-top: 12px; color: var(--soft); font-size: 13px; }
  .mix-legend span { display: inline-flex; align-items: center; gap: 6px; }
  .mix-legend i { width: 9px; height: 9px; border-radius: 999px; }
  .mix-legend b { color: var(--ink); font-weight: 600; font-variant-numeric: tabular-nums; }

  /* 条形图 */
  .rows { display: flex; flex-direction: column; gap: 10px; }
  .row { display: grid; grid-template-columns: 160px 1fr 48px; align-items: center; gap: 12px; }
  .row .label { color: var(--soft); font-size: 14px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .row .track { height: 10px; border-radius: 999px; background: var(--sunken); overflow: hidden; }
  .row .track > i { display: block; height: 100%; border-radius: 999px; background: var(--danger); }
  .row .value { text-align: right; font-variant-numeric: tabular-nums; color: var(--soft); font-size: 14px; }
  .row.actor .track > i { background: var(--accent); }

  /* 时间线 */
  .timeline { display: flex; flex-direction: column; }
  .event { display: grid; grid-template-columns: 64px 150px 84px 110px 1fr; align-items: baseline; gap: 12px; padding: 10px 0; border-top: 1px solid var(--line); }
  .event:first-child { border-top: none; }
  .event .time { font-family: var(--mono); color: var(--faint); font-size: 13px; }
  .event .who { color: var(--ink); font-size: 14px; }
  .event .how { font-size: 12px; color: var(--soft); }
  .event .how[data-source='manual'] { color: var(--accent); }
  .event .what { font-family: var(--mono); font-size: 13px; color: var(--soft); overflow-wrap: anywhere; }
  .event .what.merged { grid-column: 4 / -1; font-family: var(--font); font-size: 14px; color: var(--ink); }
  .event[data-kind='policy'][data-action='undo'] .how { text-decoration: line-through; text-decoration-color: var(--faint); }
  /* 两种变更用标签分开：颜色只给额度，因为钱是这一屏上唯一会被"改变上限"的东西。 */
  .event .tag { font-size: 12px; letter-spacing: 0.02em; white-space: nowrap; }
  .event .tag[data-kind='policy'] { color: var(--soft); }
  .event .tag[data-kind='budget'] { color: var(--accent); }
  .event .what.amount { font-family: var(--mono); font-size: 14px; color: var(--ink); }
  footer { margin-top: 26px; color: var(--faint); font-size: 12px; }
</style>
</head>
<body>
<header>
  <h1>墨子 · 安全看板<span>今天的调用与规矩变更</span></h1>
  <div class="meta" id="meta">正在读取…</div>
</header>

<main>
  <section id="water-section" class="wide">
    <h2>额度水位</h2>
    <p class="note">账本读数，不是预测。灰色是已经预留但还没结算的部分。</p>
    <div id="water"></div>
  </section>

  <section>
    <h2>被拦的操作 · 按工具</h2>
    <p class="note">今天被规矩直接拒掉或转人工的调用，按工具归堆。</p>
    <div id="blocked"></div>
  </section>

  <section>
    <h2>谁在调用 · 身份排行</h2>
    <p class="note">按调用次数排；解析不出身份的会话归到「其他匿名角色」。</p>
    <div id="actors"></div>
  </section>

  <section class="wide">
    <h2>安全的变更 · 时间线</h2>
    <p class="note">谁，几点，用什么方式改了规矩或额度。规则变更和额度变更分开标，两者都会落到审计流水里。</p>
    <div id="timeline"></div>
  </section>
</main>

<footer id="foot"></footer>

<script>
const pick = (id) => document.getElementById(id)
const fmt = (value) => new Intl.NumberFormat('zh-CN').format(value)
const clock = (at) => {
  const date = new Date(at)
  return String(date.getHours()).padStart(2, '0') + ':' + String(date.getMinutes()).padStart(2, '0')
}
const escape = (text) => String(text).replace(/[&<>"]/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[char])

function bars(items, keyOf, valueOf, className, emptyText) {
  if (items.length === 0) return '<div class="empty">' + (emptyText || '这一会儿还没有记录。') + '</div>'
  const max = Math.max(...items.map(valueOf), 1)
  return '<div class="rows">' + items.map((item) => {
    const width = Math.max(4, Math.round((valueOf(item) / max) * 100))
    return '<div class="row ' + (className || '') + '">'
      + '<span class="label">' + escape(keyOf(item)) + '</span>'
      + '<span class="track"><i style="width:' + width + '%"></i></span>'
      + '<span class="value">' + fmt(valueOf(item)) + '</span>'
      + '</div>'
  }).join('') + '</div>'
}

function render(facts) {
  // meta
  const since = new Date(facts.since)
  pick('meta').innerHTML = '窗口 <b>今天 ' + clock(facts.since) + ' 起</b>'
    + '<br />扫描 <b>' + fmt(facts.scanned) + '</b> 条事件，其中 <b>' + fmt(facts.inWindow) + '</b> 条落在窗口内'
    + '<br />更新于 <b>' + clock(facts.now) + '</b>'
  void since

  // water
  const water = facts.water
  if (water.state !== 'ready') {
    pick('water').innerHTML = '<div class="empty">这台机器没开额度管理，这一块读不到。</div>'
  } else {
    const percent = Math.round(water.ratio * 100)
    const tone = water.ratio >= 0.95 ? 'var(--danger)' : water.ratio >= 0.8 ? 'var(--warn)' : 'var(--accent)'
    pick('water').innerHTML =
      '<div class="water-head"><span class="water-value">' + fmt(water.used) + '</span>'
      + '<span class="water-unit">/ ' + fmt(water.limit) + ' 已用 · ' + percent + '%</span></div>'
      + '<div class="bar"><i style="width:' + percent + '%;background:' + tone + '"></i></div>'
      + '<div class="water-foot"><span>已用 ' + fmt(water.used) + '，预留 ' + fmt(water.reserved) + '</span>'
      + '<span>还剩 ' + fmt(water.available) + '</span></div>'
  }

  // outcomes: one stacked band, then a legend — a proportion you can see across a room
  const o = facts.outcomes
  const slices = [
    { key: 'blocked', label: '被拦', value: o.blocked, color: 'var(--danger)' },
    { key: 'asked', label: '问了人', value: o.asked, color: 'var(--warn)' },
    { key: 'failed', label: '出错', value: o.failed, color: '#8a3a33' },
    { key: 'ran', label: '正常', value: o.ran, color: 'var(--ok)' },
    { key: 'policy', label: '改了规矩', value: o.policy, color: 'var(--accent)' },
    /* 动钱是第六种"发生了什么"，不提它等于让比例条替这几次改动隐身。 */
    { key: 'budget', label: '动了额度', value: o.budget, color: 'var(--ink)' },
  ]
  const total = slices.reduce((sum, slice) => sum + slice.value, 0)
  const band = total === 0 ? '' :
    '<div class="mix-bar">' + slices.filter((slice) => slice.value > 0)
      .map((slice) => '<i style="width:' + (slice.value / total * 100) + '%;background:' + slice.color + '" title="' + slice.label + ' ' + slice.value + '"></i>')
      .join('') + '</div>'
  const legend = '<div class="mix-legend">' + slices
    .map((slice) => '<span><i style="background:' + slice.color + '"></i>' + slice.label + ' <b>' + fmt(slice.value) + '</b></span>')
    .join('') + '</div>'

  pick('blocked').innerHTML = bars(facts.blockedByTool, (item) => item.tool, (item) => item.count, '', '这一会儿没有被拦的调用。')
    + (total === 0 ? '' : '<div class="mix">' + band + legend + '</div>')

  // actors
  pick('actors').innerHTML = facts.actors.length === 0
    ? '<div class="empty">这一会儿还没有记录。</div>'
    : '<div class="rows">' + facts.actors.map((item) =>
        '<div class="row actor">'
        + '<span class="label">' + escape(item.actor) + '</span>'
        + '<span class="track"><i style="width:' + Math.max(4, Math.round((item.total / facts.actors[0].total) * 100)) + '%"></i></span>'
        + '<span class="value">' + fmt(item.total) + '</span>'
        + '</div>'
      ).join('') + '</div>'

  // timeline: one row per decision, not per click
  const VERB = { applied: '修改', undo: '撤销' }
  const who = (event) => event.anonymous ? '其他匿名角色' : (event.actor || '未知来源')
  const KIND = { policy: '规则变更', budget: '额度变更' }
  /* 同一个词在两种变更里意思不同：改规矩的是"对话改"，改额度的是"在向导里填"。 */
  const gear = (event) => event.kind === 'budget'
    ? (event.sources[0] === 'manual' ? '手动挡填的' : '向导里填的')
    : event.sources.length === 1
      ? (event.sources[0] === 'manual' ? '手动修改' : '对话修改')
      : '两种方式'

  pick('timeline').innerHTML = facts.timeline.length === 0
    ? '<div class="empty">今天还没有人改过规矩或额度。</div>'
    : '<div class="timeline">' + facts.timeline.map((event) => {
        const verbs = event.actions.map((action) => VERB[action] || action).join('并')
        const merged = event.count > 1
        const isBudget = event.kind === 'budget'
        /* 钱只说数字与方向，不说"几条规则"——那不是它能数的东西。 */
        const where = isBudget
          ? (event.before === undefined
            ? '上限改成 ' + fmt(event.after)
            : fmt(event.before) + ' → ' + fmt(event.after))
          : event.roles.length > 0 ? event.roles.join('、') : (event.files[0] || '')
        return '<div class="event" data-kind="' + event.kind + '" data-action="' + event.actions[0] + '">'
          + '<span class="time">' + clock(event.at) + '</span>'
          + '<span class="who">' + escape(who(event)) + '</span>'
          + '<span class="tag" data-kind="' + event.kind + '">' + KIND[event.kind] + '</span>'
          + (merged
            ? '<span class="what merged">' + escape(verbs + '了 ' + where + ' 的 ' + event.count + ' 条规则（' + gear(event) + '）') + '</span>'
            : '<span class="how" data-source="' + event.sources[0] + '">'
              + (event.actions[0] === 'undo' ? '撤销 · ' : '')
              + gear(event) + '</span>'
              + '<span class="what' + (isBudget ? ' amount' : '') + '">' + escape(where) + '</span>')
          + '</div>'
      }).join('') + '</div>'

  pick('foot').textContent = '这张屏只覆盖屏幕缓冲里的最近事件；完整流水在审计 sink 里。刷新间隔 15 秒。'
}

async function tick() {
  try {
    const response = await fetch('/copilot/dashboard/facts', { credentials: 'same-origin' })
    if (!response.ok) throw new Error('HTTP ' + response.status)
    render(await response.json())
  } catch (error) {
    pick('meta').textContent = '读不到数据：' + String(error.message || error)
  }
}

void tick()
setInterval(tick, 15000)
</script>
</body>
</html>`
}
