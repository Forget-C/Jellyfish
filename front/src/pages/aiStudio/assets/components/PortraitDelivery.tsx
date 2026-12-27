import { useState } from 'react'
import { Alert, Button, Modal, Space } from 'antd'
import { StudioEntitiesService, StudioGenerationTasksService, type TaskOutputRead, type TaskResultRead } from '../../../../services/generated'
import { apiErrorMessage } from '../../../../services/apiErrorMessage'
import { useUiText } from '../../../../uiText'
import { CandidateActorPicker, type AppendTarget } from './CandidateActorPicker'
import { portraitViewNames } from './CandidateViews'

/** 以原任务编号恢复缺少的交付。更换演员只能另行采用。 */
export function PortraitDelivery({ result, output, refresh }: {
  result: TaskResultRead
  output: TaskOutputRead
  refresh: () => void
}) {
  const t = useUiText()
  const [mode, setMode] = useState<'recover' | 'adopt'>()
  const [target, setTarget] = useState<AppendTarget>()
  const [requestId, setRequestId] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const basis = result.metadata?.appearance_candidate
  const legacy = result.metadata?.legacy_portrait
  const actorId = legacy?.asset_type === 'actor' && !legacy.target_removed ? legacy.entity_id : basis?.portrait_actor_id
  const projectId = legacy ? legacy.project_id : basis?.project_id
  if ((!actorId && legacy?.asset_type !== 'character') || legacy?.target_removed || output.deleted ||
    !['succeeded', 'failed', 'cancelled'].includes(result.status)) return null
  const angle: keyof typeof portraitViewNames = basis?.view?.angle ?? 'UNKNOWN'
  const adopt = mode === 'adopt'
  const recoverSlot = !adopt && legacy?.asset_type === 'actor'
  const invalid = !target || target.id === actorId || target.photos.some(row => row.file_id === output.file_id)
  const show = (action: 'recover' | 'adopt') => {
    setError('')
    setTarget(undefined)
    setMode(action)
  }
  const submit = async () => {
    setBusy(true)
    setError('')
    try {
      if (adopt) {
        if (invalid || !target) return
        const { data } = await StudioEntitiesService.adoptCandidatePhotos({
          entityId: target.id, requestBody: {
            project_id: projectId, request_id: requestId,
            images: [{ task_id: result.task_id, ordinal: output.ordinal, file_id: output.file_id, view_angle: angle }],
          },
        })
        if (data?.[0]?.file_id !== output.file_id) throw new Error(t('请重读任务结果'))
      } else {
        const { data } = await StudioGenerationTasksService.recoverPortraitDelivery({ taskId: result.task_id })
        if (data?.delivery_status !== 'published' || data.file_id !== output.file_id) throw new Error(t('请重读任务结果'))
      }
      setMode(undefined)
      refresh()
    } catch (reason) {
      setError(apiErrorMessage(reason))
    } finally { setBusy(false) }
  }
  return <>
    <Space wrap>
      {actorId && (!legacy || legacy.parameters.count === 1) && !result.cancel_requested && result.status !== 'cancelled' && !basis?.portrait_changes?.unavailable &&
        (!output.delivery_status || output.delivery_status === 'conflicted') &&
        <Button onClick={() => show('recover')}>{t('恢复原交付')}</Button>}
      <Button onClick={() => show('adopt')}>{t('另行采用')}</Button>
    </Space>
    <Modal open={!!mode} destroyOnHidden title={adopt ? t('另行采用') : t('恢复原交付')} zIndex={1500}
      onCancel={() => setMode(undefined)} closable={!busy} okButtonProps={{ disabled: adopt && invalid }}
      maskClosable={false} keyboard={!busy} cancelButtonProps={{ disabled: busy }}
      confirmLoading={busy} okText={adopt ? t('确认补入档案') : t('确认补交')} onOk={submit}>
      <p>{adopt ? t('选择另一位演员。原交付记录不变，不会重新生成。') : t('仅补交已归档的原图，不会重新生成。')}</p>
      <p className="break-all">{t('输出')} #{output.ordinal + 1} · {output.file_id}{!recoverSlot && <> · {t(portraitViewNames[angle])}</>}</p>
      {recoverSlot && <p className="break-all">{t('原槽位')} #{legacy.slot_id} · {t('仅填入仍为空且版本未变的原槽位，保留原槽位视角。不会新增照片或覆盖已有图片，可能成为主图或视角默认图。')}</p>}
      <p className="break-all">{t('原目标')} · {legacy ? legacy.entity_id : <>{basis?.actor?.name} · {actorId}</>}</p>
      {adopt && <>
        <CandidateActorPicker projectId={projectId ?? undefined} disabled={busy} value={target}
          onChange={value => { setTarget(value); setRequestId(crypto.randomUUID()); setError('') }} />
        {target && invalid && <Alert message={t('请选择未使用这张图片的其他演员。')} type="warning" />}
      </>}
      {error && <Alert message={error} type="warning" />}
    </Modal>
  </>
}
