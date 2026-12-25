import { FileRangeFilter, type FileRanges } from './FileRangeFilter'
import { FilePositionFilter } from './FilePositionFilter'
import { Button, Input, Select } from 'antd'
import { useUiText } from '../../../../uiText'
import type { FileRead, FileType } from '../../../../services/generated'

const largeBytes = 10 * 1024 * 1024
type UsageFilter = 'unselected' | 'deleted_card' | Exclude<FileRead['usage_status'], 'unknown' | null | undefined>
export type FileFiltersValue = { ranges?: FileRanges; usageStatus?: UsageFilter; search?: string; query?: string; tag?: string; fileType?: FileType; projectId?: string; chapterTitle?: string; chapterId?: string; canvasId?: string }

export function FileFilters({ value, tags, onChange, projectId }: {
  projectId?: string
  value: FileFiltersValue
  tags: string[]
  onChange: (filters: FileFiltersValue) => void
}) {
  const uiText = useUiText()
  return <>
    <Input.Search
      aria-label={uiText("搜索文件名或标签")} placeholder={uiText("搜索文件名或标签")}
      className="file-search" style={{ width: 'min(200px, 100%)' }} allowClear value={value.search ?? ''}
      onSearch={text => onChange({ ...value, search: text, query: text.trim() })}
      onChange={event => {
        const search = event.target.value
        onChange({ ...value, search, query: search ? value.query : '' })
      }}
    />
    <Select<string> aria-label={uiText("按标签筛选")} placeholder={uiText("按标签筛选")}
      style={{ width: 132 }} className="file-tag-filter" allowClear value={value.tag}
      options={tags.map(tag => ({ label: tag, value: tag }))} onChange={tag => onChange({ ...value, tag })} />
    <Select<FileType> aria-label={uiText("按类型筛选")} placeholder={uiText("按类型筛选")}
      style={{ width: 120 }} allowClear value={value.fileType} onChange={fileType => onChange({ ...value, fileType })}
      options={[{ value: 'image', label: uiText("图片") }, { value: 'video', label: uiText("视频") }, { value: 'audio', label: uiText("音频") }]} />
    {import.meta.env.VITE_USE_MOCK !== 'true' && <Select<UsageFilter | 'large'>
      aria-label={uiText("按使用状态筛选")} placeholder={uiText("按使用状态筛选")}
      popupMatchSelectWidth={224} style={{ width: 152 }} allowClear value={value.usageStatus}
      onChange={usageStatus => onChange(usageStatus === 'large'
        ? { ...value, usageStatus: 'unused', ranges: { ...value.ranges, minSizeBytes: Math.max(largeBytes, value.ranges?.minSizeBytes ?? 0) } }
        : { ...value, usageStatus })}
      options={[
        { value: 'unused', label: uiText("未使用") },
        { value: 'large', label: uiText("未使用大文件 ≥10 MiB"), disabled: (value.ranges?.maxSizeBytes ?? Infinity) < largeBytes },
        { value: 'history', label: uiText("仅历史使用") },
        { value: 'unselected', label: uiText("未选用历史成果") },
        { value: 'deleted_card', label: uiText("来源卡已删除") },
        { value: 'in_use', label: uiText("使用中") },
      ]} />}
    {import.meta.env.VITE_USE_MOCK !== 'true' && <FilePositionFilter value={value} onChange={onChange} projectId={projectId} />}
    {import.meta.env.VITE_USE_MOCK !== 'true' && <FileRangeFilter value={value.ranges}
      onChange={ranges => onChange({ ...value, ranges })} />}
    {(value.ranges || value.usageStatus || value.query || value.tag || value.fileType || value.projectId || value.chapterTitle || value.chapterId || value.canvasId) && <Button onClick={() => onChange({})}>{uiText("清除筛选")}</Button>}
  </>
}


export function FileUsageLabel({ status }: { status: FileRead['usage_status'] }) {
  const uiText = useUiText()
  if (!status) return null
  const labels = { unused: '未使用', history: '仅历史使用', in_use: '使用中', unknown: '使用情况未核清' }
  return <span className="text-xs truncate" title={uiText(labels[status])}>{uiText(labels[status])}</span>
}
