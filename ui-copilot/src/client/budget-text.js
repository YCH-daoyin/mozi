/**
 * 从一段 YAML 里认出"额度"这一处改动。
 *
 * 手动挡的编辑器平时改的是策略文件，但部署里 `totalLimit` 也常常被人直接手改。
 * 手改一个数字和一 ops 一条规矩是两件事：前者要走额度写入（有重载确认、有回读校验），
 * 后者走规则写入。所以这里只回答一个问题——**这次编辑是不是只动了额度？**
 *
 * 判定刻意严格：
 *
 * - 只认**顶格**的 `totalLimit:`，值必须是整数；
 * - 把两边的 `totalLimit` 行**都摘掉**再比，剩下的必须一模一样。
 *   摘掉之后还不同，说明这不是"只改额度"，交给策略写入去处理（它会拒绝）。
 *
 * @module dsh-plugin-ui-copilot/client/budget-text
 */

/**
 * `totalLimit:` 那一行的形状；冒号后的空白与注释都允许。
 *
 * **只认顶格**：这个键在策略文件里只有顶格才有意义（它属于 profile 的部署配置，
 * 不属于某个身份）。缩进写成 `roles.viewer.totalLimit` 是另一回事——那不是"改额度"，
 * 是往文档里塞了一个没人认的字段，该由策略写入去拒绝，而不是弹一张改钱的确认卡。
 */
const TOTAL_LINE = /^totalLimit:[ \t]*(-?\d+)[ \t]*(#.*)?$/gm

/**
 * Read the `totalLimit` a text declares.
 * @param text - the document.
 * @returns the value and its line number, or undefined when the key is absent.
 */
export function totalOf(text) {
  let found
  for (const match of text.matchAll(TOTAL_LINE)) {
    const value = Number(match[1])
    if (!Number.isSafeInteger(value)) continue
    const line = text.slice(0, match.index).split('\n').length
    found = { value, line }
  }
  return found
}

/** The same text with every `totalLimit:` line removed, for an "everything else" comparison. */
function withoutTotals(text) {
  return text.replace(TOTAL_LINE, '').replace(/\n{3,}/g, '\n\n').trim()
}

/**
 * What one edit changed, as far as the budget is concerned.
 *
 * @param base - the text the editor loaded.
 * @param text - the text the user typed.
 * @returns `none` (not a budget edit), `budget` (only the number moved), or `mixed`
 *   (the number moved *and* something else did — one submit, one change).
 */
export function budgetChange(base, text) {
  const before = totalOf(base)
  const after = totalOf(text)

  if (before === undefined && after === undefined) return { kind: 'none' }
  // Deleting the line is not "changing the number" — that goes down the policy path,
  // which will refuse an unknown key rather than silently drop a budget.
  if (after === undefined) return { kind: 'none' }
  if (before?.value === after.value) return { kind: 'none' }

  const sameOtherwise = withoutTotals(base) === withoutTotals(text)
  if (!sameOtherwise) return { kind: 'mixed' }

  return {
    kind: 'budget',
    ...before === undefined ? {} : { from: before.value },
    to: after.value,
  }
}
