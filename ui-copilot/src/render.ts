/**
 * Rendering that the **host** still owns.
 *
 * M5a moved the plan card's rendering to the client along with its prose. What is
 * left here is the budget card, which the apply route logs and which has no
 * client-side counterpart yet — a text form of a change the server is about to
 * make, useful in logs and in tests.
 *
 * @module dsh-plugin-ui-copilot/render
 */

const WIDTH = 74

/**
 * Display width of a string, counting CJK glyphs as two columns.
 *
 * `String.padEnd` counts code units, so a Chinese sentence pads to a visibly
 * shorter line than an English one and the card frame shears. The artifact here
 * is read as text, so the frame has to line up.
 * @param text - the line.
 * @returns its width in terminal columns.
 */
function displayWidth(text: string): number {
  let width = 0
  for (const char of text) {
    const code = char.codePointAt(0) ?? 0
    const wide = code === 0x2329 || code === 0x232a
      || (code >= 0x1100 && code <= 0x115f)
      || (code >= 0x2e80 && code <= 0xa4cf && code !== 0x303f)
      || (code >= 0xac00 && code <= 0xd7a3)
      || (code >= 0xf900 && code <= 0xfaff)
      || (code >= 0xfe30 && code <= 0xfe6f)
      || (code >= 0xff00 && code <= 0xff60)
      || (code >= 0xffe0 && code <= 0xffe6)
    width += wide ? 2 : 1
  }
  return width
}

/**
 * Wrap one logical line into card-width rows.
 *
 * Chinese sentences routinely exceed the frame, and a box that a long line
 * punches through is worse than a two-row paragraph.
 * @param text - the logical line.
 * @returns one framed row per wrapped segment.
 */
function row(text: string): string {
  const limit = WIDTH - 4
  const segments: string[] = []
  let current = ''
  let width = 0
  for (const char of text) {
    const charWidth = displayWidth(char)
    if (width + charWidth > limit && current !== '') {
      segments.push(current)
      current = ''
      width = 0
    }
    current += char
    width += charWidth
  }
  segments.push(current)
  return segments
    .map(segment => `│ ${segment}${' '.repeat(Math.max(0, limit - displayWidth(segment)))} │`)
    .join('\n')
}

/** A horizontal rule of the card. */
function rule(char = '─'): string {
  return `├${char.repeat(WIDTH - 2)}┤`
}

/** The card's outer frame. */
function frame(lines: readonly string[]): string {
  return [`┌${'─'.repeat(WIDTH - 2)}┐`, ...lines, `└${'─'.repeat(WIDTH - 2)}┘`].join('\n')
}

/** One risk line, prefixed by its severity. */
function riskLine(level: 'info' | 'warn' | 'high', text: string): string {
  const mark = level === 'high' ? '⚠ 高风险' : level === 'warn' ? '⚠' : 'ⓘ'
  return row(`${mark} ${text}`)
}

/** What a budget card needs, before anything is written. */
export interface BudgetCardInput {
  readonly previousTotal: number
  readonly total: number
  readonly used: number
  readonly reserved: number
  readonly available: number
  readonly reservePerCall: number
  /** `false` disables this action entirely: one call moves one shard. */
  readonly singleNode: boolean
  /** Roles currently allowed to write, for the "who can do this" line. */
  readonly writeRoles: readonly string[]
}

/**
 * Render the budget card.
 *
 * Three risks are mandatory here rather than optional, because all three are
 * consequences the user cannot see from the number alone: the reload interrupts
 * nothing but re-keys the ledger, in-flight calls are held at their maximum, and
 * that over-hold is recoverable only through the reconciler.
 * @param input - preview numbers plus deployment shape.
 * @returns the card, or a refusal card when the deployment is sharded.
 */
export function renderBudgetCard(input: BudgetCardInput): string {
  if (!input.singleNode) {
    return frame([
      row('这个我不改。'),
      row('这台机器是多节点部署的一个分片，一次改动只影响本节点那一份额度。'),
      row('各处各改一遍才不会破坏"总和不超过总额"，所以我不做"看起来全网生效"的操作。'),
    ])
  }

  const delta = input.total - input.previousTotal
  const lines = [
    row(`你说的是：把总额度从 ${input.previousTotal} 改成 ${input.total}（${delta >= 0 ? '+' : ''}${delta}）`),
    row('置信度：直接来自你给的数字   ·   只读预览，文件没有改动'),
    rule(),
    row(input.total > input.used + input.reserved
      ? `改完之后还能用 ${input.total - input.used - input.reserved}（已用 ${input.used}，在途预扣 ${input.reserved}）。`
      : '改完之后可用额度不足以支付一次调用，下一步起所有会话都会被拒绝，直到调高额度或已用额度被结算清零。'),
    rule(),
    row(`谁能改：只有 ${input.writeRoles.join('、') || '（未配置）'} 角色可以点这个按钮。`),
    row('什么时候生效：写入后立刻生效。'),
    riskLine('high', '写入配置会让预算组件重载一次，重载期间新调用会短暂排队。'),
    riskLine('warn', '重载那一刻在途的调用，会先按上限预扣（比实际用量多）。'),
    riskLine('info', '这部分多扣的钱可以退，走已上线的 reconcile 工具，不需要手工改账。'),
    ...(input.available < input.reservePerCall
      ? [riskLine('high', '注意：这个额度连一次预扣都付不起，保存后所有会话会立刻被拒。')]
      : []),
    rule(),
    row('▸ 技术细节（默认折叠）：profile 的 totalLimit 会被写成字面量，'),
    row('  原 !!js 表达式以注释保留，env 从此不再同步这台机器。'),
    row('▸ 影响面明细（默认折叠）：账本 limit 记录，可在 WAL 里逐条追溯。'),
    rule(),
    row('[ 取消 ]                                    [ 确认写入 ]'),
  ]
  return frame(lines)
}
