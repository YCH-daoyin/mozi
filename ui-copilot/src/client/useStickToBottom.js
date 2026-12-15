/**
 * 让消息区跟着最新一条走。
 *
 * 规矩两条：
 * 一、老板在底部（或离底不远）时，新消息、图片撑高、发送中……都自动贴底；
 * 二、老板正往上翻旧话时，**不许**把他拽回来——那是抢鼠标。
 * 所以滚不滚取决于"他本来在哪"，而不是"有没有新内容"。
 *
 * 还有两个坑：
 * 一、刚挂载时容器高度还没算完（父组件量高的 effect 排在后面），只滚一帧会停在半路；
 * 二、程序自己触发的 scroll 事件会被当成"用户在翻"，于是下一次就不跟了。
 * 所以贴底连做几帧，且这几帧里不采信 scroll 事件。
 */
import { useEffect, useRef } from 'react'

/** 离底多少像素以内算"他还在看最新的"。 */
const STICK_SLACK = 80

export function useStickToBottom(ref, deps, forceToken) {
  const stickRef = useRef(true)
  const programmaticRef = useRef(0)

  useEffect(() => {
    const node = ref.current
    if (!node) return undefined
    /**
     * 连做三帧：第一帧把高度算进来，第二帧让图片/换行把行高定下来，第三帧兜底。
     * `instant` 是必须的——有 `scroll-behavior: smooth` 时默认会变成动画，
     * 动画途中的 gap 会被下面的 scroll 判断误当成"他自己往上翻了"。
     */
    const stick = () => {
      if (!stickRef.current) return
      programmaticRef.current += 1
      const settle = frames => {
        node.scrollTo({ top: node.scrollHeight, behavior: 'instant' })
        if (frames > 0) requestAnimationFrame(() => settle(frames - 1))
        else programmaticRef.current = Math.max(0, programmaticRef.current - 1)
      }
      settle(2)
    }
    const onScroll = () => {
      if (programmaticRef.current > 0) return
      stickRef.current = node.scrollHeight - node.scrollTop - node.clientHeight < STICK_SLACK
    }
    node.addEventListener('scroll', onScroll, { passive: true })
    /**
     * 图片是后到的：`<img>` 由 0 高长成 640×872，容器高度会变。
     * 盯住每一行的高度，只要老板还在底部就继续贴——否则他刚看到的图会被顶出视野。
     */
    const observer = new ResizeObserver(() => {
      if (stickRef.current) node.scrollTo({ top: node.scrollHeight, behavior: 'instant' })
    })
    for (const child of node.children) observer.observe(child)
    stick()
    return () => {
      observer.disconnect()
      node.removeEventListener('scroll', onScroll)
    }
  }, deps)

  /**
   * 他自己发了消息：无论刚才翻到哪儿，都该看见自己刚说的话。
   * （回复到达时不算——那时候他要是正翻旧话，就不该被拽走。）
   */
  useEffect(() => {
    if (forceToken === undefined) return
    stickRef.current = true
    const node = ref.current
    if (node !== null) node.scrollTo({ top: node.scrollHeight, behavior: 'instant' })
  }, [forceToken])
}
