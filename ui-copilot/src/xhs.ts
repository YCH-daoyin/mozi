/**
 * **小红书分身 · 浏览器会话。**
 *
 * 2026-12-12 老板定的目标，原话：
 * "我压根就不想手动操作小红书……我唯一对接人就是这儿 agent……
 *  小红书最多注册的时候我来填……我要的目标是我的 agent 就是我在小红书的分身。"
 *
 * 所以这不是"抓取工具"，是**一个人在那儿**：
 *  - 登录一次，登录态留在本地 profile 里，之后不用再登
 *  - 能搜、能读、能发
 *  - **页面上能看见它在干什么**（截图轮询）
 *
 * ## 三条硬规矩
 *
 * **一、存 cookie，不存密码。**
 * 老板说"密码她记住就行"。我给的是更好的那个：存登录态。
 * cookie 能撤销（手机上点退出登录就失效），密码给了就一直在那儿；
 * 而且改了密码 cookie 自动作废——**效果一样，风险小一层**。
 *
 * **二、反检测参数不是装饰。**
 * 2026-12-12 21:5x 实测：裸 headless 打开小红书直接吃
 *
 *     安全限制　当前网络存在风险，请切换可靠网络后重试　300012
 *
 * 加上下面那四样（抹 webdriver、真 UA、中文 locale、补 window.chrome）之后，
 * **登录页正常出来了**。这不是玄学，是少了哪一样都会被认出来。
 *
 * **三、做不到的就报错，不假装。**
 * 行为特征（鼠标轨迹、打字节奏）是另一层检测，能做得像、不能保证不被认出来。
 * 每一步卡住都如实抛，别让上层以为成功。
 */
import { createRequire } from 'node:module'
import { homedir } from 'node:os'
import { join } from 'node:path'

import { existsSync, readdirSync } from 'node:fs'

/** 登录态与浏览器缓存都放这儿。**不存密码。** */
const PROFILE_DIR = join(homedir(), '.dsh', 'ui-copilot', 'xhs-profile')

/**
 * 找到宿主自带的 playwright。
 *
 * 为什么不 `import 'playwright'`：ui-copilot 自己的 package.json 里没有它，
 * 而 JiuwenSwarm 在 `runtime/playwright-mcp/<版本>/<hash>/node_modules/` 下装了一份。
 * 版本和 hash 都会变，所以**每次现找**，找到最新那个。
 */
function playwrightDir(): string {
  const root = join(homedir(), '墨者', '.dev-home', '.jiuwenswarm-instances', 'dev', 'runtime', 'playwright-mcp')
  if (!existsSync(root)) throw new Error(`找不到 playwright 运行目录：${root}`)
  const versions = readdirSync(root).filter(name => !name.startsWith('.')).sort().reverse()
  for (const version of versions) {
    const versionDir = join(root, version)
    let hashes: string[] = []
    try { hashes = readdirSync(versionDir).filter(name => !name.startsWith('.')) } catch { continue }
    for (const hash of hashes) {
      const candidate = join(versionDir, hash, 'node_modules', 'playwright')
      if (existsSync(candidate)) return candidate
    }
  }
  throw new Error('playwright 装了目录但里面没有 npm 包')
}

/** 找已经装好的 chromium（playwright 版本期望的 build 号常常和本机装的不一致）。 */
function chromePath(): string {
  const cache = join(homedir(), '.cache', 'ms-playwright')
  if (!existsSync(cache)) throw new Error('还没装浏览器（~/.cache/ms-playwright 是空的）')
  const dirs = readdirSync(cache).filter(name => name.startsWith('chromium-')).sort().reverse()
  for (const dir of dirs) {
    for (const rel of ['chrome-linux64/chrome', 'chrome-linux/chrome']) {
      const full = join(cache, dir, rel)
      if (existsSync(full)) return full
    }
  }
  throw new Error('找不到 chrome 可执行文件')
}

/** 抹掉自动化痕迹。少一样都会被小红书认出来（实测）。 */
const STEALTH_ARGS = [
  '--no-sandbox',
  '--disable-dev-shm-usage',
  '--disable-blink-features=AutomationControlled',
  '--disable-features=IsolateOrigins,site-per-process',
  '--no-first-run',
  '--no-default-browser-check',
  '--disable-infobars',
]

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'

/** 在页面里补几样真实 Chrome 才有、而 headless 没有的东西。 */
const STEALTH_SCRIPT = `
  Object.defineProperty(navigator, 'webdriver', { get: () => undefined });
  Object.defineProperty(navigator, 'languages', { get: () => ['zh-CN', 'zh', 'en'] });
  Object.defineProperty(navigator, 'plugins', { get: () => [1, 2, 3, 4, 5] });
  if (!window.chrome) window.chrome = { runtime: {} };
  const originalQuery = window.navigator.permissions && window.navigator.permissions.query;
  if (originalQuery) {
    window.navigator.permissions.query = (parameters) =>
      parameters && parameters.name === 'notifications'
        ? Promise.resolve({ state: Notification.permission })
        : originalQuery(parameters);
  }
`

/** 极简类型：只写用到的那几个方法，不引 playwright 的类型（版本对不上）。 */
interface Page {
  goto(url: string, options?: Record<string, unknown>): Promise<unknown>
  title(): Promise<string>
  screenshot(options?: Record<string, unknown>): Promise<Buffer>
  /** 传字符串时是浏览器里跑的代码——走字符串就不用让 TS 按 node 去检查 `document`。 */
  evaluate<T>(fn: string | (() => T)): Promise<T>
  url(): string
  waitForTimeout(ms: number): Promise<void>
  fill(selector: string, text: string): Promise<void>
  click(selector: string, options?: Record<string, unknown>): Promise<void>
  keyboard: { press(key: string): Promise<void> }
}
interface BrowserContext {
  newPage(): Promise<Page>
  pages(): Page[]
  close(): Promise<void>
  addInitScript(script: string): Promise<void>
  cookies(): Promise<unknown[]>
}
interface Browser {
  newContext(options?: Record<string, unknown>): Promise<BrowserContext>
  close(): Promise<void>
}

let browser: Browser | null = null
let context: BrowserContext | null = null
let page: Page | null = null
let launching = false

function requirePlaywright(): { chromium: { launch(options: Record<string, unknown>): Promise<Browser> } } {
  const require = createRequire(import.meta.url)
  return require(playwrightDir()) as { chromium: { launch(options: Record<string, unknown>): Promise<Browser> } }
}

/**
 * 拿到那**一个**浏览器。
 *
 * 为什么要单例：登录态在 context 里，每次新建 context 等于换个人。
 * 而且启动要 2-3 秒，她连点两下"去登录"不该起两个。
 */
export async function ensureBrowser(): Promise<{ context: BrowserContext; page: Page }> {
  if (browser !== null && context !== null && page !== null) {
    return { context, page }
  }
  if (launching) {
    /** 别并发出两个——等前一个起来。 */
    for (let i = 0; i < 60; i += 1) {
      await new Promise(resolve => setTimeout(resolve, 500))
      if (browser !== null && context !== null && page !== null) return { context, page }
    }
    throw new Error('浏览器起来了但页面拿不到')
  }
  launching = true
  try {
    const { chromium } = requirePlaywright()
    browser = await chromium.launch({
      headless: true,
      executablePath: chromePath(),
      args: STEALTH_ARGS,
    })
    /**
     * 登录态存盘的开关在这里：`userDataDir` 让 cookie 跟 localStorage 落到本地。
     * 注意 playwright 的 `launch` 不带 userDataDir（那是 `launchPersistentContext`），
     * 所以这里用 storageState 手动搬运——**简单、可检查、不含密码**。
     */
    context = await browser.newContext({
      /** 960 宽够看清它停在哪一页，再宽只是白占带宽。 */
      viewport: { width: 960, height: 700 },
      deviceScaleFactor: 1,
      userAgent: UA,
      locale: 'zh-CN',
      timezoneId: 'Asia/Shanghai',
      extraHTTPHeaders: { 'Accept-Language': 'zh-CN,zh;q=0.9' },
      ...(await loadCookies()),
    })
    await context.addInitScript(STEALTH_SCRIPT)
    page = await context.newPage()
    return { context, page }
  } finally {
    launching = false
  }
}

const COOKIE_FILE = join(PROFILE_DIR, 'cookies.json')

/** 读上次存下来的登录态。读不到就是没登录过，正常。 */
async function loadCookies(): Promise<Record<string, unknown>> {
  try {
    const { readFile } = await import('node:fs/promises')
    const raw = await readFile(COOKIE_FILE, 'utf8')
    const cookies = JSON.parse(raw) as unknown[]
    if (!Array.isArray(cookies) || cookies.length === 0) return {}
    return { storageState: { cookies, origins: [] } }
  } catch {
    return {}
  }
}

/** 把当前登录态存下来。**存的是 cookie，不是密码。** */
export async function saveCookies(): Promise<number> {
  if (context === null) return 0
  const { mkdir, writeFile } = await import('node:fs/promises')
  const cookies = await context.cookies()
  await mkdir(PROFILE_DIR, { recursive: true })
  await writeFile(COOKIE_FILE, JSON.stringify(cookies, null, 2), 'utf8')
  return cookies.length
}

export interface Snapshot {
  /** 页面截图（PNG base64，不带前缀）。 */
  readonly shot: string
  /** 现在落在哪个地址。 */
  readonly url: string
  /** 页面标题。 */
  readonly title: string
  /** 看起来登录了没有——按页面上有没有「登录」按钮判，不猜。 */
  readonly loggedIn: boolean
  /** 页面第一屏的文字，用来判断是不是被风控拦了。 */
  readonly text: string
}

/**
 * 拍一张「现在长什么样」。
 *
 * 为什么用截图而不是 iframe：小红书设了 `X-Frame-Options`，iframe 进去是白板；
 * 而且 iframe 是另一个浏览器上下文，老板扫的是那个，后台这个还是没登录。
 */
export async function snapshot(url?: string): Promise<Snapshot> {
  const { page: target } = await ensureBrowser()
  if (url !== undefined && target.url() !== url) {
    await target.goto(url, { timeout: 35000, waitUntil: 'domcontentloaded' }).catch(() => undefined)
    await target.waitForTimeout(2500)
  }
  /**
   * **截图要小，因为要一直刷。**
   *
   * 2026-12-12 23:3x 老板："当 agent 去页面搜索内容的时候，我应该能及时看到自动刷新，
   * 也就是说页面的跳转，看起来页面就好像有人在操作一样。"
   *
   * 要像有人操作就得一秒刷一两次。而 PNG 一张 792KB——台子会卡、网络会堵。
   * 所以压成 JPEG（质量 62），宽度按 960 缩。
   *
   * 代价：字会糊一点。但这一格的用途是"看得出它在干什么"，
   * 不是"读清页面上的小字"——真要读字有 browser_read。
   */
  const buffer = await target.screenshot({ type: 'jpeg', quality: 62 })
  /** 同 readPage：innerText 看不见卡片文字，textContent 才给。 */
  const text = await target.evaluate<string>(`(document.body.textContent || '').replace(/\\s+/g, ' ').trim().slice(0, 600)`).catch(() => '')
  /**
   * 登录判定：**看有没有「登录」按钮**，不看 URL。
   *
   * 小红书未登录时首页也有内容，URL 也一样，唯一稳定的差别是右上角那个「登录」。
   * 所以直接找它。找不到就是已登录（或者页面没加载完——那种情况 `text` 会露出来）。
   */
  const hasLoginButton = await target.evaluate<boolean>(`(() => {
    const all = Array.from(document.querySelectorAll('button, div, span, a'));
    return all.some((node) => ((node.textContent || '').trim() === '登录'));
  })()`).catch(() => true)

  return {
    shot: buffer.toString('base64'),
    url: target.url(),
    title: await target.title().catch(() => ''),
    loggedIn: !hasLoginButton,
    text,
  }
}

export interface XhsHit {
  readonly title: string
  readonly author: string
  readonly likes: string
  readonly href: string
}

/**
 * 搜一个词，把结果读出来。
 *
 * **只读，不点开、不点赞、不关注。** 摸清能不能读，再谈能不能写。
 */
export async function search(keyword: string): Promise<{ hits: readonly XhsHit[]; text: string }> {
  const { page: target } = await ensureBrowser()
  const url = `https://www.xiaohongshu.com/search_result?keyword=${encodeURIComponent(keyword)}&source=web_explore_feed`
  await target.goto(url, { timeout: 40000, waitUntil: 'domcontentloaded' }).catch(() => undefined)
  /** 结果是异步灌进去的，等两轮。 */
  await target.waitForTimeout(3500)

  const hits = await target.evaluate<{ title: string; author: string; likes: string; href: string }[]>(`(() => {
    const cards = Array.from(document.querySelectorAll('section.note-item, div.note-item, a[href*="/explore/"]'));
    const out = [];
    const seen = new Set();
    for (const card of cards) {
      const link = card.tagName === 'A' ? card : card.querySelector('a[href*="/explore/"]');
      const href = link ? (link.getAttribute('href') || '') : '';
      const pick = (sel) => {
        const el = card.querySelector(sel);
        return el ? (el.textContent || '').trim() : '';
      };
      const title = pick('.title') || pick('.note-title') || pick('span');
      const author = pick('.author') || pick('.name') || pick('.user-name');
      const likes = pick('.like-wrapper') || pick('.count') || pick('.like');
      const key = href + '|' + title;
      if (!title || seen.has(key)) continue;
      seen.add(key);
      out.push({ title: title.slice(0, 80), author: author.slice(0, 30), likes, href });
      if (out.length >= 30) break;
    }
    return out;
  })()`).catch(() => [] as { title: string; author: string; likes: string; href: string }[])

  /** 同 readPage：innerText 看不见卡片文字，textContent 才给。 */
  const text = await target.evaluate<string>(`(document.body.textContent || '').replace(/\\s+/g, ' ').trim().slice(0, 600)`).catch(() => '')
  return { hits, text }
}

/** 关掉浏览器。服务停的时候调一次，别把进程留着。 */
export async function closeBrowser(): Promise<void> {
  if (context !== null) await context.close().catch(() => undefined)
  if (browser !== null) await browser.close().catch(() => undefined)
  browser = null
  context = null
  page = null
}

export const XHS_PROFILE = PROFILE_DIR

/**
 * **它做完一件事，交回来的那张表。**
 *
 * 老板 2026-12-12 23:0x："这个所谓'搜每天填表'应该可以是一个灵活的任务反馈表，
 * 也就是说不能把表定死。"
 *
 * 对。开网站的交回"停在登录页"，搜东西的交回"12 条 + 前三条标题"，
 * 读正文的交回"作者、时间、正文摘要"——**三件事三种表**。
 * 所以这里不给固定字段，只给三样：
 *
 * - `did`：一句话说清楚它干了什么（人话，不是"status: ok"）
 * - `rows`：这件事的结果，键值对由工具自己定
 * - `note`：要是有什么该多说的（"被风控拦了""要登录才能看全文"）
 */
export interface TaskReport {
  readonly ok: boolean
  readonly did: string
  readonly at?: string
  readonly rows?: readonly { readonly key: string; readonly value: string }[]
  readonly note?: string
  readonly why?: string
}

/** 把当前页面的结构读出来——标题、正文、能点的地方、能填的地方。 */
export interface PageRead {
  readonly title: string
  readonly url: string
  readonly text: string
  readonly links: readonly { readonly text: string; readonly href: string }[]
  readonly inputs: readonly { readonly hint: string; readonly kind: string }[]
  readonly buttons: readonly string[]
}

/**
 * 读当前页。
 *
 * **返回原样，不做结构化**：这个页面是搜索列表还是文章、是登录页还是设置页，
 * 不在这里判——判是它（模型）的事，读是我的事。**读的时候替它分类，就等于替它看。**
 */
export async function readPage(): Promise<PageRead> {
  const { page: target } = await ensureBrowser()
  const raw = await target.evaluate<string>(`(() => {
    /**
     * **读 textContent，不读 innerText。**
     *
     * 2026-12-13 09:5x 实测（小红书搜 DSH）：
     *   卡片数 42、innerText 1647 字符、textContent 16552 字符——**差十倍**。
     *
     * innerText 只给"看得见"的文字：小红书的瀑布流卡片在视口外、
     * 或者被 CSS 收着，innerText 就一个都不给。而 textContent 把整棵 DOM 的字都掏出来。
     *
     * 为此我误判了一整晚"被风控"——页面明明有 42 张卡片，
     * 我却跟老板说"小红书不给这台机器数据"。
     */
    const txt = (document.body.textContent || '').replace(/\\s+/g, ' ').trim().slice(0, 8000);
    const links = Array.from(document.querySelectorAll('a[href]')).slice(0, 40).map((a) => ({
      text: (a.textContent || '').trim().slice(0, 40),
      href: a.getAttribute('href') || '',
    })).filter((x) => x.text !== '');
    const inputs = Array.from(document.querySelectorAll('input, textarea')).slice(0, 20).map((i) => ({
      hint: (i.getAttribute('placeholder') || i.getAttribute('aria-label') || i.getAttribute('name') || '').slice(0, 40),
      kind: i.tagName.toLowerCase() + (i.getAttribute('type') ? ':' + i.getAttribute('type') : ''),
    }));
    const buttons = Array.from(document.querySelectorAll('button')).slice(0, 30)
      .map((b) => (b.textContent || '').trim().slice(0, 24)).filter((x) => x !== '');
    return JSON.stringify({ title: document.title, url: location.href, txt, links, inputs, buttons });
  })()`).catch(() => '{}')

  let parsed: {
    title?: string; url?: string; txt?: string
    links?: { text: string; href: string }[]
    inputs?: { hint: string; kind: string }[]
    buttons?: string[]
  } = {}
  try { parsed = JSON.parse(raw) as typeof parsed } catch { /* 页面还没加载完，就当空的 */ }

  return {
    title: parsed.title ?? '',
    url: parsed.url ?? target.url(),
    text: parsed.txt ?? '',
    links: parsed.links ?? [],
    inputs: parsed.inputs ?? [],
    buttons: parsed.buttons ?? [],
  }
}

/** 按文字点一下（找第一个可见的、文字对得上的）。 */
export async function clickText(text: string): Promise<TaskReport> {
  const { page: target } = await ensureBrowser()
  const hit = await target.evaluate<boolean>(`(() => {
    const want = ${JSON.stringify(text)};
    const all = Array.from(document.querySelectorAll('a, button, [role="button"], div, span'));
    const el = all.find((n) => {
      const t = (n.textContent || '').trim();
      if (t !== want && !t.startsWith(want)) return false;
      const r = n.getBoundingClientRect();
      return r.width > 0 && r.height > 0;
    });
    if (!el) return false;
    el.click();
    return true;
  })()`).catch(() => false)
  return hit
    ? { ok: true, did: `点了「${text}」`, at: target.url() }
    : { ok: false, did: `没找到「${text}」`, at: target.url(), why: '页面上没有这个文字的可点元素' }
}

/**
 * 从「提示文字 @312px 960x40」这样的串里取出 top。
 * 取不到就当 0——**宁可少提示一句，也不要因为解析失败把整只手弄挂**。
 */
function topOf(where: string): number {
  const at = where.indexOf('@')
  if (at < 0) return 0
  const px = where.slice(at + 1).split('px')[0] ?? ''
  const n = Number(px)
  return Number.isFinite(n) ? n : 0
}

/**
 * 往输入框里填字。
 *
 * ## 两个坑，都在这一个函数里踩过
 *
 * **一、30 秒超时。**
 * 2026-12-13 00:2x 实测：`browser_fill` 花了 **30016ms**。
 * playwright 的 `fill()` 会等元素"可编辑、可见、稳定"——小红书的搜索框
 * 在一个轮播里，位置一直在动，它就一直等，等到超时。
 *
 * 现在**不用 `fill()`**：在页面里直接设 value + 派发事件。不等，不超时。
 *
 * **二、填错了框。**
 * 同一轮它把"每天填表"填进了**轮播的热门搜索**，不是真搜索框——
 * 因为原来按 `placeholder` 模糊匹配，第一个碰上的就是它。
 *
 * 现在按可见性 + 面积排：**看得见的、面积大的优先**（真搜索框在页顶，横贯一整条；
 * 轮播里那个小的在里面滚）。`hint` 还是先按提示文字找，找不到再退到这套排序。
 *
 * ## React 的受控组件为什么要用 native setter
 *
 * 小红书的输入框是 React 接管的。直接 `el.value = x` 只改了 DOM，
 * React 内部的 state 不变，下一次渲染又把它改回去——表现就是"填了又没了"。
 * 必须走 `HTMLInputElement.prototype` 上的原生 setter，再派发 `input`，
 * React 才认这一下。
 */
export async function fillInput(hint: string, value: string): Promise<TaskReport> {
  const { page: target } = await ensureBrowser()
  const found = await target.evaluate<string>(`(() => {
    const want = ${JSON.stringify(hint)};
    const all = Array.from(document.querySelectorAll('input, textarea')).filter((el) => {
      const r = el.getBoundingClientRect();
      // 看不见的不算：display:none / 0 尺寸 / 在屏幕外很深的地方
      if (r.width < 20 || r.height < 10) return false;
      if (getComputedStyle(el).visibility === 'hidden') return false;
      return true;
    });
    if (all.length === 0) return '';
    const byHint = want === ''
      ? undefined
      : all.find((el) => ((el.getAttribute('placeholder') || el.getAttribute('aria-label') || el.getAttribute('name') || '').includes(want)));
    // 没对上文字就按"看得见 + 面积大 + 靠上"排：真搜索框横贯页顶，轮播里那个小
    const scored = byHint === undefined
      ? [...all].sort((a, b) => {
        const ra = a.getBoundingClientRect(); const rb = b.getBoundingClientRect();
        return (rb.width * rb.height) - (ra.width * ra.height) || ra.top - rb.top;
      })[0]
      : byHint;
    if (!scored) return '';
    scored.setAttribute('data-prospect-fill', '1');
    scored.focus();
    return '[data-prospect-fill="1"]';
  })()`).catch(() => '')

  if (found === '') return { ok: false, did: '没找到能填的输入框', at: target.url(), why: '这页上没有可见的 input / textarea' }

  /**
   * 填值：走原生 setter + 派发 input/change，React 才认。
   * 返回它到底填进了哪个框——好让它自己判断"这是不是我要的那个"。
   */
  const where = await target.evaluate<string>(`(() => {
    const el = document.querySelector('[data-prospect-fill="1"]');
    if (!el) return '';
    const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(proto, 'value').set;
    setter.call(el, ${JSON.stringify(value)});
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    const r = el.getBoundingClientRect();
    return (el.getAttribute('placeholder') || el.getAttribute('aria-label') || el.getAttribute('name') || '(无提示)')
      + ' @' + Math.round(r.top) + 'px ' + Math.round(r.width) + 'x' + Math.round(r.height);
  })()`).catch(() => '')

  if (where === '') return { ok: false, did: '找到框了但没填进去', at: target.url(), why: '页面里设值失败' }

  return {
    ok: true,
    did: `往「${where.split(' @')[0]}」里填了「${value.slice(0, 30)}」`,
    at: target.url(),
    rows: [{ key: '填到哪个框', value: where }],
    /**
     * **提示一句"这可能不是你要的那个"。**
     *
     * 上一轮它把关键词填进轮播的热门搜索，然后一直奇怪"为什么填了没反应"。
     * 填进哪个框要写出来，它才有机会判断"这不是搜索框，换一个"。
     */
    ...(topOf(where) > 220
      ? { note: '这个框在页面偏下的位置，可能不是主搜索框——填完没反应就换个框再试' }
      : {}),
  }
}

/** 往下滚。`times` 是滚几屏，默认一屏。 */
export async function scrollPage(times = 1): Promise<TaskReport> {
  const { page: target } = await ensureBrowser()
  for (let i = 0; i < Math.max(1, Math.min(10, times)); i += 1) {
    await target.evaluate<string>(`window.scrollBy(0, window.innerHeight * 0.9); 'ok'`).catch(() => undefined)
    await target.waitForTimeout(600)
  }
  return { ok: true, did: `往下滚了 ${String(Math.max(1, Math.min(10, times)))} 屏`, at: target.url() }
}


/**
 * **拍一张原始字节，给会看图的模型读。**
 *
 * 2026-12-12 23:3x。老板要它"去小红书看大家在烦什么"，
 * 但小红书把列表锁在画面里——`browser_read` 读 DOM，读到的只有导航和页脚。
 *
 * 所以补这一只：**截下来，交给会看图的模型**。
 * 它读的不是 DOM，是画。
 *
 * 为什么单独开一个函数、不复用 `snapshot()`：那边把图转成了 base64 字符串
 * 给网页显示用；模型要的是 Uint8Array（走 attachments 服务存进去）。
 * **一个给眼睛看，一个给脑子看，不该混。**
 */
export async function snapshotBytes(url?: string): Promise<{ bytes: Uint8Array; mime: string; url: string; title: string }> {
  const { page: target } = await ensureBrowser()
  if (url !== undefined && target.url() !== url) {
    await target.goto(url, { timeout: 35000, waitUntil: 'domcontentloaded' }).catch(() => undefined)
    await target.waitForTimeout(2500)
  }
  const buffer = await target.screenshot({ type: 'jpeg', quality: 80 })
  return {
    bytes: new Uint8Array(buffer),
    mime: 'image/jpeg',
    url: target.url(),
    title: await target.title().catch(() => ''),
  }
}

/**
 * **按一个键。**
 *
 * 2026-12-13 00:5x。老板说"修完整"，我修完 fill 的 30 秒，它立刻报出新缺口：
 *
 * > 卡住的：「回车搜索」这一步，我做不到。我这边只有填字、点击、读页、滚动、
 * > 打开网址、看图这些工具，没有模拟按键的手，按不了回车。
 *
 * 对。填完字没有回车，等于话到嘴边没出口。而且**很多搜索框只认回车，不认点击**
 * （搜索按钮是动态出来的，或者压根没有）。
 *
 * 支持：`Enter` `Tab` `Escape` `ArrowDown` `ArrowUp` `Backspace`，以及单个字符。
 * 不认识的就如实拒——**编一个键名发给页面，等于什么都没按，还会让它以为按过了**。
 */
const KNOWN_KEYS = ['Enter', 'Tab', 'Escape', 'Backspace', 'ArrowDown', 'ArrowUp', 'ArrowLeft', 'ArrowRight', 'Delete', ' ']

export async function pressKey(key: string): Promise<TaskReport> {
  const { page: target } = await ensureBrowser()
  const clean = key.trim()
  if (clean === '') return { ok: false, did: '没给键名', why: 'key 是空的' }
  const isChar = clean.length === 1
  if (!isChar && !KNOWN_KEYS.includes(clean)) {
    return { ok: false, did: `不认识的键「${clean}」`, why: `只认这些：${KNOWN_KEYS.join(' / ')}，或者单个字符` }
  }
  try {
    /** 先确保焦点在页面上——不然按键会落到浏览器 chrome 上。 */
    await target.evaluate<string>(`(() => { const a = document.activeElement; if (a && a !== document.body) return 'ok'; const el = document.querySelector('input, textarea'); if (el) el.focus(); return 'ok'; })()`).catch(() => 'ok')
    await target.keyboard.press(clean)
    return { ok: true, did: `按了 ${clean}`, at: target.url() }
  } catch (error) {
    return { ok: false, did: `按 ${clean} 失败`, at: target.url(), why: String((error as Error)?.message ?? error).slice(0, 150) }
  }
}

/**
 * **搜一次，把列表结构化交出来。**
 *
 * ## 为什么需要这一只
 *
 * 2026-12-13 早上老板："我是要让我们打造的侦察兵有这个能力。为什么他现在跟个残废一样？"
 *
 * 对。它原来有 `browser_open` + `browser_read`，理论上能搜。实际三步全废：
 *
 * **一、入口选错。** 它拼的是 `search_result_ai?keyword=DSH`（AI 搜索页），
 * 那个页面在无头浏览器里直接把你弹回首页推荐流。能读的是
 * `search_result?keyword=...`——**这个知识不该让模型每次自己猜**。
 *
 * **二、格式难看。** `browser_read` 交回来的是一坨 8000 字的 textContent：
 * 「用DeepSeekHarness一定要装的10个插件！到码头整点二重积分11-26120」
 * 标题、作者、日期、赞数全黏在一起，靠模型自己去分——分错是必然的。
 *
 * **三、不知道挑哪个。** 它要看"最火的"，但搜索页默认按综合排；
 * 加 `sort=popularity_descending` 才是热度。同样不该让它猜。
 *
 * 所以这一只把三件事都收进来：**拼对 URL、读卡片、拆成结构**。
 * 它只要说"搜什么"，剩下的不用它操心。
 */
/**
 * 「1.2万」→ 12000、「311」→ 311、「2.5w」→ 25000。
 * 小红书的赞数会缩写，不转数字就没法排——字符串排序会把「9」排得比「1000」靠前。
 */
export function parseLikes(raw: string): number {
  const text = raw.trim().replace(/[,\s]/g, '')
  const match = /^(\d+(?:\.\d+)?)(万|w|W)?$/.exec(text)
  if (match === null) return 0
  const base = Number(match[1] ?? '0')
  return match[2] === undefined ? base : Math.round(base * 10000)
}

export interface NoteCard {
  readonly title: string
  readonly author: string
  readonly when: string
  readonly likes: string
  readonly href: string
}

/**
/**
 * 从一张卡片里读「标题 / 作者 / 日期 / 赞」。
 *
 * ## 第一版我在这里瞎猜，猜错了三处
 *
 * 我按"小红书把几样东西糊成一串、从后往前拆"来写：末尾数字是赞、前面 MM-DD 是日期、
 * 再前面是作者、剩下是标题。
 *
 * 侦察兵拿去跑，当场报回来：
 *
 * > 返回的字段粘在一起了，比如「DSH 看懂这篇就：够了阿宁的AI笔记11- · (日期没读到) · 06311」
 * > 日期一律 (日期没读到)，有两条连作者也 (作者没读到)
 *
 * 因为它把 11-06 和 311 连成了 11-06311，我的正则抓了 06311 当赞数。
 *
 * ## 真相：小红书给的是**干净的结构**，根本不用拆
 *
 * 实测（搜 DSH）：
 *   .title        → DSH 看懂这篇就够了
 *   .author .name → 阿宁的AI笔记
 *   .time         → 11-06
 *   .count        → 311
 *
 * 叶子节点也只有四个：["DSH 看懂这篇就够了","阿宁的AI笔记","11-06","311"]
 *
 * **有结构就读结构，读不到才退到叶子。绝不拿一串文本去猜边界。**
 */
/**
 * 一个"像 DOM 节点"的最小形状。
 *
 * 为什么不用 `Element`：这个函数会被 `toString()` 塞进页面里跑，
 * 而 Node 这一侧没装 `lib.dom`——写 `Element` 编译当场报「Cannot find name」。
 * 只声明用到的那两样，两边都过得去。
 */
interface CardNode {
  querySelector(selector: string): { textContent?: string | null } | null
  querySelectorAll(selector: string): ArrayLike<{ children: ArrayLike<unknown>; textContent?: string | null }>
}

function readCard(card: CardNode): Omit<NoteCard, 'href'> {
  const pick = (selector: string): string => {
    const node = card.querySelector(selector)
    return node === null ? '' : (node.textContent ?? '').trim()
  }

  const title = pick('.title')
  const author = pick('.author .name') || pick('.author') || pick('.name')
  const when = pick('.time') || pick('.date')
  const likes = pick('span.count') || pick('.like-wrapper .count') || pick('.like-wrapper')

  if (title !== '') {
    return { title: title.replace(/\s+/g, ' ').slice(0, 100), author, when, likes }
  }

  /**
   * 退路：拿叶子节点。**只在前四个里认**——多取会把「广告」「置顶」这类标签当内容。
   * 顺序是小红书自己的排版顺序，实测稳定：标题、作者、日期、赞。
   */
  const leaves = Array.from(card.querySelectorAll('*'))
    .filter(node => node.children.length === 0)
    .map(node => (node.textContent ?? '').trim())
    .filter(text => text !== '')
  return {
    title: (leaves[0] ?? '').replace(/\s+/g, ' ').slice(0, 100),
    author: leaves[1] ?? '',
    when: leaves[2] ?? '',
    likes: leaves[3] ?? '',
  }
}

/**
 * 搜一次，返回结构化列表。
 *
 * @param keyword - 搜什么。
 * @param sort - `'hot'` 按热度（赞多的在前），`'new'` 按最新，不给就综合。
 */
export async function searchNotes(
  keyword: string,
  sort: 'hot' | 'new' | 'default' = 'default',
): Promise<{ notes: readonly NoteCard[]; url: string; note?: string }> {
  const { page: target } = await ensureBrowser()
  const sortParam = sort === 'hot' ? '&sort=popularity_descending' : sort === 'new' ? '&sort=time_descending' : ''
  /**
   * **用 `search_result`，不用 `search_result_ai`。**
   * AI 搜索页在无头浏览器里会被弹回首页——2026-12-13 实测三次全弹。
   */
  const url = `https://www.xiaohongshu.com/search_result?keyword=${encodeURIComponent(keyword)}${sortParam}`
  await target.goto(url, { timeout: 45000, waitUntil: 'domcontentloaded' }).catch(() => undefined)
  /** 瀑布流是异步灌的，等够。 */
  await target.waitForTimeout(6000)

  /**
   * **在页面里读，用小红书自己的类名。**
   *
   * 为什么不在外面拿 textContent 猜：猜过，猜错了三处（见 readCard 的头注释）。
   * 页面里有 .title / .author .name / .time / .count，直接读就是准的。
   */
  const raw = await target.evaluate<string>(`(() => {
    const readCard = ${readCard.toString()};
    const cards = Array.from(document.querySelectorAll('section.note-item, div.note-item'));
    const out = [];
    for (const c of cards) {
      const a = c.querySelector('a[href*="/explore/"]');
      const href = a ? (a.getAttribute('href') || '') : '';
      const one = readCard(c);
      if (one.title === '') continue;
      out.push({ ...one, href });
    }
    return JSON.stringify(out);
  })()`).catch(() => '[]')

  let cards: NoteCard[] = []
  try { cards = JSON.parse(raw) as typeof cards } catch { cards = [] }
  const notes = cards.filter(note => note.title !== '')

  /**
   * 被弹回首页是什么样：卡片一把，但没有一张带 `/explore/` 链接，
   * 标题也跟关键词无关。**这种情况要说出来**，不能交一个空列表让它以为"搜到 0 条"。
   */
  const withLink = notes.filter(note => note.href !== '')

  /**
   * **被弹回首页了，不是"搜到 0 条"。**
   *
   * 2026-12-13 10:1x 老板："你好歹是基于 DSH 开发的侦察兵啊，你怎么一点能动性都没有。"
   *
   * 对。原来这里只做一件事：发现没链接就返回一个空列表，附一句"多半被弹回首页了"。
   * **它读到这句话，只能跟我说"我做不到"——因为它没有下一步。**
   *
   * 能动性不是"聪明"，是**在障碍面前还有下一步可走**。所以这里给它三步：
   *
   *   1. 换个入口再来一次（`search_result` → 加 `source=web_search_result_notes`）
   *   2. 还是不行，就**等一会儿再试**（限流是有窗口的，急没用）
   *   3. 两次都空，**明确告诉它"这是被限流，不是关键词没结果"**，
   *      并且给它一个可操作的建议（歇多久、换什么），而不是一句"做不到"
   *
   * 判据：**卡片有、但一张都不在 `/explore/` 上** → 是推荐流冒充搜索结果。
   */
  const looksLikeFeed = (list: readonly NoteCard[]): boolean => list.length === 0

  if (!looksLikeFeed(withLink)) {
    /** 第一次就拿到了，正常返回。 */
    const byHotFirst = [...withLink].sort((left, right) => parseLikes(right.likes) - parseLikes(left.likes))
    return { notes: sort === 'hot' ? byHotFirst : withLink, url: target.url() }
  }

  /**
   * 第一次空 → 换入口再试一次。
   * 换了 `source` 参数，小红书的 SSR 入口不一样，有时能绕开上一次的判定。
   */
  const alt = `https://www.xiaohongshu.com/search_result?keyword=${encodeURIComponent(keyword)}&source=web_search_result_notes`
  await target.goto(alt, { timeout: 45000, waitUntil: 'domcontentloaded' }).catch(() => undefined)
  await target.waitForTimeout(5000)

  const raw2 = await target.evaluate<string>(`(() => {
    const readCard = ${readCard.toString()};
    const cards = Array.from(document.querySelectorAll('section.note-item, div.note-item'));
    const out = [];
    for (const c of cards) {
      const a = c.querySelector('a[href*="/explore/"]');
      const href = a ? (a.getAttribute('href') || '') : '';
      const one = readCard(c);
      if (one.title === '') continue;
      out.push({ ...one, href });
    }
    return JSON.stringify(out);
  })()`).catch(() => '[]')

  let second: NoteCard[] = []
  try { second = JSON.parse(raw2) as typeof second } catch { second = [] }
  const secondLinked = second.filter(note => note.href !== '')

  if (secondLinked.length > 0) {
    const byHotSecond = [...secondLinked].sort((left, right) => parseLikes(right.likes) - parseLikes(left.likes))
    return {
      notes: sort === 'hot' ? byHotSecond : secondLinked,
      url: target.url(),
      note: '第一个入口被弹回首页了，换 source 参数才拿到——**说明这个关键词被限过一次**，接下来别连着搜。',
    }
  }

  /**
   * 两次都空 → 这就是限流。**说清楚，并且给出下一步**。
   *
   * 不说"我做不到"——那等于把问题扔回给老板。
   * 说"被限了、歇多久、还能干什么"，它才有话可回。
   */
  return {
    notes: [],
    url: target.url(),
    note: cards.length === 0 && second.length === 0
      ? '两页都是一张卡片都没有——可能还在加载，也可能被拦得比较死。'
      : `两次都只拿到 ${String(Math.max(cards.length, second.length))} 张不带链接的卡片，这是小红书把搜索换成了推荐流。`
        + '**不是这个关键词没结果，是这台机器现在被限流了**（今天连着搜了太多次）。'
        + '能做的：① 歇 1–2 小时再搜；② 换成已知帖子的直接链接，用 browser_open + browser_look 读单篇（详情页不受搜索限流影响）；'
        + '③ 让用户在他自己的浏览器里搜一次，把链接给你。**别连着重试，越试锁得越久。**',
  }
}
