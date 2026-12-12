import { xStoryboardWindow } from './storyboardWindow'
import { Alert, Button, Checkbox, Input, Select, Space } from 'antd'
import { useEffect, useState } from 'react'
import { flushSync } from 'react-dom'
import { useWorkspaceDraft } from './WorkspaceDrafts'
import { PageToolbar, WorkspaceLayout, WorkspaceScrollPanel } from '../../../components/layout/PageLayout'
import { StudioChaptersService, StudioGenerationCanvasesService, type CanvasModelOption, type DraftRead, type DraftScene, type ObjectOptions, type SceneContextEdit } from '../../../services/generated'
import { apiErrorMessage } from '../../../services/apiErrorMessage'
import { useUiText } from '../../../uiText'

type Props = { projectId: string; chapterId: string; draft: DraftRead; scene: DraftScene; onBack: (value?: DraftRead) => void }

/** 只在保存时采用本场输入，返回同一个创建抽屉。 */
export function StoryboardContextEditor({ projectId, chapterId, draft, scene, onBack }: Props) {
  const uiText = useUiText()
  const initial = draft.contexts?.[scene.id]
  const [note, setNote] = useState(initial?.note || '')
  const [model, setModel] = useState(initial?.model_id)
  const [models, setModels] = useState<CanvasModelOption[]>([])
  const [notes, setNotes] = useState<string[]>([])
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const [references, setReferences] = useState<ObjectOptions>()
  const [loading, setLoading] = useState(false)
  const [action, setAction] = useState<SceneContextEdit['object_action']>(initial?.objects?.length ? 'saved' : 'skip')
  const [changedObjects, setChangedObjects] = useState(false)
  const [leaving, setLeaving] = useState(false)
  useWorkspaceDraft({
    name: uiText("生成依据"), busy: !leaving && saving,
    dirty: !leaving && (note !== (initial?.note || '') || (model ?? null) !== (initial?.model_id ?? null) ||
      changedObjects || action === 'adopt' || (action === 'skip' && !!initial?.objects?.length)),
    discard: () => setLeaving(true),
  })
  const [choices, setChoices] = useState<Record<string, string | null>>({})
  const [storyIds, setStoryIds] = useState<Record<string, string>>({})
  const earlier = draft.scenes.slice(0, draft.scenes.findIndex(item => item.id === scene.id))
    .flatMap(item => (draft.contexts?.[item.id]?.objects ?? []).map(obj => ({
      kind: obj.kind, label: [item.title, obj.name, obj.excerpt].join(' · '), value: obj.story_id || obj.id,
    }))).filter((item, index, all) => all.findIndex(other => other.value === item.value) === index)
  const [reload, setReload] = useState(0)
  const extracting = references?.status === 'queued' || references?.status === 'running'
  const pending = references?.task_id && references.task_id !== initial?.reviewed_task
  useEffect(() => {
    let active = true
    let timer: ReturnType<typeof setTimeout>
    let seenTask: string | undefined
    const poll = async () => {
      try {
        const { data } = await StudioChaptersService.storyboardObjectOptions({
          projectId, chapterId, draftId: draft.id, sceneId: scene.id,
        })
        if (!active || !data) return
        setReferences(data)
        if (data.status === 'queued' || data.status === 'running') timer = setTimeout(poll, 1000)
        else if (data.status === 'succeeded') {
          setStoryIds(Object.fromEntries((initial?.objects ?? []).flatMap(item =>
            item.story_id ? [[item.id, item.story_id]] : [])))
          setChoices(Object.fromEntries((data.candidates || []).map(item =>
            [item.id, initial?.objects?.find(saved => saved.id === item.id)?.asset_id || null])))
        }
        if (data.task_id && data.task_id !== initial?.reviewed_task && seenTask !== data.task_id) setAction(undefined)
        seenTask = data.task_id ?? undefined
      } catch (cause) { if (active) setError(apiErrorMessage(cause)) }
    }
    void poll()
    return () => { active = false; clearTimeout(timer) }
  }, [projectId, chapterId, draft.id, scene.id, initial, reload])
  const extract = async () => {
    setLoading(true)
    try {
      await StudioChaptersService.extractStoryboardObjects({
        xStoryboardWindow,
        projectId, chapterId, draftId: draft.id, sceneId: scene.id, requestId: crypto.randomUUID(),
      })
      setReferences(undefined)
      setAction(undefined)
      setReload(value => value + 1)
    } catch (cause) { setError(apiErrorMessage(cause)) }
    finally { setLoading(false) }
  }

  useEffect(() => {
    let active = true
    const load = async () => {
      const result = await StudioChaptersService.storyboardSceneNotes({ projectId, chapterId, draftId: draft.id, sceneId: scene.id })
      if (active) setNotes(result.data || [])
      let cursor
      const options: CanvasModelOption[] = []
      do {
        const { data } = await StudioGenerationCanvasesService.canvasModelOptions({ category: 'video', cursor })
        if (!active) return
        options.push(...data?.items || [])
        cursor = data?.next_cursor
      } while (cursor)
      setModels(options)
    }
    void load().catch(cause => { if (active) setError(apiErrorMessage(cause)) })
    return () => { active = false }
  }, [projectId, chapterId, draft.id, scene.id])
  const save = async () => {
    setSaving(true)
    try {
      const { data } = await StudioChaptersService.saveStoryboardContext({ xStoryboardWindow, projectId, chapterId, draftId: draft.id,
        requestBody: { revision: draft.revision, scene_id: scene.id, note, model_id: model ?? null,
          object_action: action, object_task: references?.task_id, choices,
          story_ids: Object.fromEntries(Object.entries(storyIds).filter(([id, value]) => id in choices && value)) } })
      if (!data) throw new Error(uiText("草稿保存失败"))
      flushSync(() => setLeaving(true))
      onBack(data)
    } catch (cause) { setError(apiErrorMessage(cause)); setSaving(false) }
  }
  return <WorkspaceLayout className="management-workspace">
    <PageToolbar className="management-division-heading">
      <Space wrap>
        <Button autoFocus disabled={saving} onClick={() => onBack()}>{uiText("返回分镜配置")}</Button>
        <strong>{draft.name} · {scene.title}</strong>
        <Button type="primary" disabled={!action || loading} loading={saving} onClick={() => void save()}>{uiText("保存生成依据")}</Button>
      </Space>
    </PageToolbar>
    <WorkspaceScrollPanel className="management-division">
      {error && <Alert type="error" message={error} />}
      <div style={{ maxWidth: 760, margin: '0 auto', padding: 16 }}>
        <h3>{uiText("场次原文")} · {draft.source_version.slice(0, 8)}</h3>
        <p>{Array.from(draft.raw_text).slice(scene.span.start, scene.span.end).join('')}</p>
        <h3>{uiText("拍摄解释")}</h3>
        {notes.map((text, index) => <Button key={index} onClick={() => setNote(text)}>{text}</Button>)}
        <Input.TextArea aria-label={uiText("拍摄解释")} value={note} maxLength={10000} rows={4} onChange={event => setNote(event.target.value)} />
        <h3>{uiText("对象参考")}</h3>
        {references?.error && <Alert type="error" message={references.error} />}
        {initial?.objects?.map(item => <p key={item.id}>{uiText("已采用")} · {item.name} · {item.excerpt}</p>)}
        <Space wrap>
          <Button aria-label={extracting ? uiText("提取中") : undefined} loading={loading} disabled={extracting || !references} onClick={() => void extract()}>
            {extracting ? uiText("提取中") : references?.task_id ? uiText("更新对象") : uiText("提取对象")}
          </Button>
          {!!initial?.objects?.length && <Button type={action === 'saved' ? 'primary' : 'default'}
            onClick={() => setAction('saved')}>{uiText("沿用已保存参考")}</Button>}
          <Button type={action === 'skip' ? 'primary' : 'default'} onClick={() => setAction('skip')}>{uiText("跳过对象参考")}</Button>
        </Space>
        {references?.status === 'succeeded' && <>
          {pending && <p>{uiText("待采用对象")}</p>}
          {references.candidates?.map(item => <div key={item.id} style={{ marginBlock: 12 }}>
            <Space wrap>
              <Checkbox checked={item.id in choices} onChange={event => {
                const next = { ...choices }
                if (event.target.checked) next[item.id] = null
                else delete next[item.id]
                setChangedObjects(true)
                setChoices(next)
                setAction(undefined)
              }}>{item.name}</Checkbox>
              <span>{item.excerpt}</span>
              {earlier.some(option => option.kind === item.kind) &&
                <Select style={{ width: 230 }} allowClear disabled={!(item.id in choices)}
                  aria-label={uiText("{{name}}的故事身份", { name: item.name })}
                  placeholder={uiText("沿用已确认的故事身份")} value={storyIds[item.id] || undefined}
                  options={earlier.filter(option => option.kind === item.kind)}
                  onChange={value => { setChangedObjects(true); setStoryIds({ ...storyIds, [item.id]: value ?? '' }); setAction(undefined) }} />}
              <Select style={{ width: 210 }} allowClear disabled={!(item.id in choices)}
                aria-label={uiText("{{name}}的项目参考", { name: item.name })} value={choices[item.id] || undefined}
                placeholder={uiText("不关联项目图片")}
                options={references.assets?.filter(asset => asset.kind === item.kind).map(asset => ({
                  label: asset.name, value: asset.id, disabled: !asset.main_image_file_id,
                }))}
                onChange={value => { setChangedObjects(true); setChoices({ ...choices, [item.id]: value ?? null }); setAction(undefined) }} />
            </Space>
          </div>)}
          <Button type={action === 'adopt' ? 'primary' : 'default'} onClick={() => setAction('adopt')}>{uiText("采用本次对象")}</Button>
        </>}
        <h3>{uiText("视频模型")}</h3>
        <Space wrap>
          <Select aria-label={uiText("视频模型")} style={{ width: 230 }} value={model || undefined}
            placeholder={uiText("稍后配置生产模型")} onChange={setModel}
            options={models.map(item => ({ value: item.id, label: item.name, disabled: item.disabled }))} />
          <Button onClick={() => setModel(null)}>{uiText("仅生成分镜设计")}</Button>
        </Space>
      </div>
    </WorkspaceScrollPanel>
  </WorkspaceLayout>
}
