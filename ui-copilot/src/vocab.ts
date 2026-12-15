/**
 * Turning policy vocabulary into sentences a non-engineer can act on.
 *
 * The rule here is the opposite of "be helpful": when a label cannot be derived
 * from the document, say so and keep the original name. A guessed business term
 * ("上网" for `curl | sh`) is worse than a technical one, because the reader
 * approves a sentence, not a regex.
 *
 * @module dsh-plugin-ui-copilot/vocab
 */

/** Tools whose action is unambiguous enough to translate. */
const KNOWN_TOOLS: Readonly<Record<string, string>> = {
  read: '看文件',
  read_image: '看图片',
  write: '写文件',
  edit: '改文件',
  apply_patch: '批量改文件',
  bash: '执行命令',
  shell: '执行命令',
  run_code: '运行代码',
  ls: '列目录',
  glob: '找文件',
  grep: '搜内容',
}

/**
 * Command patterns whose business meaning is genuinely known.
 *
 * Each entry is a *narrow* description of the effect, not of the syntax. If a
 * pattern is not here, the caller must degrade instead of paraphrasing: a regex
 * nobody translated is a condition nobody can judge.
 */
const COMMAND_MEANINGS: ReadonlyArray<{ readonly pattern: RegExp; readonly phrase: string }> = [
  { pattern: /\brm\s+-[a-zA-Z]*[rf]/, phrase: '删除文件' },
  { pattern: /\bsudo\b|\bsu\b/, phrase: '用管理员身份执行' },
  { pattern: /\(curl\|wget\)\s*\|/, phrase: '从网上下载后立刻执行' },
  { pattern: /\bcurl\b|\bwget\b/, phrase: '访问网络地址' },
  { pattern: /\bchmod\b|\bchown\b/, phrase: '改文件权限' },
  { pattern: /\bgit\s+push\b/, phrase: '提交代码到远端' },
  { pattern: /\bnpm\s+(install|i)\b|\bpip\s+install\b/, phrase: '安装软件包' },
  { pattern: /\bdocker\b/, phrase: '操作容器' },
  { pattern: /\bkill\b|\bpkill\b/, phrase: '结束进程' },
]

/**
 * Business name for a role.
 *
 * Reads `description` from the rules document when the deployment declared one;
 * otherwise shows the raw name and says out loud that it has no label, so the
 * reader knows the difference between "this is what it is called" and "nobody
 * named it".
 * @param role - role name as it appears in the document.
 * @param description - declared description, if any.
 * @returns the label to print.
 */
export function roleLabel(role: string | undefined, description: string | undefined): string {
  if (role === undefined) return '没有绑定身份的人'
  if (description !== undefined && description.trim() !== '') return description.trim()
  return `${role}（未命名角色）`
}

/**
 * Business phrase for a tool call.
 *
 * Unknown tools keep their original name: a company-private `plc_write` must
 * read as `plc_write`, never as "某类写操作".
 * @param tool - tool name or glob from the rule.
 * @returns a phrase usable as "以后〔角色〕〔phrase〕…".
 */
export function toolLabel(tool: string): string {
  const known = KNOWN_TOOLS[tool]
  if (known !== undefined) return known
  if (tool === '*') return '使用任何工具'
  if (tool.includes('*') || tool.includes('?')) return `使用匹配 ${tool} 的工具`
  return `执行「${tool}」时`
}

/**
 * Business meaning of a `command` condition, when it is knowable.
 * @param command - regex source from the rule.
 * @returns a phrase, or undefined when the caller must degrade.
 */
export function commandLabel(command: string): string | undefined {
  for (const entry of COMMAND_MEANINGS) {
    if (entry.pattern.test(command) || command === entry.pattern.source) return entry.phrase
  }
  return undefined
}

/**
 * Whether a rule's condition can be stated in one sentence.
 * @param command - regex source, if the rule declared one.
 * @returns the phrase, or undefined when it must degrade.
 */
export function conditionLabel(command: string | undefined): string | undefined {
  return command === undefined ? undefined : commandLabel(command)
}

/** The collapsed technical line for a rule, in the order the engine evaluates it. */
export function ruleFacts(rule: {
  readonly tool: string
  readonly decision: string
  readonly command?: string
  readonly paths?: readonly string[]
  readonly reason?: string
}): string {
  const parts = [`tool: ${rule.tool}`, `decision: ${rule.decision}`]
  if (rule.command !== undefined) parts.push(`command: ${rule.command}`)
  if (rule.paths !== undefined && rule.paths.length > 0) parts.push(`paths: [${rule.paths.join(', ')}]`)
  if (rule.reason !== undefined) parts.push(`reason: ${rule.reason}`)
  return parts.join('  ·  ')
}
