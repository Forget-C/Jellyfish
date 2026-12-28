import { SceneLookDerivation } from './SceneLookDerivation'
import { LookSource } from '../../assets/components/LookSource'
import { BringPlanLook, type LookContext } from './BringPlanLook'
import { Alert, Button, Image, Input, Modal, Radio, Space, Spin, Tag } from 'antd'
import { useState } from 'react'
import { StudioCharacterLooksService, type CharacterLookRead, type LookPhotoChoice, type PlanActor, type ProductionUse } from '../../../../services/generated'
import { useUiText } from '../../../../uiText'
import { SceneLookGeneration } from './SceneLookGeneration'
import { SceneLookEditor, SceneLookUpload } from './SceneLookEditor'
import { LookPerformers } from '../../assets/components/LookPerformers'
import { angleLabels } from '../../assets/components/ResourceReferencePage'
import { buildFileDownloadUrl } from '../../assets/utils'

function revealError(element: HTMLDivElement | null) {
  element?.scrollIntoView({ block: 'nearest' })
}

/** 仅显式勾选的成员参与保存，推荐信息只供浏览。 */
export function LookPhotoPicker({ context, projectId, actor, place, use, visual, disabled, save }: {
  context: LookContext; projectId: string; actor?: PlanActor
  place: string; use: ProductionUse; visual: boolean; disabled: boolean
  save: (choice: LookPhotoChoice) => Promise<boolean>
}) {
  const t = useUiText()
  const [bring, setBring] = useState<LookPhotoChoice['bring']>()
  const [deriving, setDeriving] = useState(false)
  const [savingLook, setSavingLook] = useState(false)
  const [open, setOpen] = useState(false)
  const [looks, setLooks] = useState<CharacterLookRead[]>()
  const [selected, setSelected] = useState<string>()
  const [purpose, setPurpose] = useState('')
  const [order, setOrder] = useState('1')
  const validOrder = Number.isInteger(Number(order)) && Number(order) >= 1 && Number(order) <= 2147483647
  const [error, setError] = useState('')
  const [saved, setSaved] = useState('')
  const onSaved = (look: CharacterLookRead) => {
    setLooks(rows => [look, ...(rows ?? []).filter(row => row.id !== look.id)])
    setSaved(look.name)
  }
  const current = use.look_photo
  const characterId = use.character_id
  const image = looks?.flatMap(row => row.images).find(row => row.id === selected)
  const local = use.action_cast ?? use.scene_cast
  const cast = local
    ? local.status === 'valid' && local.actor_id ? { id: local.actor_id, name: local.actor_name ?? '' } : undefined
    : actor
  const source = looks?.find(row => row.id === image?.look_id)
  const retained = use.look_retained && current && image?.id === current.look_image_id &&
    image.file_id === current.file_id && image.actual_actor?.id === use.look_actor?.id
  const retain = !retained && cast && image?.actual_actor && cast.id !== image.actual_actor.id
    ? { actual_actor_id: image.actual_actor.id, cast_actor_id: cast.id } : undefined
  const incomplete = bring === null || (bring && (!bring.name.trim() || !bring.description.trim() ||
    bring.name.length > 128 || bring.description.length > 2000))
  const title = t('选用定妆照') + ' · ' + place
  const browse = () => {
    setBring(undefined)
    setPurpose(current?.purpose ?? '')
    setOrder(String(current?.order ?? 1))
    setSelected(current?.look_image_id)
    setOpen(true)
    void refresh()
  }
  const refresh = async () => {
    setError('')
    setSaved('')
    setLooks(undefined)
    if (!characterId || !visual) return
    try {
      const { data } = await StudioCharacterLooksService.listCharacterLooks({ characterId, includePending: true })
      setLooks(data?.filter(row => row.character_id === characterId) ?? [])
    } catch {
      setError(t('定妆照无法核实，请重新选择'))
    }
  }
  const close = () => {
    if (savingLook) return
    if (deriving) setDeriving(false)
    else setOpen(false)
  }
  const submit = async (photo: LookPhotoChoice['photo']) => {
    if (!use.participant_id || !use.item_id) return
    if (await save({ scene_id: use.scene_id, participant_id: use.participant_id, item_id: use.item_id, photo, retain: photo ? retain : undefined, bring: photo ? bring : undefined })) setOpen(false)
    else setError(photo ? t('项目定妆照已保存，本次出镜选用未确认。请重开方案，核对原位置和图片。若尚未选用，只需重新选图保存。')
      : t('保存未确认，请核对正式稿'))
  }
  return <>
    {current && <Space wrap>
      <Image width={48} alt={use.look_photo_name ?? ''} src={buildFileDownloadUrl(current.file_id)} />
      {use.look_photo_name} · {current.purpose} · {t('参考顺序')} {current.order}
      {use.look_actor ? t('实际演员 · {{name}}', { name: use.look_actor.name }) : t('实际演员未记录')}
      {cast && use.look_actor && cast.id !== use.look_actor.id &&
        <Tag color={use.look_retained ? 'default' : 'warning'}>{t(use.look_retained ? '已保留此图' : '选角差异')}</Tag>}
    </Space>}
    {use.look_photo_unavailable && <span>{t('定妆照无法核实，请重新选择')}</span>}
    <Button type="link" size="small" disabled={disabled} aria-label={title} onClick={browse}>{t('选用定妆照')}</Button>
    <Modal open={open} destroyOnHidden centered title={title} onCancel={close}
      styles={{ body: deriving ? {} : { maxHeight: retain ? 'min(50dvh, max(8rem, 100dvh - 26rem))' : '60dvh', overflowY: 'auto', scrollbarGutter: 'stable' } }}
      footer={deriving ? null : <>
        {retain && source && cast && <Alert type="warning" className="mb-2 text-left"
          message={t('选角差异')} description={<div className="break-all">
            <div>{t('定妆时')} · {image?.actual_actor?.name} · {retain.actual_actor_id}</div>
            <div>{t('本次出镜演员')} · {cast.name} · {cast.id}</div>
            <Space wrap>
              <Button disabled={disabled} onClick={() => { setSelected(undefined); setBring(undefined) }}>{t('重新选图')}</Button>
              <SceneLookGeneration projectId={projectId} look={source} actor={cast} remake
                disabled={disabled} refresh={refresh} />
            </Space>
          </div>} />}
        <Space wrap>
        <Button className="min-h-9" onClick={() => setOpen(false)}>{t('取消')}</Button>
        {(current || use.look_photo_unavailable) && <Button className="min-h-9" disabled={disabled} onClick={() => void submit(null)}>{t('解除引用')}</Button>}
        <Button className="min-h-9" type="primary" disabled={disabled || !!incomplete || !image || !purpose.trim() || !validOrder} onClick={() => {
          if (characterId && image) void submit({ character_id: characterId, look_id: image.look_id,
            look_image_id: image.id, file_id: image.file_id, purpose: purpose.trim(), order: Number(order) })
        }}>{t(retain ? '保留此图用于当前选角' : '保存到本次出镜')}</Button>
      </Space></>}>
      {deriving && characterId ? <SceneLookDerivation projectId={projectId} characterId={characterId}
        name={use.character_name} disabled={disabled} onSaved={onSaved} onClose={() => setDeriving(false)}
        saving={savingLook} setSaving={setSavingLook} /> : null}
      <Space direction="vertical" className="w-full" style={deriving ? { display: 'none' } : undefined}>
        <strong>{t('本场制作角色 · {{name}}', { name: use.character_name })}</strong>
        {retained && <Tag>{t('已保留此图')}</Tag>}
        {error && <div ref={revealError}><Alert type="error" message={error} /></div>}
        {!looks && !error && visual && characterId && <Spin />}
        {looks && characterId && <SceneLookEditor characterId={characterId} disabled={disabled} onSaved={onSaved} />}
        {looks && characterId && <Button disabled={disabled} onClick={() => setDeriving(true)}>{t('衍生新套')}</Button>}
        {saved && <Alert type="success" message={[t('定妆照已保存到项目角色'), use.character_name, saved].join(' · ')} />}
        {looks?.length === 0 && <p>{t('暂无可用定妆照')}</p>}
        <Radio.Group value={selected} disabled={disabled} onChange={event => { setSelected(event.target.value); setBring(undefined) }}>
          {looks?.map(look => {
            const cover = look.images.find(row => row.is_primary) ?? look.images[0]
            return <section key={look.id} className="mb-3">
              <Space wrap>
                {cover ? <Image width={36} alt={t('套别封面')} src={buildFileDownloadUrl(cover.file_id)} />
                  : <Tag>{t('待制作')}</Tag>}
                <strong className="text-sm">{look.name}</strong>{look.preferred && <Tag>{t('常用')}</Tag>}
                {(cover || (!look.derived_from && !look.tasks?.length)) && <SceneLookGeneration
                  projectId={projectId} look={look} actor={actor} disabled={disabled} refresh={refresh} />}
                {(cover || !look.derived_from?.remake_actor_id) && <SceneLookUpload look={look} disabled={disabled} onSaved={onSaved} />}
              </Space>
              {look.derived_from && <div className="text-sm">
                <LookSource projectId={projectId} origin={look.derived_from} images={look.images} />
              </div>}
              {!!cover && <div className="text-sm"><LookPerformers images={look.images} /></div>}
              <div className="mt-2 grid grid-cols-2 gap-3 sm:grid-cols-3">
                {look.images.map((row, index) => {
                  const label = [look.name, t(angleLabels[row.view_angle]), '#' + (index + 1),
                    row.is_primary && t('主图'), row.is_view_default && t('视角默认'),
                    !row.is_primary && !row.is_view_default && t('备选图')].filter(Boolean).join(' · ')
                  return <figure key={row.id} className="m-0 min-w-0 break-all text-sm">
                    <Image width={108} alt={label} src={buildFileDownloadUrl(row.file_id)} />
                    <Radio value={row.id}>{label}</Radio>
                    <figcaption>{row.actual_actor
                      ? t('实际演员 · {{name}}', { name: row.actual_actor.name }) + ' · ' + row.actual_actor.id
                      : t('实际演员未记录')}</figcaption>
                  </figure>
                })}
              </div>
            </section>
          })}
        </Radio.Group>
        <label>{t('参考用途')}<Input value={purpose} maxLength={128} disabled={disabled}
          onChange={event => setPurpose(event.target.value)} /></label>
        <label>{t('参考顺序')}<Input type="number" min={1} max={2147483647} step={1} value={order}
          disabled={disabled} aria-invalid={!validOrder} onChange={event => setOrder(event.target.value)} /></label>
        {source && <BringPlanLook context={context} source={source} value={bring} change={setBring} disabled={disabled} />}
      </Space>
    </Modal>
  </>
}
