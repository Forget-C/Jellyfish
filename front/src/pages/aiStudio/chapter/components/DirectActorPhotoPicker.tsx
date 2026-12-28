import { Alert, Button, Image, Input, Modal, Radio, Space } from 'antd'
import { useState } from 'react'
import type { ActorPhotoChoice, ProductionUse } from '../../../../services/generated'
import { useUiText } from '../../../../uiText'
import { CandidateActorPicker, type AppendTarget } from '../../assets/components/CandidateActorPicker'
import { buildFileDownloadUrl } from '../../assets/utils'

/** 选图和预览只保留在弹窗内。正式回执核对通过后才关闭。 */
export function DirectActorPhotoPicker({ projectId, place, use, disabled, save }: {
  projectId: string; place: string; use: ProductionUse; disabled: boolean
  save: (choice: ActorPhotoChoice) => Promise<boolean>
}) {
  const t = useUiText()
  const [open, setOpen] = useState(false)
  const [library, setLibrary] = useState(false)
  const [actor, setActor] = useState<AppendTarget>()
  const [imageId, setImageId] = useState<number>()
  const [purpose, setPurpose] = useState('')
  const [failed, setFailed] = useState(false)
  const current = use.actor_photo
  const photos = actor?.photos.filter(row => row.file_id) ?? []
  const selected = photos.find(row => row.id === imageId)
  const submit = async (photo: ActorPhotoChoice['photo']) => {
    if (!use.participant_id || !use.item_id) return
    if (await save({ scene_id: use.scene_id, participant_id: use.participant_id, item_id: use.item_id, photo })) setOpen(false)
    else setFailed(true)
  }
  const title = t('选用档案照')
  return <>
    {current && <Space wrap>
      {current.borrowed && <span className="break-all">{t('借用库演员图片')} · {current.actor_id}</span>}
      <Image width={48} alt={t('档案照 #{{id}}', { id: current.image_id })} src={buildFileDownloadUrl(current.file_id)} />
      {t('档案照 #{{id}}', { id: current.image_id })} · {current.purpose}
    </Space>}
    {use.photo_unavailable && <span>{t('档案照无法核实，请重新选择')}</span>}
    <Button type="link" size="small" disabled={disabled} aria-label={title + ' · ' + place} onClick={() => {
      setLibrary(!!current?.borrowed); setActor(undefined); setImageId(undefined); setFailed(false); setPurpose(current?.purpose ?? ''); setOpen(true)
    }}>{title}</Button>
    <Modal open={open} destroyOnHidden centered styles={{ body: { maxHeight: '60dvh', overflowY: 'auto', scrollbarGutter: 'stable' } }} title={title + ' · ' + place} onCancel={() => setOpen(false)}
      footer={<Space wrap>
        <Button className="min-h-9" onClick={() => setOpen(false)}>{t('取消')}</Button>
        {(current || use.photo_unavailable) && <Button className="min-h-9" disabled={disabled} onClick={() => void submit(null)}>{t(current?.borrowed ? '撤借' : '解除引用')}</Button>}
        <Button className="min-h-9" type="primary" disabled={disabled || !actor || !selected || !purpose.trim()} onClick={() => {
          if (selected?.file_id && actor) void submit({ borrowed: library || undefined, actor_id: actor.id, image_id: selected.id,
            file_id: selected.file_id, purpose: purpose.trim() })
        }}>{t('保存到本次出镜')}</Button>
      </Space>}>
      <Space direction="vertical" className="w-full">
        <p>{t('仅供本次出镜参考，不改变选角。')}</p>
        <Radio.Group disabled={disabled} value={library} onChange={event => {
          setLibrary(event.target.value); setActor(undefined); setImageId(undefined); setFailed(false)
        }}>
          <Radio value={false}>{t('项目演员')}</Radio>
          <Radio value={true}>{t('借用库演员图片')}</Radio>
        </Radio.Group>
        <CandidateActorPicker key={String(library)} projectId={library ? undefined : projectId} disabled={disabled} value={actor} selectOnly
          onChange={next => { setActor(next); setImageId(undefined); setFailed(false) }} />
        {actor && (photos.length ?
          <Radio.Group value={imageId} disabled={disabled} onChange={event => setImageId(event.target.value)}>
            <Space wrap>{photos.map(row => <Space key={row.id} direction="vertical">
              <Image width={112} src={buildFileDownloadUrl(row.file_id)} alt={t('档案照 #{{id}}', { id: row.id })} />
              <Radio value={row.id}>{t('档案照 #{{id}}', { id: row.id })}{row.is_primary && ' · ' + t('主图')}</Radio>
            </Space>)}</Space>
          </Radio.Group> : <p>{t('暂无档案照')}</p>)}
        <label>{t('参考用途')}<Input value={purpose} maxLength={128} disabled={disabled}
          onChange={event => setPurpose(event.target.value)} /></label>
        {failed && <Alert type="error" message={t('保存未确认，请核对正式稿')} />}
      </Space>
    </Modal>
  </>
}
