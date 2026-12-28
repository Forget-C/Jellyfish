import { Alert, Button, Checkbox } from 'antd'
import { useState } from 'react'
import { StudioRoleCastingService, type PlanRead, type PlanCastingSuggestion } from '../../../../services/generated'
import { apiErrorMessage } from '../../../../services/apiErrorMessage'
import { useUiText } from '../../../../uiText'

const reasons = {
  stage: '请先指明故事阶段', review: '剧本有待核对的内容', unlinked: '请核对项目关联与故事阶段',
  invalid: '原默认已失效', candidate: '仅有候选，请自行选择', empty: '未设项目默认',
}

export type DefaultRows = Record<string, PlanCastingSuggestion & { skipped?: boolean }>

/** 只有本次预览中勾选的位置随方案一起保存。 */
export function PlanDefaultCasting({ projectId, chapterId, scenes, order, disabled, rows, change }: {
  projectId: string; chapterId: string; scenes: PlanRead['structured_script']['scenes']; order: string[]; disabled: boolean
  rows?: DefaultRows; change: (rows?: DefaultRows) => void
}) {
  const t = useUiText()
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const preview = async () => {
    setLoading(true)
    setError('')
    change()
    try {
      const { data } = await StudioRoleCastingService.previewPlanCasting({ projectId, chapterId })
      change(data ?? {})
    } catch (cause) { setError(apiErrorMessage(cause)) } finally { setLoading(false) }
  }
  return <div style={{ overflowWrap: 'anywhere' }}>
    <Button disabled={disabled} loading={loading} onClick={preview}>{t('预览项目默认选角')}</Button>
    {error && <Alert type="warning" message={error} />}
    {rows && <>
      <p>{t('保存方案时沿用勾选的制作角色，不选择演员或图片。')}</p>
      {Object.entries(rows).map(([id, row]) => {
        if (!order.includes(row.scene_id)) return null
        const label = [t('第 {{count}} 场', { count: scenes.findIndex(scene => scene.id === row.scene_id) + 1 }), row.name, row.stage].filter(Boolean).join(' · ')
        const candidates = row.candidates ?? []
        const role = candidates.find(c => c.id === row.default_id)
        return <div key={id}>{role && !row.reason
          ? <Checkbox disabled={disabled} checked={!row.skipped} onChange={event => change({ ...rows,
            [id]: { ...row, skipped: !event.target.checked },
          })}>{label} → {role.name} · {role.id.slice(0, 8)}</Checkbox>
          : [label, row.reason && t(reasons[row.reason]), candidates.map(c => c.name).join('、')].filter(Boolean).join(' · ')}</div>
      })}
    </>}
  </div>
}
