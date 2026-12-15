/**
 * **脉 · 页面。**
 *
 * 2026-12-13。老板："我第一眼就能发现异常。因为如果只看他回复的结果，
 * 很多时候就发现不了内部的严重 bug 和逻辑缺失。"
 *
 * 但"第一眼"不是靠把流程画得好看——那天六个 bug 里，没有一个长得像"流程没画清"，
 * 全都是**两个数对不上**（手 9 只 / 说 10 只；写 expert:甲 / 查 甲）。
 * 所以这一页的主位留给**矛盾**，流程只是它的证据。
 *
 * 三条铁律，违反任何一条这页就会没人开：
 *   一、默认折叠成一行：`11:08:03 侦察兵 · 9 步 · 2.2s · 2 异常`。
 *       一次交互一整屏，第三天就没人看了。
 *   二、没有异常的那一轮**不占视觉**——灰掉、缩到一行，不跟红的抢。
 *   三、异常必须带"去哪儿看"，不是只报"有异常"。报而不指，等于没说。
 *
 * 整页是一个模板字符串：注释里不许出现反引号，正则里不许写 `\/`
 * （`prospect-page.ts` 上为此整页 JS 死过三次）。
 */

const CSS = `
  :root {
    --paper: #f4efe6; --ink: #2a241d; --ink-soft: #6b6155; --ink-faint: #9a8f80;
    --line: #d8cfc0; --accent: #8a5a2b; --warn: #b4542e; --ok: #5d7a4a; --panel: #faf6ef;
    --red: #a8321f; --amber: #a5762b;
  }
  * { box-sizing: border-box; }
  /**
   * **这一页的所有字都要能选中、能复制。**
   *
   * 老板 2026-12-13："内容应该可以被拷贝。"
   * 他要把提示词原文贴到别处去比对，选不中就等于没给。
   * 按钮文字照常不选（免得点的时候选中一片）。
   */
  html, body { height: 100%; margin: 0; }
  body {
    background: var(--paper); color: var(--ink);
    font-family: "Noto Serif SC", "Songti SC", "STSong", serif; font-size: 15px;
    display: flex; flex-direction: column; overflow: hidden;
    user-select: text; -webkit-user-select: text;
  }
  button { user-select: none; }
  /**
   * **滚动条**：整页在窄窗里也要能翻。
   *
   * 老板："切脉的结果页面应该有滚动条可以翻页。"
   * 原来只有 #findings / #traces 各自滚，窗口一矮，顶栏以外全挤在一格里。
   */
  #body { overflow: auto; }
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
  .btn.on { background: var(--accent); color: #fff; border-color: var(--accent); }

  #body { flex: 1; display: flex; min-height: 0; }

  /* ── 左：矛盾。第一眼要看的就是这一栏 ── */
  #left { width: 46%; min-width: 360px; display: flex; flex-direction: column; border-right: 1px solid var(--line); transition: width .18s ease; }
  /**
   * **零异常时这一栏收窄。**
   *
   * 第一版固定 46%，正常情况下左边一大片空白——空白会让人以为"页面坏了"，
   * 而它其实在说"今天没事"。收窄之后，"没事"是一句很轻的话，
   * 有事的时候它自己会撑开、抢回视线。
   */
  body.calm #left { width: 26%; min-width: 260px; }
  body.calm #findings { display: flex; align-items: flex-start; }
  #leftHead {
    padding: 10px 16px; border-bottom: 1px solid var(--line); background: var(--panel);
    font-size: 12.5px; color: var(--ink-soft); display: flex; align-items: center; gap: 10px; flex: 0 0 auto;
  }
  #leftHead b { color: var(--red); font-weight: 600; }
  #findings { flex: 1; overflow: auto; padding: 10px 12px; }

  .find {
    border: 1px solid var(--line); border-left: 3px solid var(--red);
    background: #fff; border-radius: 3px; padding: 10px 12px; margin-bottom: 10px;
  }
  .find.amber { border-left-color: var(--amber); }
  .find .rule {
    font-size: 11px; letter-spacing: .08em; color: var(--ink-faint);
    font-family: ui-monospace, Menlo, monospace;
  }
  .find .what { margin: 4px 0 6px; font-size: 14.5px; line-height: 1.5; }
  .find .where { font-size: 12.5px; color: var(--ink-soft); }
  .find .where::before { content: "去哪儿看："; color: var(--ink-faint); }
  .find .ev {
    margin-top: 8px; padding-top: 8px; border-top: 1px dashed var(--line);
    font-family: ui-monospace, Menlo, monospace; font-size: 11.5px; color: var(--ink-faint);
    white-space: pre-wrap; word-break: break-all;
  }
  .empty { color: var(--ink-faint); font-size: 13px; padding: 18px 6px; line-height: 1.7; }

  /* ── 右：每一轮。默认一行 ── */
  #right { flex: 1; display: flex; flex-direction: column; min-width: 0; }
  #rightHead {
    padding: 10px 16px; border-bottom: 1px solid var(--line); background: var(--panel);
    font-size: 12.5px; color: var(--ink-soft); flex: 0 0 auto;
  }
  #traces { flex: 1; overflow: auto; padding: 8px 10px; }

  /**
   * **她身上的曲线**（2026-12-13 22:1x）。
   *
   * 一张小卡一条线：名字 + 当前值 + 折线。十二张铺成网格，
   * 一屏就能看出"哪条在爬、哪条是平的"——**平的才是问题**（激素没在消长）。
   */
  #bodyCurves {
    display: flex; flex-wrap: wrap; gap: 8px;
    padding: 8px 10px; border-bottom: 1px solid var(--line);
    max-height: 210px; overflow: auto;
  }
  #bodyCurves .empty { color: var(--ink-faint); font-size: 12px; padding: 6px 2px; }
  .bcurve {
    width: 180px; border: 1px solid var(--line); border-radius: 6px;
    padding: 4px 6px 2px; background: var(--card);
  }
  .bhead { display: flex; justify-content: space-between; font-size: 11px; color: var(--ink-dim); }
  .bname { letter-spacing: 0.02em; }
  .bval { font-variant-numeric: tabular-nums; color: var(--ink); }
  .spark { margin-top: 2px; }
  /**
   * 事件条：整段时间一条横轴，每一竖是一个时刻。
   * 说话（talk）和动作（act）两种颜色——**一眼看出那句"妩媚"落在哪一刻**。
   */
  .markStrip {
    position: relative; height: 22px; width: 100%; margin: 2px 0 0;
    border-bottom: 1px solid var(--line); background: linear-gradient(180deg, transparent, rgba(0,0,0,0.03));
  }
  .markTick {
    position: absolute; bottom: 0; width: 2px; height: 18px; border-radius: 1px;
    background: var(--ink-faint); cursor: help;
  }
  .markTick.talk { background: var(--blue); }
  .markTick.act { background: var(--ok); }
  .markTick.world { background: var(--ink-faint); opacity: 0.55; }
  .markTick.relation { background: var(--amber); }
  .markLegend {
    display: flex; gap: 12px; flex-wrap: wrap; align-items: center;
    font-size: 11px; color: var(--ink-dim); padding: 3px 2px 6px;
  }
  .markKey { display: inline-flex; align-items: center; gap: 4px; }
  .markKey i { width: 3px; height: 11px; border-radius: 1px; display: inline-block; }
  .markKey.talk i { background: var(--blue); }
  .markKey.act i { background: var(--ok); }
  .markKey.world i { background: var(--ink-faint); opacity: 0.55; }
  .markKey.relation i { background: var(--amber); }
  .markKey b { font-weight: 400; }

  .tr { border: 1px solid transparent; border-bottom-color: var(--line); }
  .tr.bad { border-color: #e3c4bb; background: #fffaf8; }
  .row {
    display: flex; align-items: baseline; gap: 10px; padding: 8px 10px;
    cursor: pointer; font-size: 13.5px;
  }
  .row:hover { background: #efe7d9; }
  .row .t { font-family: ui-monospace, Menlo, monospace; font-size: 12px; color: var(--ink-faint); }
  .row .who { min-width: 72px; }
  .row .meta { color: var(--ink-soft); font-size: 12.5px; }
  .row .flag { margin-left: auto; font-size: 12px; }
  .tr.bad .flag { color: var(--red); font-weight: 600; }
  .tr.good .flag { color: var(--ok); }

  /* 时间轴 */
  .steps { padding: 2px 10px 12px 26px; display: none; }
  .tr.open .steps { display: block; }
  .step { position: relative; padding: 5px 0 5px 16px; font-size: 13px; border-left: 1px solid var(--line); }
  .step::before {
    content: ""; position: absolute; left: -4px; top: 12px;
    width: 7px; height: 7px; border-radius: 50%; background: var(--line);
  }
  .step.hot::before { background: var(--red); }
  .step .k {
    font-family: ui-monospace, Menlo, monospace; font-size: 11.5px;
    color: var(--ink-faint); margin-right: 8px;
  }
  .step .ms { float: right; font-family: ui-monospace, Menlo, monospace; font-size: 11.5px; color: var(--ink-faint); }
  .step.hot { color: var(--red); }
  .row { white-space: nowrap; }

  /* ── 上下文：这一轮到底喂进去了什么 ── */
  .ctx {
    margin: 4px 0 10px 16px; padding: 10px 12px;
    border: 1px dashed var(--line); border-radius: 3px; background: #fffdf8;
    font-size: 12.5px;
  }
  .ctx h4 {
    margin: 0 0 8px; font-size: 12px; font-weight: 600; letter-spacing: .06em;
    color: var(--ink-soft);
  }
  .ctx .sum { color: var(--ink-faint); font-size: 12px; margin-bottom: 8px; }
  .ctx .blk {
    display: flex; gap: 8px; padding: 4px 0; border-bottom: 1px dotted var(--line);
    line-height: 1.5;
  }
  .ctx .blk:last-child { border-bottom: none; }
  .ctx .blk .n {
    flex: 0 0 30px; color: var(--ink-faint);
    font-family: ui-monospace, Menlo, monospace; font-size: 11px;
  }
  .ctx .blk .c { flex: 0 0 52px; color: var(--ink-faint); font-size: 11px; text-align: right; }
  .ctx .blk .h { flex: 1; color: var(--ink); word-break: break-all; }
  .ctx .tools { display: flex; flex-wrap: wrap; gap: 4px; margin: 6px 0; }
  .ctx .tool {
    padding: 1px 7px; border-radius: 999px; background: #efe7d9;
    font-family: ui-monospace, Menlo, monospace; font-size: 11px; color: var(--ink-soft);
  }
  .ctx .card {
    padding: 3px 0 3px 10px; border-left: 2px solid var(--line);
    color: var(--ink-soft); margin: 4px 0;
  }
  .ctx .more {
    margin-top: 8px; font-size: 12px; color: var(--accent);
    background: none; border: none; padding: 0; cursor: pointer; text-decoration: underline;
  }
  .ctx .src { display: block; margin-top: 2px; font-size: 11px; color: var(--ink-faint); }
  .ctx .bodyGrid {
    display: grid; grid-template-columns: repeat(auto-fill, minmax(132px, 1fr));
    gap: 4px 10px; margin: 6px 0;
    font-family: ui-monospace, Menlo, monospace; font-size: 11.5px;
  }
  .ctx .bodyGrid .k { color: var(--ink-faint); }
  .ctx .bodyGrid .v { color: var(--ink); }
  .ctx .bodyGrp { margin: 8px 0 2px; font-size: 11px; letter-spacing: .06em; color: var(--ink-soft); }

  /* 全集与下落：这一轮少了哪几段 */
  .ctx .missHead { display: flex; gap: 10px; align-items: baseline; margin: 8px 0 4px; font-size: 11px; color: var(--ink-soft); }
  .ctx .missHead b { color: var(--ink); font-weight: 600; }
  .ctx .miss { display: flex; gap: 8px; padding: 3px 0; font-size: 12px; line-height: 1.5; border-top: 1px dotted var(--line); }
  .ctx .miss .tag {
    flex: 0 0 auto; padding: 0 6px; border-radius: 999px; font-size: 10.5px;
    background: #efe7d9; color: var(--ink-soft);
  }
  .ctx .miss .tag.now { background: #e6eef7; }
  .ctx .miss .tag.past { background: #f0ead9; }
  .ctx .miss .tag.future { background: #eae6f5; }
  .ctx .miss .nm { flex: 0 0 auto; color: var(--ink); }
  .ctx .miss .ty { flex: 1; color: var(--ink-faint); font-size: 11px; }
  .ctx .miss.unsigned .nm { color: var(--ink-faint); }
  .ctx pre {
    margin: 8px 0 0; padding: 8px; max-height: 260px; overflow: auto;
    background: #f7f3ea; border: 1px solid var(--line); border-radius: 3px;
    font-family: ui-monospace, Menlo, monospace; font-size: 11.5px; line-height: 1.6;
    white-space: pre-wrap; word-break: break-all;
  }

  /**
   * **窄屏（浮窗 620px）：左右改上下。**
   *
   * 踩过：按全屏做的那一版塞进浮窗之后，"6 步 · 干净"被挤成两行，
   * 每行都高了一截，一屏只看得到六轮。浮窗是它最常见的形态——
   * 跟人说话时点开的那一扇——就得按浮窗的宽度先做对。
   */
  @media (max-width: 760px) {
    #body { flex-direction: column; }
    #left { width: 100%; min-width: 0; border-right: none; border-bottom: 1px solid var(--line); max-height: 44%; }
    body.calm #left { width: 100%; }
    .row .who { min-width: 0; }
    .steps { padding-left: 20px; }
  }
`

const JS = String.raw`
(function () {
  /**
   * **跟谁对话时打开的，就只看谁。**
   *
   * 从 URL 上的 entity 参数读，不是从全局筛。理由是老板那句话：
   * "是每个智能体的内部处理逻辑的关键脉络"——它跟着**那个身体**走，
   * 不是跟着"整个系统"走。不带参数时退化成全部（回看用）。
   */
  var params = new URLSearchParams(location.search);
  var who = params.get('entity') || '';
  var state = { filter: who, open: {}, timer: null };

  function el(tag, cls, text) {
    var node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function hhmmss(at) {
    var d = new Date(at);
    function pad(n) { return n < 10 ? '0' + n : '' + n; }
    return pad(d.getHours()) + ':' + pad(d.getMinutes()) + ':' + pad(d.getSeconds());
  }

  function secs(t) {
    if (!t.endedAt) return '—';
    return ((t.endedAt - t.startedAt) / 1000).toFixed(1) + 's';
  }

  function drawFindings(findings) {
    var box = document.getElementById('findings');
    box.textContent = '';
    if (!findings.length) {
      box.appendChild(el('div', 'empty', '这一批没有对不上的地方。\n没有异常时这一栏就该是空的——不是因为它没干活。'));
      return;
    }
    findings.forEach(function (f) {
      var card = el('div', 'find' + (f.level === 'amber' ? ' amber' : ''));
      card.appendChild(el('div', 'rule', f.rule + ' · ' + hhmmss(f.at) + ' · ' + f.actor));
      card.appendChild(el('div', 'what', f.what));
      card.appendChild(el('div', 'where', f.where));
      if (f.evidence && f.evidence.length) card.appendChild(el('div', 'ev', f.evidence.join('\n')));
      box.appendChild(card);
    });
  }

  /**
   * 元 LLM 的卡：一张 = 一个人一天里"替她想"的所有步骤。
   *
   * 每一行是一次调用（记忆官 / 反思 / 自画像 / 一天收账 / 三观重算）。
   * 点开它，是三段原文：她看到的世界（system）、这一轮要它办的事（user）、它写下的（out）。
   * **默认全折叠**：这些东西一天几十次，全展开就没法看了。
   */
  /**
   * 一次元 LLM 调用的三段原文，折叠着给。
   *
   * 抽出来是因为它有两个落点：单独的「元 LLM」卡，和**她开口那一轮里的一步**
   * （记忆官就在那一轮里跑，属于"她这一句是怎么来的"，不该只在另一栏出现）。
   */
  function appendMetaDetail(card, meta) {
    [
      ['输入 · 她看的世界', meta.system],
      ['输入 · 这一轮要它办的事', meta.user],
      ['它写下的', meta.out],
    ].forEach(function (pair) {
      if (!pair[1]) return;
      card.appendChild(el('div', 'sum', pair[0] + ' · ' + String(pair[1].length) + ' 字'));
      var pre = el('pre', '');
      pre.style.display = 'none';
      pre.textContent = pair[1];
      var btn = el('button', 'more', '展开');
      btn.onclick = function () {
        var shown = pre.style.display !== 'none';
        pre.style.display = shown ? 'none' : 'block';
        btn.textContent = shown ? '展开' : '收起';
      };
      card.appendChild(btn);
      card.appendChild(pre);
    });
  }

  function drawMetaCard(t) {
    var box = document.getElementById('traces');
    var wrap = el('div', 'tr good' + (state.open[t.trace] ? ' open' : ''));
    var row = el('div', 'row');
    row.appendChild(el('span', 't', hhmmss(t.startedAt)));
    row.appendChild(el('span', 'who', '元 LLM · ' + t.actor));
    row.appendChild(el('span', 'meta', t.steps + ' 次'));
    row.appendChild(el('span', 'flag', '替她想的那几步'));
    row.onclick = function () {
      state.open[t.trace] = !state.open[t.trace];
      wrap.classList.toggle('open');
    };
    wrap.appendChild(row);
    var steps = el('div', 'steps');
    t.stepsDetail.forEach(function (s) {
      var card = el('div', 'ctx');
      card.appendChild(el('h4', '', hhmmss(s.at) + ' · ' + s.step));
      if (s.meta) appendMetaDetail(card, s.meta);
      steps.appendChild(card);
    });
    wrap.appendChild(steps);
    box.appendChild(wrap);
  }

  /**
   * **她身上的曲线。**
   *
   * 老板 2026-12-13 22:06："激素参数的消长机制，我觉不出来起作用啊，
   * 能不能把身体各个参数的即时变化曲线也调出来。"
   *
   * 之前 body_state 只有一行快照，"消长"在界面上根本不存在。
   * 现在每 30 秒一个采样点，这里只画线、不解读——**曲线怎么读是他的判断**。
   */
  var BODY_KEYS = [
    ['hormone', 'dopamine', '多巴胺'],
    ['hormone', 'cortisol', '皮质醇'],
    ['hormone', 'oxytocin', '催产素'],
    ['hormone', 'opioid', '阿片'],
    ['hormone', 'testosterone', '睾酮'],
    ['hormone', 'estrogen', '雌激素'],
    ['body', 'hr', '心率'],
    ['body', 'breathRate', '呼吸'],
    ['body', 'tempSkin', '皮温'],
    ['body', 'sweat', '汗'],
    ['body', 'tone', '肌张力'],
    ['body', 'arousal', '唤起']
  ];

  /**
   * 画一条线。**时间轴用整段的 since→until，不是这条线自己的首尾。**
   *
   * 十二张卡共用一条横轴，竖着的"事件线"才能对齐——不然每张卡各缩各的，
   * 同一个时刻落在十二个不同的横坐标上，越看越乱。
   */
  function paintLine(card, points, color, t0, t1) {
    if (points.length < 2) return;
    var w = 260, h = 54;
    var span = Math.max(1, t1 - t0);
    var min = Math.min.apply(null, points.map(function (p) { return p.v; }));
    var max = Math.max.apply(null, points.map(function (p) { return p.v; }));
    var pad = (max - min) * 0.15 || 0.05;
    min -= pad; max += pad;
    var d = points.map(function (p, i) {
      var x = ((p.at - t0) / span) * w;
      var y = h - ((p.v - min) / (max - min)) * h;
      return (i === 0 ? 'M' : 'L') + x.toFixed(1) + ',' + y.toFixed(1);
    }).join(' ');
    var svg = '<svg viewBox="0 0 ' + w + ' ' + h + '" preserveAspectRatio="none"'
      + ' style="width:100%;height:' + h + 'px;display:block">'
      + '<path d="' + d + '" fill="none" stroke="' + color + '" stroke-width="1.3"/></svg>';
    var box = el('div', 'spark');
    box.innerHTML = svg;
    card.appendChild(box);
  }

  function drawBody(data) {
    var host = document.getElementById('bodyCurves');
    if (host === null) return;
    host.textContent = '';
    var series = (data && data.series) || [];
    if (series.length === 0) {
      host.appendChild(el('div', 'empty', '还没有身体采样。每写一次身体状态记一个点（约 30 秒），等一会儿再看。'));
      return;
    }
    var last = series[series.length - 1].value || {};
    var t0 = data.since, t1 = data.until;
    /**
     * **她身上动过的那些时刻。**
     *
     * 数值的消长是小时级，事件是秒级——把事件画在时间轴上，
     * 才能看出"这一下之后激素跳了没有"。条的宽度就是整段时间，
     * 每一条竖线是一个时刻；鼠标停上去看是什么事。
     */
    var marks = data.marks || [];
    if (marks.length > 0) {
      var strip = el('div', 'markStrip');
      var span = Math.max(1, t1 - t0);
      /**
       * **四类事，四种颜色。**
       *
       * 老板 2026-12-13 22:34："可以。"（指把事件按类型分色）
       *
       * 挤在一根轴上，全是同一种灰就分不出"她先开口"还是"世界先敲她"。
       * 分成四类，一眼看出这一刻是谁先动的：
       *   说话（她开口）/ 做事（她动手）/ 被撞（世界敲门）/ 关系动了。
       */
      var kindClass = function (kind) {
        if (kind === 'speak') return 'talk';
        if (kind === 'act_done' || kind === 'act_failed' || kind === 'self_act') return 'act';
        if (kind === 'stage_up' || kind === 'stage_down' || kind === 'feel') return 'relation';
        return 'world';
      };
      marks.forEach(function (m) {
        var pct = ((m.at - t0) / span) * 100;
        var tick = el('span', 'markTick ' + kindClass(m.kind));
        tick.style.left = pct.toFixed(2) + '%';
        tick.title = hhmmss(m.at) + ' ' + m.kind + '：' + m.text;
        strip.appendChild(tick);
      });
      host.appendChild(strip);
      var legend = el('div', 'markLegend');
      [['talk', '她说话'], ['act', '她动手'], ['world', '世界敲门'], ['relation', '关系动了']].forEach(function (row) {
        var item = el('span', 'markKey ' + row[0]);
        item.appendChild(el('i', ''));
        item.appendChild(el('b', '', row[1]));
        legend.appendChild(item);
      });
      legend.appendChild(el('b', '', '共 ' + String(marks.length) + ' 处，停在线上去看是什么'));
      host.appendChild(legend);
    }
    BODY_KEYS.forEach(function (row) {
      var group = row[0] === 'hormone' ? 'hormones' : 'physiology';
      var points = series
        .map(function (item) {
          var g = (item.value || {})[group] || {};
          var v = g[row[1]];
          return typeof v === 'number' ? { at: item.at, v: v } : null;
        })
        .filter(function (item) { return item !== null; });
      if (points.length === 0) return;
      var card = el('div', 'bcurve');
      var head = el('div', 'bhead');
      head.appendChild(el('span', 'bname', row[2]));
      var now = ((last[group] || {})[row[1]]);
      head.appendChild(el('span', 'bval', typeof now === 'number' ? now.toFixed(2) : '-'));
      card.appendChild(head);
      paintLine(card, points, row[0] === 'hormone' ? 'var(--blue)' : 'var(--ok)', t0, t1);
      host.appendChild(card);
    });
    host.appendChild(el('div', 'sum', '采样 ' + String(series.length) + ' 个点 · '
      + hhmmss(data.since) + ' → ' + hhmmss(data.until) + '（只画线，不解读）'));
  }

  function pullBody() {
    var entity = state.filter || '';
    var url = '/copilot/pulse/body?hours=4' + (entity === '' ? '' : '&entity=' + encodeURIComponent(entity));
    fetch(url, { credentials: 'same-origin' })
      .then(function (r) { return r.json(); })
      .then(function (data) { if (data && data.ok) drawBody(data); })
      .catch(function () { /* 拉不到就保持上一帧 */ });
  }

  function drawTraces(traces) {
    var box = document.getElementById('traces');
    box.textContent = '';
    if (!traces.length) {
      box.appendChild(el('div', 'empty', '还没有交互记录。跟谁说一句话，这里就会出现一轮。'));
      return;
    }
    traces.forEach(function (t) {
      if (state.filter && t.actor !== state.filter) return;
      /**
       * **替她想的那几步，单独一种卡。**
       *
       * 老板 2026-12-13 20:10："对于元 LLM，输入输出都重要。"
       * 这一栏过去在脉里一条都没有——不是没埋，是埋点只认交互上下文。
       * 现在它们走 meta:actor 这条流，进来看得见：它看到了什么、写下了什么。
       */
      if (t.trace.indexOf('meta:') === 0) { drawMetaCard(t); return; }
      var wrap = el('div', 'tr ' + (t.ok ? 'good' : 'bad') + (state.open[t.trace] ? ' open' : ''));
      var row = el('div', 'row');
      row.appendChild(el('span', 't', hhmmss(t.startedAt)));
      row.appendChild(el('span', 'who', t.actor));
      row.appendChild(el('span', 'meta', t.steps + ' 步 · ' + secs(t)));
      var red = t.findings.filter(function (f) { return f.level === 'red'; }).length;
      var amber = t.findings.length - red;
      var flag = el('span', 'flag', red > 0 ? red + ' 异常' + (amber ? ' · ' + amber + ' 留意' : '') : '干净');
      row.appendChild(flag);
      row.onclick = function () {
        state.open[t.trace] = !state.open[t.trace];
        wrap.classList.toggle('open');
      };
      wrap.appendChild(row);

      var steps = el('div', 'steps');
      /**
       * **上下文**：这一轮到底喂进去了什么。
       *
       * 老板 2026-12-13："把上下文结构性的展现出来，这样我们就知道问题所在了。"
       * 所以不是丢一整坨提示词让人自己读——先给结构（几块、每块多少字、开头），
       * 想读全文再点。工具和记忆卡单独列：它们是"给了哪些"里最常出问题的那两样。
       */
      var promptStep = null;
      var recallStep = null;
      var bodyStep = null;
      t.stepsDetail.forEach(function (s) {
        if (s.ctxFile) promptStep = s;
        if (s.cards && s.cards.length) recallStep = s;
        if (s.body) bodyStep = s;
      });
      /**
       * **这一轮里"替她想"的那几步，就摆在这一轮里。**
       *
       * 记忆官是在她说这句话之前跑的：它写了【你此刻】，也决定翻哪几条记忆。
       * 所以它属于"她这一句是怎么来的"，不该只活在另一个栏里。
       * 点开看它当时看到的和她写下的——**输入输出都要**（老板 20:10 的话）。
       */
      t.stepsDetail.forEach(function (s) {
        if (!s.meta) return;
        var metaCard = el('div', 'ctx');
        metaCard.appendChild(el('h4', '', '元 LLM · ' + s.meta.label + ' · ' + hhmmss(s.at)));
        appendMetaDetail(metaCard, s.meta);
        steps.appendChild(metaCard);
      });
      /**
       * **她的身体，原样摆出来。**
       *
       * 老板："她的身体各个参数反应的状态。情绪这些都是身体参数的衍生物……
       * 让我看到她的当前原始状态，然后看看提示词里到底怎么给的。"
       *
       * 所以这里只给数字，不写"她有点紧张"——那是他的判断，不是页面的。
       */
      if (bodyStep) {
        var bodyBox = el('div', 'ctx');
        bodyBox.appendChild(el('h4', '', '她的身体（这一轮开口前的原始参数）'));
        var groups = [
          ['身体', ['body.hr', 'body.breathRate', 'body.strength', 'body.tempCore', 'body.tempSkin', 'body.tremor', 'body.sweat', 'body.wetness', 'body.flush']],
          ['激素', ['hormone.dopamine', 'hormone.opioid', 'hormone.oxytocin', 'hormone.prolactin', 'hormone.cortisol']],
          ['情绪（PAD，由上面派生）', ['pad.pleasure', 'pad.arousal', 'pad.dominance']],
        ];
        groups.forEach(function (pair) {
          var keys = pair[1].filter(function (k) { return typeof bodyStep.body[k] === 'number' });
          if (!keys.length) return;
          bodyBox.appendChild(el('div', 'bodyGrp', pair[0]));
          var grid = el('div', 'bodyGrid');
          keys.forEach(function (k) {
            var row = el('div', '');
            row.appendChild(el('span', 'k', k.replace(/^(body|hormone|pad)\./, '') + '：'));
            row.appendChild(el('span', 'v', String(bodyStep.body[k])));
            grid.appendChild(row);
          });
          bodyBox.appendChild(grid);
        });
        steps.appendChild(bodyBox);
      }
      if (promptStep) {
        /**
         * 变量名不许叫 box：这个函数开头已经有一个 box（右栏容器），
         * var 会把它覆盖掉，后面的 box.appendChild(wrap) 全挂到这张卡里。
         * 踩过一次：整栏空着、计数还是 0，还好这个 catch 已经会打错了。
         * （顺带：这份文件是模板字符串，注释里写反引号会把页面截断。）*/
        var ctxBox = el('div', 'ctx');
        ctxBox.appendChild(el('h4', '', '这一轮喂进去的上下文'));
        if (promptStep.tools && promptStep.tools.length) {
          ctxBox.appendChild(el('div', 'sum', '拨出去的手 ' + promptStep.tools.length + ' 只'));
          var tools = el('div', 'tools');
          promptStep.tools.forEach(function (name) { tools.appendChild(el('span', 'tool', name)) });
          ctxBox.appendChild(tools);
        }
        if (recallStep) {
          ctxBox.appendChild(el('div', 'sum', '摆了 ' + recallStep.cards.length + ' 张记忆卡进窗口'));
          recallStep.cards.forEach(function (text) { ctxBox.appendChild(el('div', 'card', text)) });
        }
        if (promptStep.ctxFile) {
          var holder = el('div', '');
          holder.appendChild(el('div', 'sum', '系统提示全文（加载中…）'));
          ctxBox.appendChild(holder);
          fetch('/copilot/pulse/context?trace=' + encodeURIComponent(t.trace), { credentials: 'same-origin' })
            .then(function (r) { return r.json() })
            .then(function (body) {
              holder.textContent = '';
              if (!body || !body.ok) { holder.appendChild(el('div', 'sum', '取不到全文')); return }
              var listNow = (promptStep.blocks && promptStep.blocks.length) ? promptStep.blocks : (body.blocks || []);
              holder.appendChild(el('div', 'sum', String(body.chars) + ' 字 · 拼成 ' + String(listNow.length) + ' 段（下面每段都带出处）'));
              /**
               * **段清单用后端拼的时候记下的那一份，不是按空行回切的。**
               *
               * 老板："每一段提示词的来源和依据也要可以查看。"
               * promptStep.blocks 每一条都是拼提示词时 part(id, source, text) 记下的，
               * 一段一行、出处是真出处（哪个文件/哪张表/哪次反思），不是按开头猜的。
               * 认不出的那部分后端折成一行"未标注"，这里照原样显示，不替它编。
               */
              var list = (promptStep.blocks && promptStep.blocks.length) ? promptStep.blocks : (body.blocks || []);
              list.forEach(function (b, i) {
                var row = el('div', 'blk');
                row.appendChild(el('span', 'n', '#' + String(i + 1)));
                row.appendChild(el('span', 'c', String(b.chars) + '字'));
                var cell = el('span', 'h', b.head);
                if (b.source) cell.appendChild(el('span', 'src', '来源：' + b.source));
                row.appendChild(cell);
                holder.appendChild(row);
              });
              var open = el('button', 'more', '看全文');
              var pre = el('pre', '');
              pre.style.display = 'none';
              pre.textContent = body.text || '';
              open.onclick = function () {
                var shown = pre.style.display !== 'none';
                pre.style.display = shown ? 'none' : 'block';
                open.textContent = shown ? '看全文' : '收起全文';
              };
              holder.appendChild(open);
              holder.appendChild(pre);
            })
            .catch(function () { holder.textContent = '取不到全文' });
        }
        steps.appendChild(ctxBox);
      }

      /**
       * **这一轮少了哪几段。**
       *
       * 老板："现在的 27 段算不算一个全集？"——不算。全集 64 段，这一轮亮十几个。
       * 从前没人知道少了什么；现在少了什么、为什么没亮，都摆在这儿。
       * 分两堆：已署名的（可信，就是没亮）、还没署名的（**判定不了**，不假装知道）。
       */
      if (promptStep && promptStep.context) {
        var c = promptStep.context;
        var missBox = el('div', 'ctx');
        var head = el('div', 'missHead');
        head.appendChild(el('b', '', '全集 ' + String(c.total) + ' 段'));
        head.appendChild(el('span', '', '这轮亮 ' + String(c.seen.length) + ' 段'));
        head.appendChild(el('span', '', '没亮 ' + String(c.missingSigned.length) + ' 段（已署名）'));
        head.appendChild(el('span', '', '待接入 ' + String(c.missingUnsigned.length) + ' 段'));
        missBox.appendChild(head);
        missBox.appendChild(el('div', 'sum', '下面每一行都是"它没进提示词，这是它本该在的条件"。查得到＝没丢。'));
        var slotName = { now: '当前', past: '曾在', future: '将来' };
        var addRow = function (row, unsigned) {
          var line = el('div', 'miss' + (unsigned ? ' unsigned' : ''));
          line.appendChild(el('span', 'tag ' + row.slot, slotName[row.slot] || row.slot));
          line.appendChild(el('span', 'nm', row.name || row.id));
          line.appendChild(el('span', 'ty', (unsigned ? '未接入 · ' : '') + row.today));
          missBox.appendChild(line);
        };
        c.missingSigned.forEach(function (row) { addRow(row, false) });
        c.missingUnsigned.forEach(function (row) { addRow(row, true) });
        steps.appendChild(missBox);
      }
      var hot = {};
      t.findings.forEach(function (f) {
        (f.evidence || []).forEach(function (line) {
          var seq = parseInt(line.slice(0, 2), 10);
          if (!isNaN(seq)) hot[seq] = true;
        });
      });
      t.stepsDetail.forEach(function (s, index) {
        var node = el('div', 'step' + (hot[index + 1] ? ' hot' : ''));
        node.appendChild(el('span', 'k', s.kind));
        node.appendChild(document.createTextNode(s.step));
        if (s.ms !== undefined) node.appendChild(el('span', 'ms', s.ms + 'ms'));
        steps.appendChild(node);
      });
      wrap.appendChild(steps);
      box.appendChild(wrap);
    });
  }

  function urlOf() {
    var q = '/copilot/pulse?n=30';
    if (who) q += '&entity=' + encodeURIComponent(who);
    return q;
  }

  /**
   * **别跟他抢滚动条。**
   *
   * 踩过（2026-12-13 15:10，老板："下拉之后总是自动跳回去，所以我切脉之后就没有机会看全集"）：
   * 每 2 秒重绘一次，textContent 一清空，滚动位置就回到顶上。
   * 他要看的是屏幕最下面那块"全集"，而那块每两秒被弹回来看不见——等于没有。
   *
   * 三条一起修：
   *   一、内容没变就不重绘（比对指纹）；
   *   二、必须重绘时，记住两个滚动容器的位置，画完放回去；
   *   三、他刚滚过 / 刚点过，40 秒内不自动重绘——**人在读的时候不许打扰**。
   */
  var lastSig = '';
  var lastTouchAt = 0;
  var touch = function () { lastTouchAt = Date.now() };
  document.addEventListener('scroll', touch, true);
  document.addEventListener('click', touch, true);

  function scrollKeep() {
    var bodyEl = document.getElementById('body');
    var traces = document.getElementById('traces');
    return {
      body: bodyEl === null ? 0 : bodyEl.scrollTop,
      traces: traces === null ? 0 : traces.scrollTop,
      win: window.scrollY || 0,
    };
  }

  function scrollRestore(keep) {
    var bodyEl = document.getElementById('body');
    var traces = document.getElementById('traces');
    if (bodyEl !== null) bodyEl.scrollTop = keep.body;
    if (traces !== null) traces.scrollTop = keep.traces;
    if (keep.win > 0) window.scrollTo(0, keep.win);
  }

  function pull(force) {
    if (force !== true && Date.now() - lastTouchAt < 40000) return;
    fetch(urlOf(), { credentials: 'same-origin' })
      .then(function (r) { return r.json(); })
      .then(function (data) {
        if (!data || !data.ok) return;
        /** 指纹：事件数 + 每轮步数 + 矛盾数。一样就说明屏幕上该长的东西没变，不重绘。 */
        var sig = String(data.events) + '|' + String((data.findings || []).length) + '|'
          + (data.traces || []).map(function (t) { return t.trace + ':' + t.steps }).join(',');
        if (sig === lastSig && force !== true) return;
        lastSig = sig;
        var keep = scrollKeep();
        drawFindings(data.findings || []);
        drawTraces(data.traces || []);
        var red = (data.findings || []).filter(function (f) { return f.level === 'red'; }).length;
        var all = (data.findings || []).length;
        document.body.classList.toggle('calm', all === 0);
        var badge = document.getElementById('redCount');
        badge.textContent = String(all);
        badge.style.color = red > 0 ? 'var(--red)' : (all > 0 ? 'var(--amber)' : 'var(--ok)');
        document.getElementById('evCount').textContent = String(data.events || 0);
        scrollRestore(keep);
      })
      .catch(function (error) {
        /**
         * **吞掉的异常会变成"页面莫名空白"。**
         *
         * 上一版这里只写了"抖一下不刷白"，结果 drawTraces 里一个变量名冲突
         * 被吞了：页面一行不显示、计数还是 0，查了半小时。
         * 网络失败可以静默，**自己写错了不行**——所以这里打出来。
         */
        console.error('pulse pull failed:', error);
      });
  }

  function build(id, list) {
    var box = document.getElementById(id);
    box.textContent = '';
    var btn = el('button', 'btn' + (state.filter === '' ? ' on' : ''), '全部');
    btn.onclick = function () { state.filter = ''; pull(); setTimeout(function () { build('leftFilter', []); build('rightFilter', []); }, 60); };
    box.appendChild(btn);
    list.forEach(function (name) {
      var b = el('button', 'btn' + (state.filter === name ? ' on' : ''), name);
      b.onclick = function () { state.filter = name; pull(); setTimeout(function () { build('leftFilter', list); build('rightFilter', list); }, 60); };
      box.appendChild(b);
    });
  }

  /**
   * **暂停自动刷新**：读长东西的时候按一下，屏上就定住不动，直到再按一次。
   * 自动的那套（滚动/点击后 40 秒静默）是兜底，这个按钮是明说的。
   */
  function wireFreeze() {
    var btn = document.getElementById('freeze');
    if (btn === null) return;
    var frozen = false;
    btn.onclick = function () {
      frozen = !frozen;
      btn.textContent = frozen ? '继续自动刷新' : '暂停自动刷新';
      btn.className = frozen ? 'btn on' : 'btn';
      if (!frozen) { lastTouchAt = 0; pull(true); }
    };
    btn.setAttribute('data-frozen', 'false');
    var original = pull;
    pull = function (force) {
      if (frozen && force !== true) return;
      return original(force);
    };
  }

  function boot() {
    wireFreeze();
    if (who) {
      document.title = who + ' · 脉';
      var brand = document.querySelector('#top .brand');
      if (brand) brand.textContent = who + ' · 脉';
    }
    fetch(urlOf(), { credentials: 'same-origin' })
      .then(function (r) { return r.json(); })
      .then(function (data) {
        if (who) return;
        var names = {};
        (data.traces || []).forEach(function (t) { names[t.actor] = true; });
        var list = Object.keys(names);
        build('leftFilter', list);
        build('rightFilter', list);
      })
      .catch(function () {});
    pull();
    state.timer = setInterval(function () { pull(); pullBody(); }, 2000);
    pullBody();
    document.addEventListener('visibilitychange', function () {
      if (document.hidden) { clearInterval(state.timer); state.timer = null; }
      else if (state.timer === null) { pull(); state.timer = setInterval(pull, 2000); }
    });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
`

/**
 * 整页 HTML。
 *
 * @returns 一次交互一行的看板；左栏是矛盾，右栏是流程。
 */
export const pulsePageHtml = (): string => `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>脉 · 墨子里每一次交互</title>
<style>${CSS}</style>
</head>
<body>
  <div id="top">
    <span class="brand">脉</span>
    <span class="hint">每一次交互走了哪几步；<b style="color:var(--red)"><span id="redCount">0</span></b> 处对不上 · <span id="evCount">0</span> 条事件</span>
    <span class="spacer"></span>
    <button type="button" class="btn" id="freeze">暂停自动刷新</button>
    <span id="leftFilter" style="display:flex;gap:6px"></span>
  </div>
  <div id="bodyCurves"></div>
  <div id="body">
    <div id="left">
      <div id="leftHead">对不上的地方 <span style="color:var(--ink-faint)">——先看这一栏，再看流程</span></div>
      <div id="findings"></div>
    </div>
    <div id="right">
      <div id="rightHead">每一轮 · 点一行展开时间轴</div>
      <div id="traces"></div>
    </div>
  </div>
  <span id="rightFilter" style="display:none"></span>
<script>${JS}</script>
</body>
</html>
`
