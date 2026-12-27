import { Button } from 'antd'
import type { PlanRead } from '../../../../services/generated'
import { useUiText } from '../../../../uiText'
import type { DesignFocus } from './designFocus'

type Props = { plan: PlanRead; locate: (focus: DesignFocus) => void; id: string }

/** 镜号仅用于显示。拆合后找不到原编号时保留回执，不能跳到同号新镜。 */
export function ShotLink({ plan, locate, id }: Props) {
  const t = useUiText()
  const index = plan.shots?.findIndex(row => row.id === id) ?? -1
  if (index < 0) return <span>{t('原镜头已变化，请重新核对')}</span>
  return <Button size="small" onClick={event => {
    event.currentTarget.focus()
    locate({ part: 'shot', target: id })
  }}>{t('定位第 {{count}} 镜', { count: index + 1 })}</Button>
}

export function ScriptLink({ plan, locate, id }: Props) {
  const t = useUiText()
  if (!plan.structured_script.scenes.some(scene => scene.items.some(item => item.id === id))) return null
  return <Button size="small" onClick={event => {
    event.currentTarget.focus()
    locate({ part: 'script-item', target: id })
  }}>{t('定位剧本条目')}</Button>
}
