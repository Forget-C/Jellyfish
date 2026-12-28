import { useActorNameConflict } from './useActorNameConflict'
import { useRef, useState } from 'react'
import { Alert, Button, Checkbox, Input, Select, Space, Tag } from 'antd'
import { StudioEntitiesService } from '../../../../services/generated'
import { apiErrorMessage } from '../../../../services/apiErrorMessage'
import { useUiText } from '../../../../uiText'
import { CandidateActorPicker, type AppendTarget } from './CandidateActorPicker'
import { receiptUncertain } from './useAppearanceRequest'
import { viewNames } from './CandidateViews'

export type PhotoDraft = {
  name: string
  supplement: string
  angles: Record<string, string>
  primary: string
  defaults: Record<string, string>
  appending: boolean
  requestId?: string
  appendRequest?: { input: string; id: string }
}

export type CandidateCasting = {
  character?: string
  current: string
  onCast: (actor: { id: string; name: string }) => Promise<void>
}

/** 候选与已有图共用确认内容和建档回执，刷新失败只重试重读。 */
export function useActorPhotoConfirmation({ projectId, photos, hasSelection = photos.length > 0, casting, onCreated, onAppended, onClose }: {
  projectId?: string
  hasSelection?: boolean
  casting?: CandidateCasting
  photos: { fileId: string; viewAngle: string; taskId?: string; ordinal?: number }[]
  onAppended?: (id: string) => void | Promise<unknown>
  onCreated: (id: string) => void | Promise<unknown>
  onClose: () => void
}) {
  const t = useUiText()
  const [cast, setCast] = useState(false)
  const [appending, setAppending] = useState(false)
  const [target, setTarget] = useState<AppendTarget>()
  const [appendRequest, setAppendRequest] = useState<PhotoDraft['appendRequest']>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [name, setName] = useState('')
  const nameConflict = useActorNameConflict(name, setName, projectId)
  const [supplement, setSupplement] = useState('')
  const [angles, setAngles] = useState<Record<string, string>>({})
  const [primary, setPrimary] = useState('')
  const [defaults, setDefaults] = useState<Record<string, string>>({})
  const primaryId = photos.find(photo => photo.fileId === primary)?.fileId ?? photos[0]?.fileId
  const images = photos.map(({ fileId, viewAngle }) => ({ file_id: fileId, view_angle: angles[fileId] ?? viewAngle }))
  // 建档契约取同角度的首张为默认。仅在用户指定时交换该角度内的顺序。
  const first = new Map<string, number>()
  images.forEach(({ file_id, view_angle }, index) => {
    if (view_angle === 'UNKNOWN') return
    const previous = first.get(view_angle)
    if (previous === undefined) first.set(view_angle, index)
    else if (!appending && defaults[view_angle] === file_id) {
      const original = images[previous]
      images[previous] = images[index]
      images[index] = original
    }
  })
  const [created, setCreated] = useState(false)
  const [requestId, setRequestId] = useState<string>(() => crypto.randomUUID())
  const saving = useRef(false)

  const confirm = async () => {
    if (saving.current || !primaryId || (appending ? !target : !name.trim())) return
    saving.current = true
    setBusy(true)
    setError('')
    nameConflict.clear()
    let saved = created
    try {
      if (appending && onAppended && target) {
        if (!created) {
          const selected = images.map((image, i) => ({
            ...image, task_id: photos[i].taskId!, ordinal: photos[i].ordinal!,
          }))
          const input = JSON.stringify([target.id, projectId, selected])
          const request = appendRequest?.input === input ? appendRequest : { input, id: crypto.randomUUID() }
          setAppendRequest(request)
          await StudioEntitiesService.adoptCandidatePhotos({
            entityId: target.id, requestBody: {
              request_id: request.id, project_id: projectId ?? null, images: selected,
            },
          })
          saved = true
          setCreated(true)
        }
        await onAppended(target.id)
        onClose()
        return
      }
      if (!created) {
        await StudioEntitiesService.createImageSourceEntityApiV1StudioEntitiesEntityTypeImageSourcePost({
          entityType: 'actor',
          requestBody: {
            id: requestId, project_id: projectId, name: name.trim(),
            supplementary_info: supplement.trim() || undefined,
            images, primary_file_id: primaryId,
          },
        })
        saved = true
        setCreated(true)
      }
      if (casting && cast) await casting.onCast({ id: requestId, name: name.trim() })
      else await onCreated(requestId)
      onClose()
    } catch (cause) {
      if (!saved && !appending && await nameConflict.check(cause)) return
      const message = appending ? t('已补入档案，请重试刷新。') : t('资源已创建，列表刷新失败；重试不会重复创建。')
      setError(!saved && receiptUncertain(cause)
        ? t('未收到采用回执。请核对演员档案，保持内容和目标不变再次确认可找回原结果。')
        : (saved ? message : '') + apiErrorMessage(cause))
    } finally {
      saving.current = false
      setBusy(false)
    }
  }
  const castLabel = casting?.character ? t('创建并选用') : t('创建并待选')
  const actionLabel = created ? t('重试刷新') : appending ? t('确认补入档案') : casting && cast ? castLabel : t('确认创建演员')
  const action = <Button aria-label={actionLabel} type="primary" loading={busy}
    disabled={!primaryId || (appending ? !target : !name.trim())} onClick={confirm}>{actionLabel}</Button>
  const fields = primaryId && <>
    {error && <Alert type="error" message={error} />}
    {onAppended && <Space wrap>
      <Button disabled={busy || created || !appending} onClick={() => { setAppending(false); setTarget(undefined); setError('') }}>{t('创建新演员')}</Button>
      <Button disabled={busy || created || appending} onClick={() => { setAppending(true); setCast(false); setError('') }}>{t('补入已有档案')}</Button>
    </Space>}
    {appending ? <CandidateActorPicker projectId={projectId} disabled={busy || created} value={target}
      onChange={actor => { setTarget(actor); setError('') }} /> : <>
      {casting && <div>
        <Checkbox checked={cast} disabled={busy || created} onChange={event => setCast(event.target.checked)}>
          {casting.character ? t('同时选用为「{{name}}」的默认演员', { name: casting.character }) : t('将新演员设为待选人选')}
        </Checkbox>
        <div>{casting.character ? t('当前人选：{{name}}。选角未完成时仍保留新演员和档案照。', { name: casting.current }) :
          t('当前人选：{{name}}。仅在角色保存成功后选用，放弃角色会保留新演员和档案照。', { name: casting.current })}</div>
      </div>}
      <label>{t('演员姓名')}<Input aria-label={t('演员姓名')} maxLength={255} value={name}
        disabled={busy || created} onChange={event => setName(event.target.value)} /></label>
      {nameConflict.notice}
      <label>{t('外貌补充信息（可选）')}<Input.TextArea aria-label={t('外貌补充信息（可选）')} rows={2}
        maxLength={8000} value={supplement} disabled={busy || created} onChange={event => setSupplement(event.target.value)} /></label>
    </>}
  </>
  const photoFields = (fileId: string) => {
    const position = images.findIndex(image => image.file_id === fileId)
    const angle = images[position]?.view_angle
    if (!angle) return null
    const index = first.get(angle)
    const disabled = busy || created
    return <Space wrap>
      {images.length > 1 && <Tag>{t('档案照 {{number}}', { number: position + 1 })}</Tag>}
      <span>{t('档案照视角')} <Select aria-label={t('档案照视角')} value={angle} className="min-w-28"
        onChange={value => { setError(''); setAngles({ ...angles, [fileId]: value }) }} disabled={disabled}
        options={Object.entries(viewNames).map(([value, label]) => ({ value, label: t(label) }))} /></span>
      {appending ? target && <>
        {position === 0 && !target.photos.some(row => row.is_primary && row.file_id) && <Tag>{t('补为主图')}</Tag>}
        {position === index && !target.photos.some(row => row.view_angle === angle && row.is_view_default && row.file_id) &&
          <Tag>{t('补为视角默认图')}</Tag>}
      </> : <>
        {fileId === primaryId ? <Tag>{t('主图')}</Tag> :
          <Button disabled={disabled} onClick={() => setPrimary(fileId)}>{t('设为主图')}</Button>}
        {index !== undefined && (images[index].file_id === fileId ? <Tag>{t('视角默认图')}</Tag> :
          <Button disabled={disabled} onClick={() => { setError(''); setDefaults({ ...defaults, [angle]: fileId }) }}>{t('设为视角默认图')}</Button>)}
        {photos.length === 1 && <span>{t('这张照片将作为演员主图。指定视角后，也会作为该视角的默认图。')}</span>}
      </>}
    </Space>
  }
  const clearSelection = (fileId?: string) => {
    setError('')
    if (!fileId || photos.length <= 1) {
      setAppending(false)
      setCast(false)
      setTarget(undefined)
    }
    if (!fileId || primary === fileId) setPrimary('')
    setAngles(Object.fromEntries(Object.entries(angles).filter(([id]) => fileId && id !== fileId)))
    setDefaults(Object.fromEntries(Object.entries(defaults).filter(([, id]) => fileId && id !== fileId)))
  }
  const dirty = !created && (!!target || !!appendRequest && appending || !!name || !!supplement || !!primary || Object.keys(angles).length > 0 || hasSelection)
  const draft = { name, supplement, angles, primary, defaults, appending, requestId, appendRequest }
  const restore = (value: PhotoDraft) => {
    // 恢复同一次确认的请求身份。服务端重核主体、范围和内容，不能按姓名猜测结果。
    setRequestId(value.requestId ?? crypto.randomUUID())
    setAppendRequest(value.appendRequest)
    setName(value.name)
    setSupplement(value.supplement)
    setAngles(value.angles)
    setPrimary(value.primary)
    setDefaults(value.defaults)
    setAppending(value.appending)
    // 恢复不预选改投或选角，须按当前人选和档案重新确认。
    setTarget(undefined)
    setCast(false)
  }
  return { draft, restore, appending, action, fields, photoFields, busy, created, dirty, clearSelection }
}
