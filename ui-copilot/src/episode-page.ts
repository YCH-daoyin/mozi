/**
 * **放映页**：把一集剧本放成能看的画面。
 *
 * 为什么单独一页（而不是塞进世界页）：
 * 看剧和过日子是两件事。过日子要自由走动、随时说话；
 * 看剧要**控制节奏**——什么时候切镜头、一句话停多久，都是剪接的事。
 *
 * 画面怎么来（路线 C）：
 * 场景用现成的屋图，人物用抠过背景的立绘；
 * 镜头靠 scale + transform-origin 推拉，不重新生成像素。
 * 这样一集 3 分钟，打开就有，不用等模型。
 *
 * @module ui-copilot/episode-page
 */

import type { Episode } from './episode-script.js'

/** 机位：推多远、焦点在画面哪儿。 */
const SHOTS: Record<string, { scale: number; x: string; y: string }> = {
  wide: { scale: 1, x: '50%', y: '45%' },
  medium: { scale: 1.3, x: '55%', y: '42%' },
  close: { scale: 1.8, x: '60%', y: '36%' },
  pot: { scale: 1.6, x: '28%', y: '68%' },
  mirror: { scale: 1.9, x: '72%', y: '38%' },
}

export function renderEpisodeHtml(ep: Episode, portraitName: string): string {
  const data = JSON.stringify({ ...ep, shots: SHOTS })
  const portrait = JSON.stringify('/copilot/portrait?name=' + portraitName + '-cut')
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${ep.title} · 旧项目</title>
<style>
  :root {
    --ink: #f2ece2;
    --dim: #b9ae9c;
    --paper: #14100c;
    --accent: #c9a063;
  }
  * { box-sizing: border-box; }
  html, body { margin: 0; height: 100%; background: var(--paper); overflow: hidden; }
  body { font-family: "Noto Serif SC", "Songti SC", "STSong", serif; color: var(--ink); }

  #stage {
    position: fixed; inset: 0;
    background: #0d0a07;
    overflow: hidden;
  }

  .bg {
    position: absolute; inset: 0; width: 100%; height: 100%;
    object-fit: cover; object-position: center 40%;
    transform: scale(var(--shot-scale, 1));
    transform-origin: var(--shot-x, 50%) var(--shot-y, 45%);
    transition: opacity 0.18s linear, transform 1.6s cubic-bezier(0.22, 0.61, 0.36, 1);
    opacity: 0;
  }
  .bg[data-on="true"] { opacity: 1; }
  #clip {
    position: absolute; inset: 0; width: 100%; height: 100%;
    object-fit: cover; object-position: center 45%;
    opacity: 0; transition: opacity 0.6s ease;
    z-index: 1; pointer-events: none;
  }
  #clip[data-on="true"] { opacity: 1; }

  /* 压暗：上下两头，让字幕压得住 */
  #stage::after {
    content: ""; position: absolute; inset: 0; pointer-events: none;
    background:
      linear-gradient(to bottom, rgba(10,8,6,0.35) 0%, rgba(10,8,6,0) 22%),
      linear-gradient(to top, rgba(10,8,6,0.82) 0%, rgba(10,8,6,0) 46%);
    z-index: 3;
  }

  #figure {
    position: absolute; right: 2%; bottom: 12%;
    height: 78%; width: auto; max-width: 52%;
    object-fit: contain; object-position: bottom right;
    opacity: 0; transition: opacity 1s ease;
    z-index: 2; pointer-events: none;
    filter: drop-shadow(0 14px 34px rgba(0, 0, 0, 0.5));
    -webkit-mask-image: radial-gradient(ellipse 74% 90% at 52% 42%, #000 76%, transparent 100%);
    mask-image: radial-gradient(ellipse 74% 90% at 52% 42%, #000 76%, transparent 100%);
  }
  #figure[data-on="true"] { opacity: 1; }

  #sub {
    position: absolute; left: 0; right: 0; bottom: 9%;
    z-index: 5; display: flex; justify-content: center;
    padding: 0 8%;
  }
  #sub-box {
    max-width: 980px; text-align: center;
    background: rgba(16, 12, 8, 0.58);
    -webkit-backdrop-filter: blur(8px);
    backdrop-filter: blur(8px);
    border-radius: 10px;
    padding: 16px 26px;
    opacity: 0; transform: translateY(6px);
    transition: opacity 0.5s ease, transform 0.5s ease;
  }
  #sub-box[data-on="true"] { opacity: 1; transform: translateY(0); }
  #sub-who {
    display: block; margin-bottom: 6px;
    font-size: 13px; letter-spacing: 0.12em;
    color: var(--accent);
  }
  #sub-text {
    font-size: 24px; line-height: 1.72;
    text-shadow: 0 1px 10px rgba(0, 0, 0, 0.7);
  }
  #sub-box[data-kind="narration"] #sub-text { color: #e2d6c2; font-style: italic; font-size: 22px; }
  #sub-box[data-kind="title"] #sub-text { color: #f8ecd2; font-size: 27px; letter-spacing: 0.06em; }

  #hud {
    position: absolute; left: 0; right: 0; bottom: 0;
    z-index: 6; display: flex; align-items: center; gap: 12px;
    padding: 10px 16px 12px;
    font-family: system-ui, sans-serif; font-size: 11px; color: var(--dim);
    opacity: 0; transition: opacity 0.3s ease;
  }
  #stage:hover #hud { opacity: 1; }
  #play {
    background: none; border: 1px solid rgba(255,255,255,0.25);
    color: var(--ink); border-radius: 6px; padding: 3px 10px;
    font-size: 11px; cursor: pointer;
  }
  #bar { flex: 1; height: 2px; background: rgba(255,255,255,0.18); border-radius: 2px; overflow: hidden; }
  #bar-fill { height: 100%; width: 0%; background: var(--accent); transition: width 0.2s linear; }

  #cover {
    position: absolute; inset: 0; z-index: 10;
    display: flex; flex-direction: column; align-items: center; justify-content: center;
    gap: 10px; text-align: center;
    background:
      radial-gradient(ellipse at 50% 40%, rgba(60,45,28,0.55) 0%, rgba(10,8,6,0.96) 70%);
    transition: opacity 0.8s ease;
  }
  #cover[data-off="true"] { opacity: 0; pointer-events: none; }
  #cover h1 { margin: 0; font-size: 34px; letter-spacing: 0.14em; font-weight: 500; }
  #cover p { margin: 0; color: var(--dim); font-size: 13px; letter-spacing: 0.06em; }
  #cover .note { margin-top: 18px; font-size: 11px; color: #8d8375; letter-spacing: 0.04em; }
  #start {
    margin-top: 22px; padding: 10px 34px;
    background: transparent; color: var(--ink);
    border: 1px solid rgba(201,160,99,0.7); border-radius: 999px;
    font-size: 14px; letter-spacing: 0.3em; cursor: pointer;
    transition: background 0.3s ease;
  }
  #start:hover { background: rgba(201,160,99,0.16); }

  #end {
    position: absolute; inset: 0; z-index: 9;
    display: none; align-items: center; justify-content: center;
    background: rgba(8,6,4,0.86);
    font-size: 13px; color: var(--dim); letter-spacing: 0.2em;
  }
  #end[data-on="true"] { display: flex; }
</style>
</head>
<body>
<div id="stage" data-shot="wide">
  <img id="bg-a" class="bg" alt="" data-on="true" />
  <img id="bg-b" class="bg" alt="" />
  <!-- 运动镜头：有视频就播视频，没有就用静帧。声音只走旁白，所以 video 静音。 -->
  <video id="clip" muted loop playsinline preload="auto"></video>
  <!-- 背景：真评弹（女声），循环垫底。版权属唱片公司，内部试听用。 -->
  <audio id="bgm" loop preload="auto" src="/copilot/media?name=pingtan-1.mp3"></audio>
  <img id="figure" alt="" />
  <div id="sub"><div id="sub-box" data-on="false"><span id="sub-who"></span><span id="sub-text"></span></div></div>
  <div id="hud">
    <button id="play">暂停</button>
    <div id="bar"><div id="bar-fill"></div></div>
    <span id="time">0:00</span>
  </div>
  <div id="end">完</div>
  <div id="cover">
    <h1>${ep.title}</h1>
    <p>${ep.subtitle}</p>
    <button id="start">开始</button>
    <p class="note">全部素材来自她自己的足迹与日记 · 没有一句是写的</p>
  </div>
</div>
<script>
var EP = ${data};
var PORTRAIT = ${portrait};
var stage = document.getElementById("stage");
var bgA = document.getElementById("bg-a");
var bgB = document.getElementById("bg-b");
var figure = document.getElementById("figure");
var subBox = document.getElementById("sub-box");
var subWho = document.getElementById("sub-who");
var subText = document.getElementById("sub-text");
var fill = document.getElementById("bar-fill");
var timeEl = document.getElementById("time");
var playBtn = document.getElementById("play");
var cover = document.getElementById("cover");
var endBox = document.getElementById("end");

/* 一句话停多久：按字数，说白比旁白快一点。 */
function cueSeconds(line) {
  var n = (line.text || "").length;
  if (line.kind === "title") return 2.2 + n * 0.34;
  if (line.kind === "narration") return 1.3 + n * 0.17;
  return 0.9 + n * 0.155;
}

/* 把场和句摊平成一串 cue，播放只认 cue。 */
var cues = [];
var total = 0;
EP.beats.forEach(function (beat, bi) {
  beat.lines.forEach(function (line, li) {
    var dur = cueSeconds(line);
    cues.push({ beat: bi, line: line, start: total, dur: dur });
    total += dur;
  });
});

var current = 0;
var elapsed = 0;
var playing = false;
var timer = null;
var clock = 0;
var bgFlip = false;

function applyShot(beat) {
  /* 剧照的构图已经定了，不再推近——再推会把人和家具切掉。 */
  var key = beat.still ? "wide" : beat.shot;
  var s = (EP.shots && EP.shots[key]) || EP.shots.wide;
  stage.style.setProperty("--shot-scale", String(s.scale));
  stage.style.setProperty("--shot-x", s.x);
  stage.style.setProperty("--shot-y", s.y);
  stage.setAttribute("data-shot", key);
}

function showBg(src) {
  var next = bgFlip ? bgA : bgB;
  var prev = bgFlip ? bgB : bgA;
  next.src = src;
  next.setAttribute("data-on", "true");
  prev.setAttribute("data-on", "false");
  bgFlip = !bgFlip;
}

function enterBeat(bi) {
  var beat = EP.beats[bi];
  applyShot(beat);
  /**
   * **有剧照就用剧照**：人和屋在同一张图里，光、遮挡、透视天然对得上。
   * 没有才退回"背景 + 贴立绘"那一套——那是旧路，留着兜底，不再是主路。
   */
  var still = beat.still || "";
  showBg("/copilot/scene?place=" + encodeURIComponent(still !== "" ? still : beat.place));
  /**
   * **有运动镜头就播运动镜头**（不露脸的那些：手、火、门、水）。
   * 视频静音——这一集的声音只有旁白，不能让环境声盖过去。
   * 加载失败就退回静帧，不给一个黑块。
   */
  var clipEl = document.getElementById("clip");
  var clip = beat.clip || "";
  if (clip !== "") {
    clipEl.onerror = function () { clipEl.setAttribute("data-on", "false"); };
    clipEl.src = "/copilot/media?name=" + encodeURIComponent(clip + ".mp4");
    clipEl.setAttribute("data-on", "true");
    if (clipEl.play) { clipEl.play().catch(function () { /* 自动播放被拦就等用户点 */ }); }
  } else {
    clipEl.setAttribute("data-on", "false");
    clipEl.removeAttribute("src");
  }
  if (still === "" && beat.figure) {
    figure.src = PORTRAIT;
    figure.setAttribute("data-on", "true");
  } else {
    figure.setAttribute("data-on", "false");
  }
}

function showCueVisual(i) {
  var c = cues[i];
  var line = c.line;
  if (i === 0 || cues[i - 1].beat !== c.beat) enterBeat(c.beat);
  subBox.setAttribute("data-kind", line.kind);
  subWho.textContent = line.kind === "say" && line.who ? line.who : "";
  subText.textContent = line.text;
  subBox.setAttribute("data-on", "true");
  fill.style.width = Math.min(100, ((i + 1) / cues.length) * 100) + "%";
  timeEl.textContent = (i + 1) + " / " + cues.length;
}

/* 没有语音时（标题、或合成失败）用它兜底，别让画面卡住。 */
function fallbackSeconds(line) {
  var n = (line.text || "").length;
  if (line.kind === "title") return 2.4 + n * 0.22;
  if (line.kind === "narration") return 1.0 + n * 0.12;
  return 1.0 + n * 0.12;
}

function sleep(ms) {
  return new Promise(function (r) { setTimeout(r, ms); });
}

/* ── 声音 ──
 *
 * 走 /copilot/expert/voice（SSE）：meta -> audio(pcm) -> pause -> done。
 * deepseek 的 PCM 是 24kHz 单声道 16bit。前端自己排一条时间线，逐帧接上；
 * 块与块之间按服务端给的 pause 留白——这样换气是干净的静音，不是断流。
 */
var ac = null;
var nextTime = 0;

function ensureAudio() {
  if (ac === null) {
    var Ctx = window.AudioContext || window.webkitAudioContext;
    if (Ctx) ac = new Ctx();
  }
  if (ac !== null && ac.state === "suspended") ac.resume();
}

function enqueuePcm(b64, rate) {
  if (ac === null) return;
  var bin = atob(b64);
  var n = bin.length >> 1;
  var f32 = new Float32Array(n);
  for (var i = 0; i < n; i += 1) {
    var lo = bin.charCodeAt(2 * i);
    var hi = bin.charCodeAt(2 * i + 1);
    var v = (lo | (hi << 8)) << 16 >> 16;
    f32[i] = v / 32768;
  }
  var buf = ac.createBuffer(1, n, rate);
  buf.copyToChannel(f32, 0);
  var src = ac.createBufferSource();
  src.buffer = buf;
  src.connect(ac.destination);
  var at = Math.max(ac.currentTime + 0.06, nextTime);
  src.start(at);
  liveSources.push(src);
  nextTime = at + buf.duration;
}

/* 所有在响的音源；切镜头时全停。 */
var liveSources = [];
function stopAudio() {
  for (var i = 0; i < liveSources.length; i += 1) {
    try { liveSources[i].stop(); } catch (e) { /* 已经停了 */ }
  }
  liveSources = [];
  nextTime = 0;
}

function handleSse(chunk) {
  var ev = "message";
  var data = "";
  chunk.split("\\n").forEach(function (lineText) {
    if (lineText.indexOf("event:") === 0) ev = lineText.slice(6).trim();
    else if (lineText.indexOf("data:") === 0) data += lineText.slice(5).trim();
  });
  if (data === "") return;
  var obj;
  try { obj = JSON.parse(data); } catch (e) { return; }
  if (ev === "audio" && obj.format === "pcm") enqueuePcm(obj.audio, obj.sampleRate || 24000);
  if (ev === "pause" && obj.ms) nextTime += obj.ms / 1000;
}

function speakLine(line) {
  return new Promise(function (resolve) {
    if (!line || !line.text || line.kind === "title") {
      setTimeout(function () { resolve(null); }, 700);
      return;
    }
    /* 只给"真角色"发请求：门外、旁白这些不是 expert。 */
    var KNOWN = { "李师师": 1, "黄蓉": 1, "妲己": 1, "王语嫣": 1, "金镶玉": 1, "阿箬": 1, "欧阳克": 1, "杨玉环": 1 };
    var who = line.kind === "say" && line.who && KNOWN[line.who] === 1 ? line.who : EP.who;
    var seconds = 0;
    var settled = false;
    function done() {
      if (settled) return;
      settled = true;
      resolve(seconds);
    }
    setTimeout(done, 15000);

    fetch("/copilot/expert/voice", {
      method: "POST",
      credentials: "same-origin",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ expert: who, text: line.text }),
    }).then(function (res) {
      if (!res.ok || res.body === null) return null;
      var reader = res.body.getReader();
      var dec = new TextDecoder();
      var buf = "";
      function pump() {
        return reader.read().then(function (r) {
          if (r.done) { done(); return null; }
          buf += dec.decode(r.value, { stream: true });
          var at = buf.indexOf("\\n\\n");
          while (at >= 0) {
            var chunk = buf.slice(0, at);
            buf = buf.slice(at + 2);
            var ev = "message";
            var data = "";
            chunk.split("\\n").forEach(function (lineText) {
              if (lineText.indexOf("event:") === 0) ev = lineText.slice(6).trim();
              else if (lineText.indexOf("data:") === 0) data += lineText.slice(5).trim();
            });
            if (data !== "") {
              var obj = null;
              try { obj = JSON.parse(data); } catch (e) { obj = null; }
              if (obj !== null) {
                if (ev === "audio" && obj.format === "pcm") {
                  var rate = obj.sampleRate || 24000;
                  enqueuePcm(obj.audio, rate);
                  seconds += (atob(obj.audio).length / 2) / rate;
                } else if (ev === "pause" && obj.ms) {
                  nextTime += obj.ms / 1000;
                  seconds += obj.ms / 1000;
                } else if (ev === "done") {
                  done();
                }
              }
            }
            at = buf.indexOf("\\n\\n");
          }
          return pump();
        });
      }
      return pump();
    }).catch(function () { done(); });
  });
}

function fmt(sec) {
  var m = Math.floor(sec / 60);
  var s = Math.floor(sec % 60);
  return m + ":" + (s < 10 ? "0" + s : String(s));
}

/*
 * 播放：**一句话合成完（语音结束）就切下一句**。
 * 2026-11-30 00:26 老板："应该是当时场景的台词读完马上就切下一个，
 * 而不要看不同场景之间的实际间隔。"
 * 所以节奏由语音时长驱动，不由"字数 × 系数"硬等。
 */
var playToken = 0;
var playing = false;

async function playFrom(index) {
  var token = ++playToken;
  for (var i = index; i < cues.length; i += 1) {
    if (token !== playToken) return;
    current = i;
    showCueVisual(i);
    stopAudio();
    var secs = await speakLine(cues[i].line);
    if (token !== playToken) return;
    var wait = (secs !== null && secs > 0 ? secs : fallbackSeconds(cues[i].line)) + 0.28;
    await sleep(wait * 1000);
  }
  if (token === playToken) finish();
}

function finish() {
  playing = false;
  subBox.setAttribute("data-on", "false");
  endBox.setAttribute("data-on", "true");
  playBtn.textContent = "重播";
  fill.style.width = "100%";
  /* 片尾了就别再循环：评弹停掉，回到开头，等用户点"重播"。 */
  var bgmEnd = document.getElementById("bgm");
  if (bgmEnd !== null) {
    bgmEnd.pause();
    bgmEnd.currentTime = 0;
  }
  stopAudio();
}

function start() {
  cover.setAttribute("data-off", "true");
  endBox.setAttribute("data-on", "false");
  stopAudio();
  ensureAudio();
  /* 评弹垫底：压到 0.22，只做空气，不抢独白。 */
  var bgm = document.getElementById("bgm");
  if (bgm !== null) {
    bgm.volume = 0.22;
    bgm.currentTime = 0;
    bgm.play().catch(function () { /* 自动播放被拦，等用户再点 */ });
  }
  playBtn.textContent = "暂停";
  playing = true;
  playFrom(0);
}

function toggle() {
  if (playing) {
    playing = false;
    playToken += 1;
    stopAudio();
    var bgmPause = document.getElementById("bgm");
    if (bgmPause !== null) bgmPause.pause();
    playBtn.textContent = "续播";
  } else {
    playing = true;
    var bgmPlay = document.getElementById("bgm");
    if (bgmPlay !== null) bgmPlay.play().catch(function () {});
    playBtn.textContent = "暂停";
    playFrom(current);
  }
}

/* 关页面/切走时把声音收掉，别让它在后台继续响。 */
window.addEventListener("pagehide", function () {
  var b = document.getElementById("bgm");
  if (b !== null) b.pause();
  stopAudio();
});

document.getElementById("start").addEventListener("click", start);
playBtn.addEventListener("click", toggle);
document.addEventListener("keydown", function (e) {
  if (e.code === "Space") { e.preventDefault(); toggle(); }
});
</script>
</body>
</html>`
}
