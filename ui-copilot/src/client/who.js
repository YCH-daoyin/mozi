/**
 * 「我是谁」（本机句柄）。
 *
 * DSH 没有账号体系（见设计说明），所以记忆的归属就是这台浏览器被告知的名字：
 * 老板自己填的称呼，或者第一次进来时我们造的一个设备 id。
 *
 * 为什么抽成独立文件：这话要说给**每一处**写记忆的地方听（宫殿、对话、撤销）。
 * 各处各写一份 `readHandle`，迟早出现"记忆存在 guest 名下、撤销却按老赵查"——
 * 那不是隐私漏洞，那是记忆分家。
 *
 * @module ui-copilot/client/who
 */

/** localStorage 里存句柄的键；与宫殿共用，换键等于把老记忆丢在原地。 */
const WHO_KEY = 'ui-copilot.who'

/**
 * 读本机句柄；第一次进来时生成并记住。
 * @returns 句柄，读写失败时退回 `guest`（宁可记在 guest 名下，也不要静默丢话）。
 */
export function readHandle() {
  try {
    const stored = window.localStorage.getItem(WHO_KEY)
    if (stored !== null && stored !== '') return stored
    const minted = `guest-${Math.random().toString(36).slice(2, 8)}`
    window.localStorage.setItem(WHO_KEY, minted)
    return minted
  } catch {
    return 'guest'
  }
}
