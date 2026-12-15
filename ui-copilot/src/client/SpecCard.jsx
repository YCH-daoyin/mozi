/**
 * 「他的出厂设置」：这个人是按什么造出来的，一层一层摆出来。
 *
 * 为什么单做一张卡：右侧本来就是"随人变"的地方，可点开鲁班只见店、厂、产线，
 * 唯独看不见"他这个人"——能力几样、边界哪档、有没有武功。造人的看不见人造的，
 * 就只能靠猜。
 *
 * 三条规矩：
 * - **只读**：系统角色改他就是改代码，界面不给假按钮；
 * - **分层**：和装配线同一套八层，名字一致，用户不用学两套词；
 * - **说真话**：武功还没建就写"还没有"，不拿空行冒充"没配"。
 *
 * @module ui-copilot/client/SpecCard
 */

import { useEffect, useState } from 'react'

import { LifeChart } from './LifeChart.jsx'
import styles from './SpecCard.module.css'
import { readHandle } from './who.js'

export function SpecCard({ entityId }) {
  const [spec, setSpec] = useState(null)
  const [open, setOpen] = useState(false)

  useEffect(() => {
    let alive = true
    setSpec(null)
    const id = encodeURIComponent(entityId ?? '')
    const who = encodeURIComponent(readHandle())
    fetch(`/copilot/entity/spec?entityId=${id}&user=${who}`, { credentials: 'same-origin' })
      .then(response => response.json())
      .then(body => { if (alive && body?.ok === true) setSpec(body) })
      .catch(() => {})
    return () => { alive = false }
  }, [entityId])

  if (spec === null) return null

  return (
    <section className={styles.card} data-ui-copilot="entity-spec" data-system={spec.system ? 'true' : 'false'}>
      <button type="button" className={styles.head} onClick={() => setOpen(value => !value)}>
        <span className={styles.title}>{spec.name} · 出厂设置</span>
        <span className={styles.tag} data-system={spec.system ? 'true' : 'false'}>
          {spec.system ? '系统角色 · 只读' : '你造的 · 可重造'}
        </span>
        <span className={styles.chevron}>{open ? '收起' : '展开'}</span>
      </button>

      {open ? (
        <div className={styles.body}>
          <ol className={styles.layers}>
            {spec.layers.map(layer => (
              <li key={layer.id} className={styles.layer} data-layer={layer.id}>
                <span className={styles.name}>{layer.name}</span>
                <span className={styles.value}>{layer.value}</span>
                <span className={styles.note}>{layer.note}</span>
              </li>
            ))}
          </ol>
          <p className={styles.edit}>{spec.editNote}</p>
        </div>
      ) : null}
      {/**
        * 她这一天：放在卡**外面**（下面），不塞进"展开"里。
        * 理由：出厂设置是"她是谁"，作息与情绪是"她这两天过得怎样"——
        * 前者一眼看完就收起，后者是老板想随口问起时能核对的东西。
        */}
      <LifeChart name={entityId} />
    </section>
  )
}
