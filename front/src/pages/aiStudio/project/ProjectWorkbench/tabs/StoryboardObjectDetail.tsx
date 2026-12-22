import { TextComparison } from '../../../../../components/TextComparison'
import { reliableExcerpt } from './objectSummary'
import { EditOutlined, SwapOutlined } from '@ant-design/icons'
import { CandidateMove } from './CandidateMove'
import { objectGroups } from './useCrossSceneNavigation'
import { useWorkspaceDraft } from '../../../directing/WorkspaceDrafts'
import { confirmCandidates, useCandidateEdits } from '../../../directing/useCandidateEdits'
import { Alert, Button, Checkbox, Image, Input, Modal, Popover, Radio, Select, Space } from 'antd'
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { StudioChaptersService, type AssetSummary, type ProductionMapping, type DraftRead, type DraftScene, type SharedAppearanceEdit, type SourceSpan } from '../../../../../services/generated'
import { useUiText } from '../../../../../uiText'
import { apiErrorMessage } from '../../../../../services/apiErrorMessage'
import { buildFileDownloadUrl } from '../../../assets/utils'
import { storyboardWriteRejected, xStoryboardWindow } from '../../../directing/storyboardWindow'
import { storyboardImpact, useStoryboardImpact } from '../../../directing/useStoryboardImpact'
import { objectKinds, ObjectResourceControls } from '../../../directing/StoryboardObjectCards'
import { sourceSlice, textareaSpan } from '../../../directing/sourceSelection'
import { useCandidateText, type CandidateTextEditor } from './useCandidateText'
import type { ReferenceTarget } from './StoryboardReferences'

type TextField = 'name' | 'description'
type Choice = 'keep' | 'new' | 'custom'
export type AppearanceChange = { appearance_id?: string; appearance_name?: string }
export type MemberText = Record<TextField, string> & AppearanceChange & {
  choices?: Partial<Record<TextField | 'appearance', Choice>>
  custom?: Partial<Record<TextField, string>>
}

type UpdateEditor = { value?: MemberText; change: (value: MemberText) => void }

export function updateFields(current: MemberText, incoming: MemberText, proposed?: string | null) {
  const fields: (TextField | 'appearance')[] = []
  if (current.name !== incoming.name) fields.push('name')
  if (proposed && proposed !== (current.appearance_id || 'default')) fields.push('appearance')
  if (current.description !== incoming.description) fields.push('description')
  return fields
}

export function updateIncomplete(current: MemberText, incoming: MemberText, proposed?: string | null, value?: MemberText) {
  return !value || updateFields(current, incoming, proposed).some(key => !value.choices?.[key])
}

function UpdateFields({ editor, current, incoming, busy, options, proposed }: {
  options: Record<string, { name?: string | null }>; proposed?: string | null
  editor: UpdateEditor; current: MemberText; incoming: MemberText; busy: boolean
}) {
  const uiText = useUiText()
  const value = editor.value ?? { name: current.name, description: current.description }
  const field = (key: TextField) => {
    const name = key === 'name'
    const choice = value.choices?.[key]
    const different = current[key] !== incoming[key]
    const title = uiText(name ? "本场名称" : "本场描述")
    const select = (next: Choice) => editor.change({
      ...value, choices: { ...value.choices, [key]: next },
      [key]: next === 'new' ? incoming[key] : next === 'keep' ? current[key] : value.custom?.[key] ?? current[key],
    })
    const props = {
      value: value[key], disabled: busy, readOnly: different && choice !== 'custom',
      onChange: (event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
        const text = event.target.value
        editor.change({ ...value, [key]: text, custom: { ...value.custom, [key]: text } })
      },
    }
    return <div data-update-field={key}>
      {different && <>
        <TextComparison compact title={title}
          beforeLabel={uiText(name ? "当前名称" : "当前描述")}
          afterLabel={uiText(name ? "新名称" : "新描述")}
          state={{ before: current[key], after: incoming[key] }} />
        <Radio.Group aria-label={title} value={choice ?? null} disabled={busy} onChange={event => select(event.target.value)}>
          <Radio value="keep">{uiText(name ? "保留当前名称" : "保留当前描述")}</Radio>
          <Radio value="new">{uiText(name ? "使用新名称" : "使用新描述")}</Radio>
          <Radio value="custom">{uiText(name ? "自定义名称" : "自定义描述")}</Radio>
        </Radio.Group>
      </>}
      <label>{title}{!different && <span> · {uiText("未变")}</span>}
        {name ? <Input {...props} maxLength={255} status={!value.name.trim() ? 'error' : undefined} />
          : <Input.TextArea {...props} maxLength={2000} />}
      </label>
      {name && !value.name.trim() && <span role="alert">{uiText("请填写本场名称")}</span>}
    </div>
  }
  const original = current.appearance_id || 'default'
  return <>{field('name')}
    {proposed && original !== proposed && <div data-update-field="appearance">
      <p>{uiText("当前形象")} · {options[original]?.name || uiText("默认形象")}</p>
      <p>{uiText("新形象")} · {options[proposed]?.name || uiText("默认形象")}</p>
      <Radio.Group value={value.choices?.appearance ?? null} disabled={busy}
        onChange={({ target }) => editor.change({ ...value,
          appearance_id: target.value === 'new' ? proposed : original,
          choices: { ...value.choices, appearance: target.value } })}>
        <Radio value="keep">{uiText("保留当前形象")}</Radio>
        <Radio value="new">{uiText("使用新形象")}</Radio>
      </Radio.Group>
    </div>}
    {field('description')}
    <section aria-label={uiText("组合预览")} style={{ overflowWrap: 'anywhere', whiteSpace: 'pre-wrap' }}>
      <strong>{uiText("组合预览")}</strong>
      <p>{uiText("形象")} · {proposed && original !== proposed && !value.choices?.appearance
        ? uiText("待决定") : options[value.appearance_id || original]?.name || uiText("默认形象")}</p>
      {(['name', 'description'] as const).map(key => {
        const pending = current[key] !== incoming[key] && !value.choices?.[key]
        const result = value[key].trim() || uiText(key === "name" ? "空值" : "清空")
        return <p key={key}>{uiText(key === 'name' ? "本场名称" : "本场描述")} · {pending ? uiText("待决定") : result}</p>
      })}
    </section>
  </>
}

export function formalAppearanceScenes(draft: DraftRead, story: string, appearance: string) {
  return draft.scenes.filter(scene => draft.contexts?.[scene.id]?.objects?.some(obj =>
    (obj.story_id || obj.id) === story && (obj.appearance_id || 'default') === appearance)).map(scene => scene.id)
}

type Props = {
  shared?: { taskId: string | null; edits: SharedAppearanceEdit[]; change: (value: SharedAppearanceEdit[]) => void }
  readingPositions: Map<string, number>
  updateEditor?: UpdateEditor
  candidateText?: CandidateTextEditor
  groupHeading?: { suggestions?: React.ReactNode; name: string; scene: string; single?: boolean; actions?: React.ReactNode
    references: { resource: AssetSummary; scenes: string[] }[]
    attach: (asset?: AssetSummary) => Promise<boolean> }
  target: ReferenceTarget
  projectId: string
  chapterId: string
  retain?: (input: string) => void
  busy: boolean
  refreshing?: boolean
  setBusy: (value: boolean) => void
  onDirty: (dirty: boolean) => void
  onAutosaved?: (draft: DraftRead) => void
  onStaged?: (draft: DraftRead) => void
  onSaved: (draft: DraftRead) => void
  draft: DraftRead
  scene: DraftScene
  back: () => void
  locateConflict: (item: ReferenceTarget['item']) => void
}

export function StoryboardObjectDetail({ refreshing, shared, readingPositions, updateEditor, candidateText: sharedText, onStaged, groupHeading, target, draft, scene, back, locateConflict, projectId, chapterId, busy: submitting, retain, setBusy, onDirty, onAutosaved, onSaved }: Props) {
  const uiText = useUiText()
  const { saved, review, adding } = target
  const [kind, setKind] = useState(target.item.kind)
  const [span, setSpan] = useState(target.item.span)
  const item = { ...target.item, kind }
  const raw = useMemo(() => sourceSlice(draft.raw_text, scene.span), [draft.raw_text, scene.span])
  const previous = !saved ? draft.contexts?.[scene.id]?.objects?.find(obj => obj.id === item.id) : undefined
  const staged = !saved ? draft.candidate_edits?.[scene.id]?.items[item.id] : undefined
  const sourceId = (previous ?? item).source_identity_id
  const reading = draft.adopted_understanding
  const sourceName = sourceId && (reading?.identities?.find((row: { id: string }) => row.id === sourceId)?.name
    ?? reading?.mentions?.find((row: { identity_id: string }) => row.identity_id === sourceId)?.name)
  const sources = new Map<string, string>()
  for (const row of reading?.mentions ?? []) sources.set(row.identity_id, row.name)
  for (const row of reading?.identities ?? []) sources.set(row.id, row.name)
  const [mapping, setMapping] = useState<ProductionMapping | null>(item.production_mapping ?? null)
  const mappingChanged = JSON.stringify(mapping) !== JSON.stringify(item.production_mapping ?? null)
  const group = mapping?.relation === 'group'
  const incomplete = mapping && (group
    ? mapping.identity_ids.length < 2 || !mapping.important_ids || (!!mapping.important_ids.length && !mapping.adaptation)
    : !mapping.identity_ids.length)
  const current = { name: staged?.name ?? previous?.name ?? item.name,
    description: staged?.description ?? previous?.description ?? item.description }
  const [revision] = useState(draft.revision)
  const extraction = draft.object_task_statuses?.[scene.id]
  const locked = !!review && (extraction === 'running' || extraction === 'queued')
  const replaced = !!review && extraction === 'succeeded' && review.task_id !== draft.object_task_ids?.[scene.id]
  // 刷新归组期间仍禁用提交，但文本框只读以保留焦点和光标。
  const lockedInput = submitting || locked || replaced
  const [verifyUpdate, setVerifyUpdate] = useState<() => Promise<boolean>>()
  const busy = lockedInput || !!refreshing || !!verifyUpdate
  const [error, setError] = useState('')
  const candidates = useCandidateEdits(projectId, chapterId, draft)
  const local = useCandidateText(candidates.save, data => { setError(''); onStaged?.(data) }, busy, setError)
  const auto = review && !previous && !groupHeading && onStaged ? local.editor(review) : undefined
  const candidateText = sharedText ?? auto
  const outdated = !!review && !updateEditor && ((!candidateText && draft.revision !== revision) || replaced)
  const reviewImpact = useStoryboardImpact(draft)
  const [assets, setAssets] = useState<AssetSummary[]>()
  const [inputName, setName] = useState(candidateText?.initial?.name ?? current.name)
  const [custom, setCustom] = useState(candidateText?.initial?.description ?? current.description)
  const [localUpdate, setLocalUpdate] = useState<MemberText>()
  const name = localUpdate?.name ?? inputName
  const description = localUpdate?.description ?? custom
  const [localAsset, choose] = useState<AssetSummary | null>()
  const reference = (groupHeading ? undefined : previous) ?? (auto && staged?.reference_changed ? staged : item)
  const assetId = localAsset === undefined ? reference.asset_id ?? null : localAsset?.id ?? null
  const [saving, setSaving] = useState(false)
  const expectedImage = localAsset === undefined ? reference.image_file_id : localAsset?.main_image_file_id
  const asset = assets?.find(row => row.kind === item.kind && row.id === assetId)
  const image = asset?.main_image_file_id
  const expired = !!assetId && !!assets && (!image || image !== expectedImage)
  const [failedImage, setFailedImage] = useState<string>()
  useEffect(() => setFailedImage(undefined), [image])
  const peers = draft.scenes.filter(other => other.id !== scene.id).flatMap(other =>
    (draft.contexts?.[other.id]?.objects ?? []).filter(obj => obj.kind === item.kind)
      .map(obj => ({ scene: other, obj, value: obj.story_id || obj.id })))
  const currentStory = previous ? previous.story_id || previous.id : review?.story_id || item.story_id || item.id
  const linked = peers.some(peer => peer.value === currentStory)
  const initial = linked || currentStory !== item.id ? currentStory : ''
  const [localIdentity, setIdentity] = useState(initial)
  const identity = groupHeading ? initial : localIdentity
  const move = (id: string, next?: AppearanceChange) => {
    setIdentity(id)
    if (!adding) {
      setChoice(next)
      setLocalProfile(undefined)
      auto?.change({ name, description }, { story_id: id || item.id, ...next })
    }
  }
  const bind = (id: string | null, resource?: AssetSummary) => {
    choose(resource ?? null)
    auto?.change({ name, description }, { reference_changed: true, asset_id: id, image_file_id: resource?.main_image_file_id })
  }
  const story = identity || item.id
  const options = draft.appearances?.[story] ?? {}
  const originalAppearance = previous?.appearance_id || staged?.appearance_id || item.appearance_id || review?.appearance_id || 'default'
  const [choice, setChoice] = useState<AppearanceChange>()
  const appearance = updateEditor?.value ?? localUpdate ?? (candidateText ? candidateText.initial : choice)
  const appearanceId = appearance?.appearance_name ? 'new' : appearance?.appearance_id || originalAppearance
  const appearanceName = appearance?.appearance_name || options[appearanceId]?.name
  const extractedAppearance = review?.extracted_appearance_id === 'default' ? uiText("默认形象")
    : review?.extracted_appearance_id && options[review.extracted_appearance_id]?.name
  const [localProfile, setLocalProfile] = useState<string>()
  const originalProfile = options[appearanceId]?.description ?? ''
  const sameProfile = (edit: SharedAppearanceEdit) => edit.story_id === story && edit.appearance_id === appearanceId
  const profile = shared?.edits.find(sameProfile)?.description ?? localProfile ?? originalProfile
  const profileChanged = profile.trim() !== originalProfile
  const profileScenes = formalAppearanceScenes(draft, story, appearanceId)
  const sharing = draft.scenes.filter(row => row.id === scene.id || profileScenes.includes(row.id) ||
    Object.entries(draft.candidate_edits?.[row.id]?.items ?? {}).some(([id, entry]) =>
      (entry.story_id || id) === story && (entry.appearance_id || 'default') === appearanceId))
  const profileEdit = (value: string): SharedAppearanceEdit => ({
    story_id: story, appearance_id: appearanceId, member_id: item.id, task_id: shared?.taskId ?? review?.task_id ?? null, description: value,
  })
  const editProfile = (value: string) => {
    if (!shared) return setLocalProfile(value)
    const pending = shared.edits.filter(edit => !sameProfile(edit))
    if (value.trim() !== originalProfile) pending.push(profileEdit(value))
    shared.change(pending)
  }
  const [editingAppearance, editAppearance] = useState<{ rename: boolean; name: string }>()
  const changeAppearance = (next: AppearanceChange) => {
    setError('')
    if (candidateText) candidateText.change({ name, description }, next)
    else setChoice(next.appearance_id === originalAppearance ? undefined : next)
  }
  const finishAppearance = async () => {
    if (!editingAppearance?.name.trim() || busy) return
    const title = editingAppearance.name.trim()
    if (!editingAppearance.rename) {
      changeAppearance({ appearance_name: title, appearance_id: undefined })
      editAppearance(undefined)
      return
    }
    setBusy(true)
    try {
      const { data } = await StudioChaptersService.renameStoryboardIdentity({
        projectId, chapterId, draftId: draft.id, storyId: story, xStoryboardWindow,
        requestBody: { revision: draft.revision, appearance_id: appearanceId, name: title },
      })
      if (!data) throw new Error(uiText("草稿保存失败"))
      onStaged?.(data)
      editAppearance(undefined)
      setError('')
    } catch (cause) { setError(apiErrorMessage(cause)) }
    finally { setBusy(false) }
  }
  const duplicate = draft.contexts?.[scene.id]?.objects?.find(other => other.id !== item.id &&
    other.kind === item.kind && (other.story_id || other.id) === story && (other.appearance_id || 'default') === appearanceId)
  const identityChanged = identity !== initial
  const textChanged = name.trim() !== current.name || description.trim() !== current.description
  const referenceChanged = assetId !== (reference.asset_id ?? null) || (!!localAsset && expectedImage !== reference.image_file_id)
  const memberChanged = auto ? !!local.unsaved.length : mappingChanged || !!(adding && (span || kind !== target.item.kind)) || !!choice || identityChanged || (textChanged && !candidateText) || referenceChanged
  const confirmImpact = (scenes: string[]) => reviewImpact(scenes, undefined, undefined, undefined, {
    details: <p>{uiText("成员")} · {scene.title} · {previous?.name ?? current.name}</p>,
  })
  const dirty = !!localUpdate || memberChanged || (!shared && profileChanged)
  const affected = [...(profileChanged ? profileScenes : []), ...(!auto && memberChanged ? [scene.id] : [])]
  useLayoutEffect(() => {
    if (dirty && retain) retain([scene.title, uiText(objectKinds[kind]), name, profile, description, asset?.name ?? assetId,
      identity, span && sourceSlice(raw, span)].filter(Boolean).join('\n'))
  }, [retain, dirty, scene.title, kind, name, profile, description, asset, assetId, identity, span, raw, uiText])
  useLayoutEffect(() => onDirty(dirty), [dirty, onDirty])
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
  const groupLink = useRef<HTMLButtonElement>(null)
  useLayoutEffect(() => { groupLink.current?.focus({ preventScroll: true }) }, [])
  const lastField = useRef<HTMLElement>()
  const save = async (action: 'stage' | 'save' | 'auto' = 'save') => {
    if (saving || busy || outdated) return false
    setBusy(true)
    setSaving(true)
    setError('')
    try {
      if (previous && review) {
        if (updateIncomplete(previous, item, review.extracted_appearance_id, localUpdate)) return false
        const changed = name.trim() !== previous.name || description.trim() !== previous.description ||
          appearanceId !== previous.appearance_id || referenceChanged
        if (changed && !await confirmImpact([scene.id])) return false
        const submit = () => StudioChaptersService.adoptCrossSceneObjects({
          projectId, chapterId, draftId: draft.id, xStoryboardWindow, requestBody: {
            revision: draft.revision, expected_impact: draft.object_impact, decisions: {
              [item.id]: { task_id: review.task_id, story_id: currentStory, review_update: true,
                name: name.trim(), description: description.trim(), appearance_id: appearanceId,
                reference_changed: referenceChanged, asset_id: assetId, image_file_id: expectedImage },
            },
          },
        })
        let data: DraftRead | null | undefined
        try {
          data = (await submit()).data
        } catch (cause) {
          if (storyboardWriteRejected(cause)) throw cause
          // 只在下一修订用原请求匹配后端回执。读不到修订时禁止重写。
          const verify = async (): Promise<boolean> => {
            setSaving(true)
            try {
              const { data: latest } = await StudioChaptersService.storyboardCrossSceneObjects({
                projectId, chapterId, draftId: draft.id,
              })
              if (latest?.revision === draft.revision) {
                setVerifyUpdate(undefined)
                setError(uiText("未查到保存回执，请重新保存。"))
                return false
              }
              if (latest?.revision === draft.revision + 1) {
                const receipt = await submit()
                if (receipt.data) {
                  setVerifyUpdate(undefined)
                  onSaved(receipt.data)
                  return true
                }
              }
            } catch { /* 回读中断，保留原请求供作者继续核实。 */ }
            finally { setSaving(false) }
            setVerifyUpdate(() => verify)
            setError(uiText("保存结果未知"))
            return false
          }
          return await verify()
        }
        if (!data) throw new Error(uiText("草稿保存失败"))
        onSaved(data)
        return true
      }
      if (review && profileChanged) {
        if (!await confirmImpact(profileScenes)) return false
        const { data } = await StudioChaptersService.adoptCrossSceneObjects({
          projectId, chapterId, draftId: draft.id, xStoryboardWindow, requestBody: {
            revision: draft.revision, expected_impact: draft.object_impact, decisions: {},
            shared_descriptions: [profileEdit(profile)],
          },
        })
        if (!data) throw new Error(uiText("草稿保存失败"))
        setLocalProfile(undefined)
        onStaged?.(data)
        return true
      }
      if (action === 'stage' && review) {
        const { data } = await candidates.save([[review, {
          name: name.trim() !== current.name ? name.trim() : undefined,
          description: description.trim() !== current.description ? description.trim() : undefined,
          story_id: identityChanged ? identity || item.id : undefined,
          ...(referenceChanged
            ? { reference_changed: true, asset_id: assetId, image_file_id: image } : {}),
        }]])
        if (!data) throw new Error(uiText("草稿保存失败"))
        onSaved(data)
        return true
      }
      if (!await confirmImpact(saved ? affected : [scene.id, ...affected])) return false
      if (auto && review && onStaged) {
        const { data } = await confirmCandidates(projectId, chapterId, draft, [{
          ...review, asset_id: assetId, image_file_id: expectedImage, story_id: story,
        }], onStaged)
        if (!data) throw new Error(uiText("草稿保存失败"))
        onSaved(data)
        return true
      }
      const { data } = await StudioChaptersService.saveStoryboardContext({
        projectId, chapterId, draftId: draft.id, xStoryboardWindow,
        requestBody: { revision: draft.revision, expected_impact: draft.object_impact, scene_id: scene.id, scope: 'object', object_id: item.id,
          object_name: name.trim(), object_description: description.trim(), ...choice,
          appearance_description: profileChanged ? profile : undefined,
          production_mapping: mappingChanged ? mapping : undefined,
          object_kind: adding ? kind : undefined, object_span: adding ? span : undefined,
          object_action: adding ? 'add' : saved ? 'refresh' : 'adopt', object_task: review?.task_id, choices: { [item.id]: assetId },
          expected_images: image ? { [item.id]: image } : {},
          story_ids: !previous && (identityChanged || staged?.story_id || !saved) ? { [item.id]: identity || item.id } : {} },
      })
      if (!data) throw new Error(uiText("草稿保存失败"))
      if (action === 'auto' && onAutosaved) {
        const updated = data.contexts?.[scene.id]?.objects?.find(row => row.id === item.id)
        if (updated && identityChanged) setIdentity(updated.story_id || '')
        setChoice(undefined)
        setLocalProfile(undefined)
        onAutosaved(data)
      } else onSaved(data)
      return true
    } catch (cause) {
      setError(apiErrorMessage(cause))
      await reloadAssets()
      requestAnimationFrame(() => { if (document.activeElement === document.body) lastField.current?.focus() })
      return false
    } finally { setBusy(false); setSaving(false) }
  }
  const source = useRef<HTMLTextAreaElement>(null)
  const link = () => {
    const input = source.current
    if (!input) return
    const selected = textareaSpan(raw, input.selectionStart, input.selectionEnd)
    if (!selected || selected.end - selected.start > 1500) {
      setError(uiText("请选择不超过 1500 字的本场原文"))
      return
    }
    setError('')
    setSpan(selected)
  }
  const disabled = !!incomplete || !!local.failed || candidateText?.busy || busy || outdated || !!duplicate || !name.trim() || !assets || (!auto && expired && (!previous || referenceChanged)) ||
    !!previous && !updateEditor && updateIncomplete(previous, item, review?.extracted_appearance_id, localUpdate)
  const autoSaving = !!onAutosaved && (saved || !!(auto && profileChanged)) && !adding && !disabled && dirty && !saving && !error && !retain &&
    !storyboardImpact(draft, affected).requiresReview
  const savePending = useRef(save)
  useLayoutEffect(() => { savePending.current = save })
  useEffect(() => {
    if (!autoSaving) return
    const timer = window.setTimeout(() => void savePending.current('auto'), 800)
    return () => window.clearTimeout(timer)
  }, [name, description, profile, identity, choice, mapping, assetId, image, autoSaving, draft])
  const leave = useWorkspaceDraft({
    name: uiText("对象详情"), dirty: dirty && !retain, busy: autoSaving || saving || (local.busy && !busy), discard: back,
    waitOnExit: autoSaving || saving || local.busy, retry: local.failed ? local.retry : undefined,
    feedback: local.failed ? uiText("暂存失败") : local.busy ? uiText("正在暂存") : undefined,
    save: () => save(review && !previous ? 'stage' : 'save'),
    saveBlockedReason: disabled && !saving && !local.failed ? uiText("请先核对本场名称、身份和参考。") : undefined,
    exitLabels: local.failed ? { title: uiText("暂存失败"), cancel: uiText("继续编辑"), confirm: uiText("放弃修改"),
      save: uiText("重试暂存"), description: uiText("放弃修改将丢弃未保存的输入，已暂存的候选不受影响。") }
      : { title: uiText("有未保存的修改"), cancel: uiText("继续编辑"), confirm: uiText("放弃修改"),
      description: review && !previous ? uiText("保存只暂存候选修改，不会确认对象。") : uiText("保存本场对象后继续？") },
  })
  const related = peers.filter(peer => peer.value === identity)
  const groups = groupHeading ? [] : objectGroups(draft.scenes.flatMap(other =>
    (draft.contexts?.[other.id]?.objects ?? []).map(candidate => ({
      candidate, appearance_id: candidate.appearance_id, scene_id: other.id, story_id: candidate.story_id || candidate.id, task_id: null, adopted: true,
    }))), draft)
  const own = groups.find(group => group.members.some(row => row.story_id === (identity || item.id)))
  const member = review ?? { candidate: { ...item, name }, scene_id: scene.id, adopted: saved, task_id: null }
  const [showAll, setShowAll] = useState(false)
  const [preview, setPreview] = useState<string>()
  const references = groupHeading?.references.filter(row => row.resource.id !== assetId) ?? []
  const inspecting = references.find(row => row.resource.id === preview)
  return <section className="storyboard-object-detail" aria-label={uiText("对象详情")}
    id={groupHeading?.single ? 'cross-object-' + item.id : undefined} tabIndex={groupHeading?.single ? -1 : undefined} onFocusCapture={event => {
    if (event.target.matches('input,textarea')) lastField.current = event.target
  }}>
    <header role="toolbar" aria-label={uiText("对象详情")}>
      {groupHeading ? <h3>
        {groupHeading.single ? groupHeading.name : <Button type="link" ref={groupLink} disabled={saving} onClick={() => dirty ? leave(back) : back()}>{groupHeading.name}</Button>}
        {' / '}{groupHeading.scene}
      </h3> : <>
        <Button autoFocus disabled={saving} onClick={() => leave(back)}>{uiText("返回对象列表")}</Button>
        <strong>{adding ? uiText("添加对象") : item.name}</strong>
      </>}
      <small>{uiText(objectKinds[kind])}</small>
      {groupHeading?.actions}
      {outdated && <span role="alert">{uiText("请刷新并核对最新对象候选")}</span>}
      {!groupHeading && <>
      {!!local.failed && !busy && <Button onClick={() => void local.retry()}>{uiText("重试暂存")}</Button>}
      {review && !auto && !previous && <Button disabled={disabled || !dirty}
        onClick={() => void save('stage')}>{uiText("暂存修改")}</Button>}
      {verifyUpdate ? <Button aria-label={uiText("核实保存结果")} type="primary" loading={saving} onClick={() => void verifyUpdate()}>{uiText("核实保存结果")}</Button>
        : <Button type="primary" loading={saving} disabled={disabled || (saved && !dirty)}
        onClick={() => void save()}>{uiText(adding ? "添加并确认" : saved || profileChanged ? "保存修改" : previous ? "确认更新" : "确认对象")}</Button>}
      </>}
    </header>
    <div className="storyboard-member-fields">
    <div className="storyboard-member-text" tabIndex={updateEditor ? -1 : undefined}
      role={updateEditor ? 'region' : undefined} aria-label={updateEditor ? uiText("核对更新") : undefined}>
    <Space wrap>
      {adding && <Select aria-label={uiText("对象类型")} value={kind} disabled={busy}
        options={Object.entries(objectKinds).map(([value, label]) => ({ value, label: uiText(label) }))}
        onChange={value => { setKind(value); choose(null); setIdentity('') }} />}
      {sourceName && <small>{uiText("故事身份")} · {sourceName}</small>}
      {item.manual_scene_id && <small>{uiText("手动添加")}</small>}
    </Space>
    {(saved || adding) && !!sources.size && <Space direction="vertical" size={4}>
      <Radio.Group disabled={busy} value={mapping?.relation ?? 'ordinary'} onChange={({ target: { value } }) => {
        const ids = mapping?.identity_ids ?? (sourceId ? [sourceId] : [])
        setMapping(value === 'ordinary' ? null : { relation: value, identity_ids: ids.slice(0, 1) })
      }}>
        <Radio value="ordinary">{uiText("常规制作")}</Radio>
        <Radio value="projection">{uiText("投影")}</Radio>
        <Radio value="part">{uiText("部件")}</Radio>
        <Radio value="group">{uiText("群体")}</Radio>
      </Radio.Group>
      {mapping && <>
        <Select style={{ width: '100%' }} showSearch optionFilterProp="label" disabled={busy}
          aria-label={uiText("故事身份")} mode={group ? 'multiple' : undefined}
          placeholder={uiText(group ? "选择至少两个群体成员" : mapping.relation === 'part' ? "选择整体" : "选择原型")}
          value={group ? mapping.identity_ids : mapping.identity_ids[0]}
          options={Array.from(sources, ([value, label]) => ({ value, label }))}
          onChange={value => setMapping({ relation: mapping.relation, identity_ids: Array.isArray(value) ? value : [value] })} />
        {group && <>
          <Checkbox disabled={busy} checked={mapping.important_ids?.length === 0}
            onChange={e => setMapping({ ...mapping, important_ids: e.target.checked ? [] : undefined, adaptation: undefined })}>
            {uiText("全为背景成员")}
          </Checkbox>
          <Select style={{ width: '100%' }} mode="multiple" aria-label={uiText("重要角色")}
            placeholder={uiText("选择重要角色")} disabled={busy || mapping.important_ids?.length === 0}
            options={mapping.identity_ids.map(value => ({ value, label: sources.get(value) }))}
            value={mapping.important_ids ?? []} onChange={ids => setMapping({ ...mapping,
              important_ids: ids.length ? ids : undefined, adaptation: undefined })} />
          {!!mapping.important_ids?.length && <Checkbox checked={!!mapping.adaptation} disabled={busy}
            onChange={e => setMapping({ ...mapping, adaptation: e.target.checked })}>
            {uiText("确认将重要角色合并表现为群体，作为本方案改编")}
          </Checkbox>}
        </>}
      </>}
    </Space>}
    {groupHeading?.suggestions}
    {locked && <small>{uiText("正在重新提取，上一批候选暂时只读")}</small>}
    {review?.extracted_candidate && !previous && <>
      {extractedAppearance && review.extracted_appearance_id !== appearanceId && <p>{uiText("新形象")} · {extractedAppearance}</p>}
      {review.extracted_candidate.name !== name && <p>{uiText("新名称")} · {review.extracted_candidate.name}</p>}
      {review.extracted_candidate.description !== description &&
        <p>{uiText("新描述")} · {review.extracted_candidate.description}</p>}
    </>}
    {previous && <label>{uiText("形象描述")}<Input.TextArea readOnly value={profile} /></label>}
    {previous ? <UpdateFields current={previous} incoming={item} options={options} proposed={review?.extracted_appearance_id}
      editor={updateEditor ?? { value: localUpdate, change: setLocalUpdate }} busy={busy} /> : <>
    <div className="storyboard-appearance-row">
    <label>{uiText("本场名称")}
      <Input status={!name.trim() && (name || candidateText) ? "error" : undefined} maxLength={255} disabled={lockedInput} readOnly={refreshing} value={name} onBlur={candidateText?.flush}
        onChange={event => {
          setName(event.target.value)
          candidateText?.change({ name: event.target.value, description })
        }} />
    </label>
    {!previous && <div>
      <span>{uiText("形象")}</span>
      <Space.Compact block>
        {editingAppearance ? <>
          <Input autoFocus aria-label={uiText("形象名称")} value={editingAppearance.name} maxLength={64}
            disabled={busy} onChange={event => editAppearance({ ...editingAppearance, name: event.target.value })}
            onPressEnter={event => { if (!event.nativeEvent.isComposing) void finishAppearance() }}
            onKeyDown={event => { if (event.key === 'Escape') { event.stopPropagation(); editAppearance(undefined) } }} />
          <Button disabled={busy || !editingAppearance.name.trim()} onClick={() => void finishAppearance()}>{uiText("确定")}</Button>
          <Button disabled={busy} onClick={() => editAppearance(undefined)}>{uiText("取消")}</Button>
        </> : <>
          <Select aria-label={uiText("形象")} style={{ flex: 1, minWidth: 0 }} value={appearanceId} disabled={busy || candidateText?.busy || (!shared && profileChanged)}
            options={[{ value: 'default', label: uiText("默认形象") },
              ...Object.entries(options).filter(([key]) => key !== 'default').map(([value, entry]) => ({ value, label: entry.name })),
              ...(appearanceId === 'new' ? [{ value: 'new', label: appearanceName }] : []),
              { value: 'create', label: uiText("新建形象") }]}
            onChange={value => value === 'create' ? editAppearance({ rename: false, name: '' })
              : changeAppearance({ appearance_id: value, appearance_name: undefined })} />
          {appearanceName && <Button icon={<EditOutlined />} disabled={busy || candidateText?.busy}
            aria-label={uiText("重命名形象")} title={uiText("重命名形象")}
            onClick={() => editAppearance({ rename: appearanceId !== 'new', name: appearanceName })} />}
        </>}
      </Space.Compact>
      {editingAppearance?.rename && <small>{uiText("重命名将同步所有使用者")}</small>}
    </div>}
    </div>
    {(!!name || !!candidateText) && !name.trim() && <span role="alert">{uiText("请填写本场名称")}</span>}
    <div className="storyboard-appearance-description">
      <div>
        <span>{uiText("形象描述")}</span>
        <Popover trigger="click" content={<div role="region" aria-label={uiText("共享场次")} className="storyboard-member-context">
          {sharing.map(row => <div key={row.id}>{row.title}</div>)}
        </div>}>
          <Button size="small" type="link">{uiText("共享 {{count}} 场", { count: sharing.length })}</Button>
        </Popover>
      </div>
      <Input.TextArea aria-label={uiText("形象描述")} maxLength={2000} value={profile}
        disabled={lockedInput || !!(shared && appearanceId !== originalAppearance)} readOnly={refreshing}
        onChange={event => editProfile(event.target.value)} />
    </div>
    <label>{uiText("本场描述")}
      <Input.TextArea maxLength={2000} onBlur={candidateText?.flush} disabled={lockedInput} readOnly={refreshing} value={description}
        onChange={event => {
          setCustom(event.target.value)
          candidateText?.change({ name, description: event.target.value })
        }} />
    </label>
    </>}
    </div>
    <section tabIndex={-1} className="storyboard-member-reference" aria-label={uiText("项目参考")}>
    <h4>{uiText("项目参考")}</h4>
    {error && <Alert type="error" message={error} action={!assets && <Button onClick={() => void reloadAssets()}>{uiText("重试")}</Button>} />}
    {assets && assetId && !image && <Alert type="warning" message={uiText("项目参考不可用，请改选或清除关联")} />}
    {image && expired && <Alert type="warning" message={uiText("参考图已变化")} />}
    {review?.reason && review.reason_code !== 'image_changed' && <Alert type="warning" message={uiText(review.reason)} />}
    {image && !expired && <div className="storyboard-reference-frame">
      {failedImage === image
        ? <span role="img" aria-label={uiText("图片加载失败")}>{uiText("图片加载失败")}</span>
        : <Image width="100%" height="100%" style={{ objectFit: 'contain' }} onError={() => setFailedImage(image)}
          src={buildFileDownloadUrl(image)} alt={uiText("{{name}}已选参考图", { name: item.name })} />}
    </div>}
    {asset && <strong>{asset.name}</strong>}
    {!assets && <div className="storyboard-reference-frame" />}
    {assets && <div className="storyboard-reference-controls">
      <ObjectResourceControls emptyReference={!image || expired} compact={!!groupHeading} expired={expired} projectId={projectId} item={adding ? { ...item, name, description } : item}
        assets={assets} assetId={assetId} disabled={busy} onChoose={(id, resource) => {
          if (groupHeading) return groupHeading.attach(resource)
          bind(id, resource)
          if (adding && !name.trim() && resource) setName(resource.name)
        }} reloadAssets={reloadAssets} />
      {!groupHeading && assetId && <Button disabled={busy} onClick={() => bind(null)}>{uiText("移除关联")}</Button>}
    </div>}
    {!!references.length && <div className="storyboard-reference-reuse">
      {(showAll ? references : references.slice(0, 1)).map(({ resource, scenes }) =>
        <Button key={resource.id} onClick={() => setPreview(resource.id)} title={resource.name}>
          <img width={32} height={32} alt="" src={buildFileDownloadUrl(resource.main_image_file_id!)} />
          <span>{resource.name} · {uiText("{{count}} 场", { count: scenes.length })}</span>
        </Button>)}
      {references.length > 1 && <Button aria-expanded={showAll} onClick={() => setShowAll(!showAll)}>
        {showAll ? uiText("收起") : '+' + (references.length - 1)}
      </Button>}
    </div>}
    {inspecting && groupHeading && <Modal open title={inspecting.resource.name} onCancel={() => setPreview(undefined)}
      okText={uiText("选用")} okButtonProps={{ disabled: busy }}
      onOk={async () => { if (await groupHeading.attach(inspecting.resource)) setPreview(undefined) }}>
      <Image width="100%" height={320} style={{ objectFit: 'contain' }}
        src={buildFileDownloadUrl(inspecting.resource.main_image_file_id!)} alt={inspecting.resource.name} />
      {inspecting.scenes.map(title => <p key={title}>{title}</p>)}
    </Modal>}
    </section>
    </div>
    {!groupHeading && <Space>
      <strong>{uiText("所属分组")}</strong>
      <span>{own?.name || draft.story_names?.[identity] || name || uiText("独立为新分组")}</span>
      <CandidateMove item={member} adding={adding} groups={groups} group={own} icon={SwapOutlined}
        name={row => row.candidate.name} scenes={draft.scenes} disabled={busy || !!previous}
        locate={id => {
          const conflict = draft.contexts?.[scene.id]?.objects?.find(other => other.id === id)
          if (conflict) locateConflict(conflict)
        }}
        appearances={draft.appearances} appearanceName={appearanceName} story={row => row.story_id!}
        move={(target, next) => move(target.members[0].story_id!, next)}
        separate={identity ? () => move('') : undefined} />
    </Space>}
    {duplicate && <Alert type="warning" message={uiText("本场已有同一身份的相同形象，请选择其他形象")}
      action={<Button onClick={() => locateConflict(duplicate)}>{uiText("定位{{name}}", { name: duplicate.name })}</Button>} />}
    {adding ? <>
      <h4>{uiText("本场原文")} · {uiText("可选")}</h4>
      <textarea ref={source} readOnly rows={4} aria-label={uiText("本场原文")} value={raw} />
      <Space wrap>
        <Button disabled={busy} onClick={link}>{uiText("确定选段")}</Button>
        {span ? <>
          <span>{uiText("原文依据")} · {sourceSlice(raw, span)}</span>
          <Button disabled={busy} onClick={() => setSpan(null)}>{uiText("取消选段")}</Button>
        </> : uiText("未关联原文")}
      </Space>
    </> : <SceneReading raw={raw} span={item.span} excerpt={item.excerpt} positions={readingPositions}
      objectKey={JSON.stringify([draft.id, draft.source_version, scene.id, scene.span.start, scene.span.end, item.id, review?.task_id])} />}
    {dirty && <p role="status">{uiText("请先保存或取消当前修改，再发起生成。")}</p>}
    {!groupHeading && !!related.length && <details open={!!duplicate}>
      <summary>{uiText("其他场次（{{count}}）", { count: related.length })}</summary>
    {related.map(({ scene, obj }) => <div key={scene.id + obj.id}>
      {obj.image_file_id && <Image width={84} height={84} style={{ objectFit: 'cover' }}
        src={buildFileDownloadUrl(obj.image_file_id)} alt={uiText("{{name}}已选参考图", { name: obj.name })} />}
      <p>{scene.title} · {obj.description}</p>
    </div>)}
    </details>}
  </section>
}

function SceneReading({ raw, span, excerpt, positions, objectKey }: {
  raw: string; span?: SourceSpan | null; excerpt?: string | null
  positions: Map<string, number>; objectKey: string
}) {
  const uiText = useUiText()
  const region = useRef<HTMLDivElement>(null)
  const mark = useRef<HTMLElement>(null)
  const chars = useMemo(() => Array.from(raw), [raw])
  const start = span?.start, end = span?.end
  const highlight = useMemo(() => {
    if (!reliableExcerpt(chars, span, excerpt)) return
    return { before: chars.slice(0, start).join(''), excerpt, after: chars.slice(end).join('') }
  }, [chars, span, start, end, excerpt])
  const locate = () => {
    const node = region.current
    if (!node) return
    node.scrollTop = mark.current ? node.scrollTop + mark.current.getBoundingClientRect().top
      - node.getBoundingClientRect().top - node.clientHeight / 3 : 0
  }
  const key = highlight ? objectKey + ':' + start + ':' + end : objectKey
  useLayoutEffect(() => {
    const node = region.current
    if (!node) return
    const previous = positions.get(key)
    if (previous === undefined) locate()
    else node.scrollTop = previous
    return () => { positions.set(key, node.scrollTop) }
  }, [key, positions])
  return <section className="storyboard-scene-reading">
    <Space>
      <h4>{uiText("本场原文")} · {uiText("{{n}} 字", { n: chars.length })}</h4>
      {highlight && <Button type="link" size="small" onClick={() => {
        locate()
        region.current?.scrollIntoView({ block: 'nearest' })
      }}>{uiText("定位依据")}</Button>}
    </Space>
    <div role="region" ref={region} aria-label={uiText("本场原文")} tabIndex={0}>
      {highlight ? <>{highlight.before}<mark ref={mark}>{highlight.excerpt}</mark>{highlight.after}</> : raw}
    </div>
  </section>
}
