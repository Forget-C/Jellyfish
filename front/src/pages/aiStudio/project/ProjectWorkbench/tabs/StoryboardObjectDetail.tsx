import { Alert, Button, Image, Select, Space } from 'antd'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { StudioChaptersService, type AssetSummary, type DraftRead, type DraftScene } from '../../../../../services/generated'
import { useUiText } from '../../../../../uiText'
import { apiErrorMessage } from '../../../../../services/apiErrorMessage'
import { buildFileDownloadUrl } from '../../../assets/utils'
import { xStoryboardWindow } from '../../../directing/storyboardWindow'
import { useStoryboardImpact } from '../../../directing/useStoryboardImpact'
import { objectKinds, ObjectResourceControls } from '../../../directing/StoryboardObjectCards'
import type { ReferenceTarget } from './StoryboardReferences'

type Props = {
  target: ReferenceTarget
  projectId: string
  chapterId: string
  busy: boolean
  setBusy: (value: boolean) => void
  onDirty: (dirty: boolean) => void
  onSaved: (draft: DraftRead) => void
  draft: DraftRead
  scene: DraftScene
  back: () => void
  locateConflict: (item: ReferenceTarget['item']) => void
}

export function StoryboardObjectDetail({ target, draft, scene, back, locateConflict, projectId, chapterId, busy, setBusy, onDirty, onSaved }: Props) {
  const uiText = useUiText()
  const { item, saved, review } = target
  const confirmImpact = useStoryboardImpact(draft)
  const [assets, setAssets] = useState<AssetSummary[]>()
  const [assetId, choose] = useState(item.asset_id ?? null)
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const asset = assets?.find(row => row.kind === item.kind && row.id === assetId)
  const image = asset?.main_image_file_id
  const peers = draft.scenes.filter(other => other.id !== scene.id).flatMap(other =>
    (draft.contexts?.[other.id]?.objects ?? []).filter(obj => obj.kind === item.kind)
      .map(obj => ({ scene: other, obj, value: obj.story_id || obj.id })))
  const current = review?.story_id || item.story_id || item.id
  const initial = peers.some(peer => peer.value === current) ? current : ''
  const [identity, setIdentity] = useState(initial)
  const duplicate = draft.contexts?.[scene.id]?.objects?.find(other => other.id !== item.id &&
    other.kind === item.kind && (other.story_id || other.id) === identity)
  const identityChanged = identity !== initial
  const changed = identityChanged || assetId !== (item.asset_id ?? null) || (!!assets && (image ?? null) !== (item.image_file_id ?? null))
  useLayoutEffect(() => onDirty(identityChanged || assetId !== (item.asset_id ?? null)), [identityChanged, assetId, item.asset_id, onDirty])
  const location = { projectId, chapterId, draftId: draft.id, sceneId: scene.id }
  useEffect(() => {
    const request = StudioChaptersService.storyboardObjectOptions({ projectId, chapterId, draftId: draft.id, sceneId: scene.id })
    void request.then(({ data }) => setAssets(data?.assets ?? []))
      .catch(cause => { if (!request.isCancelled) setError(apiErrorMessage(cause)) })
    return () => request.cancel()
  }, [projectId, chapterId, draft.id, scene.id])
  const reloadAssets = async () => {
    try {
      const { data } = await StudioChaptersService.storyboardObjectOptions(location)
      const fresh = data?.assets ?? []
      setAssets(fresh)
      return fresh
    } catch (cause) { setError(apiErrorMessage(cause)); return [] }
  }
  const save = async () => {
    setBusy(true)
    setSaving(true)
    setError('')
    try {
      if (!await confirmImpact([scene.id])) return
      const { data } = await StudioChaptersService.saveStoryboardContext({
        projectId, chapterId, draftId: draft.id, xStoryboardWindow,
        requestBody: { revision: draft.revision, scene_id: scene.id, scope: 'object', object_id: item.id,
          object_action: saved ? 'refresh' : 'adopt', object_task: review?.task_id, choices: { [item.id]: assetId },
          expected_images: image ? { [item.id]: image } : {},
          story_ids: identityChanged || !saved ? { [item.id]: identity || item.id } : {} },
      })
      if (!data) throw new Error(uiText("草稿保存失败"))
      onSaved(data)
    } catch (cause) {
      setError(apiErrorMessage(cause))
      await reloadAssets()
    } finally { setBusy(false); setSaving(false) }
  }
  const [reading, setReading] = useState(false)
  const source = useRef<HTMLTextAreaElement>(null)
  const locateButton = useRef<HTMLButtonElement>(null)
  const locate = () => {
    setReading(true)
    requestAnimationFrame(() => {
      const offset = (index: number) => Array.from(draft.raw_text).slice(0, scene.span.start + index).join('').replace(/\r\n?/g, '\n').length
      source.current?.focus()
      source.current?.setSelectionRange(offset(item.span.start), offset(item.span.end))
    })
  }
  const related = peers.filter(peer => peer.value === identity)
  return <section className="storyboard-object-detail" aria-label={uiText("对象详情")}>
    <Space wrap>
      <Button autoFocus disabled={saving} onClick={back}>{uiText("返回分镜配置")}</Button>
      <strong>{item.name}</strong>
      <small>{uiText(objectKinds[item.kind])}</small>
    </Space>
    <p>{item.description}</p>
    <Space wrap>
      <span>{uiText("原文依据")} · {item.excerpt}</span>
      <Button type="link" ref={locateButton} onClick={locate}>{uiText("定位原文")}</Button>
    </Space>
    {reading && <>
      <textarea readOnly ref={source} rows={6} aria-label={uiText("对象依据原文")} value={draft.raw_text} />
      <Button onClick={() => {
        setReading(false)
        locateButton.current?.focus()
      }}>{uiText("收起原文")}</Button>
    </>}
    <h4>{uiText("故事身份")}</h4>
    <Select aria-label={uiText("{{name}}的故事身份", { name: item.name })} disabled={busy} value={identity}
      style={{ width: '100%' }} onChange={setIdentity} options={[
        { label: uiText("独立身份"), value: '' },
        ...peers.filter((peer, index) => peers.findIndex(other => other.value === peer.value) === index)
          .map(peer => ({ label: peer.scene.title + ' · ' + peer.obj.name, value: peer.value })),
      ]} />
    {duplicate && <Alert type="warning" message={uiText("本场的{{name}}已采用该身份", { name: duplicate.name })}
      action={<Button onClick={() => locateConflict(duplicate)}>{uiText("定位{{name}}", { name: duplicate.name })}</Button>} />}
    <h4>{uiText("项目参考")}</h4>
    {error && <Alert type="error" message={error} action={!assets && <Button onClick={() => void reloadAssets()}>{uiText("重试")}</Button>} />}
    {assets && assetId && !image && <Alert type="warning" message={uiText("项目参考不可用，请改选或清除关联")} />}
    {image && assetId === item.asset_id && image !== item.image_file_id && <Alert type="warning" message={uiText("参考图已变化")} />}
    {review?.reason && review.reason !== '参考图已变化' && <Alert type="warning" message={uiText(review.reason)} />}
    {image && <Image width={100} height={100} style={{ objectFit: 'contain' }}
      src={buildFileDownloadUrl(image)} alt={uiText("{{name}}已选参考图", { name: item.name })} />}
    {assets && <Space wrap>
      <ObjectResourceControls projectId={projectId} item={item} assets={assets} assetId={assetId} disabled={busy}
        onChoose={choose} reloadAssets={reloadAssets} />
      {assetId && <Button disabled={busy} onClick={() => choose(null)}>{uiText("移除关联")}</Button>}
    </Space>}
    <div>
      <Button type="primary" loading={saving} disabled={busy || !!duplicate || !assets || (!!assetId && !image) || (saved && !changed)}
        onClick={() => void save()}>{saved ? uiText("保存对象参考") : uiText("确认采用")}</Button>
    </div>
    {!!related.length && <h4>{uiText("同一身份")}</h4>}
    {related.map(({ scene, obj }) => <div key={scene.id + obj.id}>
      {obj.image_file_id && <Image width={84} height={84} style={{ objectFit: 'cover' }}
        src={buildFileDownloadUrl(obj.image_file_id)} alt={uiText("{{name}}已选参考图", { name: obj.name })} />}
      <p>{scene.title} · {obj.description}</p>
    </div>)}
  </section>
}
