/**
 * 「现在在跟谁说话」——左栏、中间、右侧**共用的唯一来源**。
 *
 * 为什么抽出来：这三块原本各自读 `localStorage`、各自监听事件。听上去没事，
 * 实际是三个副本：左栏改了、中间没刷新，就出现"头像指着财务、对话还在跟掌柜说"。
 * 一个人只有一份"当前"，所以这里只有一份读写。
 *
 * 三个通道齐了才算同步：
 * - 同页面内：`ui-copilot:pick-entity` 自定义事件；
 * - 跨标签页：`storage` 事件；
 * - 刷新后：`localStorage`。
 *
 * @module ui-copilot/client/active-entity
 */

import { useEffect, useState } from 'react'

import { readHandle } from './who.js'

/** 存"当前是谁"的键；与旧版本同名，换键会把用户的选择丢掉。 */
const ACTIVE_KEY = 'ui-copilot:active-entity'

/** 换人事件名。 */
export const PICK_EVENT = 'ui-copilot:pick-entity'

/** 默认是谁：进店先见掌柜。 */
export const DEFAULT_ENTITY = 'shopkeeper'

/**
 * 读当前实体。
 * @returns 实体 id；读不到时是掌柜。
 */
export function readActive() {
  try {
    const stored = window.localStorage.getItem(ACTIVE_KEY)
    return stored === null || stored === '' ? DEFAULT_ENTITY : stored
  } catch {
    return DEFAULT_ENTITY
  }
}

/**
 * 换人：写下来 + 通知同页面所有面板。
 * @param id - 实体 id。
 * @returns 实际生效的 id（id 非法时拒绝换人，返回原值）。
 */
export function writeActive(id) {
  if (typeof id !== 'string' || id === '') return readActive()
  try { window.localStorage.setItem(ACTIVE_KEY, id) } catch { /* 无痕模式：内存里也要换 */ }
  window.dispatchEvent(new CustomEvent(PICK_EVENT, { detail: { id } }))
  return id
}

/**
 * 订阅当前实体（React hook）。
 *
 * 三个通道都听：否则"左栏点了、右侧没动"这种不同步会一直存在。
 * @returns 当前实体 id。
 */
export function useActiveEntity() {
  const [active, setActive] = useState(readActive)
  useEffect(() => {
    const onPick = event => {
      const id = event?.detail?.id
      if (typeof id === 'string' && id !== '') setActive(id)
    }
    const onStorage = event => {
      if (event?.key !== ACTIVE_KEY) return
      setActive(readActive())
    }
    window.addEventListener(PICK_EVENT, onPick)
    window.addEventListener('storage', onStorage)
    return () => {
      window.removeEventListener(PICK_EVENT, onPick)
      window.removeEventListener('storage', onStorage)
    }
  }, [])
  return active
}

/**
 * 读名册（左中右都要用）。
 *
 * 不缓存到模块级：名册在服务端是可配置的，缓存会让"新加的人"要刷新两次才出现。
 * @returns 名册；失败时空数组（界面上就是"没人"，不是假人）。
 */
export async function fetchRoster() {
  try {
    const response = await fetch(`/copilot/entities?user=${encodeURIComponent(readHandle())}`, { credentials: 'same-origin' })
    const body = await response.json()
    return Array.isArray(body?.entities) ? body.entities : []
  } catch {
    return []
  }
}
