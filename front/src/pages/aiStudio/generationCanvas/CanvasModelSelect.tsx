import { Select, type SelectProps } from 'antd'
import { useCallback, useEffect, useRef, useState } from 'react'
import { StudioGenerationCanvasesService as Canvases, type CanvasModelOptionPage, type ModelCategoryKey } from '../../../services/generated'
import { useUiText } from '../../../uiText'

type Query = Parameters<typeof Canvases.canvasModelOptions>[0]
type Props = Omit<SelectProps<string | number>, 'options' | 'onChange'> & {
  category: ModelCategoryKey
  purpose?: Query['purpose']
  modelName?: string | null
  onChange: (modelId?: string) => void
}

/** Query filtered summaries only while browsing; the bound model label is read separately. */
export function CanvasModelSelect({ category, purpose, modelName, onChange, ...selectProps }: Props) {
  const uiText = useUiText()
  const [open, setOpen] = useState(false)
  const [search, setSearch] = useState('')
  const [page, setPage] = useState<CanvasModelOptionPage>()
  const [loading, setLoading] = useState(false)
  const [failed, setFailed] = useState(false)
  const keepOpen = useRef(false)
  const request = useRef<ReturnType<typeof Canvases.canvasModelOptions>>()
  const q = search.trim().slice(0, 255)
  const read = useCallback((cursor?: string) => {
    if (request.current) return
    setLoading(true); setFailed(false)
    const pending = Canvases.canvasModelOptions({ category, purpose, q, cursor })
    request.current = pending
    void pending.then(response => {
      if (request.current !== pending) return
      const data = response.data
      if (!data) throw new Error('Missing canvas model options')
      setPage(previous => cursor && previous ? {
        ...data, items: [...previous.items, ...data.items.filter(item => !previous.items.some(model => model.id === item.id))],
      } : data)
    }).catch(() => { if (request.current === pending) setFailed(true) })
      .finally(() => { if (request.current === pending) { request.current = undefined; setLoading(false) } })
  }, [category, purpose, q])

  useEffect(() => {
    if (!open) return
    setPage(undefined); setLoading(true); setFailed(false)
    const timer = window.setTimeout(() => read(), q ? 180 : 0)
    return () => {
      window.clearTimeout(timer)
      request.current?.cancel()
      request.current = undefined
    }
  }, [open, q, read])

  const options: { value: string | number; label: string; disabled?: boolean }[] =
    page?.items.map(model => ({ value: model.id, label: model.name })) || []
  if (page?.next_cursor || failed) options.push({ value: 0, disabled: loading,
    label: failed ? uiText("重试读取模型") : uiText("加载更多模型") })

  return <Select<string | number> {...selectProps} open={open} title={modelName ?? undefined} loading={open && loading}
    showSearch={{ searchValue: search, onSearch: setSearch, filterOption: false }}
    onOpenChange={visible => {
      if (!visible && keepOpen.current) { keepOpen.current = false; return }
      setOpen(visible)
      if (!visible) setSearch('')
    }}
    labelRender={({ label, value }) => modelName ?? label ?? value}
    notFoundContent={loading ? uiText("正在读取模型") : failed ? uiText("模型列表读取失败") : uiText("没有符合条件的模型")}
    options={options}
    onSelect={value => {
      if (typeof value === 'string') { onChange(value); return }
      // Ant Select closes a single-choice popup on selection. Pagination stays open.
      keepOpen.current = true
      read(page?.next_cursor ?? undefined)
    }} onClear={() => onChange(undefined)} />
}
