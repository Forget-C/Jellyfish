import { useActorCopyName } from './useActorCopyName'
import { useId, useRef, useState } from 'react'
import { Alert, Button, Input, Modal, Select, message } from 'antd'
import { ApiError, StudioEntitiesService, type ActorDerive } from '../../../../services/generated'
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
export function ActorDerivation({ source, pictures, onCreated, onClose, onDenied }: { onDenied?: () => void; onCreated?: (actor: { id: string; name: string }) => void; source: Resource; pictures: ResourcePicture[]; onClose: () => void }) {
  const t = useUiText()
  const id = useId()
  const { options } = useProjectStyleOptions()
  const [requestId] = useState(() => crypto.randomUUID())
  const naming = useActorCopyName(source.name, source.project_id ?? undefined)
  const { name, setName } = naming
  const active = source.origin === 'created' || source.details_editable
  const [tags, setTags] = useState(active ? source.tags ?? [] : [])
  const [facts, setFacts] = useState(() => pickAssetFacts('actor', active ? source : {}))
  const [extra, setExtra] = useState(active ? source.supplementary_info ?? '' : '')
  const [visual, setVisual] = useState(active && source.visual_style || '现实')
  const [style, setStyle] = useState<string>(active && source.style || '真人都市')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const review = useActorCopyReview(undefined, pictures)
  const [basis, setBasis] = useState(source)
  const [preview, setPreview] = useState(false)
  const [closing, setClosing] = useState(false)
  const snapshot = JSON.stringify([naming.edited ? name : source.name, tags, Object.values(facts).map(value => value ?? ''), extra, visual, style,
    review.photos.map(row => [row.id, row.copy_primary, row.copy_view_default])])
  const [initial] = useState(snapshot)
  const lock = useRef(false)
  const submit = async () => {
    if (lock.current) return
    lock.current = true
    setBusy(true)
    setError('')
    // 只核对实际沿用的非空值，独立填写的资料不依赖来源后续修改。
    const values = { ...facts, supplementary_info: extra, tags, visual_style: visual, style }
    const expected = Object.fromEntries(Object.entries(values).filter(([key, value]) =>
      active && value && (!Array.isArray(value) || value.length) && JSON.stringify(value) === JSON.stringify(basis[key as keyof Resource])))
    try {
      await StudioEntitiesService.deriveActor({ entityId: source.id, requestBody: {
        id: requestId, expected_actor_fields: expected, expected_profile_images: review.photos, project_id: source.project_id ?? null, name: name.trim(), ...facts,
        supplementary_info: extra, tags, visual_style: visual as ActorDerive['visual_style'], style: style as ActorDerive['style'],
      } })
      void message.success(t('已衍生演员「{{name}}」', { name: name.trim() }))
      onCreated?.({ id: requestId, name: name.trim() })
      onClose()
    } catch (cause) {
      const reason = apiErrorMessage(cause)
      if (cause instanceof ApiError && [401, 403].includes(cause.status)) {
        void message.error(reason)
        if (onDenied) onDenied()
        else onClose()
        return
      }
      naming.recheck(cause)
      const fresh = await review.refresh(source.id, cause).catch(() => undefined)
      if (fresh) {
        const next = pickAssetFacts('actor', fresh)
        setFacts({ ...facts, ...Object.fromEntries(Object.entries(next).filter(([key]) => key in expected)) })
        if ('supplementary_info' in expected) setExtra(fresh.supplementary_info ?? '')
        if ('tags' in expected) setTags(fresh.tags ?? [])
        if ('visual_style' in expected && fresh.visual_style) setVisual(fresh.visual_style)
        if ('style' in expected && fresh.style) setStyle(fresh.style)
        setBasis(fresh)
      }
      setError(reason)
    } finally {
      lock.current = false
      setBusy(false)
    }
  }
  return <ResourceEditorFrame open drawer drawerWidth={880} id={id} title={t('衍生演员')} backLabel={t('返回')}
    onClose={() => { if (!busy && !preview) { if (initial === snapshot) onClose(); else setClosing(true) } }} actions={<Button type="primary" loading={busy}
      disabled={review.blockedPhotos || naming.blocked} onClick={() => void submit()}>{t('确认衍生')}</Button>}>
    <div className="resource-editor-fields">
      <Modal open={closing} title={t('有未保存的修改')} okText={t('放弃修改并离开')} cancelText={t('继续编辑')}
        okButtonProps={{ danger: true }} onOk={onClose} onCancel={() => setClosing(false)}>
        {t('离开将放弃未保存的修改')}
      </Modal>
      <Alert type="info" message={t('从「{{name}}」在{{scope}}另建演员。请核对名称并清除不需要的资料，不继承选角、参考和任务。', {
        name: source.name, scope: source.project_id ? t('当前项目') : t('资产库'),
      })} />
      {error && <Alert type="error" message={error} />}
      <label>{t('名称')}<Input aria-label={t('名称')} maxLength={255} value={name} disabled={busy} onChange={event => setName(event.target.value)} /></label>
      {naming.notice}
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
