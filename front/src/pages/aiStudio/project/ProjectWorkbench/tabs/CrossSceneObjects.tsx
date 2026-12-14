import { StoryboardReferenceSummary, useReferencePreview } from './StoryboardReferenceSummary'
import { AppstoreOutlined, DownOutlined, EditOutlined, EnvironmentOutlined, InboxOutlined, LinkOutlined, MoreOutlined, RightOutlined, UserOutlined } from '@ant-design/icons'
import { StoryboardObjectDetail } from './StoryboardObjectDetail'
import { sourceSlice } from '../../../directing/sourceSelection'
import { createPortal } from 'react-dom'
import { candidateChanged, useCandidateEdits } from '../../../directing/useCandidateEdits'
import { StoryboardMenu } from '../../../directing/StoryboardSecondary'
import { Alert, Badge, Grid, Modal, Radio, Input, Popover, Button, Checkbox, Empty, Image, Select, Space, Spin, Tag } from 'antd'
import { ObjectResourceControls, objectKinds } from '../../../directing/StoryboardObjectCards'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { WorkspaceScrollPanel } from '../../../../../components/layout/PageLayout'
import { apiErrorMessage } from '../../../../../services/apiErrorMessage'
import { ApiError, StudioChaptersService, type AssetSummary, type CrossSceneAdoption, type CrossSceneItem, type CrossSceneOverview, type StoryAdjustment, type DraftRead } from '../../../../../services/generated'
import { useUiText } from '../../../../../uiText'
import { buildFileDownloadUrl } from '../../../assets/utils'
import { useWorkspaceDraft } from '../../../directing/WorkspaceDrafts'
import { useStoryboardImpact } from '../../../directing/useStoryboardImpact'
import { xStoryboardWindow } from '../../../directing/storyboardWindow'

type Browse = {
  search?: string; kind?: string; scene?: string; status?: string; pendingOnly?: boolean; selectedOnly?: boolean
  member?: string; group?: string; groupIndex?: number; memberIndex?: number; expanded?: string[]
}

function readBrowse(key: string): Browse {
  try { return JSON.parse(localStorage.getItem(key) || '{}') ?? {} } catch { return {} }
}

type Props = {
  blocked: boolean; browsing: boolean; retain: (input: string) => void
  projectId: string; chapterId: string; draft: DraftRead
  focusId?: string
  onScene: (scene: string, member: string) => void
  actions: HTMLDivElement | null; onUpdate: (draft: DraftRead) => void
}

const kindIcons = { character: UserOutlined, scene: EnvironmentOutlined, prop: InboxOutlined }
const kindOrder = Object.keys(kindIcons)
const compareName = (name: string) => name.trim().replace(/　/g, ' ').replace(/[\uFF01-\uFFEF]+/g, value => value.normalize('NFKC'))
  .replace(/[A-Z]/g, value => value.toLowerCase())

/** 普通安全候选会以自己的 ID 作为默认值，只有实际关联或确认过的身份才独立成组。 */
function objectGroups(items: CrossSceneItem[], draft: DraftRead, pending = (row: CrossSceneItem) => !!row.reason_code,
  adjustment?: StoryAdjustment) {
  const linked = new Set(items.filter(row => row.story_id && row.story_id !== row.candidate.id).map(row => row.story_id))
  const groups = new Map<string, { key: string; kind: CrossSceneItem['candidate']['kind']; name: string;
    confirmed: boolean; members: CrossSceneItem[]; pending: boolean; label: string }>()
  const labels = new Map<string, number>()
  for (const row of items) {
    const { kind, id } = row.candidate
    const confirmed = row.adopted || linked.has(row.story_id) ||
      !!draft.candidate_edits?.[row.scene_id]?.items[id]?.story_id || row.reason_code === 'updated'
    const moved = adjustment && (adjustment.member_ids.includes(id) || adjustment.target_id === row.story_id)
    const name = moved ? adjustment?.name || row.candidate.name : (confirmed && draft.story_names?.[row.story_id || id]) || row.candidate.name
    const label = kind + ':' + compareName(name)
    const story = moved ? adjustment?.target_id : row.story_id || id
    const key = moved && !story ? 'split' : confirmed ? 'story:' + kind + ':' + story : 'name:' + label
    let group = groups.get(key)
    if (!group) {
      group = { key, kind, name, confirmed, members: [], pending: false, label }
      groups.set(key, group)
      labels.set(label, (labels.get(label) ?? 0) + 1)
    }
    group.pending ||= pending(row) || (confirmed
      ? group.members.some(item => item.scene_id === row.scene_id)
      : group.members.length > 0)
    group.members.push(row)
  }
  return [...groups.values()].map(group => ({ ...group,
    count: new Set(group.members.map(item => item.scene_id)).size,
    first: labels.get(group.label)! > 1 ? draft.scenes.findIndex(scene => scene.id === group.members[0].scene_id) + 1 : 0,
  })).sort((a, b) => Number(b.pending) - Number(a.pending) || kindOrder.indexOf(a.kind) - kindOrder.indexOf(b.kind))
}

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

/** 在原文次序中比较同名或同图对象。关联和图片改动只在最终核对后提交。 */
export function CrossSceneObjects({ focusId, onScene, blocked, browsing, retain, projectId, chapterId, draft, actions, onUpdate }: Props) {
  const uiText = useUiText()
  const confirmImpact = useStoryboardImpact(draft)
  const [review, setReview] = useState<CrossSceneOverview>()
  const [awaitingTakeover, setAwaitingTakeover] = useState(false)
  const browseKey = 'storyboard-cross:' + JSON.stringify([projectId, chapterId, draft.id])
  const [saved] = useState(() => focusId ? {} as Browse : readBrowse(browseKey))
  const [selectedOnly, setSelectedOnly] = useState(!!saved.selectedOnly)
  const [selected, select] = useState<string[]>([])
  const [stories, setStories] = useState<Record<string, string>>({})
  // 保留用户选用时的主图，刷新项目资源后仍需按原图核对和提交。
  const [assets, setAssets] = useState<Record<string, AssetSummary | null>>({})
  const [link, setLink] = useState<{ source: CrossSceneItem; search: string; target?: string }>()
  const [comparison, setComparison] = useState<{
    rows: CrossSceneItem[]; checked: string[]; staged: string[]; comparing: boolean
  }>()
  const [merge, setMerge] = useState<{ source: string; target?: string }>()
  const [adjustment, setAdjustment] = useState<StoryAdjustment>()
  const [splitting, setSplitting] = useState<string[]>()
  const [placement, setPlacement] = useState<{ source: string; moved: string; filter: string }>()
  const [naming, setNaming] = useState<{ id: string; value: string }>()
  const mobile = !Grid.useBreakpoint().md
  const [switching, setSwitching] = useState(false)
  const switchButton = useRef<HTMLButtonElement>(null)
  useEffect(() => { if (!mobile) setSwitching(false) }, [mobile])
  const [expanded, setExpanded] = useState<string[]>(saved.expanded ?? [])
  const [failed, setFailed] = useState<string[]>([])
  const [member, setMember] = useState(focusId ?? saved.member)
  const [search, setSearch] = useState(saved.search ?? '')
  const [kind, setKind] = useState(saved.kind ?? '')
  const [scene, setScene] = useState(saved.scene ?? '')
  const [pendingOnly, setPendingOnly] = useState(!!saved.pendingOnly)
  const [status, setStatus] = useState(saved.status ?? '')
  const [batch, setBatch] = useState<{
    group: string; mode: 'choose' | 'reuse' | 'clear' | 'repair'; reference?: string; scope: 'empty' | 'all' | 'custom'; checked: string[]
  }>()
  const editing = useRef<{ item: CrossSceneItem; input: string }[]>([])
  const [replaced, setReplaced] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const candidates = useCandidateEdits(projectId, chapterId, draft, setError)
  const [refresh, retry] = useState(0)
  const draftId = draft.id
  const tasks = JSON.stringify([draft.object_task_ids, draft.object_task_statuses])
  const previous = (row: CrossSceneItem) => row.adopted ? undefined :
    draft.contexts?.[row.scene_id]?.objects?.find(obj => obj.id === row.candidate.id)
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
          setAssets(keep)
          setStories(keep)
          setAdjustment(value => value?.member_ids.some(key => keys.has(key)) ? undefined : value)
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
  const [detail, setDetail] = useState<CrossSceneItem>()
  const initialFocus = useRef(focusId ?? saved.member)
  const list = useRef<HTMLElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  const anchor = useRef(saved)
  const restored = useRef(false)
  const rememberTop = (area: string, top: number) => {
    if (!restored.current || detail) return
    try { localStorage.setItem(browseKey + area, String(top)) } catch { /* 存储不可用时仍可浏览。 */ }
  }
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
    const pendingRows = rows.filter(row => !row.adopted)
    const apply = () => {
      if (reference) setReview(current => current && { ...current,
        assets: [...current.assets.filter(row => row.id !== reference.id), reference] })
      setAssets(current => {
        const next = { ...current }
        for (const row of rows) {
          if (row.adopted) next[id(row)] = reference ?? null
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
  const unresolved = (item: CrossSceneItem) => imageConflict(item) ||
    (item.reason_code && item.reason_code !== 'image_changed' && !(id(item) in stories))
  const needsReview = (item: CrossSceneItem) => !!(unresolved(item) || previous(item))
  const state = (item: CrossSceneItem) => needsReview(item) ? '待核对' : item.adopted ? '已采用' : '待采用'
  const additions = chosen.filter(item => !item.adopted)
  const visible = items.filter(item => (!selectedOnly || additions.includes(item)) && (!kind || item.candidate.kind === kind) && (!scene || item.scene_id === scene)
    && (!status || status === state(item)) && [item.candidate.name, draft.story_names?.[item.story_id || id(item)]]
      .some(value => value && compareName(value).includes(compareName(search))))
  const matches = new Set(visible)
  const filtering = selectedOnly || !!(kind || scene || status || search.trim())
  const allGroups = objectGroups(items, draft, needsReview, adjustment)
  // 按上次已展示的成员位置续排，确认后新身份与剩余名称组共享原位置。
  const filter = JSON.stringify([kind, scene, status, search, pendingOnly, selectedOnly])
  const order = useRef<{ filter: string; ranks: Map<string, number>; active?: string }>()
  const previousOrder = order.current?.filter === filter ? order.current : undefined
  if (previousOrder) {
    const rank = (group: typeof allGroups[number]) => previousOrder.ranks.get(group.key) ??
      previousOrder.ranks.get(id(group.members[0])) ?? allGroups.length
    allGroups.sort((a, b) => rank(a) - rank(b) || Number(b.confirmed) - Number(a.confirmed))
  }
  if (placement?.filter === filter) {
    const moved = allGroups.find(group => group.members.some(row => id(row) === placement.moved))
    const original = allGroups.find(group => group.members.some(row => id(row) === placement.source))
    if (moved && original && moved !== original) {
      allGroups.splice(allGroups.indexOf(moved), 1)
      allGroups.splice(allGroups.indexOf(original) + 1, 0, moved)
    }
  }
  const filtered = allGroups.filter(group => group.members.some(row => matches.has(row)))
  const pending = filtered.filter(group => group.pending)
  const active = member ?? previousOrder?.active
  const retainedGroup = previousOrder?.active && filtered.find(group => group.members.some(row =>
    id(row) === active && previousOrder.ranks.get(active) === previousOrder.ranks.get(previousOrder.active!)))
  const groups = pendingOnly ? filtered.filter(group => group.pending || group === retainedGroup) : filtered
  const missing = !!active && !items.some(row => id(row) === active)
  const fallback = missing && (groups.find(group => group.key === anchor.current.group) ??
    groups[Math.min(anchor.current.groupIndex ?? 0, groups.length - 1)])
  const current = groups.find(group => group.members.some(item => id(item) === active)) || fallback || groups[0]
  const nextPending = groups.slice(groups.indexOf(current) + 1).find(group => group.pending) ??
    pending.find(group => group !== current)
  useLayoutEffect(() => {
    // 草稿先于总览刷新，不能让新旧数据拼成的过渡分组覆盖浏览顺序。
    if (draft.revision !== review?.revision) return
    if (placement && placement.filter !== filter) setPlacement(undefined)
    const ranks = new Map<string, number>()
    allGroups.forEach((group, index) => {
      ranks.set(group.key, index)
      group.members.forEach(row => ranks.set(id(row), index))
    })
    order.current = { filter, ranks, active: current && id(current.members[0]) }
  })
  const comparing = comparison?.comparing
  const configuring = comparing ? [] : comparison?.staged ?? []
  const groupMembers = current?.members ?? []
  useLayoutEffect(() => {
    if (detail || review?.revision !== draft.revision) return
    const index = groupMembers.findIndex(row => id(row) === active)
    const memberIndex = index >= 0 ? index : missing ? Math.min(anchor.current.memberIndex ?? 0, groupMembers.length - 1) : 0
    const target = groupMembers[memberIndex]
    const key = target && id(target)
    const first = !restored.current
    if (first && !focusId) {
      try {
        if (list.current) list.current.scrollTop = Number(localStorage.getItem(browseKey + ':list')) || 0
        if (panel.current) panel.current.scrollTop = Number(localStorage.getItem(browseKey + ':panel')) || 0
      } catch { /* 使用默认位置。 */ }
    }
    restored.current = true
    if (initialFocus.current || missing) {
      const card = key && document.getElementById('cross-object-' + key)
      if (!switching) {
        if (card) card.focus({ preventScroll: first && !focusId && !missing })
        else (list.current ?? switchButton.current)?.focus()
      }
      initialFocus.current = undefined
      if (missing) setMember(key)
    }
    anchor.current = { search, kind, scene, status, pendingOnly, selectedOnly, expanded,
      member: key, group: current?.key, groupIndex: groups.indexOf(current), memberIndex }
    try { localStorage.setItem(browseKey, JSON.stringify(anchor.current)) } catch { /* 保留本次浏览位置。 */ }
  })
  const eligible = (row: CrossSceneItem) => !row.adopted && !row.read_only && !previous(row) &&
    !imageConflict(row) && !(id(row) in stories)
  const source = link && groupMembers.find(row => id(row) === id(link.source) &&
    row.task_id === link.source.task_id && eligible(row) && !current?.confirmed)
  const matching = link && source ? allGroups.filter(group => group.confirmed && group.kind === source.candidate.kind &&
    [group.name, ...group.members.map(row => row.candidate.name)].some(value =>
      compareName(value).includes(compareName(link.search)))) : []
  const targets = matching.filter(group => !group.members.some(row => row.scene_id === source?.scene_id))
  const collisions = matching.flatMap(group => group.members.filter(row => row.scene_id === source?.scene_id))
  const comparable = !current?.confirmed && groupMembers.filter(eligible)
  const repeated = (row: CrossSceneItem) => items.some(other => other !== row && other.scene_id === row.scene_id &&
    row.candidate.kind === other.candidate.kind && compareName(row.candidate.name) === compareName(other.candidate.name))
  const members = comparison ? items.filter(row => comparison.rows.some(original => id(original) === id(row)) &&
    (comparing || configuring.includes(id(row)))) : groupMembers
  const checked = members.filter(row => comparison?.checked.includes(id(row)))
  const repeatedScene = new Set(checked.map(row => row.scene_id)).size < checked.length
  const invalid = comparison && comparison.rows.some(original => !items.some(row =>
    id(row) === id(original) && row.task_id === original.task_id && eligible(row)))
  const adjusting = adjustment && groupMembers.some(row => adjustment.member_ids.includes(id(row)))
  const identity = adjusting ? adjustment.target_id || 'split'
    : !comparing && current?.confirmed ? current.members[0].story_id || id(current.members[0]) : undefined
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
    setComparison(undefined)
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
  const adopted = items.filter(item => item.adopted).length
  const common = chosen.length > 1 && chosen.every(item => item.candidate.kind === chosen[0].candidate.kind)
  const sameScene = new Set(chosen.map(row => row.scene_id)).size < chosen.length
  const duplicate = items.find(item => (item.adopted || additions.includes(item)) && items.some(other => other !== item && other.scene_id === item.scene_id &&
    other.candidate.kind === item.candidate.kind && (other.adopted || additions.includes(other)) && story(other) === story(item)))
  const available = groupMembers.filter(row => !row.read_only && !previous(row) && story(row) === identity &&
    !groupMembers.some(other => other !== row && row.scene_id === other.scene_id))
  const repairing = batch?.mode === 'repair'
  const clearing = batch?.mode === 'clear'
  const reference = batch?.mode === 'reuse' ? groupReferences.find(row => row.id === batch.reference) : resource(batch?.reference)
  const alternatives = (preset?: string) => preset ? available.filter(row => validReference(row)?.id !== preset) : available
  const configured = available.filter(row => asset(row))
  const applicable = repairing ? available.filter(row => asset(row) === batch.reference && imageConflict(row))
    : clearing ? configured : alternatives(batch?.mode === 'reuse' ? batch.reference : undefined)
  const empty = available.filter(row => !asset(row))
  const openBatch = (preset?: AssetSummary) => {
    setError('')
    setBatch({ group: current.key, mode: preset ? 'reuse' : 'choose', reference: preset?.id, checked: [],
      scope: !empty.length ? 'custom' : empty.length === alternatives(preset?.id).length ? 'all' : 'empty' })
  }
  const targetsForReference = applicable.filter(row =>
    (batch?.scope === 'all' || (batch?.scope === 'empty' ? !asset(row) : batch?.checked.includes(id(row)))) &&
    (clearing || reference?.main_image_file_id && (asset(row) !== reference.id || imageConflict(row))))
  const added = targetsForReference.filter(row => !asset(row)).length
  useEffect(() => {
    if (batch && batch.group !== current?.key) setBatch(undefined)
  }, [batch, current?.key])
  const adjusted = items.filter(row => adjustment?.member_ids.includes(id(row)))
  const modified = items.filter(item => adjusted.includes(item) || id(item) in stories && story(item) !== item.story_id ||
    id(item) in assets && (asset(item) !== (item.asset_id ?? null) || expectedImage(item) !== (item.image_file_id ?? undefined)))
  const inputs = modified.map(item => ({ item, input: [
    name(item), item.candidate.description,
    adjusted.includes(item) ? adjustment?.name : draft.story_names?.[story(item)] || items.find(row => id(row) === story(item))?.candidate.name,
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
      setStories({})
      setAdjustment(undefined)
      setAssets({})
    }
    setNaming(undefined)
    setSplitting(undefined)
    setBatch(undefined)
    setFailedStage(undefined)
    setMerge(undefined)
    setLink(undefined)
    setComparison(undefined)
  }, [browsing, retained, retain, failedStage])
  // 已采用对象按实际修改提交，勾选只决定新增采用的范围。
  const edits = modified.filter(row => row.adopted && (!adjusted.includes(row) || id(row) in assets))
  const adoptedChanges = !!adjustment || edits.length > 0
  const submission = [...edits, ...additions]
  // 勾选不增加修订号。接管后先读回全场决定，再允许写入。
  const unavailableDraft = !!detail || blocked || saving || awaitingTakeover || review?.revision !== draft.revision
  const disabled = unavailableDraft || !!failedStage
  const discard = async (item: CrossSceneItem) => {
    if (disabled || item.read_only || previous(item) || modified.includes(item)) return
    const key = id(item)
    const staged = candidateChanged(draft.candidate_edits?.[item.scene_id]?.items[key])
    const loss = item.adopted ? uiText("只移除本场对象及其关联，保留项目资源与待核对候选。")
      : uiText(staged ? "仅放弃此候选及其暂存修改，保留其他成员。" : "仅放弃此候选，保留其他成员和项目资源。")
    const confirmed = await confirmImpact(item.adopted ? [item.scene_id] : [], undefined, loss, undefined, {
      title: item.adopted ? uiText("移除对象 · {{name}}", { name: name(item) }) : uiText("放弃候选") + ' · ' + name(item),
      okText: uiText(item.adopted ? "确认移除" : "确认放弃"),
    })
    if (!confirmed) return
    setSaving(true)
    setError('')
    try {
      const { data } = await StudioChaptersService.saveStoryboardContext({
        projectId, chapterId, draftId, xStoryboardWindow,
        requestBody: { revision: draft.revision, scene_id: item.scene_id, object_id: key,
          ...(item.adopted ? { scope: 'remove_object' as const } : { scope: 'object' as const,
            object_task: item.task_id, object_action: 'discard' as const, choices: { [key]: null } }) },
      })
      if (data) {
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
  const decide = async (together: boolean) => {
    if (!comparison || disabled || invalid || !checked.length || (together && repeatedScene)) return
    // 调整时只撤回上次由本次比对暂存、现在已取消的关系。
    const updates = members.filter(row => checked.includes(row) || comparison.staged.includes(id(row)))
    await stage(updates, () => candidates.save(updates.map(row => [row, {
      story_id: checked.includes(row) ? id(together ? checked[0] : row) : null,
    }])), () => {
      setMember(id(checked[0]))
      setComparison({ ...comparison, staged: checked.map(id), comparing: false })
    })
  }
  const assign = (rows: CrossSceneItem[], target?: string) => {
    if (disabled) return
    const pendingRows = rows.filter(row => !row.adopted)
    const changes = Object.fromEntries(rows.filter(row => row.adopted).map(item => [id(item), target ?? id(item)]))
    const apply = () => setStories(current => ({ ...current, ...changes }))
    if (pendingRows.length) void stage(rows, () => candidates.save(pendingRows.map(row => [row, { story_id: target ?? id(row) }])), apply)
    else apply()
  }
  const label = additions.length
    ? uiText(adoptedChanges ? "保存并采用（{{count}}）" : "确认采用（{{count}}）", { count: additions.length })
    : uiText(adoptedChanges ? "保存修改" : "确认采用")
  const rename = async (value: string) => {
    if (!identity || disabled || !current) return
    const name = value.trim()
    if (!name || name === current.name) {
      setNaming(undefined)
      return
    }
    if (adjusting && adjustment) {
      setAdjustment({ ...adjustment, name })
      setNaming(undefined)
      return
    }
    setSaving(true)
    setError('')
    try {
      const { data } = await StudioChaptersService.renameStoryboardIdentity({
        projectId, chapterId, draftId, storyId: identity, xStoryboardWindow,
        requestBody: { revision: draft.revision, name },
      })
      if (data) {
        setNaming(undefined)
        onUpdate(data)
      }
    } catch (cause) { setError(apiErrorMessage(cause)) }
    finally { setSaving(false) }
  }
  const leave = useWorkspaceDraft({
    name: uiText("全场对象管理"), busy: saving, dirty: !browsing && (!!failedStage || !!modified.length),
    retry: failedStage?.retry, waitOnExit: staging === 'pending',
    feedback: failedStage ? uiText("暂存失败") : staging === 'pending' ? uiText("正在暂存") : modified.length ? uiText("未保存修改")
      : staging === 'saved' ? uiText("已暂存") : undefined,
    discard: () => { setStories({}); setAssets({}); setAdjustment(undefined); setFailedStage(undefined) },
    save: () => save(edits, false),
    exitLabels: failedStage ? { title: uiText("暂存失败"), cancel: uiText("继续编辑"), confirm: uiText("放弃修改"),
      save: uiText("重试暂存"), description: uiText("放弃修改将丢弃未保存的输入，已暂存的候选不受影响。") }
      : { title: uiText("有未保存的修改"), cancel: uiText("继续编辑"), confirm: uiText("放弃修改"),
      save: uiText("保存修改"), description: uiText("保存已采用对象的修改后继续？不会采用已选候选。") },
  })
  const save = async (rows: CrossSceneItem[], safe: boolean) => {
    if (disabled || !review || (!rows.length && !adjustment)) return false
    const decisions: CrossSceneAdoption['decisions'] = Object.fromEntries(rows.map(item => {
      const reference = asset(item)
      return [id(item), { task_id: item.task_id, story_id: story(item),
        asset_id: reference, image_file_id: expectedImage(item) }]
    }))
    setSaving(true)
    setError('')
    try {
      if (!await confirmImpact([...rows, ...adjusted.filter(row => row.adopted)].map(item => item.scene_id))) return false
      const submit = () => StudioChaptersService.adoptCrossSceneObjects({
        projectId, chapterId, draftId, xStoryboardWindow, requestBody: { revision: review.revision, safe_only: safe, decisions, adjustment },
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
          const target = changed.find(item => decisions[id(item)])
          if (target) {
            setReview({ ...review, assets: latest.assets })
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
        setAdjustment(undefined)
        setStories(remaining)
        setAssets(remaining)
        select(current => current.filter(key => !decisions[key]))
        setComparison(undefined)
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
  const unavailable = combined.find(row => row.read_only || previous(row) || id(row) in stories)
  const adjust = async (rows: CrossSceneItem[], target?: typeof current) => {
    if (disabled || !identity || adjustment || !rows.length) return
    const focus = target?.members[0] ?? rows[0]
    const change = { source_id: identity, member_ids: rows.map(id), name: target?.name ?? focus.candidate.name,
      target_id: target ? focus.story_id || id(focus) : undefined }
    const remaining = groupMembers.find(row => !rows.includes(row))
    if (target ? conflict || unavailable : !remaining) return
    const locate = () => {
      setPlacement(remaining ? { source: id(remaining), moved: id(rows[0]), filter } : undefined)
      setMerge(undefined)
      setSplitting(undefined)
      setMember(id(focus))
    }
    if ((target ? combined : rows).some(row => row.adopted)) {
      setAdjustment(change)
      locate()
    } else {
      await stage(rows, () => StudioChaptersService.adoptCrossSceneObjects({
        projectId, chapterId, draftId, xStoryboardWindow,
        requestBody: { revision: draft.revision, decisions: {}, adjustment: change },
      }), locate)
    }
  }
  const canAdjust = !blocked && !comparison && !adjustment && identity
  const canSplit = canAdjust && groupMembers.length > 1
  const compareGroup = (group: typeof current) => <section>
    <strong>{group.name} · {uiText(objectKinds[group.kind])} · {uiText("{{count}} 场", { count: group.count })}</strong>
    {group.members.map(row => <div key={id(row)}>{name(row)} · {uiText(row.adopted ? "已采用" : "待采用")}</div>)}
  </section>
  const closeDetail = (target?: string) => {
    if (!detail) return
    const key = target ?? id(detail)
    initialFocus.current = key
    setDetail(undefined)
    setMember(key)
  }
  const locateMember = (item: CrossSceneItem, navigate = false) => {
    const key = id(item)
    const locate = () => {
      if (navigate) {
        setLink(undefined)
        setComparison(undefined)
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
    if (detail) leave(locate)
    else locate()
  }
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
        <Radio.Button value={false}>{uiText("全部 {{length}}", { length: filtered.length })}</Radio.Button>
        <Radio.Button value={true}>{uiText("待核对 {{count}}", { count: pending.length })}</Radio.Button>
      </Radio.Group>
  const navigation = <nav ref={list} tabIndex={-1} onScroll={event => rememberTop(':list', event.currentTarget.scrollTop)}
      className="storyboard-groups" aria-label={uiText("对象分组")}>
        {groups.map(group => {
          const Icon = kindIcons[group.kind]
          const open = expanded.includes(group.key)
          return <div key={group.key} className="storyboard-object-group">
          {!mobile && group.members.length > 1 && <Button type="text" className="storyboard-group-toggle"
            aria-expanded={open} aria-label={uiText(open ? "收起成员" : "展开成员")}
            icon={<RightOutlined aria-hidden rotate={open ? 90 : 0} />}
            onClick={() => setExpanded(open ? expanded.filter(key => key !== group.key) : [...expanded, group.key])} />}
          <Button type="text" aria-current={group === current}
            disabled={saving} onClick={() => {
              setSwitching(false)
              if (detail) return leave(() => closeDetail(id(group.members[0])))
              setSplitting(undefined)
              setLink(undefined)
              setComparison(undefined)
              setMember(id(group.members[0]))
            }}>
            <Icon aria-hidden />
            <span>
              <strong title={group.name}>{group.name}</strong>
              <small>{uiText(objectKinds[group.kind])} · {uiText("{{count}} 场", { count: group.count })}
                {!!group.first && <> · {uiText("首见第 {{index}} 场", { index: group.first })}</>}
              </small>
            </span>
            <span>
              {group.members.some(row => modified.includes(row) || failedStage?.keys.includes(id(row))) && <small>{uiText("未保存修改")}</small>}
              {group.pending && <small className="storyboard-group-pending">{uiText("待核对")}</small>}
              <small>{uiText(group.confirmed ? "已确认身份" : "名称分组")}</small>
            </span>
          </Button>
          {!mobile && open && group.members.length > 1 && group.members.map(item => {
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
                onClick={() => locateMember(item, true)}>
                <span>
                  <strong>{item.candidate.name}</strong>
                  <small>{uiText("第 {{index}} 场", { index })} · {uiText(item.read_only ? "重提中 · 只读" : !group.confirmed && group.pending ? "待核对" : state(item))}</small>
                </span>
              </Button>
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
      {multiple && !browsing && !detail && <StoryboardMenu menu={{ items: [
        { key: 'all', label: uiText("全选可采用对象"), disabled: !ready.length, onClick: () => setAdoption(ready, true) },
        { key: 'none', label: uiText("取消全部选择"), disabled: !additions.length, onClick: () => setAdoption(additions, false) },
        { key: 'view', label: uiText("查看已选"), disabled: !additions.length, onClick: () => {
          if (hidden.length === additions.length) clear(id(additions[0]))
          setSelectedOnly(true)
        } },
      ] }}>
        <Button disabled={disabled || comparing || !!splitting || !!source || !!batch}>
          {uiText("已选 {{count}}", { count: additions.length })}<DownOutlined aria-hidden />
        </Button>
      </StoryboardMenu>}
      <Space.Compact>
        <Button type="primary" disabled={disabled || !!batch || comparing || !!source || !!duplicate || submission.some(unresolved) || (!submission.length && !adjustment)}
          onClick={() => void save(submission, !adoptedChanges && allSafe)}>{label}</Button>
        {adoptedChanges && !!additions.length && <StoryboardMenu menu={{ items: [
          { key: 'save', label: uiText("仅保存修改"), onClick: () => void save(edits, false) },
        ] }}>
          <Button type="primary" aria-label={uiText("保存选项")} icon={<DownOutlined />}
            disabled={disabled || !!batch || comparing || !!source || edits.some(unresolved)} />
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
    {batch && current?.key === batch.group && <Modal open styles={{ body: { maxHeight: '60dvh', overflowY: 'auto' } }}
      title={uiText(repairing ? "核对主图" : clearing ? "批量清除参考" : batch.mode === 'reuse' ? "应用到其他场次" : "批量配置参考")}
      okText={repairing ? uiText("更新本组参考图") : uiText(clearing ? "清除 {{count}} 场参考" : "应用到 {{count}} 场", { count: targetsForReference.length })}
      okButtonProps={{ disabled: unavailableDraft || !targetsForReference.length, loading: saving && { delay: 200 } }}
      onCancel={() => { if (!saving) setBatch(undefined) }}
      onOk={async () => {
        if (targetsForReference.length && await attach(targetsForReference, reference)) setBatch(undefined)
      }}>
      <Space direction="vertical" style={{ width: '100%' }}>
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
          options={review?.assets.filter(row => row.kind === current.kind && row.main_image_file_id)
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
          <span>{uiText("新增 {{added}} · 替换 {{replaced}} · 暂不可处理 {{blocked}}", {
            added, replaced: targetsForReference.length - added, blocked: groupMembers.length - available.length,
          })}</span>
          <details><summary>{uiText("场次明细")}</summary>
            {groupMembers.filter(row => targetsForReference.includes(row) || !available.includes(row)).map(row =>
              <div key={id(row)}><span>{title(row)}</span> · {uiText(!available.includes(row)
                ? "暂不可处理" : asset(row) ? "替换" : "新增")}</div>)}
          </details>
        </>}
        {error && <Alert type="error" message={error} />}
      </Space>
    </Modal>}
    {!detail && <>{!mobile && filters}
    <div className="storyboard-cross-stats">
      <span role="status">{uiText("已采用 {{used}} · 未采用 {{count}}", { used: adopted, count: items.length - adopted })}</span>
      {mobile ? <Button ref={switchButton} className="storyboard-switch" aria-label={uiText("切换对象")}
        icon={<DownOutlined />} aria-expanded={switching} onClick={() => setSwitching(true)}>
        <span>{current?.name || uiText("切换对象")}</span>
      </Button> : tabs}
      {nextPending && !comparing && !splitting && !source &&
        <Button disabled={disabled} onClick={() => {
          locateMember(nextPending.members[0], true)
          requestAnimationFrame(() => document.querySelector('.storyboard-groups [aria-current=true]')
            ?.scrollIntoView({ block: 'nearest' }))
        }}>{uiText("下一个待核对")}</Button>}
      {pendingOnly && !pending.length && review && <>
        <span role="status">{uiText("没有待核对的对象")}</span>
        <Button onClick={() => clear()}>{uiText("恢复全部")}</Button>
      </>}
      {selectedOnly && <Tag closable onClose={() => setSelectedOnly(false)}>{uiText("查看已选")}</Tag>}
      {!blocked && !comparing && !source && !splitting && !!groupReady.length &&
        <Button disabled={disabled || groupReady.every(row => additions.includes(row))}
          onClick={() => setAdoption(groupReady, true)}>{uiText("全选本组")}</Button>}
      {!!hidden.length && <Button type="link" onClick={() => clear(id(hidden[0]))}>
        {uiText("筛选外 {{count}}", { count: hidden.length })}
      </Button>}
      <Space size={8} wrap={mobile}>
        {!blocked && !source && !comparison && comparable && comparable.length > 0 && current?.pending &&
          <Button disabled={disabled} onClick={() => {
            setComparison({ rows: comparable, checked: comparable.filter(row => !repeated(row)).map(id), staged: [], comparing: true })
          }}>{uiText("身份比对")}</Button>}
        {comparison && comparing && <>
          <Button disabled={saving} onClick={() => setComparison(undefined)}>{uiText("取消比对")}</Button>
          <Button disabled={disabled || invalid || !checked.length}
            onClick={() => void decide(false)}>{uiText("分别保留")}</Button>
          <Button disabled={disabled || invalid || repeatedScene || checked.length < 2}
            onClick={() => void decide(true)}>{uiText("确认是同一对象")}</Button>
        </>}
        {comparison && !comparing && <>
          <span>{uiText("配置参考")}</span>
          <Button disabled={disabled || invalid} onClick={() => setComparison({ ...comparison, comparing: true })}>
            {uiText("返回调整")}</Button>
          <Button onClick={() => setComparison(undefined)}>{uiText("跳过参考")}</Button>
        </>}
        {common && !blocked && !source && !comparison &&
          <StoryboardMenu menu={{ items: [
            { key: 'link', label: uiText("关联为同一身份"), disabled: sameScene,
              onClick: () => assign(chosen, story(chosen[0])) },
            { key: 'separate', label: uiText("各自新建身份"),
              onClick: () => assign(chosen) },
          ] }}>
            <Button disabled={blocked || saving}>{uiText("身份操作")}</Button>
          </StoryboardMenu>}
        {identity && !blocked && !source && <>
          <Button disabled={disabled} onClick={() => openBatch()}>{uiText("批量配置参考")}</Button>
          {!!configured.length && <StoryboardMenu menu={{ items: [
            { key: 'clear', label: uiText("批量清除参考"), onClick: () => {
              setError('')
              setBatch({ group: current.key, mode: 'clear', scope: 'custom', checked: [] })
            } },
          ] }}>
            <Button disabled={disabled} icon={<MoreOutlined />} aria-label={uiText("更多参考操作")} />
          </StoryboardMenu>}
        </>}
      </Space>
    </div>
    </>}
    <div className="storyboard-progress">
      {!mobile && navigation}
    <WorkspaceScrollPanel ref={panel} onScroll={event => rememberTop(':panel', event.currentTarget.scrollTop)}
      className="storyboard-cross-scene">
    {detail ? <StoryboardObjectDetail target={{ item: { ...detail.candidate, asset_id: detail.asset_id,
      image_file_id: detail.image_file_id, story_id: detail.story_id }, saved: false, review: detail, trigger: null }}
      projectId={projectId} chapterId={chapterId} draft={draft} scene={draft.scenes.find(row => row.id === detail.scene_id)!}
      busy={saving || blocked} setBusy={setSaving} onDirty={() => {}} retain={browsing ? retain : undefined}
      locateConflict={row => leave(() => closeDetail(row.id))} back={() => closeDetail()}
      onSaved={data => {
        onUpdate(data)
        closeDetail()
      }} /> : <>
    {replaced && <Alert type="warning" closable message={uiText("已显示最新提取结果，请核对未保存输入。")} />}
    {error && <Alert type="error" message={error} action={<Button onClick={() => retry(value => value + 1)}>{uiText("刷新")}</Button>} />}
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
        <Input autoFocus aria-label={uiText("故事身份名称")} value={naming.value} maxLength={255} disabled={disabled}
          onChange={event => setNaming({ id: identity, value: event.target.value })}
          onBlur={() => void rename(naming.value)} onPressEnter={event => event.currentTarget.blur()}
          onKeyDown={event => {
            if (event.key === 'Escape') {
              event.stopPropagation()
              setNaming(undefined)
            }
          }} />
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
      {adjustment && <Button disabled={saving} onClick={() => setAdjustment(undefined)}>{uiText("取消调整")}</Button>}
    </Space>}
    <StoryboardReferenceSummary onApply={canSplit && !source && !disabled ? openBatch : undefined}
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
      const readOnly = unavailableDraft || item.read_only || !!old
      const locked = readOnly || !!failedStage
      const description = candidate.description || (candidate.excerpt
        ? uiText("原文摘录") + ' · ' + candidate.excerpt : uiText("暂无描述"))
      const heading = sceneHeading(item)
      return <article key={value} onFocusCapture={() => setMember(value)} id={'cross-object-' + value} tabIndex={-1} aria-label={name(item)}>
        <header>
          {canSplit && splitting ? <Checkbox disabled={locked || value in stories}
            aria-label={uiText("拆分{{name}}", { name: name(item) })} checked={splitting.includes(value)}
            onChange={event => setSplitting(event.target.checked ? [...splitting, value] : splitting.filter(key => key !== value))} />
            : comparison && comparing ? <Checkbox disabled={locked || invalid}
            aria-label={uiText("比对{{name}}", { name: name(item) })} checked={checked.includes(item)}
            onChange={event => setComparison({ ...comparison, checked: event.target.checked
              ? [...comparison.checked, value] : comparison.checked.filter(key => key !== value) })} />
            : !item.adopted && <Checkbox id={'identity-' + value} disabled={locked} aria-label={uiText("选择{{name}}", { name: name(item) })}
            checked={selectedHere} onChange={event => toggle(event.target.checked)} />}
          <h3 title={heading}>{heading}</h3>
          {filtering && matches.has(item) && <Tag color="processing">{uiText("匹配筛选")}</Tag>}
          <Tag color={item.adopted ? 'success' : undefined}>{uiText(item.adopted ? "已采用" : "待采用")}</Tag>
          {!comparison && !current?.confirmed && !blocked && eligible(item) &&
            <Button type="text" icon={<LinkOutlined />} aria-label={uiText("关联已有对象")} title={uiText("关联已有对象")}
              disabled={disabled} onClick={() => setLink({ source: item, search: '' })} />}
          {!comparison && !blocked && !old && <StoryboardMenu menu={{ items: [
            canSplit && !source && reference ? { key: 'apply', label: uiText("应用到其他场次"), disabled,
              onClick: () => openBatch(reference) } : null,
            canSplit && !splitting ? { key: 'move', label: uiText("移出此组"), disabled: value in stories,
              onClick: () => void adjust([item]) } : null,
            item.adopted ? { key: 'identity', label: uiText(selectedHere ? "退出身份操作" : "加入身份操作"),
              onClick: () => toggle(!selectedHere) } : null,
            { key: 'discard', label: uiText(item.adopted ? "移除对象" : "放弃候选"), danger: true,
              disabled: disabled || !!splitting || !!adjustment || modified.includes(item),
              onClick: () => void discard(item) },
          ] }}>
            <Button id={item.adopted ? 'identity-' + value : undefined} type="text" icon={<MoreOutlined />} disabled={locked}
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
          <div>
            <strong title={candidate.name}>{candidate.name}</strong>
            <p title={description}>{description}</p>
          </div>
        </div>
        <div className="storyboard-member-info">
          {candidate.span && candidate.excerpt && <Popover trigger="click" content={<MemberSource draft={draft} item={item} />}>
            <Button type="link">{uiText("查看原文")}</Button>
          </Popover>}
          <Button type="link" disabled={saving && staging !== 'pending'} onClick={() => leave(() => onScene(item.scene_id, value))}>{uiText("前往本场")}</Button>
          {item.read_only ? <Tag>{uiText("重提中 · 只读")}</Tag>
            : old ? <Button disabled={disabled || comparing}
            onClick={() => leave(() => setDetail(item))}>{uiText("核对更新")}</Button> : sameName && !changed ? <Tag color="warning">{uiText("本场同名")}</Tag>
            : changed && projectAsset?.main_image_file_id && available.includes(item) ?
              <Button type="link" disabled={locked} onClick={() => {
                setError('')
                setBatch({ group: current.key, mode: 'repair', reference: projectAsset.id, scope: 'all', checked: [] })
              }}>{uiText("核对主图")}</Button>
            : unresolved(item) ? <Tag color="warning">{uiText(!changed ? item.reason! : !projectAsset
              ? "项目资源已删除" : !projectAsset.main_image_file_id ? "主图已移除" : "参考图已变化")}</Tag>
            : edits.includes(item) ? <span title={uiText("已采用对象有未提交修改，不能暂存。")}>{uiText("已采用对象有未提交修改，不能暂存。")}</span>
            : item.adopted && selectedHere ? <Tag>{uiText("已选中")}</Tag>
              : <span title={reference?.name}>{reference?.name ?? uiText("纯文字")}</span>}
        </div>
        {!comparing && !blocked ? <footer>
          {adjusted.includes(item) || (item.story_id && !items.some(row => id(row) === item.story_id && story(row) === id(row)))
            ? <span>{current?.name}</span>
            : <Select disabled={locked || (!item.adopted && !selectedHere && !configuring.includes(value))} aria-label={uiText("{{name}}的故事身份", { name: name(item) })} placeholder={uiText("请选择故事身份")}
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
