import { useId, useRef, useState } from 'react'
import { Alert, Button, Input, Select, message } from 'antd'
import { StudioEntitiesService, type ActorDerive } from '../../../../services/generated'
import { apiErrorMessage } from '../../../../services/apiErrorMessage'
import { useUiText } from '../../../../uiText'
import { ProjectVisualStyleAndStyleFields } from '../../project/ProjectVisualStyleAndStyleFields'
import { useProjectStyleOptions } from '../../project/useProjectStyleOptions'
import { AssetFactsFields, pickAssetFacts } from './AssetFactsFields'
import { ResourceEditorFrame } from './ResourceEditorFrame'
import { ActorCopyPhotos, useActorCopyReview } from './ActorCopyReview'
import type { ResourcePicture } from '../resourceImages'
import type { Resource } from './ResourceEditorDrawer'

/** 只预填已生效的档案字段。抽屉内的更改不进入原演员的草稿。 */
export function ActorDerivation({ source, pictures, onCreated, onClose }: { onCreated?: (actor: { id: string; name: string }) => void; source: Resource; pictures: ResourcePicture[]; onClose: () => void }) {
  const t = useUiText()
  const id = useId()
  const { options } = useProjectStyleOptions()
  const [requestId] = useState(() => crypto.randomUUID())
  const [name, setName] = useState(source.name)
  const [tags, setTags] = useState(source.tags ?? [])
  const active = source.origin === 'created' || source.details_editable
  const [facts, setFacts] = useState(() => pickAssetFacts('actor', active ? source : {}))
  const [extra, setExtra] = useState(active ? source.supplementary_info ?? '' : '')
  const [visual, setVisual] = useState(source.visual_style ?? '现实')
  const [style, setStyle] = useState<string>(source.style ?? '真人都市')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const review = useActorCopyReview(undefined, pictures)
  const [preview, setPreview] = useState(false)
  const lock = useRef(false)
  const submit = async () => {
    if (lock.current) return
    lock.current = true
    setBusy(true)
    setError('')
    try {
      await StudioEntitiesService.deriveActor({ entityId: source.id, requestBody: {
        id: requestId, expected_profile_images: review.photos, project_id: source.project_id ?? null, name: name.trim(), ...facts,
        supplementary_info: extra, tags, visual_style: visual as ActorDerive['visual_style'], style: style as ActorDerive['style'],
      } })
      void message.success(t('已衍生演员「{{name}}」', { name: name.trim() }))
      onCreated?.({ id: requestId, name: name.trim() })
      onClose()
    } catch (cause) {
      setError(apiErrorMessage(cause))
    } finally {
      lock.current = false
      setBusy(false)
    }
  }
  return <ResourceEditorFrame open drawer drawerWidth={880} id={id} title={t('衍生演员')} backLabel={t('返回')}
    onClose={() => { if (!busy && !preview) onClose() }} actions={<Button type="primary" loading={busy}
      disabled={!name.trim() || name.trim() === source.name} onClick={() => void submit()}>{t('确认衍生')}</Button>}>
    <div className="resource-editor-fields">
      <Alert type="info" message={t('从「{{name}}」在{{scope}}另建演员。请改名并清除不需要的资料，不继承选角、参考和任务。', {
        name: source.name, scope: source.project_id ? t('当前项目') : t('资产库'),
      })} />
      {error && <Alert type="error" message={error} />}
      <label>{t('名称')}<Input aria-label={t('名称')} value={name} disabled={busy} onChange={event => setName(event.target.value)} /></label>
      <AssetFactsFields type="actor" disabled={busy} value={facts} onChange={setFacts} supplementaryInfo={extra} />
      <label>{t('补充信息')}<Input.TextArea rows={3} maxLength={8000} value={extra} disabled={busy} onChange={event => setExtra(event.target.value)} /></label>
      <label>{t('标签')}<Select mode="tags" aria-label={t('标签')} disabled={busy} value={tags}
        onChange={values => setTags([...new Set(values.map(value => value.trim()).filter(Boolean))])} /></label>
      <ProjectVisualStyleAndStyleFields layout="horizontal" options={options} disabled={busy} visual_style={visual} style={style}
        onChange={next => { setVisual(next.visual_style); setStyle(next.style) }} />
      <ActorCopyPhotos review={review} disabled={busy} previewOpen={preview} onPreview={setPreview} />
    </div>
  </ResourceEditorFrame>
}
