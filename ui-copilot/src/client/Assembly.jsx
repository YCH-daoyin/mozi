/**
 * The assembly line's first real screen: pick a job, pick a memory engine.
 *
 * The interesting part is not the two columns — it is that the **refusal comes from
 * the server**. This component renders `verdict`; it never decides whether an engine
 * may be attached. A disabled button is a suggestion; a 409 with a sentence is a rule.
 *
 * The migration notice exists because swapping engines is the one action here that can
 * cost something a user cannot get back: a companion's month of emotional memories.
 *
 * @module dsh-plugin-ui-copilot/client/assembly
 */

import { useCallback, useEffect, useState } from 'react'

import { COPY } from './copy.js'
import styles from './Assembly.module.css'

/** What the factory returns for one attach attempt. */
async function attach({ purpose, provider, previous }) {
  let response
  try {
    response = await fetch('/copilot/factory/attach', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ purpose, provider, previous }),
    })
  } catch {
    return { ok: false, code: 'unknown', detail: COPY.assembly.errors.unknown }
  }
  let body
  try {
    body = await response.json()
  } catch {
    return { ok: false, code: 'unknown', detail: COPY.assembly.errors.unknown }
  }
  return body
}

/** Read what is mounted, and which jobs exist. */
function useFactory() {
  const [facts, setFacts] = useState(undefined)
  useEffect(() => {
    let alive = true
    fetch('/copilot/factory/providers', { credentials: 'same-origin' })
      .then(response => (response.ok ? response.json() : undefined))
      .then(body => { if (alive && body?.ok === true) setFacts(body) })
      .catch(() => { /* the line stays empty, and says so */ })
    return () => { alive = false }
  }, [])
  return facts
}

/**
 * The line.
 *
 * @param root0 - props.
 * @param root0.onStore - back to the shop.
 * @returns the assembly screen.
 */
/** 会碰到文件的工具：勾了它们，就必须能限定范围。 */
const FILE_TOOLS = ['read', 'write', 'edit', 'glob', 'grep', 'working_directory']

export function Assembly({ onStore, sessionId }) {
  const facts = useFactory()
  const [provider, setProvider] = useState('mem-sqlite')
  /**
   * 七层里由老板填的那几项。
   *
   * 陪人的必须能定性别/名字/年龄/性格/风格——不给这些，造出来的就是上个世纪的木偶。
   * 其余人名字可空，年龄性别不填就不写进人设（不编）。
   */
  const [form, setForm] = useState({
    name: '', gender: '', age: '', temperament: '', style: '', background: '',
    /* 陪人型专有：写不出来就留空，平台不猜。 */
    core: '', never: '', voiceDetail: '', signatures: '', relationLines: '', attachment: '',
    /** 能力包 id（读写文件/上网/跑命令…），不是工具名 */
    packs: ['files'],
    /** 文件范围（只对"读写文件"有效） */
    pathScope: '',
    /** 跑命令：ask / allow / deny */
    shellPolicy: 'ask',
    roleId: 'admin',
    /** 干活还是陪人：决定走哪条循环。 */
    purpose: 'work',
    /** 记性的三根旋钮（空 = 按预设）。 */
    memory: { remember: '', mentionOld: '', fade: '' },
    /** 武功：选哪几手（id）。 */
    skills: [],
  })
  /**
   * 定制方式：**二选一**。
   *
   * 普通：按用处选包（说人话）；高级：对着真实工具表逐件勾。
   * 它是"更上一层"的选择，不是能力层里的一个开关——
   * 所以两种模式的内容互斥，切换后只显示一种。
   */
  const [mode, setMode] = useState(() => {
    /**
     * 记住上次的选择。
     * 老板用惯了"逐件选"，下次进来还该是逐件选——每次都要重新点一次，
     * 就会以为"高级那套又丢了"（这误会已经发生过）。
     */
    try {
      const saved = window.localStorage.getItem('ui-copilot.hands-mode')
      return saved === 'advanced' ? 'advanced' : 'normal'
    } catch { return 'normal' }
  })
  const chooseMode = next => {
    setMode(next)
    try { window.localStorage.setItem('ui-copilot.hands-mode', next) } catch { /* 存不了就只在本次生效 */ }
    /**
     * 切到"逐件选"之后，**把用户带到能看到结果的地方**。
     *
     * 之前只改了状态：按钮高亮了，可能力层是收起的（默认展开的是"本体"），
     * 页面看上去一点没变——用户会以为"点了没用"（这次就发生了）。
     * 所以：切模式 = 展开能力层 + 滚到它。切换只是手段，看见才是目的。
     */
    if (next === 'advanced') {
      // 就在层里点，不需要再"展开"；滚到工具列表开头，别让人以为自己点空了
      window.setTimeout(() => {
        document.querySelector('[data-layer="hands"] [class*="advancedGroup"]')
          ?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
      }, 150)
    }
  }
  /** 高级：逐件选装的底层工具（只在高级模式下生效）。 */
  const [picked, setPicked] = useState([])
  const [shelf, setShelf] = useState(null)

  /** 八层手风琴：点开哪一层（默认第一层）。 */
  const [openLayer, setOpenLayer] = useState('identity')
  const setField = (key, value) => setForm(current => ({ ...current, [key]: value }))
  /** 蓝图：七层的定义（谁填、缺了会怎样）。 */
  const [blueprint, setBlueprint] = useState(undefined)
  /** P0 2026-12-15：后厂墙上挂着的单子（鲁班开出去的未结定制单）。 */
  const [wallOrders, setWallOrders] = useState([])
  const [orderId, setOrderId] = useState('')
  useEffect(() => {
    let alive = true
    fetch('/copilot/factory/orders', { credentials: 'same-origin' })
      .then(response => (response.ok ? response.json() : undefined))
      .then(body => { if (alive && body?.ok === true && Array.isArray(body.orders)) setWallOrders(body.orders) })
      .catch(() => { /* 墙是空的，不挡干活 */ })
    return () => { alive = false }
  }, [])
  useEffect(() => {
    fetch('/copilot/factory/blueprint', { credentials: 'same-origin' })
      .then(r => r.json())
      .then(body => { if (body?.ok === true) setBlueprint(body) })
      .catch(() => undefined)
  }, [])
  /**
   * 兵器架：**运行时**读宿主的工具表，不写死。
   *
   * 打开"高级"才拉，省一次请求。拉失败就把话说清楚——
   * 上一版漏了这段 effect，界面永远停在"正在读"，等于按钮是死的。
   */
  useEffect(() => {
    /**
     * 默认就拉一次：按钮上要写"这台机器装了 45 件"。
     * 之前是点开才拉，按钮上只能写"…"——老板看见的是"装了省略号"，
     * 会以为我们没数清楚。
     */
    if (shelf !== null && shelf.complete !== false) return
    let alive = true
    let attempt = 0
    /**
     * 首次可能拿到**不完整**的清单：刚重启时宿主还没有主会话，
     * 我们能看到的只有插件自己注册的那十几件（`complete=false`）。
     * 一次拉不到就再试——比在界面上写"这台机器只有 13 件"诚实得多。
     */
    const load = () => {
      attempt += 1
      fetch('/copilot/factory/tools', { credentials: 'same-origin' })
        .then(response => response.json())
        .then(body => {
          if (!alive) return
          if (body?.ok === true) {
            setShelf(body)
            if (body.complete === false && attempt < 4) setTimeout(() => { if (alive) load() }, 1200)
          } else {
            setShelf({ ok: false, complete: false, count: 0, tools: [], failed: true })
          }
        })
        .catch(() => { if (alive) setShelf({ ok: false, complete: false, count: 0, tools: [], failed: true }) })
    }
    load()
    return () => { alive = false }
  }, [mode, shelf])
  const [verdict, setVerdict] = useState({ ok: true })
  const [confirmed, setConfirmed] = useState(false)

  const providers = facts?.providers ?? []

  /**
   * Ask the server before showing anything optimistic.
   *
   * Local state is updated **after** the answer, so the red state can never exist in
   * the UI while the server would have accepted it, or vice versa.
   */
  const check = useCallback(async next => {
    const answer = await attach({
      purpose: form.purpose,
      provider: next.provider ?? provider,
      previous: next.previous,
    })
    setVerdict(answer)
    setConfirmed(false)
  }, [form.purpose, provider])

  useEffect(() => { void check({}) }, [check])

  const save = async () => {
    const answer = await attach({ purpose: form.purpose, provider, previous: undefined })
    setVerdict(answer)
    if (answer.ok === true) {
      console.log('[ui-copilot] assemble ok', { purpose: form.purpose, provider })
    }
  }

  const [shipped, setShipped] = useState(undefined)
  /** 打开的装甲详情（只读）。`undefined` = 关着。 */
  const [rules, setRules] = useState(undefined)
  /** 规则多起来就必须能筛；默认全部。 */
  const [ruleFilter, setRuleFilter] = useState('all')
  const blocked = verdict.ok === false
  const needsConfirmation = verdict.migration?.lossy === true && !confirmed

  return (
    <div className={styles.root} data-ui-copilot="assembly">
      <header className={styles.head}>
        <h1 className={styles.title}>{COPY.assembly.title}</h1>
        <p className={styles.intro}>{COPY.assembly.intro}</p>
      </header>

      {wallOrders.length === 0 ? null : (
        <section className={styles.block} data-ui-copilot="assembly-orders">
          <h2 className={styles.label}>墙上挂着的单子（鲁班开出来的）</h2>
          <ul className={styles.rulesList}>
            {wallOrders.map(order => (
              <li key={order.id}>
                <button
                  type="button"
                  className={orderId === order.id ? styles.layerHead : styles.ghost}
                  data-on={orderId === order.id ? 'true' : 'false'}
                  onClick={() => {
                    const next = orderId === order.id ? '' : order.id
                    setOrderId(next)
                    if (next !== '') {
                      /** 按单开工：把原话与必须条件预填进草稿（能猜的才猜，猜不到留空让老板改）。 */
                      const blob = `${order.want ?? ''} ${Array.isArray(order.must) ? order.must.join(' ') : ''}`
                      const guessPacks = []
                      if (/文件|合同|周报|读写/.test(blob)) guessPacks.push('files')
                      if (/上网|网页|搜资料/.test(blob)) guessPacks.push('web')
                      if (/任务板|开任务|调度/.test(blob)) guessPacks.push('tasks')
                      if (/引荐/.test(blob)) guessPacks.push('handoff')
                      setForm(prev => ({
                        ...prev,
                        background: prev.background.trim() === '' ? `${order.want}${Array.isArray(order.must) && order.must.length > 0 ? '｜必须：' + order.must.join('；') : ''}` : prev.background,
                        purpose: /陪人|陪我说话|陪伴/.test(blob) ? 'companion' : prev.purpose,
                        roleId: /只读|只看|只查不改|不能改|不准动/.test(blob) ? 'viewer' : (/每件.*问|先问/.test(blob) ? 'operator' : prev.roleId),
                        packs: guessPacks.length > 0 ? guessPacks : prev.packs,
                      }))
                    }
                  }}
                >
                  {orderId === order.id ? '已选中这单：' : '按这单开工：'}{order.want}
                  {Array.isArray(order.must) && order.must.length > 0 ? `（必须：${order.must.join('；')}）` : ''}
                </button>
              </li>
            ))}
          </ul>
          {orderId === '' ? null : <p className={styles.note}>照单造好、出厂成功后，这张单子会结掉（done）。</p>}
        </section>
      )}





      {/* 八层：一层一行，**点开才展开这一层的选项**；每层先说人话，再说专业口径。 */}
      {blueprint === undefined ? null : (
        <section className={styles.block} data-ui-copilot="assembly-layers">
          <h2 className={styles.label}>这具人是怎么装起来的（{blueprint.layers.length} 层）</h2>
          <p className={styles.intro}>点开哪一层就配哪一层。灰色的是出厂自带、关不掉；蓝色是你定；绿色是你挑。</p>

          <ol className={styles.layers}>
            {blueprint.layers.map(layer => {
              const isOpen = openLayer === layer.id
              /**
               * 这一层**做完没有**。
               *
               * 只认"必填的都填了"：名字、性格、手、边界。
               * 其余层（武功/记性/身外）本来就是可以空着的，不能因为空着就卡住后面。
               */
              const layerDone = id => {
                if (id === 'identity') return form.name.trim() !== ''
                if (id === 'persona') return form.temperament !== ''
                if (id === 'hands') return form.packs.length > 0 || picked.length > 0
                if (id === 'boundary') return form.roleId !== ''
                return true
              }
              /**
               * 上面的没选好，下面的不开放。
               * 依赖写在层定义里（后端），界面只照着判——口径只有一处。
               */
              const missing = (layer.requires ?? []).filter(need => !layerDone(need))
              const unlocked = missing.length === 0
              const missingNames = missing.map(id => (blueprint.layers.find(row => row.id === id)?.name ?? id))
              /** 层头摘要：不开也能一眼看到这层现在是什么。 */
              const summary = (() => {
                if (layer.id === 'identity') return [form.name || '（没起名字）', form.gender === 'female' ? '女' : form.gender === 'male' ? '男' : '', form.age === '' ? '' : `${form.age}岁`].filter(Boolean).join(' · ')
                if (layer.id === 'persona') {
                  const t = { warm: '热心肠', dry: '直脾气', calm: '稳当', playful: '爱逗', strict: '较真' }[form.temperament] ?? '（没选性格）'
                  const st = { short: '短句', story: '爱打比方', formal: '正式', street: '街面口气' }[form.style] ?? ''
                  return [t, st].filter(Boolean).join(' · ')
                }
                if (layer.id === 'hands') {
                  const names = form.packs.map(id => (blueprint.handPacks ?? []).find(pack => pack.id === id)?.label ?? id)
                  return names.length === 0 ? '（只会说话）' : names.join(' · ')
                }
                if (layer.id === 'skill') {
                  const names = form.skills.map(id => (layer.fields[0]?.options ?? []).find(option => option.value === id)?.label ?? id)
                  return names.length === 0 ? '（还没教他手艺）' : names.join(' · ')
                }
                if (layer.id === 'boundary') {
                  const picked = layer.fields[0]?.options?.find(option => option.value === form.roleId)
                  return picked?.label ?? form.roleId
                }
                if (layer.id === 'memory') {
                  const preset = form.purpose === 'companion' ? '陪伴型' : '干活型'
                  const knob = form.memory.remember === 'most' ? '尽量都记' : '只记要紧的'
                  return `${preset} · ${knob}`
                }
                if (layer.id === 'state') return '情绪 + 困意（平台算）'
                return '归谁 · 班表 · 钱 · 履历（用出来）'
              })()

              return (
                <li key={layer.id} className={styles.layer} data-filling={layer.filling} data-layer={layer.id} data-open={isOpen ? 'true' : 'false'}>
                  <button
                    type="button"
                    className={styles.layerHead}
                    data-locked={unlocked ? 'false' : 'true'}
                    disabled={!unlocked}
                    title={unlocked ? undefined : `先完成：${missingNames.join('、')}`}
                    onClick={() => setOpenLayer(isOpen ? '' : layer.id)}
                  >
                    <span className={styles.layerNo}>{layer.order}</span>
                    <span className={styles.layerName}>{layer.name}</span>
                    <span className={styles.layerTag} data-filling={layer.filling}>
                      {layer.filling === 'required' ? '出厂自带' : layer.filling === 'choose' ? '你定' : '你挑'}
                    </span>
                    <span className={styles.layerSummary}>
                      {unlocked ? summary : `先完成「${missingNames.join('、')}」`}
                    </span>
                    <span className={styles.layerChevron}>{isOpen ? '收起' : '设置'}</span>
                  </button>

                  {isOpen ? (
                    <div className={styles.layerBody}>
                      <p className={styles.layerWhat}>{layer.what}</p>
                      <p className={styles.layerOwner}>{layer.owner} · 缺了会怎样：{layer.ifMissing}</p>

                      {layer.id === 'identity' ? (
                        <div className={styles.fields}>
                          <label className={styles.field}>
                            <span>名字</span>
                            <input value={form.name} placeholder="给她/他起个名字" onChange={event => setField('name', event.target.value)} />
                          </label>
                          <label className={styles.field}>
                            <span>性别</span>
                            <select value={form.gender} onChange={event => setField('gender', event.target.value)}>
                              <option value="">不指定</option>
                              <option value="female">女</option>
                              <option value="male">男</option>
                              <option value="neutral">中性</option>
                            </select>
                          </label>
                          <label className={styles.field}>
                            <span>年龄</span>
                            <input value={form.age} inputMode="numeric" placeholder="比如 26" onChange={event => setField('age', event.target.value.replace(/[^0-9]/g, ''))} />
                          </label>
                          {/*
                            这一项决定他走哪条循环，比姓名更要紧：
                            干活的被叫一次动一次；陪人的有心跳、会自己判断该不该开口。
                          */}
                          <label className={`${styles.field} ${styles.wide}`}>
                            <span>他是干什么的</span>
                            <select value={form.purpose} onChange={event => setField('purpose', event.target.value)}>
                              <option value="work">干活 —— 领活、办完、交差</option>
                              <option value="companion">陪人 —— 有心跳，该不该开口由他自己判断</option>
                            </select>
                          </label>
                        </div>
                      ) : null}

                      {layer.id === 'persona' ? (
                        <div className={styles.fields}>
                          <label className={styles.field}>
                            <span>性格</span>
                            <select value={form.temperament} onChange={event => setField('temperament', event.target.value)}>
                              <option value="">选一个</option>
                              <option value="warm">热心肠（先接情绪）</option>
                              <option value="dry">直脾气（先说结论）</option>
                              <option value="calm">稳当</option>
                              <option value="playful">爱逗（会抬杠）</option>
                              <option value="strict">较真（认规矩）</option>
                            </select>
                          </label>
                          <label className={styles.field}>
                            <span>说话风格</span>
                            <select value={form.style} onChange={event => setField('style', event.target.value)}>
                              <option value="">选一个</option>
                              <option value="short">短句、少废话</option>
                              <option value="story">爱打比方、讲故事</option>
                              <option value="formal">正式、书面</option>
                              <option value="street">街面上说话的口气</option>
                            </select>
                          </label>
                          <label className={`${styles.field} ${styles.wide}`}>
                            <span>一句话来历</span>
                            <input value={form.background} placeholder="比如：在仓库干了七年，最怕对不上账" onChange={event => setField('background', event.target.value)} />
                          </label>
                          {/*
                            **以下六项只有"陪人"才出现。**
                            干活型选个性格原型就够了——他主要是办事，不是做人。
                            陪人型的分寸长在句子里：妲己的"你退她不退，往前半步，
                            说一句别的事"，五个性格下拉框里挑不出来。

                            都用多行框：一行一条，写完一眼能看出有几条。
                            写不出来的行平台不猜（见 packFromLayers），所以宁可写具体。
                          */}
                          {form.purpose === 'companion' ? (
                            <>
                              <label className={`${styles.field} ${styles.wide}`}>
                                <span>她最在乎什么（一行一条，写成"她要什么、为什么"）</span>
                                <textarea
                                  rows={3}
                                  value={form.core ?? ''}
                                  placeholder={'她先动手，不是等你来——这是她的乐子，不是她的活儿'}
                                  onChange={event => setField('core', event.target.value)}
                                />
                              </label>
                              <label className={`${styles.field} ${styles.wide}`}>
                                <span>她绝不做的事（一行一条，写具体动作，别写大词）</span>
                                <textarea
                                  rows={3}
                                  value={form.never ?? ''}
                                  placeholder={'端着。她要什么就伸手，不绕弯子'}
                                  onChange={event => setField('never', event.target.value)}
                                />
                              </label>
                              <label className={`${styles.field} ${styles.wide}`}>
                                <span>说话的样子（句子长短、气声、停顿、比喻取材、口头禅、禁忌）</span>
                                <textarea
                                  rows={3}
                                  value={form.voiceDetail ?? ''}
                                  placeholder={'短，软，气声多。一句话常常只走一半，剩下用眼睛和一个手上的动作补。'}
                                  onChange={event => setField('voiceDetail', event.target.value)}
                                />
                              </label>
                              <label className={`${styles.field} ${styles.wide}`}>
                                <span>情境签名（一行一条：什么场面 → 她怎么做）</span>
                                <textarea
                                  rows={4}
                                  value={form.signatures ?? ''}
                                  placeholder={'你退 → 她不退，往前半步，说一句关于别的事的话\n你说"别这样" → 不松手，低头看一眼："你手没动啊"'}
                                  onChange={event => setField('signatures', event.target.value)}
                                />
                              </label>
                              <label className={`${styles.field} ${styles.wide}`}>
                                <span>关系四档的分寸（一行一档：档名：可以…；不要…）</span>
                                <textarea
                                  rows={4}
                                  value={form.relationLines ?? ''}
                                  placeholder={'熟了：可以碰你的袖子、把杯子递到你嘴边；不要说自己的事\n有疙瘩：可以忽然不笑了、起身；不要吵、不要解释、不要求和'}
                                  onChange={event => setField('relationLines', event.target.value)}
                                />
                              </label>
                              <label className={styles.field}>
                                <span>她怎么依附人</span>
                                <select value={form.attachment ?? ''} onChange={event => setField('attachment', event.target.value)}>
                                  <option value="">选一个</option>
                                  <option value="secure">踏实（你走开一会儿，她不会慌）</option>
                                  <option value="anxious">怕被丢下（你冷淡半句，她反复想）</option>
                                  <option value="avoidant">怕被贴近（你一热，她先退半步）</option>
                                </select>
                              </label>
                            </>
                          ) : null}
                        </div>
                      ) : null}

                      {/* 手：按"能干什么"选；危险的那只标出来；读写文件要定范围 */}
                      {/*
                        手怎么选，是**先定方式**，再定内容。
                        普通定制：按"能干什么"选包（说人话）；
                        高级定制：对着这台机器真实的工具表逐件勾。
                        两者**互斥**——同一条授权通道，不该出现"包和单件叠着算"的含糊账。
                      */}
                      {layer.id === 'hands' ? (
                        <div className={styles.packs}>
                          {/*
                            定制方式放在**这一层里面**：点开能力层，先看到"按用处选 / 逐件选"，
                            选完下面才是具体内容。
                            放外层时它离使用场景太远——人点开能力只想配方子，不会回头看顶部。
                          */}
                          <div className={styles.modeRow} data-ui-copilot="hands-mode">
                            <button
                              type="button"
                              className={styles.modeButton}
                              data-mode="normal"
                              data-on={mode === 'normal' ? 'true' : 'false'}
                              onClick={() => chooseMode('normal')}
                            >
                              按用处选
                              <span className={styles.modeNote}>7 个包，说人话</span>
                            </button>
                            <button
                              type="button"
                              className={styles.modeButton}
                              data-mode="advanced"
                              data-on={mode === 'advanced' ? 'true' : 'false'}
                              onClick={() => chooseMode('advanced')}
                            >
                              逐件选
                              <span className={styles.modeNote}>
                                {shelf === null ? '正在读工具表…' : `这台机器 ${shelf.count ?? 0} 件工具`}
                              </span>
                            </button>
                          </div>

                          {mode === 'normal' ? (
                            <>
                              {(blueprint.handPacks ?? []).map(pack => {
                                const always = pack.id === 'speak'
                                const available = pack.available !== false
                                // 装了 ≠ 放行。两件事分开说，别把"策略没放行"说成"机器没装"。
                                const policy = pack.policy ?? 'allowed'
                                const checked = always || form.packs.includes(pack.id)
                            /** 环境挡着（例如沙箱起不来）：不是没装，也不是没放行。 */
                            const envBlocked = pack.envBlocked ?? null
                                return (
                                  <label key={pack.id} className={styles.pack} data-risk={pack.risk} data-checked={checked ? 'true' : 'false'} data-unavailable={available ? 'false' : 'true'}>
                                    <input
                                      type="checkbox"
                                      checked={checked}
                                      /*
                                        只有"这台机器没装"才不可勾。
                                        "策略没放行"不该剥夺选择——勾了，出厂时会按边界档位
                                        给它配一条专属规矩（直接办＝allow，先问我＝ask）。
                                      */
                                      disabled={always || !available}
                                      onChange={() => setField('packs', checked ? form.packs.filter(id => id !== pack.id) : [...form.packs, pack.id])}
                                    />
                                    <span className={styles.packName}>{pack.label}</span>
                                    {pack.risk === 'high' ? <span className={styles.packRisk}>危险</span> : null}
                                    {pack.risk === 'medium' ? <span className={styles.packRisk} data-risk="medium">要边界</span> : null}
                                    <span className={styles.packMeans}>
                                      {available === false
                                        ? `这台机器没装这项能力（${pack.tools.join('、')}）`
                                        : policy === 'denied'
                                          ? `${pack.means}（出厂时按你的边界档位配好权限）`
                                          : policy === 'ask'
                                            ? `${pack.means}（每次动手会先问我）`
                                            : pack.means}
                                  {envBlocked === null ? null : (
                                    <span className={styles.packBlocked}>这台机器现在跑不了：{envBlocked}</span>
                                  )}
                                    </span>
                                  </label>
                                )
                              })}

                              {form.packs.includes('files') ? (
                                <label className={`${styles.field} ${styles.wide}`}>
                                  <span>文件范围（不给就是工作目录全部；给了越界当场被拦）</span>
                                  <input value={form.pathScope} placeholder="比如 /path/to/mozi/项目A，多个用逗号分开" onChange={event => setField('pathScope', event.target.value)} />
                                </label>
                              ) : null}

                              {form.packs.includes('shell') ? (
                                <label className={`${styles.field} ${styles.wide}`}>
                                  <span>跑命令这件事</span>
                                  <select value={form.shellPolicy} onChange={event => setField('shellPolicy', event.target.value)}>
                                    <option value="ask">每次都要我点头（建议）</option>
                                    <option value="allow">直接放行</option>
                                  </select>
                                </label>
                              ) : null}

                              {/*
                                普通模式下也给一条**看得见**的出口。
                                只说"上面能切"不够：人点开能力这一层，眼睛就落在这里，
                                看不到 45 件就会以为"高级那套没了"。
                              */}
                              <button
                                type="button"
                                className={styles.switchHint}
                                data-ui-copilot="switch-to-advanced"
                                onClick={() => chooseMode('advanced')}
                              >
                                这 7 个包背后是这台机器的 {shelf?.count ?? 45} 件工具，逐件挑 →
                              </button>
                            </>
                          ) : shelf === null ? (
                            <p className={styles.advancedNote}>正在读这台机器的工具表……</p>
                          ) : shelf.failed === true ? (
                            <p className={styles.advancedNote} data-warn="true">
                              没读到工具表（接口没回话）。这不是"这台机器没有武器"，是**我们没问出来**——刷新一次再试。
                            </p>
                          ) : (
                            <>
                              {shelf.complete === false ? (
                                <p className={styles.advancedNote} data-warn="true">
                                  只读到一部分（没有活动的宿主会话，看不到内置工具）。这份清单**不全**，别拿它当全部。
                                </p>
                              ) : null}
                              {['high', 'medium', 'low'].map(risk => {
                                const rows = (shelf.tools ?? []).filter(tool => tool.risk === risk)
                                if (rows.length === 0) return null
                                return (
                                  <div key={risk} className={styles.advancedGroup} data-risk={risk}>
                                    <p className={styles.advancedGroupTitle}>
                                      {risk === 'high' ? '能改系统 / 跑命令（最危险）' : risk === 'medium' ? '会动外部东西 / 会派人' : '只读或只影响自己'}
                                    </p>
                                    {rows.map(tool => {
                                      const on = picked.includes(tool.name)
                                      return (
                                        <label key={tool.name} className={styles.advancedRow} data-risk={risk} data-on={on ? 'true' : 'false'}>
                                          <input
                                            type="checkbox"
                                            checked={on}
                                            onChange={() => setPicked(on ? picked.filter(name => name !== tool.name) : [...picked, tool.name])}
                                          />
                                          <span className={styles.advancedName}>{tool.name}</span>
                                          <span className={styles.advancedMeans}>{tool.means}</span>
                                          {tool.pack === null ? <span className={styles.advancedFree}>单件</span> : null}
                                        </label>
                                      )
                                    })}
                                  </div>
                                )
                              })}

                              {picked.some(name => FILE_TOOLS.includes(name)) ? (
                                <label className={`${styles.field} ${styles.wide}`}>
                                  <span>文件范围（你勾了会碰文件的工具；不给就是工作目录全部，给了越界当场被拦）</span>
                                  <input value={form.pathScope} placeholder="比如 /path/to/mozi/项目A，多个用逗号分开" onChange={event => setField('pathScope', event.target.value)} />
                                </label>
                              ) : null}

                              {picked.includes('bash') ? (
                                <label className={`${styles.field} ${styles.wide}`}>
                                  <span>跑命令这件事</span>
                                  <select value={form.shellPolicy} onChange={event => setField('shellPolicy', event.target.value)}>
                                    <option value="ask">每次都要我点头（建议）</option>
                                    <option value="allow">直接放行</option>
                                  </select>
                                </label>
                              ) : null}

                              <p className={styles.advancedNote}>
                                勾什么装什么；危险的那几件不建议给——装上去之后他就能改这套系统本身。
                              </p>
                            </>
                          )}
                        </div>
                      ) : null}

                      {layer.id === 'boundary' ? (
                        <div className={styles.fields}>
                          <label className={`${styles.field} ${styles.wide}`}>
                            <span>危险动作怎么处理（改文件、跑命令、花钱）</span>
                            <select value={form.roleId} onChange={event => setField('roleId', event.target.value)}>
                              {(layer.fields[0]?.options ?? []).map(option => (
                                <option key={option.value} value={option.value}>{option.label}</option>
                              ))}
                            </select>
                          </label>
                          <p className={styles.layerValue}>
                            {layer.fields[0]?.options?.find(option => option.value === form.roleId)?.note ?? ''}
                          </p>
                          <ul className={styles.boundRules}>
                            <li><b>能不能动钱</b>：每一笔都走额度账本，超了自动停——这条改不了。</li>
                            <li><b>事后查不查得到</b>：每一步都记档（谁、什么时候、做了什么、被拦的原话）。</li>
                            <li><b>没写允许的一律不许</b>：默认拒绝，只有你在这里和能力那层给出的，才算允许。</li>
                          </ul>
                        </div>
                      ) : null}

                      {/* 记性：引擎就在这一层里选（不再单独列一块） */}
                      {/*
                        记性：**不再让人选引擎**。
                        "联想 / 精确"是实现细节——用户感受不到 sqlite 和向量的区别，
                        只感受得到"它记得住我，还是把我记成档案"。
                        所以这里给的是两套预设（跟着"干什么"走）+ 三根能说出后果的旋钮；
                        引擎放进高级模式（跟能力层同一个口径）。
                      */}
                      {layer.id === 'memory' ? (
                        <div className={styles.fields}>
                          <p className={styles.layerValue} data-ui-copilot="memory-preset">
                            {form.purpose === 'companion'
                              ? '预设：陪伴型——先记你讲过的事和当时的语气；宁可少记，也别像档案。'
                              : '预设：干活型——先记事实、承诺、期限；该记的都留着，别漏事。'}
                          </p>
                          {(layer.fields ?? []).map(field => (
                            <label key={field.key} className={styles.field}>
                              <span>{field.label}</span>
                              <select
                                value={form.memory[field.key] ?? ''}
                                onChange={event => setField('memory', { ...form.memory, [field.key]: event.target.value })}
                              >
                                <option value="">按预设</option>
                                {(field.options ?? []).map(option => (
                                  <option key={option.value} value={option.value}>{option.label}</option>
                                ))}
                              </select>
                            </label>
                          ))}
                          {mode === 'advanced' ? (
                            <label className={`${styles.field} ${styles.wide}`}>
                              <span>记忆引擎（部署层面的事，不是他的性格）</span>
                              <select value={provider} onChange={event => setProvider(event.target.value)}>
                                {(facts?.providers ?? []).map(item => (
                                  <option key={item.name} value={item.name}>{item.name}</option>
                                ))}
                              </select>
                            </label>
                          ) : null}
                        </div>
                      ) : null}

                      {layer.id === 'state' ? (
                        <p className={styles.layerValue}>情绪 + 困意：平台每轮自己算，你改不了——但这才是"活人"的部分（累了会变短，心情差会变冷）。</p>
                      ) : null}
                      {/*
                        武功：还没有货，就说还没有货。
                        给一个空下拉框冒充"你挑"，比空着更糟——老板会以为
                        "不选就是没这门手艺"，而真相是"武功库还没建"。
                      */}
                      {/*
                        武功：**一手一手地挑**，不是"开/关"。
                        每门都写清"什么时候用"——那是模型决定用不用的唯一依据；
                        正文里的判断依据由后端拼进人设，这里只选，不编辑。
                      */}
                      {layer.id === 'skill' ? (
                        <div className={styles.packs} data-ui-copilot="layer-skill">
                          {(() => {
                            /**
                             * 已经有哪些手：包展开 + 逐件勾的。
                             * 武功靠这个判"配不配得上"——**没有刀，就别教鸳鸯刀**。
                             */
                            const owned = new Set([
                              ...(blueprint.handPacks ?? []).filter(pack => form.packs.includes(pack.id)).flatMap(pack => pack.tools ?? []),
                              ...picked,
                              'memory_recall',
                            ])
                            return (layer.fields[0]?.options ?? []).map(option => {
                              const on = form.skills.includes(option.value)
                              const needs = option.needs ?? []
                              const absent = needs.filter(tool => !owned.has(tool))
                              const ready = absent.length === 0
                              return (
                                <label key={option.value} className={styles.pack} data-checked={on ? 'true' : 'false'} data-unavailable={ready ? 'false' : 'true'}>
                                  <input
                                    type="checkbox"
                                    checked={on}
                                    disabled={!ready}
                                    onChange={() => setField('skills', on ? form.skills.filter(id => id !== option.value) : [...form.skills, option.value])}
                                  />
                                  <span className={styles.packName}>{option.label}</span>
                                  <span className={styles.packMeans}>
                                    {ready ? option.note : `${option.note}——还缺这只手：${absent.join('、')}`}
                                  </span>
                                </label>
                              )
                            })
                          })()}
                          {form.skills.length === 0 ? (
                            <p className={styles.advancedNote}>
                              一手都没选：他只会按天性说话，遇到事没有固定手法。这不是错误，是"还没教"。
                            </p>
                          ) : null}
                          {(layer.fields[0]?.options ?? []).length === 0 ? (
                            <p className={styles.advancedNote} data-warn="true">
                              还没有真手艺可教：这里只放"不教就一定做错"的领域本事（比如表格的零公式错误）。
                              常识类的规矩不占这个位置——它们在底线里，人人都有。
                            </p>
                          ) : null}
                          <p className={styles.advancedNote}>
                            武功是**判断依据**，不是死流程；写死顺序的应该进代码。现在只有平台给的两手，
                            业务行规（例如掌柜的店规）和他自己练出来的，还没接进来。
                          </p>
                        </div>
                      ) : null}

                      {layer.id === 'world' ? (
                        <div className={styles.layerValue} data-ui-copilot="layer-world-empty">
                          <p>四样，都是**用出来**的，装配时不填：</p>
                          <ul style={{ margin: '6px 0 0 18px', lineHeight: 1.9 }}>
                            <li><strong>归谁</strong>——谁请的、什么关系（雇员／朋友）</li>
                            <li><strong>班表</strong>——什么时候上班、跟谁</li>
                            <li><strong>钱</strong>——家底（出厂给的）／配额（老板给的硬上限）／赏金（干成事挣的，现在恒为 0）</li>
                            <li><strong>履历</strong>——办成几件、返工几次、被拦几次、老板改口几次</li>
                          </ul>
                          <p style={{ marginTop: 6 }}>请到门客之后，这些在右侧「他的人」里看。</p>
                        </div>
                      ) : null}
                    </div>
                  ) : null}
                </li>
              )
            })}
          </ol>
        </section>
      )}

      {blocked ? (
        <div className={styles.refusal} role="alert" data-ui-copilot="assembly-refusal">
          <span className={styles.refusalTitle}>{COPY.assembly.refusedTitle}</span>
          <p className={styles.refusalBody}>
            {verdict.code === 'requires-exact-memory'
              ? COPY.assembly.refusals.exact(String(verdict.provider ?? ''))
              : COPY.assembly.refusals.other(verdict.detail ?? '')}
          </p>
          <p className={styles.refusalHint}>

          </p>
        </div>
      ) : null}

      {needsConfirmation ? (
        <div className={styles.migration} role="alertdialog" data-ui-copilot="assembly-migration">
          <p className={styles.migrationTitle}>{COPY.assembly.migration.title}</p>
          <p className={styles.migrationBody}>
            {COPY.assembly.migration.body(verdict.migration.total)}
          </p>
          <div className={styles.row}>
            <button type="button" className={styles.confirm} onClick={() => setConfirmed(true)}>
              {COPY.assembly.migration.confirm}
            </button>
            <button type="button" className={styles.cancel} onClick={() => setProvider('mem-sqlite')}>
              {COPY.assembly.migration.cancel}
            </button>
          </div>
        </div>
      ) : null}

      {shipped === undefined ? null : (
        <section className={styles.armor} data-ui-copilot="assembly-armor">
          <h2 className={styles.armorTitle}>{COPY.assembly.armor.title}</h2>
          <ul className={styles.armorList}>
            {(Array.isArray(shipped.armor) ? shipped.armor : []).map(line => (
              <li
                key={line.id}
                className={styles.armorLine}
                data-ok={line.ok ? 'true' : 'false'}
                data-ui-copilot={`armor-${line.id}`}
                title={COPY.assembly.armor.detail}
                onClick={async () => {
                  // 只读卡片：读的是 rbac-guard 内存里正在生效的那份规则。
                  const answer = await fetch(`/copilot/factory/rules?role=${encodeURIComponent(line.detail)}`, { credentials: 'same-origin' })
                    .then(r => (r.ok ? r.json() : undefined)).catch(() => undefined)
                  if (answer?.ok === true) setRules(answer)
                }}
                role="button"
                tabIndex={0}
              >
                <span className={styles.armorMark} aria-hidden="true">{line.ok ? '✓' : '✗'}</span>
                <span className={styles.armorName}>{COPY.assembly.armor[line.id]}</span>
                <span className={styles.armorState}>
                  {line.ok ? COPY.assembly.armor.ok : COPY.assembly.armor.off}
                </span>
                <span className={styles.armorDetail} title={line.detail}>{line.detail}</span>
              </li>
            ))}
          </ul>
          <p className={styles.note}>{COPY.assembly.shipped(shipped.sessionId)}</p>
        </section>
      )}

      {rules === undefined ? null : (
        <section className={styles.rules} data-ui-copilot="armor-rules">
          <header className={styles.rulesHead}>
            <span className={styles.rulesTitle}>
              {COPY.assembly.rulesTitle(rules.role, rules.description)}
            </span>
            <button type="button" className={styles.rulesClose} onClick={() => setRules(undefined)}>
              {COPY.assembly.rulesClose}
            </button>
          </header>
          <p className={styles.rulesNote}>
            {COPY.assembly.rulesDefault(rules.defaultDecision, rules.rules.length)}
          </p>
          <div className={styles.rulesFilter} data-ui-copilot="rules-filter">
            {['all', 'allow', 'ask', 'deny'].map(kind => (
              <button
                key={kind}
                type="button"
                className={styles.filterChip}
                data-active={ruleFilter === kind ? 'true' : undefined}
                data-ui-copilot={`rules-filter-${kind}`}
                onClick={() => setRuleFilter(kind)}
              >
                {COPY.assembly.filter[kind]}
              </button>
            ))}
          </div>
          <ul className={styles.rulesList}>
            {rules.rules.filter(rule => ruleFilter === 'all' || rule.decision === ruleFilter).map(rule => (
              <li key={rule.index}>
                <span className={styles.rulesTool}>{rule.tool}</span>
                <span className={styles.rulesDecision} data-kind={rule.decision}>{COPY.assembly.decision[rule.decision]}</span>
                {rule.command === undefined ? null : <span className={styles.rulesExtra}>{rule.command}</span>}
              </li>
            ))}
          </ul>
        </section>
      )}

      <footer className={styles.foot}>
        <button
          type="button"
          className={styles.save}
          data-blocked={blocked || needsConfirmation ? 'true' : undefined}
          disabled={blocked || needsConfirmation}
          data-ui-copilot="assembly-save"
          onClick={() => void save()}
        >
          {blocked ? COPY.assembly.saveBlocked : COPY.assembly.save}
        </button>
        <button
          type="button"
          className={styles.ghost}
          data-ui-copilot="assembly-ship"
          disabled={blocked}
          onClick={async () => {
            const answer = await fetch('/copilot/factory/ship', {
              method: 'POST',
              credentials: 'same-origin',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({
                // 名字：老板起了就用他的；没起就留空（不编一个像人的假名）
                name: form.name.trim() === '' ? (role?.name ?? '未命名') : form.name.trim(),
                // 七层：后端按这些拼人设（没填的不编）
                layers: {
                  identity: {
                    ...form.name.trim() === '' ? {} : { name: form.name.trim() },
                    ...form.gender === '' ? {} : { gender: form.gender },
                    ...form.age === '' ? {} : { age: Number(form.age) },
                    ...form.purpose === 'companion' ? { purpose: 'companion' } : {},
                  },
                  persona: {
                    ...form.temperament === '' ? {} : { temperament: form.temperament },
                    ...form.style === '' ? {} : { style: form.style },
                    ...form.background.trim() === '' ? {} : { background: form.background.trim() },
                    /**
                     * 陪人型那六项：**空着就不提交**（不是提交空串）。
                     * 提交空串会让后端以为"你明确要她什么都没有"，
                     * 而实际是"这栏我没填"——两者该分开。
                     */
                    ...form.purpose !== 'companion' ? {} : {
                      ...(form.core ?? '').trim() === '' ? {} : { core: form.core },
                      ...(form.never ?? '').trim() === '' ? {} : { never: form.never },
                      ...(form.voiceDetail ?? '').trim() === '' ? {} : { voiceDetail: form.voiceDetail },
                      ...(form.signatures ?? '').trim() === '' ? {} : { signatures: form.signatures },
                      ...(form.relationLines ?? '').trim() === '' ? {} : { relationLines: form.relationLines },
                      ...(form.attachment ?? '') === '' ? {} : { attachment: form.attachment },
                    },
                  },
                  /**
                   * 只提交当前模式选的东西。
                   * 切到高级又切回来，普通那套还在；但**出厂只认眼前这一种**，
                   * 不会出现"表面上选了高级、实际把包也装了"的糊涂账。
                   */
                  hands: mode === 'normal'
                    ? { packs: form.packs, pathScope: form.pathScope, shellPolicy: form.shellPolicy }
                    : {
                      pathScope: form.pathScope,
                      shellPolicy: form.shellPolicy,
                      ...picked.length === 0 ? {} : { tools: picked },
                    },
                  ...form.skills.length === 0 ? {} : { skill: { skills: form.skills } },
                  memory: {
                    provider,
                    ...form.memory.remember === '' ? {} : { remember: form.memory.remember },
                    ...form.memory.mentionOld === '' ? {} : { mentionOld: form.memory.mentionOld },
                    ...form.memory.fade === '' ? {} : { fade: form.memory.fade },
                  },
                  boundary: { roleId: form.roleId },
                },
                roleId: 'admin',
                /**
                 * 只能是宿主**真实存在**的工具。
                 *
                 * 以前写的是 read / grep —— 宿主根本没有这两个，
                 * `tools.restrict()` 直接抛 `unknown global tools "read", "grep"`，
                 * 出货永远失败，装配线看起来"不能用"。
                 */
                // The acting session must be the one rbac knows: a display handle in
                // localStorage is not an identity the policy can authorize.
                // 不传空串：服务端会回退到一个真实会话（空串会被判 403）
                ...sessionId === undefined || sessionId === '' ? {} : { sessionId },
                ...orderId === '' ? {} : { orderId },

              }),
            }).then(r => r.json()).catch(() => undefined)
            if (answer?.ok === true) {
              if (orderId !== '') {
                setWallOrders(prev => prev.filter(order => order.id !== orderId))
                setOrderId('')
              }
              setShipped({ sessionId: answer.sessionId, armor: answer.armor })
              /**
               * 记下"刚出厂的是谁"。
               *
               * 出货后我们会把他带回店面——同名的人会被替换成新的一具，
               * 卡片外观几乎没变，用户很容易以为"点了没反应"。留一行字，让这件事有回音。
               */
              try { window.localStorage.setItem('ui-copilot.just-shipped', role?.name ?? '未命名') } catch { /* 无痕模式忽略 */ }
              // 出厂了就该看见他上架：回店面并让货架重拉
              window.dispatchEvent(new CustomEvent('ui-copilot:go', { detail: { section: 'store' } }))
            }
            else setVerdict({ ...answer, ok: false, code: answer?.error ?? 'unknown', detail: answer?.detail })
          }}
        >{COPY.assembly.ship}</button>
        <button type="button" className={styles.ghost} onClick={onStore}>{COPY.assembly.back}</button>
        <span className={styles.note} data-ui-copilot="assembly-verdict">
          {blocked ? COPY.assembly.blockedNote : COPY.assembly.okNote}
        </span>
      </footer>
    </div>
  )
}
