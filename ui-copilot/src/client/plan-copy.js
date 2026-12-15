/**
 * The plan's words.
 *
 * Follows the voice rules at the top of `copy.js`: first person, judgement first,
 * short sentences, and never a sentence the host wrote.
 *
 * Two vocabularies live here rather than in the host:
 *
 * - **decision words** (`allow/ask/deny` → 直接放行/先问你一句/直接拒绝), and
 * - **shape words** (`delete/sudo/pipe/...` → 删文件/提权/下载后直接执行).
 *
 * The host returns codes; only this file knows Chinese.
 *
 * @module dsh-plugin-ui-copilot/client/plan-copy
 */

import { roleLabels } from './copy.js'

/** Decision wording, shared by the diff, the impact table, and the headline. */
export const DECISION_WORD = {
  allow: '直接放行',
  ask: '先问你一句',
  deny: '直接拒绝',
}

/** Argument-shape wording for the impact table. */
export const SHAPE_WORD = {
  'no-args': '不带参数',
  delete: '删文件',
  sudo: '提权',
  pipe: '下载后直接执行',
  'protected-path': '动受保护路径',
  workspace: '普通工作区',
}

/** How a rule reads as one line of YAML, for the diff. */
export function ruleLine(rule) {
  const parts = [`tool: ${rule.tool}`, `decision: ${rule.decision}`]
  if (rule.command !== undefined) parts.push(`command: '${rule.command}'`)
  if (rule.paths !== undefined && rule.paths.length > 0) parts.push(`paths: [${rule.paths.join(', ')}]`)
  return parts.join('  ')
}

/**
 * Render one patch as diff lines.
 *
 * Structured rather than pre-rendered: each line knows its kind and its rule index,
 * which is what lets the impact table point at a line later. `context` lines carry
 * the path so the reader knows where they land.
 * @param patch - the structured change.
 * @returns ordered diff lines.
 */
function patchLines(patch) {
  const lines = []
  switch (patch.op) {
    case 'insert':
      lines.push({ kind: 'context', text: `roles.${patch.role}:` })
      lines.push({ kind: 'add', text: `  - ${ruleLine(patch.rule)}`, rule: patch.index })
      break
    case 'replace':
      lines.push({ kind: 'context', text: `roles.${patch.role}:` })
      lines.push({ kind: 'remove', text: `  - ${ruleLine(patch.before)}`, rule: patch.index })
      lines.push({ kind: 'add', text: `  - ${ruleLine(patch.after)}`, rule: patch.index })
      break
    case 'remove':
      lines.push({ kind: 'context', text: `roles.${patch.role}:` })
      lines.push({ kind: 'remove', text: `  - ${ruleLine(patch.rule)}`, rule: patch.index })
      break
    case 'set-default':
      lines.push({ kind: 'remove', text: `defaultDecision: ${patch.before}` })
      lines.push({ kind: 'add', text: `defaultDecision: ${patch.after}` })
      break
    case 'add-role':
      lines.push({
        kind: 'add',
        text: patch.copiedFrom === undefined
          ? `roles.${patch.role}: []`
          : `roles.${patch.role}:   # 复制自 ${patch.copiedFrom}（${patch.rules.length} 条）`,
      })
      break
    case 'remove-role':
      lines.push({ kind: 'remove', text: `roles.${patch.role}:   # ${patch.ruleCount} 条` })
      break
  }
  return lines
}

/**
 * Several changes as one diff.
 *
 * A batch (dead-rule cleanup) is still one decision for the reader, so the diffs sit
 * in one block; each begins with its own `roles.…` context line, which is what keeps
 * three removals in three roles readable without a separator.
 * @param patches - the changes, in write order.
 * @returns ordered diff lines.
 */
export function diffLines(patches) {
  const list = Array.isArray(patches) ? patches : [patches]
  return list.flatMap(patch => patchLines(patch))
}

/** The role being changed, in business language when the document names it. */
function who(facts) {
  if (facts.role === undefined) return '所有人'
  return roleLabels([{ name: facts.role, description: facts.roleDescription }])
}

/**
 * The subject of a sentence: who, doing what.
 *
 * One place builds it so the role and the tool never end up as two adjacent
 * bracketed names (`「运维人员」「bash」`), which reads like a machine.
 * @param facts - the plan card.
 * @returns the clause.
 */
function subjectOf(facts) {
  const patch = facts.patch
  if (patch.op === 'set-default') return '没写规矩的调用'
  if (patch.op === 'add-role' || patch.op === 'remove-role') return `「${who(facts)}」这个身份`
  const rule = patch.op === 'replace' ? patch.after : patch.rule
  const tool = rule.tool === '*' ? '任何工具' : `「${rule.tool}」`
  return rule.command === undefined
    ? `「${who(facts)}」用${tool}时`
    : `「${who(facts)}」用${tool}碰到特定命令时`
}

/**
 * The card's headline: one sentence saying what will change.
 * @param facts - the plan card.
 * @returns the sentence.
 */
export function planHeadline(facts) {
  // A cleanup is one sentence about several rules, not several sentences.
  if (facts.action === 'rbac.remove-dead-rules') {
    const count = facts.patches.length
    return count === 1
      ? '这条规矩永远不会命中，我把它删掉。'
      : `这 ${count} 条规矩永远不会命中，我把它们一起删掉。`
  }

  const patch = facts.patches[0]
  if (patch.op === 'set-default') {
    return patch.after === 'deny'
      ? '以后没写规矩的调用，一律直接拒绝。'
      : '以后没写规矩的调用，一律直接放行。'
  }
  if (patch.op === 'add-role') {
    return patch.copiedFrom === undefined
      ? `新建「${who(facts)}」，先不给它任何权限。`
      : `新建「${who(facts)}」，权限照抄「${patch.copiedFrom}」。`
  }
  if (patch.op === 'remove-role') return `删掉「${who(facts)}」这个身份。`

  const after = patch.op === 'replace' ? patch.after : patch.rule
  const subject = subjectOf(facts)
  if (patch.op === 'remove') return `${subject}不再受这条规矩管，交给后面的规矩或默认设置。`
  if (patch.op === 'replace') {
    return `${subject}会从「${DECISION_WORD[patch.before.decision]}」变成「${DECISION_WORD[after.decision]}」。`
  }
  return `以后${subject}${after.decision === 'ask' ? '会先问你一句' : `会被${DECISION_WORD[after.decision]}`}。`
}

/** Risk lines for a card, mapped by code. */
export function riskLines(risks) {
  return risks.map(risk => {
    switch (risk.code) {
      case 'approval-when-absent':
        return { level: 'warn', text: '你不在的时候，这类操作会被直接拒绝，不是放行。' }
      case 'immediate-deny':
        return { level: 'warn', text: '生效后这类操作马上就不能用了，正在跑的会话下一步就会被拦。' }
      case 'role-left-empty':
        return { level: 'high', text: `删完「${risk.role}」一条规矩都不剩，之后全看默认设置（${DECISION_WORD[risk.defaultDecision]}）。` }
      case 'new-role-no-profile':
        return { level: 'info', text: '新身份没有执行档位，会话原来是什么档位就用什么；没规矩时看默认设置。' }
      case 'default-allow-blast':
        return { level: 'high', text: `有 ${risk.changes} 组组合会从「拦」变成「放」，包括没配过权限的人。` }
      case 'preset-unverifiable':
        return { level: 'info', text: '有没有预设在用这个身份，这里查不到；改完若报"未知角色"，回滚就行。' }
      case 'dead-rule-disputed':
        return { level: 'info', text: `另外 ${risk.count} 条我以为是死的，但引擎说删了会改变结果，所以没动它们。` }
    }
  })
}

/** Refusal wording, keyed by code. */
export function refusalText(refusal) {
  const roles = (refusal.roles ?? []).join('、')
  switch (refusal.code) {
    case 'unsupported':
      return { title: '这个我改不了', body: '我只会改权限：增删规矩、改规矩结论、改默认值、增删身份。' }
    case 'role-required':
      return { title: '要改给谁？', body: '告诉我是哪个身份，我才好动手。' }
    case 'role-unknown':
      return { title: '没有这个身份', body: roles === '' ? '现在一个身份都没有。' : `现在有：${roles}。` }
    case 'role-exists':
      return { title: '这个身份已经有了', body: `现在是：${roles}。换个名字，或者直接改它的规矩。` }
    case 'tools-required':
      return { title: '要管哪个工具？', body: '说一句"管 bash"或"管写文件"，我才知道拦什么。' }
    case 'command-invalid':
      return { title: '这个条件我认不出来', body: '命令条件得是能用的写法。换个说法试试？' }
    case 'no-op':
      return { title: '现在已经这样了', body: '这条改了等于没改。' }
    case 'decision-required':
      return { title: '改成什么？', body: '是"直接拒绝"、"先问你一句"，还是"直接放行"？' }
    case 'decision-mismatch':
      return {
        title: '对不上',
        body: `第 ${refusal.ruleIndex} 条现在是「${DECISION_WORD[refusal.actual]}」，跟你说的不一致，我就不按它改了。`,
      }
    case 'not-found':
      return {
        title: '没找到这条规矩',
        body: refusal.nearBy !== undefined && refusal.nearBy.length > 0
          ? `这个身份里结论对得上的规矩是第 ${refusal.nearBy.map(entry => entry.index).join('、')} 条。`
          : '这个身份里没有能对上的规矩。',
      }
    case 'role-in-use':
      return {
        title: '这个身份还在用',
        body: `还被 ${(refusal.refs ?? []).join('、')} 引用。删了它们会变成未知身份，全部被拒。`,
      }
    case 'no-dead-rules':
      return {
        title: '这次没有可删的',
        body: '文档里现在没有永远不命中的规矩——要么已经清过了，要么我这次看错了。',
      }
  }
}

/** Fetch-level failures, each with a next step rather than an apology. */
export const PLAN_ERRORS = {
  'utterance-required': '说一句想改什么，比如"运维执行命令前先问我"。',
  'model-timeout': '模型那边超时了。再点一次试试？',
  'client-cancelled': '你把这次停掉了。',
  'empty-reply': '模型没给出结果。再试一次？',
  'intent-invalid': '模型回的东西我读不懂，原文在下面。',
  'action-not-allowed': '这个我做不到，我只会改权限。',
  'model-unavailable': '模型这会儿连不上。',
  'plan-unavailable': '读不到现在的规矩，没法出方案。',
}

/** Why a write stopped itself, in one clause each. */
const ROLLBACK_CAUSE = {
  'reload-timeout': '改完了，可新的规矩一直没加载进来。',
  'verify-mismatch': '加载进来的规矩和文件里写的不一致。',
  'write-failed': '写下去的字节和文件里的不一样。',
  'write-error': '文件没写成。',
}

/**
 * The write path's words: the button, the terminal state, and how a refusal reads.
 *
 * Same voice rules as everywhere else: judgement first, one sentence one point,
 * and no sentence that pretends a failure was routine.
 */
export const APPLY = {
  write: '写入这条',
  writing: '我在改文件，等一下。',
  /** The terminal state. The card stays; only the footer changes. */
  applied: '✓ 已生效',
  appliedWhere: result => `写进了 ${result.path}，${result.bytes} 字节。`,
  appliedReload: result => `从落盘到新规矩开始拦，用了 ${result.reloadMs} 毫秒。我拿 ${result.probes} 组调用比过，结论和文件一致。`,
  appliedAlso: paths => `顺手删了 ${paths.join('、')}：不删这份文件就读不进来。`,
  undo: '撤销这次修改',
  undoing: '我改回去。',
  undone: '已经改回去了，和写之前一样。',
  undoneUndoHint: '再点写入可以再改一次。',
  rejected: '这次写不进去',
  conflictTitle: '文件已经变了',
  conflictBody: '我这张卡是按刚才的文件算的，现在文件不一样了。我按新的重算一遍，你再核一遍。',
  conflictAction: '重新出方案',
  rolledBackTitle: '没写成，已经退回去了',
  rolledBackBody: cause => `${ROLLBACK_CAUSE[cause] ?? '这次没成。'}文件回到写之前的样子。`,
  rolledBackKept: backup => `备份留在 ${backup}，想再来一次就点下面。`,
  rolledBackFailed: path => `退回去也没成功。你手动看一眼 ${path}，备份在下面。`,
  retry: '再试一次',
}

/** Refusals from the writer, keyed by code. */
export const APPLY_ERRORS = {
  'role-forbidden': '你这个身份不能改权限。',
  'role-unknown': '我分不清你现在是哪个会话，所以不敢写。',
  'session-required': '我分不清你现在是哪个会话，所以不敢写。',
  'role-unavailable': '查不到你的身份，现在不敢写。',
  'apply-unavailable': '改权限的组件没挂上，写不进去。',
  'bad-patch': '这次请求我没看懂，重来一次。',
  'bad-request': '这次请求我没看懂，重来一次。',
  unknown: '这次没写成，原因我没拿到。',
}
