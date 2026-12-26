import type { Resource } from './ResourceEditorDrawer'
import { Button, Space } from 'antd'
import { useUiText } from '../../../../uiText'
import type { CandidateReference, PortraitEditSource } from '../../../../services/generated'
import type { ResourcePicture } from '../resourceImages'
import { buildFileDownloadUrl } from '../utils'
import { portraitViewNames } from './CandidateViews'

type Photo = ResourcePicture & { file_id: string }
export type TrialActor = Resource & { prompt_template_id?: string | null; photos: Photo[] }

function portrait(photo: Photo): CandidateReference {
  return { file_id: photo.file_id, source_image_id: photo.id, purpose: 'appearance' }
}

/** 辨识图首选正面默认，其次正面、主图。没有合适建议时保留纯文字路径。 */
export function suggestedPortrait(photos: Photo[]) {
  const photo = photos.find(item => item.view_angle === 'FRONT' && item.is_view_default)
    ?? photos.find(item => item.view_angle === 'FRONT') ?? photos.find(item => item.is_primary)
  return photo ? [portrait(photo)] : []
}

export function CandidateActor({ actor, references, disabled, onChange, portrait: direct, onEdit }: {
  portrait?: boolean
  onEdit?: (source: PortraitEditSource) => void
  actor: TrialActor
  references: CandidateReference[]
  disabled: boolean
  onChange: (value: CandidateReference[]) => void
}) {
  const t = useUiText()
  const current = references.findIndex(item => item.source_image_id)
  const select = (photo: Photo) => onChange(current < 0 ? [portrait(photo), ...references]
    : references.map((item, i) => i === current ? { ...portrait(photo), purpose: item.purpose } : item))
  return <section className="space-y-2">
    <strong>{t('参考演员')} · {actor.name}</strong>
    {!direct && <p>{t('试验只生成候选，不修改演员档案或选角。')}</p>}
    {actor.photos.length ? <Space wrap>
      {actor.photos.map(photo => <div key={photo.id} className="grid gap-1">
        <Button className="!h-auto" disabled={disabled}
          aria-label={t('选用档案照 {{id}}', { id: photo.id })}
          aria-pressed={references[current]?.source_image_id === photo.id}
          type={references[current]?.source_image_id === photo.id ? 'primary' : 'default'} onClick={() => select(photo)}>
          <img loading="lazy" width={52} height={52} className="object-contain" alt="" src={buildFileDownloadUrl(photo.file_id)} />
          {t(portraitViewNames[photo.view_angle as keyof typeof portraitViewNames] ?? '角度未定')} #{photo.id}
          {photo.is_primary && ' · ' + t('主图')}
        </Button>
        {direct && photo.view_angle && onEdit && <Button size="small" disabled={disabled}
          aria-label={t('局部修改档案照 {{id}}', { id: photo.id })}
          onClick={() => photo.view_angle && onEdit({ image_id: photo.id, file_id: photo.file_id, view_angle: photo.view_angle })}>
          {t('局部修改')}
        </Button>}
      </div>)}
    </Space> : <p>{t('暂无档案照，可填写外貌要求或手动选择参考图。')}</p>}
  </section>
}
