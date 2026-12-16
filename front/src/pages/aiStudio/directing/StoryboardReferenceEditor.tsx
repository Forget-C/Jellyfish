import { useModelConfirmation, useStoryboardToolsBlocked } from './StoryboardToolAdmission'
import { useStoryboardObjectDeletion } from './useStoryboardObjectDeletion'
import { confirmCandidates, candidateChoices, useCandidateEdits, useCandidateLoss } from './useCandidateEdits'
import { useStoryboardImpact } from './useStoryboardImpact'
import { StoryboardObjectCards, type SceneBatch } from './StoryboardObjectCards'
import { xStoryboardWindow } from './storyboardWindow'
import { Alert, Button, Modal, Space } from 'antd'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { useWorkspaceDraft } from './WorkspaceDrafts'
import { WorkspaceScrollPanel } from '../../../components/layout/PageLayout'
import { FilmService, StudioChaptersService, type CrossSceneItem, type DraftRead, type DraftScene, type ObjectOptions, type SceneContextEdit } from '../../../services/generated'
import { apiErrorMessage } from '../../../services/apiErrorMessage'
import { useUiText } from '../../../uiText'

type Props = { focusId?: string; onCross: (id: string) => void; onDirty: (value: boolean) => void; readOnly: boolean; projectId: string; chapterId: string; draft: DraftRead; scene: DraftScene; onStaged: (value: DraftRead) => void; onBack: (value?: DraftRead) => void }

/** 仅核对本场对象，候选编辑独立于临时批量确认。 */
export function StoryboardReferenceEditor({ focusId, onCross, onDirty, readOnly, projectId, chapterId, draft, scene, onStaged, onBack }: Props) {
  const uiText = useUiText()
  const withModel = useModelConfirmation()
  const toolsBlocked = useStoryboardToolsBlocked()
  const confirmImpact = useStoryboardImpact(draft)
  const initial = draft.contexts?.[scene.id]
  const [error, setError] = useState('')
  const candidates = useCandidateEdits(projectId, chapterId, draft)
  const [batch, setBatch] = useState<SceneBatch>()
  useEffect(() => { if (readOnly) setBatch(undefined) }, [readOnly])
  const [saving, setSaving] = useState(false)
  const [references, setReferences] = useState<ObjectOptions>()
  const [loading, setLoading] = useState(false)
  const [action, setAction] = useState<SceneContextEdit['object_action']>(initial?.objects?.some(item => item.id === focusId) ? 'refresh' : 'saved')
  const [editingSaved, setEditingSaved] = useState(!!initial?.objects?.some(item => item.id === focusId))
  const [leaving, setLeaving] = useState(false)
  const [review, setReview] = useState<CrossSceneItem[]>([])
  const savedChoices = () => Object.fromEntries((initial?.objects ?? []).map(item => [item.id, item.asset_id ?? null]))
  const savedStories = () => Object.fromEntries((initial?.objects ?? []).map(item => [item.id, item.story_id ?? '']))
  const [choices, setChoices] = useState<Record<string, string | null>>(() => editingSaved ? savedChoices() : {})
  const [storyIds, setStoryIds] = useState<Record<string, string>>(() => editingSaved ? savedStories() : {})
  const identities = draft.scenes.filter(item => item.id !== scene.id)
    .flatMap(item => (draft.contexts?.[item.id]?.objects ?? []).map(obj => ({
      kind: obj.kind, label: [item.title, obj.name, obj.excerpt].join(' · '), value: obj.story_id || obj.id,
    }))).filter((item, index, all) => all.findIndex(other => other.value === item.value) === index)
  const [reload, setReload] = useState(0)
  const extracting = references?.status === 'queued' || references?.status === 'running'
  const expired = draft.expired_reference_ids?.includes(scene.id)
  const repair = useRef<HTMLButtonElement>(null)
  const loaded = !!references
  useLayoutEffect(() => {
    if (expired && loaded) repair.current?.focus()
  }, [expired, loaded])
  const accepting = action === 'adopt' || action === 'refresh'
  const pending = !!references?.candidates?.length
  const loss = useCandidateLoss(draft)
  const affected = references?.candidate_task_id === draft.candidate_edits?.[scene.id]?.task_id ? [scene.id] : []
  const discard = () => {
    const apply = () => { setAction('discard') }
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
          const safe = items.filter(item => !initial?.objects?.some(obj => obj.id === item.candidate.id))
          setReview(items)
          setStoryIds(Object.fromEntries(safe.flatMap(item => !item.story_id || item.story_id === item.candidate.id ? [] : [[item.candidate.id, item.story_id!]])))
          setChoices(Object.fromEntries(safe.map(item => [item.candidate.id, item.asset_id ?? null])))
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
  }, [projectId, chapterId, draft.id, draft.object_task_ids, draft.object_task_statuses, scene.id, initial, reload, editingSaved, onStaged, uiText])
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
    setEditingSaved(true)
    setAction('refresh')
    setChoices(savedChoices())
    setStoryIds(savedStories())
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
      const receipt = await withModel(xStoryboardModel => StudioChaptersService.extractStoryboardObjects({ xStoryboardModel,
        xStoryboardWindow, discardCandidateRevision,
        projectId, chapterId, draftId: draft.id, sceneId: scene.id, requestId: crypto.randomUUID(),
      }))
      if (!receipt) return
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
        {!!count && uiText("将清除本场已确认的 {{count}} 个对象及其参考。本场和依赖它的后场需要重新生成。", { count })}</>,
      onOk: () => setAction('skip'),
    })
  }
  const confirmDeletion = useStoryboardObjectDeletion(projectId, chapterId, draft, onStaged)
  const save = async (remove?: CrossSceneItem, continuing = false, selected?: CrossSceneItem[]) => {
    if (readOnly || saving || (!remove && action === 'adopt' && !selected?.length)) return false
    const deletion = remove && await confirmDeletion(remove)
    if (remove && !deletion) return false
    setSaving(true)
    setError('')
    const expectedImages = Object.fromEntries(Object.entries(choices).flatMap(([id, asset]) => {
      const file = references?.assets?.find(item => item.id === asset)?.main_image_file_id
      return file ? [[id, file]] : []
    }))
    try {
      const affected = draft.scenes.filter(item => {
        if (selected) return item.id === scene.id
        if (item.id !== scene.id) return false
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
      if (!deletion && !await confirmImpact(affected.map(item => item.id))) { setSaving(false); return false }
      const { data } = deletion ? await deletion() : selected ? await confirmCandidates(projectId, chapterId, draft, selected, onStaged)
        : await StudioChaptersService.saveStoryboardContext({ xStoryboardWindow, projectId, chapterId, draftId: draft.id,
        requestBody: { revision: draft.revision, scene_id: scene.id, scope: 'references',
          object_action: action, object_task: references?.candidate_task_id, choices, expected_images: expectedImages,
          story_ids: Object.fromEntries(Object.entries(storyIds).filter(([id, value]) => id in choices && value)) } })
      if (!data) throw new Error(uiText("草稿保存失败"))
      flushSync(() => setLeaving(true))
      if (continuing) onStaged(data)
      else onBack(data)
      return true
    } catch (cause) {
      if (accepting) await reloadAssets()
      setError(apiErrorMessage(cause))
      setSaving(false)
      return false
    }
  }
  const changes = action === 'adopt' ? candidateChoices(review, storyIds, choices, references?.assets ?? []) : []
  const stage = async (updates = changes) => {
    if (!updates.length || readOnly || saving) return false
    setSaving(true)
    setError('')
    try {
      const { data } = await candidates.save(updates)
      if (data) {
        // 回执和编辑基线同时生效，避免列表重读期间离开仍提示未保存。
        const accepted = new Map(updates)
        setReview(rows => rows.map(row => {
          const patch = accepted.get(row)
          if (!patch) return row
          return { ...row, story_id: patch.story_id ?? row.story_id,
            ...(patch.reference_changed ? { asset_id: patch.asset_id, image_file_id: patch.image_file_id,
              reason_code: row.reason_code === 'image_changed' ? null : row.reason_code } : {}) }
        }))
        setReload(value => value + 1)
        onStaged(data)
      }
      return !!data
    } catch (cause) {
      setError(apiErrorMessage(cause))
      await reloadAssets()
      return false
    } finally { setSaving(false) }
  }
  const dirty = !leaving && (!!changes.length || action === 'skip' || action === 'discard' ||
    (editingSaved && !!initial?.objects?.some(item => choices[item.id] !== (item.asset_id ?? null) ||
      (storyIds[item.id] || item.id) !== (item.story_id || item.id))))
  useLayoutEffect(() => {
    onDirty(dirty || saving && !leaving)
    return () => onDirty(false)
  }, [dirty, saving, leaving, onDirty])
  useWorkspaceDraft({
    name: uiText("对象参考"), busy: !leaving && saving, waitOnExit: !!changes.length, dirty, discard: () => setLeaving(true),
    save: readOnly ? undefined : () => changes.length ? stage() : save(undefined, true),
  })
  const extractionLabel = extracting ? uiText("提取中") : references?.task_id ? uiText("更新对象") : uiText("提取对象")
  const saveLabel = uiText("保存对象参考")
  return <WorkspaceScrollPanel>
    <section aria-label={uiText("管理本场对象")}>
      <Space wrap>
        <Button autoFocus disabled={saving} onClick={() => onBack()}>{uiText("返回拍摄准备")}</Button>
        <strong>{scene.title} · {uiText("对象参考")}</strong>
        {!batch && action !== 'adopt' && <Button type="primary" disabled={readOnly || !action || loading || (action === 'saved' && expired)}
          aria-label={saveLabel} loading={saving} onClick={() => void save()}>{saveLabel}</Button>}
      </Space>
      {error && <Alert type="error" message={error} />}
      {dirty && <p role="status">{uiText("请先保存或取消当前修改，再发起生成。")}</p>}
      <div>
        {expired && <Alert type="warning" message={uiText("「{{name}}」的项目参考已失效", { name: scene.title })}
          description={uiText("请更新参考图、改选资源或跳过对象参考。")} />}
        {references?.status === 'succeeded' && !pending && !initial?.objects?.length && references.candidate_task_id &&
          <p>{uiText("未识别到对象，可直接生成分镜")}</p>}
        {references?.error && <Alert type="error" message={references.error} />}
        {initial?.objects?.map(item => <p key={item.id}>{uiText("已确认")} · {item.name} · {item.excerpt}
          <Button type="link" danger aria-label={uiText("删除对象 · {{name}}", { name: item.name })}
            disabled={!!batch || readOnly || saving || dirty || !references}
            onClick={() => void save({ scene_id: scene.id, candidate: item,
              task_id: references?.candidate_task_id ?? references?.task_id ?? null,
              adopted: !references?.candidates?.some(row => row.id === item.id) })}>{uiText("删除对象")}</Button>
        </p>)}
        <Space wrap>
          <Button aria-label={extractionLabel} loading={loading} disabled={toolsBlocked || !!batch || dirty || extracting || !references} onClick={() => void extract()}>
            {extractionLabel}
          </Button>
          {extracting && <Button disabled={readOnly} loading={cancelling} onClick={() => void cancelExtraction()}>{uiText("取消提取")}</Button>}
          {!!initial?.objects?.length && <Button ref={repair} disabled={!!batch || dirty || !references} onClick={editSaved}>
            {expired ? uiText("更新参考图") : uiText("改选已确认参考")}
          </Button>}
          {!!initial?.objects?.length && <Button type={action === 'saved' ? 'primary' : 'default'} disabled={!!batch || dirty || expired}
            onClick={() => { setEditingSaved(false); setAction('saved') }}>{uiText("沿用已保存参考")}</Button>}
          <Button type={action === 'skip' ? 'primary' : 'default'} disabled={!!batch || dirty} onClick={skip}>{uiText("跳过对象参考")}</Button>
        </Space>
        {extracting && !editingSaved && !!references?.candidates?.length && <>
          <p>{uiText("正在重新提取，上一批候选暂时只读")}</p>
          {references.candidates.map(item => <p key={item.id}>{item.name} · {item.description}</p>)}
        </>}
        {references && (editingSaved || (!extracting && pending)) && <>
          {pending && !editingSaved && (!!initial?.objects?.length || draft.runs?.some(run => run.scene_id === scene.id)) &&
            <Alert type="warning" message={uiText("只确认所选对象，其余候选保留。依据发生变化时，本场及依赖它的后场需要重新生成。")} />}
          {pending && !editingSaved && <Space wrap>
            {uiText("待确认对象")}
            {!!changes.length && !!error && <Button disabled={saving || readOnly} onClick={() => void stage()}>{uiText("重试暂存")}</Button>}
            <Button disabled={!!batch || dirty} onClick={discard}>
              {uiText("放弃候选")}
            </Button>
          </Space>}
          <StoryboardObjectCards onCross={onCross} projectId={projectId} focusId={focusId}
            browseKey={'storyboard-objects:' + JSON.stringify([projectId, chapterId, draft.id, scene.id])}
            candidates={(editingSaved ? initial?.objects : references.candidates) ?? []}
            review={editingSaved ? undefined : review} adopted={editingSaved ? undefined : initial?.objects}
            assets={references.assets ?? []} identities={identities} storyIds={storyIds} choices={choices}
            batch={batch} setBatch={setBatch} disabled={saving || readOnly || (!editingSaved && dirty)}
            confirm={rows => save(undefined, false, rows)}
            onChange={(nextChoices, nextStories, resource) => {
              // 新导入的资源可能尚未进入本次渲染的列表，优先使用刚核对的主图。
              const assets = references.assets ?? []
              if (!editingSaved) void stage(candidateChoices(review, nextStories, nextChoices, resource ? [resource, ...assets] : assets))
              setChoices(nextChoices)
              setStoryIds(nextStories)
              setAction(editingSaved ? 'refresh' : 'adopt')
            }}
            reloadAssets={reloadAssets} />
        </>}
      </div>
    </section>
  </WorkspaceScrollPanel>
}
