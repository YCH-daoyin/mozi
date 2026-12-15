/**
 * M2 skeleton body: the thing the right-sidebar tab renders.
 *
 * It carries no data and no behaviour. Its purpose is to be *findable*: the
 * hashed class from {@link styles} lands in the DOM, so a dump proves the CSS
 * Modules pipeline ran, and the black-on-white box proves nothing inherited from
 * the host is bleeding into it.
 *
 * @module dsh-plugin-ui-copilot/client/skeleton
 */

import styles from './Skeleton.module.css'

/**
 * Render the placeholder panel.
 * @returns the skeleton element.
 */
export function Skeleton() {
  return (
    <div className={styles.root} data-ui-copilot="skeleton">
      <div className={styles.title}>Copilot 骨架</div>
      <div className={styles.note}>M2 · 右栏标签页注册验证</div>
      <div className={styles.note} id="ui-copilot-probe">
        CSS Modules 已生效
      </div>
    </div>
  )
}
