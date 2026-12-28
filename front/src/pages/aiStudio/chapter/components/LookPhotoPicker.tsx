import { BringPlanLook, type LookContext } from './BringPlanLook'
import { Alert, Button, Image, Input, Modal, Radio, Space, Spin, Tag } from 'antd'
import { useState } from 'react'
import { StudioCharacterLooksService, type CharacterLookRead, type LookPhotoChoice, type PlanActor, type ProductionUse } from '../../../../services/generated'
import { useUiText } from '../../../../uiText'
import { SceneLookGeneration } from './SceneLookGeneration'
import { SceneLookEditor, SceneLookUpload } from './SceneLookEditor'
import { angleLabels } from '../../assets/components/ResourceReferencePage'
import { buildFileDownloadUrl } from '../../assets/utils'

/** 仅显式勾选的成员参与保存，推荐信息只供浏览。 */
export function LookPhotoPicker({ context, projectId, actor, place, use, visual, disabled, save }: {
  context: LookContext; projectId: string; actor?: PlanActor
  place: string; use: ProductionUse; visual: boolean; disabled: boolean
  save: (choice: LookPhotoChoice) => Promise<boolean>
}) {
  const t = useUiText()
  const [bring, setBring] = useState<LookPhotoChoice['bring']>()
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
  const source = looks?.find(row => row.id === image?.look_id)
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
  const submit = async (photo: LookPhotoChoice['photo']) => {
    if (!use.participant_id || !use.item_id) return
    if (await save({ scene_id: use.scene_id, participant_id: use.participant_id, item_id: use.item_id, photo, bring: photo ? bring : undefined })) setOpen(false)
    else setError(t('保存未确认，请核对正式稿'))
  }
  return <>
    {current && <Space wrap>
      <Image width={48} alt={use.look_photo_name ?? ''} src={buildFileDownloadUrl(current.file_id)} />
      {use.look_photo_name} · {current.purpose} · {t('参考顺序')} {current.order}
    </Space>}
    {use.look_photo_unavailable && <span>{t('定妆照无法核实，请重新选择')}</span>}
    <Button type="link" size="small" disabled={disabled} aria-label={title} onClick={browse}>{t('选用定妆照')}</Button>
    <Modal open={open} destroyOnHidden centered title={title} onCancel={() => setOpen(false)}
      styles={{ body: { maxHeight: '60dvh', overflowY: 'auto', scrollbarGutter: 'stable' } }}
      footer={<Space wrap>
        <Button className="min-h-9" onClick={() => setOpen(false)}>{t('取消')}</Button>
        {(current || use.look_photo_unavailable) && <Button className="min-h-9" disabled={disabled} onClick={() => void submit(null)}>{t('解除引用')}</Button>}
        <Button className="min-h-9" type="primary" disabled={disabled || !!incomplete || !image || !purpose.trim() || !validOrder} onClick={() => {
          if (characterId && image) void submit({ character_id: characterId, look_id: image.look_id,
            look_image_id: image.id, file_id: image.file_id, purpose: purpose.trim(), order: Number(order) })
        }}>{t('保存到本次出镜')}</Button>
      </Space>}>
      <Space direction="vertical" className="w-full">
        <strong>{t('本场制作角色 · {{name}}', { name: use.character_name })}</strong>
        {error && <Alert type="error" message={error} />}
        {!looks && !error && visual && characterId && <Spin />}
        {looks && characterId && <SceneLookEditor characterId={characterId} disabled={disabled} onSaved={onSaved} />}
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
                {!cover && !look.derived_from && !look.tasks?.length && <SceneLookGeneration
                  projectId={projectId} look={look} actor={actor} disabled={disabled} refresh={refresh} />}
                {(cover || !look.derived_from?.remake_actor_id) && <SceneLookUpload look={look} disabled={disabled} onSaved={onSaved} />}
              </Space>
              <div className="mt-2 grid grid-cols-2 gap-3 sm:grid-cols-3">
                {look.images.map((row, index) => {
                  const label = [look.name, t(angleLabels[row.view_angle]), '#' + (index + 1),
                    row.is_primary && t('主图'), row.is_view_default && t('视角默认'),
                    !row.is_primary && !row.is_view_default && t('备选图')].filter(Boolean).join(' · ')
                  return <Space key={row.id} direction="vertical">
                    <Image width={108} alt={label} src={buildFileDownloadUrl(row.file_id)} />
                    <Radio value={row.id}>{label}</Radio>
                  </Space>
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
