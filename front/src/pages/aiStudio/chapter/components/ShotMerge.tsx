import { ProductionImpact } from './ProductionImpact'
import { Button, Input, Space } from 'antd'
import { useState } from 'react'
import type { PlanRead, PlanShot } from '../../../../services/generated'
import { useUiText } from '../../../../uiText'
import type { ShotChange } from './ShootingPlanName'

/** 不从拍法文字推测兼容性。不同决定必须由用户明确选择或改写。 */
export function ShotMerge({ plan, first, second, busy, save, close }: {
  plan: PlanRead
  first: PlanShot
  second: PlanShot
  busy: boolean
  save: (value: ShotChange) => Promise<boolean>
  close: () => void
}) {
  const t = useUiText()
  const [id] = useState(() => crypto.randomUUID())
  const [technique, setTechnique] = useState(first.technique === second.technique ? first.technique : '')
  const stages = [first, second]
  return <>
    <p>{t('核对两镜原稿与连续性，无法连续表达请取消合镜')}</p>
    {stages.map(stage => <p key={stage.id}>{stage.original_number} {stage.picture} {stage.sound} · {stage.technique}
      {' · '}{stage.duration} {t('秒')} {typeof stage.limit_seconds === 'number' && <>{t('时限秒数')} {stage.limit_seconds}</>}</p>)}
    <p>{t('预计秒数')} · {Number((first.duration + second.duration).toFixed(9))}</p>
    <ProductionImpact plan={plan} stages={stages} />
    <Space wrap>
      <Button disabled={busy} onClick={() => setTechnique(first.technique)}>{t('采用前镜拍法')}</Button>
      <Button disabled={busy} onClick={() => setTechnique(second.technique)}>{t('采用后镜拍法')}</Button>
      <Button disabled={busy} onClick={() => setTechnique(stages.map(row => row.technique).join(' → '))}>{t('按阶段保留')}</Button>
    </Space>
    <label>{t('合镜拍法')}<Input disabled={busy} value={technique} onChange={e => setTechnique(e.target.value)} /></label>
    <Space wrap>
      <Button disabled={busy || !technique.trim()} onClick={async () => {
        if (await save({ merge_shots: { first: first.id, second: second.id, id, technique: technique.trim() },
          confirm_original: true })) close()
      }}>{t('确认合镜')}</Button>
      <Button disabled={busy} onClick={close}>{t('取消合镜')}</Button>
    </Space>
  </>
}
