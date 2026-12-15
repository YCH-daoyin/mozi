/**
 * 角色的「人话名字」。
 *
 * 为什么单独一个文件：`roleId` 是给 RBAC 用的标识（`admin` / `viewer` / `writing`），
 * 不能改——改了权限就查不到。但货架卡片上直接写 `writing · writing_draft · writing_rewrite …`，
 * 等于把内部编号摆给老板看，还被截断。
 *
 * 所以只在**展示层**翻译：认识的翻成中文，不认识的退成「N 件工具」，
 * 至少不把标识当说明文字挂出去。
 *
 * 与 `index.ts` 里 staff 接口的 `displayRole` 保持同一套口径——
 * 两处写法不一样的话，同一个人在左栏和货架上会有两个头衔。
 *
 * @module ui-copilot/client/role-label
 */

/** 已知角色的中文名。新增角色时在这里加一行；不加也不会崩（退成工具数）。 */
export const ROLE_LABEL = {
  writing: '写长篇小说的',
}

/**
 * 没有专门头衔时，按"这个人怎么用"退一档。
 *
 * `roleId` 是 RBAC 权限名（`admin` / `viewer`），不是职务——金镶玉的 roleId 是 admin，
 * 可她不是"管理员"，她是陪人过日子的。把权限名当简介写，等于把机器的词贴在人脸上。
 */
export const PURPOSE_LABEL = {
  companion: '陪人过日子的',
  task: '替你干活的',
  crew: '编队里的一员',
  work: '叫一次动一次',
}

/**
 * 把 roleId + tools 拼成一句人话。
 *
 * @param {string} roleId - RBAC 角色标识。
 * @param {readonly string[]} [tools] - 出厂装上的工具。
 * @returns {string} 卡片副标题。
 */
export function roleLabel(expert) {
  const roleId = expert?.roleId
  const tools = expert?.tools
  const known = ROLE_LABEL[roleId]
  if (known !== undefined) return known
  const byPurpose = PURPOSE_LABEL[expert?.purpose]
  if (byPurpose !== undefined) return byPurpose
  const count = Array.isArray(tools) ? tools.length : 0
  return count === 0 ? '无工具' : `${roleId} · ${count} 件工具`
}
