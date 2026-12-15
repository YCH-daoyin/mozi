/**
 * 左栏：我要跟谁说话。
 *
 * 单位是"人 / 团队"，不是会话。选中的人头像变绿——绿点就是"我现在在跟谁说话"。
 *
 * 这一版先只把名册摆出来并记住选中项；对话区（中间）仍在宿主那边，
 * 下一步再接。**不做假的**：没接的地方不放按钮。
 */
import { useEffect, useState } from 'react'

import styles from './PeopleRail.module.css'
import { readRoomPlace, setRoomPlace } from './RoomChat.jsx'
import { COPY } from './copy.js'
import { useActiveEntity, writeActive } from './activeEntity.js'
import { readHandle } from './who.js'

export function PeopleRail() {
  const [guests, setGuests] = useState([])
  /**
   * 分两个世界（2026-11-29）：
   * - `companion`：陪伴型的人 + 公共场所 = **旧项目世界**
   * - `task`：任务型 = **我的门客**
   *
   * 分界由后端 `/copilot/staff` 的 `domain` 字段给（它看 `purpose`，不看 `kind`）——
   * 前端不自己判断：两处判断迟早不一致，那才是 bug 的温床。
   */
  const companions = guests.filter(row => row.domain === 'companion')
  const tasks = guests.filter(row => row.domain !== 'companion')
  const active = useActiveEntity()
  /** 公共场所：左栏也要有入口——它们跟人一样，是"可以走进去的地方"。 */
  const [places, setPlaces] = useState([])
  const [room, setRoom] = useState(readRoomPlace)
  /** 右键菜单：{ entityId, name, x, y } | null。辞退藏在这里，不占版面也不误点。 */
  const [menu, setMenu] = useState(null)
  /**
   * **三个大按钮，点开才亮内容**（2026-11-29）。
   *
   * 原来全部平铺：作坊、八个陪伴型、十八个地点、门客、公共场所一列排下来，
   * 左栏滚三屏，"谁归哪儿"根本看不出来。老板原话："三个大按钮，点了之后才展示"。
   *
   * 值是 `'' | 'shop' | 'world' | 'guests'`。默认全收着——**先看结构，再看人。**
   */
  const [open, setOpen] = useState('')

  /**
   * 左栏只有两块：
   * 1. **鲁班作坊**——点进去，聊天的就是鲁班（作坊主人，不是我的门客）；
   * 2. **我的门客**——我从作坊请来/造好之后请过来的人，**默认是空的**。
   *
   * 这个结构是老板定的：作坊是"造/请"的地方，门客是"我的人"。
   * 混成一列，就分不清"谁归我管"。
   */
  useEffect(() => {
    let alive = true
    const load = () => fetch(`/copilot/staff?user=${encodeURIComponent(readHandle())}`, { credentials: 'same-origin' })
      .then(response => response.json())
      .then(body => { if (alive && Array.isArray(body?.staff)) setGuests(body.staff) })
      .catch(() => {})
    void load()
    // 鲁班用 staff_hire 请了人 → 这里要跟着长出来，不用刷新页面
    const onChanged = () => { void load() }
    window.addEventListener('ui-copilot:staff-changed', onChanged)
    return () => { alive = false; window.removeEventListener('ui-copilot:staff-changed', onChanged) }
  }, [])

  useEffect(() => {
    let alive = true
    const load = async () => {
      try {
        const body = await fetch('/copilot/world/places', { credentials: 'same-origin' }).then(response => response.json())
        if (alive && body?.ok === true) setPlaces((body.places ?? []).filter(row => row.public === true))
      } catch { /* 拉不到就先空着 */ }
    }
    void load()
    const timer = setInterval(() => { void load() }, 60_000)
    const onRoom = () => setRoom(readRoomPlace())
    window.addEventListener('ui-copilot:room', onRoom)
    return () => {
      alive = false
      clearInterval(timer)
      window.removeEventListener('ui-copilot:room', onRoom)
    }
  }, [])

  /** 进一间屋：先告诉后台"我到了"，再让中间切成群聊。 */
  const enterRoom = async place => {
    try {
      await fetch('/copilot/world/room/door', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ place, enter: true }),
      })
    } catch { /* 进不去就不进 */ }
    setRoomPlace(place)
  }

  /** 先确认"店这一屏"还在，再换人（从宿主页面回来时对话区会消失）。 */
  const ensureStoreView = () => {
    if (document.querySelector('[data-ui-copilot="entity-chat"]') !== null) return
    const fresh = [...document.querySelectorAll('[aria-label]')]
      .find(node => node.getAttribute('aria-label') === '新建会话')
    fresh?.click()
  }

  /**
   * 点别处就把右键菜单收起来。
   *
   * 用 `pointerdown` 而不是 `click`：click 要等手指抬起，菜单会多停一瞬；
   * 而且从菜单里点"辞退"时，`click` 会先被这条监听吃掉、菜单还没点就没了。
   */
  useEffect(() => {
    if (menu === null) return undefined
    const close = () => setMenu(null)
    window.addEventListener('pointerdown', close)
    window.addEventListener('keydown', close)
    window.addEventListener('scroll', close, true)
    return () => {
      window.removeEventListener('pointerdown', close)
      window.removeEventListener('keydown', close)
      window.removeEventListener('scroll', close, true)
    }
  }, [menu])

  /**
   * 辞退：断开这个人跟这位老板的关系。
   *
   * **不是删人**——人还在作坊的货架上，随时能再请回来。这里只断雇佣。
   * 走 `/copilot/staff/fire`（那个端点早就有了，2026-11-29 才补上对话工具），
   * 不复用工具：左栏是老板亲手点的，不该绕一圈经过 agent 的判断。
   */
  const dismiss = async entity => {
    setMenu(null)
    try {
      const body = await fetch('/copilot/staff/fire', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ entityId: entity.entityId, user: readHandle() }),
      }).then(response => response.json())
      if (body?.ok !== true) return
      setGuests(prev => prev.filter(row => row.entityId !== entity.entityId))
      window.dispatchEvent(new CustomEvent('ui-copilot:staff-changed'))
    } catch { /* 删不掉就保持原样，比假装删了强 */ }
  }

  const pick = id => {
    /**
     * **「短剧剧组」不是一个人，是一摊活。**
     *
     * 原来点它走的是下面那套"换个人说话"——于是剧组成了一个只会聊天的空壳
     * （老板 2026-11-23 17:48："点进去，还是各简单的 agent 对话页面，
     * 虚拟的剧组成员不可见"）。
     *
     * 剧组有它自己的地方：七个岗位、八环进度、每镜四维分数。
     * 那些东西塞不进一个对话框，也不该塞——**聊天框里说不了"这一镜身份分 0.20"。**
     *
     * 为什么新开窗口而不是跳走：跳走会把老板正在跟谁说的话弄丢。
     * 用固定窗口名，反复点不会开出一堆标签。
     */
    if (id === 'team-drama') {
      writeActive(id)
      const url = '/copilot/drama'
      const opened = window.open(url, 'mozhi-drama')
      /** 被拦了就直接过去——宁可换页，也不要"点了没反应"。 */
      if (opened === null) window.location.href = url
      return
    }
    /**
     * **点一个人，就去他所在的那间屋**（2026-12-13 17:49）。
     *
     * 老板："跟一个 agent 对话，入口只有一个！只是场景的变化。"
     *
     * 以前点人走的是**另一套对话路径**（`expert/say`，八千字的私聊），
     * 而屋里走的是 `world/room/say`——同一个人两套人格、两套记忆、两套状态。
     * 那是"换个地方变个人"的根。
     *
     * 现在：**点人 = 走到他那儿**。他若在自己屋里，就进那间屋；
     * 他若出去了，就去他去的那间公共地方——**人跟人说话，本来就是在某个地方上**。
     * 找不到他在哪（刚站起来、还在路上），才退回原来的换人逻辑。
     */
    const goToPerson = async () => {
      try {
        const body = await fetch('/copilot/world/places', { credentials: 'same-origin' }).then(r => r.json())
        if (body?.ok !== true || !Array.isArray(body.places)) return false
        const name = id.startsWith('expert:') ? id.slice('expert:'.length) : ''
        if (name === '') return false
        /** 先找他此刻在场的地方（`here` 里有他的名字）。 */
        const present = body.places.find(place => (place.here ?? []).some(who => who.who === name))
        /** 再退一步：他自己那间屋（主人是他）。 */
        const home = body.places.find(place => place.owner === name)
        const target = present ?? home
        if (target === undefined) return false
        /** 进门：跟"进这间屋"同一个接口，同一条路。 */
        const entered = await fetch('/copilot/world/room/door', {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ place: target.id }),
        }).then(r => r.json())
        if (entered?.ok !== true) return false
        writeActive(id)
        setRoomPlace(target.id)
        window.dispatchEvent(new CustomEvent('ui-copilot:open-panel'))
        return true
      } catch {
        return false
      }
    }

    void (async () => {
      const went = await goToPerson()
      if (went) return
      /** 找不到他的地方，才退回"换个人说话"（老路，留作兜底）。 */
      const wasInRoom = readRoomPlace() !== ''
      if (wasInRoom) {
        const from = readRoomPlace()
        setRoomPlace('')
        void fetch('/copilot/world/room/door', {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ place: from, enter: false }),
        }).catch(() => undefined)
      } else {
        ensureStoreView()
      }
      window.dispatchEvent(new CustomEvent('ui-copilot:open-panel'))
      writeActive(id)
    })()
  }

  const bigButton = (key, title, note, count) => (
    <button
      type="button"
      className={styles.big}
      data-open={open === key ? 'true' : 'false'}
      onClick={() => setOpen(open === key ? '' : key)}
    >
      <span className={styles.bigTitle}>{title}</span>
      <span className={styles.bigNote}>{note}{count === undefined ? '' : ` · ${count}`}</span>
      <span className={styles.bigChev}>{open === key ? '−' : '+'}</span>
    </button>
  )

  return (
    <div className={styles.root} data-ui-copilot="people-rail">
      {bigButton('shop', '鲁班作坊', '造人、请人的地方')}
      {open === 'shop' ? (
        <ul className={styles.list}>
          <li>
            <button
              type="button"
              className={styles.shop}
              data-entity="shopkeeper"
              data-active={active === 'shopkeeper' ? 'true' : 'false'}
              onClick={() => pick('shopkeeper')}
            >
              <span className={styles.face} data-active={active === 'shopkeeper' ? 'true' : 'false'}>鲁</span>
              <span className={styles.body}>
                <span className={styles.name}>鲁班</span>
                <span className={styles.role}>作坊主人，不是门客</span>
              </span>
              {active === 'shopkeeper' ? <span className={styles.dot} /> : null}
            </button>
          </li>
        </ul>
      ) : null}
      {open === 'shop' ? (
        <button type="button" className={styles.hire} onClick={() => pick('shopkeeper')}>去作坊请人</button>
      ) : null}

      {/**
        * **旧项目世界不是一列名单，是一个世界。**
        *
        * 2026-11-29 18:50 老板："点旧项目世界，整个页面就切换到一个整体的新页面"。
        *
        * 所以这里**不展开**——点下去直接换屏幕，去 `/copilot/world` 那一页看村子。
        * 左栏装不下十八间房：滚三屏也看不出这村子长什么样。
        * **世界需要一个属于它自己的屏幕。**
        */}
      <button
        type="button"
        className={styles.big}
        data-enter="true"
        onClick={() => { window.location.href = '/copilot/world' }}
      >
        <span className={styles.bigTitle}>旧项目世界</span>
        <span className={styles.bigNote}>住在这儿的人自己过日子 · {companions.length + places.length}</span>
        <span className={styles.bigChev}>→</span>
      </button>

      {bigButton('guests', '我的门客', '干活的：你派活他才动', tasks.length)}
      {open === 'guests' ? (
        tasks.length === 0 ? (
          <p className={styles.empty}>还没有门客——去作坊里请一位。</p>
        ) : (
          <ul className={styles.list}>
            {tasks.map(entity => (
              <li key={entity.entityId}>
                <button
                  type="button"
                  className={styles.row}
                  data-entity={entity.entityId}
                  data-active={entity.entityId === active ? 'true' : 'false'}
                  /**
                   * **点一下，就是"看这个人"。**
                   *
                   * 2026-12-12 23:1x 老板："我发现你还是让侦察兵另起了一个页面。"
                   *
                   * 原来这里对司墨是硬编码 `window.location.href = '/copilot/writing'`——
                   * 那是"点门客就换一个页面"，跳走了对话、跳走了左栏，回来还得再点一遍。
                   * 而且每来一个有台子的人，就要在这儿再加一个 `if`。
                   *
                   * 现在**不跳**：选他，中间区自己按他的 `page` 决定显示什么
                   * （见 `MainPane`）。没有 `page` 的人，中间区就是对话——跟以前一样。
                   */
                  onClick={() => pick(entity.entityId)}
                  onContextMenu={event => {
                    event.preventDefault()
                    setMenu({ entityId: entity.entityId, name: entity.name, x: event.clientX, y: event.clientY })
                  }}
                >
                  <span className={styles.face} data-active={entity.entityId === active ? 'true' : 'false'}>{entity.initial}</span>
                  <span className={styles.body}>
                    <span className={styles.name}>{entity.name}</span>
                    <span className={styles.role}>{entity.role}</span>
                  </span>
                  <span className={styles.kind}>{entity.kind === 'friend' ? '朋友' : '雇员'}</span>
                  {entity.entityId === active ? <span className={styles.dot} /> : null}
                </button>
              </li>
            ))}
          </ul>
        )
      ) : null}

      {menu === null ? null : (
        <div
          className={styles.menu}
          style={{ left: menu.x, top: menu.y }}
          role="menu"
          onPointerDown={event => event.stopPropagation()}
        >
          <p className={styles.menuHint}>{menu.name}</p>
          <button
            type="button"
            className={styles.menuItem}
            role="menuitem"
            data-danger="true"
            onClick={() => void dismiss({ entityId: menu.entityId, name: menu.name })}
          >
            辞退（人还在作坊，随时能再请）
          </button>
        </div>
      )}

      <p className={styles.foot}>{COPY.rail.foot}</p>
    </div>
  )
}
