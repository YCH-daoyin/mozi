/**
 * **关系网：点一个人，看他周围的远近亲疏。**
 *
 * 2026-12-14 20:01 用户："我觉得这个关系网看起来很乱，应该是我点某个人，
 * 就出现一个星形或者其他形状的关系远近图，一眼就能看出关系远近亲疏。
 * 你考虑一下怎么实现更好。"
 *
 * ## 为什么改成"以人为中心"的星形
 *
 * 上一版把所有人放在一圈、两两连线——八个点就是 28 条线，全叠在中间，
 * **一团乱麻**。人看人际关系时本来也是 ego 网络：先看"**我**跟谁近、跟谁远"，
 * 想看别人再点进去。所以：
 *
 * - **中心 = 被点的那个人**（默认是用户；点谁就以谁为中心，随时可换回去）。
 * - **距离 = 她心里的档位**：亲近（内圈）→ 熟了 → 还生（外圈）。
 *   同心圆做辅助线，圈上写着字。有疙瘩单独一种颜色（红），不按距离算。
 * - **颜色 = 她对这个人的看法**（认可 / 说不上好坏 / 留着三分防备）。
 * - **线的粗细 = 来往次数**：实线是当面多，虚线是信多。没线 = 没来往过。
 * - **点中心以外的人** → 把他换到中心（像走进他那一格看他的关系远近）。
 * - **点一条线** → 右边看两人的账 + 两边各自怎么说的。
 *
 * 数据：`/copilot/world/social`（`world/edges.json` + 各人 `life.relations` + `coord.json`）。
 *
 * 页面内联 JS 是本文件的模板字符串——**别在注释里用反引号**，会被吃掉。
 *
 * @module ui-copilot/social-page
 */

const CSS = `
:root {
  --paper: #f4efe6; --ink: #2a241d; --ink-soft: #6b6155; --ink-faint: #9a8f80;
  --line: #d8cfc0; --accent: #8a5a2b; --teal: #4f8f88; --gold: #c49a4a; --red: #b45a45;
}
* { box-sizing: border-box; }
html, body { margin: 0; height: 100%; }
body {
  background: var(--paper); color: var(--ink); font-size: 14px;
  font-family: "Noto Serif SC", "Songti SC", "STSong", Georgia, serif;
  display: flex; flex-direction: column;
}
header {
  display: flex; align-items: center; gap: 14px; padding: 10px 18px;
  border-bottom: 1px solid var(--line); background: #fbf7ee;
}
header h1 { margin: 0; font-size: 15px; letter-spacing: 0.04em; }
header .sub { font-size: 11.5px; color: var(--ink-faint); }
.spacer { flex: 1; }
.back {
  display: inline-flex; align-items: center; padding: 6px 12px;
  border: 1px solid #cfc3ac; border-radius: 8px; background: #fffdf7;
  color: var(--ink); font-size: 12.5px; text-decoration: none; cursor: pointer;
}
.back:hover { border-color: var(--accent); background: #f7f2e9; }
.legend { display: flex; gap: 12px; font-size: 11.5px; color: var(--ink-soft); align-items: center; }
.legend i { display: inline-block; vertical-align: middle; margin-right: 4px; }
.legend .dot { width: 10px; height: 10px; border-radius: 50%; }
main { flex: 1; display: flex; min-height: 0; }
#graph { flex: 1; width: 100%; height: 100%; min-width: 0; }
#detail {
  width: 330px; border-left: 1px solid var(--line); background: #fbf7ee;
  padding: 14px 16px; overflow-y: auto; font-size: 13px; line-height: 1.75;
}
#detail h2 { margin: 0 0 6px; font-size: 15px; }
#detail .k { color: var(--ink-faint); font-size: 11.5px; }
#detail hr { border: 0; border-top: 1px solid var(--line); margin: 10px 0; }
#detail .note { color: var(--ink-soft); border-left: 2px solid var(--line); padding-left: 8px; margin-top: 4px; }
#detail .tag {
  display: inline-block; font-size: 11px; border: 1px solid var(--line); border-radius: 999px;
  padding: 0 8px; margin-right: 6px; color: var(--ink-soft); background: #fffdf7;
}
#detail .hint { color: var(--ink-faint); font-size: 12px; }
#detail .row { display: block; width: 100%; text-align: left; border: 0; background: transparent;
  padding: 4px 0; cursor: pointer; font: inherit; color: inherit; }
#detail .row:hover { color: var(--accent); }
#detail .row .nm { font-weight: 600; }
.node-name { font-size: 13px; fill: var(--ink); font-weight: 600; text-anchor: middle; }
.node-name.light { fill: #fff8ea; }
.node-place { font-size: 10.5px; fill: var(--ink-faint); text-anchor: middle; }
.edge-label { font-size: 10.5px; fill: var(--ink-soft); text-anchor: middle; }
.ring-label { font-size: 11px; fill: var(--ink-faint); }
`

const JS = `
(function () {
  "use strict";
  var NS = "http://www.w3.org/2000/svg";
  var svg = document.getElementById("graph");
  var detail = document.getElementById("detail");
  var sub = document.getElementById("sub");
  var data = null;
  var center = "owner";
  var STAGE = { stranger: "还生", familiar: "熟了", close: "亲近", friction: "有疙瘩" };
  var BAND = { close: 100, familiar: 172, friction: 172, stranger: 238 };

  function mk(tag, attrs) {
    var node = document.createElementNS(NS, tag);
    for (var k in attrs) {
      if (k === "text") node.textContent = attrs[k];
      else node.setAttribute(k, String(attrs[k]));
    }
    return node;
  }
  function div(cls, text) {
    var d = document.createElement("div");
    if (cls) d.className = cls;
    if (text !== undefined) d.textContent = text;
    return d;
  }
  function ago(at, now) {
    var m = Math.max(0, Math.round((now - at) / 60000));
    if (m < 2) return "刚才";
    if (m < 60) return m + " 分钟前";
    var h = Math.round(m / 60);
    if (h < 24) return h + " 个钟头前";
    return Math.round(h / 24) + " 天前";
  }
  function regardWord(r) {
    if (r >= 0.3) return "还算认可";
    if (r <= -0.3) return "留着三分防备";
    return "说不上好坏";
  }
  function pairEdge(a, b) {
    for (var i = 0; i < data.edges.length; i += 1) {
      var e = data.edges[i];
      if ((e.a === a && e.b === b) || (e.a === b && e.b === a)) return e;
    }
    return null;
  }
  function viewOf(from, to) {
    var book = data.views[from];
    if (!book) return null;
    return book[to] || null;
  }
  function nameOf(id) { return id === data.user.id ? data.user.label : id; }
  function personOf(name) {
    for (var i = 0; i < data.people.length; i += 1) if (data.people[i].name === name) return data.people[i];
    return null;
  }

  /**
   * 详情栏此刻是不是停在"首页"（点的不是某个人、也不是某条线）。
   *
   * 2026-12-16 21:1x 老板：「web 上关系网那个页面被她搞坏了」——
   * 实情：showHome() 在 pull() **之前**先跑一次（那是首屏提示），
   * 那时 data 还是 null；外客那段直接读 data.guests → 抛
   * Cannot read properties of null (reading guests) → 整段脚本在这里断了，
   * 后面的 pull() 根本没跑到，页面就停在「正在打开……」。
   * 修法两条：① 读 data 先判空（首页首屏不许崩）；② 记住首页开着——
   * 数据到了再刷一遍首页，外客那段才出得来（原来是 !detail.firstChild 才刷，首屏字已经在了就永远不刷）。
   * （注释里不许用反引号——整个脚本是模板字符串，会被吃掉。）
   */
  var homeOpen = false;

  function clear() { while (detail.firstChild) detail.removeChild(detail.firstChild); homeOpen = false; }

  function showHome() {
    clear();
    homeOpen = true;
    detail.appendChild(div("hint", "点某个人 → 以他为中心看远近；点中心以外的人 → 换过去；点一条线 → 看两人的账和各自的说法。"));
    detail.appendChild(document.createElement("hr"));
    var ul = document.createElement("ul");
    var lines = [
      "圈层 = 人心里的档位：亲近（内圈）→ 熟了 → 还生（外圈）",
      "颜色 = 看法：青=认可，灰=说不上，红=防备或疙瘩",
      "线粗细 = 来往次数；实线=当面多，虚线=信多",
      "没线 = 没来往过",
      "中心 = 被点的人（点周围任意一人换中心）",
    ];
    for (var i = 0; i < lines.length; i += 1) { var li = document.createElement("li"); li.textContent = lines[i]; ul.appendChild(li); }
    detail.appendChild(ul);
    /**
     * **此刻在城里的外客**（第四步 · 陌生人，2026-12-16）。
     * 摆的是账上的事实：从哪儿来、来办什么、在哪、谁已经照过面。不评价、不打分。
     */
    var gs = (data !== null && data.guests) || [];
    if (gs.length > 0) {
      detail.appendChild(document.createElement("hr"));
      detail.appendChild(div("k", "此刻在城里的外客（" + gs.length + " 位）"));
      for (var j = 0; j < gs.length; j += 1) {
        var g = gs[j];
        detail.appendChild(div("note", g.name + "（" + g.age + "，" + g.gender + "，" + g.hand + "）· 从" + g.from + "来 · 在" + g.placeName + " · 来办的事：" + g.errand));
        detail.appendChild(div("hint", (g.metBy && g.metBy.length > 0) ? "已照过面：" + g.metBy.join("、") : "还没人照过面"));
      }
    }
  }

  function addViewBlock(title, from, to) {
    var v = viewOf(from, to);
    detail.appendChild(div("k", title));
    if (v === null) { detail.appendChild(div("hint", "（她心里还没写下什么）")); return; }
    var tags = document.createElement("div");
    if (v.stage) { var s = document.createElement("span"); s.className = "tag"; s.textContent = STAGE[v.stage] || v.stage; tags.appendChild(s); }
    var r = document.createElement("span"); r.className = "tag"; r.textContent = regardWord(v.regard); tags.appendChild(r);
    detail.appendChild(tags);
    if (v.note) detail.appendChild(div("note", v.note));
  }

  function showEdge(a, b) {
    clear();
    var e = pairEdge(a, b);
    var h = document.createElement("h2"); h.textContent = nameOf(a) + " ↔ " + nameOf(b);
    detail.appendChild(h);
    if (e) {
      detail.appendChild(div("", "当面 " + e.talks + " 回 · 信 " + e.letters + " 封 · 最近 " + ago(e.lastAt, data.now) + " · 上回 " + nameOf(e.lastFrom) + " 先开口"));
    }
    if (a === data.user.id || b === data.user.id) {
      var who = a === data.user.id ? b : a;
      var person = personOf(who);
      if (person) detail.appendChild(div("k", "她那边记得你叫「" + person.forUser + "」"));
    }
    detail.appendChild(document.createElement("hr"));
    if (a !== data.user.id) addViewBlock(nameOf(a) + " 眼里的 " + nameOf(b), a, b);
    if (a !== data.user.id && b !== data.user.id) detail.appendChild(document.createElement("hr"));
    if (b !== data.user.id) addViewBlock(nameOf(b) + " 眼里的 " + nameOf(a), b, a);
  }

  /**
   * 中心之外的每个人：距离 / 档位 / 看法 / 来往。
   * 中心是用户时，看的是**对方怎么看用户**（她们把你放在哪一档）。
   */
  function peopleAround(c) {
    /**
     * **用户也是一个平等的人**（2026-12-14 20:06 用户纠的）。
     *
     * 上一版只循环 data.people（八个陪伴型）——所以一点某个 agent，
     * 用户就凭空消失了，好像这世上没有"你"这个人。
     * 用户本来就是圈里的一个节点：他跟别人一样，有一个 id、有一个人地里的位置，
     * 也在她的心里账上（views[她].owner）。
     *
     * 所以：**除了中心自己，谁都在这里**——包括用户。
     */
    var out = [];
    var names = [data.user.id];
    for (var i = 0; i < data.people.length; i += 1) names.push(data.people[i].name);
    for (var i = 0; i < names.length; i += 1) {
      var nm = names[i];
      if (nm === c) continue;
      var isUser = nm === data.user.id;
      var v = (c === data.user.id) ? (isUser ? null : viewOf(nm, data.user.id)) : viewOf(c, nm);
      var edge = pairEdge(c, nm);
      var stage = v ? v.stage : (edge ? "stranger" : "");
      var r = BAND[stage] || 272;
      var p = isUser ? null : personOf(nm);
      out.push({
        name: nm, display: isUser ? data.user.label : nm,
        stage: stage, regard: v ? v.regard : undefined, note: v ? v.note : "",
        edge: edge, radius: r, isUser: isUser,
        forUser: isUser ? "" : (p ? p.forUser : nm),
      });
    }
    return out;
  }

  function personCard(name) {
    clear();
    if (name === data.user.id) {
      var h = document.createElement("h2"); h.textContent = data.user.label;
      detail.appendChild(h);
      detail.appendChild(div("k", "同一个 id，各人记得的称呼不一样——"));
      var rows0 = peopleAround(data.user.id);
      for (var i = 0; i < rows0.length; i += 1) {
        (function (r) {
          var btn = document.createElement("button");
          btn.type = "button"; btn.className = "row";
          var nm = document.createElement("span"); nm.className = "nm"; nm.textContent = r.name;
          btn.appendChild(nm);
          btn.appendChild(document.createTextNode(" 记得你叫「" + r.forUser + "」" + (r.stage ? " — " + (STAGE[r.stage] || r.stage) : "")));
          btn.addEventListener("click", function () { center = r.name; render(); personCard(r.name); });
          detail.appendChild(btn);
        })(rows0[i]);
      }
      detail.appendChild(div("hint", "同一个人被叫成两个名字，碰上就会穿帮。"));
      return;
    }
    var person = personOf(name);
    var h2 = document.createElement("h2"); h2.textContent = name;
    detail.appendChild(h2);
    if (person) detail.appendChild(div("k", (person.placeName || "不知在哪") + " · 她那边记得你叫「" + person.forUser + "」"));
    detail.appendChild(div("hint", "点她周围任意一人可切换中心；点线看账。"));
    detail.appendChild(document.createElement("hr"));
    detail.appendChild(div("k", "她眼里的别人（近 → 远）"));
    var rows = peopleAround(name);
    rows.sort(function (x, y) { return x.radius - y.radius; });
    for (var i = 0; i < rows.length; i += 1) {
      (function (r) {
        var btn = document.createElement("button");
        btn.type = "button"; btn.className = "row";
        var nm = document.createElement("span"); nm.className = "nm"; nm.textContent = r.display;
        btn.appendChild(nm);
        var rest = [r.stage ? (STAGE[r.stage] || r.stage) : "", r.regard === undefined ? "" : regardWord(r.regard)].filter(Boolean).join(" · ");
        btn.appendChild(document.createTextNode(rest ? " — " + rest : ""));
        btn.addEventListener("click", function () { center = r.name; render(); personCard(r.name); });
        detail.appendChild(btn);
      })(rows[i]);
    }
    detail.appendChild(document.createElement("hr"));
    detail.appendChild(div("k", "别人眼里的她"));
    for (var k = 0; k < data.people.length; k += 1) {
      var from = data.people[k].name;
      if (from === name) continue;
      var v = viewOf(from, name);
      if (v !== null) addViewBlock(from + " 眼里：" + (STAGE[v.stage] || "") + " / " + regardWord(v.regard), from, name);
    }
    /**
     * 别人嘴里的她——说出口的原话，只在有人听见时才有。
     * 只看在哪儿说的、谁说的、第几手；信不信由各人。
     */
    var talks = (data.gossip || []).filter(function (row) { return row.about === name; });
    talks.sort(function (x, y) { return y.at - x.at; });
    detail.appendChild(document.createElement("hr"));
    detail.appendChild(div("k", "别人嘴里的她（说出口的，近 30 天 " + talks.length + " 条）"));
    if (talks.length === 0) detail.appendChild(div("hint", "（最近没人背着她说过什么）"));
    for (var g = 0; g < talks.length && g < 20; g += 1) {
      var row = talks[g];
      var line = document.createElement("div");
      line.className = "note";
      var head = row.speaker + " 在" + (row.placeName || row.place || "某处") + "说（" + ago(row.at, data.now) + "）";
      if (row.from) head += " · 听" + row.from + "说的，转了 " + row.hand + " 手";
      var q = document.createElement("div");
      q.textContent = "「" + row.text + "」";
      detail.appendChild(div("hint", head));
      detail.appendChild(q);
    }
  }

  function render() {
    while (svg.firstChild) svg.removeChild(svg.firstChild);
    var W = 900, H = 680, cx = W / 2, cy = H / 2;
    var rows = peopleAround(center);
    var maxCount = 1;
    for (var i = 0; i < rows.length; i += 1) if (rows[i].edge && rows[i].edge.count > maxCount) maxCount = rows[i].edge.count;

    var rings = [[100, "亲近"], [172, "熟了"], [238, "还生"]];
    for (var i = 0; i < rings.length; i += 1) {
      var ring = rings[i];
      svg.appendChild(mk("circle", { cx: cx, cy: cy, r: ring[0], fill: "none", stroke: "#d8cfc0", "stroke-width": 1, "stroke-dasharray": "3 5" }));
      svg.appendChild(mk("text", { x: cx + ring[0] + 8, y: cy - 4, class: "ring-label", text: ring[1] }));
    }

    var n = rows.length || 1;
    rows.sort(function (a, b) { return (b.edge ? b.edge.count : 0) - (a.edge ? a.edge.count : 0); });
    for (var i = 0; i < rows.length; i += 1) {
      var ang = (-90 + (360 * i) / n) * Math.PI / 180;
      var r = rows[i].radius;
      rows[i].x = cx + r * Math.cos(ang);
      rows[i].y = cy + r * Math.sin(ang);
    }

    for (var i = 0; i < rows.length; i += 1) {
      (function (row) {
        if (row.edge) {
          var dashed = row.edge.letters > row.edge.talks;
          var w = 1 + 6.5 * Math.log(1 + row.edge.count) / Math.log(1 + maxCount);
          var ln = mk("line", {
            x1: cx, y1: cy, x2: row.x, y2: row.y,
            stroke: dashed ? "#c49a4a" : "#4f8f88",
            "stroke-width": w.toFixed(1), "stroke-linecap": "round", opacity: "0.62"
          });
          if (dashed) ln.setAttribute("stroke-dasharray", "6 5");
          svg.appendChild(ln);
          var hit = mk("line", { x1: cx, y1: cy, x2: row.x, y2: row.y, stroke: "transparent", "stroke-width": 14, style: "cursor:pointer" });
          hit.addEventListener("click", function () { showEdge(center, row.name); });
          svg.appendChild(hit);
          var label = mk("text", {
            x: cx + (row.x - cx) * 0.6, y: cy + (row.y - cy) * 0.6 - 6,
            class: "edge-label",
            text: row.edge.talks + " 回" + (row.edge.letters > 0 ? " · " + row.edge.letters + " 信" : "")
          });
          svg.appendChild(label);
        }
        var color = "#9aa39c";
        if (row.stage === "friction") color = "#b45a45";
        else if (row.regard !== undefined) color = row.regard >= 0.3 ? "#4f8f88" : (row.regard <= -0.3 ? "#b45a45" : "#8fa5a0");
        else if (row.stage === "close") color = "#4f8f88";
        var nr = 9 + 9 * Math.sqrt((row.edge ? row.edge.count : 0) / maxCount);
        var g = mk("g", { style: "cursor:pointer" });
        /** 用户也照别人的画法画；只多一个深色描边，认得出"这是你"，但你也在圈上。 */
        g.appendChild(mk("circle", {
          cx: row.x, cy: row.y, r: nr.toFixed(1),
          fill: row.isUser ? "#2a241d" : color, stroke: "#2a241d", "stroke-width": 1.4
        }));
        var below = row.y < cy ? 1 : -1;
        var ty = below > 0 ? row.y + nr + 15 : row.y - nr - 7;
        g.appendChild(mk("text", { x: row.x, y: ty, class: row.isUser ? "node-name light" : "node-name", text: row.display }));
        var tag = STAGE[row.stage] || "";
        g.appendChild(mk("text", { x: row.x, y: ty + (below > 0 ? 13 : -13), class: "node-place", text: tag }));
        g.addEventListener("click", function () { center = row.name; render(); personCard(row.name); });
        svg.appendChild(g);
      })(rows[i]);
    }

    var isUser = center === data.user.id;
    var centerLabel = isUser ? data.user.label : center;
    svg.appendChild(mk("circle", { cx: cx, cy: cy, r: 30, fill: "#2a241d", stroke: "#f4efe6", "stroke-width": 3 }));
    svg.appendChild(mk("text", { x: cx, y: cy + 5, class: "node-name light", text: centerLabel }));
    svg.appendChild(mk("text", { x: cx, y: cy + 46, class: "node-place", text: isUser ? "（点别的人换中心）" : "她眼里的远近" }));

    var guestCount = (data.guests || []).length;
    sub.textContent = "中心：" + centerLabel + " · 点周围的任意一人换中心 · 点线看两个人的账" + (guestCount > 0 ? " · 外客 " + guestCount + " 位在城里" : "");
  }

  function load(body) {
    data = body;
    if (center !== data.user.id) {
      var found = false;
      for (var i = 0; i < data.people.length; i += 1) if (data.people[i].name === center) found = true;
      if (!found) center = data.user.id;
    }
    render();
    if (homeOpen || !detail.firstChild) showHome();
  }

  function pull() {
    fetch("/copilot/world/social", { credentials: "same-origin" })
      .then(function (r) { return r.json(); })
      .then(function (body) { if (body && body.ok === true) load(body); })
      .catch(function () {});
  }

  showHome();
  pull();
  setInterval(pull, 15000);
})();
`

/** 关系网页面。 */
export const socialPageHtml = (): string => `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>关系网 · 旧项目世界</title>
<style>${CSS}</style>
</head>
<body>
<header>
  <a class="back" href="/copilot/world">← 世界</a>
  <div>
    <h1>关系网</h1>
    <div class="sub" id="sub">正在打开……</div>
  </div>
  <span class="spacer"></span>
  <div class="legend">
    <span><i class="dot" style="background:#4f8f88"></i>认可</span>
    <span><i class="dot" style="background:#8fa5a0"></i>说不上</span>
    <span><i class="dot" style="background:#b45a45"></i>防备 / 疙瘩</span>
    <span><i style="border-top:3px dashed #c49a4a;width:18px"></i>信多</span>
  </div>
</header>
<main>
  <svg id="graph" viewBox="0 0 900 680" xmlns="http://www.w3.org/2000/svg"></svg>
  <aside id="detail"></aside>
</main>
<script>${JS}</script>
</body>
</html>
`
