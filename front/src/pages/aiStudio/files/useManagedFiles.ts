import type { FileFiltersValue } from './components/FileFilters'
import { uiText, useUiText } from '../../../uiText'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { StudioFilesService, type FileRead } from '../../../services/generated'
import api from '../../../services/aiStudioApi'

export type FileEntry = Omit<FileRead, 'tags'> & { tags: string[]; createdAt?: string }
export const DEMO_MODE = import.meta.env.VITE_USE_MOCK === 'true'
const normalize = (items: FileRead[]): FileEntry[] => {
  if (!Array.isArray(items) || items.some(file => !file || typeof file.id !== 'string' || !file.id)) throw new Error(uiText("文件列表响应无效"))
  return items.map(file => ({ ...file, name: typeof file.name === 'string' ? file.name : '', tags: [...new Set((Array.isArray(file.tags) ? file.tags : []).filter(tag => typeof tag === 'string' && tag.trim()))] }))
}

/** Reads bounded search rounds. Refresh commits atomically so failures preserve the old list. */
export function useManagedFiles({ query, tag, fileType, projectId: chosenProject, chapterId, chapterTitle, usageStatus, ranges, canvasId }: FileFiltersValue, onReset: (restore?: boolean) => void,
  fixedProject?: string, refreshKey = 0) {
  const projectId = fixedProject ?? chosenProject
  useUiText()
  const { generatedFrom, generatedUntil, minSizeBytes, maxSizeBytes } = ranges ?? {}
  // 仅筛选条件决定选择范围，排序、翻页与刷新只改变展示。
  const scope = useMemo(() => ({
    projectId, chapterTitle, chapterId, canvasId, fileType, search: query, tag,
    generatedFrom, generatedUntil, minSizeBytes, maxSizeBytes,
    ...(usageStatus === 'unselected' || usageStatus === 'deleted_card'
      ? { shortcut: usageStatus } as const : { usageStatus }),
  }), [projectId, chapterTitle, chapterId, canvasId, fileType, query, tag,
    generatedFrom, generatedUntil, minSizeBytes, maxSizeBytes, usageStatus])
  const [batchMode, setBatchMode] = useState(false)
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set())
  const [selecting, setSelecting] = useState(false)
  const [selectionFailed, setSelectionFailed] = useState(false)
  const selection = useRef<ReturnType<typeof StudioFilesService.fileSelection>>()
  useLayoutEffect(() => {
    setSelectedIds(new Set())
    setSelecting(false)
    setSelectionFailed(false)
    return () => {
      selection.current?.cancel()
      selection.current = undefined
    }
  }, [scope, batchMode])
  useLayoutEffect(() => setBatchMode(false), [scope])
  async function selectAll() {
    if (selection.current) return
    const pending = StudioFilesService.fileSelection(scope)
    selection.current = pending
    setSelecting(true)
    setSelectionFailed(false)
    try {
      const { data } = await pending
      if (!Array.isArray(data) || data.some(id => typeof id !== 'string' || !id)) throw new Error()
      if (selection.current === pending) setSelectedIds(new Set(data))
    } catch {
      if (selection.current === pending) setSelectionFailed(true)
    } finally {
      if (selection.current === pending) {
        selection.current = undefined
        setSelecting(false)
      }
    }
  }
  const [files, setFiles] = useState<FileEntry[]>([])
  const [tags, setTags] = useState<string[]>([])
  const [total, setTotal] = useState<number>()
  const [scanned, setScanned] = useState(0)
  const [more, setMore] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<'' | 'load' | 'refresh'>('')
  const cursor = useRef({ page: 0, scanned: 0, more: true })
  const epoch = useRef(0)
  const working = useRef(false)
  const request = useRef<ReturnType<typeof StudioFilesService.listFilesApiApiV1StudioFilesGet>>()
  const reset = useRef(onReset)
  reset.current = onReset
  const filtered = Boolean(query || tag)
  // A completed upload or queued observer may invoke a previous filter's callback.
  const activeLoad = useRef<(refresh?: boolean, restore?: boolean) => Promise<void>>()
  const load = useCallback(async (refresh = false, restore = false): Promise<void> => {
    if (activeLoad.current !== load) return
    if (working.current || (!refresh && !cursor.current.more)) return
    working.current = true
    setBusy(true)
    const generation = epoch.current
    let next = refresh ? { page: 0, scanned: 0, more: true } : { ...cursor.current }
    let collected: FileEntry[] = []
    let matched = 0
    let latestTotal: number | undefined
    try {
      const demo = DEMO_MODE && !projectId ? normalize(await api.files.list()).filter(item => !fileType || item.type === fileType) : undefined
      // On return replay only the pages already requested, including explicit search rounds.
      const limit = restore ? cursor.current.page : demo && filtered ? 4 : 1
      for (let round = 0; round < limit && next.more; round++) {
        const pending = demo ? undefined : StudioFilesService.listFilesApiApiV1StudioFilesGet({ ...scope, page: next.page + 1, pageSize: 24, order: 'updated_at', isDesc: true, ...ranges })
        request.current = pending
        const data = demo ? { items: demo.slice(next.page * 24, (next.page + 1) * 24), pagination: { total: demo.length } } : (await pending)?.data
        if (generation !== epoch.current) return
        if (!data) throw new Error(uiText("缺少文件列表"))
        const items = normalize(data.items)
        latestTotal = data.pagination?.total
        next = { page: next.page + 1, scanned: next.scanned + items.length, more: items.length > 0 && (latestTotal === undefined ? items.length === 24 : (next.page + 1) * 24 < latestTotal) }
        setTags(previous => [...new Set([...previous, ...items.flatMap(file => file.tags)])].sort())
        const pageMatches = demo ? items.filter(file => (!query || file.name.toLocaleLowerCase().includes(query.toLocaleLowerCase()) || file.tags.some(value => value.toLocaleLowerCase().includes(query.toLocaleLowerCase()))) && (!tag || file.tags.includes(tag))) : items
        collected.push(...pageMatches)
        matched += pageMatches.length
        if (!refresh) {
          const matches = collected
          collected = []
          setFiles(previous => [...new Map([...previous, ...matches].map(file => [file.id, file])).values()])
          cursor.current = { ...next }
          setScanned(next.scanned)
          setMore(next.more)
          setTotal(latestTotal)
        }
        if ((!restore && matched >= 24) || (!refresh && !filtered)) break
      }
      if (refresh) {
        setFiles([...new Map(collected.map(file => [file.id, file])).values()])
        cursor.current = next
        setScanned(next.scanned)
        setMore(next.more)
        setTotal(latestTotal)
        reset.current(restore)
      }
      setError('')
    } catch {
      if (generation === epoch.current) setError(refresh ? 'refresh' : 'load')
    } finally {
      if (generation === epoch.current) { working.current = false; setBusy(false) }
    }
  }, [scope, query, tag, filtered, projectId, ranges, fileType])
  useEffect(() => { setTags([]) }, [projectId])
  useLayoutEffect(() => {
    activeLoad.current = load
    const generation = ++epoch.current
    request.current?.cancel()
    working.current = false
    cursor.current = { page: 0, scanned: 0, more: true }
    setError('')
    setFiles([]); setScanned(0); setTotal(undefined); setMore(true)
    reset.current()
    void load()
    return () => { activeLoad.current = undefined; epoch.current = generation + 1; request.current?.cancel() }
  }, [load, refreshKey])
  const countLabel = filtered
    ? more ? uiText("已找到 {{length}} 项 · 已检查 {{scanned}} 项", { length: files.length, scanned }) : uiText("共 {{length}} 个文件", { length: files.length })
    : uiText("已加载 {{length}}{{value2}} 个文件", { length: files.length, value2: total === undefined ? '' : uiText(" / 共 {{total}}", { total }) })

  const emptyLabel = filtered || ranges || usageStatus || fileType || chosenProject || chapterId || chapterTitle || canvasId ? more ? uiText("当前已检查范围内暂无匹配") : uiText("无匹配文件") : uiText("暂无文件")
  const updateUsage = useCallback((id: string, status: FileRead['usage_status']) => {
    setFiles(previous => previous.map(file => file.id === id ? { ...file, usage_status: status } : file))
  }, [])
  return { batchMode, setBatchMode, selectedIds, setSelectedIds, selectAll, selecting, selectionFailed,
    files, updateUsage, tags, countLabel, emptyLabel, more, busy, error, filtered, load }
}
