import { useMemo } from 'react'
import { Checkbox, Image, Input, Space, Tag } from 'antd'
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
export function DeriveLookForm({ source, value, onChange, disabled }: {
  source: CharacterLookRead
  value: DeriveLook
  onChange: (next: DeriveLook) => void
  disabled: boolean
}) {
  const t = useUiText()
  const groups = useMemo(() => source.references?.map(ref => [ref]), [source.references])
  const { images, references = [] } = value
  return <Space direction="vertical" className="w-full break-all">
    <p>{t('衍生自')} · {source.name} <small>{source.id}</small></p>
    <label>{t('新套名称')}<Input autoFocus maxLength={255} disabled={disabled} value={value.name}
      onChange={event => onChange({ ...value, name: event.target.value })} /></label>
    <p>{t('至少选择一张图片。新套独立维护，共用所选文件。')}</p>
    {source.images.map((image, index) => {
      const choice = images.find(item => item.image_id === image.id)
      const label = t('{{label}}图片 {{value2}}', { label: t(angleLabels[image.view_angle]), value2: index + 1 })
      return <div key={image.id} className="flex flex-wrap items-center gap-2">
        <Image width={72} src={buildFileDownloadUrl(image.file_id)} alt={label} />
        <Checkbox disabled={disabled} checked={!!choice} onChange={() => onChange({ ...value, images: choice
          ? images.filter(item => item !== choice) : [...images, { image_id: image.id, file_id: image.file_id }] })}>
          {label}
        </Checkbox>
        {image.is_primary && <Tag>{t('主图')}</Tag>}
        {image.is_view_default && <Tag>{t('视角默认')}</Tag>}
        {image.actual_actor && <Checkbox disabled={disabled || !choice} checked={!!choice?.actor_id}
          onChange={event => onChange({ ...value, images: images.map(item => item !== choice ? item : {
            ...item, actor_id: event.target.checked ? image.actual_actor?.id : undefined,
          }) })}>{t('实际演员 · {{name}}', { name: image.actual_actor.name })} · {image.actual_actor.id}</Checkbox>}
      </div>
    })}
    {notes.map(([field, label]) => source[field] && <Checkbox key={field} disabled={disabled}
      checked={!!value[field]} onChange={event => onChange({ ...value, [field]: event.target.checked ? source[field] : undefined })}>
      {t(label)} · {source[field]}
    </Checkbox>)}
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
