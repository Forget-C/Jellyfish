import { useMemo, useState } from 'react'
import { ProjectRolePicker } from './BorrowLook'
import { Button, Checkbox, Image, Input, Space, Tag } from 'antd'
import type { CharacterLookRead, DeriveLook } from '../../../../services/generated'
import { useUiText } from '../../../../uiText'
import { buildFileDownloadUrl } from '../utils'
import { LookReferences } from './LookReferences'
import { angleLabels } from './ResourceReferencePage'

export const notes = [
  ['description', '造型说明'], ['hair_makeup', '妆发'], ['costume', '服装'],
  ['props', '道具与配饰'], ['requirements', '其他要求'],
] as const

/** 逐项确认。演员只跟随对应图片，取消该图同时清除演员选择。 */
export function DeriveLookForm({ projectId, characterName, source, value, changedImages, onChange, disabled }: {
  projectId?: string
  characterName?: string
  source: CharacterLookRead
  value: DeriveLook
  changedImages: DeriveLook['images']
  onChange: (next: DeriveLook) => void
  disabled: boolean
}) {
  const t = useUiText()
  const [choosing, setChoosing] = useState(false)
  const [targetName, setTargetName] = useState(characterName)
  const groups = useMemo(() => source.references?.filter(ref => !value.remake_actor_id || ['costume', 'prop'].includes(ref.role)).map(ref => [ref]), [source.references, value.remake_actor_id])
  const { images, references = [] } = value
  return <Space direction="vertical" className="w-full break-all">
    <p>{t('衍生自')} · {source.name} <small>{source.id}</small></p>
    {projectId && !value.remake_actor_id && <>
      <div>{t('目标角色')} · {targetName} <small>{value.target_character_id ?? source.character_id}</small></div>
      <Button disabled={disabled} onClick={() => setChoosing(!choosing)}>{t(choosing ? '取消选择' : '选择目标角色')}</Button>
      {choosing && <ProjectRolePicker projectId={projectId} disabled={disabled} placeholder={t('搜索目标角色')}
        onSelect={role => {
          setTargetName(role.name)
          onChange({ ...value, target_character_id: role.id === source.character_id ? undefined : role.id })
          setChoosing(false)
        }} />}
    </>}
    <label>{t('新套名称')}<Input autoFocus maxLength={255} disabled={disabled} value={value.name}
      onChange={event => onChange({ ...value, name: event.target.value })} /></label>
    {value.remake_actor_id ? <p>{t('衍生新套')} · {t('待制作')}</p> : <>
    <p>{t('至少选择一张图片。新套独立维护，共用所选文件。')}</p>
    {source.images.map((image, index) => {
      const choice = images.find(item => item.image_id === image.id)
      const label = t('{{label}}图片 {{value2}}', { label: t(angleLabels[image.view_angle]), value2: index + 1 })
      return <div key={image.id} className="flex flex-wrap items-center gap-2">
        <Image width={72} src={buildFileDownloadUrl(image.file_id)} alt={label} />
        <Checkbox disabled={disabled} checked={!!choice} onChange={() => onChange({ ...value, images: choice
          ? images.filter(item => item !== choice) : [...images, { image_id: image.id, file_id: image.file_id, actor_id: image.actual_actor?.id }] })}>
          {label}
        </Checkbox>
        {image.is_primary && <Tag>{t('主图')}</Tag>}
        {image.is_view_default && <Tag>{t('视角默认')}</Tag>}
        <Tag>{image.actual_actor ? t('实际演员 · {{name}}', { name: image.actual_actor.name }) : t('实际演员未记录')}</Tag>
        {choice && changedImages.includes(choice) && <Tag color="warning">{t('图片或实际演员已变化，请取消选择或重新勾选。')}</Tag>}
      </div>
    })}
    </>}
    {notes.map(([field, label]) => <div key={field}>
      <Checkbox disabled={disabled} checked={typeof value[field] === 'string'}
        onChange={event => onChange({ ...value, [field]: event.target.checked ? source[field] ?? '' : undefined })}>
        {t(label)}{source[field] && source[field] !== value[field] && <> · {source[field]}</>}
      </Checkbox>
      {typeof value[field] === 'string' && <Input.TextArea aria-label={t(label)} disabled={disabled} maxLength={16000}
        autoSize={{ minRows: 2, maxRows: 6 }} value={value[field] ?? ''}
        onChange={event => onChange({ ...value, [field]: event.target.value })} />}
    </div>)}
    {groups?.map((group, index) => <div key={index} className="flex flex-wrap items-center gap-2">
      <Checkbox disabled={disabled} checked={references.includes(group[0])}
        onChange={event => onChange({ ...value, references: event.target.checked
          ? [...references, group[0]] : references.filter(item => item !== group[0]) })}>
        {t('保留参考图 {{index}}', { index: index + 1 })}
      </Checkbox>
      <LookReferences value={group} />
    </div>)}
  </Space>
}
