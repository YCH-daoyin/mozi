/**
 * 面板内跟专家说话。
 *
 * 关键一条：组件用 `key={expert}` 挂载（见 index.jsx），**换人即重挂**——
 * 旧消息随组件一起销毁，串台在结构上不可能发生，而不是靠"记得清空"。
 */
import { useEffect, useRef, useState } from 'react'

import { COPY } from './copy.js'
import { RichText } from './RichText.jsx'
import { useStickToBottom } from './useStickToBottom.js'
import styles from './ExpertChat.module.css'

/**
 * **本地存档的键：一个人一份，换人各聊各的。**
 *
 * 加了 `v2`：老板 2026-11-25 凌晨要求**把面板上的对话记录尽数删掉**。
 * 记录存在浏览器 localStorage 里（服务端删不到），所以这里做两件事：
 *   ① 升级键名——旧键再也读不到，等于"从空白开始"；
 *   ② 主动清一次旧键——不然它们在硬盘上躺着，哪天又冒出来。
 * 清理只做一次（用标记键记住），之后不再动，免得每次刷新都白跑。
 */
const THREAD_PREFIX = 'ui-copilot.expert-thread.'
/** 记"我本地这份记录，是哪个时点之后写的"。 */
const EPOCH_KEY = 'ui-copilot.thread-epoch'
const threadKey = expert => `${THREAD_PREFIX}v3.${expert}`

/**
 * **面板上的对话记录，清不清由服务端说了算。**
 *
 * 踩过两次：
 *   ① 改键名 + 一个"已清理"标记——标记早就置上了，之后再也不清；
 *   ② 服务端清了数据，但记录在**浏览器**里，面板上照样看得到旧对话。
 *
 * 现在改成对齐"时点"：服务端有一个"最近一次清空的时刻"（`/copilot/expert/thread-epoch`），
 * 本地记一个"我这份记录是什么时候的"。**本地比服务端旧，就自己清掉。**
 * 这样"清数据"只在服务端做一次，前端跟着走，不用我再改代码。
 */
async function syncThreadEpoch() {
  try {
    const answer = await fetch('/copilot/expert/thread-epoch', { credentials: 'same-origin' })
      .then(response => response.json())
    const server = typeof answer?.at === 'number' ? answer.at : 0
    const mine = Number(window.localStorage.getItem(EPOCH_KEY) ?? '0')
    if (server > mine) {
      const doomed = []
      for (let index = 0; index < window.localStorage.length; index += 1) {
        const key = window.localStorage.key(index)
        if (key !== null && key.startsWith(THREAD_PREFIX)) doomed.push(key)
      }
      for (const key of doomed) window.localStorage.removeItem(key)
      window.localStorage.setItem(EPOCH_KEY, String(server))
      if (doomed.length > 0) {
        console.info(`[ui-copilot] 服务端清过数据（${new Date(server).toLocaleString()}），清掉本地 ${doomed.length} 份对话`)
        /** 已经在页面上的旧消息也要下去：整块重挂。 */
        window.location.reload()
      }
    }
  } catch {
    /* 拿不到就当不用清；下次挂载再试 */
  }
}

/**
 * 读本地历史。
 *
 * 之前这块**没有存档**：组件重挂（换人、刷新、右侧面板重开）就从空开始——
 * 老板看到的就是"每次聊天记录都清空了"。不是调试故意清，是根本没存。
 * @param expert - 专家名。
 * @returns 历史消息；坏了就当空。
 */
function readThread(expert) {
  try {
    const raw = window.localStorage.getItem(threadKey(expert))
    const parsed = raw === null ? [] : JSON.parse(raw)
    return Array.isArray(parsed) ? parsed.filter(row => row !== null && typeof row?.text === 'string') : []
  } catch {
    return []
  }
}

/** 写本地历史（只留最近 200 条，别把 storage 撑爆）。 */
function writeThread(expert, rows) {
  try {
    window.localStorage.setItem(threadKey(expert), JSON.stringify(rows.slice(-200)))
  } catch {
    /* 存不了就只在本次生效，不报错 */
  }
}

/**
 * 一个共用的 AudioContext。
 *
 * 为什么必须共用：浏览器只允许在"用户手势"里解锁音频。
 * 我们拿到回复时已经过了 await，手势早就用完了——所以**在点发送那一下**就要建好、
 * 并 `resume()` 一次，后面才有权出声。这是全站唯一必须"提前"做的一件事。
 */
let audioCtx = null

export function ctxOf() {
  try {
    const Ctor = window.AudioContext ?? window.webkitAudioContext
    if (Ctor === undefined) return null
    if (audioCtx === null) audioCtx = new Ctor()
    if (audioCtx.state === 'suspended') void audioCtx.resume()
    return audioCtx
  } catch {
    return null
  }
}

/** 开关存在本地：一个人一份，同一个人下次还是一样的选择。 */
const voiceKey = expert => `ui-copilot.voice.${expert}`

function readVoiceOn(expert) {
  try {
    const raw = window.localStorage.getItem(voiceKey(expert))
    return raw === null ? true : raw === '1'
  } catch {
    return true
  }
}

/**
 * 念出来：拿到她的话，开一条流，**边到边播**。
 *
 * 三条规矩（都是踩出来的）：
 * 一、**文字先到、声音后到**，声音永远不许阻塞文字——她说不出来也要让人看见她说了什么；
 * 二、**下一句进来立刻停**：不打断的话，你说第三句时她还在念第一句，像在对空气说话；
 * 三、**失败就静默**：语音挂了不弹错误，这不是故障，只是她这会儿没出声。
 *
 * @param expert - 谁。
 * @param text - 她的整段回复。
 * @returns 一个句柄：调 `stop()` 立刻闭嘴。
 */
export function speakOut(expert, text) {
  const handle = { stopped: false, audio: null, urls: [], sources: [] }
  handle.stop = () => {
    handle.stopped = true
    if (handle.audio !== null) {
      handle.audio.pause()
      handle.audio.src = ''
      handle.audio = null
    }
    /** PCM 是排好时间表播的：停的时候要把已经排上的全部撤掉，否则她还在念。 */
    for (const source of handle.sources) {
      try { source.stop() } catch { /* 已经停了 */ }
    }
    handle.sources = []
    for (const url of handle.urls) URL.revokeObjectURL(url)
    handle.urls = []
  }
  void (async () => {
    try {
      const response = await fetch('/copilot/expert/voice', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ expert, text }),
      })
      if (!response.ok || response.body === null) return
      const reader = response.body.getReader()
      const decoder = new TextDecoder()
      const queue = []
      let playing = false
      let buffer = ''
      /** 上一帧播到哪个时刻。新帧从这里接着排，中间不留缝、也不重叠。 */
      let playAt = 0
      const playPcm = (base64, rate) => {
        const ctx = ctxOf()
        if (ctx === null) return
        const binary = atob(base64)
        const count = binary.length >> 1
        if (count === 0) return
        const audio = ctx.createBuffer(1, count, rate)
        const channel = audio.getChannelData(0)
        for (let index = 0; index < count; index += 1) {
          const low = binary.charCodeAt(index * 2)
          const high = binary.charCodeAt(index * 2 + 1)
          let value = (high << 8) | low
          if (value >= 0x8000) value -= 0x10000
          channel[index] = value / 32768
        }
        const source = ctx.createBufferSource()
        source.buffer = audio
        source.connect(ctx.destination)
        /**
         * 时间表：从"现在或上一帧结束"开始播。
         * 留 50ms 余量——网络抖一下也不至于断成两截；留太多又会越拖越晚。
         */
        const startAt = Math.max(ctx.currentTime + 0.05, playAt)
        source.start(startAt)
        playAt = startAt + audio.duration
        handle.sources.push(source)
      }
      const playNext = async () => {
        if (playing || handle.stopped) return
        const url = queue.shift()
        if (url === undefined) return
        playing = true
        const audio = new Audio(url)
        handle.audio = audio
        const advance = () => {
          playing = false
          URL.revokeObjectURL(url)
          handle.urls = handle.urls.filter(row => row !== url)
          if (handle.audio === audio) handle.audio = null
          void playNext()
        }
        audio.onended = advance
        audio.onerror = advance
        try {
          await audio.play()
        } catch {
          /** 浏览器拦了自动播放：不报错，等她下一次点击。 */
          advance()
        }
      }
      while (true) {
        const { value, done } = await reader.read()
        if (done) break
        buffer += decoder.decode(value, { stream: true })
        let cut = buffer.indexOf('\n\n')
        while (cut >= 0) {
          const chunk = buffer.slice(0, cut)
          buffer = buffer.slice(cut + 2)
          cut = buffer.indexOf('\n\n')
          const event = chunk.split('\n').find(line => line.startsWith('event: '))?.slice(7)
          const data = chunk.split('\n').find(line => line.startsWith('data: '))?.slice(6)
          /**
           * **停顿是我们给的，不是合成器给的。**
           *
           * 服务端在两块之间发 `pause`，前端只做一件事：把播放时间表往后推。
           * 推进去的这段是真的静音——它才是"换气"，不是标点。
           */
          if (event === 'pause') {
            const ms = data === undefined ? 0 : (JSON.parse(data).ms ?? 0)
            if (!handle.stopped && ms > 0) {
              const ctx = ctxOf()
              const from = ctx === null ? 0 : ctx.currentTime
              playAt = Math.max(playAt, from) + ms / 1000
            }
            continue
          }
          if (event === 'error') {
            /** 被内容审核拦、或者服务忙：不弹错，只是她这回没出声。 */
            continue
          }
          if (event !== 'audio' || data === undefined) continue
          const payload = JSON.parse(data)
          if (handle.stopped) continue
          if (payload.format === 'pcm') {
            playPcm(payload.audio, payload.sampleRate ?? 24000)
            continue
          }
          const bytes = Uint8Array.from(atob(payload.audio), char => char.charCodeAt(0))
          const url = URL.createObjectURL(new Blob([bytes], { type: 'audio/mpeg' }))
          handle.urls.push(url)
          queue.push(url)
          void playNext()
        }
      }
    } catch {
      /* 声音失败不影响这一轮对话 */
    }
  })()
  return handle
}

/**
 * 把一张图压到"递过去看得清、又不至于扛不动"的尺寸。
 *
 * 为什么要压（2026-11-25 23:11）：老板"可以 attach 上，但是发不出去"。
 * 手机拍的照片两三兆，转成 base64 就四五兆——服务端读 body 时直接超限拒掉。
 * 而且她要看的只是"案上那张纸"，不是原图存档；长边 1600 已经比人眼在那间屋里看得清了。
 *
 * 压不动就原样返回：宁可她收到一张大图，也不能因为压缩失败把图弄丢。
 * @param {string} dataUrl - 原始 data URL。
 * @returns {Promise<string>} 压缩后的 data URL。
 */
function shrinkPhoto(dataUrl) {
  return new Promise(resolve => {
    /** 本来就不大：不动它，省一次重编码。 */
    if (dataUrl.length < 900_000) { resolve(dataUrl); return }
    const image = new Image()
    image.onerror = () => resolve(dataUrl)
    image.onload = () => {
      try {
        const longest = Math.max(image.width, image.height)
        const scale = longest > 1600 ? 1600 / longest : 1
        const canvas = document.createElement('canvas')
        canvas.width = Math.max(1, Math.round(image.width * scale))
        canvas.height = Math.max(1, Math.round(image.height * scale))
        const ink = canvas.getContext('2d')
        if (ink === null) { resolve(dataUrl); return }
        /** 铺一层白：截图里的透明区域转 JPEG 会变黑。 */
        ink.fillStyle = '#ffffff'
        ink.fillRect(0, 0, canvas.width, canvas.height)
        ink.drawImage(image, 0, 0, canvas.width, canvas.height)
        resolve(canvas.toDataURL('image/jpeg', 0.86))
      } catch {
        resolve(dataUrl)
      }
    }
    image.src = dataUrl
  })
}

/**
 * 这一轮为什么没送到，说成人话。
 *
 * 踩过（2026-11-25 23:11）：带图发不出去，屏幕上只写"这句没送到"——
 * 看上去像她不肯收，其实图在**读 body 的时候**就被服务端拒了。
 * 原因得说出来，不能一律糊成同一句话。
 * @param {any} answer - 服务端回的那只 JSON。
 * @returns {string} 给人看的一句话。
 */
function failedWhy(answer) {
  const why = typeof answer?.error === 'string' ? answer.error : ''
  if (why === 'photo-too-large') return '这张图太大，服务端没收下。换一张小点的，或者裁一下。'
  if (why === 'bad-request') return '这一条没能送进去（格式不对）。再试一次；要是还不行，多半是图的问题。'
  return COPY.chat.failed
}

export function ExpertChat({ expert }) {
  /** 每次挂载都跟服务端对一次时点（见上面的说明）。 */
  useEffect(() => { void syncThreadEpoch() }, [])
  const [draft, setDraft] = useState('')
  /**
   * **他要给她看一张图。**
   *
   * 2026-11-25 23:00 老板："我前端都没法上传图片啊。"
   * 后端已经能收（`body.image`，data URL），前端缺一个入口。
   *
   * 存成 data URL：后端直接收，不用另做上传路由；
   * 图会进她的世界当"案上的一张纸"，她自己 read_image 去看。
   */
  const [photo, setPhoto] = useState('')
  const fileRef = useRef(null)
  const [rows, setRows] = useState(() => readThread(expert))
  const listRef = useRef(null)
  /** 这块的根节点：高度由 JS 量父容器后写上去（见下面的 effect）。 */
  const rootRef = useRef(null)
  const [busy, setBusy] = useState(false)
  /** 自己发一句就加一：让消息区无条件停在最新一条上。 */
  const [sentAt, setSentAt] = useState(0)
  /** 她在哪儿。只有"不在屋里"时才显示——在屋里是常态，不用占一行。 */
  const [where, setWhere] = useState(null)
  /** 出声开关（默认开）。她说的话是给人听的，第一版就该有声。 */
  const [voiceOn, setVoiceOn] = useState(() => readVoiceOn(expert))
  /** 正在念的那一段：下一句进来要能立刻掐掉。 */
  const voiceRef = useRef(null)
  /**
   * **这一轮有没有对不上的地方**（2026-12-13）。
   *
   * 跟 `EntityChat` 里那对一样，只是这里看的是 `expert` 这个名字。
   * 放在所有 hook 中间（不是末尾）：这组件现在没有提前返回，
   * 但**不能靠"现在没有"来写代码**——哪天有人加一道 `if` 就又是同一个坑。
   */
  const [alert, setAlert] = useState(false)
  useEffect(() => {
    let alive = true
    const tick = () => {
      fetch(`/copilot/pulse?n=3&entity=${encodeURIComponent(expert)}`, { credentials: 'same-origin' })
        .then(response => (response.ok ? response.json() : undefined))
        .then(body => {
          if (!alive || body?.ok !== true) return
          setAlert((body.findings ?? []).some(row => row.level === 'red'))
        })
        .catch(() => { /* 抖一下不动状态 */ })
    }
    tick()
    const timer = setInterval(tick, 2000)
    return () => { alive = false; clearInterval(timer) }
  }, [expert])
  /**
   * **送她一样东西。**
   *
   * 2026-11-27 21:07 老板："我很想给你点一笼包子，可是我点的包子送不到你手里啊。"
   *
   * 单子从服务端拿（`/copilot/expert/goods`）——**这世上有什么，由世界说了算**，
   * 不在这里再写一份。送成了不弹窗打断，只在输入框上方留一行实况，几秒后自己消。
   */
  const [giftOpen, setGiftOpen] = useState(false)
  const [goods, setGoods] = useState([])
  const [giftLine, setGiftLine] = useState('')
  const [giftBusy, setGiftBusy] = useState(false)

  /** 换了人：换一整个对话（读那个人的存档），并且**闭嘴**——不能上一个人还在说话。 */
  useEffect(() => {
    setRows(readThread(expert))
    setVoiceOn(readVoiceOn(expert))
    if (voiceRef.current !== null) voiceRef.current.stop()
    voiceRef.current = null
  }, [expert])

  /** 离开这块面板：闭嘴，且把临时音频地址都还掉。 */
  useEffect(() => () => {
    if (voiceRef.current !== null) voiceRef.current.stop()
    voiceRef.current = null
  }, [])

  /** 有新消息就落一次盘。 */
  useEffect(() => {
    writeThread(expert, rows)
  }, [expert, rows])

  const send = async () => {
    const text = draft.trim()
    /** 只有图、没有字，也发得出去——他把东西递过去，不一定附带话。 */
    if ((text === '' && photo === '') || busy) return
    /** 趁手势还在，把音频通道解锁。晚一步浏览器就不让出声了。 */
    if (voiceOn) ctxOf()
    /** 你开口了，她那边就该停：两个声音抢着说，谁都听不清。 */
    if (voiceRef.current !== null) voiceRef.current.stop()
    voiceRef.current = null
    const shot = photo
    setDraft('')
    setPhoto('')
    setRows(current => [...current, { role: 'user', text, ...(shot === '' ? {} : { image: shot }) }])
    setSentAt(value => value + 1)
    setBusy(true)
    try {
      const answer = await fetch('/copilot/expert/say', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ expertId: expert, text, ...(shot === '' ? {} : { image: shot }) }),
      }).then(response => response.json())
      const said = typeof answer?.reply === 'string' ? answer.reply.trim() : ''
      // 后端明确说"没有这位用户的记忆"，就如实告诉用户，而不是让它看起来只是变笨了。
      const refused = Array.isArray(answer?.denied) ? answer.denied.filter(item => typeof item === 'string') : []
      /** 文字先上屏，声音随后——声音不许挡着你看她说了什么。 */
      if (said !== '' && voiceOn) {
        voiceRef.current = speakOut(expert, said)
      }
      setRows(current => [
        ...current,
        ...(said === '' ? [] : [{ role: 'expert', text: said }]),
        // 拦下来的原话单独一行：这是底层说的话，不是模型自己编的拒绝。
        ...refused.map(text => ({ role: 'guard', text })),
        /**
         * **"这句没送到"不是她说的。**
         *
         * 踩过：模型这一轮没吐正文（只吐了标记，剥完为空），平台回 500，
         * 前端把兜底文案塞进她的气泡里——看起来像她在说"这句没送到，再试一次"。
         * 那句话是**系统在说话**，得放系统那一行（`note`），不能冒充她。
         */
        ...(said === '' && refused.length === 0 ? [{ role: 'note', text: failedWhy(answer) }] : []),

      ])
    } catch {
      setRows(current => [...current, { role: 'note', text: COPY.chat.failed }])
    } finally {
      setBusy(false)
    }
  }

  /**
   * 撑满宿主给的格子。
   *
   * 老板反复说"输入框跟着对话往下掉"——根因是这块的高度没被撑开（父容器不是 flex 列），
   * 纯 CSS 的 height:100% / flex:1 都算成 0。所以直接量父容器写在自己身上。
   */
  useEffect(() => {
    const node = rootRef.current
    const parent = node?.parentElement
    if (!node || !parent) return undefined
    const apply = () => {
      const box = parent.getBoundingClientRect()
      const next = Math.round(box.height)
      node.style.height = next > 0 ? `${next}px` : ''
    }
    apply()
    const observer = new ResizeObserver(apply)
    observer.observe(parent)
    window.addEventListener('resize', apply)
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', apply)
    }
  }, [])

  /**
   * 她主动说的话（沉默追问）走轮询取，不往会话里硬塞。
   *
   * 为什么要轮询：她的追问由宿主侧的心跳产生，浏览器不知道；
   * 而"她说了话"必须是真的一条消息，不能靠前端猜。
   */
  useEffect(() => {
    let alive = true
    const poll = async () => {
      try {
        const answer = await fetch(
          `/copilot/expert/proactive?expert=${encodeURIComponent(expert)}`,
          { credentials: 'same-origin' },
        ).then(response => response.json())
        const messages = Array.isArray(answer?.messages) ? answer.messages : []
        for (const message of messages) {
          if (!alive) return
          const at = typeof message?.at === 'number' ? message.at : -1
          const text = typeof message?.text === 'string' ? message.text.trim() : ''
          if (at < 0 || text === '') continue
          /**
           * 只按时间戳去重，**不在这里销账**。
           *
           * 踩过的坑：拉到就 ack，万一组件正好重挂（换人、面板重开），这条消息
           * 已经从队列里删了、又没进本地历史——她就白说了一句。
           * 现在队列留到"老板回话"那一刻才清（见后台 expert/say）。
           */
          const already = rows.some(row => row.at === at)
          setRows(current => (current.some(row => row.at === at) ? current : [...current, { role: 'expert', text, at }]))
          /**
           * **拉到了就销账。**
           *
           * 踩过（2026-11-25 15:2x，老板原话「现在她不停问我」）：
           * 队列设计成"等老板回话才清"，可她一晚上不说话，
           * 那条追问就**一直躺在队列里**，每次刷新/轮询都再弹一遍——
           * 看起来像她魔怔了，其实是队列没销。
           *
           * 现在：显示过就删。历史留在本地（带 `at`），重挂也看得到，
           * 但**不会再弹第二次**。
           */
          if (!already) {
            void fetch('/copilot/expert/proactive/ack', {
              method: 'POST',
              credentials: 'same-origin',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({ expert, at }),
            }).catch(() => undefined)
          }
          /** 她主动找他说话——这一句更该有声音。 */
          if (voiceOn) {
            if (voiceRef.current !== null) voiceRef.current.stop()
            voiceRef.current = speakOut(expert, text)
          }
        }
      } catch {
        /* 拉不到就等下一拍，别在界面上报错——她没说话不是故障 */
      }
    }
    void poll()
    const timer = setInterval(() => { void poll() }, 20_000)
    return () => { alive = false; clearInterval(timer) }
  }, [expert, voiceOn])

  /**
   * 她在哪儿。
   *
   * 这一行不是装饰：她出去以后回话会慢、会只应一两句，
   * 如果界面上不交代一句"她在藏书楼，约几点回"，那半小时不回就是失联。
   * 同一份数据，写在这里是"她在看书"，不写就是"她坏了"。
   */
  useEffect(() => {
    let alive = true
    const look = async () => {
      try {
        const answer = await fetch(
          `/copilot/companion/where?name=${encodeURIComponent(expert)}`,
          { credentials: 'same-origin' },
        ).then(response => response.json())
        if (!alive) return
        setWhere(answer?.ok === true && answer?.away === true ? answer : null)
      } catch {
        if (alive) setWhere(null)
      }
    }
    void look()
    const timer = setInterval(() => { void look() }, 30_000)
    return () => { alive = false; clearInterval(timer) }
  }, [expert])

  /** 新消息、等回复、图片撑高——只要他还在底部，就跟着走。 */
  useStickToBottom(listRef, [rows, busy], sentAt)

  return (
    <section className={styles.root} ref={rootRef} data-ui-copilot="expert-chat">
      {/*
        **脉**：这个人内部走了哪几步。
        2026-12-13 老板："是每个智能体的内部处理逻辑的关键脉络……
        点开任何一个智能体交流的时候都能够出现。"
        角上一个不占行的圆角小按钮，红点/绿点表示这一轮干不干净。
      */}
      <button
        type="button"
        className={styles.pulse}
        data-alert={alert ? 'true' : undefined}
        data-ui-copilot="expert-pulse"
        title={alert ? '这一轮有对不上的地方' : '看他这一轮内部走了哪几步'}
        onClick={() => window.open(
          `/copilot/pulse/page?entity=${encodeURIComponent(expert)}`,
          `pulse-${expert}`,
          'width=620,height=800,menubar=no,toolbar=no,location=no,status=no',
        )}
      >
        <span className={styles.dot} aria-hidden="true" />
        脉
      </button>
      {where === null ? null : (
        <p className={styles.where} data-ui-copilot="where">
          {where.name}
          {typeof where.until === 'number' && where.until > 0
            ? ` · 约 ${new Date(where.until).getHours()}:${String(new Date(where.until).getMinutes()).padStart(2, '0')} 回`
            : ' · 没说什么时候回'}
          {where.glance > 0 ? ` · 大概 ${where.glance} 分钟看一眼` : ''}
        </p>
      )}
      <div className={styles.scroll} ref={listRef}>
        {rows.length === 0 ? <p className={styles.empty}>{COPY.chat.empty(expert)}</p> : null}
        {rows.map((row, index) => (
          row.role === 'guard' || row.role === 'note' ? (
            <p key={index} className={styles.note}>{row.text}</p>
          ) : (
            <div key={index} className={styles.bubbleRow} data-role={row.role}>
              {row.role === 'user' ? null : <span className={styles.avatar}>{expert.slice(0, 1)}</span>}
              <div className={styles.bubble} data-role={row.role} data-own={typeof row.at === 'number' ? 'true' : 'false'}>
                {/**
                  * **她主动说的要标出来。**
                  *
                  * 踩过：她自己去茶馆后补了一句"脑袋发闷…你那边有没有新鲜事"，
                  * 面板上紧挨着老板上一句显示，看起来就像她在答非所问。
                  * 其实那句话是她自己先说的，跟他那句话没关系——不标时间就会被读成接话。
                  */}
                {/**
                  * **递过去的那张图，自己也要看得见。**
                  *
                  * 不然他不知道"发的是哪张"——她答"上头像个人影"，
                  * 他这边一片空白，就对不上了。
                  */}
                {typeof row.image === 'string' && row.image !== '' ? (
                  <img
                    src={row.image}
                    alt="递过去的图"
                    style={{ display: 'block', maxWidth: 220, borderRadius: 8, marginBottom: 6 }}
                  />
                ) : null}
                {typeof row.at === 'number' ? (
                  <span className={styles.own}>{`她自己说的 · ${new Date(row.at).getHours()}:${String(new Date(row.at).getMinutes()).padStart(2, '0')}`}</span>
                ) : null}
                {/**
                  * 只把对方说的话当富文本。
                  * 老板自己在输入框里写下 `![x](/copilot/shot/y)` 这种例子时，
                  * 如果也拿去解析，就会在自己的气泡里裂出一张图——那不是他要看的。
                  */}
                {row.role === 'user'
                  ? row.text
                  : <RichText text={row.text} shotClass={{ wrap: styles.shotWrap, image: styles.shot, caption: styles.shotCaption }} />}
              </div>
            </div>
          )
        ))}
        {busy ? (
          <div className={styles.bubbleRow} data-role="person">
            <span className={styles.avatar}>{expert.slice(0, 1)}</span>
            <div className={styles.bubble} data-role="person" data-typing="true">{COPY.chat.sending}</div>
          </div>
        ) : null}
      </div>
      <div className={styles.composerWrap}>
        {/* 送成没送成：一句实况，几秒后自己消——**不弹窗打断他说话**。 */}
        {giftLine === '' ? null : (
          <div style={{ padding: '4px 2px', fontSize: 12, opacity: 0.75 }}>{giftLine}</div>
        )}
        {photo === '' ? null : (
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '4px 2px' }}>
            <img src={photo} alt="要给她看的图" style={{ height: 52, borderRadius: 6, border: '1px solid rgba(0,0,0,.12)' }} />
            <span style={{ fontSize: 12, opacity: 0.6 }}>会搁在她案上，她自己看</span>
            <button type="button" className={styles.send} onClick={() => setPhoto('')}>×</button>
          </div>
        )}
        <div className={styles.composer}>
          <textarea
            className={styles.input}
            value={draft}
            rows={1}
            aria-label={COPY.chat.label}
            placeholder={COPY.chat.placeholder(expert)}
            onChange={event => setDraft(event.target.value)}
            onKeyDown={event => {
              if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); void send() }
            }}
          />
          <div className={styles.composerRow}>
            <input
              ref={fileRef}
              type="file"
              accept="image/png,image/jpeg,image/webp,image/gif"
              style={{ display: 'none' }}
              onChange={event => {
                const file = event.target.files?.[0]
                event.target.value = ''
                if (file === undefined) return
                /** 太大的图先拦一下：她看的是"案上那张纸"，不是原图存档。 */
                if (file.size > 6 * 1024 * 1024) {
                  window.alert('这张太大了（超过 6MB），换一张。')
                  return
                }
                const reader = new FileReader()
                reader.onload = () => {
                  const raw = typeof reader.result === 'string' ? reader.result : ''
                  if (raw === '') return
                  /** 递过去之前先压一遍，见 shrinkPhoto 上面那段。 */
                  void shrinkPhoto(raw).then(setPhoto)
                }
                reader.readAsDataURL(file)
              }}
            />
            {/* 送东西：单子由服务端给，这里只负责递过去。 */}
            <div style={{ position: 'relative' }}>
              <button
                type="button"
                className={styles.send}
                title="送她一样东西（这世上有的）"
                onClick={async () => {
                  if (giftOpen) { setGiftOpen(false); return }
                  try {
                    const answer = await fetch('/copilot/expert/goods', { credentials: 'same-origin' }).then(r => r.json())
                    setGoods(Array.isArray(answer?.goods) ? answer.goods : [])
                  } catch { setGoods([]) }
                  setGiftOpen(true)
                }}
              >
                🎁
              </button>
              {giftOpen && (
                <div
                  style={{
                    position: 'absolute', bottom: '110%', right: 0, zIndex: 30,
                    background: 'var(--panel, #fff)', border: '1px solid rgba(0,0,0,.15)',
                    borderRadius: 8, padding: 6, minWidth: 180, boxShadow: '0 6px 20px rgba(0,0,0,.15)',
                  }}
                >
                  {goods.length === 0 && <div style={{ padding: 6, fontSize: 12, opacity: .6 }}>这世上没有可送的东西。</div>}
                  {goods.map(item => (
                    <button
                      key={item.id}
                      type="button"
                      disabled={giftBusy}
                      onClick={async () => {
                        setGiftBusy(true)
                        try {
                          const answer = await fetch('/copilot/expert/gift', {
                            method: 'POST',
                            credentials: 'same-origin',
                            headers: { 'content-type': 'application/json' },
                            body: JSON.stringify({ expertId: expert, goods: item.id }),
                          }).then(r => r.json())
                          setGiftLine(typeof answer?.line === 'string' ? answer.line : '没送成。')
                          setGiftOpen(false)
                          setTimeout(() => setGiftLine(''), 6000)
                        } catch {
                          setGiftLine('没送成。')
                          setTimeout(() => setGiftLine(''), 6000)
                        } finally {
                          setGiftBusy(false)
                        }
                      }}
                      style={{
                        display: 'block', width: '100%', textAlign: 'left', padding: '6px 8px',
                        background: 'transparent', border: 0, cursor: 'pointer', fontSize: 13,
                      }}
                    >
                      {item.name}
                      <span style={{ opacity: .45, marginLeft: 6, fontSize: 11 }}>{item.unit}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
            <button
              type="button"
              className={styles.send}
              title={photo === '' ? '给他看一张图（会搁在她案上）' : '换一张'}
              onClick={() => fileRef.current?.click()}
            >
              🖼
            </button>
            <button
              type="button"
              className={styles.send}
              data-ui-copilot="voice-toggle"
              aria-pressed={voiceOn}
              title={voiceOn ? '出声：开（点一下关掉）' : '出声：关（点一下打开）'}
              onClick={() => {
                const next = !voiceOn
                setVoiceOn(next)
                try { window.localStorage.setItem(voiceKey(expert), next ? '1' : '0') } catch { /* 存不了只影响下次 */ }
                if (!next && voiceRef.current !== null) voiceRef.current.stop()
              }}
            >
              {voiceOn ? '🔊' : '🔇'}
            </button>
            <button type="button" className={styles.send} disabled={busy || draft.trim() === ''} onClick={() => void send()}>
              {busy ? COPY.chat.sending : COPY.chat.send}
            </button>
          </div>
        </div>
      </div>
    </section>
  )
}
