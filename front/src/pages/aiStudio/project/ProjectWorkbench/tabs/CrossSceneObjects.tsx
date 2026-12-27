import { useStoryboardToolsBlocked } from '../../../directing/StoryboardToolAdmission'
import { DuplicateReview } from './DuplicateReview'
import { OrganizationSummary } from './OrganizationReport'
import { useStoryboardObjectDeletion } from '../../../directing/useStoryboardObjectDeletion'
import { useObjectSummary } from './objectSummary'
import { identitySuggestions, objectGroups, storyGroupKey, updateSource, useCrossSceneNavigation } from './useCrossSceneNavigation'
import { StoryboardReferenceSummary, useReferencePreview } from './StoryboardReferenceSummary'
import { AppstoreOutlined, ArrowRightOutlined, DownOutlined, EditOutlined, EnvironmentOutlined, InboxOutlined, MoreOutlined, RightOutlined, UserOutlined } from '@ant-design/icons'
import { CandidateMove } from './CandidateMove'
import { useCandidateText } from './useCandidateText'
import { updateFields, updateIncomplete, formalAppearanceScenes, StoryboardObjectDetail, type MemberText, type AppearanceChange } from './StoryboardObjectDetail'
import { sourceSlice } from '../../../directing/sourceSelection'
import { createPortal } from 'react-dom'
import { confirmCandidates, confirmationRange, type ConfirmationScope, useCandidateEdits } from '../../../directing/useCandidateEdits'
import { StoryboardMenu } from '../../../directing/StoryboardSecondary'
import { Alert, Badge, Grid, Modal, Radio, Input, Popover, Button, Checkbox, Empty, Image, Select, Space, Spin, Tag, Tooltip } from 'antd'
import { ObjectResourceControls, objectKinds, ScopeReview } from '../../../directing/StoryboardObjectCards'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { WorkspaceScrollPanel } from '../../../../../components/layout/PageLayout'
import { apiErrorMessage } from '../../../../../services/apiErrorMessage'
import { ApiError, StudioChaptersService, type AssetSummary, type CrossSceneAdoption, type CrossSceneItem, type CrossSceneOverview, type DraftRead, type OrganizationEntry, type SharedAppearanceEdit } from '../../../../../services/generated'
import { useUiText } from '../../../../../uiText'
import { buildFileDownloadUrl } from '../../../assets/utils'
import { useWorkspaceDraft } from '../../../directing/WorkspaceDrafts'
import { storyboardImpact, useStoryboardImpact } from '../../../directing/useStoryboardImpact'
import { storyboardWriteRejected, xStoryboardWindow } from '../../../directing/storyboardWindow'

type Props = {
  blocked: boolean; browsing: boolean; retain: (input: string) => void
  projectId: string; chapterId: string; draft: DraftRead
  focusId?: string
  onReturn: () => void
  onAdd?: () => void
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
    {item.candidate.backfill_task_id && <strong>{uiText("分镜补漏")} · </strong>}
    {sourceSlice(draft.raw_text, { start: Math.max(scene.span.start, start - 80), end: start })}
    <mark>{excerpt}</mark>
    {sourceSlice(draft.raw_text, { start: end, end: Math.min(scene.span.end, end + 80) })}
  </div>
}

/** 入口按整份草稿计算，不能从当前场次或生成范围推断待确认组数。 */
export function CrossSceneIcon({ projectId, chapterId, draft }: Pick<Props, 'projectId' | 'chapterId' | 'draft'>) {
  const uiText = useUiText()
  const [items, setItems] = useState<CrossSceneItem[]>([])
  const tasks = JSON.stringify([draft.object_task_ids, draft.object_task_statuses, draft.organization_tasks])
  useEffect(() => {
    const request = StudioChaptersService.storyboardCrossSceneObjects({ projectId, chapterId, draftId: draft.id })
    void request.then(({ data }) => setItems(data?.items ?? []))
      .catch(() => { if (!request.isCancelled) setItems([]) })
    return () => request.cancel()
  }, [projectId, chapterId, draft.id, draft.revision, tasks])
  const count = objectGroups(items, draft).filter(group => group.pending).length
  return <Badge size="small" count={count} overflowCount={Infinity} title={uiText("待确认 {{count}}", { count })}>
    <AppstoreOutlined />
  </Badge>
}

/** 候选身份与参考自动暂存，已确认对象仅在影响成果或等待授权时集中核对。 */
export function CrossSceneObjects({ focusId, onReturn, onAdd, onScene, blocked, browsing, retain, projectId, chapterId, draft, actions, onUpdate }: Props) {
  const uiText = useUiText()
  const confirmImpact = useStoryboardImpact(draft)
  const [organize, setOrganize] = useState<{ request: string; baseline: string }>()
  const toolsBlocked = useStoryboardToolsBlocked()
  const [organizationScope, setScope] = useState<'all' | 'filtered' | 'custom'>('all')
  const [chosen, choose] = useState<string[]>([])
  const compactOrganization = !Grid.useBreakpoint().xl
  const [reviewPair, setReviewPair] = useState<OrganizationEntry>()
  const reportTrigger = useRef<HTMLButtonElement>(null)
  const [reportMember, setReportMember] = useState<string>()
  const [reportOpen, showReport] = useState(false)
  const [review, setReview] = useState<CrossSceneOverview>()
  const [awaitingTakeover, setAwaitingTakeover] = useState(false)
  const [confirmationScope, setConfirmationScope] = useState<ConfirmationScope>()
  const confirming = !!confirmationScope
  const [selected, select] = useState<string[]>([])
  const [shared, setShared] = useState<SharedAppearanceEdit[]>([])
  const sharedScenes = shared.flatMap(edit => formalAppearanceScenes(draft, edit.story_id, edit.appearance_id))
  const [formal, setFormal] = useState<Record<string, MemberText>>({})
  const [moves, setMoves] = useState<Record<string, AppearanceChange | undefined>>({})
  const [stories, setStories] = useState<Record<string, string>>({})
  // 保留用户选用时的主图，刷新项目资源后仍需按原图核对和提交。
  const [assets, setAssets] = useState<Record<string, AssetSummary | null>>({})


  const [merge, setMerge] = useState<{ source: string; target?: string; reuse?: Record<string, string> }>()
  const [names, setNames] = useState<Record<string, string>>({})
  const [splitting, setSplitting] = useState<string[]>()
  const [naming, setNaming] = useState<{ id: string; value: string }>()
  const [failed, setFailed] = useState<string[]>([])
  const [formalSave, setFormalSave] = useState<'saving' | 'failed'>()
  const [batch, setBatch] = useState<{
    members: CrossSceneItem[]; options: AssetSummary[]; notice?: string
    mode: 'choose' | 'reuse' | 'clear' | 'repair'; reference?: string; origin?: string; checked: string[]
    scope?: 'current' | 'empty' | 'all' | 'custom' | `look:${string}`
  }>()
  const summary = useObjectSummary(draft)
  const readingPositions = useRef(new Map<string, number>())
  const editing = useRef<{ item: CrossSceneItem; input: string }[]>([])
  const [replaced, setReplaced] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const candidates = useCandidateEdits(projectId, chapterId, draft)
  const text = useCandidateText(candidates.save, data => { onUpdate(data); setStaging('saved') }, blocked || saving || awaitingTakeover, setError)
  const discardText = text.discard
  const [refresh, retry] = useState(0)
  const draftId = draft.id
  const tasks = JSON.stringify([draft.object_task_ids, draft.object_task_statuses, draft.organization_tasks])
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
          discardText(keys)
          setFormal(keep)
          setAssets(keep)
          setStories(keep)
          setMoves(keep)

        }
        setReview(data)
        if (!browsing) setAwaitingTakeover(false)
      }
    }).catch(cause => { if (!request.isCancelled) setError(apiErrorMessage(cause)) })
    return () => request.cancel()
  }, [projectId, chapterId, draftId, draft.revision, tasks, refresh, browsing, retain, discardText])
  const reviewRevision = review?.revision
  useEffect(() => {
    // 整理可能在读取场次进度和打开全场概览之间完成，此时已无后台任务触发轮询。
    if (reviewRevision === undefined || reviewRevision <= draft.revision || saving || blocked) return
    const request = StudioChaptersService.storyboardDraft({ projectId, chapterId, draftId })
    void request.then(({ data }) => {
      if (!request.isCancelled && data && data.revision >= reviewRevision) onUpdate(data)
    }).catch(cause => { if (!request.isCancelled) setError(apiErrorMessage(cause)) })
    return () => request.cancel()
  }, [projectId, chapterId, draftId, reviewRevision, draft.revision, saving, blocked, onUpdate])
  const [detailDirty, setDetailDirty] = useState(false)
  const title = (item: CrossSceneItem) => draft.scenes.find(scene => scene.id === item.scene_id)?.title || ''
  const items = review?.items ?? []
  const changedBasis = items.filter(item => item.basis_changed)
  const organizeLabel = uiText(changedBasis.length ? "归属依据有变化" : "重新整理")
  const targets = items.filter(item => !item.read_only)
  const organizing = Object.values(draft.organization_tasks ?? {}).some(status => status !== 'cancelled')
  const baseline = JSON.stringify([review?.revision, targets.map(item => [item.candidate.id, item.task_id])])
  const openOrganization = () => {
    choose([])
    setScope('all')
    setOrganize({ request: crypto.randomUUID(), baseline })
  }
  const startOrganization = async () => {
    if (!organize || !review) return
    setSaving(true)
    try {
      const { data } = await StudioChaptersService.organizeStoryboardObjects({
        projectId, chapterId, draftId, xStoryboardWindow, requestBody: {
          revision: review.revision, request_id: organize.request, scope: organizationScope,
          visible: Object.fromEntries(targets.map(row => [id(row), row.task_id])),
          members: Object.fromEntries(participants.map(row => [id(row), row.task_id])),
        },
      })
      if (data) onUpdate(data)
      showReport(false)
      setError('')
    } catch (cause) { setError(apiErrorMessage(cause)) }
    finally { setOrganize(undefined); setSaving(false) }
  }
  const name = (item: CrossSceneItem) => title(item) + ' · ' + item.candidate.name
  const id = (item: CrossSceneItem) => item.candidate.id
  const story = (item: CrossSceneItem) => stories[id(item)] ?? item.story_id ?? id(item)
  const asset = (item: CrossSceneItem) => id(item) in assets ? assets[id(item)]?.id ?? null : item.asset_id
  const expectedImage = (item: CrossSceneItem) => id(item) in assets ? assets[id(item)]?.main_image_file_id : item.image_file_id
  const resource = (value?: string | null) => review?.assets.find(row => row.id === value)
  const comparisonKey = (row: CrossSceneItem) => row.task_id + ':' + id(row)
  const range = confirmationRange(items.filter(item => !item.match_ids?.length && !inUse(item) && !item.read_only && item.candidate.name.trim()), confirmationScope)
  const confirmable = range.valid
  const additions = confirmable.filter(item => selected.includes(id(item)))
  const reloadAssets = async () => {
    const { data } = await StudioChaptersService.storyboardCrossSceneObjects({ projectId, chapterId, draftId })
    return data?.assets ?? []
  }
  const [failedStage, setFailedStage] = useState<{ retry: () => Promise<boolean>; keys: string[]; referenceMember?: string }>()
  const [staging, setStaging] = useState<'pending' | 'saved'>()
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
  const pendingUpdate = (item: CrossSceneItem) => {
    const old = previous(item)
    const value = formal[id(item)]
    return !!old && (updateIncomplete(old, item.candidate, item.extracted_appearance_id, value) || !value.name.trim())
  }
  // 进度只按本轮更新的业务字段计数，不受分组、筛选或高亮片段数量影响。
  const updates = items.flatMap(item => {
    const old = previous(item)
    if (!old) return []
    const fields = updateFields(old, item.candidate, item.extracted_appearance_id)
    const value = formal[id(item)]
    const remaining = fields.filter(key => !value?.choices?.[key] || (key === 'name' && !value.name.trim()))
    return [{ item, fields, remaining }]
  })
  const totalFields = updates.reduce((sum, row) => sum + row.fields.length, 0)
  const remainingFields = updates.reduce((sum, row) => sum + row.remaining.length, 0)
  const imageState = (item: CrossSceneItem) => imageConflict(item) ? '参考失效' : asset(item) ? '已绑定' : '未绑定'
  const appearanceChoice = (row: CrossSceneItem) => moves[id(row)] ?? formal[id(row)]
  const appearance = (row: CrossSceneItem) => {
    const choice = appearanceChoice(row)
    if (moves[id(row)]?.appearance_name) return JSON.stringify([row.story_id || id(row), row.appearance_id, choice?.appearance_name])
    return choice?.appearance_name ? id(row) : choice?.appearance_id || row.appearance_id || 'default'
  }
  const appearanceName = (row: CrossSceneItem) => appearanceChoice(row)?.appearance_name ||
    draft.appearances?.[story(row)]?.[appearance(row)]?.name || undefined
  const {
    allGroups, groups, outside, current, groupMembers, pending, pendingTotal, matches, filtering,
    kind, setKind, search, setSearch, scene, setScene, status, setStatus, image, setImage, update, setUpdate,
    lostMember, returnToList, opened, setDetail, parents, selectedOnly, inspectSelection, returnToObjects, rememberBrowse, restoreBrowse, expanded, setExpanded, setMember, restoreMember, placeAfter,
    mobile, switching, setSwitching, switchButton, list, attachList, panel, rememberTop,
  } = useCrossSceneNavigation({ projectId, chapterId, draft, review, focusId, names, additions, stories, confirming, inUse, imageState, pendingUpdate, appearanceName })
  const single = groupMembers.length === 1 ? groupMembers[0] : undefined
  const detail = single ?? groupMembers.find(row => opened && id(row) === id(opened))
  const members = groupMembers
  const pendingMembers = members.filter(row => !inUse(row)).length

  const identity = current?.confirmed ? story(current.members[0]) : undefined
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
  const characterGroup = members[0]?.candidate.kind === 'character'
  const groupReferences = [...new Set(members.map(validReference).filter((row): row is AssetSummary => !!row))]
  const participants = targets.filter(row => organizationScope === 'filtered' ? filtering && matches.has(row) : organizationScope === 'all' || chosen.includes(id(row)))
  const shown = new Set(groups.flatMap(group => group.members.filter(row => matches.has(row))))
  const hidden = additions.filter(item => !shown.has(item))
  const focusTarget = useRef<string>()
  useLayoutEffect(() => {
    if (!focusTarget.current || saving) return
    document.getElementById('identity-' + focusTarget.current)?.focus()
    focusTarget.current = undefined
  })
  const resetFilters = () => {
    setKind('')
    setScene('')
    setStatus('')
    setImage('')
    setUpdate('')
  }
  const clear = (target?: string) => {
    if (selectedOnly && target) returnToObjects()
    setSearch('')
    resetFilters()
    if (target) {
      setMember(target)
      focusTarget.current = target
    }
  }
  type Group = typeof allGroups[number]
  const setAdoption = (rows: CrossSceneItem[], checked: boolean) => {
    if (disabled) return
    const keys = new Set(rows.map(id))
    select(current => checked ? [...new Set([...current, ...keys])] : current.filter(key => !keys.has(key)))
  }
  const exitConfirmation = () => {
    restoreBrowse()
    select([])
    setError('')
    setConfirmationScope(undefined)
  }
  useEffect(() => { if (browsing && confirming) exitConfirmation() })
  const ready = items.filter(item => !item.adopted && !item.read_only && !item.reason_code && item.story_id && !previous(item))
  const allSafe = ready.length === additions.length && ready.every(item => additions.includes(item) &&
    !stories[id(item)] && !(id(item) in assets))
  const adopted = items.filter(inUse).length
  const waiting = items.filter(item => item.match_ids?.length).length
  const matchOptions = items.filter(item => detail?.match_ids?.includes(id(item)))
  const multipleStories = new Set(matchOptions.map(story)).size > 1
  const [newLook, setNewLook] = useState({ key: '', value: '' })
  const newLabel = detail && newLook.key === id(detail) ? newLook.value : ''
  const duplicate = items.find(item => (inUse(item) || additions.includes(item)) && items.some(other => other !== item && other.scene_id === item.scene_id &&
    other.candidate.kind === item.candidate.kind && (inUse(other) || additions.includes(other)) && story(other) === story(item) && appearance(other) === appearance(item)))
  const unavailableReason = (row: CrossSceneItem) => {
    if (row.read_only) return uiText("重提中 · 只读")
    if (story(row) !== identity) return uiText("待核对")
    if (groupMembers.some(other => other !== row && row.scene_id === other.scene_id && appearance(row) === appearance(other))) return uiText("本场已有成员")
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
  const looks = new Map(groupMembers.map(row => [appearance(row), appearanceName(row) || uiText("默认形象")]))
  const targetLabel = (row: CrossSceneItem) => looks.size > 1 ? title(row) + ' · ' + looks.get(appearance(row)) : title(row)
  const openBatch = (preset?: AssetSummary, origin?: CrossSceneItem) => {
    setError('')
    setBatch({ ...batchScope(), mode: preset ? 'reuse' : 'choose', reference: preset?.id, checked: [],
      origin: origin && id(origin), scope: origin ? 'current' : looks.size === 1 ? 'all' : undefined })
  }
  const inScope = (row: CrossSceneItem) => {
    if (!batch) return false
    switch (batch.scope) {
      case 'all': return true
      case 'current': return id(row) === batch.origin
      case 'empty': return !asset(row)
      case 'custom': return batch.checked.includes(id(row))
      default: return batch.scope === 'look:' + appearance(row)
    }
  }
  const targetsForReference = applicable.filter(row => inScope(row) &&
    (clearing || reference?.main_image_file_id && (asset(row) !== reference.id || imageConflict(row))))
  const referenceImpact = batch && storyboardImpact(draft, targetsForReference.filter(inUse).map(row => row.scene_id))
  const added = targetsForReference.filter(row => !asset(row)).length
  const unchanged = reference ? available.filter(row => inScope(row) && validReference(row)?.id === reference.id) : []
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
        return !next || next.read_only || next.scene_id !== row.scene_id || next.story_id !== row.story_id || next.appearance_id !== row.appearance_id ||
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
    setMoves({})
    setStories({})
    setNames({})
    setAssets(values => Object.fromEntries(Object.entries(values).filter(([key]) =>
      items.some(row => id(row) === key && inUse(row)))))
  }
  const incomplete = items.find(item => formal[id(item)]?.name.trim() && pendingUpdate(item))
  const invalidName = items.find(item => formal[id(item)] && !formal[id(item)].name.trim())
  const modified = items.filter(item => id(item) in formal || adjusted.includes(item) ||
    id(item) in assets && (asset(item) !== (item.asset_id ?? null) || expectedImage(item) !== (item.image_file_id ?? undefined)))
  const retainedInput = (item: CrossSceneItem, fields?: MemberText) => {
    const original = item.story_id ?? id(item)
    const groupName = (key: string) => draft.story_names?.[key] || items.find(row => id(row) === key)?.candidate.name || item.candidate.name
    const source = groupName(original)
    const target = names[story(item)] || groupName(story(item))
    const choice = fields?.choices
    return { item, input: [
      title(item), fields?.name ?? item.candidate.name, fields?.description ?? item.candidate.description,
      original === story(item) && source === target ? source : source + ' → ' + target,
      resource(asset(item))?.name ?? uiText("纯文字"),
      choice?.name && uiText(choice.name === 'keep' ? "保留当前名称" : choice.name === 'new' ? "使用新名称" : "自定义名称"),
      choice?.appearance && uiText(choice.appearance === 'keep' ? "保留当前形象" : "使用新形象"),
      choice?.description && uiText(choice.description === 'keep' ? "保留当前描述" : choice.description === 'new' ? "使用新描述" : "自定义描述"),
    ].filter(Boolean).join(' · ') }
  }
  const inputs = modified.map(item => retainedInput(item, formal[id(item)]))
  for (const { row, text: value } of text.unsaved) inputs.push(retainedInput(row, value))
  useEffect(() => { editing.current = inputs }, [inputs])
  const unsavedName = naming && naming.value.trim() !== current?.name ? naming.value : undefined
  const retained = browsing && [...inputs.map(row => row.input), ...shared.map(row => row.description), unsavedName].filter(Boolean).join('\n')
  useEffect(() => {
    if (!browsing) return
    setAwaitingTakeover(true)
    setFormalSave(undefined)
    if (retained) {
      retain(retained)
      discardText()
      setFormal({})
      setShared([])
      setMoves({})
      setStories({})
      setNames({})
      setAssets({})
    }
    setNaming(undefined)
    setSplitting(undefined)
    setBatch(undefined)
    setFailedStage(undefined)
    setMerge(undefined)
  }, [browsing, retained, retain, failedStage, discardText])
  // 已确认对象按实际修改提交，勾选只决定新增采用的范围。
  const edits = modified.filter(row => inUse(row) && (!adjusted.includes(row) || id(row) in assets || id(row) in formal))
  const adoptedChanges = !!adjustment || edits.length > 0 || !!shared.length
  const submission = adoptedChanges ? edits : additions
  // 勾选不增加修订号。接管后先读回全场决定，再允许写入。
  const unavailableDraft = detailDirty || !!incomplete || !!invalidName || text.busy || !!text.failed || !!text.invalid.length || blocked || saving || awaitingTakeover || review?.revision !== draft.revision
  const disabled = unavailableDraft || !!failedStage
  const suggestions = detail && !(id(detail) in stories) ? identitySuggestions(draft, detail) : []
  const chooseIdentity = (row: CrossSceneItem, story_id: string, appearance_id?: string) =>
    stage([row], () => candidates.save([[row, { story_id, appearance_id }]]))
  const configureReferences = <Button aria-label={uiText("批量配置参考")} disabled={disabled} size="small" onClick={!groupReferences.length ? () => openBatch() : undefined}>
    {uiText(mobile ? "参考" : "批量配置参考")}{!!groupReferences.length && <DownOutlined aria-hidden />}
  </Button>
  const moving = (item: CrossSceneItem) => adjusted.some(row =>
    row === item || story(row) === story(item) || row.story_id === story(item))
  const confirmDeletion = useStoryboardObjectDeletion(projectId, chapterId, draft, onUpdate)
  const discard = async (item: CrossSceneItem) => {
    if (disabled || item.read_only || moving(item)) return
    const key = id(item)
    const submit = await confirmDeletion(item, modified.includes(item) || shared.some(edit => edit.member_id === key))
    if (!submit) return
    await deleteMembers([item], submit)
  }
  const deleteMembers = async (rows: CrossSceneItem[], submit: () => Promise<{ data?: DraftRead | null }>) => {
    const keys = new Set(rows.map(id))
    setSaving(true)
    setError('')
    try {
      const { data } = await submit()
      if (data) {
        const remaining = <T,>(values: Record<string, T>) => {
          const next = { ...values }
          for (const key of keys) delete next[key]
          return next
        }
        setFormal(remaining)
        setAssets(remaining)
        setShared(values => values.filter(edit => !keys.has(edit.member_id)))
        if (opened && keys.has(id(opened))) setDetail(undefined)
        onUpdate(data)
      }
    } catch (cause) { setError(apiErrorMessage(cause)) }
    finally { setSaving(false) }
  }
  type Confirmation = { key: string; groupKey: string; scope: string; state: 'pending' | 'saved' | 'failed'; error?: string }
  const [confirmations, setConfirmations] = useState<Confirmation[]>([])
  const sending = useRef(false)
  const readyRows = (group: Group) => group.members.filter(row => confirmable.includes(row) && !text.problem(row) && !(id(row) in stories))
  const scope = (group: Group) => JSON.stringify([group.key, group.members.map(row =>
    [row.scene_id, comparisonKey(row), row.candidate, row.appearance_id, row.asset_id, row.image_file_id]), readyRows(group).map(id)])
  const enqueue = (group: Group) => {
    const key = comparisonKey(group.members[0])
    setConfirmations(current => current.some(entry => entry.key === key && entry.state === 'pending') ? current :
      [...current.filter(entry => entry.key !== key && entry.groupKey !== group.key), { key, groupKey: group.key, scope: scope(group), state: 'pending' }])
  }
  const queued = confirmations.find(entry => entry.state === 'pending')
  // 每次等新的草稿和清单对齐后再取下一组，避免连续点击使用同一旧修订。
  const submitQueued = (queued: Confirmation) => {
    const finish = (error?: string) => {
      const result: Confirmation = { ...queued, state: error ? 'failed' : 'saved', error }
      setConfirmations(current => current.map(entry => entry === queued ? result : entry))
      if (!error) setTimeout(() => setConfirmations(current => current.filter(entry => entry !== result)), 1500)
    }
    const group = allGroups.find(item => comparisonKey(item.members[0]) === queued.key)
    if (!group || blocked || browsing || awaitingTakeover || !readyRows(group).length || scope(group) !== queued.scope) {
      finish(uiText("范围已变化"))
      return
    }
    sending.current = true
    setSaving(true)
    const rows = readyRows(group)
    const apply = (data: DraftRead) => {
      onUpdate(data)
      finish()
    }
    void Promise.resolve(confirmImpact(rows.map(row => row.scene_id))).then(async accepted => {
      if (!accepted) {
        setConfirmations(current => current.filter(entry => entry !== queued))
        return
      }
      const decisions = Object.fromEntries(rows.map(row => [id(row), {
        task_id: row.task_id, story_id: story(row), asset_id: row.asset_id, image_file_id: row.image_file_id,
      }]))
      const { data } = await StudioChaptersService.adoptCrossSceneObjects({
        projectId, chapterId, draftId, xStoryboardWindow,
        requestBody: { revision: draft.revision, expected_impact: draft.object_impact, decisions },
      })
      if (!data) throw new Error(uiText("草稿保存失败"))
      apply(data)
    }).catch(async cause => {
      if (!storyboardWriteRejected(cause) || cause.status === 409) {
        // 不重放旧分组。刷新后只允许用户针对眼前的完整范围重新确认。
        const latest = await StudioChaptersService.storyboardDraft({ projectId, chapterId, draftId }).catch(() => null)
        if (latest?.data) {
          if (latest.data.revision === draft.revision + 1 && rows.every(row =>
            latest.data?.contexts?.[row.scene_id]?.objects?.some(obj =>
              obj.id === id(row) && (obj.story_id || obj.id) === story(row)))) return apply(latest.data)
          if (latest.data.revision === draft.revision && !(cause instanceof ApiError && cause.status === 409))
            return finish(apiErrorMessage(cause))
          onUpdate(latest.data)
          retry(value => value + 1)
          finish(uiText("范围已变化"))
          return
        }
      }
      finish(apiErrorMessage(cause))
    }).finally(() => {
      sending.current = false
      setSaving(false)
    })
  }
  const submitRef = useRef(submitQueued)
  useLayoutEffect(() => { submitRef.current = submitQueued })
  useEffect(() => {
    if (!queued || sending.current || saving || review?.revision !== draft.revision || text.busy) return
    submitRef.current(queued)
  }, [queued, saving, review?.revision, draft.revision, text.busy])
  const label = adoptedChanges
    ? uiText(formalSave === 'saving' ? "保存中" : formalSave === 'failed' ? "重试保存" : "保存修改")
    : uiText("确认（{{count}}）", { count: additions.length })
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
  // 停输计时也属于正在进行的自动保存，离开时等待最新输入落盘。
  const autoSaving = adoptedChanges && !disabled && !browsing && !error && !duplicate &&
    !edits.some(row => unresolved(row) || (previous(row) && formal[id(row)])) &&
    !storyboardImpact(draft, [...sharedScenes, ...modified.filter(inUse).map(row => row.scene_id)]).requiresReview
  const leave = useWorkspaceDraft({
    name: uiText("全场对象管理"), busy: autoSaving || saving || !!queued || text.busy, dirty: !browsing && (!!text.failed || !!text.invalid.length || !!failedStage || !!modified.length || !!shared.length),
    saveBlockedReason: incomplete ? uiText("请逐项核对变化的字段") : invalidName || text.invalid.length ? uiText("请填写本场名称") : undefined,
    retry: text.failed ? text.retry : failedStage?.retry, waitOnExit: autoSaving || formalSave === 'saving' || !!queued || text.busy || staging === 'pending',
    feedback: text.failed ? uiText("暂存失败") + ' · ' + text.failed : text.invalid.length ? uiText("待修正") + ' · ' + text.invalid.length
      : failedStage ? uiText("暂存失败") : text.busy || staging === 'pending' ? uiText("正在暂存") : modified.length || shared.length ? uiText("未保存修改")
      : staging === 'saved' ? uiText("已暂存") : undefined,
    discard: () => { setFormalSave(undefined); text.discard(); setFormal({}); setShared([]); resetMembership(); setAssets({}); setFailedStage(undefined) },
    save: () => save(edits, false),
    exitLabels: text.failed || failedStage ? { title: uiText("暂存失败"), cancel: uiText("继续编辑"), confirm: uiText("放弃修改"),
      save: uiText("重试暂存"), description: uiText("放弃修改将丢弃未保存的输入，已暂存的候选不受影响。") }
      : { title: uiText("有未保存的修改"), cancel: uiText("继续编辑"), confirm: uiText("放弃修改"),
      save: uiText(formalSave === 'failed' ? "重试保存" : "保存修改"), description: uiText("保存已确认对象的修改后继续？其他候选保持原状。") },
  })
  const save = async (rows: CrossSceneItem[], safe: boolean) => {
    if (disabled || !review || (!rows.length && !adjustment && !shared.length)) return false
    const decisions: CrossSceneAdoption['decisions'] = Object.fromEntries(rows.map(item => {
      const reference = asset(item)
      const fields = formal[id(item)]
      // 同时提交文字和归属时，形象只由 group_changes 建立一次。
      const choice = moves[id(item)] ? undefined : fields
      return [id(item), { appearance_id: choice?.appearance_id, appearance_name: choice?.appearance_name,
        name: fields?.name, description: fields?.description, review_update: !!previous(item) && !!fields,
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
        return [id(row), { task_id: row.task_id, story_id: story(row), ...moves[id(row)], ...(dependent && {
          reference_changed: true, asset_id: asset(row), image_file_id: expectedImage(row),
        }) }]
      }))
      const group_names = Object.fromEntries(adjusted.map(story).filter(key => names[key]).map(key => [key, names[key]]))
      const changed = rows.filter(row => {
        const old = previous(row)
        const value = formal[id(row)]
        return !old || !value || value.name.trim() !== old.name || value.description.trim() !== old.description ||
          (value.appearance_id && value.appearance_id !== old.appearance_id) ||
          story(row) !== (old.story_id || old.id) || asset(row) !== old.asset_id || expectedImage(row) !== old.image_file_id
      })
      const affected = [...new Set([...changed, ...adjusted.filter(inUse)])]
      if (!await confirmImpact([...sharedScenes, ...affected.map(item => item.scene_id)], {
        details: affected.map(row => <p key={id(row)}>{uiText("成员")} · {title(row)} · {previous(row)?.name ?? row.candidate.name}</p>),
      })) return false
      if (adoptedChanges) setFormalSave('saving')
      const submit = () => StudioChaptersService.adoptCrossSceneObjects({
        projectId, chapterId, draftId, xStoryboardWindow, requestBody: { revision: review.revision, expected_impact: draft.object_impact, safe_only: safe, decisions, group_changes, group_names, shared_descriptions: shared },
      })
      const { data } = await submit().catch(async cause => {
        const rejected = storyboardWriteRejected(cause)
        if (rejected && cause.status !== 409) throw cause
        const { data: latest } = await StudioChaptersService.storyboardCrossSceneObjects({ projectId, chapterId, draftId })
        // 仅核实原提交，不把旧决定套到新的修订或提取批次。
        if (!rejected && latest?.revision === review.revision + 1) return submit()
        if (confirming && latest && latest.revision !== review.revision) {
          const { data } = await StudioChaptersService.storyboardDraft({ projectId, chapterId, draftId })
          if (data) onUpdate(data)
        }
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
        setFormalSave(undefined)
        // 取消勾选只缩小采用范围，其他对象的本地编辑仍受离开保护。
        const remaining = <T,>(values: Record<string, T>) =>
          Object.fromEntries(Object.entries(values).filter(([key]) => !decisions[key]))
        setFormal(remaining)
        setShared([])
        resetMembership()
        setAssets(remaining)
        select(current => current.filter(key => !decisions[key]))
        onUpdate(data)
      }
      return !!data
    } catch (cause) {
      if (adoptedChanges) setFormalSave('failed')
      setError(apiErrorMessage(cause))
      return false
    } finally {
      setSaving(false)
      setFormalSave(state => state === 'saving' ? undefined : state)
    }
  }
  // 轮询刷新回调时继续既有计时，保存时取最新的编辑内容。
  const savePending = useRef(() => save(edits, false))
  useLayoutEffect(() => { savePending.current = () => save(edits, false) })
  useEffect(() => {
    if (!adoptedChanges) setFormalSave(undefined)
    if (!autoSaving) return
    const timer = window.setTimeout(() => void savePending.current(), 800)
    return () => window.clearTimeout(timer)
  }, [formal, shared, assets, stories, moves, names, draft, review, autoSaving, adoptedChanges])
  const destinations = allGroups.filter(group => group.confirmed && group !== current)
  const destination = destinations.find(group => group.key === merge?.target)
  const combined = [...groupMembers, ...(destination?.members ?? [])]
  const matchingLooks = destination && current.kind === destination.kind
    ? [...new Map(groupMembers.map(row => [appearance(row), row])).entries()].flatMap(([key, row]) => {
      const label = appearanceName(row)
      if (!label) return []
      const options = [...new Set(destination.members.filter(item => appearanceName(item) === label).map(appearance))]
      return options.length ? [{ key, label, options }] : []
    }) : []
  const mergeChoice = (row: CrossSceneItem): AppearanceChange | undefined => {
    const reuse = merge?.reuse?.[appearance(row)]
    if (reuse) return { appearance_id: reuse }
    const label = appearanceName(row)
    return label ? { appearance_name: label } : undefined
  }
  const mergedAppearance = (row: CrossSceneItem) => {
    if (!groupMembers.includes(row)) return appearance(row)
    const choice = mergeChoice(row)
    return choice?.appearance_id || (choice?.appearance_name ? 'new:' + appearance(row) : 'default')
  }
  const conflict = destination && (current.kind !== destination.kind ? destination.members[0]
    : combined.find((item, i) => combined.slice(0, i).some(other =>
      item.scene_id === other.scene_id && mergedAppearance(item) === mergedAppearance(other))))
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
      setMoves(values => ({ ...values, ...Object.fromEntries(rows.map(row =>
        [id(row), target && row.story_id !== next ? mergeChoice(row) : undefined])) }))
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
        requestBody: { revision: draft.revision, decisions: {}, ...(change.target_id ? {
          group_changes: Object.fromEntries(rows.map(row => [id(row), {
            task_id: row.task_id, story_id: change.target_id!, ...mergeChoice(row),
          }])),
        } : { adjustment: change }) },
      }), locate)
    }
  }
  const cannotDelete = (group: Group) => disabled || confirming || !!queued || group.members.some(row =>
    row.read_only || moving(row) || ['queued', 'running'].includes(draft.object_task_statuses?.[row.scene_id] ?? ''))
  const deleteGroup = async (group: Group) => {
    if (cannotDelete(group)) return
    const rows = group.members
    const confirmed = rows.filter(inUse)
    const scenes = [...new Map(rows.map(row => [row.scene_id, title(row)])).values()]
    const details = <>
      <p>{uiText("共 {{total}} 个成员 · 已确认 {{used}} · 待确认 {{pending}}", {
        total: rows.length, used: confirmed.length, pending: rows.length - confirmed.length,
      })}</p>
      <p>{uiText("涉及场次")} · {scenes.join('、')}</p>
      <details>
        <summary>{uiText("成员明细")}</summary>
        <div style={{ maxHeight: '25dvh', overflowY: 'auto' }}>
          {rows.map(row => <div key={id(row)}>{name(row)} · {appearanceName(row) || uiText("默认形象")} ·
            {' '}{uiText(inUse(row) ? "已确认" : "待确认")}</div>)}
        </div>
      </details>
    </>
    if (!await confirmImpact(confirmed.map(row => row.scene_id), {
      loss: uiText("删除整组成员及其暂存和未保存修改，保留项目资源。"),
      title: uiText("删除分组") + ' · ' + group.name, okText: uiText("确认删除"), details,
    })) return
    const delete_group = { story_id: story(rows[0]), members: Object.fromEntries(rows.map(row => [id(row), row.task_id])) }
    await deleteMembers(rows, () => StudioChaptersService.adoptCrossSceneObjects({
      projectId, chapterId, draftId, xStoryboardWindow, requestBody: {
        revision: draft.revision, decisions: {}, delete_group, expected_impact: draft.object_impact ?? {},
      },
    }))
  }
  const dissolve = async (group: Group) => {
    if (disabled || group.members.some(row => row.read_only)) return
    if (!await confirmImpact([], {
      loss: uiText("将 {{count}} 个成员各自独立为新分组，保留形象、描述、参考图和确认状态。", { count: group.members.length }),
      title: uiText("解散分组") + ' · ' + group.name, okText: uiText("确认解散"),
    })) return
    const independent = group.members.map(row => ({ row, key: 'new:' + crypto.randomUUID() }))
    setNames(values => ({ ...values, ...Object.fromEntries(independent.map(({ row, key }) => [key, row.candidate.name])) }))
    setStories(values => ({ ...values, ...Object.fromEntries(independent.map(({ row, key }) => [id(row), key])) }))
    setMoves(values => ({ ...values, ...Object.fromEntries(independent.map(({ row }) => [id(row), undefined])) }))
    setMember(id(group.members[0]))
  }
  const canAdjust = !blocked && identity
  const canSplit = canAdjust && groupMembers.length > 1
  const compareGroup = (group: typeof current) => <section>
    <strong>{group.name} · {uiText(objectKinds[group.kind])} · {uiText("{{count}} 场", { count: group.count })}</strong>
    {group.members.map(row => <div key={id(row)}>{name(row)} · {uiText(inUse(row) ? "已确认" : "待确认")}</div>)}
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
  const nextUpdate = invalidName ?? incomplete ?? updates.find(row => row.remaining.length)?.item
  const locateUpdate = (item: CrossSceneItem) => {
    const field = updates.find(row => row.item === item)?.remaining[0]
    clear(id(item))
    openDetail(item)
    requestAnimationFrame(() => {
      const selector = item === invalidName ? '[data-update-field="name"] input:not([type=radio])'
        : '[data-update-field="' + field + '"] input[type=radio]'
      const input = panel.current?.querySelector<HTMLInputElement>(selector)
      input?.focus()
      input?.scrollIntoView({ block: 'center' })
    })
  }
  const closeDetail = (target?: string) => {
    if (!detail) return
    const key = target ?? id(detail)
    setDetailDirty(false)
    setDetail(undefined)
    setReportMember(undefined)
    restoreMember(key)
  }
  const locateMember = (item: CrossSceneItem) => {
    const key = id(item)
    const locate = () => {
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
  const openReviewGroup = (group: Group) => switchMember(() => {
    const first = group.members[0]
    const multiple = group.members.length > 1
    setDetailDirty(false)
    setMember(id(first))
    setDetail(multiple ? undefined : first)
    setSwitching(false)
    if (multiple) setExpanded(open => open.includes(group.key) ? open : [...open, group.key])
    requestAnimationFrame(() => {
      list.current?.querySelector('[aria-current=true]')?.scrollIntoView({ block: 'nearest' })
      if (panel.current) panel.current.scrollTop = 0
    })
  })
  const navigable = pending.filter(group => readyRows(group).some(row => matches.has(row)))
  const after = groups.indexOf(current) + 1
  const next = [...groups.slice(after), ...groups.slice(0, after)].find(group => group !== current && navigable.includes(group))
  const nextHint = !pendingTotal ? uiText("没有待确认分组") : !pending.length ? uiText("当前筛选没有待确认分组")
    : !navigable.length ? uiText("待确认成员暂不可操作") : !next ? uiText("没有其他可确认的分组")
    : uiText("跳转至下一个待确认分组")
  const nextButton = <Tooltip title={nextHint}>
    <Button disabled={!next || !!splitting || saving} aria-description={nextHint}
      onClick={() => next && openReviewGroup(next)}>{uiText("下一组")}<ArrowRightOutlined aria-hidden /></Button>
  </Tooltip>
  const selecting = !!batch || !!splitting
  const changeFilter = (set: (value: string) => void) => (value: string) => {
    if (single) setDetail(undefined)
    set(value)
  }
  const filterButton = useRef<HTMLButtonElement>(null)
  const [showFilters, setShowFilters] = useState(false)
  useEffect(() => setShowFilters(false), [mobile])
  const count = [kind, scene, status, image, update].filter(Boolean).length
  const filterLabel = count ? uiText("筛选（{{count}}）", { count }) : uiText("筛选")
  const selectors = <>
      <Select aria-label={uiText("全部类型")} value={kind} onChange={changeFilter(setKind)}
        options={Object.entries({ '': '全部类型', ...objectKinds }).map(([value, label]) => ({ value, label: uiText(label) }))} />
      <Select aria-label={uiText("所属场次")} value={scene} onChange={changeFilter(setScene)}
        options={[{ value: '', label: uiText("全部场次") }, ...draft.scenes.map(row => ({ value: row.id, label: row.title }))]} />
      <Select aria-label={uiText("确认状态")} value={status} onChange={changeFilter(setStatus)}
        options={['', '已确认', '待确认', '待匹配', '有归属建议'].map(value => ({ value, label: uiText(value || "确认状态") }))} />
      <Select aria-label={uiText("参考图片状态")} value={image} onChange={changeFilter(setImage)}
        options={['', '未绑定', '已绑定', '参考失效'].map(value => ({ value, label: uiText(value || "全部图片状态") }))} />
      <Select aria-label={uiText("更新状态")} value={update} onChange={changeFilter(setUpdate)}
        options={['', '有更新', '无更新'].map(value => ({ value, label: uiText(value || "更新状态") }))} />
  </>
  const filters = <div className="storyboard-cross-filters">
      <Input allowClear aria-label={uiText("搜索对象")} placeholder={uiText("搜索对象")} value={search}
        onChange={event => changeFilter(setSearch)(event.target.value)} />
      <Popover trigger="click" placement="bottomLeft" destroyOnHidden
        open={showFilters} onOpenChange={setShowFilters}
        content={<div role="group" aria-label={uiText("筛选")} className="storyboard-cross-options"
          onKeyDown={event => {
            if (event.key !== 'Escape' || event.defaultPrevented) return
            event.stopPropagation()
            setShowFilters(false)
            filterButton.current?.focus()
          }}>
          {selectors}
          <Button disabled={!count} onClick={resetFilters}>{uiText("重置筛选")}</Button>
        </div>}>
        <Button ref={filterButton} aria-label={filterLabel} aria-expanded={showFilters} aria-pressed={!!count}>
          {filterLabel}
        </Button>
      </Popover>
    </div>
  const moveButton = (item: CrossSceneItem, group: Group) => {
    if (blocked || item.read_only) return null
    return <CandidateMove item={item} group={group} groups={allGroups} icon={kindIcons[group.kind]}
      name={name} scenes={draft.scenes} disabled={saving || awaitingTakeover || !!failedStage || review?.revision !== draft.revision ||
        !!splitting}
      separate={group.members.length > 1 ? () => void adjust([item], undefined, group) : undefined}
      appearances={draft.appearances} appearanceName={appearanceName(item)} story={story}
      locate={clear} move={(target, choice) => {
        const next = story(target.members[0])
        const follow = () => {
          if (detail) {
            if (single && (id(detail) === id(item) || target === current)) setDetail(single)
            if (id(detail) === id(item)) {
              const key = storyGroupKey(item.candidate.kind, next)
              setExpanded(open => open.includes(key) ? open : [...open, key])
            }
          } else if (group === current) {
            const remaining = group.members.find(row => id(row) !== id(item))
            setMember(id(remaining ?? item))
          }
        }
        if (inUse(item) || id(item) in stories || target.members.some(row => id(row) in stories)) {
          setMoves(current => ({ ...current, [id(item)]: next === item.story_id ? undefined : choice }))
          if (!target.confirmed) setNames(values => ({ ...values, [next]: target.name }))
          setStories(values => {
            const updated = { ...values }
            if (!target.confirmed) updated[id(target.members[0])] = next
            if (next === item.story_id) delete updated[id(item)]
            else updated[id(item)] = next
            return updated
          })
          follow()
        } else {
          const moved = target.confirmed ? [item] : [item, target.members[0]]
          void stage(moved, () => candidates.save(moved.map(row => [row, { story_id: next, ...(row === item ? choice : {}) }])), follow)
        }
      }} />
  }
  const nameInput = naming && (
        <Input autoFocus aria-label={uiText("制作对象名称")} value={naming.value} maxLength={255} disabled={disabled}
          onChange={event => setNaming({ ...naming, value: event.target.value })}
          onBlur={() => void rename(naming.value)} onPressEnter={event => event.currentTarget.blur()}
          onKeyDown={event => {
            if (event.key === 'Escape') {
              event.stopPropagation()
              setNaming(undefined)
            }
          }} />
  )
  const complete = !!items.length && adopted === items.length
  const progress = !review ? uiText("加载中") : !items.length ? uiText("暂无对象")
    : uiText("已确认 {{used}}/{{total}}", { used: adopted, total: items.length - waiting }) + (waiting ? " · " + uiText("待匹配 {{count}}", { count: waiting }) : "")
  const matching = confirmable.filter(row => matches.has(row))
  const canStart = !disabled && !browsing && !batch && !splitting && !naming && !merge && !queued && !!confirmable.length
  const marked = matching.filter(row => additions.includes(row)).length
  const selectionStats = <>
    <Checkbox checked={!!marked && marked === matching.length} indeterminate={!!marked && marked < matching.length}
      disabled={disabled || !matching.length} onChange={event => setAdoption(matching, event.target.checked)}>
      {uiText(filtering ? "全选匹配项" : "全选")}
    </Checkbox>
    <span role="status">{uiText("已选 {{count}}", { count: additions.length })}</span>
    {(selectedOnly || !!hidden.length) && <Button type="link" onClick={() => switchMember(selectedOnly ? returnToObjects : inspectSelection)}>
      {selectedOnly ? uiText("返回全部对象") : uiText("筛选外 {{count}}", { count: hidden.length })}
    </Button>}
  </>
  const groupCount = filtering ? allGroups.filter(group => group.members.some(item => matches.has(item))).length : allGroups.length
  const totals = <div role="status" aria-label={uiText("对象与分组")} className="storyboard-cross-totals">
    {review && uiText(filtering ? "匹配 · 对象 {{objects}} · 分组 {{groups}}" : "对象 {{objects}} · 分组 {{groups}}", {
      objects: filtering ? matches.size + '/' + items.length : items.length,
      groups: filtering ? groupCount + '/' + allGroups.length : allGroups.length,
    })}
  </div>
  const pendingStats = <>
    <span className="storyboard-cross-count" data-pending={pending.length > 0}>
      {uiText("待确认 {{count}} 组", { count: filtering ? pending.length + '/' + pendingTotal : pendingTotal })}
    </span>
    {nextButton}
  </>
  const switcher = <Button ref={switchButton} className="storyboard-switch" aria-label={uiText("切换对象")}
        icon={<DownOutlined />} aria-expanded={switching} onClick={() => setSwitching(true)}
        onKeyDown={event => {
          if (switching && event.key === 'Escape') {
            event.stopPropagation()
            setSwitching(false)
          }
        }}>
        <span>{current?.name || uiText("切换对象")}</span>
      </Button>
  const confirmMember = async (row: CrossSceneItem) => {
    if (disabled || row.read_only || !await confirmImpact([row.scene_id])) return
    setSaving(true)
    setError('')
    try {
      const { data } = await confirmCandidates(projectId, chapterId, draft, [row], onUpdate)
      if (data) onUpdate(data)
    } catch (cause) { setError(apiErrorMessage(cause)) }
    finally { setSaving(false) }
  }
  const detailActions = detail && current && <>
    {inUse(detail) ? <Tag color="success">{uiText("已确认")}</Tag>
      : confirming ? <Checkbox checked={additions.includes(detail)} disabled={disabled || !confirmable.includes(detail)}
        aria-label={uiText("选择{{name}}", { name: name(detail) })} onChange={event => setAdoption([detail], event.target.checked)} />
      : <Button type="primary" disabled={disabled || detail.read_only || moving(detail) || !detail.candidate.name.trim()}
        title={detail.read_only ? uiText("正在重新提取，上一批候选暂时只读") : undefined}
        onClick={() => void confirmMember(detail)}>{uiText("确认对象")}</Button>}
    {adjustment && <Button disabled={saving} onClick={resetMembership}>{uiText("取消调整")}</Button>}
    {single && naming?.id === (identity ?? story(single)) ? nameInput : !confirming && !blocked && <StoryboardMenu menu={{ items: [
      { key: 'scene', label: uiText("前往本场"), disabled: saving && staging !== 'pending',
        onClick: () => leave(() => onScene(detail.scene_id, id(detail))) },
      !single && identity && !characterGroup && !detail.read_only ? { key: 'references', label: uiText("批量配置参考"), disabled,
        onClick: () => openBatch(undefined, detail) } : null,
      single && !detail.read_only ? { key: 'rename', label: uiText("修改制作对象名称"),
        onClick: () => setNaming({ id: identity ?? story(single), value: current.name }) } : null,
      single && canAdjust && destinations.length && !detail.read_only
        ? { key: 'merge', label: uiText("合并到其他对象"), onClick: () => setMerge({ source: current.key }) } : null,
      canSplit && !splitting ? { key: 'move', label: uiText("移出此组"), disabled: disabled || detail.read_only,
        onClick: () => void adjust([detail]) } : null,
      { key: 'discard', label: uiText("删除对象"), danger: true,
        disabled: disabled || detail.read_only || !!splitting || moving(detail), onClick: () => void discard(detail) },
    ] }}>
      <Button type="text" className="storyboard-identity-action" aria-label={single ? uiText("分组操作") : uiText("{{name}}的更多操作", { name: name(detail) })}
        icon={<MoreOutlined aria-hidden />} />
    </StoryboardMenu>}
  </>
  const groupActions = (group: Group, mergeable: boolean) => [
    { key: 'rename', label: uiText("修改制作对象名称") },
    ...(mergeable ? [{ key: 'merge', label: uiText("合并到其他对象") }] : []),
    ...(group.members.length > 2 ? [{ key: 'split', label: uiText("选择拆分成员") }] : []),
    ...(group.members.length > 1 ? [
      { key: 'dissolve', label: uiText("解散分组"), disabled: group.members.some(row => row.read_only) },
      { key: 'delete', label: uiText("删除分组"), danger: true, disabled: cannotDelete(group) },
    ] : []),
  ]
  const runGroupAction = (group: Group, key: string) => {
    setSplitting(key === 'split' ? [] : undefined)
    if (key === 'dissolve') void dissolve(group)
    if (key === 'delete') void deleteGroup(group)
    if (key === 'merge') setMerge({ source: group.key })
    if (key === 'rename') setNaming({ id: story(group.members[0]), value: group.name })
  }
  const groupSelection = (group: Group, rows: CrossSceneItem[]) => {
    const count = rows.filter(row => additions.includes(row)).length
    const hint = uiText("可确认 {{count}} 个", { count: rows.length }) + ' · ' +
      uiText("筛选外 {{count}} 个", { count: rows.filter(row => !matches.has(row)).length })
    return <Tooltip title={group.name + ' · ' + hint} trigger={['hover', 'focus']}>
      <Checkbox className="storyboard-group-check" aria-label={uiText("全选本组")} aria-description={hint}
        disabled={disabled} checked={count === rows.length} indeterminate={!!count && count < rows.length}
        onChange={event => setAdoption(rows, event.target.checked)} />
    </Tooltip>
  }
  const navigation = <nav ref={attachList} tabIndex={-1} onScroll={event => rememberTop(':list', event.currentTarget.scrollTop)}
      className="storyboard-groups" aria-label={uiText("对象分组")}>
        {groups.map(group => {
          const Icon = kindIcons[group.kind]
          const only = group.members.length === 1 ? group.members[0] : undefined
          const confirmedCount = group.members.filter(inUse).length
          const compact = only && !parents.has(group.key) && group.name === only.candidate.name
          const open = expanded.includes(group.key)
          const rows = readyRows(group)
          const actions = group.confirmed ? groupActions(group,
            allGroups.some(other => other !== group && other.confirmed && other.kind === group.kind)) : []
          const sceneNumber = (item: CrossSceneItem) => draft.scenes.findIndex(scene => scene.id === item.scene_id) + 1
          const image = compact && photo(only)
          const summary = <>{uiText(objectKinds[group.kind])} · {compact && !group.first
            ? uiText("第 {{index}} 场", { index: sceneNumber(only) })
            : uiText("{{count}} 场", { count: group.count })}
            {' · '}<span>{only?.match_ids?.length ? uiText("待匹配") : uiText("已确认 {{used}}/{{total}}", { used: confirmedCount, total: group.members.length })}</span>
            {!!group.first && <> · {uiText("首见第 {{index}} 场", { index: group.first })}</>}
          </>
          const feedback = confirmations.find(entry => entry.state === 'failed'
            ? entry.groupKey === group.key : entry.key === comparisonKey(group.members[0]))
          const confirmationFailed = feedback?.state === 'failed'
          const actionLabel = uiText(confirmationFailed ? "重试确认" : only ? "确认" : confirmedCount ? "确认剩余" : "确认本组")
          const readOnly = group.members.filter(row => !inUse(row) && row.read_only).length
          const invalid = group.members.length - confirmedCount - readOnly - rows.length
          const hint = [
            uiText("可确认 {{count}} 个", { count: rows.length }),
            uiText("筛选外 {{count}} 个", { count: rows.filter(row => !matches.has(row)).length }),
            confirmedCount && uiText("已确认 {{count}} 个", { count: confirmedCount }),
            readOnly && uiText("重提中 {{count}} 个", { count: readOnly }),
            invalid && uiText("修改待处理 {{count}} 个", { count: invalid }),
          ].filter(Boolean).join(' · ')
          return <div key={id(group.members[0])} tabIndex={-1} className="storyboard-object-group" data-active={group === current}>
          {!compact && <Button type="text" className="storyboard-group-toggle"
            aria-expanded={open} aria-label={uiText(open ? "收起成员" : "展开成员")}
            icon={<RightOutlined aria-hidden rotate={open ? 90 : 0} />}
            onClick={() => setExpanded(open ? expanded.filter(key => key !== group.key) : [...expanded, group.key])} />}
          {image && <button className="storyboard-single-image" type="button"
            aria-label={uiText("预览{{name}}", { name: name(only) })}
            onClick={event => openPreview(group.members, only, event.currentTarget)}>
            <img src={buildFileDownloadUrl(image.main_image_file_id!)} alt={image.name} width={36} height={36}
              onError={() => setFailed(current => [...current, image.main_image_file_id!])} />
          </button>}
          <Tooltip trigger="focus" title={<>{group.name}<br />{summary}
            {!rows.length && confirmedCount !== group.members.length && <> · {hint}</>}</>} placement="topLeft">
          <Button type="text" aria-current={group === current} data-overview={!detail || !!compact}
            disabled={saving} onClick={() => {
              setSwitching(false)
              if (only) {
                if (!compact && !open) setExpanded([...expanded, group.key])
                return openDetail(only)
              }
              if (detail) return switchMember(() => closeDetail(group === current ? undefined : id(group.members[0])))
              setSplitting(undefined)
              setMember(id(group.members[0]))
            }}>
            {image ? <span /> : <Icon aria-hidden />}
            <span>
              <strong>{group.name}</strong>
              <small>{summary}</small>
            </span>
            <span>
              {group.members.some(text.problem) && <small>{uiText("待修正")}</small>}
              {group.members.some(row => modified.includes(row) || failedStage?.keys.includes(id(row))) && <small>● {uiText("未保存修改")}</small>}
              {group === outside && <small>{uiText("筛选外")}</small>}
              {confirming && rows.length ? <small className="storyboard-group-pending">{uiText("已选 {{used}}/{{total}}", {
                used: rows.filter(row => additions.includes(row)).length, total: rows.length,
              })}</small> : feedback && !confirmationFailed ? <small role="status">{feedback.state === 'saved' ? '✓ ' + uiText("已确认") : uiText("正在确认")}</small>
                : <small className="storyboard-group-pending">{confirmationFailed ? feedback.error === uiText("范围已变化") ? feedback.error : uiText("确认失败")
                  : only?.match_ids?.length ? uiText("待匹配") : confirmedCount === group.members.length ? uiText("全部完成")
                  : rows.length ? uiText("待确认 {{count}} 个", { count: group.members.length - confirmedCount }) : readOnly ? uiText("重提中 · 只读") : uiText("待修正")}</small>}
            </span>
          </Button>
          </Tooltip>
          {confirming && !!rows.length && groupSelection(group, rows)}
          {!confirming && !blocked && !browsing && !batch && !!rows.length && (!feedback || confirmationFailed) && <Tooltip
            title={confirmationFailed ? feedback.error + ' · ' + hint : hint} trigger={['hover', 'focus']}>
            <Button type="link" size="small" className="storyboard-confirm-group" aria-label={actionLabel} aria-description={hint}
              disabled={!!failedStage || awaitingTakeover || (saving && !queued) || !!text.failed || !!text.invalid.length || !!splitting}
              onClick={event => {
                event.currentTarget.closest<HTMLElement>('.storyboard-object-group')?.focus({ preventScroll: true })
                enqueue(group)
              }}>
              {actionLabel}
              <small>{hint}</small>
            </Button>
          </Tooltip>}
          {!confirming && !mobile && group.members.length > 1 && !!actions.length && !blocked && <StoryboardMenu menu={{
            items: actions,
            onClick: ({ key }) => switchMember(() => {
              const first = group.members[0]
              closeDetail(id(first))
              setMember(id(first))
              setSwitching(false)
              runGroupAction(group, key)
            }),
          }}>
            <Button type="text" className="storyboard-move-trigger" disabled={disabled}
              aria-label={group.name + ' · ' + uiText("分组操作")} icon={<MoreOutlined aria-hidden />} />
          </StoryboardMenu>}
          {!confirming && !mobile && compact && moveButton(only, group)}
          {open && !compact && group.members.map(item => {
            const reference = resource(asset(item))
            const file = reference?.main_image_file_id
            const broken = imageConflict(item) || !!file && failed.includes(file)
            const index = draft.scenes.findIndex(scene => scene.id === item.scene_id) + 1
            const localText = text.unsaved.find(entry => comparisonKey(entry.row) === comparisonKey(item))
            const unsaved = modified.includes(item) || !!localText
            const states = [
              (localText?.failed || failedStage?.keys.includes(id(item))) && uiText("暂存失败"),
              (text.problem(item) || invalidName === item || incomplete === item) && uiText("待修正"),
              item.read_only && uiText("重提中"),
              imageConflict(item) && uiText("参考失效"),
              pendingUpdate(item) && uiText("有更新"),
              uiText(inUse(item) ? "已确认" : "待确认"),
            ].filter(Boolean)
            const number = uiText("第 {{index}} 场", { index })
            const look = appearanceName(item)
            const showLook = look && look !== item.candidate.name
            const status = <small>{number} · {states[states.length - 1]}
              {filtering && matches.has(item) && <span> · {uiText("匹配筛选")}</span>}
              {states.length > 1 && <> · {states[0]}</>}
              {unsaved && <span title={uiText("未保存修改")} aria-label={uiText("未保存修改")}> ●</span>}</small>
            return <div className="storyboard-group-child" key={id(item)}>
              {file && !broken ? <button type="button" aria-label={uiText("预览{{name}}", { name: name(item) })}
                onClick={event => openPreview(group.members, item, event.currentTarget)}>
                <img src={buildFileDownloadUrl(file)} alt={reference.name} width={32} height={32}
                  onError={() => setFailed(current => [...current, file])} />
              </button> : file && !imageConflict(item) ?
                <button type="button" aria-label={uiText("重试图片")} onClick={() => retryImage(file)}>↻</button>
                : <span title={uiText(broken ? "参考图已变化" : "暂无参考图")}>{broken ? '!' : <Icon />}</span>}
              <Tooltip placement="right" styles={{ root: { pointerEvents: 'none' } }} trigger={['hover', 'focus']}
                title={<>{item.candidate.name}{showLook && <> · {look}</>} · {title(item)}<br />
                {number} · {states.join(' · ')}{unsaved && ' · ' + uiText("未保存修改")}</>}>
                <Button type="text" disabled={saving} aria-label={uiText("定位{{name}}", { name: name(item) })}
                  aria-pressed={!!detail && id(detail) === id(item)} onClick={() => openDetail(item)}>
                  <span>
                    <strong>{item.candidate.name}{showLook && <span> · {look}</span>}</strong>
                    {status}
                  </span>
                </Button>
              </Tooltip>
              {confirming ? confirmable.includes(item) && <Checkbox aria-label={uiText("勾选{{name}}", { name: name(item) })}
                checked={additions.includes(item)} disabled={disabled} onChange={event => setAdoption([item], event.target.checked)} />
                : !mobile && moveButton(item, group)}
            </div>
          })}
          </div>
        })}
      </nav>
  return <>
    {mobile && <div style={{ display: 'contents' }} onKeyDownCapture={event => {
      if (switching && !showFilters && event.key === 'Escape' && !event.defaultPrevented && !event.nativeEvent.isComposing) {
        event.stopPropagation()
        setSwitching(false)
        // 展开动画被打断时也要回焦。
        requestAnimationFrame(() => switchButton.current?.focus({ preventScroll: true }))
      }
    }}>
      <Modal centered transitionName="" open={switching} title={uiText("切换对象")} footer={null} className="storyboard-object-picker"
        focusTriggerAfterClose={false} onCancel={() => setSwitching(false)} afterClose={() => switchButton.current?.focus()}>
        {filters}
        {totals}
        <span role="status">{progress}</span>
        {confirming && <div className="storyboard-cross-stats">{selectionStats}</div>}
        {navigation}
        {!groups.length && <Empty description={uiText("没有匹配的对象")} />}
      </Modal>
    </div>}
    {gallery}
    {reviewPair && review?.report && <DuplicateReview entry={reviewPair} reportId={review.report.id} items={items}
      draft={draft} close={() => setReviewPair(undefined)} disabled={disabled || browsing}
      save={async requestBody => {
        setSaving(true)
        try {
          const { data } = await StudioChaptersService.resolveStoryboardDuplicate({
            projectId, chapterId, draftId, xStoryboardWindow, requestBody,
          })
          if (data) onUpdate(data)
          setError('')
        } catch (cause) { showReport(false); setError(apiErrorMessage(cause)); retry(value => value + 1) }
        finally { setReviewPair(undefined); setSaving(false) }
      }} />}
    {organize && <Modal open title={uiText("重新整理")} okText={uiText("开始整理")} confirmLoading={saving}
      okButtonProps={{ disabled: toolsBlocked || disabled || organizing || !participants.length || organize.baseline !== baseline }}
      onCancel={() => setOrganize(undefined)} onOk={startOrganization}>
      {!!changedBasis.length && <div style={{ maxHeight: '20dvh', overflowY: 'auto' }}>
        <strong>{uiText("解释已更新，以下对象的归属与相关分镜需核对。可保留现状、手动调整或重新整理。")}</strong>
        {changedBasis.map(row => <div key={id(row)}>{title(row)} · {name(row)}</div>)}
      </div>}
      <Radio.Group value={organizationScope} onChange={event => { setScope(event.target.value); choose([]) }}>
        <Radio value="all" aria-label={uiText("全场对象")}>{uiText("全场对象")} · {targets.length}</Radio>
        <Radio value="filtered" disabled={!filtering}>{uiText("当前筛选")}</Radio>
        <Radio value="custom">{uiText("自选对象")}</Radio>
      </Radio.Group>
      {organizationScope === 'custom' && <div style={{ maxHeight: '45dvh', overflowY: 'auto' }}>
        {allGroups.map(group => <div key={group.key}>
          <strong>{group.name}</strong>
          {group.members.filter(item => !item.read_only).map(item => <div key={id(item)}>
            <Checkbox checked={chosen.includes(id(item))}
              onChange={event => choose(event.target.checked ? [...chosen, id(item)] : chosen.filter(key => key !== id(item)))}>
              {name(item)} · {title(item)}
            </Checkbox>
          </div>)}
        </div>)}
      </div>}
      <p>{uiText("参与对象")} · {participants.length}</p>
      {organize.baseline !== baseline && <p role="status">{uiText("对象范围已变化，请重新核对")}</p>}
      <p>{uiText("已确认对象和人工调整的归属保持不变。")}</p>
    </Modal>}
    {actions && createPortal(<>
      {detail && reportMember === id(detail) && !reportOpen && <Button disabled={detailDirty} onClick={() => showReport(true)}>
        {uiText("返回整理报告")}
      </Button>}
      {!!items.length && !confirming && !adoptedChanges && (compactOrganization ? <StoryboardMenu menu={{ items: [
        { key: 'run', label: organizeLabel, disabled: toolsBlocked || disabled || organizing || !targets.length,
          onClick: openOrganization },
        { key: 'report', label: uiText("最近整理报告"), disabled: detailDirty || !review?.report, onClick: () => showReport(true) },
      ] }}><Button ref={reportTrigger} aria-label={uiText("整理操作")} icon={<MoreOutlined />} /></StoryboardMenu> : <>
        <Button disabled={toolsBlocked || disabled || organizing || !targets.length} onClick={openOrganization}>{organizeLabel}</Button>
        {review?.report && <Button ref={reportTrigger} disabled={detailDirty} onClick={() => showReport(true)}>{uiText("最近整理报告")}</Button>}
      </>)}
      {lostMember && <Space size="small">
        <small role="status">{uiText("对象已不存在")}</small>
        <Button type="link" onClick={returnToList}>{uiText("返回对象列表")}</Button>
      </Space>}
      {(!!text.invalid.length || invalidName || incomplete) && !browsing && <Button aria-label={uiText("定位")} onClick={() => invalidName || incomplete ? locateUpdate((invalidName ?? incomplete)!) : openDetail(text.invalid[0].row)}>{uiText("定位")}</Button>}
      {adoptedChanges || confirming ? <>
          {!adoptedChanges && <Button aria-label={uiText("取消")} disabled={saving} onClick={exitConfirmation}>{uiText("取消")}</Button>}
          <Button type="primary" disabled={disabled || range.changed || selecting || !!duplicate || (adoptedChanges && submission.some(unresolved)) || (!submission.length && !adjustment && !shared.length)}
            onClick={async () => {
              if (await save(submission, !adoptedChanges && allSafe) && confirming && !adoptedChanges) exitConfirmation()
            }}>{label}</Button>
        </> : <div className="storyboard-confirm-progress">
          <Button type="primary" disabled={!canStart} onClick={() => {
            select(matching.map(id))
            rememberBrowse()
            setConfirmationScope(range.snapshot())
          }}>
            <span>{complete && '✓ '}{progress}</span>
            {canStart && <span>{uiText("批量确认（{{count}}）", { count: confirmable.length })}</span>}
          </Button>
          {canStart && <small>{progress}</small>}
        </div>}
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
          value={merge.target} onChange={target => setMerge({ source: merge.source, target })} />
        {destination && compareGroup(destination)}
        {destination && !!matchingLooks.length && <section aria-label={uiText("同名形象")}>
          <strong>{uiText("同名形象")}</strong>
          {matchingLooks.map(({ key, label, options }) => {
            const members = (rows: CrossSceneItem[], look: string) => rows.filter(row => appearance(row) === look).map(name).join('、')
            return <div key={key}>
              <p>{label} · {members(groupMembers, key)}</p>
              <Radio.Group value={merge.reuse?.[key] || ''} disabled={saving}
                onChange={event => setMerge({ ...merge, reuse: { ...merge.reuse, [key]: event.target.value } })}>
                <Space direction="vertical">
                  <Radio value="">{uiText("独立保留")}</Radio>
                  {options.map(value => <Radio key={value} value={value}>
                    {uiText("复用形象")} · {label} · {members(destination.members, value)}
                  </Radio>)}
                </Space>
              </Radio.Group>
            </div>
          })}
        </section>}
        {destination && conflict && <Alert type="warning"
          message={uiText(current.kind !== destination.kind ? "不同类型的对象不能合并" : "本场已有同一身份的相同形象，请选择其他形象")}
          action={<Button onClick={() => { setMerge(undefined); clear(id(conflict)) }}>
            {uiText("定位{{name}}", { name: name(conflict) })}
          </Button>} />}
        {unavailable && <Alert type="warning" message={uiText("请先核对{{name}}", { name: name(unavailable) })} />}
      </Space>
    </Modal>}
    {batch && <Modal open styles={{ body: { maxHeight: '60dvh', overflowY: 'auto' } }}
      title={uiText(repairing ? "核对主图" : clearing ? "批量清除参考" : batch.mode === 'reuse' ? "复用本组参考" : "批量配置参考")}
      okText={uiText(repairing ? "更新 {{count}} 个对象的参考图" : clearing ? "清除 {{count}} 个对象的参考" : "应用到 {{count}} 个对象", { count: targetsForReference.length })}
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
        <Radio.Group disabled={saving} value={batch.scope ?? null}
          onChange={event => setBatch({ ...batch, scope: event.target.value })}>
          {batch.origin && <Radio value="current">{uiText("当前对象")}</Radio>}
          {looks.size > 1 && [...looks].map(([key, label]) =>
            <Radio key={key} value={'look:' + key}>{uiText("相同形象")} · {label}</Radio>)}
          <Radio value="all">{uiText("全组")}</Radio>
          <Radio value="custom">{uiText("自选成员")}</Radio>
          {!repairing && !clearing && !!empty.length && empty.length < applicable.length &&
            <Radio value="empty">{uiText("仅未配置参考的对象")}</Radio>}
        </Radio.Group>
        {batch.scope === 'custom' && <Checkbox.Group disabled={saving} value={batch.checked}
          options={applicable.map(row => ({ label: targetLabel(row), value: id(row) }))}
          onChange={checked => setBatch({ ...batch, checked })} />}
        {referenceImpact?.requiresReview && <Alert type="warning" message={<>
          <div>{uiText("直接影响")} · {referenceImpact.direct.join('、') || uiText("无")}</div>
          {!!referenceImpact.dependent.length && <div>{uiText("依赖后场")} · {referenceImpact.dependent.join('、')}</div>}
          {!!referenceImpact.revoked.length && <div>{uiText("撤销等待授权")} · {referenceImpact.revoked.join('、')}</div>}
        </>} />}
        {clearing || repairing ? targetsForReference.map(row => <div key={id(row)}>{sceneHeading(row)} · {looks.get(appearance(row))}</div>) : <>
          <span>{uiText("新增 {{added}} · 替换 {{replaced}} · 暂不可处理 {{blocked}} · 无需修改 {{same}}", {
            added, same: unchanged.length, replaced: targetsForReference.length - added, blocked: groupMembers.filter(unavailableReason).length,
          })}</span>
          <details open={targetsForReference.length > added}><summary>{uiText("场次明细")}</summary>
            {groupMembers.filter(row => targetsForReference.some(target => id(target) === id(row)) || unchanged.some(item => id(item) === id(row)) || unavailableReason(row)).map(row =>
              <div key={id(row)}><span>{targetLabel(row)}</span> · {unavailableReason(row) ??
                uiText(unchanged.includes(row) ? "无需修改" : asset(row) ? "替换" : "新增")}</div>)}
          </details>
        </>}
        {error && <Alert type="error" message={error} />}
      </Space>
    </Modal>}
    <div className="storyboard-progress">
      {mobile ? <div className="storyboard-cross-stats">{switcher}{pendingStats}</div>
        : <aside className="storyboard-cross-sidebar">
          {filters}
          {totals}
          {navigation}
          <div className="storyboard-cross-stats">
            {confirming ? selectionStats : pendingStats}
          </div>
        </aside>}
    {reportOpen && review?.report && <OrganizationSummary resolve={setReviewPair} key={review.report.id} report={review.report} draft={draft} close={() => {
      showReport(false)
      requestAnimationFrame(() => reportTrigger.current?.focus({ preventScroll: true }))
    }}
      disabled={disabled || browsing || confirming || adoptedChanges}
      undo={review.undo ? async () => {
        const plan = review.undo!
        const reasons: Record<string, string> = { modified: uiText("后续已修改"), dependency: uiText("关联项冲突"),
          reference: uiText("参考图已失效"), source: uiText("删除或换批") }
        const summary = [uiText("可恢复 {{count}} 项，跳过 {{skipped}} 项", { count: plan.count, skipped: plan.skipped }),
          ...Object.entries(plan.reasons ?? {}).map(([code, count]) => reasons[code] + ' ' + count)].join(' · ')
        const details = <div className="app-workspace-scroll" style={{ maxHeight: '35vh', overflowWrap: 'anywhere' }}>
          {plan.items.map((item, index) => {
            const position = draft.scenes.findIndex(scene => scene.id === item.scene)
            const scene = position >= 0 && uiText("第 {{index}} 场 · {{title}}", {
              index: position + 1, title: draft.scenes[position].title,
            })
            return <div key={index}>{[item.reason ? uiText("跳过") : uiText("可恢复"), scene, item.name,
              item.reason && reasons[item.reason]].filter(Boolean).join(' · ')}</div>
          })}
        </div>
        if (!plan.count) { Modal.info({ zIndex: 2200, title: uiText("撤销上次整理"), content: <>{summary}{details}</> }); return }
        if (!await confirmImpact(plan.scenes, {
          loss: summary,
          title: uiText("撤销上次整理"), okText: uiText("确认撤销"), details,
        })) return
        setSaving(true)
        try {
          const { data } = await StudioChaptersService.undoStoryboardOrganization({
            projectId, chapterId, draftId, xStoryboardWindow,
            requestBody: { id: plan.id, revision: review.revision, expected_impact: draft.object_impact ?? {} },
          })
          if (data) onUpdate(data)
          setError('')
        } catch (cause) { showReport(false); setError(apiErrorMessage(cause)); retry(value => value + 1) }
        finally { setSaving(false) }
      } : undefined}
      apply={async (entries, separate) => {
        if (!separate && !await confirmImpact(entries.map(entry => entry.scene))) return
        setSaving(true)
        try {
          const { data } = await StudioChaptersService.adoptCrossSceneObjects({
            projectId, chapterId, draftId, xStoryboardWindow, requestBody: {
              keep_separate: separate, revision: review.revision, report_id: review.report?.id, expected_impact: draft.object_impact ?? {}, decisions: {},
              group_changes: Object.fromEntries(entries.map(entry => [entry.id,
                { task_id: entry.task, story_id: entry.target!, appearance_id: entry.look }])),
            },
          })
          if (data) onUpdate(data)
          setError('')
        } catch (cause) { showReport(false); setError(apiErrorMessage(cause)); retry(value => value + 1) }
        finally { setSaving(false) }
      }}
      inspect={key => {
        const row = items.find(item => id(item) === key)
        if (row) { setReportMember(id(row)); showReport(false); openDetail(row) }
      }} />}
    <WorkspaceScrollPanel style={reportOpen && review?.report ? { display: 'none' } : undefined} ref={panel} onScroll={event => rememberTop(':panel', event.currentTarget.scrollTop)}
      className="storyboard-cross-scene">
    {!!totalFields && !confirming && <Space wrap style={{ paddingInline: 12 }}>
      <span role="status">{uiText("核对字段 {{done}}/{{total}} · 更新对象 {{count}}", {
        done: totalFields - remainingFields, total: totalFields, count: updates.length,
      })}</span>
      {nextUpdate && <Button type="link" disabled={saving || detailDirty} style={{ whiteSpace: "normal", height: "auto", overflowWrap: "anywhere" }} onClick={() => locateUpdate(nextUpdate)}>
        {uiText(invalidName ? "请填写本场名称" : "待决定")} · {title(nextUpdate)} · {nextUpdate.candidate.name}
      </Button>}
    </Space>}
    {error && <Alert type="error" message={error} action={<Button onClick={() => retry(value => value + 1)}>{uiText("刷新")}</Button>} />}
    {range.changed && <ScopeReview disabled={disabled} accept={() => {
      select(additions.map(id))
      setConfirmationScope(range.snapshot())
    }} />}
    {detail && matchOptions.length ? <section role="group" aria-label={uiText("待匹配")}>
      <Space wrap>
        <Button onClick={() => closeDetail()}>{uiText("返回")}</Button>
        <strong>{detail.candidate.name} · {sceneHeading(detail)}</strong>
        <Tag>{uiText("待匹配")}</Tag>
      </Space>
      <p>{detail.candidate.excerpt}</p>
      <p>{detail.candidate.description}</p>
      <Space wrap>
        {matchOptions.map(row => <Button key={id(row)} disabled={disabled || confirming || detail.read_only || (!row.adopted && row.scene_id === detail.scene_id)}
          style={{ whiteSpace: 'normal', height: 'auto', textAlign: 'start' }}
          onClick={() => void chooseIdentity(detail, story(row), appearance(row))}>
          {multipleStories && row.candidate.excerpt && row.candidate.excerpt + ' · '}
          {appearanceName(row)} · {row.candidate.description}
        </Button>)}
      </Space>
      <div><Space wrap>
        {!multipleStories && <Input aria-label={uiText("形象名称")} value={newLabel} disabled={disabled || confirming || detail.read_only}
          onChange={event => setNewLook({ key: id(detail), value: event.target.value })} />}
        {!multipleStories && <Button disabled={disabled || confirming || detail.read_only || !newLabel.trim()}
          onClick={() => void stage([detail], () => candidates.save([[detail, {
            story_id: story(matchOptions[0]), appearance_name: newLabel.trim(),
          }]]))}>{uiText("新建形象")}</Button>}
        <Button danger disabled={disabled || confirming || detail.read_only} onClick={() => void discard(detail)}>
          {uiText("放弃匹配")}
        </Button>
      </Space></div>
    </section> : detail ? <StoryboardObjectDetail readingPositions={readingPositions.current} key={id(detail) + ':' + (detail.adopted ? 'saved' : detail.task_id) + ':' + imageConflict(detail) + ':' + awaitingTakeover} groupHeading={{ name: current?.name ?? detail.candidate.name,
        suggestions: !!suggestions.length && <section role="group" aria-label={uiText("归属建议")}>
          <Space wrap>
            <strong>{uiText("归属建议")}</strong>
            <Button size="small" disabled={disabled || confirming} onClick={() => void chooseIdentity(detail, id(detail))}>
              {uiText("保持独立")}
            </Button>
          </Space>
          {suggestions.map(({ key, story, appearance, scene, obj }) => <div key={key}>
            <Button type="link" disabled={disabled || confirming} style={{ whiteSpace: 'normal', height: 'auto', textAlign: 'start' }}
              onClick={() => void chooseIdentity(detail, story, appearance)}>
              {[scene.title, draft.story_names?.[story] || obj.name, draft.appearances?.[story]?.[appearance]?.name,
                obj.description].filter(Boolean).join(' · ')}
            </Button>
            <Button size="small" disabled={disabled} onClick={() => { clear(obj.id); setDetail(items.find(item => id(item) === obj.id)) }}>
              {uiText("查看依据")}
            </Button>
          </div>)}
        </section>,
        scene: sceneHeading(detail), single: !!single, actions: <>
          {!confirming && mobile && current && moveButton(detail, current)}
          {detailActions}
        </>,
        references: current?.confirmed && !characterGroup ? groupReferences.map(resource => ({ resource,
          scenes: members.filter(row => validReference(row)?.id === resource.id).map(sceneHeading) })) : [],
        attach: reference => attach([detail], reference) }} target={{ item: { ...detail.candidate, asset_id: asset(detail),
      image_file_id: expectedImage(detail), story_id: story(detail), appearance_id: detail.appearance_id }, saved: detail.adopted,
        review: detail.adopted ? undefined : detail, trigger: null }}
      projectId={projectId} chapterId={chapterId} draft={draft} scene={draft.scenes.find(row => row.id === detail.scene_id)!}
      shared={{ taskId: detail.task_id, edits: shared, change: setShared }} onStaged={onUpdate}
      updateEditor={previous(detail) ? {
        value: formal[id(detail)], change: value => setFormal(current => ({ ...current, [id(detail)]: value })),
      } : undefined}
      candidateText={detail.adopted ? {
        initial: moves[id(detail)] ? {
          name: formal[id(detail)]?.name ?? detail.candidate.name,
          description: formal[id(detail)]?.description ?? detail.candidate.description,
          ...moves[id(detail)],
        } : formal[id(detail)], busy: false,
        change: (value, choice) => {
          if (choice && moves[id(detail)]) {
            setMoves(current => ({ ...current, [id(detail)]: {
              appearance_id: choice.appearance_id ?? undefined, appearance_name: choice.appearance_name ?? undefined,
            } }))
            return
          }
          setFormal(current => {
            const next = { ...current }
            const fields = { ...current[id(detail)], ...value, appearance_id: choice ? choice.appearance_id ?? undefined : current[id(detail)]?.appearance_id,
              appearance_name: choice ? choice.appearance_name ?? undefined : current[id(detail)]?.appearance_name }
            if (value.name.trim() === detail.candidate.name && value.description.trim() === detail.candidate.description &&
              !fields.appearance_name && (!fields.appearance_id || fields.appearance_id === detail.appearance_id)) delete next[id(detail)]
            else next[id(detail)] = fields
            return next
          })
        },
      } : previous(detail) ? undefined : text.editor(detail)}
      refreshing={review?.revision !== draft.revision}
      busy={confirming || saving || blocked || awaitingTakeover} setBusy={setSaving} onDirty={setDetailDirty} retain={browsing ? retain : undefined}
      locateConflict={row => leave(() => closeDetail(row.id))} back={() => closeDetail()}
      onSaved={data => {
        onUpdate(data)
        closeDetail()
      }} /> : <>
    {replaced && <Alert type="warning" closable message={uiText("已显示最新提取结果，请核对未保存输入。")} />}
    {!review && !error && <Spin />}
    {review && !items.length && <Empty description={uiText("当前草稿暂无对象，请先提取或添加对象")}>
      <Space wrap>
        <Button onClick={onReturn}>{uiText("返回本场提取")}</Button>
        {onAdd && !browsing && <Button type="primary" disabled={disabled} onClick={onAdd}>{uiText("添加对象")}</Button>}
      </Space>
    </Empty>}
    {duplicate && <Alert type="warning" message={uiText("本场的{{name}}已使用该身份", { name: name(duplicate) })}
      action={<Button onClick={() => clear(id(duplicate))}>
        {uiText("定位{{name}}", { name: name(duplicate) })}
      </Button>} />}
    {current && <div className="storyboard-summary-heading">
    <div className="storyboard-group-summary">
      <strong title={current.name}>{current.name}</strong>
      <small>{uiText(objectKinds[current.kind])} · {uiText("{{count}} 场", { count: current.count })}
        {' · '}{uiText("{{count}} 种形象", { count: new Set(members.map(appearance)).size })}
        {pendingMembers > 0 && <> · <span>{uiText("{{count}} 个对象待确认", { count: pendingMembers })}</span></>}
      </small>
    </div>
    <StoryboardReferenceSummary
      members={members} photo={photo} heading={sceneHeading} locate={locateMember} preview={openPreview} />
    {!confirming && identity && !blocked && !splitting && !naming && <div className="storyboard-summary-compact">
      <StoryboardMenu menu={{
        items: [...groupActions(current, !!destinations.length),
          adjustment ? { key: 'cancel', label: uiText("取消调整") } : null],
        onClick: ({ key }) => key === 'cancel' ? resetMembership() : runGroupAction(current, key),
      }}>
        <Button disabled={disabled} aria-label={uiText("分组操作")} icon={<MoreOutlined aria-hidden />} />
      </StoryboardMenu>
    </div>}
    {!confirming && identity && <Space className={!splitting && !naming ? 'storyboard-summary-wide' : undefined}>
      {naming?.id === identity ? <>
        {nameInput}
        <span onMouseDown={event => event.preventDefault()}>
          <StoryboardMenu menu={{ items: [...new Set(current.members.map(row => row.candidate.name))]
            .map(label => ({ key: label, label, onClick: () => void rename(label) })) }}>
            <Button disabled={disabled}>{uiText("选用本场称呼")}</Button>
          </StoryboardMenu>
        </span>
      </> : <>
        {!browsing && <Button type="text" icon={<EditOutlined />} disabled={disabled} aria-label={uiText("修改制作对象名称")}
          onClick={() => setNaming({ id: identity, value: current.name })} />}
      </>}
      {canAdjust && !splitting && !!destinations.length && <Button disabled={disabled}
        onClick={() => setMerge({ source: current.key })}>{uiText("合并到其他对象")}</Button>}
      {canSplit && !splitting && groupMembers.length > 2 &&
        <Button disabled={disabled} onClick={() => setSplitting([])}>{uiText("选择拆分成员")}</Button>}
      {canSplit && !splitting && <Button disabled={disabled || groupMembers.some(row => row.read_only)}
        onClick={() => void dissolve(current)}>{uiText("解散分组")}</Button>}
      {canSplit && splitting && <>
        <Button disabled={disabled || splitting.length < 2 || splitting.length === groupMembers.length}
          onClick={() => void adjust(groupMembers.filter(row => splitting.includes(id(row))))}>{uiText("拆分为新组")}</Button>
        <Button onClick={() => setSplitting(undefined)}>{uiText("取消拆分")}</Button>
      </>}
      {adjustment && <Button disabled={saving} onClick={resetMembership}>{uiText("取消调整")}</Button>}
    </Space>}
    {!confirming && identity && !blocked && !splitting && groupMembers.length > 1 &&
      (characterGroup ? members.some(row => asset(row)) && <Button disabled={disabled} size="small" onClick={() => {
        setError('')
        setBatch({ ...batchScope(), mode: 'clear', scope: 'custom', checked: [] })
      }}>{uiText("清除参考")}</Button> : groupReferences.length ? <StoryboardMenu menu={{ items: [
        { key: 'choose', label: uiText("选用项目参考"), onClick: () => openBatch() },
        { key: 'reuse', label: uiText("复用本组参考"),
          children: groupReferences.map(asset => ({ key: asset.id, label: asset.name, onClick: () => openBatch(asset) })) },
        { key: 'clear', danger: true, label: uiText("清除参考"), onClick: () => {
          setError('')
          setBatch({ ...batchScope(), mode: 'clear', scope: 'custom', checked: [] })
        } },
      ] }}>{configureReferences}</StoryboardMenu> : configureReferences)}
    </div>}
    {!!items.length && !groups.length && (selectedOnly && !additions.length
      ? <Empty description={uiText("暂无已选对象")} />
      : <Empty description={uiText("没有匹配的对象")}>
        {search ? <Button onClick={() => setSearch('')}>{uiText("清除搜索")}</Button>
          : <Button onClick={() => clear()}>{uiText("重置条件")}</Button>}
      </Empty>)}
    <div className="storyboard-member-grid" role="region" aria-label={uiText("场次成员")}>
    {members.map(item => {
      const value = id(item)
      const old = previous(item)
      const reference = validReference(item)
      const changed = imageConflict(item)
      const projectAsset = resource(asset(item))
      const { candidate } = item
      const pickerForm = 'reference-picker-' + value
      const selectedHere = additions.includes(item)
      const toggle = (checked: boolean) => setAdoption([item], checked)
      const readOnly = confirming || unavailableDraft || item.read_only
      const locked = readOnly || !!failedStage
      const referenceDisabled = readOnly || (!!failedStage && failedStage.referenceMember !== value)
      const profile = shared.find(edit => edit.story_id === story(item) && edit.appearance_id === appearance(item))?.description
        ?? draft.appearances?.[story(item)]?.[appearance(item)]?.description
      const { description: textSummary, excerpt } = summary(item.scene_id, candidate, profile)
      const description = textSummary || uiText("暂无描述")
      const heading = sceneHeading(item) + (looks.size > 1 ? ' · ' + looks.get(appearance(item)) : '')
      return <article key={value} onFocusCapture={() => setMember(value)} id={'cross-object-' + value} tabIndex={-1} aria-label={name(item)}>
        <header>
          {canSplit && splitting ? <Checkbox disabled={locked}
            aria-label={uiText("拆分{{name}}", { name: name(item) })} checked={splitting.includes(value)}
            onChange={event => setSplitting(event.target.checked ? [...splitting, value] : splitting.filter(key => key !== value))} />
            : null}
          <h3 title={heading}>{heading}</h3>
          {filtering && matches.has(item) && <Tag color="processing">{uiText(selectedOnly ? "已选" : "匹配筛选")}</Tag>}
          <Tag color={inUse(item) ? 'success' : undefined}>{uiText(inUse(item) ? "已确认" : "待确认")}</Tag>
          {old && <Tag color="warning">{uiText("有更新")}</Tag>}
        </header>
        <div className="storyboard-member-body">
          {reference && failed.includes(reference.main_image_file_id!) ?
            <span className="storyboard-member-placeholder" title={uiText("图片加载失败")}>
              <Button onClick={() => retryImage(reference.main_image_file_id!)}>{uiText("重试图片")}</Button>
            </span> : reference ? <button type="button" className="storyboard-gallery-trigger"
            onClick={event => openPreview(members, item, event.currentTarget)}>
            <img width={100} height={100} alt={reference.name} src={buildFileDownloadUrl(reference.main_image_file_id!)}
              onError={() => setFailed(current => [...current, reference.main_image_file_id!])} />
          </button> : characterGroup ? <span className="storyboard-member-placeholder">{uiText("暂无参考图")}</span>
          : <button type="submit" form={pickerForm} className="storyboard-member-placeholder"
            disabled={referenceDisabled}>
            {uiText(changed ? "参考失效，重新绑定" : "绑定参考图")}
          </button>}
          <button type="button" id={item.adopted ? 'identity-' + value : undefined} className="storyboard-member-open" onClick={() => openDetail(item)}>
            <strong title={candidate.name}>{candidate.name}</strong>
            <span title={description}>{description}</span>
          </button>
        </div>
        <div className="storyboard-member-info">
          {excerpt && <Popover trigger="click" content={<MemberSource draft={draft} item={item} />}>
            <Button type="link">{uiText("查看原文")}</Button>
          </Popover>}
          {old && changed && <Tag color="warning">{uiText(!projectAsset ? "项目资源已删除" :
            !projectAsset.main_image_file_id ? "主图已移除" : "参考图已变化")}</Tag>}
          {item.read_only ? <Tag>{uiText("重提中 · 只读")}</Tag>
            : old ? <Button disabled={disabled}
            onClick={() => openDetail(item)}>{uiText("核对更新")}</Button>
            : !characterGroup && changed && projectAsset?.main_image_file_id && available.includes(item) ?
              <Button type="link" disabled={locked} onClick={() => {
                setError('')
                setBatch({ ...batchScope(), mode: 'repair', reference: projectAsset.id, origin: value, scope: 'current', checked: [] })
              }}>{uiText("核对主图")}</Button>
            : unresolved(item) ? <Tag color="warning">{uiText(!changed ? item.reason! : !projectAsset
              ? "项目资源已删除" : !projectAsset.main_image_file_id ? "主图已移除" : "参考图已变化")}</Tag>
            : edits.includes(item) ? <span title={uiText("已确认对象有未提交修改，不能暂存。")}>{uiText("已确认对象有未提交修改，不能暂存。")}</span>
              : <span title={reference?.name}>{reference?.name ?? uiText("纯文字")}</span>}
        </div>
        {confirming ? <footer>
          {confirmable.includes(item) && <Checkbox id={'identity-' + value} disabled={disabled}
            aria-label={uiText("选择{{name}}", { name: name(item) })} checked={selectedHere} onChange={event => toggle(event.target.checked)}>
            {uiText("选择")}
          </Checkbox>}
        </footer> : !blocked ? <footer>
          {!characterGroup && changed && <Button disabled={locked}
            onClick={() => void attach([item])}>{uiText("仅用文字")}</Button>}
          <ObjectResourceControls compact pickerForm={pickerForm} groupReferences={groupReferences} projectId={projectId} item={candidate} assets={review?.assets}
            assetId={asset(item)} expired={changed}
            disabled={referenceDisabled}
            reloadAssets={reloadAssets} onChoose={(_, reference) => attach([item], reference)} />
        </footer> : <footer>{current?.name}</footer>}
      </article>
    })}
    </div>
    </>}
    </WorkspaceScrollPanel>
    </div>
  </>
}
