import { useEffect, useState } from 'react'
import { Button, Popover, Select, Spin } from 'antd'
import { StudioFilesService, type FilePositions } from '../../../../services/generated'
import { useUiText } from '../../../../uiText'
import type { FileFiltersValue } from './FileFilters'

type Props = {
  projectId?: string
  value: FileFiltersValue
  onChange: (filters: FileFiltersValue) => void
}

function PositionOptions({ projectId, value, onChange }: Props) {
  const uiText = useUiText()
  const [data, setData] = useState<FilePositions>()
  const [error, setError] = useState(false)
  useEffect(() => {
    const request = StudioFilesService.filePositions({ projectId })
    request.then(result => {
      if (!result.data) throw new Error()
      setData(result.data)
    }).catch(() => { if (!request.isCancelled) setError(true) })
    return () => request.cancel()
  }, [projectId])
  if (error) return <span role="alert">{uiText("位置读取失败，请重新打开")}</span>
  if (!data) return <Spin />
  const scope = projectId ?? value.projectId
  const projects = data.projects.map(p => ({ value: p.id, label: p.name + ' · ' + p.id }))
  const chapters = data.chapters.filter(c => !scope || c.project_id === scope).map(c => ({
    value: c.id, label: uiText("{{title}}（第{{index}}章）", { title: c.name, index: c.index }) + ' · ' + c.id,
  }))
  const canvases = data.canvases.filter(c => (!scope || c.project_id === scope)
    && (!value.chapterId || c.chapter_id === value.chapterId)).map(c => ({ value: c.id, label: c.name + ' · ' + c.id }))
  const field = (label: string, options: typeof projects, id: string | undefined, change: (next?: string) => void) =>
    <Select aria-label={label} placeholder={label} options={options} allowClear showSearch optionFilterProp="label"
      value={options.some(o => o.value === id) ? id : undefined} onChange={change} style={{ width: '100%' }}
      popupMatchSelectWidth={false} />
  return <div style={{ display: 'grid', gap: 8, width: 'min(310px, 75vw)', gridTemplateColumns: 'minmax(0, 1fr)' }}>
    {!projectId && field(uiText("按项目筛选"), projects, scope, next =>
      onChange({ ...value, projectId: next, chapterId: undefined, canvasId: undefined }))}
    {field(uiText("按章节精确筛选"), chapters, value.chapterId, chapterId =>
      onChange({ ...value, chapterId, chapterTitle: undefined, canvasId: undefined }))}
    {field(uiText("按画布筛选"), canvases, value.canvasId, canvasId =>
      onChange({ ...value, canvasId, chapterTitle: undefined }))}
    <small>{uiText("章节按实际登记和所属画布筛选，画布包含当前卡片用料与画布成果。")}</small>
  </div>
}

export function FilePositionFilter(props: Props) {
  const uiText = useUiText()
  const [open, setOpen] = useState(false)
  const { projectId, chapterId, canvasId } = props.value
  return <Popover trigger="click" open={open} onOpenChange={setOpen}
    content={<div>{open && <PositionOptions key={props.projectId} {...props} />}</div>}>
    <Button type={projectId || chapterId || canvasId ? 'primary' : 'default'}>{uiText("筛选位置")}</Button>
  </Popover>
}
