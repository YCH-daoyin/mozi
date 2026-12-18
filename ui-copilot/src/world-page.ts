/**
 * **隐缠序世界：看得见的那个村子。**
 *
 * 为什么要单独一页（老板 2026-11-29 18:50 的原话）：
 * "点隐缠序世界，整个页面就切换到一个整体的新页面……这个新页面就是一个精美的
 * 村落 3d 地图，里面有各种形状的房子建筑等等。"
 *
 * 为什么不做成左栏下拉：左栏是"我要跟谁说话"，它装不下一个世界。
 * 把 18 间房塞进一条 280px 宽的栏里，滚三屏也看不出这村子长什么样——
 * **世界需要一个属于它自己的屏幕。**
 *
 * ## 为什么是等距投影，不是真 3D
 *
 * 真 3D 要 WebGL（three.js 约 600KB）。这个插件的依赖只有 `zod / yaml / schemastery`，
 * 为了 18 个方块引一整套渲染引擎，是杀鸡用牛刀——而且首屏要等它下载完。
 *
 * 等距投影（isometric）画出来是**斜四十五度俯看**的效果：屋顶一个菱形，
 * 两面墙两个平行四边形。老《模拟城市》《暗黑》的地图都是这个路子。
 * 零依赖、首屏即出、缩放不失真。**代价：视角固定，不能转。**
 *
 * 如果哪天真要能转，把 `drawHouse()` 换成 Three.js 的 `BoxGeometry` 就行，
 * 位置数据（网格坐标）不用动。
 *
 * ## 数据从哪来
 *
 * 内联首屏（服务端算好塞进来，打开就有画面）+ 每 15 秒重拉一次
 * `/copilot/world/places`（"谁在哪儿"会变，画面得跟着变）。
 *
 * @module ui-copilot/world-page
 */

import { HOME_OWNER } from './companion-place.js'

/** 一间房在村里的位置（网格坐标）。由地点的 id 决定，不随机——**同一个村子每次都长一样。** */
interface Slot {
  readonly x: number
  readonly y: number
}

/**
 * 十八间房的摆法。
 *
 * 两排沿街：上排七间、下排七间，两头各留两间在巷子深处（当铺、邮局这类不临街的）。
 * 为什么手工排而不自动算：**位置本身是信息**——茶馆在路口、井在院子后头、
 * 药铺挨着医馆。自动排会把这个信息抹平。
 */
/**
 * **格位表：街是空的，房子不站在街上。**
 *
 * 2026-12-14 00:37 老板："你把布局修改一下，避免路从别人家房子或者公共场所
 * 穿过这种傻逼。"
 *
 * 原表里 grain(0,4) / well(4,4) / theatre(6,4) 三处正落在主街（y=4）上，
 * 于是那条土路从三间房的屋顶底下穿过去。
 *
 * 现在的规矩：
 *   y=1  私宅（北排）
 *   y=2  空地（留巷）
 *   y=3  公共场所（北侧临街）
 *   y=4  **只有街**：street 是路本身，well 是街心那口井（不画成房子）
 *   y=5  公共场所（南侧临街）
 *   y=6  空地（留巷）
 *   y=7  私宅（南排）
 */
const SLOTS: Readonly<Record<string, Slot>> = {
  street: { x: 3, y: 4 },
  well: { x: 5, y: 4 },
  /* 北侧临街一排 */
  teahouse: { x: 1, y: 3 },
  market: { x: 2, y: 3 },
  bookshop: { x: 3, y: 3 },
  foodstall: { x: 4, y: 3 },
  grain: { x: 6, y: 3 },
  temple: { x: 0, y: 3 },
  /* 南侧临街一排 */
  cloth: { x: 1, y: 5 },
  goldsmith: { x: 2, y: 5 },
  bathhouse: { x: 3, y: 5 },
  pharmacy: { x: 4, y: 5 },
  clinic: { x: 5, y: 5 },
  theatre: { x: 6, y: 5 },
  /* 离街远一点的（第二排，靠小巷接街） */
  post: { x: 0, y: 2 },
  pawnshop: { x: 0, y: 6 },
  lobby: { x: 6, y: 6 },
  corridor: { x: 3, y: 6 },
  /* 八间私宅：排在村子最里头那排（y=1 和 y=7），离街远一点 */
  'home-huangrong': { x: 1, y: 1 },
  'home-ouyangke': { x: 2, y: 1 },
  'home-lishishi': { x: 3, y: 1 },
  'home-daji': { x: 4, y: 1 },
  'home-wangyuyan': { x: 5, y: 1 },
  'home-yangyuhuan': { x: 1, y: 7 },
  'home-jinxiangyu': { x: 2, y: 7 },
  'home-aruo': { x: 3, y: 7 },
}

/** 没排到的（新加的地点）落在这一圈，总比不显示强。 */
const FALLBACK: readonly Slot[] = [
  { x: 7, y: 1 }, { x: 7, y: 3 }, { x: 7, y: 5 }, { x: 7, y: 7 },
  { x: 1, y: 7 }, { x: 3, y: 7 }, { x: 5, y: 7 }, { x: 7, y: 2 },
]

interface PlaceRow {
  readonly id: string
  readonly name?: string
  readonly note?: string
  readonly public?: boolean
  readonly keeper?: string
  readonly rules?: readonly string[]
  /**
   * 此刻谁在这儿。`doing` 是她自己的 trace（act_done）里那句动作，
   * 现在选画面**直接靠它**（人不在时根本不该用它），所以类型必须写出来——
   * 漏了它，将来有人在服务端 map 一遍，会在没人发现的地方把它丢掉。
   */
  readonly here?: readonly { readonly who: string; readonly why?: string; readonly doing?: string }[]
}

/** 一个自包含的村落页。数据可以内联（首屏），之后自己轮询。 */
export function renderWorldHtml(initial: readonly PlaceRow[] = []): string {
  const seed = JSON.stringify({ places: initial, slots: SLOTS, fallback: FALLBACK, homeOwner: HOME_OWNER })
    .replace(/</g, '\\u003c')

  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>墨者 · 隐缠序世界</title>
<style>
  :root {
    --paper: #f2ece0;
    --ink: #3a3020;
    --ink-faint: #8a7f6a;
    --roof: #8b6b4a;
    --roof-lit: #a8763f;
    --wall-l: #e8ddc8;
    --wall-r: #d5c8ae;
    --road: #c9bda6;
    --lit: #e8a33d;
    --accent: #7a5a3a;
  }
  * { box-sizing: border-box; }
  html, body { margin: 0; height: 100%; overflow: hidden; }
  body {
    font: 13px/1.5 -apple-system, "PingFang SC", "Microsoft YaHei", system-ui, sans-serif;
    color: var(--ink); background:
      radial-gradient(circle at 50% 0%, #fbf6ea 0%, var(--paper) 45%, #e6dcc8 100%);
  }

  /* ── 顶栏：返回 + 标题 + 人数 ── */
  header {
    position: fixed; inset: 0 0 auto 0; height: 52px; z-index: 20;
    display: flex; align-items: center; gap: 14px; padding: 0 18px;
    background: linear-gradient(#f7f1e4 70%, rgba(247, 241, 228, 0));
  }
  header h1 { margin: 0; font-size: 15px; font-weight: 600; letter-spacing: 0.04em; }
  header .sub { font-size: 11.5px; color: var(--ink-faint); }
  .back {
    display: inline-flex; align-items: center; gap: 6px; padding: 6px 12px;
    border: 1px solid #cfc3ac; border-radius: 8px; background: #fffdf7;
    color: var(--ink); font-size: 12.5px; cursor: pointer; text-decoration: none;
  }
  .back:hover { border-color: var(--accent); background: #f7f2e9; }

  /* ── 地图 ── */
  #stage {
    position: absolute; inset: 0; display: grid; place-items: center;
    overflow: hidden; touch-action: none;
  }
  #map { width: 100%; height: 100%; display: block; cursor: grab; }
  #map.dragging { cursor: grabbing; }
  .house { cursor: pointer; }
  .house .roof { transition: fill 0.15s; }
  .house:hover .roof { fill: var(--roof-lit); }
  .house text {
    font-size: 9px; fill: var(--ink); pointer-events: none;
    paint-order: stroke; stroke: #f7f1e4; stroke-width: 2.5px; stroke-linejoin: round;
  }
  .house text.who { font-size: 8px; fill: #8a5a1e; }

  /* 窗里的灯：有人的时候轻轻呼吸 */
  .lampdot { animation: breathe 3.4s ease-in-out infinite; }
  @keyframes breathe { 0%, 100% { opacity: 0.35 } 50% { opacity: 0.95 } }
  @media (prefers-reduced-motion: reduce) { .lampdot { animation: none; opacity: 0.7 } }

  /* ── 侧滑面板：点一间房就推出来 ── */
  #panel {
    position: fixed; top: 0; right: 0; width: min(380px, 88vw); height: 100%; z-index: 30;
    padding: 64px 22px 22px; overflow-y: auto;
    background: #fffdf7; border-left: 1px solid #ddd2bc;
    box-shadow: -14px 0 34px rgba(80, 60, 30, 0.12);
    transform: translateX(105%); transition: transform 0.28s cubic-bezier(0.2, 0.8, 0.2, 1);
  }
  #panel[data-open="true"] { transform: translateX(0); }
  #panel .close {
    position: absolute; top: 16px; right: 16px; width: 30px; height: 30px;
    border: 1px solid #d8cdb8; border-radius: 8px; background: #fff;
    cursor: pointer; font-size: 15px; line-height: 1; color: var(--ink-faint);
  }
  #panel .close:hover { color: var(--ink); border-color: var(--accent); }
  #panel h2 { margin: 0 0 4px; font-size: 17px; font-weight: 600; }
  #panel .kind { margin: 0 0 16px; font-size: 11.5px; color: var(--ink-faint); }
  #panel .block { margin: 0 0 18px; }
  #panel .block h3 {
    margin: 0 0 6px; font-size: 11px; font-weight: 600; letter-spacing: 0.08em;
    color: var(--ink-faint); text-transform: uppercase;
  }
  #panel p { margin: 0; font-size: 13px; color: #4a4030; }
  #panel .empty { color: var(--ink-faint); font-style: normal; }
  #panel .who-row {
    display: flex; align-items: center; gap: 9px; padding: 8px 10px; margin-bottom: 6px;
    border: 1px solid #e7ddc9; border-radius: 9px; background: #fdfaf3;
  }
  #panel .who-row .dot { width: 7px; height: 7px; border-radius: 50%; background: var(--lit); flex: 0 0 auto; }
  #panel .who-row .nm { font-size: 13px; }
  #panel .who-row .why { margin-left: auto; font-size: 11px; color: var(--ink-faint); }
  #panel .enter {
    width: 100%; padding: 10px; border: 0; border-radius: 9px; cursor: pointer;
    background: var(--accent); color: #fff; font-size: 13px;
  }
  #panel .enter:hover { background: #6a4c2e; }

  #hint {
    position: fixed; left: 18px; bottom: 14px; z-index: 15;
    font-size: 11px; color: var(--ink-faint);
  }

  /* ══════════════════════════════════════════════════════════
     屋内（2026-11-29 重做）
     ══════════════════════════════════════════════════════════
     参考视觉小说（Ren'Py 默认 GUI）的通行做法：
     - 背景图铺满整屏，对话框压在底部约 28%
     - 对话框是**半透明玻璃**（rgba + blur），不是实心黑条——
       实心黑把图挡住了，半透明才能"压在图上面"而不切断画面
     - 名字在正文上方一行，青瓷色 + 一道细竖线，不做外挂名牌
     - 输入框**默认隐藏**：陪伴产品要能说话，但不能让输入框统治画面
     ══════════════════════════════════════════════════════════ */
  #room {
    position: fixed; inset: 0; z-index: 40; display: none;
    background: #241d16;
  }
  #room[data-open="true"] { display: block; }

  /* 背景：屋里那张图。图没到之前是暗的，不是白屏 */
  #room-bg {
    position: absolute; inset: 0; width: 100%; height: 100%;
    object-fit: cover; object-position: center 40%;
    opacity: 0; transition: opacity 0.5s ease;
  }
  #room-bg[data-ready="true"] { opacity: 1; }
  /* 她：右缘贴边、四周径向羽化。羽化比硬边更像"人在屋里"，不像贴卡片。 */
  #room-figure {
    position: absolute; right: 2%; bottom: 56px;
    height: 82%; width: auto; max-width: 52%;
    object-fit: contain; object-position: bottom right;
    opacity: 0; transition: opacity 0.6s ease;
    z-index: 2; pointer-events: none;
    filter: drop-shadow(0 14px 34px rgba(0, 0, 0, 0.5));
    -webkit-mask-image: radial-gradient(ellipse 74% 90% at 52% 42%, #000 74%, transparent 100%);
    mask-image: radial-gradient(ellipse 74% 90% at 52% 42%, #000 74%, transparent 100%);
  }
  #room-figure[data-ready="true"] { opacity: 1; }
  /* 压暗上下两头：顶部给按钮留地方，底部给对话框垫底 */
  #room::after {
    content: ""; position: absolute; inset: 0; pointer-events: none;
    background:
      linear-gradient(to bottom, rgba(20,14,10,0.55) 0%, rgba(20,14,10,0) 18%),
      linear-gradient(to top, rgba(20,14,10,0.72) 0%, rgba(20,14,10,0) 42%);
  }

  #room-head {
    position: absolute; top: 0; left: 0; right: 0; height: 56px; z-index: 6;
    display: flex; align-items: center; gap: 12px; padding: 0 20px;
  }
  /* 标题占左，在场信息与操作区依次靠右——两个按钮同区、同样式。 */
  #room-head h2 {
    margin: 0 auto 0 0; font-size: 14px; font-weight: 500; color: #fbf3e4;
    letter-spacing: 0.06em; text-shadow: 0 1px 4px rgba(0, 0, 0, 0.95), 0 0 12px rgba(0, 0, 0, 0.6);
  }
  #room-head .who {
    margin-left: 12px; font-size: 11.5px; color: rgba(248, 240, 226, 0.85);
    text-shadow: 0 1px 3px rgba(0, 0, 0, 0.9);
  }
  #room-head .room-actions { display: flex; align-items: center; gap: 8px; margin-left: 8px; }
  #room-head .room-btn {
    background: rgba(18, 14, 10, 0.82);
    border: 1px solid rgba(232, 192, 128, 0.7);
    color: #fff3de; border-radius: 999px; padding: 7px 18px;
    font-size: 13px; font-weight: 600; letter-spacing: 0.06em;
    cursor: pointer;
    text-shadow: 0 1px 3px rgba(0, 0, 0, 0.9);
    box-shadow: 0 2px 10px rgba(0, 0, 0, 0.45);
    -webkit-backdrop-filter: blur(6px);
    backdrop-filter: blur(6px);
  }
  #room-head .room-btn:hover { background: rgba(120, 86, 42, 0.92); border-color: #f0d09a; }
  /* "她的来历"只对有集的人显示；"出屋"永远在。 */
  #room-episode { display: none; }
  #room-episode[data-on="true"] { display: inline-block; }


  /* ── 对话框 ──
   *
   * **高度固定，不随内容长**（2026-11-29 改）。
   *
   * 踩过：原来只有 max-height: 46%，聊上五六句就顶到半屏，
   * 把屋子背景盖掉了——老板要看的是"她在屋里"，不是"聊天记录"。
   *
   * 现在：高度钉在 30%，文字区内部滚动，永远只看最近几条。
   * 上面那 70% 是留给她站的地方，也是留给以后"她真在做饭"的画面。
   * 想翻旧话，点下面那行"还有 N 句"展开，看完收起。
   */
  /**
   * **对话框只是一条字幕，不盖屋子**（2026-12-14 20:29 用户：
   * "其他人的屋子里说话的时候，对话框的规矩不对，应该是只看到当前的说话内容，
   * 不应该影响屋内背景"）。
   *
   * 原来的毛病有三样：
   * 一、左右 6% 到 94% 横跨全屏、最高 42%（展开 58%）——一句长话就把屋子和人盖掉半屏；
   * 二、backdrop-filter: blur(14px) 把框后面的屋子磨成一片糊——**背景图被它改了**；
   * 三、min-height: 104px 让空着也是个大黑块。
   *
   * 现在：
   * - 居中一条，窄（最多 720px），贴底（bottom 3%），最高只占 24%，超了内部滚动；
   * - **不磨砂**（去掉 backdrop-filter）——屋子该什么样就什么样；
   * - **只显示当前这一句**（RECENT = 1，本来就是这样）——要看旧的点"还有 N 句"临时展开。
   */
  #room-dialog {
    position: absolute; left: 50%; transform: translateX(-50%);
    width: min(720px, calc(100% - 48px)); bottom: 3%; z-index: 3;
    height: auto; max-height: 30%; display: flex; flex-direction: column;
    padding: 9px 20px 9px;
    border-radius: 14px;
    background: rgba(24,18,14,0.58);
    border: 1px solid rgba(255,255,255,0.10);
    box-shadow: 0 10px 26px rgba(0,0,0,0.30);
  }
  /* 用户自己点"还有 N 句"看旧话时，允许临时展开——看完就收 */
  #room-dialog[data-expanded="true"] { max-height: 52%; }

  #room-more {
    align-self: flex-start; margin: 6px 0 0; padding: 3px 10px;
    font-size: 11px; letter-spacing: 0.06em; color: rgba(242,231,213,0.5);
    background: transparent; border: 0; cursor: pointer;
  }
  #room-more:hover { color: rgba(242,231,213,0.85); }
  #room-more[hidden] { display: none; }

  /* 名字：正文上方一行，青瓷色 + 竖线。不做外挂名牌——那会多一块"贴纸" */
  #room-name {
    display: flex; align-items: center; gap: 9px;
    margin: 0 0 6px; font-size: 12px; letter-spacing: 0.1em; color: #8fb8b0;
  }
  #room-name::before {
    content: ""; width: 2px; height: 13px; background: #8fb8b0; border-radius: 1px; opacity: 0.85;
  }
  #room-name[data-empty="true"] { display: none; }

  #room-log {
    overflow-y: auto; flex: 0 1 auto; min-height: 0; max-height: 100%;
    display: flex; flex-direction: column; gap: 14px;
    scrollbar-width: thin; scrollbar-color: rgba(242,231,213,0.25) transparent;
  }
  #room-log::-webkit-scrollbar { width: 5px; }
  #room-log::-webkit-scrollbar-thumb { background: rgba(242,231,213,0.22); border-radius: 3px; }

  /* 没有气泡边框——剧本式，不是聊天气泡式。
     为什么：气泡让这一屏变成"聊天工具"，而我们要的是"你站在屋里听她说话"。 */
  .line { max-width: 84%; }
  .line .who {
    font-size: 11px; letter-spacing: 0.08em; color: #8fb8b0; margin-bottom: 4px;
  }
  .line .txt {
    font-size: 15px; line-height: 1.65; color: #f2e7d5;
    text-shadow: 0 1px 3px rgba(0,0,0,0.5);
    white-space: pre-wrap; word-break: break-word;
  }
  .line[data-mine="true"] { align-self: flex-end; text-align: right; }
  .line[data-mine="true"] .who { color: rgba(242,231,213,0.55); }
  .line[data-mine="true"] .txt { color: #e8dcc6; font-style: normal; }
  .line[data-sys="true"] { align-self: center; }
  .line[data-sys="true"] .txt { font-size: 12px; color: rgba(242,231,213,0.5); text-shadow: none; }

  /* ── 说话：默认收起，点一下才升起 ── */
  #room-say {
    align-self: flex-start; margin-top: 14px; padding: 8px 18px;
    border: 1px solid rgba(242,231,213,0.28); border-radius: 999px;
    background: rgba(242,231,213,0.08); color: rgba(242,231,213,0.85);
    font-size: 12.5px; letter-spacing: 0.05em; cursor: pointer;
    transition: background 0.18s, border-color 0.18s;
  }
  #room-say:hover { background: rgba(242,231,213,0.16); border-color: rgba(242,231,213,0.5); }

  #room-form {
    display: none; gap: 10px; margin-top: 14px;
  }
  #room-form[data-open="true"] { display: flex; }
  #room-form input {
    flex: 1; padding: 10px 16px; border-radius: 999px;
    border: 1px solid rgba(242,231,213,0.24); background: rgba(242,231,213,0.1);
    font: inherit; font-size: 14px; color: #f2e7d5;
  }
  #room-form input::placeholder { color: rgba(242,231,213,0.38); }
  #room-form input:focus { outline: none; border-color: rgba(143,184,176,0.7); background: rgba(242,231,213,0.14); }
  #room-form button {
    padding: 10px 22px; border: 0; border-radius: 999px; cursor: pointer;
    background: #8fb8b0; color: #1c1612; font-size: 13px; font-weight: 600;
  }
  #room-form button:hover { background: #a5c9c1; }
  #room-form button:disabled { opacity: 0.45; cursor: default; }

  /* ── 送她一样东西（2026-12-17 红队派活）：屋里说话条旁边那颗 🎁 与它的清单 ── */
  #room-gift-list {
    display: flex; flex-direction: column; gap: 6px; margin-top: 10px;
    padding: 8px; border-radius: 12px;
    background: rgba(28, 22, 18, 0.86); border: 1px solid rgba(143, 184, 176, 0.24);
    /* 2026-12-18 老板："点开礼物框，都拉不下去，下面的都遮住了"——
       清单原来没设高度，八样货从对话框坠到底边外。给它自己的滚动，卡在对话框里。 */
    max-height: 28vh; overflow-y: auto; min-height: 0; overscroll-behavior: contain;
    scrollbar-width: thin; scrollbar-color: rgba(242,231,213,0.25) transparent;
  }
  #room-gift-list::-webkit-scrollbar { width: 5px; }
  #room-gift-list::-webkit-scrollbar-thumb { background: rgba(242,231,213,0.22); border-radius: 3px; }
  #room-gift-list[hidden] { display: none; }
  #room-gift-list .gift-title { font-size: 11.5px; color: rgba(242,231,213,0.55); }
  #room-gift-list button {
    text-align: left; padding: 7px 10px; border-radius: 8px; cursor: pointer;
    border: 1px solid rgba(242,231,213,0.18); background: rgba(242,231,213,0.08);
    color: #f2e7d5; font-size: 12.5px;
  }
  #room-gift-list button:hover { background: rgba(242,231,213,0.18); }
  #room-gift-list button small { opacity: 0.6; margin-left: 6px; }
  #room-gift-line { margin-top: 8px; font-size: 12.5px; color: #cdbfa8; line-height: 1.7; }

  /**
   * 在路上的话（2026-12-14 18:3x）：一句话正往谁那边走。
   * 信要走一趟路才到手；这段路原来在页面上是空的。
   */
  /**
   * 底部固定，压在提示行上面。
   *
   * #stage 是 absolute inset:0，页面正常流里没有高度——
   * 第一版把这一栏写在 body 流里，它落在 top:0，被页头整个盖住，
   * 截图里一个字都看不见（DOM 有、眼睛没有）。
   */
  #post {
    position: fixed; left: 18px; right: 18px; bottom: 38px; z-index: 15;
    padding: 7px 14px; font-size: 12.5px; line-height: 1.7;
    color: #cdbfa8; background: rgba(28, 22, 18, 0.72);
    border: 1px solid rgba(143, 184, 176, 0.22); border-radius: 10px;
    backdrop-filter: blur(2px);
  }
  #post b { color: #a5c9c1; font-weight: 600; }
  #room-empty { display: none; }
</style>
</head>
<body>
<header>
  <a class="back" href="/" id="back">← 返回</a>
  <div>
    <h1>隐缠序世界</h1>
    <div class="sub" id="sub">正在打开……</div>
  </div>
  <!-- 关系网：一眼看谁跟谁走得近、各自怎么称呼同一个人（2026-12-14） -->
  <a class="back" href="/copilot/social" id="to-social" style="margin-left:auto">看关系网 →</a>
  <!-- 志馆：稗官的世界审计页（只给老板看；不进世界地图/places——她们看不见他）（2026-12-18） -->
  <a class="back" href="/copilot/baiguan" id="to-baiguan" style="margin-left:8px">看志馆 →</a>
</header>

<div id="stage"><svg id="map" xmlns="http://www.w3.org/2000/svg"></svg></div>

<aside id="panel" data-open="false" aria-live="polite">
  <button class="close" id="close" aria-label="关闭">×</button>
  <h2 id="p-name">—</h2>
  <p class="kind" id="p-kind"></p>
  <div class="block" id="p-layout-block" hidden>
    <h3>这地方什么样</h3>
    <p id="p-layout"></p>
  </div>
  <div class="block">
    <h3>此刻在这儿</h3>
    <div id="p-here"></div>
  </div>
  <div class="block" id="p-rules-block" hidden>
    <h3>这儿的规矩</h3>
    <p id="p-rules"></p>
  </div>
  <button class="enter" id="p-enter">进这间屋</button>
</aside>

<p id="hint">点一间房看它在哪儿、里面有谁 · 拖一下换视角</p>
<p id="post" hidden></p>

<!-- 屋内：进来才说话 -->
<section id="room" data-open="false" aria-live="polite">
  <img id="room-bg" alt="" />
  <!-- 人在屋里：她的定妆图。不是贴一张照片，是视觉小说里"人在画面右边"那一层。 -->
  <img id="room-figure" alt="" />
  <header id="room-head">
    <h2 id="room-title">—</h2>
    <span class="who" id="room-who"></span>
    <div class="room-actions">
      <!--
        **切脉**（2026-12-13）。
        老板："进屋子才能跟这个人说话，切脉这个动作只能在屋里这个页面来做。"
        屋子里没有别的地方能看她的内部——就在这儿放一个。
      -->
      <button type="button" class="room-btn" id="room-pulse" title="看她这一轮内部走了哪几步">切脉</button>
      <!-- 喊她一声（2026-12-18，§22 只传声不传身）：屋里有人倒着时，他只能出声。 -->
      <button type="button" class="room-btn" id="room-help" style="display:none">喊她一声</button>
      <button type="button" class="room-btn" id="room-episode" data-on="false">她的来历</button>
      <button type="button" class="room-btn" id="room-voice" data-on="false" title="她说的话放出来听">出声</button>
      <button type="button" class="room-btn" id="room-back">出屋</button>
    </div>
  </header>

  <div id="room-dialog">
    <p id="room-name" data-empty="true"></p>
    <div id="room-log"></div>
    <button type="button" id="room-more" hidden></button>
    <button type="button" id="room-say">说点什么</button>
    <form id="room-form">
      <!-- 送她一样东西（2026-12-17）：走 /copilot/expert/goods + /copilot/expert/gift，跟老专家页同两条路。 -->
      <button type="button" id="room-gift" title="送她一样东西（这世上有的）">🎁</button>
      <input id="room-input" autocomplete="off" placeholder="说一句……" maxlength="400" />
      <button id="room-send" type="submit">说</button>
    </form>
    <div id="room-gift-list" hidden></div>
    <p id="room-gift-line" hidden></p>
  </div>
</section>

<script>
(function () {
  "use strict";

  /* 服务端塞进来的首屏数据 */
  var SEED = ${seed};
  var SLOTS = SEED.slots || {};
  var FALLBACK = SEED.fallback || [];
  var places = (SEED.places || []).slice();
  var HOME_OWNER = SEED.homeOwner || {};
  /* 谁"有集"：屋 id → 放映页。名单里没有的人，屋里就不出现那个按钮。 */
  var EPISODES = { "home-lishishi": "/copilot/episode" };

  /**
   * **她的剧照只在她自己家里成立**（2026-12-13 19:2x）。
   *
   * 下面那张表每一张都是 home-lishishi 拍出来的（镜台、床、屏风、窗纸）。
   * 她人在书铺、老板进书铺看她，若还按 doing 取这张表，
   * 画面就成了"书铺的柜台 + 她家镜台前那张脸"——**换了地方，脸还在**。
   *
   * 所以：不是她家，就不许用这些剧照；宁可只给那个地方的空镜。
   */
  var HER_HOME = "home-lishishi";

  /**
   * **她此刻在做什么 → 用哪张剧照**（2026-11-30）。
   *
   * 老板要的："每次进房间的时候画面根据情形动态映射，睡觉就用睡觉图，做饭就用做饭图。"
   * 所以房间主画面不再是一张固定的屋图，而是按她的 doing（她自己的 trace）选一张。
   * 顺序即优先级，最后一条是兜底（她坐在窗边等人的样子）。
   *
   * **这张表只在"她本人在屋里"时才轮到**（判在 loadRoomScene）。
   * 人不在时用哪张不归这里管——那是这间屋自己的空镜（scenes/<place.id>.png）。
   * 注意 解手|便|出恭|洗澡 → ep-origin-01 是**空屋图**：
   * 那是"不给你看"，不是"人不在"，两件事别混。
   */
  var ACT_STILLS = [
    { test: /睡|躺|歇|起夜/, still: "ep-lishishi-01" },
    { test: /做饭|煮|熬|炒|烧水|蒸|吃/, still: "ep-origin-13" },
    { test: /镜子|梳头|理鬓|上妆|洗脸/, still: "ep-lishishi-08" },
    { test: /打水|井|舀水|洗衣/, still: "ep-origin-12" },
    { test: /读书|看书|翻书|抄书|算账|写方子/, still: "ep-origin-11" },
    { test: /解手|便|出恭|洗澡/, still: "ep-origin-01" },
    { test: /./, still: "ep-lishishi-03" }
  ];

  function stillFor(doing) {
    var d = typeof doing === "string" ? doing : "";
    for (var i = 0; i < ACT_STILLS.length; i += 1) {
      if (ACT_STILLS[i].test.test(d)) return ACT_STILLS[i].still;
    }
    return "ep-lishishi-03";
  }

  /**
   * **谁这会儿在路上。**
   *
   * 老板 2026-12-13 23:44："所有 agent 出来干活的动作，最好能在 web 上体现出来，
   * 比如去打水的路上能被看到，而且随着刷新，还能看到不同的人干不同的事情。"
   *
   * 服务端给的是时间窗（几点动身、几点到），位置由这里按时钟插值——
   * 刷新一次，他们就往前挪一段。**不是动画，是时钟。**
   */
  var traveling = [];

  var map = document.getElementById("map");
  var stage = document.getElementById("stage");
  var panel = document.getElementById("panel");
  var sub = document.getElementById("sub");

  /* ── 等距投影 ──
   * 一个网格点 (x, y) 投到屏幕上就是 ((x-y)*TW/2, (x+y)*TH/2)。
   * TH = TW/2 是标准的 2:1 等距，看起来最像游戏里的斜俯视。
   */
  var TW = 72, TH = 36, HW = 19, HH = 10;  /* 地块宽高、半个房宽、半个房高 */

  function iso(x, y) {
    return { sx: (x - y) * TW / 2, sy: (x + y) * TH / 2 };
  }

  /**
   * **格子要拉开，村子才敞亮。**
   *
   * 2026-12-13 23:5x 第一版截图：十八间房挤成一坨，树没处站，路被压在房子底下。
   * 原因是 SLOTS 用的是相邻整数格，房子占两格宽——相邻就是贴脸。
   *
   * 所以渲染时把格距放大 1.5 倍：**房子不变大，间距变大**，
   * 空出来的地方才放得下路、树、篱笆和井。布局数据一个字没改。
   */
  var SCALE = 1.5;
  function slotPos(slot) {
    return iso(slot.x * SCALE, slot.y * SCALE);
  }

  /** 一间房：屋顶一个菱形、左墙右墙两个平行四边形、门与窗。 */
  function drawHouse(place, slot) {
    var p = slotPos(slot);
    var occupied = (place.here || []).length > 0;
    /**
     * **轻微错落。**
     *
     * 十八间房全落在格点上，看着像棋盘。真人盖房子不会那么齐——
     * 每间偏几个像素（用地点 id 的哈希做种子，**每次刷新位置不变**，
     * 不然一刷新就找不到"井台旁边那间"）。
     */
    var jitter = 0;
    for (var ci = 0; ci < place.id.length; ci += 1) jitter = (jitter * 31 + place.id.charCodeAt(ci)) % 997;
    var dx = (seeded(jitter) - 0.5) * 12;
    var dy = (seeded(jitter + 7) - 0.5) * 8;
    var g = sEl("g", {
      class: "house",
      transform: "translate(" + (p.sx + 370 + dx) + "," + (p.sy + 150 + dy) + ")",
    });
    g.dataset.id = place.id;

    /**
     * **一间屋，不是一块积木。**
     *
     * 老板 23:27："做成游戏水准的、带村落渲染的地图上一个小村庄。"
     * 原来那是一块菱形顶 + 两个平行四边形——像是"示意"。
     * 现在：四坡屋顶（前面两坡、后面两坡）、墙上有木梁、门有门框、
     * 两扇窗（有人才点灯）、屋顶有烟囱（有人才冒烟）、影子落在同一侧。
     */
    /**
     * **街和井不是房子。**
     *
     * 2026-12-14 00:37 老板："避免路从别人家房子或者公共场所穿过。"
     *
     * 井台和街口都排在同一条街上（y=4），如果照房子画，就等于**房子盖在路中央**。
     * 它们本来就是"路上的东西"：一口井、一块石板地。点上去照样能开面板。
     */
    if (place.id === 'well' || place.id === 'street') {
      var plain = sEl("g", {
        class: "house",
        transform: "translate(" + (p.sx + 370) + "," + (p.sy + 150) + ")",
      });
      plain.dataset.id = place.id;
      if (place.id === 'well') {
        plain.appendChild(drawProp('well', 0, 0));
      } else {
        plain.appendChild(sEl('path', {
          d: "M0," + (-H) + " L" + W + ",0 L0," + H + " L" + (-W) + ",0 Z",
          fill: "#ddd0b0", stroke: "#c8b795", "stroke-width": "0.6", opacity: "0.9",
        }));
      }
      var plainName = place.name || place.id;
      var plainW = Math.max(26, plainName.length * 9 + 8);
      plain.appendChild(sEl("rect", {
        x: -plainW / 2, y: H + 12, width: plainW, height: 12, rx: 3,
        fill: "#f7f1e4", opacity: "0.82", stroke: "#c8b795", "stroke-width": "0.5",
      }));
      var plainLabel = sEl("text", { x: 0, y: H + 21, "text-anchor": "middle" });
      plainLabel.textContent = plainName;
      plain.appendChild(plainLabel);
      plain.addEventListener("click", function () { openPanel(place); });
      return plain;
    }

    var W = HW, H = HH, WALL = 20;

    /** 影子：全村的影子都朝右下——有一个太阳，才有"同一个世界"。 */
    g.appendChild(sEl("ellipse", { cx: 3, cy: H + 4, rx: W + 7, ry: H + 4, fill: "#5c6b45", opacity: "0.22" }));

    /* 左墙（背光，暗） */
    g.appendChild(sEl("path", {
      d: "M" + (-W) + ",0 L0," + H + " L0," + (H + WALL) + " L" + (-W) + "," + WALL + " Z",
      fill: "var(--wall-l)", stroke: "#b9a888", "stroke-width": "0.7",
    }));
    /* 右墙（受光，亮） */
    g.appendChild(sEl("path", {
      d: "M" + W + ",0 L0," + H + " L0," + (H + WALL) + " L" + W + "," + WALL + " Z",
      fill: "var(--wall-r)", stroke: "#b9a888", "stroke-width": "0.7",
    }));
    /* 墙角与半露的木梁：屋子才不是一块白板 */
    g.appendChild(sEl("path", {
      d: "M0," + H + " L0," + (H + WALL), stroke: "#9c855f", "stroke-width": "1",
    }));
    g.appendChild(sEl("path", {
      d: "M" + (-W + 1) + "," + 3 + " L" + (-W * 0.45) + "," + (H * 0.55 + 3), stroke: "#a98f66", "stroke-width": "0.8", opacity: "0.7",
    }));
    g.appendChild(sEl("path", {
      d: "M" + (W - 1) + "," + 3 + " L" + (W * 0.45) + "," + (H * 0.55 + 3), stroke: "#a98f66", "stroke-width": "0.8", opacity: "0.7",
    }));

    /* 屋顶：四坡。前后两坡颜色不同，才有厚度。 */
    var apex = { x: 0, y: -H - 9 };
    var roofBack = "M" + (-W) + ",0 L0," + (-H) + " L" + apex.x + "," + apex.y + " Z";
    var roofBackR = "M0," + (-H) + " L" + W + ",0 L" + apex.x + "," + apex.y + " Z";
    var roofFront = "M" + (-W) + ",0 L0," + H + " L" + apex.x + "," + apex.y + " Z";
    var roofFrontR = "M0," + H + " L" + W + ",0 L" + apex.x + "," + apex.y + " Z";
    var roofColor = occupied ? "var(--roof-lit)" : "var(--roof)";
    g.appendChild(sEl("path", { d: roofBack, fill: roofColor, opacity: "0.82", stroke: "#6f5537", "stroke-width": "0.7" }));
    g.appendChild(sEl("path", { d: roofBackR, fill: roofColor, opacity: "0.92", stroke: "#6f5537", "stroke-width": "0.7" }));
    g.appendChild(sEl("path", { d: roofFront, fill: roofColor, stroke: "#6f5537", "stroke-width": "0.8" }));
    g.appendChild(sEl("path", { d: roofFrontR, fill: roofColor, opacity: "0.9", stroke: "#6f5537", "stroke-width": "0.8" }));
    /* 屋脊 */
    g.appendChild(sEl("path", { d: "M" + (-W) + ",0 L" + apex.x + "," + apex.y + " L" + W + ",0", fill: "none", stroke: "#8a6a45", "stroke-width": "1" }));

    /* 烟囱：有人才冒烟。烟不飘走——它是"这屋里有人在过日子"的信号。 */
    if (occupied) {
      g.appendChild(sEl("rect", { x: W * 0.42, y: -H - 14, width: 4, height: 8, fill: "#b08a63", rx: 1 }));
      g.appendChild(sEl("circle", { cx: W * 0.42 + 2, cy: -H - 20, r: 2.6, fill: "#cfc6b6", opacity: "0.55" }));
      g.appendChild(sEl("circle", { cx: W * 0.42 + 4, cy: -H - 26, r: 3.4, fill: "#cfc6b6", opacity: "0.35" }));
    }

    /* 门（带门框与门槛） */
    g.appendChild(sEl("rect", { x: -6, y: H + 6, width: 12, height: 14, rx: 1.5, fill: occupied ? "#c9903f" : "#b3a68f", stroke: "#8a6a45", "stroke-width": "0.7" }));
    g.appendChild(sEl("rect", { x: -6, y: H + 19, width: 12, height: 1.6, fill: "#9c855f" }));

    /* 两扇窗：有人点灯，没人反光 */
    [{ x: -W * 0.52, y: 8 }, { x: W * 0.52, y: 6 }].forEach(function (spot, index) {
      g.appendChild(sEl("rect", {
        x: spot.x - 3, y: spot.y, width: 6, height: 5, rx: 0.8,
        fill: occupied ? (index === 0 ? "#ffd98a" : "#ffcf72") : "#8fa7b5",
        opacity: occupied ? "1" : "0.55",
        stroke: "#8a6a45", "stroke-width": "0.5",
      }));
    });

    /**
     * **名字写在墙上，不挂在房子下面。**
     *
     * 2026-12-14 00:43 老板："你把房屋名字写到房屋墙上，不然容易产生误会。"
     *
     * 原来名字是一块悬在房子下面的木牌——十来间挤在一起时，谁也说不清
     * 那块牌是这间房的、还是隔壁的。写到墙上，归属就没歧义了。
     *
     * 写法：沿左墙那条斜边竖排（中文本来就竖排），每字往下错一点，
     * 字本身不旋转——**像墙上一块手写的木牌，不像贴在画上的标签。**
     */
    var name = place.id.indexOf('home-') === 0
      ? (place.name || place.id).replace('的屋', '')
      : (place.name || place.id);
    var chars = name.slice(0, 4).split('');
    /**
     * **字要装得进墙里。**
     *
     * 第一版四字的名字（欧阳克）写出来，最后一个字跑到隔壁墙上去了——
     * 步长按 (n+0.6) 分，三四个字时每格太大。现在按 n 分，两端各留半格，
     * 字大的名字自动用小一号。
     */
    /**
     * **名字做成墙上的一块招牌。**
     *
     * 2026-12-14 00:43 老板："你把房屋名字写到房屋墙上，不然容易产生误会。"
     *
     * 试过两版竖排（沿墙斜边一个字一个字往下）都不行：
     * 三个字的名字会有一个被屋顶压住，小字号又糊成一团。
     * 现在用**横排的小招牌**：一块浅色底、一行字，贴在左墙露出来的中段。
     * 可读优先——这块牌子存在的意义就是"别认错是谁家"。
     */
    var name = place.id.indexOf('home-') === 0
      ? (place.name || place.id).replace('的屋', '')
      : (place.name || place.id);
    var label = name.slice(0, 4);
    var fontPx = label.length >= 4 ? 4.3 : label.length === 3 ? 5 : 6;
    /** 牌子不许伸出墙外：四字的名字压到墙宽为止，宁可字小一点。 */
    var plateW = Math.min(W * 1.02, label.length * fontPx + 3.4);
    var plateX = -W * 0.5 - plateW / 2;
    var plateY = WALL + 3;
    g.appendChild(sEl("rect", {
      x: plateX.toFixed(1), y: plateY.toFixed(1), width: plateW.toFixed(1), height: 8.4, rx: 1.4,
      fill: "#f5ead2", opacity: "0.95", stroke: "#b08a63", "stroke-width": "0.45",
    }));
    var nameText = sEl("text", {
      x: (plateX + plateW / 2).toFixed(1), y: (plateY + 6.4).toFixed(1),
      "text-anchor": "middle", "font-size": String(fontPx) + "px", fill: "#4a3a26",
    });
    nameText.textContent = label;
    g.appendChild(nameText);

    /* 在场的人名（最多两个，多了用 +N） */
    var here = place.here || [];
    if (here.length > 0) {
      var who = document.createElementNS("http://www.w3.org/2000/svg", "text");
      who.setAttribute("class", "who");
      who.setAttribute("x", 0);
      who.setAttribute("y", HH + 34);
      who.setAttribute("text-anchor", "middle");
      /**
       * **地图要回答的是"谁在干什么"，不是"这间屋叫什么"。**
       *
       * 2026-12-14 00:30 老板："我们并不是真的要开发一款游戏，我们的目的是让我们的
       * 多智能体社会能正常展开社会活动，并且让这些社会活动能够被用户可视化观察到。"
       *
       * 所以标签后面的重点从"人名"挪到"动作"：黄蓉·做饭，一眼就看出这个社会在动。
       * 动作只用前 6 个字——地图上留不下完整一句，而"做饭""照镜子""抄书"本来就短。
       */
      var names = here.slice(0, 2).map(function (r) {
        /**
         * **剥掉"98 分钟前"这种前缀。**
         *
         * 踩了两次：第一次正则里用了反斜杠转义（d 和 s），
         * **模板字符串会把反斜杠吃掉**，正则变成"以 d 开头"，永远匹配不上，
         * 标签就成了"黄蓉·98 分钟前"。
         * 现在只用方括号里的字面量（0-9 和一个空格），不写任何反斜杠。
         */
        var doing = String(r.doing || '')
          .replace(/^[0-9]+[ ]*(分钟|小时|天)前/, '')
          .replace(/^正在/, '')
          .replace(/（[^）]*）/g, '')
          .trim()
          .slice(0, 5);
        return doing === '' ? r.who : r.who + '·' + doing;
      }).join('、');
      /**
       * **私宅不重复名字。**
       *
       * 牌子上已经写着"黄蓉"，下面再写一遍"黄蓉·舀水喝"就是废话。
       * 一个人的时候只报动作——**地图下方那行字的作用是"她在干什么"**。
       */
      var solo = here.length === 1 && place.id.indexOf('home-') === 0;
      who.textContent = solo
        ? names.replace(/^[^·]+·/, '')
        : (here.length > 2 ? names + ' +' + (here.length - 2) : names);
      g.appendChild(who);
    }

    g.addEventListener("click", function () { openPanel(place); });
    return g;
  }

  /* ── 村子：地形、路、树、篱笆 ──
   *
   * 老板 2026-12-13 23:27："我们这个隐缠序世界有点像西部世界这个游戏……
   * 入口自然得有点游戏的样子。先把入口的房间分布做成游戏水准的、带村落渲染的地图上一个小村庄。"
   *
   * 原来的画面：淡黄纸背景上浮着十八个白色方块，方块下面一行字。
   * 那是"地图"，但不是"村庄"——没有地、没有路、没有树、没有影子。
   *
   * 这一层只做**看起来像个地方**，不动数据：谁在哪儿、点什么进哪间屋，全照旧。
   */
  var SVG_NS = "http://www.w3.org/2000/svg";

  function sEl(tag, attrs) {
    var node = document.createElementNS(SVG_NS, tag);
    if (attrs) {
      for (var key in attrs) {
        if (Object.prototype.hasOwnProperty.call(attrs, key)) node.setAttribute(key, attrs[key]);
      }
    }
    return node;
  }

  /** 确定性伪随机：同一个种子每次一样，不会"每刷新一次树就换了位置"。 */
  function seeded(n) {
    var x = Math.sin(n * 127.1 + 311.7) * 43758.5453;
    return x - Math.floor(x);
  }

  /** 地面：一整块草地 + 淡淡的土色斑块。**先有地，房子才像"盖在什么地方"。** */
  function drawGround() {
    var g = sEl("g", { "pointer-events": "none" });
    g.appendChild(sEl("rect", {
      x: 20, y: 60, width: 700, height: 470,
      fill: "url(#grass)", rx: 40,
    }));
    /** 地块纹理：半透明的菱形斜铺，远看是草皮，近看有格。 */
    for (var gy = -2; gy <= 14; gy += 1) {
      for (var gx = -2; gx <= 14; gx += 1) {
        var p = iso(gx * SCALE, gy * SCALE);
        var tone = seeded(gx * 13.7 + gy * 7.3);
        var alpha = 0.05 + tone * 0.07;
        g.appendChild(sEl("path", {
          d: "M0," + (-HH) + " L" + HW + ",0 L0," + HH + " L" + (-HW) + ",0 Z",
          transform: "translate(" + (p.sx + 370) + "," + (p.sy + 150) + ")",
          fill: tone > 0.5 ? "#7f9a5f" : "#9db77a",
          opacity: String(alpha.toFixed(3)),
        }));
      }
    }
    return g;
  }

  /** 土路：一条主街，两头虚进草地；路面撒些石子。 */
  function drawMainRoad() {
    var g = sEl("g", { "pointer-events": "none" });
    var from = iso(-1 * SCALE, 4.25 * SCALE), to = iso(8.6 * SCALE, 4.25 * SCALE);
    var x1 = from.sx + 370, y1 = from.sy + 150;
    var x2 = to.sx + 370, y2 = to.sy + 150;
    /** 路基（略宽、暗一点），再压一层亮的，像被车轮碾出来的两条。 */
    g.appendChild(sEl("line", {
      x1: x1, y1: y1, x2: x2, y2: y2,
      stroke: "#cbb68e", "stroke-width": 26, "stroke-linecap": "round", opacity: "0.8",
    }));
    g.appendChild(sEl("line", {
      x1: x1, y1: y1, x2: x2, y2: y2,
      stroke: "#e4d5b3", "stroke-width": 19, "stroke-linecap": "round", opacity: "0.6",
    }));
    for (var i = 0; i < 26; i += 1) {
      var t = seeded(i * 3.1) ;
      var cx = x1 + (x2 - x1) * t + (seeded(i * 5.7) - 0.5) * 20;
      var cy = y1 + (y2 - y1) * t + (seeded(i * 9.3) - 0.5) * 14;
      g.appendChild(sEl("ellipse", {
        cx: cx, cy: cy, rx: 1.6 + seeded(i) * 2, ry: 0.9 + seeded(i * 2) * 1.2,
        fill: "#a8946f", opacity: "0.5",
      }));
    }
    return g;
  }

  /** 一棵树：底下影子、树干、两层树冠。 */
  function drawTree(x, y, scale, tint) {
    var g = sEl("g", { transform: "translate(" + x + "," + y + ") scale(" + scale + ")" });
    g.appendChild(sEl("ellipse", { cx: 0, cy: 2, rx: 12, ry: 5, fill: "#6b7a52", opacity: "0.22" }));
    g.appendChild(sEl("rect", { x: -1.6, y: -10, width: 3.2, height: 12, fill: "#8a6a44", rx: 1 }));
    g.appendChild(sEl("ellipse", { cx: 0, cy: -18, rx: 11, ry: 9, fill: tint === 0 ? "#6f9152" : "#7fa35c" }));
    g.appendChild(sEl("ellipse", { cx: -4, cy: -23, rx: 7.5, ry: 6, fill: tint === 0 ? "#7ea261" : "#8fb36a" }));
    g.appendChild(sEl("ellipse", { cx: 4.5, cy: -21, rx: 6, ry: 5, fill: "#66894c", opacity: "0.9" }));
    return g;
  }

  /** 一丛草 / 一块石头 / 一段篱笆 / 一口井。 */
  function drawProp(kind, x, y) {
    var g = sEl("g", { transform: "translate(" + x + "," + y + ")" });
    if (kind === "stone") {
      g.appendChild(sEl("ellipse", { cx: 0, cy: 1, rx: 7, ry: 3, fill: "#6b7a52", opacity: "0.2" }));
      g.appendChild(sEl("path", { d: "-6,0 q2,-6 6,-6 q5,0 6,6 q-6,3 -12,0 Z", fill: "#b7b3a6" }));
    } else if (kind === "bush") {
      g.appendChild(sEl("ellipse", { cx: 0, cy: 0, rx: 9, ry: 6, fill: "#6d8f52", opacity: "0.95" }));
      g.appendChild(sEl("ellipse", { cx: -3, cy: -2, rx: 5, ry: 4, fill: "#7ea261" }));
    } else if (kind === "fence") {
      for (var i = 0; i < 4; i += 1) {
        g.appendChild(sEl("rect", { x: i * 9 - 14, y: -14, width: 2, height: 14, fill: "#a98457", rx: 1 }));
      }
      g.appendChild(sEl("rect", { x: -14, y: -10, width: 29, height: 2, fill: "#b89463" }));
      g.appendChild(sEl("rect", { x: -14, y: -15, width: 29, height: 1.6, fill: "#b89463", opacity: "0.8" }));
    } else if (kind === "well") {
      g.appendChild(sEl("ellipse", { cx: 0, cy: 2, rx: 13, ry: 6, fill: "#6b7a52", opacity: "0.22" }));
      g.appendChild(sEl("ellipse", { cx: 0, cy: -2, rx: 11, ry: 6, fill: "#9c968a" }));
      g.appendChild(sEl("ellipse", { cx: 0, cy: -3, rx: 8, ry: 4, fill: "#3f5a63" }));
      g.appendChild(sEl("rect", { x: -11, y: -14, width: 2, height: 12, fill: "#a98457" }));
      g.appendChild(sEl("rect", { x: 9, y: -14, width: 2, height: 12, fill: "#a98457" }));
      g.appendChild(sEl("path", { d: "-13,-14 L0,-20 L13,-14 Z", fill: "#8f6b45" }));
    }
    return g;
  }

  /**
   * 村子里的散景。
   *
   * 只用**确定性的位置**：同一个地点、同一个种子，每次画出来一样。
   * 随机摆会让人一刷新就找不到"那棵歪脖子树"——玩家靠地标认路。
   */
  function drawScenery() {
    var g = sEl("g", { "pointer-events": "none" });
    var taken = {};
    places.forEach(function (place) {
      var slot = SLOTS[place.id];
      if (slot) {
        taken[slot.x + "," + slot.y] = true;
        taken[(slot.x + 1) + "," + slot.y] = true;
        taken[slot.x + "," + (slot.y + 1)] = true;
        taken[(slot.x + 1) + "," + (slot.y + 1)] = true;
      }
    });
    for (var gy = 0; gy <= 8; gy += 1) {
      for (var gx = 0; gx <= 8; gx += 1) {
        if (taken[gx + "," + gy]) continue;
        var roll = seeded(gx * 17.3 + gy * 29.1);
        if (roll > 0.22) {
          var p = slotPos({ x: gx, y: gy });
          var kind = "tree";
          if (roll > 0.95) kind = "well";
          else if (roll > 0.88) kind = "stone";
          else if (roll > 0.76) kind = "bush";
          else if (roll > 0.70) kind = "fence";
          /** 村子四边多放树：有边，才像一个"村子"，而不是一片散落的房子。 */
          if (gx <= 1 || gy <= 1 || gx >= 7 || gy >= 7) kind = "tree";
          var jitterX = (seeded(gx * 3.1 + gy) - 0.5) * 18;
          var jitterY = (seeded(gx + gy * 5.3) - 0.5) * 10;
          if (kind === "tree") {
            g.appendChild(drawTree(p.sx + 370 + jitterX, p.sy + 150 + jitterY, 1.1 + seeded(gx * 7 + gy) * 0.9, gx % 2));
          } else {
            g.appendChild(drawProp(kind, p.sx + 370 + jitterX, p.sy + 150 + jitterY));
          }
        }
      }
    }
    return g;
  }

  /**
   * 一个地方在这张地图上的格子。
   *
   * room 是"她在家"这个抽象位置——要落到她自己的那间屋上，
   * 否则从家里出发的人画不出来（她没有一条叫 room 的格子）。
   */
  function slotOfPlace(id, who) {
    if (SLOTS[id]) return SLOTS[id];
    if (id === "room") {
      for (var key in HOME_OWNER) {
        if (HOME_OWNER[key] === who && SLOTS[key]) return SLOTS[key];
      }
      return null;
    }
    return null;
  }

  /**
   * **每间房到主街的那一小段路。**
   *
   * 2026-12-14 00:34 老板："继续。"（接着上一条：路网，让"在路上"沿路走）
   *
   * 力度说明：**只做主干道 + 每间房一条支路**，不做全连通路网。
   * 这个场景要的是"她走的那条线说得通"，不是"村子有完整的交通系统"。
   */
  function laneOf(slot) {
    var door = slotPos(slot);
    var foot = iso(slot.x * SCALE, 4.25 * SCALE);
    var offX = 370, offY = 150;
    var path = [{ x: door.sx + offX, y: door.sy + offY + HH + 4 }];
    /**
     * **远排的房子走"巷子"，不走别人家的屋顶。**
     *
     * 北排（y<=2）的房子直接竖着接街，会从 y=3 那排公共房的屋顶里穿过去——
     * 而同 x 的位置上正好都有房（茶楼在 1、菜市在 2、书铺在 3…）。
     *
     * 所以远排走缝：**x+0.5**（两间房之间的空地），先到 y=2，再到街上。
     * 南排同理，用 x-0.5。临街的两排（y=3/5）本来就在街边，一步就到。
     */
    if (slot.y <= 2) {
      var laneX = slot.x + 0.5;
      var hip = iso(laneX * SCALE, 2 * SCALE);
      path.push({ x: hip.sx + offX, y: hip.sy + offY });
    } else if (slot.y >= 6) {
      var laneX2 = slot.x - 0.5;
      var hip2 = iso(laneX2 * SCALE, 6 * SCALE);
      path.push({ x: hip2.sx + offX, y: hip2.sy + offY });
    }
    path.push({ x: foot.sx + offX, y: foot.sy + offY });
    return { door: path[0], foot: path[path.length - 1], path: path };
  }

  function drawLanes() {
    var g = sEl("g", { "pointer-events": "none" });
    places.forEach(function (place) {
      var slot = SLOTS[place.id];
      if (!slot) return;
      /**
       * **只给临街两排画支路。**
       *
       * 远处那几间（邮局、当铺、楼道）走的是"缝"——画出来就是一堆斜线穿过草地，
       * 看着比不画还乱。**看不出来就不画**，行走照样走那条线。
       */
      if (slot.y !== 3 && slot.y !== 5) return;
      var lane = laneOf(slot);
      var d = "M" + lane.path.map(function (pt) {
        return pt.x.toFixed(1) + "," + pt.y.toFixed(1);
      }).join(" L");
      g.appendChild(sEl("path", {
        d: d, stroke: "#d9c9a6", "stroke-width": 5, "stroke-linecap": "round",
        fill: "none", opacity: "0.38",
      }));
    });
    return g;
  }

  /** 折线上走过 t（0..1）之后落在哪——按**真实路径长度**分，不按段数分。 */
  function pointOnPath(points, t) {
    var total = 0;
    var i;
    for (i = 1; i < points.length; i += 1) {
      total += Math.hypot(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y);
    }
    if (total <= 0) return points[0];
    var want = total * t;
    var walked = 0;
    for (i = 1; i < points.length; i += 1) {
      var len = Math.hypot(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y);
      if (walked + len >= want) {
        var k = len === 0 ? 0 : (want - walked) / len;
        return {
          x: points[i - 1].x + (points[i].x - points[i - 1].x) * k,
          y: points[i - 1].y + (points[i].y - points[i - 1].y) * k,
        };
      }
      walked += len;
    }
    return points[points.length - 1];
  }

  /** 一个走路的人：影子、身子、头、名字。 */
  function drawWalker(item, now) {
    var a = slotOfPlace(item.from, item.who);
    var b = slotOfPlace(item.to, item.who);
    if (a === null || b === null) return null;
    var span = Math.max(1, item.arriveAt - item.startedAt);
    var t = (now - item.startedAt) / span;
    if (t < 0) t = 0;
    if (t > 1) t = 1;
    /**
     * **沿路走，不穿墙。**
     *
     * 上一版是两点之间的直线，会从别人家屋顶上穿过去——看着就很假。
     * 现在走这条折线：自己门口 → 自己的街口 → 目的地的街口 → 目的地门口。
     * 这不是寻路算法，是**一条村街上人走路的样子**。
     */
    var laneA = laneOf(a);
    var laneB = laneOf(b);
    /** 出门的整条线：从 A 门口一路走到街，再沿街走到 B 的街口，最后进 B 的门。 */
    var path = laneA.path.concat(laneB.path.slice(0, -1).reverse());
    var at = pointOnPath(path, t);
    var x = at.x;
    var y = at.y;

    var g = sEl("g", { class: "walker", transform: "translate(" + x.toFixed(1) + "," + y.toFixed(1) + ")" });
    g.appendChild(sEl("ellipse", { cx: 0, cy: 1, rx: 6, ry: 2.6, fill: "#5c6b45", opacity: "0.3" }));
    /** 身子用一个窄梯形，头一个小圆——远看就是"有人在路上走"。 */
    g.appendChild(sEl("path", { d: "M-3.2,0 L-2.2,-9 L2.2,-9 L3.2,0 Z", fill: "#7c6aa8" }));
    g.appendChild(sEl("circle", { cx: 0, cy: -12, r: 3.1, fill: "#f0d9c4", stroke: "#8a6a45", "stroke-width": "0.5" }));
    /** 背上那件东西：看得出他是去干活，还是空着手。 */
    g.appendChild(sEl("rect", { x: 1.6, y: -8, width: 3.4, height: 4.6, rx: 1, fill: "#c9a227", opacity: "0.9" }));

    /**
     * **路上的人要标出"往哪去"**——不然只是一个点在动。
     * 老板要观察的是"社会活动"：她去井台打水，这件事在地图上就写着。
     */
    var toName = '';
    for (var pi = 0; pi < places.length; pi += 1) {
      if (places[pi].id === item.to) { toName = places[pi].name || item.to; break; }
    }
    var label = sEl("text", {
      x: 0, y: 10, "text-anchor": "middle", "font-size": "8px",
      fill: "#4a3f2f", "paint-order": "stroke", stroke: "#f7f1e4", "stroke-width": "2.2px",
    });
    label.textContent = toName === '' ? item.who : item.who + '→' + toName;
    g.appendChild(label);
    return g;
  }

  /** 原野边缘的雾：让村子像是"长在一块地上"，不是浮在纸面上。 */
  function drawHaze() {
    var g = sEl("g", { "pointer-events": "none" });
    g.appendChild(sEl("rect", {
      x: -40, y: 30, width: 820, height: 520,
      fill: "url(#haze)",
    }));
    return g;
  }

  /** 街：一条斜带，从左上到右下 */
  function drawRoad() {
    var a = iso(0, 4), b = iso(7, 4);
    var line = document.createElementNS("http://www.w3.org/2000/svg", "line");
    line.setAttribute("x1", a.sx + 400 - 60);
    line.setAttribute("y1", a.sy + 120);
    line.setAttribute("x2", b.sx + 400 + 60);
    line.setAttribute("y2", b.sy + 120);
    line.setAttribute("stroke", "var(--road)");
    line.setAttribute("stroke-width", "30");
    line.setAttribute("stroke-linecap", "round");
    line.setAttribute("opacity", "0.5");
    return line;
  }

  /** 把整张图重画一遍。18 间房，不算重活。 */
  /** 草地渐变与暗角：只定义一次，渲染时挂上去。 */
  function drawDefs() {
    var defs = sEl("defs");
    var grass = sEl("linearGradient", { id: "grass", x1: "0", y1: "0", x2: "0", y2: "1" });
    grass.appendChild(sEl("stop", { offset: "0%", "stop-color": "#c3d6a4" }));
    grass.appendChild(sEl("stop", { offset: "55%", "stop-color": "#b6cb96" }));
    grass.appendChild(sEl("stop", { offset: "100%", "stop-color": "#a3bb84" }));
    defs.appendChild(grass);
    /** 边缘雾：中间透、四周压暗，把视线收到村子里。 */
    var haze = sEl("radialGradient", { id: "haze", cx: "50%", cy: "46%", r: "62%" });
    haze.appendChild(sEl("stop", { offset: "55%", "stop-color": "#ffffff", "stop-opacity": "0" }));
    haze.appendChild(sEl("stop", { offset: "100%", "stop-color": "#f4eddd", "stop-opacity": "0.85" }));
    defs.appendChild(haze);
    return defs;
  }

  function render() {
    while (map.firstChild) map.removeChild(map.firstChild);
    map.appendChild(drawDefs());
    /** 顺序即层次：地 → 路 → 散景（树、篱笆）→ 房子。房子压在上面，门才不会被树挡住。 */
    map.appendChild(drawGround());
    map.appendChild(drawMainRoad());
    map.appendChild(drawLanes());
    map.appendChild(drawScenery());

    var used = {};
    var extra = 0;
    /**
     * **把镜头套在村子上**（2026-11-29）。
     *
     * 坐标是"格子 → 屏幕 px"，八格村子实际只落在 x≈148–652 / y≈138–372。
     * SVG 不设 viewBox 时按 1 单位 = 1px 铺满全屏，于是村子缩在左上角、
     * 右边一大片空白——老板看到的"空图片"就是它。
     *
     * 这里给一个刚好包住村子的取景框；preserveAspectRatio 用默认的
     * xMidYMid meet：画面居中，按短边适配，整屏都是村子。
     */
    map.setAttribute("viewBox", "-40 30 820 520");
    map.setAttribute("preserveAspectRatio", "xMidYMid meet");
    places.forEach(function (place) {
      var slot = SLOTS[place.id];
      if (!slot) {
        slot = FALLBACK[extra % FALLBACK.length];
        extra += 1;
      }
      used[place.id] = true;
      map.appendChild(drawHouse(place, slot));
    });

    /**
     * **走在路上的人。**
     *
     * 画在房子之后、雾之前：他们会从房子之间穿过，被雾稍微压一下边——
     * 这是"在村里走"，不是"浮在地图上"。
     */
    var nowMs = Date.now();
    traveling.forEach(function (item) {
      var walker = drawWalker(item, nowMs);
      if (walker !== null) map.appendChild(walker);
    });
    map.appendChild(drawHaze());
    var occupied = places.filter(function (p) { return (p.here || []).length > 0; }).length;
    sub.textContent = places.length + " 间房 · " + occupied + " 处有人";
  }

  /* ── 面板 ── */
  var current = null;

  function openPanel(place) {
    current = place;
    document.getElementById("p-name").textContent = place.name || place.id;
    document.getElementById("p-kind").textContent =
      (place.public ? "公共场所" : "私宅") + (place.keeper ? " · " + place.keeper : "");

    var layoutBlock = document.getElementById("p-layout-block");
    if (place.note) {
      layoutBlock.hidden = false;
      document.getElementById("p-layout").textContent = place.note;
    } else {
      layoutBlock.hidden = true;
    }

    var hereBox = document.getElementById("p-here");
    while (hereBox.firstChild) hereBox.removeChild(hereBox.firstChild);
    var here = place.here || [];
    if (here.length === 0) {
      var p = document.createElement("p");
      p.className = "empty";
      p.textContent = "此刻没人在。";
      hereBox.appendChild(p);
    } else {
      here.forEach(function (row) {
        var box = document.createElement("div");
        box.className = "who-row";
        var dot = document.createElement("span"); dot.className = "dot";
        var nm = document.createElement("span"); nm.className = "nm"; nm.textContent = row.who;
        var why = document.createElement("span"); why.className = "why"; why.textContent = row.why || "在这儿";
        box.appendChild(dot); box.appendChild(nm); box.appendChild(why);
        hereBox.appendChild(box);
      });
    }

    var rulesBlock = document.getElementById("p-rules-block");
    var rules = place.rules || [];
    if (rules.length > 0) {
      rulesBlock.hidden = false;
      document.getElementById("p-rules").textContent = rules.join("；");
    } else {
      rulesBlock.hidden = true;
    }

    panel.setAttribute("data-open", "true");
  }

  function closePanel() {
    panel.setAttribute("data-open", "false");
    current = null;
  }

  document.getElementById("close").addEventListener("click", closePanel);
  document.addEventListener("keydown", function (e) {
    if (e.key === "Escape") closePanel();
  });
  /**
   * **进这间屋**（2026-11-29）。
   *
   * 老板定的主链路：村子 → 点房子 → **进屋** → 才能说话。
   * 所以这里不是"跳回主界面"，是**在这一页里进屋**：
   * 调 /copilot/world/room/door 让世界知道"我到了"，
   * 然后把屏从村子换成屋子，底下才是输入框。
   *
   * 为什么要先 door 再说话：/room/say 靠 ownerPlace() 判断"老板此刻在哪儿"，
   * 没进屋它返回 409。**这不是接口限制，是这条设计本身**——
   * 你没走过去，就不在那儿，也就不该听见屋里的话。
   */
  var roomScreen = document.getElementById("room");
  var currentRoom = null;
  /**
   * 屋里能说话的**那一个人**（切脉按这个走）。
   *
   * 屋里有好几位时只认第一位：多人的来路混在一起，本来就分不清是谁的。
   * 没人在屋里就置空——按钮点了没东西看，比没有按钮更让人困惑。
   */
  var roomWho = "";
  var roomLog = [];
  /**
   * **这间屋里都有谁**（2026-12-17）：送礼物时要用。
   * 屋里只有一个人就送他；有几个人时先让老板点谁，**不默认第一个**。
   */
  var giftOthers = [];
  var giftTarget = null;
  var giftGoods = [];

  function enterRoom(place) {
    fetch("/copilot/world/room/door", {
      method: "POST",
      credentials: "same-origin",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ place: place.id, enter: true }),
    })
      .then(function (r) { return r.json(); })
      .then(function (body) {
        if (!body || body.ok !== true) return;
        currentRoom = place;
        roomLog = [];
        loadRoomScene(place);
        loadFigure(place);
        var epBtn = document.getElementById("room-episode");
        var epHref = EPISODES[place.id] || "";
        if (epHref !== "") {
          epBtn.setAttribute("data-href", epHref);
          epBtn.setAttribute("data-on", "true");
        } else {
          epBtn.removeAttribute("data-href");
          epBtn.setAttribute("data-on", "false");
        }
        /* 标题由 loadRoomScene 写（屋名 + 她此刻在做什么），这里不再覆盖。 */
        setRoomWho(place.here || [], place);
        roomScreen.setAttribute("data-open", "true");
        closePanel();
        closeSay();
        expandAll = false;
        document.getElementById("room-dialog").removeAttribute("data-expanded");
        renderLog();
      })
      .catch(function () { /* 进不去就不进，比假装进了强 */ });
  }

  function setRoomWho(here, place) {
    var box = document.getElementById("room-who");
    var others = here.filter(function (r) { return r.who !== "owner"; });
    roomWho = others.length === 0 ? "" : others[0].who;
    giftOthers = others.map(function (r) { return r.who; });
    giftTarget = null;
    /**
     * **屋里没人的时候，切脉要按得下去但不骗人。**
     *
     * 踩过（第一次接上）：他进黄蓉的屋，她人在井台，按钮照样亮着，
     * 点了没反应——比没有按钮更让人以为坏了。按"没人在"置灰并写清原因。
     */
    var pulseBtn = document.getElementById("room-pulse");
    if (pulseBtn !== null) {
      pulseBtn.disabled = roomWho === "";
      pulseBtn.title = roomWho === ""
        ? "屋里没别人，没得切"
        : "看" + roomWho + "这一轮内部走了哪几步";
    }
    /**
     * **喊她一声**（2026-12-18，§22 只传声不传身）：屋里有人倒着才露出来（here 里带 fallen 的）。
     * 没有倒着的人 -> 不显示（没按钮比一个按下去没用的按钮强）。
     */
    var fallenWho = others.filter(function (r) { return r.fallen === true; });
    var helpBtnNow = document.getElementById("room-help");
    if (helpBtnNow !== null) {
      helpBtnNow.style.display = fallenWho.length === 0 ? "none" : "inline-block";
      helpBtnNow.disabled = fallenWho.length === 0;
      helpBtnNow.title = fallenWho.length === 0
        ? ""
        : "喊" + fallenWho[0].who + "一声——他只出得了声，能不能起来看她自己";
    }
    if (others.length === 0) {
      /**
       * **空屋子也要说话**（2026-11-29）。
       *
       * 踩过：老板进妲己的屋，界面只写"屋里没别人"，他以为坏了。
       * 其实她好好的——在井台打水。**"没人"和"坏了"在界面上长得一样，那是界面的错。**
       *
       * 所以这里去所有地点里找这间屋的主人在哪，直接告出来：
       * 「妲己不在屋里——她在井台（去做打水）」。
       */
      var owner = HOME_OWNER[place.id];
      if (owner) {
        var found = null;
        places.forEach(function (p) {
          (p.here || []).forEach(function (r) { if (r.who === owner) found = p; });
        });
        box.textContent = found
          ? (owner + " 不在屋里——她在" + (found.name || found.id) + (found.here[0].doing ? "（" + found.here[0].doing + "）" : ""))
          : (owner + " 不在屋里，也没在任何一个地方。");
      } else {
        box.textContent = "屋里没别人";
      }
      return;
    }
    /**
     * **带上"她在做什么"**（2026-11-29）。
     *
     * 数据来自她自己的 trace（act_done 那条记录），不是我们猜的。
     * 这是"画面跟着她变"的第一格：先让这句话出现在屏幕上，
     * 再把这句话换成一个画面。
     */
    box.textContent = "在场：" + others.map(function (r) {
      return r.doing ? (r.who + " · " + r.doing) : r.who;
    }).join("、");
  }

  /**
   * 屋内那张图。
   *
   * 图从 /copilot/scene?place=<id> 来（服务端读 ~/.dsh/ui-copilot/scenes/<id>.png）。
   * 取不到就**留空**，不画一个假的屋子——假屋子比没图更难看。
   */
  /**
   * **她此刻在哪间屋**（2026-11-29）。
   *
   * 老板要的："她做饭就该在厨房，睡觉就该在床上"。这一层先从她自己的
   * doing（trace 里的真实动作）推房间——**不是随机挑一张图**。
   *
   * 推不出来就落到客厅：坐着是默认状态，也是这个家最像"在等人"的地方。
   */
  function roomOf(doing) {
    var d = doing || '';
    if (/做饭|煮|吃|喝|灶|锅/.test(d)) return 'kitchen';
    if (/睡|歇|躺|起夜/.test(d)) return 'bedroom';
    if (/洗澡|沐浴|擦身|泡/.test(d)) return 'bath';
    if (/解手|便|出恭/.test(d)) return 'toilet';
    if (/镜子|梳头|换衣|上妆/.test(d)) return 'bedroom';
    return 'living';
  }

  /** home-yangyuhuan → yangyuhuan（图文件名用这个） */
  function ownerKeyOf(placeId) {
    var at = placeId.indexOf('home-');
    return at === 0 ? placeId.slice(5) : '';
  }

  function loadRoomScene(place) {
    var img = document.getElementById("room-bg");
    /**
     * **data-ready 只在真要换图时摘**（2026-12-13 19:4x）。
     *
     * 原来一进门就无条件摘掉、等 onload 再挂回去。轮询也会走这里，
     * 于是"同一张图"也每次都先变透明——她只是还坐在那儿，画面不该抖。
     * 摘早了更糟：同图不重设就永远等不到 onload，那一屏会一直空着。
     */
    img.onload = function () { img.setAttribute("data-ready", "true"); };
    /**
     * **按她此刻在做什么选画面**（2026-11-30）。
     *
     * 老板要的："每次进房间的时候画面根据情形动态映射，睡觉就用睡觉图，做饭就用做饭图。"
     * doing 来自她自己的 trace（act_done），所以这是"她真在做的事"，不是我们猜的。
     * 取不到剧照（404）就退回她的整屋图，不留白屏。
     */
    var here = (place.here || []).filter(function (r) { return r.who !== 'owner'; })[0];
    var doing = here === undefined ? '' : (here.doing || '');
    /**
     * **人不在，就只给空屋子**（2026-12-13 19:2x）。
     *
     * 老板："如果人不在的时候就应该是空着的场景。"
     *
     * 踩过：stillFor('') 落到兜底那张——那是**她的侧脸**。
     * 于是她人在书铺，老板推门进她家，满屏是她的脸。
     * 上一轮修的 atHome 只管**提示词**，这一处是**画面**，两码事。
     *
     * 判据只有一个：**这间屋里有没有人**（place.here，服务端 presence）。
     *   有 → 才轮到"她在做什么"选剧照，且只有她家才有那套剧照；
     *   没有 → 直接给这间屋自己的空镜（scenes/<place.id>.png，全是无人场景）。
     * 宁可空着，也不拿一张"她还在"的图顶上——那是编造在场。
     */
    /**
     * **每间私宅用它自己的图**（2026-12-14 20:17 用户："现在所有人屋子里放的都是
     * lishishi 那一套图片，这不对——其他人也有自己的精美图片"）。
     *
     * 三档：
     * - **李师师家**：她那一套按 doing 选的整张剧照（ep-lishishi-* / ep-origin-*）——
     *   那 26 张都是她家拍出来的，只有她家能用；
     * - **杨玉环家**：她有自己五间（room-yangyuhuan-{living,kitchen,bedroom,bath,toilet}），
     *   按 doing 选一间；roomOf 和 ownerKeyOf 这两个函数早就在了，只是从来没人调；
     * - **其他人家**：就是这间屋自己的 home-<x>.png（背景），人在屋里时另叠她自己的
     *   抠图立绘（loadFigure，portraits/<名>-cut.png）——“空屋 + 她本人”。
     */
    var still = '';
    if (here !== undefined) {
      if (place.id === HER_HOME) {
        still = stillFor(doing);
      } else if (ownerKeyOf(place.id) === 'yangyuhuan') {
        still = 'room-yangyuhuan-' + roomOf(doing);
      }
    }
    img.onerror = function () {
      if (img.getAttribute('data-fallback') !== '1') {
        img.setAttribute('data-fallback', '1');
        img.src = "/copilot/scene?place=" + encodeURIComponent(place.id);
        return;
      }
      img.removeAttribute("data-ready");
    };
    img.removeAttribute('data-fallback');
    /**
     * **同一张图不要重设**（2026-12-13 19:4x）。
     *
     * 轮询每 15 秒会把屋里这屏刷一次；data-ready 先摘掉再等 onload，
     * 于是同一张图也会闪一下。她只是"还在那儿坐着"，画面不该抖。
     * 只有真的换了图才重设；抬头的字照常更新。
     */
    var nextSrc = "/copilot/scene?place=" + encodeURIComponent(still !== '' ? still : place.id);
    if (img.getAttribute("src") !== nextSrc) {
      img.removeAttribute("data-ready");
      img.src = nextSrc;
    }
    /** 抬头写上她在做什么——画面是剧照，字要能对上。 */
    var title = document.getElementById("room-title");
    if (title !== null) {
      var base = place.name || place.id;
      var shortDoing = (doing.indexOf("分钟前") >= 0 ? doing.split("分钟前").pop() : doing).replace(/^正在/, "");
      title.textContent = doing === '' ? base : (base + " · " + shortDoing);
    }
  }

  /**
   * 屋里那个人。
   *
   * 定妆图走 /copilot/portrait?name=...；没有图就不显示——不拿占位图凑数。
   * 取"屋里在场的人"：先看 here，再看这间屋的主人。
   * 换屋子要换人，所以每次进屋都重设，不沿用上一间的。
   */
  function loadFigure(place) {
    /**
     * **空屋 + 她本人**（2026-12-14 20:17 接回来）。
     *
     * 2026-11-30 把它关掉，是因为李师师那一套"人在屋里"的整张剧照已经够用，
     * 再叠一层抠图就是同一个人出现两次。
     * 但其他人没有自己的整屋剧照——只有各自的 home-<x>.png（空屋）和
     * portraits/<名>-cut.png（抠图）。所以：**不是李师师家、且她在屋里**，
     * 就用空屋做底、把她的抠图叠在右边——这层本来就是为了这一刻留的。
     * 她在外面 → 不叠（屋里没人就是没人）。
     */
    var fig = document.getElementById("room-figure");
    /**
     * **同一张图不要把 data-ready 摘掉**（2026-12-14 20:49 用户："图片又不对了，
     * 进去之后没有相应的图片，有时候是空场景图片"）。
     *
     * 踩过的形状：每 15 秒轮询一次，here 里的 doing 文本（"27 分钟前舀水喝"）
     * 一变就重调 loadFigure。原来开头无条件 removeAttribute("data-ready")，
     * 而同一个 src 不会再触发 onload——于是图一直在、**透明度卡在 0**，
     * 人就这么消失了（屋子只剩空场景）。
     * 现在跟 loadRoomScene 同一个规矩：**只有真的换图才摘 data-ready**。
     */
    var here = (place.here || []).filter(function (r) { return r.who !== 'owner'; })[0];
    if (here === undefined || place.id === HER_HOME) {
      fig.removeAttribute("data-ready");
      fig.setAttribute("data-on", "false");
      fig.removeAttribute("src");
      return;
    }
    var who = here.who || HOME_OWNER[place.id] || '';
    if (who === '') {
      fig.removeAttribute("data-ready");
      fig.setAttribute("data-on", "false");
      fig.removeAttribute("src");
      return;
    }
    var url = "/copilot/portrait?name=" + encodeURIComponent(who + "-cut");
    fig.onload = function () { fig.setAttribute("data-ready", "true"); };
    fig.onerror = function () {
      /** 没这张抠图就不显示——**不拿别人的图顶替**。 */
      fig.removeAttribute("data-ready");
      fig.setAttribute("data-on", "false");
      fig.removeAttribute("src");
    };
    fig.setAttribute("data-on", "true");
    if (fig.getAttribute("src") !== url) {
      fig.removeAttribute("data-ready");
      fig.src = url;
    }
  }

  /**
   * 剧本式：一行一句，人不带气泡框。老板的话靠右。
   *
   * **默认只给最近几条**（2026-11-29 改）。
   *
   * 踩过：原来把整段历史全渲染出来，聊五六句对话框就撑到半屏，
   * 屋子被盖掉一半。老板说得很准：「对话没必要把所有历史都展现给我」。
   *
   * 现在：窗口里只放最近 RECENT 条；更早的折起来，底部一行"还有 N 句"。
   * 为什么不是干脆只显示一句：一两句的上下文还是要看的
   * （她上一句说了什么，决定我这一句怎么接）。再多就该收。
   */
  var RECENT = 1;
  var expandAll = false;

  function renderLog() {
    var box = document.getElementById("room-log");
    var nameEl = document.getElementById("room-name");
    var moreBtn = document.getElementById("room-more");
    while (box.firstChild) box.removeChild(box.firstChild);

    var all = roomLog.filter(function (row) { return row.kind !== "in" && row.kind !== "out"; });
    var hidden = Math.max(0, all.length - RECENT);
    var shown = expandAll ? all : all.slice(-RECENT);

    /** 名字取**最后一句不是自己说的**那个人——对话框抬头显示谁在说话。 */
    var lastOther = null;
    for (var i = all.length - 1; i >= 0; i--) {
      if (all[i].who !== "owner" && all[i].who !== "system") { lastOther = all[i].who; break; }
    }
    if (lastOther === null) nameEl.setAttribute("data-empty", "true");
    else { nameEl.removeAttribute("data-empty"); nameEl.textContent = lastOther; }

    /** "还有 N 句"：只有藏着的时候才出现；展开之后变成"收起"。 */
    if (hidden === 0 && !expandAll) {
      moreBtn.hidden = true;
    } else {
      moreBtn.hidden = false;
      moreBtn.textContent = expandAll ? "收起" : ("还有 " + hidden + " 句");
    }

    shown.forEach(function (row) {
      var wrap = document.createElement("div");
      wrap.className = "line";
      var mine = row.who === "owner";
      var sys = row.who === "system";
      if (mine) wrap.setAttribute("data-mine", "true");
      if (sys) wrap.setAttribute("data-sys", "true");
      if (!mine && !sys) {
        var who = document.createElement("div");
        who.className = "who";
        who.textContent = row.who;
        wrap.appendChild(who);
      }
      var txt = document.createElement("div");
      txt.className = "txt";
      txt.textContent = row.text;
      wrap.appendChild(txt);
      box.appendChild(wrap);
    });
    /**
     * **只看当前这一条时，从它的头看起**（2026-12-14 20:29）。
     *
     * 原来一律 scrollTop = scrollHeight：框矮（只看当前一句）、话又长，
     * 于是"sroll to bottom"把这一句的开头滚出去了——她回三百字，你只看见尾巴。
     * 展开看旧话时才该滚到底（最新的在下面）；只看当前这一句，就该从头看。
     */
    box.scrollTop = expandAll ? box.scrollHeight : 0;
  }

  /** 说话框：默认收着，点一下升起，并把对话框往上顶一点留地方。 */
  function openSay() {
    var form = document.getElementById("room-form");
    form.setAttribute("data-open", "true");
    document.getElementById("room-say").style.display = "none";
    document.getElementById("room-input").focus();
  }
  function closeSay() {
    document.getElementById("room-form").removeAttribute("data-open");
    document.getElementById("room-say").style.display = "";
  }
  document.getElementById("room-say").addEventListener("click", openSay);

  /** 展开／收起历史：只在人想看的时候才让对话框长高。 */
  document.getElementById("room-more").addEventListener("click", function () {
    expandAll = !expandAll;
    document.getElementById("room-dialog").setAttribute("data-expanded", expandAll ? "true" : "false");
    renderLog();
  });

  /**
   * **进这间屋 / 出屋**（2026-11-29 补回）。
   *
   * 上一版重做屋内 UI 时，我把这两个绑定连同一段旧代码一起替换掉了——
   * 结果 HTML 里按钮还在，**监听没了**：点"进这间屋"一动不动。
   * 教训：改一段 UI 时，先把"这段里有几个事件绑定"数一遍，
   * 别整段替换完就走。
   */
  document.getElementById("p-enter").addEventListener("click", function () {
    if (current === null) return;
    enterRoom(current);
  });

  document.getElementById("room-episode").addEventListener("click", function () {
    var href = this.getAttribute("data-href");
    if (href) window.location.href = href;
  });

  document.getElementById("room-back").addEventListener("click", function () {
    if (currentRoom !== null) {
      fetch("/copilot/world/room/door", {
        method: "POST",
        credentials: "same-origin",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ place: currentRoom.id, enter: false }),
      }).catch(function () { /* 出不去也先关屏，别把人卡在屋里 */ });
    }
    roomScreen.setAttribute("data-open", "false");
    currentRoom = null;
  });

  /**
   * **让她在屋里也出声。**
   *
   * 2026-12-13 23:0x 老板："为什么屋子里的对话，把语音…这些原本都有的通道弄没了。"
   *
   * 查了：语音接口 /copilot/expert/voice 一直有、引擎一直配着（edge-tts / deepseek），
   * 但**只有私聊页（ExpertChat）接过它**——而陪伴型早就不走私聊了（那条路 409）。
   * 于是"她说话"，在屋里一直是纯文字。
   *
   * 这里不新造：同一个接口、同一种 SSE（meta / audio / pause / done），
   * 只是把这套接进屋子里这一屏。
   */
  /**
   * **localStorage 可能抛错**（隐私模式、第三方 cookie 被拦），
   * 一抛整个内联脚本就停，页面会白屏——这是我今天栽过的形状。
   * 所以读它要包起来，失败就当"关着"。
   */
  var voiceOn = false;
  try {
    voiceOn = window.localStorage.getItem("ui-copilot.room-voice") === "1";
  } catch (e) { voiceOn = false; }
  var voiceCtx = null;
  var voiceSources = [];
  function audioCtx() {
    if (voiceCtx === null) {
      var AC = window.AudioContext || window.webkitAudioContext;
      if (AC) voiceCtx = new AC();
    }
    /**
     * **在手势里解锁，别等 fetch 回来**（同 ExpertChat/EntityChat 2026-12-15 的修法）。
     * Chrome 会在用户手势之外把新建的 AudioContext 置成 suspended——
     * 那时 source.start() 排上了也听不见。所以调用方要在点击/提交时先调一次这里。
     */
    if (voiceCtx !== null && voiceCtx.state === "suspended") {
      try { voiceCtx.resume(); } catch (e) { /* 解锁失败就静默 */ }
    }
    return voiceCtx;
  }
  function stopVoice() {
    for (var i = 0; i < voiceSources.length; i += 1) {
      try { voiceSources[i].stop(); } catch (e) { /* 已经停了 */ }
    }
    voiceSources = [];
  }
  function playPcm(base64, rate, playAtRef) {
    var ctx = audioCtx();
    if (ctx === null) return playAtRef.value;
    var binary = atob(base64);
    var count = binary.length >> 1;
    if (count === 0) return playAtRef.value;
    var audio = ctx.createBuffer(1, count, rate);
    var channel = audio.getChannelData(0);
    for (var index = 0; index < count; index += 1) {
      var low = binary.charCodeAt(index * 2);
      var high = binary.charCodeAt(index * 2 + 1);
      var value = (high << 8) | low;
      if (value >= 0x8000) value -= 0x10000;
      channel[index] = value / 32768;
    }
    var source = ctx.createBufferSource();
    source.buffer = audio;
    source.connect(ctx.destination);
    /** 从"现在或上一帧结束"开始，留 50ms 余量——中间不留缝、也不重叠。 */
    var startAt = Math.max(ctx.currentTime + 0.05, playAtRef.value);
    source.start(startAt);
    voiceSources.push(source);
    return startAt + audio.duration;
  }
  function speakRoom(text, who) {
    /**
     * 2026-12-15 21:12 修：她出门打水（人不在这间屋，present 空 → roomWho 空）仍然回了话，
     * 但 voiceOn/roomWho 判空直接 return → 没声音。回话的人以回话记录里的 who 为准；
     * 只有连回话人都没有（空 text）才不出声。
     */
    var speaker = (who !== undefined && who !== null && who !== "" && who !== "owner") ? who : roomWho;
    if (!voiceOn || !text || speaker === "") return;
    stopVoice();
    fetch("/copilot/expert/voice", {
      method: "POST",
      credentials: "same-origin",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ expert: speaker, text: text }),
    })
      .then(function (response) {
        if (!response.ok || response.body === null) return;
        var reader = response.body.getReader();
        var decoder = new TextDecoder();
        var buffer = "";
        var playAtRef = { value: 0 };
        var step = function () {
          reader.read().then(function (chunk) {
            if (chunk.done) return;
            buffer += decoder.decode(chunk.value, { stream: true });
            var cut = buffer.indexOf("\\n\\n");
            while (cut >= 0) {
              var block = buffer.slice(0, cut);
              buffer = buffer.slice(cut + 2);
              cut = buffer.indexOf("\\n\\n");
              var event = null;
              var data = null;
              var rows = block.split("\\n");
              for (var i = 0; i < rows.length; i += 1) {
                if (rows[i].indexOf("event: ") === 0) event = rows[i].slice(7);
                if (rows[i].indexOf("data: ") === 0) data = rows[i].slice(6);
              }
              if (event === "pause" && data !== null) {
                /** 停顿是服务端给的：把时间表往后推，推进去的那段是真静音。 */
                var ms = 0;
                try { ms = JSON.parse(data).ms || 0; } catch (e) { ms = 0; }
                var ctx = audioCtx();
                if (ctx !== null && ms > 0) {
                  playAtRef.value = Math.max(playAtRef.value, ctx.currentTime) + ms / 1000;
                }
                continue;
              }
              if (event !== "audio" || data === null) continue;
              var payload = null;
              try { payload = JSON.parse(data); } catch (e) { payload = null; }
              if (payload === null) continue;
              if (payload.format === "pcm") {
                playAtRef.value = playPcm(payload.audio, payload.sampleRate || 24000, playAtRef);
                continue;
              }
              var bytes = Uint8Array.from(atob(payload.audio), function (ch) { return ch.charCodeAt(0); });
              var url = URL.createObjectURL(new Blob([bytes], { type: "audio/mpeg" }));
              var audio = new Audio(url);
              audio.onended = function () { URL.revokeObjectURL(url); };
              audio.play().catch(function () { URL.revokeObjectURL(url); });
            }
            step();
          }).catch(function () { /* 声音失败不影响这一轮 */ });
        };
        step();
      })
      .catch(function () { /* 没出声就算了，话已经说出来了 */ });
  }

  (function wireVoice() {
    var btn = document.getElementById("room-voice");
    if (btn === null) return;
    var paint = function () {
      btn.setAttribute("data-on", voiceOn ? "true" : "false");
      btn.textContent = voiceOn ? "出声：开" : "出声";
    };
    paint();
    btn.addEventListener("click", function () {
      /** 这一下就是用户手势：打开语音时顺手把 AudioContext 建好、解锁。 */
      if (!voiceOn) audioCtx();
      voiceOn = !voiceOn;
      try { window.localStorage.setItem("ui-copilot.room-voice", voiceOn ? "1" : "0"); } catch (e) { /* 存不下就算了 */ }
      if (!voiceOn) stopVoice();
      paint();
    });
  })();

  /* ── 送她一样东西（2026-12-17 红队派活，老板 17:04 定） ──
   *
   * 老板用的隐缠序世界没有礼物入口：老专家页（ExpertChat）有，新界面没接上。
   * 这里只照两条现成的后端路走：GET /copilot/expert/goods 拿清单，
   * POST /copilot/expert/gift 送人（body 只有 expertId 和 goods 两个键）。
   * 送成的回话原样上屏（服务端 result.line），失败也是原话，不自己编。
   */
  function giftSay(text) {
    var box = document.getElementById("room-gift-line");
    if (box === null) return;
    box.hidden = text === "";
    box.textContent = text;
    if (text !== "") {
      window.setTimeout(function () {
        if (box.textContent === text) { box.hidden = true; box.textContent = ""; }
      }, 8000);
    }
  }

  function paintGift() {
    var box = document.getElementById("room-gift-list");
    if (box === null) return;
    box.innerHTML = "";
    if (giftOthers.length === 0) {
      var none = document.createElement("div");
      none.className = "gift-title";
      none.textContent = "屋里没别人，没得送。";
      box.appendChild(none);
      box.hidden = false;
      return;
    }
    if (giftTarget === null) {
      var ask = document.createElement("div");
      ask.className = "gift-title";
      ask.textContent = "送给谁？";
      box.appendChild(ask);
      giftOthers.forEach(function (who) {
        var pick = document.createElement("button");
        pick.type = "button";
        pick.textContent = "送给 " + who;
        pick.addEventListener("click", function () { giftTarget = who; paintGift(); });
        box.appendChild(pick);
      });
      box.hidden = false;
      return;
    }
    var head = document.createElement("div");
    head.className = "gift-title";
    head.textContent = "送给 " + giftTarget + "（这世上有的）";
    box.appendChild(head);
    if (giftGoods.length === 0) {
      var empty = document.createElement("div");
      empty.className = "gift-title";
      empty.textContent = "这世上没有可送的东西。";
      box.appendChild(empty);
    }
    giftGoods.forEach(function (item) {
      var btn = document.createElement("button");
      btn.type = "button";
      btn.textContent = item.name;
      var price = document.createElement("small");
      price.textContent = String(item.price) + " 文";
      btn.appendChild(price);
      if (typeof item.line === "string") btn.title = item.line;
      btn.addEventListener("click", function () { sendRoomGift(item.id); });
      box.appendChild(btn);
    });
    box.hidden = false;
  }

  function sendRoomGift(goodsId) {
    if (giftTarget === null || !goodsId) return;
    fetch("/copilot/expert/gift", {
      method: "POST",
      credentials: "same-origin",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ expertId: giftTarget, goods: goodsId }),
    })
      .then(function (r) { return r.json(); })
      .then(function (answer) {
        var line = answer && typeof answer.line === "string" && answer.line !== ""
          ? answer.line
          : (answer && typeof answer.error === "string" && answer.error !== "" ? answer.error : "没送成。");
        giftSay(line);
        var box = document.getElementById("room-gift-list");
        if (box !== null) box.hidden = true;
        giftTarget = null;
      })
      .catch(function () { giftSay("没送成。"); });
  }

  var giftBtn = document.getElementById("room-gift");
  if (giftBtn !== null) {
    giftBtn.addEventListener("click", function () {
      var box = document.getElementById("room-gift-list");
      if (box === null) return;
      if (!box.hidden) { box.hidden = true; giftTarget = null; return; }
      /** 屋里只有一个人 → 直接送他；有几个人 → 先让老板点谁。 */
      giftTarget = giftOthers.length === 1 ? giftOthers[0] : null;
      fetch("/copilot/expert/goods", { credentials: "same-origin" })
        .then(function (r) { return r.json(); })
        .then(function (answer) {
          giftGoods = answer && Array.isArray(answer.goods) ? answer.goods : [];
          paintGift();
        })
        .catch(function () { giftGoods = []; paintGift(); });
    });
  }

  /* ── 喊她一声（2026-12-18，§22 只传声不传身）：屋里有人倒着时，他只能出声 ──
   *
   * 走 POST /copilot/world/room/help：服务端只给她写一条 trace(heard)，
   * 不改 fall、不扣水、不喂饭；
   * 回话（服务端 line 原话，失败也原话）落在 #room-gift-line 那一行，8 秒后自收。
   */
  var helpBtnEl = document.getElementById("room-help");
  if (helpBtnEl !== null) {
    helpBtnEl.addEventListener("click", function () {
      if (currentRoom === null) return;
      helpBtnEl.disabled = true;
      fetch("/copilot/world/room/help", {
        method: "POST",
        credentials: "same-origin",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ place: currentRoom.id }),
      })
        .then(function (r) { return r.json(); })
        .then(function (answer) {
          var line = answer && typeof answer.line === "string" && answer.line !== ""
            ? answer.line
            : (answer && typeof answer.error === "string" && answer.error !== "" ? answer.error : "没喊出声。");
          giftSay(line);
          helpBtnEl.disabled = false;
          pull();
        })
        .catch(function () { giftSay("没喊出声。"); helpBtnEl.disabled = false; });
    });
  }

  document.getElementById("room-form").addEventListener("submit", function (e) {
    e.preventDefault();
    /** 发送这一下也是用户手势：先解锁音频，等助手回话时才有权出声。 */
    if (voiceOn) audioCtx();
    /**
     * **切脉**：屋里这个人的这一轮。
     *
     * 开浮窗而不是切页：老板正站在她屋里，不能把他从屋里拽出去。
     * 窗口名固定（pulse-<名字>），重复点只聚焦回那一扇。
     */
    var pulseBtn = document.getElementById("room-pulse");
    if (pulseBtn !== null) {
      pulseBtn.addEventListener("click", function () {
        if (roomWho === "") return;
        window.open(
          "/copilot/pulse/page?entity=" + encodeURIComponent(roomWho),
          "pulse-" + roomWho,
          "width=620,height=800,menubar=no,toolbar=no,location=no,status=no"
        );
      });
    }

    var input = document.getElementById("room-input");
    var text = input.value.trim();
    if (text === "" || currentRoom === null) return;
    input.value = "";
    /* 先上屏：自己说的话立刻看见，不等服务端 */
    roomLog.push({ who: "owner", text: text, kind: "say" });
    renderLog();
    var btn = document.getElementById("room-send");
    btn.disabled = true;
    var askedAt = Date.now();
    fetch("/copilot/world/room/say", {
      method: "POST",
      credentials: "same-origin",
      headers: { "content-type": "application/json" },
      /** **带上这间屋**：屏幕开着哪间，话就落在哪间（别被别的客户端改了 owner 的位置）。 */
      body: JSON.stringify({ text: text, place: currentRoom === null ? "" : currentRoom.id }),
    })
      .then(function (r) { return r.json(); })
      .then(function (body) {
        if (!body || body.ok !== true) return;
        /* 服务端回的是**完整**的房间记录，直接换掉本地那份，避免重复 */
        if (Array.isArray(body.log)) roomLog = body.log;
        if (Array.isArray(body.present)) {
          var fallenList = Array.isArray(body.fallen) ? body.fallen : [];
          setRoomWho(body.present.map(function (who) {
            return fallenList.indexOf(who) >= 0 ? { who: who, fallen: true } : { who: who };
          }), currentRoom);
        }
        renderLog();
        /**
         * **她这一轮说的那句，放出来。**
         *
         * 只找"我发问之后"她说的：body.log 是整份现场，直接取最后一条会把
         * 上一轮的老话再念一遍。askedAt 是这次提交的时刻，用它划线。
         */
        var said = null;
        for (var i = roomLog.length - 1; i >= 0; i -= 1) {
          var row = roomLog[i];
          if (row.who === "owner" || row.who === "system") continue;
          if (row.kind !== "say") continue;
          if (typeof row.at === "number" && row.at >= askedAt - 1000) said = row;
          break;
        }
        if (said !== null) speakRoom(said.text, said.who);
      })
      .catch(function () {
        roomLog.push({ who: "system", text: "话没送到。", kind: "sys" });
        renderLog();
      })
      .then(function () { btn.disabled = false; input.focus(); });
  });

  /**
   * 在路上的话：谁写给谁、还有几分钟到。
   *
   * 只报路上那些——到手之后它会出现在收信人的提示词里，不在这一栏重复。
   */
  function renderPost(list) {
    var el = document.getElementById("post");
    if (el === null) return;
    var rows = Array.isArray(list) ? list : [];
    if (rows.length === 0) { el.hidden = true; el.textContent = ""; return; }
    var parts = [];
    for (var i = 0; i < rows.length; i += 1) {
      var it = rows[i];
      var left = Math.max(1, Math.round((it.deliverAt - Date.now()) / 60000));
      parts.push(it.from + " → " + it.to + "（还有 " + left + " 分钟）");
    }
    el.hidden = false;
    el.textContent = "在路上的话：" + parts.join("　·　");
  }

  /* ── 轮询：谁在哪儿会变 ── */
  function pull() {
    fetch("/copilot/world/places", { credentials: "same-origin" })
      .then(function (r) { return r.json(); })
      .then(function (body) {
        if (body && body.ok === true && Array.isArray(body.places)) {
          places = body.places;
          traveling = Array.isArray(body.traveling) ? body.traveling : [];
          renderPost(body.post);
          render();
          /**
           * **屋里那一屏也要跟着变**（2026-12-13 19:4x）。
           *
           * 老板坐在她屋里，她从书铺回来了——村子上的房子亮起来了，
           * 屋里却还停在"空屋子"，直到他出屋再进。反过来一样：
           * 他一坐半小时，她早走了，画面还留着她。
           *
           * 画面必须跟着"人在不在"变，不能等他重新推门。
           * 只在 here 真变了才重画——每 15 秒无条件换一次图会一直闪。
           */
          if (currentRoom !== null) {
            var fresh = null;
            for (var i = 0; i < places.length; i += 1) {
              if (places[i].id === currentRoom.id) { fresh = places[i]; break; }
            }
            if (fresh !== null) {
              var before = JSON.stringify(currentRoom.here || []);
              currentRoom = fresh;
              if (JSON.stringify(fresh.here || []) !== before) {
                loadRoomScene(fresh);
                /** 她出门/回来了，立绘也得跟着换（空屋不叠人，人在才叠）。 */
                loadFigure(fresh);
                setRoomWho(fresh.here || [], fresh);
              }
            }
          }
        }
      })
      .catch(function () { /* 拉不到就保持上一帧，别把画布清成白的 */ });
  }

  /* 拖动：平移整张图（不是转视角——等距图转不了，但能挪） */
  var drag = null;
  map.addEventListener("pointerdown", function (e) {
    drag = { x: e.clientX, y: e.clientY, tx: 0, ty: 0 };
    map.classList.add("dragging");
  });
  window.addEventListener("pointermove", function (e) {
    if (drag === null) return;
    var dx = e.clientX - drag.x, dy = e.clientY - drag.y;
    map.style.transform = "translate(" + dx + "px," + dy + "px)";
  });
  window.addEventListener("pointerup", function () {
    if (drag !== null) {
      var t = map.style.transform.match(/translate\\(([-\\d.]+)px,\\s*([-\\d.]+)px\\)/);
      if (t) { map.style.transform = ""; map.style.margin = t[2] + "px 0 0 " + t[1] + "px"; }
    }
    drag = null;
    map.classList.remove("dragging");
  });

  render();
  pull();
  setInterval(pull, 15000);
})();
</script>
</body>
</html>`
}
