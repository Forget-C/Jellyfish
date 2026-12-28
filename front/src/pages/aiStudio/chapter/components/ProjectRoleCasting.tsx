import { Alert, Button, Space } from 'antd'
import { useEffect, useMemo, useState } from 'react'
import { ApiError, StudioRoleCastingService, type CastingCharacter, type PlanRead, type ProductionUse, type RoleCasting } from '../../../../services/generated'
import { apiErrorMessage } from '../../../../services/apiErrorMessage'
import { useUiText } from '../../../../uiText'

const label = (row: CastingCharacter) => row.name + ' · ' + row.id.slice(0, 8)

/** 项目对应单独提交，不代替弹窗底部的本场选用。 */
export function ProjectRoleCasting({ projectId, plan, use, participant, selected, disabled, onBusy }: {
  projectId: string; plan: PlanRead; use: ProductionUse; participant: string
  selected?: CastingCharacter; disabled: boolean; onBusy: (busy: boolean) => void
}) {
  const t = useUiText()
  const [view, setView] = useState<RoleCasting | null>()
  const [error, setError] = useState('')
  const [reload, setReload] = useState(0)
  const [saveError, setSaveError] = useState('')
  const [preview, setPreview] = useState(false)
  const [saving, setSaving] = useState(false)
  const position = useMemo(() => ({
    chapter_id: plan.chapter_id, plan_id: plan.id, scene_id: use.scene_id, participant_id: participant, item_id: use.item_id,
  }), [plan.chapter_id, plan.id, use.scene_id, participant, use.item_id])
  useEffect(() => {
    setView(undefined)
    setError('')
    setPreview(false)
    const request = StudioRoleCastingService.resolveRoleCasting({ projectId, requestBody: position })
    request.then(({ data }) => { if (!request.isCancelled) setView(data ?? null) })
      .catch(reason => { if (!request.isCancelled) setError(apiErrorMessage(reason)) })
    return () => request.cancel()
  }, [projectId, position, plan.revision, reload])
  useEffect(() => {
    setPreview(false)
    setSaveError('')
  }, [selected?.id])
  if (error) return <Alert type="warning" message={error}
    action={<Button onClick={() => setReload(value => value + 1)}>{t('重试')}</Button>} />
  if (!view) return view === null ? <p>{t('未关联明确的项目故事角色')}</p> : null
  const current = view.candidates.find(row => row.id === view.default_id)
  const candidates = view.candidates.filter(row => row.id !== view.default_id)
  const save = async (action: 'candidate' | 'default') => {
    if (!selected || saving || disabled) return
    setSaveError('')
    onBusy(true)
    setSaving(true)
    try {
      const { data } = await StudioRoleCastingService.saveRoleCasting({ projectId, requestBody: {
        ...position, action, character_id: selected.id, character_name: selected.name, basis: view.basis,
      } })
      if (data) setView(data)
      setPreview(false)
    } catch (reason) {
      setSaveError(apiErrorMessage(reason))
      if (reason instanceof ApiError && reason.status === 409) {
        setPreview(false)
        setReload(value => value + 1)
      }
    } finally { onBusy(false); setSaving(false) }
  }
  const oldValue = current ? label(current) : t('未设置')
  return <div>
    <strong>{t('项目故事角色')} · {view.identity_name} · {view.stage} · {(view.role_id ?? view.identity_id).slice(0, 8)}</strong>
    <p>{t('项目默认')} · {oldValue}<br />{t('项目候选')} · {candidates.map(label).join('、') || t('暂无')}</p>
    {saveError && <Alert type="warning" message={saveError} />}
    {selected && selected.id !== view.default_id && (preview ? <>
      <p>{oldValue} → {label(selected)}</p>
      <p>{t('仅更改上述阶段的默认对应，供新方案参考。原角色保留为候选。其他阶段、已有方案和默认演员保持不变。')}</p>
      <Space wrap>
        <Button disabled={saving} onClick={() => setPreview(false)}>{t('取消变更')}</Button>
        <Button disabled={disabled} loading={saving} onClick={() => save('default')}>{t('确认设为项目默认')}</Button>
      </Space>
    </> : <Space wrap>
      {!candidates.some(row => row.id === selected.id) &&
        <Button disabled={disabled} loading={saving} onClick={() => save('candidate')}>{t('加入项目候选')}</Button>}
      <Button disabled={disabled || saving} onClick={() => setPreview(true)}>{t('设为项目默认')}</Button>
    </Space>)}
  </div>
}
