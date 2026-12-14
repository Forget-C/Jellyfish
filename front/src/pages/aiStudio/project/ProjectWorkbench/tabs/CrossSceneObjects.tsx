import { compareName, objectGroups, updateSource, useCrossSceneNavigation } from './useCrossSceneNavigation'
import { StoryboardReferenceSummary, useReferencePreview } from './StoryboardReferenceSummary'
import { AppstoreOutlined, DownOutlined, EditOutlined, EnvironmentOutlined, InboxOutlined, LinkOutlined, MoreOutlined, RightOutlined, UserOutlined } from '@ant-design/icons'
import { CandidateMove } from './CandidateMove'
import { useCandidateText } from './useCandidateText'
import { StoryboardObjectDetail, type MemberText } from './StoryboardObjectDetail'
import { sourceSlice } from '../../../directing/sourceSelection'
import { createPortal } from 'react-dom'
import { candidateChanged, useCandidateEdits } from '../../../directing/useCandidateEdits'
import { StoryboardMenu } from '../../../directing/StoryboardSecondary'
import { Alert, Badge, Modal, Radio, Input, Popover, Button, Checkbox, Empty, Image, Select, Space, Spin, Tag } from 'antd'
import { ObjectResourceControls, objectKinds } from '../../../directing/StoryboardObjectCards'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { WorkspaceScrollPanel } from '../../../../../components/layout/PageLayout'
import { apiErrorMessage } from '../../../../../services/apiErrorMessage'
import { ApiError, StudioChaptersService, type AssetSummary, type CrossSceneAdoption, type CrossSceneItem, type CrossSceneOverview, type DraftRead } from '../../../../../services/generated'
import { useUiText } from '../../../../../uiText'
import { buildFileDownloadUrl } from '../../../assets/utils'
import { useWorkspaceDraft } from '../../../directing/WorkspaceDrafts'
import { useStoryboardImpact } from '../../../directing/useStoryboardImpact'
import { xStoryboardWindow } from '../../../directing/storyboardWindow'

type Props = {
  blocked: boolean; browsing: boolean; retain: (input: string) => void
  projectId: string; chapterId: string; draft: DraftRead
  focusId?: string
  onScene: (scene: string, member: string) => void
  actions: HTMLDivElement | null; onUpdate: (draft: DraftRead) => void
}

const kindIcons = { character: UserOutlined, scene: EnvironmentOutlined, prop: InboxOutlined }
function MemberSource({ draft, item }: { draft: DraftRead; item: CrossSceneItem }) {
  const uiText = useUiText()
  const scene = draft.scenes.find(row => row.id === item.scene_id)
  const { span, excerpt } = item.candidate
  if (!scene || !span || !excerpt) return null
  const start = scene.span.start + span.start
  const end = scene.span.start + span.end
  return <div className="storyboard-member-context" role="region" aria-label={uiText("对象依据原文")}>
    {sourceSlice(draft.raw_text, { start: Math.max(scene.span.start, start - 80), end: start })}
    <mark>{excerpt}</mark>
    {sourceSlice(draft.raw_text, { start: end, end: Math.min(scene.span.end, end + 80) })}
  </div>
}

/** 入口按整份草稿计算，不能从当前场次或生成范围推断待核对组数。 */
export function CrossSceneIcon({ projectId, chapterId, draft }: Pick<Props, 'projectId' | 'chapterId' | 'draft'>) {
  const uiText = useUiText()
  const [items, setItems] = useState<CrossSceneItem[]>([])
  const tasks = JSON.stringify([draft.object_task_ids, draft.object_task_statuses])
  useEffect(() => {
    const request = StudioChaptersService.storyboardCrossSceneObjects({ projectId, chapterId, draftId: draft.id })
    void request.then(({ data }) => setItems(data?.items ?? []))
      .catch(() => { if (!request.isCancelled) setItems([]) })
    return () => request.cancel()
  }, [projectId, chapterId, draft.id, draft.revision, tasks])
  const count = objectGroups(items, draft).filter(group => group.pending).length
  return <Badge size="small" count={count} overflowCount={Infinity} title={uiText("待核对 {{count}}", { count })}>
    <AppstoreOutlined />
  </Badge>
}

/** 候选身份与参考自动暂存，已采用对象的修改在明确保存后生效。 */
export function CrossSceneObjects({ focusId, onScene, blocked, browsing, retain, projectId, chapterId, draft, actions, onUpdate }: Props) {
  const uiText = useUiText()
  const confirmImpact = useStoryboardImpact(draft)
  const [review, setReview] = useState<CrossSceneOverview>()
  const [awaitingTakeover, setAwaitingTakeover] = useState(false)
  const [selected, select] = useState<string[]>([])
  const [formal, setFormal] = useState<Record<string, MemberText>>({})
  const [stories, setStories] = useState<Record<string, string>>({})
  // 保留用户选用时的主图，刷新项目资源后仍需按原图核对和提交。
  const [assets, setAssets] = useState<Record<string, AssetSummary | null>>({})
  const [link, setLink] = useState<{ source: CrossSceneItem; search: string; target?: string }>()
  const [comparison, setComparison] = useState<Record<string, boolean>>({})
  const [merge, setMerge] = useState<{ source: string; target?: string }>()
  const [names, setNames] = useState<Record<string, string>>({})
  const [splitting, setSplitting] = useState<string[]>()
  const [naming, setNaming] = useState<{ id: string; value: string }>()
  const [failed, setFailed] = useState<string[]>([])
  const [batch, setBatch] = useState<{
    members: CrossSceneItem[]; options: AssetSummary[]; notice?: string
    mode: 'choose' | 'reuse' | 'clear' | 'repair'; reference?: string; scope: 'empty' | 'all' | 'custom'; checked: string[]
  }>()
  const editing = useRef<{ item: CrossSceneItem; input: string }[]>([])
  const [replaced, setReplaced] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const candidates = useCandidateEdits(projectId, chapterId, draft, setError)
  const [refresh, retry] = useState(0)
  const draftId = draft.id
  const tasks = JSON.stringify([draft.object_task_ids, draft.object_task_statuses])
  const previous = (row: CrossSceneItem) => updateSource(draft, row)
  const inUse = (row: CrossSceneItem) => row.adopted || !!previous(row)
  useEffect(() => {
    const request = StudioChaptersService.storyboardCrossSceneObjects({ projectId, chapterId, draftId })
    setError('')
    void request.then(({ data }) => {
      if (data) {
        // 同名新批次可能复用对象 ID，保留旧输入供核对，不能移植为新批次修改。
        const stale = editing.current.filter(({ item }) => !data.items.some(row =>
          row.candidate.id === item.candidate.id && row.adopted === item.adopted && (row.adopted || row.task_id === item.task_id)))
        const keys = new Set(stale.map(({ item }) => item.candidate.id))
        if (keys.size) {
          const keep = <T,>(values: Record<string, T>) =>
            Object.fromEntries(Object.entries(values).filter(([key]) => !keys.has(key)))
          retain(stale.map(row => row.input).join('\n'))
          setReplaced(true)
          setFormal(keep)
          setAssets(keep)
          setStories(keep)

        }
        setReview(data)
        if (!browsing) setAwaitingTakeover(false)
        // 其他场次完成提取时，保留当前正在核对的选择，不从草稿恢复待核对项。
        select(current => data.items.filter(row => !row.read_only && !row.adopted &&
          (editing.current.some(({ item }) => item.candidate.id === row.candidate.id) && !keys.has(row.candidate.id)
            ? current.includes(row.candidate.id)
            : !row.reason_code && row.story_id && row.selected !== false)).map(row => row.candidate.id))
      }
    }).catch(cause => { if (!request.isCancelled) setError(apiErrorMessage(cause)) })
    return () => request.cancel()
  }, [projectId, chapterId, draftId, draft.revision, tasks, refresh, browsing, retain])
  const [detailDirty, setDetailDirty] = useState(false)
  const [opened, setDetail] = useState<CrossSceneItem>()
  const title = (item: CrossSceneItem) => draft.scenes.find(scene => scene.id === item.scene_id)?.title || ''
  const items = review?.items ?? []
  const name = (item: CrossSceneItem) => title(item) + ' · ' + item.candidate.name
  const id = (item: CrossSceneItem) => item.candidate.id
  const story = (item: CrossSceneItem) => stories[id(item)] ?? item.story_id ?? id(item)
  const asset = (item: CrossSceneItem) => id(item) in assets ? assets[id(item)]?.id ?? null : item.asset_id
  const expectedImage = (item: CrossSceneItem) => id(item) in assets ? assets[id(item)]?.main_image_file_id : item.image_file_id
  const resource = (value?: string | null) => review?.assets.find(row => row.id === value)
  const chosen = items.filter(item => !item.read_only && !previous(item) && selected.includes(id(item)))
  const reloadAssets = async () => {
    const { data } = await StudioChaptersService.storyboardCrossSceneObjects({ projectId, chapterId, draftId })
    return data?.assets ?? []
  }
  const [failedStage, setFailedStage] = useState<{ retry: () => Promise<boolean>; keys: string[]; referenceMember?: string }>()
  const [staging, setStaging] = useState<'pending' | 'saved'>()
  const text = useCandidateText(candidates.save, data => { onUpdate(data); setStaging('saved') }, blocked || saving, setError)
  useEffect(() => {
    if (staging !== 'saved') return
    const timer = setTimeout(() => setStaging(undefined), 2000)
    return () => clearTimeout(timer)
  }, [staging])
  const stage = async (rows: CrossSceneItem[], write: () => Promise<{ data?: DraftRead | null }>,
    done?: () => void, referenceMember?: string): Promise<boolean> => {
    setFailedStage(undefined)
    setSaving(true)
    setStaging('pending')
    setError('')
    try {
      const { data } = await write()
      if (!data) throw new Error(uiText("草稿保存失败"))
      done?.()
      onUpdate(data)
      setStaging('saved')
      return true
    } catch (cause) {
      setStaging(undefined)
      setFailedStage({ retry: () => stage(rows, write, done, referenceMember), keys: rows.map(id), referenceMember })
      setError(apiErrorMessage(cause))
      return false
    } finally { setSaving(false) }
  }
  // 候选一次暂存成功后，才把已采用成员的本地修改交给正式保存。
  const attach = async (rows: CrossSceneItem[], reference?: AssetSummary) => {
    if (unavailableDraft) return false
    if (reference && (!reference.main_image_file_id || rows.some(row => row.candidate.kind !== reference.kind))) return false
    const pendingRows = rows.filter(row => !inUse(row) && !(id(row) in stories) && !(id(row) in assets))
    const apply = () => {
      if (reference) setReview(current => current && { ...current,
        assets: [...current.assets.filter(row => row.id !== reference.id), reference] })
      setAssets(current => {
        const next = { ...current }
        for (const row of rows) {
          if (!pendingRows.includes(row)) next[id(row)] = reference ?? null
          else delete next[id(row)]
        }
        return next
      })
    }
    if (pendingRows.length) return stage(rows, () => candidates.save(pendingRows.map(row => [row, {
      reference_changed: true, asset_id: reference?.id ?? null, image_file_id: reference?.main_image_file_id,
    }])), apply, rows.length === 1 ? id(rows[0]) : undefined)
    apply()
    return true
  }
  const imageConflict = (item: CrossSceneItem) => !!asset(item) &&
    (!expectedImage(item) || expectedImage(item) !== resource(asset(item))?.main_image_file_id)
  const unresolved = (item: CrossSceneItem) => previous(item)
    ? id(item) in assets && imageConflict(item)
    : imageConflict(item) || (item.reason_code && item.reason_code !== 'image_changed' && !(id(item) in stories))
  const needsReview = (item: CrossSceneItem) => !!(unresolved(item) || previous(item))
  const state = (item: CrossSceneItem) => inUse(item) ? '已采用' : needsReview(item) ? '待核对' : '待采用'
  const additions = chosen.filter(item => !item.adopted && !unresolved(item))
  const {
    allGroups, groups, outside, current, groupMembers, nextPending, pendingCount, total, matches, filtering,
    kind, setKind, search, setSearch, scene, setScene, status, setStatus, pendingOnly, setPendingOnly,
    parents, selectedOnly, setSelectedOnly, expanded, setExpanded, setMember, restoreMember, placeAfter,
    mobile, switching, setSwitching, switchButton, list, panel, rememberTop,
  } = useCrossSceneNavigation({ projectId, chapterId, draft, review, focusId, detail: opened, names, additions, stories, needsReview, state })
  const single = groupMembers.length === 1 ? groupMembers[0] : undefined
  const detail = single ?? groupMembers.find(row => opened && id(row) === id(opened))
  const eligible = (row: CrossSceneItem) => !row.adopted && !row.read_only && !previous(row) &&
    !imageConflict(row) && !(id(row) in stories)
  const source = link && groupMembers.find(row => id(row) === id(link.source) &&
    row.task_id === link.source.task_id && eligible(row) && !current?.confirmed)
  const matching = link && source ? allGroups.filter(group => group.confirmed && group.kind === source.candidate.kind &&
    [group.name, ...group.members.map(row => row.candidate.name)].some(value =>
      compareName(value).includes(compareName(link.search)))) : []
  const targets = matching.filter(group => !group.members.some(row => row.scene_id === source?.scene_id))
  const collisions = matching.flatMap(group => group.members.filter(row => row.scene_id === source?.scene_id))
  const members = groupMembers
  const comparing = !blocked && !source && current?.pending && !current.confirmed && members.length > 1 && members.some(eligible)
  const repeated = (row: CrossSceneItem) => members.some(other => other !== row && other.scene_id === row.scene_id)
  // 比对仅覆盖本次提取批次，不覆盖创作者的采用勾选。
  const comparisonKey = (row: CrossSceneItem) => row.task_id + ':' + id(row)
  const checked = members.filter(row => eligible(row) && (comparison[comparisonKey(row)] ?? !repeated(row)))
  const repeatedScene = new Set(checked.map(row => row.scene_id)).size < checked.length
  const identity = !comparing && current?.confirmed ? story(current.members[0]) : undefined
  const validReference = (item: CrossSceneItem) => {
    const reference = resource(asset(item))
    return reference?.main_image_file_id && !imageConflict(item) ? reference : undefined
  }
  const photo = (item: CrossSceneItem) => {
    const reference = validReference(item)
    return reference && !failed.includes(reference.main_image_file_id!) ? reference : undefined
  }
  const retryImage = (file: string) => setFailed(current => current.filter(value => value !== file))
  const sceneHeading = (item: CrossSceneItem) => uiText("第 {{index}} 场 · {{title}}", {
    index: draft.scenes.findIndex(scene => scene.id === item.scene_id) + 1, title: title(item),
  })
  const { openPreview, gallery } = useReferencePreview(photo, sceneHeading)
  const groupReferences = [...new Set(members.map(validReference).filter((row): row is AssetSummary => !!row))]
  const illustrated = groupReferences.length > 0
  const shown = new Set(groups.flatMap(group => group.members.filter(row => matches.has(row))))
  const hidden = additions.filter(item => !shown.has(item))
  const focusTarget = useRef<string>()
  useLayoutEffect(() => {
    if (!focusTarget.current || saving) return
    document.getElementById('identity-' + focusTarget.current)?.focus()
    focusTarget.current = undefined
  })
  const clear = (target?: string) => {
    setLink(undefined)
    setComparison({})
    setSelectedOnly(false)
    setSearch('')
    setKind('')
    setScene('')
    setStatus('')
    setPendingOnly(false)
    if (target) {
      setMember(target)
      focusTarget.current = target
    }
  }
  const ready = items.filter(item => !item.adopted && !item.read_only && !item.reason_code && item.story_id && !previous(item))
  const multiple = allGroups.filter(group => group.members.some(item => !item.adopted && !previous(item))).length > 1
  const groupReady = ready.filter(row => groupMembers.includes(row))
  const setAdoption = (rows: CrossSceneItem[], checked: boolean) => {
    if (disabled) return
    const keys = new Set(rows.map(id))
    select(current => checked ? [...new Set([...current, ...keys])] : current.filter(key => !keys.has(key)))
    // 待核对项的临时勾选不覆盖草稿里的采用意愿。
    candidates.select(rows.filter(item => !item.adopted && !item.reason_code), () => checked)
  }
  const allSafe = ready.length === additions.length && ready.every(item => chosen.includes(item) && item.selected !== false &&
    !stories[id(item)] && !(id(item) in assets))
  const adopted = items.filter(inUse).length
  const common = chosen.length > 1 && chosen.every(item => item.candidate.kind === chosen[0].candidate.kind)
  const sameScene = new Set(chosen.map(row => row.scene_id)).size < chosen.length
  const duplicate = items.find(item => (inUse(item) || additions.includes(item)) && items.some(other => other !== item && other.scene_id === item.scene_id &&
    other.candidate.kind === item.candidate.kind && (inUse(other) || additions.includes(other)) && story(other) === story(item)))
  const unavailableReason = (row: CrossSceneItem) => {
    if (row.read_only) return uiText("重提中 · 只读")
    if (story(row) !== identity) return uiText("待核对")
    if (groupMembers.some(other => other !== row && row.scene_id === other.scene_id)) return uiText("本场已有成员")
  }
  const available = batch?.members ?? groupMembers.filter(row => !unavailableReason(row))
  const batchScope = () => ({ members: available, options: review?.assets.filter(row => row.kind === current.kind) ?? [] })
  const repairing = batch?.mode === 'repair'
  const clearing = batch?.mode === 'clear'
  const reference = batch?.options.find(row => row.id === batch.reference)
  const alternatives = (preset?: string) => preset ? available.filter(row => validReference(row)?.id !== preset) : available
  const configured = available.filter(row => asset(row))
  const applicable = repairing ? available.filter(row => asset(row) === batch.reference && imageConflict(row))
    : clearing ? configured : alternatives(batch?.mode === 'reuse' ? batch.reference : undefined)
  const empty = available.filter(row => !asset(row))
  const openBatch = (preset?: AssetSummary) => {
    setError('')
    setBatch({ ...batchScope(), mode: preset ? 'reuse' : 'choose', reference: preset?.id, checked: [],
      scope: !empty.length ? 'custom' : empty.length === alternatives(preset?.id).length ? 'all' : 'empty' })
  }
  const targetsForReference = applicable.filter(row =>
    (batch?.scope === 'all' || (batch?.scope === 'empty' ? !asset(row) : batch?.checked.includes(id(row)))) &&
    (clearing || reference?.main_image_file_id && (asset(row) !== reference.id || imageConflict(row))))
  const added = targetsForReference.filter(row => !asset(row)).length
  const unchanged = reference ? available.filter(row => validReference(row)?.id === reference.id) : []
  // 弹窗只处理打开时的成员。提交前重读主图，资源替换并不会改变草稿修订。
  const applyBatch = async () => {
    if (!batch || !targetsForReference.length || saving) return
    setSaving(true)
    setError('')
    try {
      const { data: latest } = await StudioChaptersService.storyboardCrossSceneObjects({ projectId, chapterId, draftId })
      if (!latest) throw new Error(uiText("草稿保存失败"))
      const options = latest.assets.filter(row => row.kind === targetsForReference[0].candidate.kind)
      const mainImage = (rows: AssetSummary[], key?: string | null) => rows.find(row => row.id === key)?.main_image_file_id
      const changed = batch.members.filter(row => {
        const next = latest.items.find(member => id(member) === id(row))
        return !next || next.read_only || next.scene_id !== row.scene_id || next.story_id !== row.story_id ||
          next.adopted !== row.adopted || (!row.adopted && next.task_id !== row.task_id) ||
          next.asset_id !== row.asset_id || next.image_file_id !== row.image_file_id ||
          mainImage(batch.options, asset(row)) !== mainImage(options, asset(row))
      })
      const staleImage = reference && mainImage(options, reference.id) !== reference.main_image_file_id
      if (changed.length || staleImage || latest.revision !== draft.revision) {
        const valid = batch.members.filter(row => !changed.includes(row))
        const affected = changed.map(sceneHeading)
        if (staleImage) affected.push(uiText("参考图已变化") + ' · ' + reference.name)
        const notice = uiText("请重新核对批量参考") + ' · ' + (affected.join('、') || uiText("分组成员已变化"))
        if (latest.revision !== draft.revision) {
          const { data } = await StudioChaptersService.storyboardDraft({ projectId, chapterId, draftId })
          if (!data || data.revision !== latest.revision) throw new Error(notice)
          onUpdate(data)
        }
        setReview(latest)
        setBatch(previous => previous === batch ? { ...batch, notice, options, members: valid,
          checked: batch.checked.filter(key => valid.some(row => id(row) === key)),
          ...(staleImage ? { mode: 'choose', reference: undefined } as const : {}) } : previous)
        return
      }
      if (await attach(targetsForReference, reference)) setBatch(undefined)
    } catch (cause) {
      setError(apiErrorMessage(cause))
    } finally { setSaving(false) }
  }
  const adjusted = items.filter(row => id(row) in stories && story(row) !== row.story_id)
  const grouped = items.filter(row => adjusted.includes(row) || (!inUse(row) && id(row) in assets &&
    (asset(row) !== (row.asset_id ?? null) || expectedImage(row) !== (row.image_file_id ?? undefined))))
  const adjustment = grouped.length > 0
  const resetMembership = () => {
    setStories({})
    setNames({})
    setAssets(values => Object.fromEntries(Object.entries(values).filter(([key]) =>
      items.some(row => id(row) === key && inUse(row)))))
  }
  const incomplete = items.find(item => {
    const old = previous(item)
    const value = formal[id(item)]
    return old && value && (['name', 'description'] as const).some(key => old[key] !== item.candidate[key] && !value.choices?.[key])
  })
  const invalidName = items.find(item => formal[id(item)] && !formal[id(item)].name.trim())
  const modified = items.filter(item => id(item) in formal || adjusted.includes(item) ||
    id(item) in assets && (asset(item) !== (item.asset_id ?? null) || expectedImage(item) !== (item.image_file_id ?? undefined)))
  const inputs = modified.map(item => ({ item, input: [
    title(item), formal[id(item)]?.name ?? item.candidate.name, formal[id(item)]?.description ?? item.candidate.description,
    names[story(item)] || draft.story_names?.[story(item)] || items.find(row => id(row) === story(item))?.candidate.name,
    resource(asset(item))?.name ?? uiText("纯文字"),
  ].filter(Boolean).join(' · ') }))
  useEffect(() => { editing.current = inputs }, [inputs])
  const unsavedName = naming && naming.value.trim() !== current?.name ? naming.value : undefined
  const retained = browsing && [...inputs.map(row => row.input), unsavedName].filter(Boolean).join('\n')
  useEffect(() => {
    if (!browsing) return
    setAwaitingTakeover(true)
    if (retained) {
      retain(retained)
      setFormal({})
      resetMembership()
      setAssets({})
    }
    setNaming(undefined)
    setSplitting(undefined)
    setBatch(undefined)
    setFailedStage(undefined)
    setMerge(undefined)
    setLink(undefined)
    setComparison({})
  }, [browsing, retained, retain, failedStage])
  // 已采用对象按实际修改提交，勾选只决定新增采用的范围。
  const edits = modified.filter(row => inUse(row) && (!adjusted.includes(row) || id(row) in assets || id(row) in formal))
  const adoptedChanges = !!adjustment || edits.length > 0
  const submission = [...edits, ...additions]
  // 勾选不增加修订号。接管后先读回全场决定，再允许写入。
  const unavailableDraft = detailDirty || !!incomplete || !!invalidName || text.busy || !!text.failed || !!text.invalid.length || blocked || saving || awaitingTakeover || review?.revision !== draft.revision
  const disabled = unavailableDraft || !!failedStage
  const configureReferences = <Button disabled={disabled} size="small" onClick={!groupReferences.length ? () => openBatch() : undefined}>
    {uiText("批量配置参考")}{!!groupReferences.length && <DownOutlined aria-hidden />}
  </Button>
  const moving = (item: CrossSceneItem) => adjusted.some(row =>
    row === item || story(row) === story(item) || row.story_id === story(item))
  const discard = async (item: CrossSceneItem) => {
    if (disabled || item.read_only || moving(item)) return
    const remove = inUse(item)
    const key = id(item)
    const staged = candidateChanged(draft.candidate_edits?.[item.scene_id]?.items[key])
    const loss = previous(item) ? uiText("本次更新将一并移除，保留其他候选和项目资源。")
      : remove ? uiText("只移除本场对象及其关联，保留项目资源与待核对候选。")
      : uiText(staged ? "仅放弃此候选及其暂存修改，保留其他成员。" : "仅放弃此候选，保留其他成员和项目资源。")
    const warning = modified.includes(item) ? loss + ' ' + uiText("此对象的未保存修改也将丢弃。") : loss
    const confirmed = await confirmImpact(remove ? [item.scene_id] : [], undefined, warning, undefined, {
      title: remove ? uiText("移除对象 · {{name}}", { name: name(item) }) : uiText("放弃候选") + ' · ' + name(item),
      okText: uiText(remove ? "确认移除" : "确认放弃"),
    })
    if (!confirmed) return
    setSaving(true)
    setError('')
    try {
      const submit = () => StudioChaptersService.saveStoryboardContext({
        projectId, chapterId, draftId, xStoryboardWindow,
        requestBody: { revision: draft.revision, scene_id: item.scene_id, object_id: key,
          ...(remove ? { scope: 'remove_object' as const, object_task: item.task_id } : { scope: 'object' as const,
            object_task: item.task_id, object_action: 'discard' as const, choices: { [key]: null } }) },
      })
      const { data } = await submit().catch(async cause => {
        if (cause instanceof ApiError && cause.status < 500) throw cause
        const { data: latest } = await StudioChaptersService.storyboardCrossSceneObjects({ projectId, chapterId, draftId })
        if (latest?.revision !== draft.revision + 1) throw cause
        return submit()
      })
      if (data) {
        const remaining = <T,>(values: Record<string, T>) => {
          const next = { ...values }
          delete next[key]
          return next
        }
        setFormal(remaining)
        setAssets(remaining)
        if (opened && id(opened) === key) setDetail(undefined)
        setLink(undefined)
        onUpdate(data)
      }
    } catch (cause) { setError(apiErrorMessage(cause)) }
    finally { setSaving(false) }
  }
  const associate = async (storyId: string) => {
    if (!source || disabled || (storyId !== id(source) &&
      !targets.some(({ members: [row] }) => (row.story_id || id(row)) === storyId))) return
    await stage([source], () => candidates.save([[source, { story_id: storyId }]]), () => {
      setLink(undefined)
      setMember(id(source))
    })
  }
  const decide = async (together: boolean, rows = checked) => {
    if (disabled || !rows.length || (together && (repeatedScene || rows.length < 2))) return
    await stage(rows, () => candidates.save(rows.map(row => [row, {
      story_id: id(together ? rows[0] : row),
    }])), () => {
      setMember(id(rows[0]))
      setComparison({})
    })
  }
  const assign = (rows: CrossSceneItem[], target?: string) => {
    if (disabled) return
    const pendingRows = rows.filter(row => !inUse(row))
    const changes = Object.fromEntries(rows.filter(inUse).map(item => [id(item), target ?? id(item)]))
    const apply = () => setStories(current => ({ ...current, ...changes }))
    if (pendingRows.length) void stage(rows, () => candidates.save(pendingRows.map(row => [row, { story_id: target ?? id(row) }])), apply)
    else apply()
  }
  const label = additions.length
    ? uiText(adoptedChanges ? "保存并采用（{{count}}）" : "确认采用（{{count}}）", { count: additions.length })
    : uiText(adoptedChanges ? "保存修改" : "确认采用")
  const rename = async (value: string) => {
    const key = identity ?? (single && id(single))
    if (!key || disabled || !current) return
    const name = value.trim()
    if (!name || name === current.name) {
      setNaming(undefined)
      return
    }
    if (adjusted.some(row => story(row) === key)) {
      setNames(values => ({ ...values, [key]: name }))
      setNaming(undefined)
      return
    }
    setSaving(true)
    setError('')
    try {
      let revision = draft.revision
      if (!identity && single) {
        const staged = await candidates.save([[single, { story_id: key }]])
        if (!staged.data) return
        revision = staged.data.revision
        onUpdate(staged.data)
      }
      const { data } = await StudioChaptersService.renameStoryboardIdentity({
        projectId, chapterId, draftId, storyId: key, xStoryboardWindow,
        requestBody: { revision, name },
      })
      if (data) {
        setNaming(undefined)
        onUpdate(data)
      }
    } catch (cause) { setError(apiErrorMessage(cause)) }
    finally { setSaving(false) }
  }
  const leave = useWorkspaceDraft({
    name: uiText("全场对象管理"), busy: saving || text.busy, dirty: !browsing && (!!text.failed || !!text.invalid.length || !!failedStage || !!modified.length),
    saveBlockedReason: incomplete ? uiText("请核对变化的名称和描述") : invalidName || text.invalid.length ? uiText("请填写本场名称") : undefined,
    retry: text.failed ? text.retry : failedStage?.retry, waitOnExit: text.busy || staging === 'pending',
    feedback: text.failed ? uiText("暂存失败") + ' · ' + text.failed : text.invalid.length ? uiText("待修正") + ' · ' + text.invalid.length
      : failedStage ? uiText("暂存失败") : text.busy || staging === 'pending' ? uiText("正在暂存") : modified.length ? uiText("未保存修改")
      : staging === 'saved' ? uiText("已暂存") : undefined,
    discard: () => { text.discard(); setFormal({}); resetMembership(); setAssets({}); setFailedStage(undefined) },
    save: () => save(edits, false),
    exitLabels: text.failed || failedStage ? { title: uiText("暂存失败"), cancel: uiText("继续编辑"), confirm: uiText("放弃修改"),
      save: uiText("重试暂存"), description: uiText("放弃修改将丢弃未保存的输入，已暂存的候选不受影响。") }
      : { title: uiText("有未保存的修改"), cancel: uiText("继续编辑"), confirm: uiText("放弃修改"),
      save: uiText("保存修改"), description: uiText("保存已采用对象的修改后继续？不会采用已选候选。") },
  })
  const save = async (rows: CrossSceneItem[], safe: boolean) => {
    if (disabled || !review || (!rows.length && !adjustment)) return false
    const decisions: CrossSceneAdoption['decisions'] = Object.fromEntries(rows.map(item => {
      const reference = asset(item)
      const fields = formal[id(item)]
      return [id(item), { name: fields?.name, description: fields?.description, review_update: !!previous(item) && !!fields,
        reference_changed: id(item) in assets,
        task_id: item.task_id, story_id: story(item),
        asset_id: reference, image_file_id: expectedImage(item) }]
    }))
    setSaving(true)
    setError('')
    try {
      // 连续合并、拆分和移动仅提交最终差异，不把途经的分组或未勾选候选纳入采用。
      const group_changes = Object.fromEntries(grouped.map(row => {
        const dependent = !inUse(row) && id(row) in assets && !decisions[id(row)]
        return [id(row), { task_id: row.task_id, story_id: story(row), ...(dependent && {
          reference_changed: true, asset_id: asset(row), image_file_id: expectedImage(row),
        }) }]
      }))
      const group_names = Object.fromEntries(adjusted.map(story).filter(key => names[key]).map(key => [key, names[key]]))
      const changed = rows.filter(row => {
        const old = previous(row)
        const value = formal[id(row)]
        return !old || !value || value.name.trim() !== old.name || value.description.trim() !== old.description ||
          story(row) !== (old.story_id || old.id) || asset(row) !== old.asset_id || expectedImage(row) !== old.image_file_id
      })
      if (!await confirmImpact([...changed, ...adjusted.filter(inUse)].map(item => item.scene_id))) return false
      const submit = () => StudioChaptersService.adoptCrossSceneObjects({
        projectId, chapterId, draftId, xStoryboardWindow, requestBody: { revision: review.revision, safe_only: safe, decisions, group_changes, group_names },
      })
      const { data } = await submit().catch(async cause => {
        const rejected = cause instanceof ApiError && cause.status < 500
        if (rejected && cause.status !== 409) throw cause
        const { data: latest } = await StudioChaptersService.storyboardCrossSceneObjects({ projectId, chapterId, draftId })
        // 仅核实原提交，不把旧决定套到新的修订或提取批次。
        if (!rejected && latest?.revision === review.revision + 1) return submit()
        if (latest && latest.revision === review.revision) {
          const changed = items.filter(item => {
            const reference = asset(item)
            return reference && resource(reference)?.main_image_file_id !==
              latest.assets.find(row => row.kind === item.candidate.kind && row.id === reference)?.main_image_file_id
          })
          const target = changed.find(item => decisions[id(item)] || group_changes[id(item)]?.reference_changed)
          if (target) {
            setReview({ ...review, assets: latest.assets })
            setDetail(undefined)
            clear(id(target))
            return { data: null }
          }
        }
        throw cause
      })
      if (data) {
        // 取消勾选只缩小采用范围，其他对象的本地编辑仍受离开保护。
        const remaining = <T,>(values: Record<string, T>) =>
          Object.fromEntries(Object.entries(values).filter(([key]) => !decisions[key]))
        setFormal(remaining)
        resetMembership()
        setAssets(remaining)
        select(current => current.filter(key => !decisions[key]))
        setComparison({})
        onUpdate(data)
      }
      return !!data
    } catch (cause) { setError(apiErrorMessage(cause)); return false }
    finally { setSaving(false) }
  }
  const destinations = allGroups.filter(group => group.confirmed && group !== current)
  const destination = destinations.find(group => group.key === merge?.target)
  const combined = [...groupMembers, ...(destination?.members ?? [])]
  const conflict = destination && (current.kind !== destination.kind ? destination.members[0]
    : combined.find((item, i) => combined.slice(0, i).some(other => item.scene_id === other.scene_id)))
  const unavailable = combined.find(row => row.read_only)
  const adjust = async (rows: CrossSceneItem[], target?: typeof current, sourceGroup = current) => {
    if (disabled || !sourceGroup?.confirmed || !rows.length || rows.some(row => row.read_only)) return
    const focus = target?.members[0] ?? rows[0]
    const change = { source_id: story(sourceGroup.members[0]), member_ids: rows.map(id), name: target?.name ?? focus.candidate.name,
      target_id: target ? story(focus) : undefined }
    const remaining = sourceGroup.members.find(row => !rows.includes(row))
    if (target ? conflict || unavailable : !remaining) return
    const locate = () => {
      placeAfter(remaining, rows[0])
      setMerge(undefined)
      setSplitting(undefined)
      if (!detail && sourceGroup === current) setMember(id(focus))
    }
    if ((target ? combined : rows).some(row => inUse(row) || id(row) in stories)) {
      const next = change.target_id ?? 'new:' + crypto.randomUUID()
      setNames(values => ({ ...values, [next]: change.name }))
      setStories(values => {
        const changed = { ...values }
        for (const row of rows) {
          if (row.story_id === next) delete changed[id(row)]
          else changed[id(row)] = next
        }
        return changed
      })
      locate()
    } else {
      await stage(rows, () => StudioChaptersService.adoptCrossSceneObjects({
        projectId, chapterId, draftId, xStoryboardWindow,
        requestBody: { revision: draft.revision, decisions: {}, adjustment: change },
      }), locate)
    }
  }
  const canAdjust = !blocked && !comparing && identity
  const canSplit = canAdjust && groupMembers.length > 1
  const compareGroup = (group: typeof current) => <section>
    <strong>{group.name} · {uiText(objectKinds[group.kind])} · {uiText("{{count}} 场", { count: group.count })}</strong>
    {group.members.map(row => <div key={id(row)}>{name(row)} · {uiText(inUse(row) ? "已采用" : "待采用")}</div>)}
  </section>
  const switchMember = (action: () => void) => {
    text.flush()
    if (detailDirty) leave(action)
    else action()
  }
  const openDetail = (item: CrossSceneItem) => {
    const show = () => {
      setDetailDirty(false)
      setMember(id(item))
      setDetail(item)
      setSwitching(false)
    }
    if (detail) switchMember(show)
    else show()
  }
  const closeDetail = (target?: string) => {
    if (!detail) return
    const key = target ?? id(detail)
    setDetailDirty(false)
    setDetail(undefined)
    restoreMember(key)
  }
  const locateMember = (item: CrossSceneItem, navigate = false) => {
    const key = id(item)
    const locate = () => {
      if (navigate) {
        setLink(undefined)
        setComparison({})
        if (detail) closeDetail(key)
        else setMember(key)
      }
      requestAnimationFrame(() => {
        const card = document.getElementById('cross-object-' + key)
        card?.focus({ preventScroll: true })
        card?.scrollIntoView({ block: 'nearest' })
        card?.animate([{ outline: '2px solid var(--app-accent, #245fc5)' },
          { outline: '2px solid transparent' }], 1300)
      })
    }
    if (detail) switchMember(locate)
    else locate()
  }
  const selecting = !!batch || comparing || !!splitting || !!source
  const filters = <div className="storyboard-cross-filters">
      <Input allowClear aria-label={uiText("搜索跨场对象")} placeholder={uiText("搜索跨场对象")} value={search}
        onChange={event => setSearch(event.target.value)} />
      <Select aria-label={uiText("全部类型")} value={kind} onChange={setKind}
        options={Object.entries({ '': '全部类型', ...objectKinds }).map(([value, label]) => ({ value, label: uiText(label) }))} />
      <Select aria-label={uiText("所属场次")} value={scene} onChange={setScene}
        options={[{ value: '', label: uiText("全部场次") }, ...draft.scenes.map(row => ({ value: row.id, label: row.title }))]} />
      <Select aria-label={uiText("处理状态")} value={status} onChange={setStatus}
        options={['', '已采用', '待采用', '待核对'].map(value => ({ value, label: uiText(value || "全部状态") }))} />
      <Button disabled={!filtering && !pendingOnly} onClick={() => clear()}>{uiText("清除筛选")}</Button>
    </div>
  const tabs = <Radio.Group value={pendingOnly} onChange={event => setPendingOnly(event.target.value)}>
        <Radio.Button value={false}>{uiText("全部 {{length}}", { length: total })}</Radio.Button>
        <Radio.Button value={true}>{uiText("待核对 {{count}}", { count: pendingCount })}</Radio.Button>
      </Radio.Group>
  type Group = typeof allGroups[number]
  const moveButton = (item: CrossSceneItem, group: Group) => {
    if (mobile || blocked || item.read_only) return null
    return <CandidateMove item={item} group={group} groups={allGroups} icon={kindIcons[group.kind]}
      name={name} scenes={draft.scenes} disabled={saving || awaitingTakeover || !!failedStage || review?.revision !== draft.revision ||
        !!source || !!splitting}
      separate={group.confirmed ? group.members.length > 1 ? () => void adjust([item], undefined, group) : undefined
        : () => void stage([item], () => candidates.save([[item, { story_id: id(item) }]]), () => setComparison({}))}
      locate={clear} move={target => {
        const next = story(target.members[0])
        const follow = () => {
          setComparison({})
          if (detail) {
            if (single && (id(detail) === id(item) || target === current)) setDetail(single)
            if (id(detail) === id(item)) {
              const key = 'story:' + item.candidate.kind + ':' + next
              setExpanded(open => open.includes(key) ? open : [...open, key])
            }
          } else if (group === current) {
            const remaining = group.members.find(row => id(row) !== id(item))
            setMember(id(remaining ?? item))
          }
        }
        if (inUse(item) || id(item) in stories || target.members.some(row => id(row) in stories)) {
          setStories(values => {
            const updated = { ...values }
            if (next === item.story_id) delete updated[id(item)]
            else updated[id(item)] = next
            return updated
          })
          follow()
        } else {
          const moved = target.confirmed ? [item] : [item, target.members[0]]
          void stage(moved, () => candidates.save(moved.map(row => [row, { story_id: next }])), follow)
        }
      }} />
  }
  const nameInput = naming && (
        <Input autoFocus aria-label={uiText("故事身份名称")} value={naming.value} maxLength={255} disabled={disabled}
          onChange={event => setNaming({ ...naming, value: event.target.value })}
          onBlur={() => void rename(naming.value)} onPressEnter={event => event.currentTarget.blur()}
          onKeyDown={event => {
            if (event.key === 'Escape') {
              event.stopPropagation()
              setNaming(undefined)
            }
          }} />
  )
  const singleActions = single && current && <>
    {!inUse(single) && <Checkbox disabled={disabled || single.read_only} aria-label={uiText("选择{{name}}", { name: name(single) })}
      checked={chosen.includes(single)} onChange={event => setAdoption([single], event.target.checked)} />}
    {adjustment && <Button disabled={saving} onClick={() => resetMembership()}>{uiText("取消调整")}</Button>}
    {naming?.id === (identity ?? story(single)) ? nameInput : !blocked && !single.read_only && <StoryboardMenu menu={{ items: [
      { key: 'rename', label: uiText("修改故事身份名称"), onClick: () => setNaming({ id: identity ?? story(single), value: current.name }) },
      canAdjust && destinations.length ? { key: 'merge', label: uiText("合并到其他对象"), onClick: () => setMerge({ source: current.key }) } : null,
      { key: 'discard', label: uiText(inUse(single) ? "移除对象" : "放弃候选"), danger: true,
        disabled: moving(single), onClick: () => void discard(single) },
      !current.confirmed && current.pending && eligible(single)
        ? { key: 'separate', label: uiText("作为独立对象"), onClick: () => assign([single]) } : null,
    ] }}>
      <Button type="text" disabled={disabled} aria-label={uiText("分组操作")} icon={<MoreOutlined />} />
    </StoryboardMenu>}
  </>
  const navigation = <nav ref={list} tabIndex={-1} onScroll={event => rememberTop(':list', event.currentTarget.scrollTop)}
      className="storyboard-groups" aria-label={uiText("对象分组")}>
        {groups.map(group => {
          const Icon = kindIcons[group.kind]
          const only = group.members.length === 1 ? group.members[0] : undefined
          const compact = only && !parents.has(group.key) && group.name === only.candidate.name
          const open = expanded.includes(group.key)
          const rows = group === current ? checked : group.members.filter(eligible)
          const actions = group.confirmed ? [
            { key: 'rename', label: uiText("修改故事身份名称") },
            ...(allGroups.some(other => other !== group && other.confirmed && other.kind === group.kind)
              ? [{ key: 'merge', label: uiText("合并到其他对象") }] : []),
            ...(group.members.length > 2 ? [{ key: 'split', label: uiText("选择拆分成员") }] : []),
          ] : group.pending && rows.length ? [{ key: 'separate', label: uiText("分别保留") }] : []
          const sceneNumber = (item: CrossSceneItem) => draft.scenes.findIndex(scene => scene.id === item.scene_id) + 1
          const image = compact && photo(only)
          return <div key={group.key} className="storyboard-object-group" data-active={group === current}>
          {!mobile && !compact && <Button type="text" className="storyboard-group-toggle"
            aria-expanded={open} aria-label={uiText(open ? "收起成员" : "展开成员")}
            icon={<RightOutlined aria-hidden rotate={open ? 90 : 0} />}
            onClick={() => setExpanded(open ? expanded.filter(key => key !== group.key) : [...expanded, group.key])} />}
          {image && <button className="storyboard-single-image" type="button"
            aria-label={uiText("预览{{name}}", { name: name(only) })}
            onClick={event => openPreview(group.members, only, event.currentTarget)}>
            <img src={buildFileDownloadUrl(image.main_image_file_id!)} alt={image.name} width={36} height={36}
              onError={() => setFailed(current => [...current, image.main_image_file_id!])} />
          </button>}
          <Button type="text" aria-current={group === current}
            disabled={saving} onClick={() => {
              setSwitching(false)
              if (only) {
                if (!compact && !open) setExpanded([...expanded, group.key])
                return openDetail(only)
              }
              if (detail) return switchMember(() => closeDetail(group === current ? undefined : id(group.members[0])))
              setSplitting(undefined)
              setLink(undefined)
              setComparison({})
              setMember(id(group.members[0]))
            }}>
            {image ? <span /> : <Icon aria-hidden />}
            <span>
              <strong title={group.name}>{group.name}</strong>
              <small>{uiText(objectKinds[group.kind])} · {compact && !group.first
                ? uiText("第 {{index}} 场", { index: sceneNumber(only) })
                : uiText("{{count}} 场", { count: group.count })}
                {!!group.first && <> · {uiText("首见第 {{index}} 场", { index: group.first })}</>}
              </small>
            </span>
            <span>
              {group.members.some(text.problem) && <small>{uiText("待修正")}</small>}
              {group.members.some(row => modified.includes(row) || failedStage?.keys.includes(id(row))) && <small>● {uiText("未保存修改")}</small>}
              {group === outside && <small>{uiText("筛选外")}</small>}
              {group.pending && <small className="storyboard-group-pending">{uiText("待核对")}</small>}
            </span>
          </Button>
          {group.members.length > 1 && !!actions.length && !blocked && <StoryboardMenu menu={{
            items: actions,
            onClick: ({ key }) => switchMember(() => {
              const first = group.members[0]
              closeDetail(id(first))
              setMember(id(first))
              setSwitching(false)
              setLink(undefined)
              setSplitting(key === 'split' ? [] : undefined)
              if (key === 'merge') setMerge({ source: group.key })
              if (key === 'rename') setNaming({ id: story(first)!, value: group.name })
              if (key === 'separate') void decide(false, rows)
            }),
          }}>
            <Button type="text" className="storyboard-move-trigger" disabled={disabled}
              aria-label={group.name + ' · ' + uiText("分组操作")} icon={<MoreOutlined aria-hidden />} />
          </StoryboardMenu>}
          {compact && moveButton(only, group)}
          {!mobile && open && !compact && group.members.map(item => {
            const reference = resource(asset(item))
            const file = reference?.main_image_file_id
            const broken = imageConflict(item) || !!file && failed.includes(file)
            const index = draft.scenes.findIndex(scene => scene.id === item.scene_id) + 1
            return <div className="storyboard-group-child" key={id(item)}>
              {file && !broken ? <button type="button" aria-label={uiText("预览{{name}}", { name: name(item) })}
                onClick={event => openPreview(group.members, item, event.currentTarget)}>
                <img src={buildFileDownloadUrl(file)} alt={reference.name} width={32} height={32}
                  onError={() => setFailed(current => [...current, file])} />
              </button> : file && !imageConflict(item) ?
                <button type="button" aria-label={uiText("重试图片")} onClick={() => retryImage(file)}>↻</button>
                : <span title={uiText(broken ? "参考图已变化" : "暂无参考图")}>{broken ? '!' : <Icon />}</span>}
              <Button type="text" disabled={saving} title={title(item)} aria-label={uiText("定位{{name}}", { name: name(item) })}
                aria-pressed={detail && id(detail) === id(item)} onClick={() => openDetail(item)}>
                <span>
                  <strong>{item.candidate.name}</strong>
                  <small>{uiText("第 {{index}} 场", { index })} · {uiText(item.read_only ? "重提中 · 只读" : !group.confirmed && group.pending ? "待核对" : state(item))}
                    {previous(item) && ' · ' + uiText("有更新")}
                    {modified.includes(item) && <span title={uiText("未保存修改")} aria-label={uiText("未保存修改")}> ●</span>}
                    {text.problem(item) && ' · ' + uiText("待修正")}</small>
                </span>
              </Button>
              {moveButton(item, group)}
            </div>
          })}
          </div>
        })}
      </nav>
  return <>
    {mobile && <div style={{ display: 'contents' }} onKeyDown={event => {
      if (event.key === 'Escape' && !event.defaultPrevented) {
        event.stopPropagation()
        setSwitching(false)
      }
    }}>
      <Modal open={switching} title={uiText("切换对象")} footer={null} className="storyboard-object-picker"
        onCancel={() => setSwitching(false)} afterClose={() => switchButton.current?.focus()}>
        {filters}
        {tabs}
        {navigation}
        {!groups.length && <Empty description={uiText("没有匹配的对象")} />}
      </Modal>
    </div>}
    {gallery}
    {actions && createPortal(<>
      {(!!text.invalid.length || invalidName || incomplete) && !browsing && <Button onClick={() => openDetail(invalidName ?? incomplete ?? text.invalid[0].row)}>{uiText("定位")}</Button>}
      {multiple && !browsing && <StoryboardMenu menu={{ items: [
        { key: 'all', label: uiText("全选可采用对象"), disabled: !ready.length, onClick: () => setAdoption(ready, true) },
        { key: 'none', label: uiText("取消全部选择"), disabled: !additions.length, onClick: () => setAdoption(additions, false) },
        { key: 'view', label: uiText("查看已选"), disabled: !additions.length, onClick: () => {
          if (hidden.length === additions.length) clear(id(additions[0]))
          if (detail) closeDetail(id(additions[0]))
          setSelectedOnly(true)
        } },
      ] }}>
        <Button disabled={disabled || selecting}>
          {uiText("已选 {{count}}", { count: additions.length })}<DownOutlined aria-hidden />
        </Button>
      </StoryboardMenu>}
      <Space.Compact>
        <Button type="primary" disabled={disabled || selecting || !!duplicate || submission.some(unresolved) || (!submission.length && !adjustment)}
          onClick={() => void save(submission, !adoptedChanges && allSafe)}>{label}</Button>
        {adoptedChanges && !!additions.length && <StoryboardMenu menu={{ items: [
          { key: 'save', label: uiText("仅保存修改"), onClick: () => void save(edits, false) },
        ] }}>
          <Button type="primary" aria-label={uiText("保存选项")} icon={<DownOutlined />}
            disabled={disabled || selecting || edits.some(unresolved)} />
        </StoryboardMenu>}
      </Space.Compact>
    </>, actions)}
    {merge && current?.key === merge.source && <Modal open title={uiText("合并到其他对象")}
      styles={{ body: { maxHeight: '60dvh', overflowY: 'auto' } }}
      okText={uiText("确认合并")} cancelText={uiText("取消合并")} confirmLoading={saving}
      okButtonProps={{ disabled: disabled || !destination || !!conflict || !!unavailable }}
      onCancel={() => { if (!saving) setMerge(undefined) }}
      onOk={() => destination && void adjust(groupMembers, destination)}>
      <Space direction="vertical" style={{ width: '100%' }}>
        {compareGroup(current)}
        <Select showSearch optionFilterProp="label" style={{ width: '100%' }}
          aria-label={uiText("选择保留身份")} placeholder={uiText("选择保留身份")} disabled={saving}
          options={destinations.map(group => ({ value: group.key,
            label: [group.name, uiText(objectKinds[group.kind]), title(group.members[0])].join(' · ') }))}
          value={merge.target} onChange={target => setMerge({ ...merge, target })} />
        {destination && compareGroup(destination)}
        {destination && conflict && <Alert type="warning"
          message={uiText(current.kind !== destination.kind ? "不同类型的对象不能合并" : "同一场次不能重复采用同一故事身份")}
          action={<Button onClick={() => { setMerge(undefined); clear(id(conflict)) }}>
            {uiText("定位{{name}}", { name: name(conflict) })}
          </Button>} />}
        {unavailable && <Alert type="warning" message={uiText("请先核对{{name}}", { name: name(unavailable) })} />}
      </Space>
    </Modal>}
    {batch && <Modal open styles={{ body: { maxHeight: '60dvh', overflowY: 'auto' } }}
      title={uiText(repairing ? "核对主图" : clearing ? "批量清除参考" : batch.mode === 'reuse' ? "应用到其他场次" : "批量配置参考")}
      okText={repairing ? uiText("更新本组参考图") : uiText(clearing ? "清除 {{count}} 场参考" : "应用到 {{count}} 场", { count: targetsForReference.length })}
      okButtonProps={{ danger: clearing, disabled: unavailableDraft || !targetsForReference.length, loading: saving && { delay: 200 } }}
      onCancel={() => { if (!saving) setBatch(undefined) }}
      onOk={applyBatch}>
      <Space direction="vertical" style={{ width: '100%' }}>
        {batch.notice && <Alert type="warning" message={batch.notice} />}
        {repairing && <>
          <strong>{reference?.name}</strong>
          <Image.PreviewGroup>
            <Space wrap align="start">
              {[...new Set(applicable.map(expectedImage))].map(file => file && <div key={file}>
                <div>{uiText("原参考图")}</div>
                <Image width={140} height={140} style={{ objectFit: 'contain' }} alt={uiText("原参考图")}
                  src={buildFileDownloadUrl(file)} />
              </div>)}
              <div>
                <div>{uiText("当前主图")}</div>
                <Image width={140} height={140} style={{ objectFit: 'contain' }} alt={uiText("当前主图")}
                  src={buildFileDownloadUrl(reference?.main_image_file_id)} />
              </div>
            </Space>
          </Image.PreviewGroup>
        </>}
        {batch.mode === 'reuse' && <strong>{reference?.name}</strong>}
        {batch.mode === 'choose' && <Select aria-label={uiText("项目参考")} placeholder={uiText("项目参考")} style={{ width: '100%' }}
          disabled={saving} value={batch.reference} onChange={value => setBatch({ ...batch, reference: value })}
          options={batch.options.filter(row => row.main_image_file_id)
            .map(row => ({ value: row.id, label: row.name }))} />}
        {!repairing && <Radio.Group disabled={saving} value={batch.scope}
          onChange={event => setBatch({ ...batch, scope: event.target.value })}>
          {!clearing && !!empty.length && empty.length < applicable.length && <Radio value="empty">{uiText("仅未配置参考的场次")}</Radio>}
          <Radio value="all">{uiText("全部场次")}</Radio>
          <Radio value="custom">{uiText("指定场次")}</Radio>
        </Radio.Group>}
        {batch.scope === 'custom' && <Checkbox.Group disabled={saving} value={batch.checked}
          options={applicable.map(row => ({ label: title(row), value: id(row) }))}
          onChange={checked => setBatch({ ...batch, checked })} />}
        {clearing || repairing ? targetsForReference.map(row => <div key={id(row)}>{sceneHeading(row)}</div>) : <>
          <span>{uiText("新增 {{added}} · 替换 {{replaced}} · 暂不可处理 {{blocked}} · 无需修改 {{same}}", {
            added, same: unchanged.length, replaced: targetsForReference.length - added, blocked: groupMembers.filter(unavailableReason).length,
          })}</span>
          <details><summary>{uiText("场次明细")}</summary>
            {groupMembers.filter(row => targetsForReference.some(target => id(target) === id(row)) || unchanged.some(item => id(item) === id(row)) || unavailableReason(row)).map(row =>
              <div key={id(row)}><span>{title(row)}</span> · {unavailableReason(row) ??
                uiText(unchanged.includes(row) ? "无需修改" : asset(row) ? "替换" : "新增")}</div>)}
          </details>
        </>}
        {error && <Alert type="error" message={error} />}
      </Space>
    </Modal>}
    {(!detail || single) && <>{!mobile && filters}
    <div className="storyboard-cross-stats">
      <span role="status">{uiText("已采用 {{used}} · 未采用 {{count}}", { used: adopted, count: items.length - adopted })}</span>
      {mobile ? <Button ref={switchButton} className="storyboard-switch" aria-label={uiText("切换对象")}
        icon={<DownOutlined />} aria-expanded={switching} onClick={() => setSwitching(true)}>
        <span>{current?.name || uiText("切换对象")}</span>
      </Button> : tabs}
      {nextPending && !splitting && !source &&
        <Button disabled={disabled} onClick={() => {
          locateMember(nextPending.members[0], true)
          requestAnimationFrame(() => document.querySelector('.storyboard-groups [aria-current=true]')
            ?.scrollIntoView({ block: 'nearest' }))
        }}>{uiText("下一个待核对")}</Button>}
      {pendingOnly && !pendingCount && review && <>
        <span role="status">{uiText("没有待核对的对象")}</span>
        <Button onClick={() => clear()}>{uiText("恢复全部")}</Button>
      </>}
      {selectedOnly && <Tag closable onClose={() => setSelectedOnly(false)}>{uiText("查看已选")}</Tag>}
      {!single && !blocked && !comparing && !source && !splitting && !!groupReady.length &&
        <Button disabled={disabled || groupReady.every(row => additions.includes(row))}
          onClick={() => setAdoption(groupReady, true)}>{uiText("全选本组")}</Button>}
      {!!hidden.length && <Button type="link" onClick={() => clear(id(hidden[0]))}>
        {uiText("筛选外 {{count}}", { count: hidden.length })}
      </Button>}
      <Space size={8} wrap={mobile}>
        {common && !blocked && !source && !comparing &&
          <StoryboardMenu menu={{ items: [
            { key: 'link', label: uiText("关联为同一身份"), disabled: sameScene,
              onClick: () => assign(chosen, story(chosen[0])) },
            { key: 'separate', label: uiText("各自新建身份"),
              onClick: () => assign(chosen) },
          ] }}>
            <Button disabled={blocked || saving}>{uiText("身份操作")}</Button>
          </StoryboardMenu>}
      </Space>
    </div>
    </>}
    <div className="storyboard-progress">
      {!mobile && navigation}
    <WorkspaceScrollPanel ref={panel} onScroll={event => rememberTop(':panel', event.currentTarget.scrollTop)}
      className="storyboard-cross-scene">
    {error && <Alert type="error" message={error} action={<Button onClick={() => retry(value => value + 1)}>{uiText("刷新")}</Button>} />}
    {detail ? <StoryboardObjectDetail key={id(detail) + ':' + detail.adopted + ':' + imageConflict(detail)} groupHeading={{ name: current?.name ?? detail.candidate.name,
        scene: sceneHeading(detail), single: !!single, actions: singleActions,
        references: current?.confirmed ? groupReferences.map(resource => ({ resource,
          scenes: members.filter(row => validReference(row)?.id === resource.id).map(sceneHeading) })) : [],
        attach: reference => attach([detail], reference) }} target={{ item: { ...detail.candidate, asset_id: asset(detail),
      image_file_id: expectedImage(detail), story_id: detail.story_id }, saved: detail.adopted,
        review: detail.adopted ? undefined : detail, trigger: null }}
      projectId={projectId} chapterId={chapterId} draft={draft} scene={draft.scenes.find(row => row.id === detail.scene_id)!}
      updateEditor={previous(detail) ? {
        value: formal[id(detail)], change: value => setFormal(current => ({ ...current, [id(detail)]: value })),
      } : undefined}
      candidateText={detail.adopted ? {
        initial: formal[id(detail)], busy: false,
        change: value => setFormal(current => {
          const next = { ...current }
          if (value.name.trim() === detail.candidate.name && value.description.trim() === detail.candidate.description) delete next[id(detail)]
          else next[id(detail)] = value
          return next
        }),
      } : previous(detail) ? undefined : text.editor(detail)}
      busy={saving || blocked} setBusy={setSaving} onDirty={setDetailDirty} retain={browsing ? retain : undefined}
      locateConflict={row => leave(() => closeDetail(row.id))} back={() => closeDetail()}
      onSaved={data => {
        onUpdate(data)
        closeDetail()
      }} /> : <>
    {replaced && <Alert type="warning" closable message={uiText("已显示最新提取结果，请核对未保存输入。")} />}
    {!review && !error && <Spin />}
    {review && !items.length && <Empty description={uiText("当前草稿暂无对象，请先提取或添加对象")} />}
    {duplicate && <Alert type="warning" message={uiText("本场的{{name}}已采用该身份", { name: name(duplicate) })}
      action={<Button onClick={() => clear(id(duplicate))}>
        {uiText("定位{{name}}", { name: name(duplicate) })}
      </Button>} />}
    {link && source && <section className="storyboard-link-picker" aria-label={uiText("关联已有对象")}>
      <strong>{name(source)}</strong>
      <Input autoFocus allowClear aria-label={uiText("搜索身份或本场称呼")} placeholder={uiText("搜索身份或本场称呼")}
        value={link.search} onChange={event => setLink({ source, search: event.target.value })} />
      <Radio.Group value={link.target} disabled={saving}
        onChange={event => setLink({ ...link, target: event.target.value })}>
        {targets.map(group => {
          const first = group.members[0]
          const index = draft.scenes.findIndex(scene => scene.id === first.scene_id) + 1
          return <Radio key={group.key} value={first.story_id || id(first)}>
            <strong>{group.name} · {uiText("首见第 {{index}} 场", { index })} · {uiText("{{count}} 场", { count: group.count })}</strong>
            <div className="storyboard-link-description">
              {first.candidate.description || first.candidate.excerpt || uiText("暂无描述")}
            </div>
            {group.members.map(row => {
              const reference = photo(row)
              return reference && <Space key={id(row)}>
                <Image preview={false} width={40} height={40} alt={reference.name} style={{ objectFit: 'contain' }}
                  src={buildFileDownloadUrl(reference.main_image_file_id!)} />
                <span>{uiText("第 {{index}} 场 · {{title}}", {
                  index: draft.scenes.findIndex(scene => scene.id === row.scene_id) + 1, title: title(row),
                })} · {reference.name}</span>
              </Space>
            })}
          </Radio>
        })}
      </Radio.Group>
      {collisions.map(row => <Alert key={id(row)} type="warning"
        message={uiText("本场已有{{name}}，不能重复关联", { name: name(row) })}
        action={<Button onClick={() => clear(id(row))}>{uiText("定位{{name}}", { name: name(row) })}</Button>} />)}
      {!matching.length && <Empty description={uiText("没有匹配的对象")} />}
      <Space wrap>
        <Button disabled={saving} onClick={() => setLink(undefined)}>{uiText("取消关联")}</Button>
        <Button disabled={disabled} onClick={() => void associate(id(source))}>{uiText("作为独立对象")}</Button>
        <Button disabled={disabled || !link.target} onClick={() => link.target && void associate(link.target)}>{uiText("加入已有对象")}</Button>
      </Space>
    </section>}
    {current && <div className="storyboard-summary-heading">
    {!identity ? <strong title={current.name}>{current.name}</strong> : <Space wrap>
      {naming?.id === identity ? <>
        {nameInput}
        <span onMouseDown={event => event.preventDefault()}>
          <StoryboardMenu menu={{ items: [...new Set(current.members.map(row => row.candidate.name))]
            .map(label => ({ key: label, label, onClick: () => void rename(label) })) }}>
            <Button disabled={disabled}>{uiText("选用本场称呼")}</Button>
          </StoryboardMenu>
        </span>
      </> : <>
        <strong title={current.name}>{current.name}</strong>
        {!browsing && <Button type="text" icon={<EditOutlined />} disabled={disabled} aria-label={uiText("修改故事身份名称")}
          onClick={() => setNaming({ id: identity, value: current.name })} />}
      </>}
      {canAdjust && !splitting && !!destinations.length && <Button disabled={disabled}
        onClick={() => setMerge({ source: current.key })}>{uiText("合并到其他对象")}</Button>}
      {canSplit && !splitting && groupMembers.length > 2 &&
        <Button disabled={disabled} onClick={() => setSplitting([])}>{uiText("选择拆分成员")}</Button>}
      {canSplit && splitting && <>
        <Button disabled={disabled || splitting.length < 2 || splitting.length === groupMembers.length}
          onClick={() => void adjust(groupMembers.filter(row => splitting.includes(id(row))))}>{uiText("拆分为新组")}</Button>
        <Button onClick={() => setSplitting(undefined)}>{uiText("取消拆分")}</Button>
      </>}
      {adjustment && <Button disabled={saving} onClick={resetMembership}>{uiText("取消调整")}</Button>}
    </Space>}
    {identity && !blocked && !source && !splitting && groupMembers.length > 1 &&
      (groupReferences.length ? <StoryboardMenu menu={{ items: [
        { key: 'choose', label: uiText("选用项目参考"), onClick: () => openBatch() },
        { key: 'reuse', label: uiText("复用本组参考"),
          children: groupReferences.map(asset => ({ key: asset.id, label: asset.name, onClick: () => openBatch(asset) })) },
        { key: 'clear', danger: true, label: uiText("清除参考"), onClick: () => {
          setError('')
          setBatch({ ...batchScope(), mode: 'clear', scope: 'custom', checked: [] })
        } },
      ] }}>{configureReferences}</StoryboardMenu> : configureReferences)}
    {comparing && <Space size={8} wrap>
      <span>{uiText("已选 {{count}} 个对象", { count: checked.length })}</span>
      {members.some(repeated) && <span>{uiText("同一场次只能选择一个对象")}</span>}
      <Button disabled={disabled || !checked.length}
        onClick={() => void decide(false)}>{uiText("分别保留")}</Button>
      <Button disabled={disabled || repeatedScene || checked.length < 2}
        onClick={() => void decide(true)}>{uiText("确认为同一对象")}</Button>
    </Space>}
    <StoryboardReferenceSummary
      members={members} photo={photo} heading={sceneHeading} locate={locateMember} preview={openPreview} />
    </div>}
    {!!items.length && !pendingOnly && !groups.length && <Empty description={uiText("没有匹配的对象")} />}
    <div className="storyboard-member-grid" role="region" aria-label={uiText("场次成员")}>
    {members.map(item => {
      const value = id(item)
      const old = previous(item)
      const reference = validReference(item)
      const changed = imageConflict(item)
      const projectAsset = resource(asset(item))
      const { candidate } = item
      const Icon = kindIcons[candidate.kind]
      const sameName = !current?.confirmed && repeated(item)
      const selectedHere = chosen.includes(item)
      const toggle = (checked: boolean) => setAdoption([item], checked)
      const readOnly = unavailableDraft || item.read_only
      const locked = readOnly || !!failedStage
      const description = candidate.description || (candidate.excerpt
        ? uiText("原文摘录") + ' · ' + candidate.excerpt : uiText("暂无描述"))
      const heading = sceneHeading(item)
      return <article key={value} onFocusCapture={() => setMember(value)} id={'cross-object-' + value} tabIndex={-1} aria-label={name(item)}>
        <header>
          {canSplit && splitting ? <Checkbox disabled={locked}
            aria-label={uiText("拆分{{name}}", { name: name(item) })} checked={splitting.includes(value)}
            onChange={event => setSplitting(event.target.checked ? [...splitting, value] : splitting.filter(key => key !== value))} />
            : comparing ? <Checkbox disabled={locked || !eligible(item)}
            aria-label={uiText("比对{{name}}", { name: name(item) })} checked={checked.includes(item)}
            onChange={event => setComparison({ ...comparison, [comparisonKey(item)]: event.target.checked })} />
            : !inUse(item) && <Checkbox id={'identity-' + value} disabled={locked} aria-label={uiText("选择{{name}}", { name: name(item) })}
            checked={selectedHere} onChange={event => toggle(event.target.checked)} />}
          <h3 title={heading}>{heading}</h3>
          {filtering && matches.has(item) && <Tag color="processing">{uiText("匹配筛选")}</Tag>}
          <Tag color={inUse(item) ? 'success' : undefined}>{uiText(inUse(item) ? "已采用" : "待采用")}</Tag>
          {old && <Tag color="warning">{uiText("有更新")}</Tag>}
          {!current?.confirmed && !blocked && eligible(item) &&
            <Button type="text" icon={<LinkOutlined />} aria-label={uiText("关联已有对象")} title={uiText("关联已有对象")}
              disabled={disabled} onClick={() => setLink({ source: item, search: '' })} />}
          {!blocked && <StoryboardMenu menu={{ items: [
            canSplit && !splitting ? { key: 'move', label: uiText("移出此组"), disabled: locked,
              onClick: () => void adjust([item]) } : null,
            item.adopted ? { key: 'identity', label: uiText(selectedHere ? "退出身份操作" : "加入身份操作"),
              onClick: () => toggle(!selectedHere) } : null,
            { key: 'discard', label: uiText(inUse(item) ? "移除对象" : "放弃候选"), danger: true,
              disabled: disabled || !!splitting || moving(item),
              onClick: () => void discard(item) },
          ] }}>
            <Button id={item.adopted ? 'identity-' + value : undefined} type="text" icon={<MoreOutlined />} disabled={disabled || item.read_only}
              aria-label={uiText("{{name}}的更多操作", { name: name(item) })} />
          </StoryboardMenu>}
        </header>
        <div className="storyboard-member-body">
          {reference && failed.includes(reference.main_image_file_id!) ?
            <span className="storyboard-member-placeholder" title={uiText("图片加载失败")}>
              <Button onClick={() => retryImage(reference.main_image_file_id!)}>{uiText("重试图片")}</Button>
            </span> : reference ? <button type="button" className="storyboard-gallery-trigger"
            onClick={event => openPreview(members, item, event.currentTarget)}>
            <img width={100} height={100} alt={reference.name} src={buildFileDownloadUrl(reference.main_image_file_id!)}
              onError={() => setFailed(current => [...current, reference.main_image_file_id!])} />
          </button> : illustrated ?
            <span className="storyboard-member-placeholder" aria-label={uiText("暂无参考图")}><Icon /></span> : <Icon />}
          <button type="button" className="storyboard-member-open" onClick={() => openDetail(item)}>
            <strong title={candidate.name}>{candidate.name}</strong>
            <span title={description}>{description}</span>
          </button>
        </div>
        <div className="storyboard-member-info">
          {candidate.span && candidate.excerpt && <Popover trigger="click" content={<MemberSource draft={draft} item={item} />}>
            <Button type="link">{uiText("查看原文")}</Button>
          </Popover>}
          <Button type="link" disabled={saving && staging !== 'pending'} onClick={() => leave(() => onScene(item.scene_id, value))}>{uiText("前往本场")}</Button>
          {old && changed && <Tag color="warning">{uiText(!projectAsset ? "项目资源已删除" :
            !projectAsset.main_image_file_id ? "主图已移除" : "参考图已变化")}</Tag>}
          {item.read_only ? <Tag>{uiText("重提中 · 只读")}</Tag>
            : old ? <Button disabled={disabled || comparing}
            onClick={() => openDetail(item)}>{uiText("核对更新")}</Button> : sameName && !changed ? <Tag color="warning">{uiText("本场同名")}</Tag>
            : changed && projectAsset?.main_image_file_id && available.includes(item) ?
              <Button type="link" disabled={locked} onClick={() => {
                setError('')
                setBatch({ ...batchScope(), mode: 'repair', reference: projectAsset.id, scope: 'all', checked: [] })
              }}>{uiText("核对主图")}</Button>
            : unresolved(item) ? <Tag color="warning">{uiText(!changed ? item.reason! : !projectAsset
              ? "项目资源已删除" : !projectAsset.main_image_file_id ? "主图已移除" : "参考图已变化")}</Tag>
            : edits.includes(item) ? <span title={uiText("已采用对象有未提交修改，不能暂存。")}>{uiText("已采用对象有未提交修改，不能暂存。")}</span>
            : item.adopted && selectedHere ? <Tag>{uiText("已选中")}</Tag>
              : <span title={reference?.name}>{reference?.name ?? uiText("纯文字")}</span>}
        </div>
        {!blocked ? <footer>
          {comparing || adjusted.includes(item) || (item.story_id && !items.some(row => id(row) === item.story_id && story(row) === id(row)))
            ? <span>{current?.name}</span>
            : <Select disabled={locked || (!item.adopted && !selectedHere)} aria-label={uiText("{{name}}的故事身份", { name: name(item) })} placeholder={uiText("请选择故事身份")}
            value={unresolved(item) && item.reason_code !== 'image_changed' ? undefined : story(item)}
            options={[{ label: uiText("独立身份"), value }, ...items.filter(row => (row.adopted || chosen.includes(row) || id(row) === story(item)) && row.scene_id !== item.scene_id &&
              row.candidate.kind === item.candidate.kind && story(row) === id(row)).map(row => ({ label: name(row), value: id(row) }))]}
            onChange={next => assign([item], next)} />}
          {changed && <Button disabled={locked}
            onClick={() => void attach([item])}>{uiText("仅用文字")}</Button>}
          <ObjectResourceControls compact groupReferences={groupReferences} projectId={projectId} item={candidate} assets={review?.assets}
            assetId={asset(item)} expired={changed}
            disabled={readOnly || (!!failedStage && failedStage.referenceMember !== value)}
            reloadAssets={reloadAssets} onChoose={(_, reference) => attach([item], reference)} />
        </footer> : <footer>{items.find(row => id(row) === story(item))?.candidate.name ?? uiText("独立身份")}</footer>}
      </article>
    })}
    </div>
    </>}
    </WorkspaceScrollPanel>
    </div>
  </>
}
