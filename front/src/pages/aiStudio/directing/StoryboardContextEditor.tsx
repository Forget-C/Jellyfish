import { candidateChoices, useCandidateEdits, useCandidateLoss } from './useCandidateEdits'
import { useStoryboardImpact } from './useStoryboardImpact'
import { notesChanged, StoryboardNotes } from './StoryboardNotes'
import { StoryboardObjectCards } from './StoryboardObjectCards'
import { VideoModelPicker } from './StoryboardVideoModel'
import { xStoryboardWindow } from './storyboardWindow'
import { Alert, Button, Checkbox, Input, Modal, Space } from 'antd'
import { useEffect, useState } from 'react'
import { createPortal, flushSync } from 'react-dom'
import { useWorkspaceDraft } from './WorkspaceDrafts'
import { WorkspaceLayout, WorkspaceScrollPanel } from '../../../components/layout/PageLayout'
import { FilmService, StudioChaptersService, type CrossSceneItem, type DraftRead, type DraftScene, type ObjectOptions, type SceneContextEdit } from '../../../services/generated'
import { apiErrorMessage } from '../../../services/apiErrorMessage'
import { useUiText } from '../../../uiText'

type Props = { focusId?: string; actions: HTMLDivElement | null; readOnly: boolean; projectId: string; chapterId: string; draft: DraftRead; scene: DraftScene; onStaged: (value: DraftRead) => void; onBack: (value?: DraftRead) => void }

/** 只在保存时采用本场输入，返回同一个创建抽屉。 */
export function StoryboardContextEditor({ focusId, actions, readOnly, projectId, chapterId, draft, scene, onStaged, onBack }: Props) {
  const uiText = useUiText()
  const confirmImpact = useStoryboardImpact(draft)
  const initial = draft.contexts?.[scene.id]
  const [note, setNote] = useState(initial?.note || '')
  const [model, setModel] = useState(initial?.model_id)
  const [modelChanged, setModelChanged] = useState(false)
  const [notes, setNotes] = useState(draft.shooting_notes || [])
  const [error, setError] = useState('')
  const candidates = useCandidateEdits(projectId, chapterId, draft, setError)
  const [saving, setSaving] = useState(false)
  const [references, setReferences] = useState<ObjectOptions>()
  const [loading, setLoading] = useState(false)
  const [action, setAction] = useState<SceneContextEdit['object_action']>('saved')
  const [editingSaved, setEditingSaved] = useState(!!initial?.objects?.some(item => item.id === focusId))
  const [changedObjects, setChangedObjects] = useState(false)
  const [leaving, setLeaving] = useState(false)
  const dirty = JSON.stringify(notes) !== JSON.stringify(draft.shooting_notes || []) || note !== (initial?.note || '') ||
    modelChanged || changedObjects || action === 'skip' || action === 'discard'
  useWorkspaceDraft({
    name: uiText("生成依据"), busy: !leaving && saving,
    dirty: !leaving && dirty,
    discard: () => setLeaving(true),
  })
  const [review, setReview] = useState<CrossSceneItem[]>([])
  const savedChoices = () => Object.fromEntries((initial?.objects ?? []).map(item => [item.id, item.asset_id ?? null]))
  const savedStoryIds = () => Object.fromEntries((initial?.objects ?? []).map(item => [item.id, item.story_id ?? '']))
  const [choices, setChoices] = useState<Record<string, string | null>>(() => editingSaved ? savedChoices() : {})
  const [storyIds, setStoryIds] = useState<Record<string, string>>(() => editingSaved ? savedStoryIds() : {})
  const identities = draft.scenes.filter(item => item.id !== scene.id)
    .flatMap(item => (draft.contexts?.[item.id]?.objects ?? []).map(obj => ({
      kind: obj.kind, label: [item.title, obj.name, obj.excerpt].join(' · '), value: obj.story_id || obj.id,
    }))).filter((item, index, all) => all.findIndex(other => other.value === item.value) === index)
  const [reload, setReload] = useState(0)
  const extracting = references?.status === 'queued' || references?.status === 'running'
  const expired = draft.expired_reference_ids?.includes(scene.id)
  const accepting = action === 'adopt' || action === 'refresh'
  const pending = !!references?.candidates?.length
  const loss = useCandidateLoss(draft)
  const affected = references?.candidate_task_id === draft.candidate_edits?.[scene.id]?.task_id ? [scene.id] : []
  const discard = () => {
    const apply = () => { setChangedObjects(false); setAction('discard') }
    const { message } = loss(affected)
    if (!message) return apply()
    Modal.confirm({ title: uiText("放弃候选"), content: message, okText: uiText("确认放弃"),
      cancelText: uiText("取消"), onOk: apply })
  }
  const [cancelling, setCancelling] = useState(false)
  useEffect(() => {
    let active = true
    let timer: ReturnType<typeof setTimeout>
    const poll = async () => {
      try {
        const { data } = await StudioChaptersService.storyboardObjectOptions({
          projectId, chapterId, draftId: draft.id, sceneId: scene.id,
        })
        if (!active || !data) return
        const running = data.status === 'queued' || data.status === 'running'
        if (data.task_id && (data.task_id !== draft.object_task_ids?.[scene.id] ||
            data.status !== draft.object_task_statuses?.[scene.id])) {
          const latest = await StudioChaptersService.storyboardDraft({ projectId, chapterId, draftId: draft.id })
          if (!active) return
          if (latest.data) onStaged(latest.data)
        }
        if (!editingSaved && !running && data.candidates?.length) {
          const result = await StudioChaptersService.storyboardCrossSceneObjects({ projectId, chapterId, draftId: draft.id })
          if (!active) return
          const items = result.data?.items.filter(item => item.scene_id === scene.id && !item.adopted && item.task_id === data.candidate_task_id) || []
          if (items.length !== data.candidates.length) throw new Error(uiText("请刷新并核对最新对象候选"))
          const safe = items.filter(item => !item.reason && item.story_id)
          setReview(items)
          setStoryIds(Object.fromEntries(safe.flatMap(item => item.story_id === item.candidate.id ? [] : [[item.candidate.id, item.story_id!]])))
          setChoices(Object.fromEntries(safe.filter(item => item.selected !== false).map(item => [item.candidate.id, item.asset_id ?? null])))
        }
        setReferences(data)
        if (running) timer = setTimeout(poll, 1000)
        else if (!editingSaved && data.task_id && data.task_id !== initial?.reviewed_task) {
          if (data.candidates?.length) setAction('adopt')
          else setAction(initial?.objects?.length || data.status === 'succeeded' ? 'saved' : undefined)
        }
      } catch (cause) { if (active) setError(apiErrorMessage(cause)) }
    }
    void poll()
    return () => { active = false; clearTimeout(timer) }
  }, [projectId, chapterId, draft.id, draft.object_task_ids, draft.object_task_statuses, scene.id, initial, reload, editingSaved, onStaged])
  const reloadAssets = async () => {
    try {
      const { data } = await StudioChaptersService.storyboardObjectOptions({
        projectId, chapterId, draftId: draft.id, sceneId: scene.id,
      })
      const assets = data?.assets ?? []
      setReferences(old => old && { ...old, assets })
      return assets
    } catch (cause) { setError(apiErrorMessage(cause)); return [] }
  }
  const editSaved = () => {
    setChoices(savedChoices())
    setStoryIds(savedStoryIds())
    setEditingSaved(true)
    setAction('refresh')
    setChangedObjects(true)
  }
  const extract = () => {
    const { message } = loss(affected, true)
    if (!message) return runExtraction()
    Modal.confirm({ title: uiText("更新对象"), content: message, okText: uiText("确认提取"),
      cancelText: uiText("取消"), onOk: () => runExtraction(draft.revision) })
  }
  const runExtraction = async (discardCandidateRevision?: number) => {
    setEditingSaved(false)
    setLoading(true)
    try {
      await StudioChaptersService.extractStoryboardObjects({
        xStoryboardWindow, discardCandidateRevision,
        projectId, chapterId, draftId: draft.id, sceneId: scene.id, requestId: crypto.randomUUID(),
      })
      setReferences(undefined)
      setAction(undefined)
      setReload(value => value + 1)
    } catch (cause) { setError(apiErrorMessage(cause)) }
    finally { setLoading(false) }
  }

  const cancelExtraction = async () => {
    if (!references?.task_id || cancelling) return
    setCancelling(true)
    try {
      await FilmService.cancelTaskApiV1FilmTasksTaskIdCancelPost({ taskId: references.task_id, requestBody: {} })
    } catch (cause) { setError(apiErrorMessage(cause)) }
    finally { setCancelling(false) }
  }
  const skip = () => {
    const count = initial?.objects?.length ?? 0
    const { message } = loss(affected)
    if (!count && !message) { setAction('skip'); return }
    Modal.confirm({
      title: uiText("跳过本场对象参考"), okText: uiText("确认跳过"), cancelText: uiText("取消"),
      content: <>{message && <p>{message}</p>}
        {!!count && uiText("将清除本场已采用的 {{count}} 个对象及其参考。本场和依赖它的后场需要重新生成。", { count })}</>,
      onOk: () => setAction('skip'),
    })
  }
  const remove = (id: string, name: string) => Modal.confirm({
    title: uiText("移除对象 · {{name}}", { name }), okText: uiText("确认移除"), cancelText: uiText("取消"),
    content: uiText("只移除本场对象及其关联，保留项目资源与待核对候选。"),
    onOk: () => save(id),
  })
  const save = async (removeId?: string) => {
    setSaving(true)
    setError('')
    const expectedImages = Object.fromEntries(Object.entries(choices).flatMap(([id, asset]) => {
      const file = references?.assets?.find(item => item.id === asset)?.main_image_file_id
      return file ? [[id, file]] : []
    }))
    try {
      const affected = draft.scenes.filter(item => {
        if (removeId) return item.id === scene.id
        if (notesChanged(draft.shooting_notes || [], notes, item)) return true
        if (item.id !== scene.id) return false
        if (note.trim() !== (initial?.note || '') || (model ?? null) !== (initial?.model_id ?? null)) return true
        const old = initial?.objects || []
        if (action === 'saved' || action === 'discard') return false
        if (action === 'skip') return old.length > 0
        return Object.keys(choices).some(id => {
          const obj = old.find(item => item.id === id)
          const candidate = action === 'adopt' && references?.candidates?.find(item => item.id === id)
          return !obj || choices[id] !== (obj.asset_id ?? null) || expectedImages[id] !== (obj.image_file_id ?? undefined) ||
            (storyIds[id] || id) !== (obj.story_id || id) ||
            (candidate && (candidate.description !== obj.description || candidate.name !== obj.name))
        })
      })
      if (!await confirmImpact(affected.map(item => item.id))) { setSaving(false); return }
      const { data } = await StudioChaptersService.saveStoryboardContext({ xStoryboardWindow, projectId, chapterId, draftId: draft.id,
        requestBody: removeId ? { revision: draft.revision, scene_id: scene.id, scope: 'remove_object', object_id: removeId }
          : { revision: draft.revision, scene_id: scene.id, note, shooting_notes: notes, model_id: model ?? null, model_changed: modelChanged,
          object_action: action, object_task: references?.candidate_task_id, choices, expected_images: expectedImages,
          story_ids: Object.fromEntries(Object.entries(storyIds).filter(([id, value]) => id in choices && value)) } })
      if (!data) throw new Error(uiText("草稿保存失败"))
      flushSync(() => setLeaving(true))
      onBack(data)
    } catch (cause) {
      if (accepting) await reloadAssets()
      setError(apiErrorMessage(cause))
      setSaving(false)
    }
  }
  const changes = action === 'adopt' ? candidateChoices(review, storyIds, choices, references?.assets ?? []) : []
  const stage = async () => {
    setSaving(true)
    setError('')
    try {
      const { data } = await candidates.save(changes)
      if (data) {
        setChangedObjects(false)
        setReload(value => value + 1)
        onStaged(data)
      }
    } catch (cause) {
      setError(apiErrorMessage(cause))
      await reloadAssets()
    } finally { setSaving(false) }
  }
  const extractionLabel = extracting ? uiText("提取中") : references?.task_id ? uiText("更新对象") : uiText("提取对象")
  const saveLabel = accepting ? uiText("确认采用") : uiText("保存生成依据")
  return <WorkspaceLayout className="management-workspace">
    {actions && createPortal(
      <Button type="primary" disabled={readOnly || !action || (action === 'adopt' && !Object.keys(choices).length) || loading || notes.some(item => !item.text.trim()) || (action === 'saved' && expired)}
        aria-label={saveLabel} loading={saving} onClick={() => void save()}>{saveLabel}</Button>,
      actions,
    )}
    <WorkspaceScrollPanel className="management-division">
      <Space wrap>
        <Button autoFocus disabled={saving} onClick={() => onBack()}>{uiText("返回分镜配置")}</Button>
        <strong>{scene.title}</strong>
      </Space>
      {error && <Alert type="error" message={error} />}
      <div style={{ maxWidth: 760, margin: '0 auto', padding: 16 }}>
        <h3>{uiText("场次原文")} · {draft.source_version.slice(0, 8)}</h3>
        <p>{Array.from(draft.raw_text).slice(scene.span.start, scene.span.end).join('')}</p>
        <h3>{uiText("拍摄解释")}</h3>
        <StoryboardNotes {...{ projectId, chapterId, draft, scene, notes }} onChange={setNotes} />
        <h4>{uiText("本场补充")}</h4>
        <Input.TextArea aria-label={uiText("拍摄解释")} value={note} maxLength={10000} rows={4} onChange={event => setNote(event.target.value)} />
        <h3>{uiText("对象参考")}</h3>
        {expired && <Alert type="warning" message={uiText("「{{name}}」的项目参考已失效", { name: scene.title })}
          description={uiText("请更新参考图、改选资源或跳过对象参考。")} />}
        {references?.status === 'succeeded' && !pending && !initial?.objects?.length && references.candidate_task_id &&
          <p>{uiText("未识别到对象，可直接生成分镜")}</p>}
        {references?.error && <Alert type="error" message={references.error} />}
        {initial?.objects?.map(item => <p key={item.id}>{uiText("已采用")} · {item.name} · {item.excerpt}
          <Button type="link" danger aria-label={uiText("移除对象 · {{name}}", { name: item.name })}
            disabled={readOnly || saving || dirty}
            onClick={() => remove(item.id, item.name)}>{uiText("移除对象")}</Button>
        </p>)}
        <Space wrap>
          <Button aria-label={extractionLabel} loading={loading} disabled={extracting || !references} onClick={() => void extract()}>
            {extractionLabel}
          </Button>
          {extracting && <Button disabled={readOnly} loading={cancelling} onClick={() => void cancelExtraction()}>{uiText("取消提取")}</Button>}
          {!!initial?.objects?.length && <Button disabled={!references} onClick={editSaved}>
            {expired ? uiText("更新参考图") : uiText("改选已采用参考")}
          </Button>}
          {!!initial?.objects?.length && <Button type={action === 'saved' ? 'primary' : 'default'} disabled={expired}
            onClick={() => { setEditingSaved(false); setChangedObjects(false); setAction('saved') }}>{uiText("沿用已保存参考")}</Button>}
          <Button type={action === 'skip' ? 'primary' : 'default'} onClick={skip}>{uiText("跳过对象参考")}</Button>
        </Space>
        {extracting && !editingSaved && !!references?.candidates?.length && <>
          <p>{uiText("正在重新提取，上一批候选暂时只读")}</p>
          {references.candidates.map(item => <p key={item.id}><Checkbox disabled>{item.name}</Checkbox> · {item.description}</p>)}
        </>}
        {references && (editingSaved || (!extracting && pending)) && <>
          {pending && !editingSaved && (!!initial?.objects?.length || draft.runs?.some(run => run.scene_id === scene.id)) &&
            <Alert type="warning" message={uiText("只采用所选对象，其余候选留待核对。依据发生变化时，本场及依赖它的后场需要重新生成。")} />}
          {pending && !editingSaved && <Space wrap>
            {uiText("待采用对象")}
            {!!changes.length && <Button disabled={saving || readOnly} onClick={() => void stage()}>{uiText("暂存候选修改")}</Button>}
            <Button onClick={discard}>
              {uiText("放弃候选")}
            </Button>
          </Space>}
          <StoryboardObjectCards projectId={projectId} focusId={focusId}
            browseKey={'storyboard-objects:' + JSON.stringify([projectId, chapterId, draft.id, scene.id])}
            candidates={(editingSaved ? initial?.objects : references.candidates) ?? []}
            review={editingSaved ? undefined : review}
            assets={references.assets ?? []} identities={identities} storyIds={storyIds} choices={choices}
            onChoices={(value, edit) => {
              if (edit || editingSaved) setChangedObjects(true)
              else candidates.select(review.filter(row => (row.candidate.id in value) !== (row.candidate.id in choices)), id => id in value)
              setChoices(value)
              setAction(editingSaved ? 'refresh' : 'adopt')
            }}
            onStoryIds={value => { setChangedObjects(true); setStoryIds(value); setAction(editingSaved ? 'refresh' : 'adopt') }}
            reloadAssets={reloadAssets} />
        </>}
        <h3>{uiText("目标视频模型")}</h3>
        <VideoModelPicker model={model} onChange={value => { setModelChanged(true); setModel(value) }} />
      </div>
    </WorkspaceScrollPanel>
  </WorkspaceLayout>
}
