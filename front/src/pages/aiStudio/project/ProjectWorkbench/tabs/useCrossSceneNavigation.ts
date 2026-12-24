import { Grid } from 'antd'
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { CrossSceneItem, CrossSceneOverview, DraftRead } from '../../../../../services/generated'

type Browse = {
  search?: string; kind?: string; scene?: string; status?: string; image?: string; update?: string
  member?: string; detail?: boolean; expandedDetail?: boolean; task?: string | null; group?: string; groupIndex?: number; memberIndex?: number; expanded?: string[]
}

function readBrowse(key: string): Browse {
  try { return JSON.parse(localStorage.getItem(key) || '{}') ?? {} } catch { return {} }
}

export const storyGroupKey = (kind: CrossSceneItem['candidate']['kind'], story: string) => 'story:' + kind + ':' + story

const kindOrder = ['character', 'scene', 'prop']
export const compareName = (name: string) => name.trim().replace(/\u3000/g, ' ').replace(/[\uFF01-\uFFEF]+/g, value => value.normalize('NFKC'))
  .replace(/[A-Z]/g, value => value.toLowerCase())

/** 全场清单将更新作为候选返回，主图失效也可能覆盖更新原因，正式关系以本场已采用对象为准。 */
export const updateSource = (draft: DraftRead, row: CrossSceneItem) => row.adopted ? undefined :
  draft.contexts?.[row.scene_id]?.objects?.find(obj => obj.id === row.candidate.id)

/** 同名仅提供核对入口。选项以身份和形象 ID 区分，已暂存的人工归属优先。 */
export function identitySuggestions(draft: DraftRead, row: CrossSceneItem) {
  const candidate = row.candidate
  if (row.match_ids?.length || row.adopted || row.read_only || updateSource(draft, row) ||
    draft.candidate_edits?.[row.scene_id]?.items[candidate.id]?.story_id ||
    (row.story_id && row.story_id !== candidate.id && row.story_id !== candidate.suggested_story_id)) return []
  const seen = new Set<string>()
  const options = draft.scenes.flatMap(scene => (draft.contexts?.[scene.id]?.objects ?? []).flatMap(obj => {
    const story = obj.story_id || obj.id
    const appearance = obj.appearance_id || 'default'
    const key = JSON.stringify([story, appearance])
    if (obj.kind !== candidate.kind || seen.has(key) || scene.id === row.scene_id ||
      (story !== candidate.suggested_story_id && compareName(obj.name) !== compareName(candidate.name))) return []
    seen.add(key)
    return [{ story, appearance, scene, obj, key }]
  }))
  return options.length > 1 || !row.story_id ? options : []
}

/** 普通安全候选会以自己的 ID 作为默认值，同名不能作为归并身份的依据。 */
export function objectGroups(items: CrossSceneItem[], draft: DraftRead,
  names: Record<string, string> = {}, stories: Record<string, string> = {}) {
  const linked = new Set(items.filter(row => row.story_id && row.story_id !== row.candidate.id).map(row => row.story_id))
  const groups = new Map<string, { key: string; kind: CrossSceneItem['candidate']['kind']; name: string;
    confirmed: boolean; members: CrossSceneItem[]; pending: boolean; label: string }>()
  const labels = new Map<string, number>()
  const sequence = new Map(draft.scenes.map((scene, index) => [scene.id, index]))
  for (const row of [...items].sort((a, b) => sequence.get(a.scene_id)! - sequence.get(b.scene_id)!)) {
    const { kind, id } = row.candidate
    const confirmed = row.adopted || id in stories || linked.has(row.story_id) ||
      !!draft.candidate_edits?.[row.scene_id]?.items[id]?.story_id || !!updateSource(draft, row)
    const target = stories[id] ?? draft.candidate_edits?.[row.scene_id]?.items[id]?.story_id ?? row.story_id ?? id
    const name = names[target] || (confirmed && draft.story_names?.[target]) || row.candidate.name
    const label = kind + ':' + compareName(name)
    // 身份已知的待匹配项仍需独立进入选择页，不占用已有组的确认进度。
    const key = row.match_ids?.length ? 'match:' + id : storyGroupKey(kind, target)
    let group = groups.get(key)
    if (!group) {
      group = { key, kind, name, confirmed: confirmed && !row.match_ids?.length, members: [], pending: false, label }
      groups.set(key, group)
      labels.set(label, (labels.get(label) ?? 0) + 1)
    }
    group.pending ||= !row.match_ids?.length && !row.adopted && !updateSource(draft, row)
    group.members.push(row)
  }
  return [...groups.values()].map(group => ({ ...group,
    count: new Set(group.members.map(item => item.scene_id)).size,
    first: labels.get(group.label)! > 1 ? draft.scenes.findIndex(scene => scene.id === group.members[0].scene_id) + 1 : 0,
  })).sort((a, b) => Number(b.pending) - Number(a.pending) || kindOrder.indexOf(a.kind) - kindOrder.indexOf(b.kind))
}

type NavigationProps = {
  projectId: string; chapterId: string; draft: DraftRead; review?: CrossSceneOverview
  focusId?: string; names: Record<string, string>; additions: CrossSceneItem[]
  stories: Record<string, string>
  confirming: boolean
  inUse: (item: CrossSceneItem) => boolean
  imageState: (item: CrossSceneItem) => string
  pendingUpdate: (item: CrossSceneItem) => boolean
  appearanceName: (item: CrossSceneItem) => string | undefined
}

const emptyMembers: CrossSceneItem[] = []
const id = (row: CrossSceneItem) => row.candidate.id

/** 分组顺序和阅读位置只随当前草稿恢复，显式定位优先。 */
export function useCrossSceneNavigation({ projectId, chapterId, draft, review, focusId, names, additions, stories, confirming, inUse, imageState, pendingUpdate, appearanceName }: NavigationProps) {
  const items = review?.items ?? []
  const browseKey = 'storyboard-cross:' + JSON.stringify([projectId, chapterId, draft.id])
  const [saved] = useState(() => focusId ? {} as Browse : readBrowse(browseKey))
  const [openedId, setOpenedId] = useState(saved.expandedDetail ? saved.member : undefined)
  const setDetail = (row?: CrossSceneItem) => setOpenedId(row && id(row))
  const [selectedOnly, setSelectedOnly] = useState(false)
  const [placement, setPlacement] = useState<{ source: string; moved: string; filter: string }>()
  const mobile = !Grid.useBreakpoint().md
  const [switching, setSwitching] = useState(false)
  const switchButton = useRef<HTMLButtonElement>(null)
  useEffect(() => { if (!mobile) setSwitching(false) }, [mobile])
  const [expanded, setExpanded] = useState<string[]>(saved.expanded ?? [])
  const [member, setMember] = useState(focusId ?? saved.member)
  const [search, setSearch] = useState(saved.search ?? '')
  const [kind, setKind] = useState(saved.kind ?? '')
  const [scene, setScene] = useState(saved.scene ?? '')
  const [status, setStatus] = useState(saved.status === '已采用' ? '已确认' : saved.status === '待采用' ? '待确认'
    : saved.status === '已确认' || saved.status === '待确认' || saved.status === '待匹配' || saved.status === '有归属建议' ? saved.status : '')
  const [image, setImage] = useState(saved.image ?? '')
  const [update, setUpdate] = useState(saved.update ?? '')
  const initialFocus = useRef(focusId ?? saved.member)
  const list = useRef<HTMLElement | null>(null)
  const panel = useRef<HTMLDivElement>(null)
  const anchor = useRef(saved)
  // 草稿先于对象总览到达，直到两者修订一致才消费整理完成事件。
  const priorOrganizations = useRef(draft.organization_tasks)
  const organized = Object.entries(priorOrganizations.current ?? {}).some(([key, status]) =>
    status === 'running' && !draft.organization_tasks?.[key])
  const follow = organized && anchor.current.detail ? anchor.current.member : undefined
  const detail = items.find(row => id(row) === (openedId ?? follow))
  const restored = useRef(false)
  const [lostMember, setLostMember] = useState(false)
  const listTop = useRef(0)
  // 窄屏弹窗的导航节点在打开后才挂载，按实际节点恢复批量中的临时位置。
  const attachList = useCallback((node: HTMLElement | null) => {
    list.current = node
    if (node) node.scrollTop = listTop.current
  }, [])
  const detailTops = useRef(new Map<string, number>())
  const overviewTop = useRef(0)
  const rememberTop = (area: string, top: number) => {
    if (area === ':list') listTop.current = top
    if (!restored.current || selectedOnly || confirming) return
    if (area === ':panel' && anchor.current.detail) {
      area = ':detail'
      detailTops.current.set(JSON.stringify([anchor.current.member, anchor.current.task]), top)
    }
    if (area === ':panel') overviewTop.current = top
    try { localStorage.setItem(browseKey + area, String(top)) } catch { /* 存储不可用时仍可浏览。 */ }
  }
  const allGroups = objectGroups(items, draft, names, stories)
  const pendingGroups = allGroups.filter(group => group.pending)
  const query = compareName(search)
  const matches = new Set(items.filter(item => {
    if (selectedOnly && !additions.includes(item)) return false
    if (kind && item.candidate.kind !== kind || scene && item.scene_id !== scene) return false
    if (status === '待匹配') {
      if (!item.match_ids?.length) return false
    } else if (status === '待确认' && item.match_ids?.length) return false
    else if (status === '有归属建议') {
      if (!identitySuggestions(draft, item).length) return false
    } else if (status && (status === '已确认') !== inUse(item)) return false
    if (image && image !== imageState(item)) return false
    if (update && (update === '有更新') !== pendingUpdate(item)) return false
    const story = stories[id(item)] ?? item.story_id ?? id(item)
    return !query || [item.candidate.name, names[story] ?? draft.story_names?.[story], appearanceName(item)]
      .some(value => value && compareName(value).includes(query))
  }))
  const filtering = selectedOnly || !!(kind || scene || status || image || update || query)
  // 确认后保留原有显示顺序。
  const filter = JSON.stringify([kind, scene, status, image, update, search, selectedOnly])
  const order = useRef<{ filter: string; ranks: Map<string, number>; active?: string }>()
  const previousOrder = order.current
  const parents = useRef(new Set<string>())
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
  const pending = filtered.filter(group => group.members.some(row => matches.has(row) && !row.match_ids?.length && !inUse(row)))
  const active = member ?? (previousOrder?.filter === filter ? previousOrder.active : undefined)
  const retainedGroup = previousOrder?.filter === filter && previousOrder.active && allGroups.find(group => group.members.some(row =>
    id(row) === active && previousOrder.ranks.get(active) === previousOrder.ranks.get(previousOrder.active!)))
  const matchesFilter = status === '待确认' && retainedGroup ? allGroups.filter(group => filtered.includes(group) || group === retainedGroup) : filtered
  const outside = !selectedOnly && detail && allGroups.find(group => !matchesFilter.includes(group) &&
    group.members.some(row => id(row) === id(detail)))
  const groups = outside ? allGroups.filter(group => group === outside || matchesFilter.includes(group)) : matchesFilter
  const missing = !!active && !items.some(row => id(row) === active)
  const fallback = missing && (groups.find(group => group.key === anchor.current.group) ??
    groups[Math.min(anchor.current.groupIndex ?? 0, groups.length - 1)])
  const current = groups.find(group => group.members.some(item => id(item) === active)) || fallback || groups[0]
  useLayoutEffect(() => {
    // 草稿先于总览刷新，不能让新旧数据拼成的过渡分组覆盖浏览顺序。
    if (draft.revision !== review?.revision) return
    if (placement && placement.filter !== filter) setPlacement(undefined)
    const ranks = new Map<string, number>()
    const growing: string[] = []
    allGroups.forEach((group, index) => {
      if (group.members.length > 1) {
        if (!parents.current.has(group.key) && group.members.some(row => order.current?.ranks.has(id(row)))) growing.push(group.key)
        parents.current.add(group.key)
      }
      ranks.set(group.key, index)
      group.members.forEach(row => ranks.set(id(row), index))
    })
    priorOrganizations.current = draft.organization_tasks
    if (follow && !openedId && detail) {
      setOpenedId(follow)
      setMember(follow)
    }
    if (growing.length && !organized) setExpanded(open => [...new Set([...open, ...growing])])
    order.current = { filter, ranks, active: current && id(current.members[0]) }
  }, [draft.revision, review?.revision, placement, filter, allGroups, draft.organization_tasks, follow, openedId, detail, organized, current])
  const groupMembers = current?.members ?? emptyMembers
  // 批量和临时查看筛选外成员各保留一层浏览位置。
  const snapshot = () => ({ ...anchor.current, order: order.current, listTop: listTop.current, panelTop: panel.current?.scrollTop ?? 0 })
  const original = useRef<ReturnType<typeof snapshot>>()
  const previousView = useRef<ReturnType<typeof snapshot>>()
  const rememberBrowse = () => { original.current = snapshot() }
  const inspectSelection = () => {
    previousView.current = snapshot()
    setSelectedOnly(true)
    setSearch('')
    setKind('')
    setScene('')
    setStatus('')
    setImage('')
    setUpdate('')
    setOpenedId(undefined)
    setMember(undefined)
  }
  const restoreBrowse = () => {
    previousView.current = original.current
    original.current = undefined
    returnToObjects()
  }
  const returnToObjects = () => {
    const previous = previousView.current
    if (!previous) return
    order.current = previous.order
    setSearch(previous.search ?? '')
    setKind(previous.kind ?? '')
    setScene(previous.scene ?? '')
    setStatus(previous.status ?? '')
    setImage(previous.image ?? '')
    setUpdate(previous.update ?? '')
    setExpanded(previous.expanded ?? [])
    setMember(previous.member)
    setOpenedId(previous.expandedDetail ? previous.member : undefined)
    setSelectedOnly(false)
  }
  useLayoutEffect(() => {
    if (review?.revision !== draft.revision) return
    const index = groupMembers.findIndex(row => id(row) === active)
    const memberIndex = index >= 0 ? index : missing ? Math.min(anchor.current.memberIndex ?? 0, groupMembers.length - 1) : 0
    const target = groupMembers[memberIndex]
    const key = target && id(target)
    const first = !restored.current
    if ((first || organized) && missing && (anchor.current.detail || focusId)) setLostMember(true)
    else if (!first && key !== anchor.current.member) setLostMember(false)
    const showingDetail = !!target && (groupMembers.length === 1 || detail === target)
    if (first && !focusId) {
      try {
        listTop.current = Number(localStorage.getItem(browseKey + ':list')) || 0
        if (list.current) list.current.scrollTop = listTop.current
        overviewTop.current = Number(localStorage.getItem(browseKey + ':panel')) || 0
        if (panel.current) panel.current.scrollTop = showingDetail
          ? saved.member === key && saved.task === target?.task_id ? Number(localStorage.getItem(browseKey + ':detail')) || 0 : 0
          : overviewTop.current
      } catch { /* 使用默认位置。 */ }
    }
    if (!first && showingDetail && (!anchor.current.detail || anchor.current.member !== key) && panel.current) {
      panel.current.scrollTop = detailTops.current.get(JSON.stringify([key, target?.task_id])) ?? 0
    }
    restored.current = true
    if (initialFocus.current || missing) {
      const card = key && document.getElementById('cross-object-' + key)
      if (!switching) {
        if (card && !first && !missing && anchor.current.group === current?.key && panel.current) {
          panel.current.scrollTop = overviewTop.current
          card.focus({ preventScroll: true })
          const bounds = panel.current.getBoundingClientRect()
          const rect = card.getBoundingClientRect()
          if (rect.bottom <= bounds.top || rect.top >= bounds.bottom) card.scrollIntoView({ block: 'nearest' })
        } else if (card) card.focus({ preventScroll: first && !focusId && !missing })
        else if (!showingDetail) (list.current ?? switchButton.current)?.focus()
      }
      initialFocus.current = undefined
    }
    // 筛选可能把当前组排除。后续核对和暂留以此时实际展示的成员为准。
    if (key && index < 0 && member) setMember(key)
    if (selectedOnly) return
    if (previousView.current) {
      listTop.current = previousView.current.listTop
      if (list.current) list.current.scrollTop = listTop.current
      if (panel.current) panel.current.scrollTop = previousView.current.panelTop
      previousView.current = undefined
    }
    anchor.current = { search, kind, scene, status, image, update, expanded,
      member: key, detail: showingDetail, expandedDetail: showingDetail && groupMembers.length > 1, task: target?.task_id, group: current?.key, groupIndex: groups.indexOf(current), memberIndex }
    if (confirming) return
    try { localStorage.setItem(browseKey, JSON.stringify(anchor.current)) } catch { /* 保留本次浏览位置。 */ }
  }, [review?.revision, draft.revision, groupMembers, active, missing, organized, focusId, detail, browseKey, saved,
    switching, current, member, selectedOnly, search, kind, scene, status, image, update, expanded, groups, confirming])
  const restoreMember = (key: string) => {
    initialFocus.current = key
    setMember(key)
  }
  const placeAfter = (original: CrossSceneItem | undefined, moved: CrossSceneItem) =>
    setPlacement(original ? { source: id(original), moved: id(moved), filter } : undefined)
  return {
    lostMember, returnToList: () => {
      setLostMember(false)
      if (mobile) setSwitching(true)
      else list.current?.focus({ preventScroll: true })
    },
    opened: detail, setDetail, parents: parents.current, allGroups, groups, outside, current, groupMembers, pending, pendingTotal: pendingGroups.length, matches, filtering,
    kind, setKind, search, setSearch, scene, setScene, status, setStatus, image, setImage, update, setUpdate,
    selectedOnly, inspectSelection, returnToObjects, rememberBrowse, restoreBrowse, expanded, setExpanded, setMember, restoreMember, placeAfter,
    mobile, switching, setSwitching, switchButton, list, attachList, panel, rememberTop,
  }
}
