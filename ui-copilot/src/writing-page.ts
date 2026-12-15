/**
 * **司墨 · 写作工作台**（2026-11-30，接真数据）
 *
 * 第一版是静态原型，写着"第三十七回""王熙凤在第 12 回说过我从不去后院"——
 * 全是编的，作者一眼就看穿，所以它等于没有。
 *
 * 现在全部来自库（见 `writing-desk.ts`）。**只读**：
 * 接受/否决的按钮等"对话里能跑通一次完整闭环"之后再做，
 * 否则那个按钮调什么、按错了怎么撤，都还没想清。
 *
 * 右栏的第一屏改成了**「待你定」**，不是「检查」——
 * 检查器还没跑过任何真章，摆一堆空栏不如先摆一件真事：
 * 司墨在等你什么。
 *
 * @module ui-copilot/writing-page
 */

import type { DeskData } from './writing-desk.js'

/** 正文里可能出现 `<`，不转义会把版面吃坏。 */
const esc = (text: string): string => text
  .replace(/&/g, '&amp;')
  .replace(/</g, '&lt;')
  .replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;')

const KIND_LABEL: Record<string, string> = {
  patch: '改正文', setting: '记设定', promote: '升成设定', delete: '删东西',
  observation: '观察', query: '提问', risk: '隐患',
}

/** 界面底色与版式（沿用第一版静态原型，作者没反对过这套视觉）。 */
const CSS_BASE = `
  :root {
    --paper: #f4efe6;
    --ink: #2a241d;
    --ink-soft: #6b6155;
    --ink-faint: #9a8f80;
    --line: #d8cfc0;
    --accent: #8a5a2b;
    --warn: #b4542e;
    --ok: #5d7a4a;
    --panel: #faf6ef;
  }
  * { box-sizing: border-box; }
  html, body { height: 100%; margin: 0; }
  body {
    background: var(--paper);
    color: var(--ink);
    font-family: "Noto Serif SC", "Songti SC", "STSong", serif;
    font-size: 15px;
    display: flex;
    flex-direction: column;
    overflow: hidden;
  }

  /* ── 顶栏 ── */
  #top {
    display: flex; align-items: center; gap: 14px;
    padding: 10px 20px; border-bottom: 1px solid var(--line);
    background: var(--panel); flex: 0 0 auto;
  }
  #top .brand { font-size: 15px; letter-spacing: 0.1em; color: var(--accent); }
  #top .book { font-size: 13px; color: var(--ink-soft); }
  #top .spacer { flex: 1; }
  .btn {
    background: transparent; border: 1px solid var(--line);
    color: var(--ink); border-radius: 3px; padding: 5px 12px;
    font-family: inherit; font-size: 12.5px; cursor: pointer;
  }
  .btn:hover { border-color: var(--accent); color: var(--accent); }
  .btn.primary { border-color: var(--accent); color: var(--accent); }

  /* ── 主体三栏 ── */
  #main { flex: 1; display: flex; min-height: 0; }

  /* 左：目录 */
  #tree {
    width: 210px; flex: 0 0 210px; border-right: 1px solid var(--line);
    padding: 14px 0; overflow-y: auto; background: var(--panel);
    display: flex; flex-direction: column;
  }
  #tree .vol { padding: 6px 18px; font-size: 12px; color: var(--ink-faint); letter-spacing: 0.08em; }
  /* 回这一层的标题：比节重，比书名轻 */
  #tree .hui {
    padding: 9px 18px 4px; font-size: 12px; letter-spacing: .04em;
    color: var(--ink); font-weight: 600;
  }
  #tree .hui .wait { font-weight: 400; color: var(--ink-faint); font-size: 11px; }
  #tree .ch {
    padding: 5px 18px; font-size: 13.5px; color: var(--ink-soft);
    cursor: pointer; display: flex; align-items: center; gap: 6px;
  }
  #tree .ch:hover { background: #efe8dc; }
  #tree .ch[data-cur="true"] { background: #e9dfcf; color: var(--ink); font-weight: 600; }
  #tree .ch .mark { font-size: 10px; color: var(--ink-faint); width: 12px; }
  #tree .ch[data-cur="true"] .mark { color: var(--accent); }
  #tree .scene { padding: 3px 18px 3px 42px; font-size: 12.5px; color: var(--ink-faint); }
  #tree .foot {
    margin-top: auto; border-top: 1px solid var(--line);
    padding: 12px 18px; font-size: 12px; color: var(--ink-soft);
  }
  #tree .foot h4 { margin: 0 0 6px; font-size: 11.5px; font-weight: 500; color: var(--ink-faint); letter-spacing: 0.06em; }
  #tree .foot .item { margin: 3px 0; }
  #tree .foot .n { color: var(--warn); }

  /* 中：正文 */
  #editor { flex: 1; overflow-y: auto; padding: 30px 8%; min-width: 0; }
  #editor .chapter-title { font-size: 20px; text-align: center; margin: 0 0 6px; letter-spacing: 0.12em; }
  #editor .chapter-sub { text-align: center; font-size: 12px; color: var(--ink-faint); margin-bottom: 28px; }
  /* 正文最上面那两行：回名、节名，都居中——跟 txt 里的一致（作者 2026-12-06） */
  #editor .chapter-head { text-align: center; margin: 4px 0 34px; }
  #editor .chapter-head p { margin: 0; line-height: 2.1; }
  #editor .head-hui { font-size: 17px; letter-spacing: 0.14em; color: var(--ink); }
  #editor .head-jie { font-size: 16px; letter-spacing: 0.2em; color: var(--ink-soft); }
  #editor .scene-head {
    font-size: 11.5px; color: var(--ink-faint); border-left: 2px solid var(--line);
    padding: 2px 0 2px 10px; margin: 26px 0 14px; line-height: 1.7;
  }
  #editor .scene-head .lack { color: var(--warn); }
  #editor p { margin: 0 0 15px; line-height: 2.0; text-indent: 2em; }
  #editor .sel { background: #e8dcc8; }

  /* 右：证据栏 */
  #side {
    width: 320px; flex: 0 0 320px; border-left: 1px solid var(--line);
    background: var(--panel); display: flex; flex-direction: column; min-height: 0;
  }
  #tabs { display: flex; border-bottom: 1px solid var(--line); }
  #tabs .tab {
    flex: 1; text-align: center; padding: 9px 0; font-size: 12.5px;
    color: var(--ink-faint); cursor: pointer; border-bottom: 2px solid transparent;
  }
  #tabs .tab[data-on="true"] { color: var(--accent); border-bottom-color: var(--accent); }
  #panel { flex: 1; overflow-y: auto; padding: 14px 16px; }
  .card {
    border: 1px solid var(--line); border-radius: 4px;
    padding: 10px 12px; margin-bottom: 10px; background: #fffdf9;
  }
  .card[data-level="error"] { border-left: 3px solid var(--warn); }
  .card[data-level="warn"] { border-left: 3px solid #c9a063; }
  .card[data-level="ref"] { border-left: 3px solid #6b7f9a; }
  .card .hd { font-size: 12px; color: var(--ink-faint); margin-bottom: 5px; }
  .card .msg { font-size: 13px; line-height: 1.7; }
  .card .ev { font-size: 11.5px; color: var(--ink-faint); margin-top: 6px; line-height: 1.6; }
  .card .acts { margin-top: 8px; display: flex; gap: 8px; }
  .card .acts button {
    background: none; border: none; padding: 0; font-family: inherit;
    font-size: 11.5px; color: var(--accent); cursor: pointer;
  }
  .card .acts button.plain { color: var(--ink-faint); }
  /* 上膛状态：第一下点了，等第二下 */
  .card .acts button[data-armed="true"] {
    border-color: #b04a2a; background: #fdeee9; color: #8a2b12; font-weight: 600;
  }

  /* 底部状态栏 */
  #status {
    flex: 0 0 auto; display: flex; align-items: center; gap: 16px;
    padding: 7px 20px; border-top: 1px solid var(--line);
    background: var(--panel); font-size: 11.5px; color: var(--ink-faint);
  }
  #status .sep { color: var(--line); }
  #status .agent { margin-left: auto; color: var(--ink-soft); }
`

export function renderWritingHtml(data: DeskData): string {
  /**
   * **没稿也要能聊。**
   *
   * 第一版在这里提前 `return` 了一张空白页，结果连聊天框都不渲染——
   * 作者看到的就是"找不到对话入口"。而"库里还没稿"恰恰是最该先聊两句的时候。
   */
  /**
   * **章节要能点**（2026-12-03）。
   *
   * 原来它只是一行字，点了没反应——第 2 章落进去，作者看不到，
   * 除非自己改地址栏。一行 a 标签的事。
   */
  /**
   * **按卷/回分组排，不再平铺"第N章"**（2026-12-03）。
   *
   * 库里三层（卷→回→节），页面只写"第1章 第2章"，作者看到的和司墨想的是两套东西。
   * 分组之后：一回一栏，回目在上，底下挂节；没归回的节单独一栏露出来——
   * 藏起来她就会以为全书都排好了。
   */
  type Row = { chapter: number; paragraphs: number; huiNo: number | null; jieNo: number | null; huiTitle: string; jieTitle: string; volumeNo: number | null }
  const rows = data.chapters as unknown as Row[]
  const groups: { huiNo: number; title: string; items: Row[] }[] = []
  const loose: Row[] = []
  for (const row of rows) {
    if (row.huiNo === null || row.huiNo === undefined) { loose.push(row); continue }
    let group = groups.find(g => g.huiNo === row.huiNo)
    if (group === undefined) { group = { huiNo: row.huiNo, title: row.huiTitle, items: [] }; groups.push(group) }
    group.items.push(row)
  }
  const huiCount = groups.length

  /**
   * **回目按章回体排：回号 + 两句对仗，空格断句。**
   *
   * 原来写成「第1回 酒熟中庭人正醉，纸来灯下各无声」——逗号断句，那是现代标点。
   * 章回目录是：第一回　宴桃园豪杰三结义　斩黄巾英雄首立功
   * 回号与两句话之间都用空格，不用逗号。
   */
  const huiLine = (group: { huiNo: number; title: string }): string => {
    const name = group.title === '' ? '（回目待拟）' : group.title.replace(/[，,]/g, '　')
    return `第${group.huiNo}回　${name}`
  }

  /**
   * **目录里不列「第 N 节」，列节题。**
   * 「节」是写作的工作单位，不是目录单位；章回体目录只到「回」。
   */
  const jieLine = (row: Row, index: number): string => {
    const name = row.jieTitle === '' ? `其${'一二三四五六七八九十'[index] ?? String(index + 1)}` : row.jieTitle
    return `${name}　${row.paragraphs}段`
  }

  const chapterList = [
    ...groups.map(group =>
      `<div class="hui">${esc(huiLine(group))}</div>`
      + group.items.map((row, index) =>
        `<a class="ch" href="/copilot/writing?chapter=${row.chapter}"`
        + `${row.chapter === data.chapter ? ' data-cur="true"' : ''}>`
        + `<span class="mark">${row.chapter === data.chapter ? '●' : '○'}</span>`
        + `${esc(jieLine(row, index))}</a>`,
      ).join('\n    '),
    ),
    ...(loose.length === 0 ? [] : [
      '<div class="hui">未归回</div>'
      + loose.map(row =>
        `<a class="ch" href="/copilot/writing?chapter=${row.chapter}"`
        + `${row.chapter === data.chapter ? ' data-cur="true"' : ''}>`
        + `<span class="mark">${row.chapter === data.chapter ? '●' : '○'}</span>`
        + `第${row.chapter}份　${row.paragraphs}段</a>`,
      ).join('\n    '),
    ]),
  ].join('\n    ')

  /**
   * 当前这一节的"身份"：第一回第几节，还是未归回的独立一节。
   * 顶部和标题都用它——不然作者只能看到"第 2 章"，看不出它属于哪一回。
   */
  const curRow = (data.chapters as unknown as { chapter: number; huiNo: number | null; jieNo: number | null; huiTitle: string; jieTitle?: string }[])
    .find(row => row.chapter === data.chapter)
  const whereTitle = curRow === undefined || curRow.huiNo === null || curRow.huiNo === undefined
    ? `未归回 · 第 ${data.chapter} 份正文`
    : `第${curRow.huiNo}回${curRow.huiTitle === '' ? '（回目待拟）' : ` ${curRow.huiTitle}`}`
      + `${curRow.jieNo === null || curRow.jieNo === undefined ? '' : ` · 第${curRow.jieNo}节`}`
  const whereLabel = ` · ${whereTitle}`

  /**
   * **正文最上面要有两行标题，像书页那样**（作者 2026-12-06 要的）。
   *
   *     第七回　笑尽席空人自去，戟寒门重印初成
   *     　　　　　　第五节　戟门成单
   *
   * 原来页面顶上只有一个 `<h1>`：`第7回 笑尽… · 第5节`——
   * 节号是阿拉伯数字，**节名根本没有**。她翻到正文里看不到"这一节叫什么"。
   *
   * 正文文件里有这两行（`splitParasOf` 剥成 title、不进 paragraph），
   * 所以这里得从 `chapter_meta` 自己拼一次，否则库里读出来的正文永远没有标题。
   */
  const cnNum = (n: number): string => {
    const one = ['零', '一', '二', '三', '四', '五', '六', '七', '八', '九']
    if (n <= 9) return one[n] ?? String(n)
    if (n === 10) return '十'
    if (n < 20) return `十${one[n - 10] ?? ''}`
    return String(n)
  }
  const headHui = curRow === undefined || curRow.huiNo === null || curRow.huiNo === undefined
    ? ''
    : `第${cnNum(curRow.huiNo)}回${curRow.huiTitle === '' ? '' : `　${curRow.huiTitle}`}`
  const headJie = curRow === undefined || curRow.jieNo === null || curRow.jieNo === undefined
    ? ''
    : `第${cnNum(curRow.jieNo)}节${(curRow.jieTitle ?? '') === '' ? '' : `　${curRow.jieTitle ?? ''}`}`
  const chapterHead = headHui === ''
    ? ''
    : `<div class="chapter-head">`
      + `<p class="head-hui">${esc(headHui)}</p>`
      + (headJie === '' ? '' : `<p class="head-jie">${esc(headJie)}</p>`)
      + '</div>'

  const body = data.paragraphs.map(para => {
    const marks = [
      para.proposed ? '<span class="mk-prop" title="有待定的提议">提案</span>' : '',
      para.noted ? '<span class="mk-note" title="有未处理的批注">批注</span>' : '',
    ].join('')
    return `<p class="para"${para.proposed ? ' data-prop="true"' : ''}${para.noted ? ' data-note="true"' : ''}>`
      + `<span class="seq">${para.seq}</span>${esc(para.text)}${marks}</p>`
  }).join('\n    ')

  /**
   * **卡片上要有"要写的那段字"，还要有按钮**（2026-12-03）。
   *
   * 上一版这张卡只写理由，底下一句"等你定 —— 现在只能在对话里说"。
   * 也就是说：她提了改法，作者看得见理由、看不见正文，还得靠聊天让她再念一遍。
   * 落盘按钮的前提是**看得见要落什么**，所以预览必须在这儿。
   */
  const propCards = data.proposals.length === 0
    ? '<p id="empty-prop" class="blank">没有待定的提议。他没提，或者你都定了。</p>'
    : data.proposals.map(item => {
      const canCommit = item.kind === 'patch'
      const preview = item.preview === ''
        ? ''
        : `<pre class="prev">${esc(item.preview)}</pre>`
      /**
       * **改前 / 改后并排放**（2026-12-03）。
       *
       * 只有新文字的时候，作者分不清这是一句小补还是整段重写。
       * 原文摆在旁边，他按下去之前就知道自己在批什么。
       */
      const before = item.before === undefined || item.before === ''
        ? ''
        : `<div class="cmp"><span class="cmp-k">改前</span><pre class="prev old">${esc(item.before)}</pre></div>`
      const where = item.mode === 'append'
        ? '接在章末'
        : (item.mode === 'insert' ? '插在所指段之后' : (item.mode === 'replace' ? '替换所指段落' : ''))
      return `<div class="card" data-level="warn" data-pid="${esc(item.id)}">`
        + `<div class="hd">${esc(KIND_LABEL[item.kind] ?? item.kind)} · ${esc(item.anchor)}`
        + (where === '' ? '' : `<span class="where">${esc(where)}</span>`) + `</div>`
        + `<div class="msg">${esc(item.rationale)}</div>`
        + before
        + (preview === '' ? '' : `<div class="cmp"><span class="cmp-k">改后</span>${preview}</div>`)
        + `<div class="ev">${esc(item.id)}</div>`
        + `<div class="acts">`
        + (canCommit
          ? `<button type="button" class="do" data-act="commit" data-id="${esc(item.id)}">落盘</button>`
          : `<span class="wait">这一类不写正文，在对话里说一声即可</span>`)
        + `<button type="button" class="no" data-act="reject" data-id="${esc(item.id)}">不要</button>`
        + `</div>`
        + `</div>`
    }).join('\n      ')

  const noteCards = data.notes.length === 0
    ? '<p class="blank">没有未处理的批注。</p>'
    : data.notes.map(item =>
      `<div class="card" data-level="ref">`
      + `<div class="hd">${esc(KIND_LABEL[item.kind] ?? item.kind)} · ${esc(item.anchor)}</div>`
      + `<div class="msg">${esc(item.text)}</div>`
      + (item.suggestion === '' ? '' : `<div class="ev">他的建议：${esc(item.suggestion)}</div>`)
      + `</div>`).join('\n      ')

  const settingRows = data.settings.length === 0
    ? '<p class="blank">还没有记下任何设定。</p>'
    : data.settings.map(item =>
      `<div class="card" data-level="ref">`
      + `<div class="hd">${esc(item.subject)} · ${esc(item.attr)}</div>`
      + `<div class="msg">${esc(item.value)}</div>`
      + `<div class="ev">第 ${item.from} 章起${item.to === null ? '，至今' : `，至第 ${item.to} 章`}`
      + ` ｜ 出处 ${esc(item.sourceRef)}</div>`
      + `</div>`).join('\n      ')

  const rejectCards = data.rejects.length === 0
    ? '<p class="blank">还没有否决记录。<br /><span style="font-size:12px">这一栏空着，说明他提的东西你都还没否过——或者他还没敢提。</span></p>'
    : data.rejects.map(item =>
      `<div class="card" data-level="ref">`
      + `<div class="hd">${esc(KIND_LABEL[item.kind] ?? item.kind)}</div>`
      + `<div class="msg">${esc(item.rationale)}</div>`
      + `<div class="ev">你的原话：${esc(item.reason)}</div>`
      + `</div>`).join('\n      ')

  const pending = data.proposals.length
  const statusRight = pending > 0
    ? `司墨：${pending} 条在等你定`
    : (data.notes.length > 0 ? `司墨：${data.notes.length} 条批注待看` : '司墨：暂无待办')

  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>司墨 · 写作工作台</title>
<style>${CSS_BASE}</style>
<style>
  /* 真数据版补的几条：段号、标记、空态 */
  #editor .para { position: relative; }
  #editor .seq {
    display: inline-block; min-width: 1.9em;
    font-size: 11px; color: var(--ink-faint);
    vertical-align: super; user-select: none;
  }
  #editor .para[data-prop="true"] { background: rgba(180, 84, 46, 0.06); }
  #editor .para[data-note="true"] { background: rgba(138, 90, 43, 0.05); }
  .mk-prop, .mk-note {
    font-size: 10.5px; padding: 0 5px; margin-left: 6px;
    border-radius: 2px; vertical-align: middle; user-select: none;
  }
  .mk-prop { background: var(--warn); color: #fff; }
  .mk-note { background: var(--line); color: var(--ink-soft); }
  #panel .blank { font-size: 12.5px; color: var(--ink-faint); padding: 10px 2px; line-height: 1.7; }
  #panel .wait { font-size: 11.5px; color: var(--ink-faint); }
  .ro-note { font-size: 11.5px; color: var(--ink-faint); margin-left: auto; }

  /* ── 对话区（2026-11-30 补）──
     原来点门客直接跳这一页，却没有说话的地方——等于把"跟他讨论"堵死了。
     对话放在这里，不是另开一页：读稿时随时要问，切页面就断了。 */
  .card pre.prev {
  margin: 6px 0 6px; padding: 8px 10px; max-height: 220px; overflow: auto;
  white-space: pre-wrap; word-break: break-word;
  background: #fbfaf7; border: 1px solid var(--line); border-radius: 6px;
  font-size: 12.5px; line-height: 1.85; color: var(--ink);
}
.card .where { margin-left: 6px; font-size: 11px; color: var(--ink-faint); }
.card .acts button {
  font: inherit; font-size: 12px; padding: 3px 10px; margin-right: 6px;
  border-radius: 5px; border: 1px solid var(--line); background: #fff; cursor: pointer;
}
.card .acts button.do { border-color: #b98a3a; background: #fdf7ea; color: #7a5316; }
.card .acts button.no { color: var(--ink-faint); }
.card .acts button:disabled { opacity: .5; cursor: default; }

#talk {
    flex: 0 0 auto; border-top: 1px solid var(--line);
    background: var(--panel); display: flex; flex-direction: column;
    max-height: 46vh; min-height: 0;
  }
  #talk[data-open="false"] #talk-log { display: none; }
  #talk-bar {
    display: flex; align-items: center; gap: 10px;
    padding: 8px 16px; flex: 0 0 auto;
  }
  #talk-bar .who { font-size: 12.5px; color: var(--accent); letter-spacing: 0.08em; }
  #talk-bar .hint { font-size: 11.5px; color: var(--ink-faint); }
  #talk-bar .grow { flex: 1; }
  #talk-input {
    flex: 1; min-width: 0; font: inherit; font-size: 13.5px;
    padding: 7px 10px; border: 1px solid var(--line); border-radius: 3px;
    background: var(--paper); color: var(--ink); outline: none;
  }
  #talk-input:focus { border-color: var(--accent); }
  #talk-send {
    font: inherit; font-size: 12.5px; padding: 7px 16px; cursor: pointer;
    border: 1px solid var(--accent); background: var(--accent); color: #fff;
    border-radius: 3px;
  }
  #talk-send:disabled { opacity: 0.45; cursor: default; }
  #talk-toggle {
    font: inherit; font-size: 11.5px; padding: 4px 9px; cursor: pointer;
    border: 1px solid var(--line); background: transparent; color: var(--ink-soft);
    border-radius: 3px;
  }
  #talk-log {
    overflow-y: auto; padding: 4px 16px 12px; flex: 1 1 auto; min-height: 60px;
  }
  #talk-log .turn { margin: 8px 0; font-size: 13.5px; line-height: 1.75; }
  #talk-log .turn .lbl {
    font-size: 11px; color: var(--ink-faint); display: block; margin-bottom: 2px;
  }
  #talk-log .turn[data-who="me"] { color: var(--ink-soft); }
  #talk-log .turn[data-who="me"] .lbl { color: var(--ink-faint); }
  #talk-log .turn[data-who="simo"] .lbl { color: var(--accent); }
  #talk-log .turn[data-who="simo"] p { margin: 0 0 8px; }
  #talk-log .turn .pending { color: var(--ink-faint); font-size: 12.5px; }
  #talk-log .err { color: var(--warn); font-size: 12.5px; }

  /* 「直接写」：一个**单次**的加速键，不是状态（2026-12-03 改）。
     原来这里是「筹划 / 命令」二态开关，还存进 sessionStorage——
     等于逼作者每句话先给自己归类，而他归的那一类模型本来就判得出来。
     现在没有状态：想少绕两句就点它，点完就完，下一句照常。 */
  #talk-send-now {
    font: inherit; font-size: 12px; padding: 4px 10px; flex: 0 0 auto;
    border: 1px solid var(--line); border-radius: 4px; background: #fff;
    color: var(--ink-faint); cursor: pointer;
  }
  #talk-send-now:hover { border-color: var(--warn); color: var(--warn); }
</style>
</head>
<body>
<div id="top">
  <span class="brand">司墨</span>
  <span class="book">${data.ok ? `${esc(data.novel)}${whereLabel}` : '尚无作品'}</span>
  <span class="ro-note">只读 · 接受与否决暂时只能在对话里说</span>
  <span style="flex:1"></span>
  <a class="btn" href="/copilot/prospect" style="text-decoration:none">侦察兵 ↗</a>
</div>

<div id="main">
  <aside id="tree">
    <div class="vol">目录（${huiCount} 回 · ${data.chapters.length} 节）</div>
    ${chapterList}
    <div class="foot">
      <h4>这一页的数字</h4>
      <div class="item">正文 <span class="n">${data.paragraphs.length}</span> 段 · <span class="n">${data.chars}</span> 字</div>
      <div class="item">设定 <span class="n">${data.settings.length}</span> 条</div>
      <div class="item">待定 <span class="n">${pending}</span> 条 · 批注 <span class="n">${data.notes.length}</span> 条</div>
    </div>
  </aside>

  <main id="editor">
    ${data.ok
      ? `${chapterHead}
    <p class="chapter-sub">${data.paragraphs.length} 段 · ${data.chars} 字（净字数，不含段间空行）</p>
    ${body}`
      : `<div style="padding:80px 8px;color:var(--ink-faint);line-height:2">
      <p style="font-size:15px;color:var(--ink-soft)">还没有稿子入库</p>
      <p style="font-size:13px">${esc(data.why)}</p>
      <p style="font-size:13px">你可以在下面直接跟他说话——或者先让他把一章稿子入库。</p>
    </div>`}
  </main>

  <aside id="side">
    <div id="tabs">
      <div class="tab" data-on="true" data-key="prop">待你定 ${pending}</div>
      <div class="tab" data-key="note">批注 ${data.notes.length}</div>
      <div class="tab" data-key="setting">设定 ${data.settings.length}</div>
      <div class="tab" data-key="reject">否决 ${data.rejects.length}</div>
    </div>
    <div id="panel">
      <div data-tab="prop">
        ${propCards}
      </div>
      <div data-tab="note" style="display:none">
        ${noteCards}
      </div>
      <div data-tab="setting" style="display:none">
        ${settingRows}
      </div>
      <div data-tab="reject" style="display:none">
        ${rejectCards}
      </div>
    </div>
  </aside>
</div>

<div id="talk" data-open="true">
  <div id="talk-log"></div>
  <div id="talk-bar">
    <span class="who">司墨</span>
    <input id="talk-input" type="text" placeholder="跟他说点什么……（比如：这一段你怎么看？／接受第2章段2那条）" autocomplete="off" />
    <button id="talk-send" type="button">说</button>
    <button id="talk-send-now" type="button" title="这一句别问要不要，直接给成品">直接写</button>
    <span class="hint" id="talk-state"></span>
    <button id="talk-toggle" type="button">收起</button>
  </div>
</div>

<div id="status">
  <span>${data.chars} 字</span>
  <span class="sep">·</span>
  <span>${data.chapters.length} 章已入库</span>
  <span class="sep">·</span>
  <span>${pending} 条待定</span>
  <span class="agent">${esc(statusRight)}</span>
</div>

<script>
  var tabs = document.querySelectorAll('#tabs .tab')
  var panes = document.querySelectorAll('#panel > div[data-tab]')
  function show(key) {
    tabs.forEach(function (t) { t.setAttribute('data-on', String(t.getAttribute('data-key') === key)) })
    panes.forEach(function (p) { p.style.display = p.getAttribute('data-tab') === key ? '' : 'none' })
  }
  tabs.forEach(function (tab) {
    tab.addEventListener('click', function () { show(tab.getAttribute('data-key')) })
  })
  show('prop')

  /* ── 对话（2026-11-30）──────────────────────────────────────
     走 /copilot/expert/say，跟面板里点别的门客是同一条路。
     历史存在 sessionStorage：刷新页面看新数据时，话还留着。
     不落库——这段对话算哪一类记忆（正文事实？打算？闲聊？）
     还没定，先别急着写进去。 */
  var talk = document.getElementById('talk')
  var log = document.getElementById('talk-log')
  var input = document.getElementById('talk-input')
  var send = document.getElementById('talk-send')
  var state = document.getElementById('talk-state')
  var toggle = document.getElementById('talk-toggle')
  var sendNow = document.getElementById('talk-send-now')

  var KEY = 'simo-talk-v1'
  // 不能叫 history：全局 history 是 window.history 的只读属性，var 覆盖不了它，
  // 于是 turns.map 会变成 History.map —— 报 'history.map is not a function'。
  var turns = []
  try { turns = JSON.parse(sessionStorage.getItem(KEY) || '[]') } catch (e) { turns = [] }
  if (!Array.isArray(turns)) turns = []

  var esc = function (t) {
    return String(t == null ? '' : t)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  }
  var fmt = function (t) {
    return esc(t).split(/\\n\\s*\\n/).map(function (p) {
      return '<p>' + p.replace(/\\n/g, '<br />') + '</p>'
    }).join('')
  }
  /** 刷新前没发出去的那句话，回来还在。 */
  try {
    var draft = sessionStorage.getItem(KEY + ':draft')
    if (draft !== null && draft !== '') { input.value = draft; sessionStorage.removeItem(KEY + ':draft') }
  } catch (e) { /* 读不到就算了 */ }

  var render = function () {
    if (turns.length === 0) {
      log.innerHTML = '<div class="turn"><span class="lbl">提示</span>'
        + '<span class="pending">还没说过话。他是你的助理，不是搜索框——可以直接问他怎么想。</span></div>'
      return
    }
    log.innerHTML = turns.map(function (turn) {
      var who = turn.who === 'simo' ? '司墨' : '你'
      var body = turn.who === 'simo' ? fmt(turn.text) : '<p>' + esc(turn.text) + '</p>'
      return '<div class="turn" data-who="' + turn.who + '"><span class="lbl">' + who + '</span>' + body + '</div>'
    }).join('')
    log.scrollTop = log.scrollHeight
  }
  var save = function () {
    try { sessionStorage.setItem(KEY, JSON.stringify(turns.slice(-40))) } catch (e) { /* 存不下就算了 */ }
  }
  render()

  toggle.addEventListener('click', function () {
    var open = talk.getAttribute('data-open') === 'true'
    talk.setAttribute('data-open', String(!open))
    toggle.textContent = open ? '展开' : '收起'
  })

  var busy = false
  var submit = function (direct) {
    var text = input.value.trim()
    if (text === '' || busy) return
    busy = true
    send.disabled = true
    sendNow.disabled = true
    state.textContent = '他说着……'
    turns.push({ who: 'me', text: text })
    save()
    render()
    input.value = ''
    fetch('/copilot/expert/say', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      /**
       * direct 是**这一次**的请求，不是状态：点「直接写」才带 order，
       * 其余一律交给她按这句话本身判断。不存、不记、下一句重来。
       */
      body: JSON.stringify({ expertId: '司墨', text: text, mode: direct ? 'order' : 'plan' }),
    }).then(function (res) { return res.json() }).then(function (data) {
      if (data && data.ok && typeof data.reply === 'string') {
        /**
         * **空回复不等于坏：她可能只是睡着了。**
         *
         * 踩过（2026-12-01）：她深睡时第一声不醒，后端返回 reply 为空、path=mumble-silent，
         * 前端照样 push 一条空消息，界面上就是一个空气泡——**"她睡了"和"她挂了"长得一模一样**，
         * 老板以为系统坏了，去查服务、查端口、查日志，查了半小时。
         *
         * 所以沉默必须说出来，哪怕只是括号里一句。
         */
        if (data.reply === '' && (data.path === 'mumble-silent' || data.path === 'mumble')) {
          turns.push({ who: 'simo', text: '（睡着了，没应声）' })
          save()
          render()
          state.textContent = '她这会儿睡着，再叫一声就醒'
          return
        }
        turns.push({ who: 'simo', text: data.reply })
        save()
        render()
        state.textContent = data.denied && data.denied.length > 0 ? '有工具被拦了' : ''
        /**
         * **每轮都刷新右栏，不再靠关键词猜**（2026-12-03 修）。
         *
         * 原来这里是一句「回复里出现提案/批注这些字才刷新」的判断——
         * 她回一句"提案已经提了"就刷新，回一整章小说就不刷新。
         * 而她提提案的那一轮，回复里通常正好是**正文**（"李八成和王翠花是第三天午后回来的"），
         * 一个"提案"字样都没有。
         *
         * 结果：卡片在库里，页面上永远是空的。作者看到的是"她一直在写小说，
         * 提案板上什么都没有"——这不怪他，也不怪她，怪我让页面靠猜。
         *
         * 现在无条件刷新：她这一轮可能提了提案、记了设定、写了批注，
         * 也可能什么都没做。刷新一次的成本是几十毫秒，猜错的成本是作者以为坏了。
         *
         * 刷新会清掉还没发出去的输入，所以先存一份，回来再填上。
         */
        try { sessionStorage.setItem(KEY + ':draft', input.value) } catch (e) { /* 存不下就算了 */ }
        state.textContent = '右栏正在同步……'
        setTimeout(function () { window.location.reload() }, 1100)
      } else {
        var why = (data && (data.detail || data.error)) || '没送到'
        turns.push({ who: 'me', text: '[没送到] ' + why })
        save()
        render()
        state.textContent = '没送到'
      }
    }).catch(function (err) {
      turns.push({ who: 'me', text: '[没送到] ' + String(err) })
      save()
      render()
      state.textContent = '没送到'
    }).then(function () {
      busy = false
      send.disabled = false
      sendNow.disabled = false
      input.focus()
    })
  }
  /**
   * **落盘 / 不要。**
   *
   * 落盘是不可撤销的那一步（写文件、重入库、留版本），所以：
   * 先 confirm 一次，把「第几章、哪几段」再说一遍。
   * 否决要理由——那句话将来会被她读到，用来避免重复提。
   */
  /**
   * **点一下就走，不设关卡**（2026-12-03 第三次改）。
   *
   * 前两版都是"让你确认一下"：先是 window.confirm，被 webview 禁掉，
   * 点了没反应；再是两段式（第一下变红、第二下执行），
   * 结果你点了一下，看到没动，以为又坏了。
   *
   * 两次都是同一个毛病：**把安全成本转移给你的手**。
   * 而这件事的安全本来就不该靠"点两下"——
   * 落盘前会备份原文件、写完会留一版 chapter_version，
   * 真要退，文件在、旧版本在，一条命令就能回去。
   *
   * 所以：一次点击，直接落盘。反馈全写在对话条右侧。
   * 否决仍然要理由，理由从下面的输入框拿（不弹 prompt）。
   */
  /**
   * **落盘前先看一眼"落完是什么样"。**
   *
   * 2026-12-06 加。那一天落盘出了六次问题，每加一道闸都是"在她用过一次之后"——
   * 而问题不在她看不见：铃的归属、光签的「安」字、7 处重复、被否掉的旧稿、
   * append 写成 replace，她五次当场就看出来了。
   *
   * **没人把结果摆到她眼前，所以她只能等落完才发现。**
   *
   * 这里不是"点两下同一个按钮"（那种被否过两次：盲点第二下，看不出区别）。
   * 是**先把结果摊开，再决定落不落**：
   *   段数从几变几、首段是什么、末段是什么、有没有会挡住的东西。
   * 一切不对，点"不落"就退出，文件一个字没动。
   */
  var previewBox = document.createElement('div')
  previewBox.id = 'preview-box'
  previewBox.style.cssText = 'position:fixed;right:18px;bottom:18px;max-width:520px;z-index:99;'
    + 'background:#fffdf7;border:1px solid #d9cbb0;border-radius:8px;padding:14px 16px;'
    + 'box-shadow:0 6px 24px rgba(0,0,0,.16);font-size:13px;line-height:1.7;display:none;'
  document.body.appendChild(previewBox)

  var askCommit = function (id) {
    state.textContent = '算一下落完是什么样……'
    fetch('/copilot/writing/decide', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: id, action: 'preview' }),
    }).then(function (res) { return res.json() }).then(function (data) {
      if (!data || !data.ok) {
        state.textContent = (data && (data.error || data.detail)) || '算不出来'
        return
      }
      var pv = data.preview || {}
      var rows = []
      rows.push('<b>第 ' + pv.chapter + ' 节：' + pv.beforeParagraphs + ' 段 → <span style="color:#a33">'
        + pv.afterParagraphs + ' 段</span>，' + pv.afterChars + ' 字</b>')
      rows.push('<div style="margin-top:6px;color:#555">首段：' + (pv.first || '（空）') + '…</div>')
      rows.push('<div style="color:#555">末段：…' + (pv.last || '（空）') + '</div>')
      var bl = pv.blockers || []
      if (bl.length > 0) {
        rows.push('<div style="margin-top:8px;color:#a33"><b>会挡住落盘（' + bl.length + ' 处）：</b><br>'
          + bl.join('<br>') + '</div>')
      }
      var wn = pv.warnings || []
      if (wn.length > 0) {
        rows.push('<div style="margin-top:8px;color:#8a6d3b"><b>提醒：</b><br>' + wn.join('<br>') + '</div>')
      }
      rows.push('<div style="margin-top:12px;display:flex;gap:10px">'
        + '<button id="pv-ok" style="padding:6px 16px;cursor:pointer">'
        + (bl.length > 0 ? '知道了' : '就落这个') + '</button>'
        + '<button id="pv-no" style="padding:6px 16px;cursor:pointer">不落</button></div>')
      previewBox.innerHTML = rows.join('')
      previewBox.style.display = 'block'
      state.textContent = ''
      var ok = document.getElementById('pv-ok')
      var no = document.getElementById('pv-no')
      if (ok !== null) {
        ok.addEventListener('click', function () {
          previewBox.style.display = 'none'
          if (bl.length > 0) return
          decidable(id, 'commit-now')
        })
      }
      if (no !== null) {
        no.addEventListener('click', function () {
          previewBox.style.display = 'none'
          state.textContent = '没落，文件一个字没动'
        })
      }
    }).catch(function (err) {
      state.textContent = '算不出来：' + String(err)
    })
  }

  var decidable = function (id, action) {
    /** 点"落盘"先预演；确认之后才真的落。 */
    if (action === 'commit') { askCommit(id); return }
    var realAction = action === 'commit-now' ? 'commit' : action
    var body = { id: id, action: realAction }
    if (action === 'reject') {
      /**
       * **否决一键生效，理由可选**（2026-12-03 第二次改）。
       *
       * 上一版要求"先写理由再点"，没写就直接 return——于是按钮看起来是坏的，
       * 作者点两下以为系统又出问题。**任何按钮都不该有静默失败。**
       *
       * 现在：输入框里有字就当作理由带上；没有就照常否决，记「作者未说明」。
       * 想让她知道为什么，就把那句话写进输入框再点——她那边的 proposal_list
       * 会连理由一起看到，下次就不会再提同一条。
       */
      var why = input.value.trim()
      if (why !== '') { body.reason = why; input.value = '' }
    }
    state.textContent = realAction === 'commit' ? '落盘中……' : '记下……'
    fetch('/copilot/writing/decide', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }).then(function (res) {
      /**
       * **先看状态码，别直接当 JSON 解。**
       * 服务重启后 cookie 会失效，这时返回的是一张登录页 HTML，
       * 直接 res.json() 抛错，落到 catch 里显示"没成：Unexpected token <"——
       * 人看不懂，还以为是按钮坏了。
       */
      if (res.status === 401 || res.status === 403) {
        throw new Error('页面已过期（服务重启过）。用最新的链接重新打开这一页，再点。')
      }
      var ct = res.headers.get('content-type') || ''
      if (ct.indexOf('json') < 0) throw new Error('服务返回的不是结果页（可能登录已过期）。重新打开这一页再试。')
      return res.json()
    }).then(function (data) {
      if (data && data.ok) {
        state.textContent = data.detail || '成了'
        /**
         * **落到哪一章，就翻到哪一章。**
         * 拿到服务端回的 chapter 就直接跳过去；拿不到（否决/撤回）就原地刷新。
         */
        var target = data.chapter
        setTimeout(function () {
          if (typeof target === 'number' && target >= 1) {
            window.location.href = '/copilot/writing?chapter=' + target
          } else {
            window.location.reload()
          }
        }, 1200)
      } else {
        var why2 = (data && (data.error || data.detail)) || '未知原因'
        state.textContent = '没成：' + why2
        /**
         * **这条已经处理过了——就别让人对着旧卡片再点一次。**
         *
         * 踩过（2026-12-03）：一天里 13 次点到"当前是 withdrawn / accepted，
         * 只有 proposed 能落盘"。他停在旧页面上，卡片还在，点下去必然失败。
         *
         * 现在：认出这种错，说明白，并把页面刷成当前状态——
         * 卡片自己会消失，他不用再猜"是不是按钮坏了"。
         */
        if (/当前是 (withdrawn|accepted|rejected)|只有 proposed 能/.test(why2)) {
          state.textContent = '这条已经处理过了，正在刷新……'
          setTimeout(function () { window.location.reload() }, 1200)
        }
      }
    }).catch(function (err) {
      state.textContent = '没成：' + String(err && err.message ? err.message : err)
    })
  }
  /**
   * 用 Array.prototype.forEach.call 而不是 NodeList.forEach：
   * 老一点的 webview（正是最容易禁 confirm 的那一类）不一定有后者。
   */
  Array.prototype.forEach.call(
    document.querySelectorAll('#panel button[data-act]'),
    function (btn) {
      btn.addEventListener('click', function () {
        decidable(btn.getAttribute('data-id') || '', btn.getAttribute('data-act') || '')
      })
    },
  )

  send.addEventListener('click', function () { submit(false) })
  sendNow.addEventListener('click', function () { submit(true) })
  input.addEventListener('keydown', function (event) {
    if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); submit(false) }
  })
</script>
</body>
</html>`
}

export default renderWritingHtml
