/**
 * 让气泡里能贴图。
 *
 * 为什么只认图片、不认整套 markdown：这段文字是模型说的话，平台不该替它排版、
 * 也不该解释它的意思。唯一必须支持的是"她真把图抓回来了、让人看得见"——
 * 那就是 `![说明](地址)`。地址是同源的 `/copilot/shot/<文件名>` 时，浏览器会
 * 自带登录 cookie 直接取字节，不需要前端另外发请求。
 */

/** `![说明](地址)`；地址里不允许空白，避免把半句话吃进图片语法。 */
const IMAGE = /!\[([^\]]*)\]\(([^)\s]+)\)/g

/**
 * 把"机器上的绝对路径"换回面板地址。
 *
 * agent 手里是文件系统，它很自然就写 `/home/…/shots/a.jpg`——那条路径在老板的
 * 浏览器里是打不开的（浏览器只知道 http）。这里做一层归一：只要落在某人的
 * `shots/` 目录里，就换成本服务的 `/copilot/shot/<文件名>`。
 * 这一步不改它说的话，只把地址改成能打开的那个。
 */
function toShotSrc(raw) {
  const src = raw.replace(/^</, '').replace(/>$/, '')
  if (src.startsWith('/copilot/shot/')) return src
  const hit = /(?:^|\/)shots\/([A-Za-z0-9][A-Za-z0-9._-]*)$/.exec(src)
  return hit === null ? src : `/copilot/shot/${hit[1]}`
}

export function RichText({ text, shotClass }) {
  const value = typeof text === 'string' ? text : ''
  const parts = []
  let last = 0
  let match
  IMAGE.lastIndex = 0
  while ((match = IMAGE.exec(value)) !== null) {
    if (match.index > last) parts.push({ kind: 'text', value: value.slice(last, match.index) })
    parts.push({ kind: 'image', alt: match[1], src: toShotSrc(match[2]) })
    last = match.index + match[0].length
  }
  if (last < value.length) parts.push({ kind: 'text', value: value.slice(last) })
  if (parts.length <= 1 && (parts[0]?.kind ?? 'text') === 'text') return value
  return (
    <>
      {parts.map((part, index) => (part.kind === 'image'
        ? (
          <a key={index} className={shotClass.wrap} href={part.src} target="_blank" rel="noreferrer">
            {/**
              * 说明只写在 alt 上，不在图下面再印一遍。
              * 之前两处都写，图一裂就出现"83射雕黄蓉剧照甲83射雕黄蓉剧照甲"这种重影。
              */}
            <img className={shotClass.image} src={part.src} alt={part.alt} loading="lazy" />
          </a>
        )
        : <span key={index}>{part.value}</span>))}
    </>
  )
}
