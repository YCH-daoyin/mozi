/**
 * **送礼物那两条路**（2026-12-17 红队派活，老板 17:04 定）。
 *
 * 后端两条一直在（`index.ts` 里那两条路由），老专家页也接过；
 * 老板用的隐缠序世界（`world-page` 的屋里说话条）与新对话框（`EntityChat`）没接上。
 *
 * 这里只放两个动作，两个界面共用：
 * - `loadGoods`：GET `/copilot/expert/goods` → 这世上有的 8 样货；
 * - `sendGift`：POST `/copilot/expert/gift`，body `{ expertId, goods }`。
 *
 * 送成与否**只认服务端回的那句话**（`line`），不自己编——
 * 只给物品不给钱、账进铺子、不写她的钱袋，那些在 `giftTo` 里写着，这里一个字不碰。
 */

export const GIFT_GOODS_PATH = '/copilot/expert/goods'
export const GIFT_POST_PATH = '/copilot/expert/gift'

/**
 * 这世上有什么可送。
 *
 * @param {typeof fetch} [fetchImpl] - 测试里换成假的。
 * @returns {Promise<Array<{id:string,name:string,unit:string,price:number,line:string}>>}
 */
export const loadGoods = async (fetchImpl = fetch) => {
  try {
    const answer = await fetchImpl(GIFT_GOODS_PATH, { credentials: 'same-origin' }).then(r => r.json())
    return Array.isArray(answer?.goods) ? answer.goods : []
  } catch {
    return []
  }
}

/**
 * 送一样过去。
 *
 * @param {string} expertId - 送给谁（companions 目录名，也是世界里的人名）。
 * @param {string} goods - 哪一样（货的 id）。
 * @param {typeof fetch} [fetchImpl] - 测试里换成假的。
 * @returns {Promise<string>} 上屏的那一行：服务端回的 `line`；失败也是原话，不自己编。
 */
export const sendGift = async (expertId, goods, fetchImpl = fetch) => {
  const id = typeof expertId === 'string' ? expertId.trim() : ''
  const which = typeof goods === 'string' ? goods.trim() : ''
  if (id === '' || which === '') return '没送成。'
  try {
    const answer = await fetchImpl(GIFT_POST_PATH, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ expertId: id, goods: which }),
    }).then(r => r.json())
    if (typeof answer?.line === 'string' && answer.line !== '') return answer.line
    if (typeof answer?.error === 'string' && answer.error !== '') return answer.error
    return answer?.ok === true ? '送出去了。' : '没送成。'
  } catch {
    return '没送成。'
  }
}
