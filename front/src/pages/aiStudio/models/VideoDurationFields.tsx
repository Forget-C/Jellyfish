import { DeleteOutlined, PlusOutlined } from '@ant-design/icons'
import { Button, Form, Input, InputNumber, Select } from 'antd'
import { forwardRef, useImperativeHandle, useRef } from 'react'
import type { VideoModeDeclaration } from '../../../services/generated'
import { uiText } from '../../../uiText'

type DurationRules = NonNullable<VideoModeDeclaration['duration_by_resolution']>

export interface DurationRow {
  id: string
  resolution: string
  kind: 'range' | 'values'
  minimum?: number | null
  maximum?: number | null
  values?: string[]
}

export function durationRows(rules?: DurationRules) {
  return Object.entries(rules ?? {}).map(([resolution, duration]): DurationRow => Array.isArray(duration)
    ? { id: resolution, resolution, kind: 'values', values: duration.map(String) }
    : { id: resolution, resolution, kind: 'range', minimum: duration.min_seconds, maximum: duration.max_seconds })
}

export function durationRules(rows: DurationRow[]): DurationRules {
  return Object.fromEntries(rows.map(row => [row.resolution.trim(), row.kind === 'range'
    ? { min_seconds: row.minimum!, max_seconds: row.maximum! }
    : [...new Set(row.values!.map(Number))].sort((a, b) => a - b)]))
}

export function durationRulesChanged(rows: DurationRow[], baseline?: DurationRules) {
  if (durationIssue(rows)) return true
  const initialRows = durationRows(baseline)
  if (rows.length !== initialRows.length) return true
  const previous = durationRules(initialRows)
  return Object.entries(durationRules(rows)).some(([resolution, duration]) =>
    JSON.stringify(duration) !== JSON.stringify(previous[resolution]))
}

function durationIssue(rows: DurationRow[]) {
  const resolutions = new Set<string>()
  for (const [index, row] of rows.entries()) {
    const resolution = row.resolution.trim().toLowerCase()
    const error = (field: string, message: string) => ({ index, field, message: uiText(message) })
    if (!resolution || resolution.length > 20) return error('resolution', '请输入有效的分辨率（最多 20 字符）')
    if (resolutions.has(resolution)) return error('resolution', '同一分辨率只能配置一次')
    resolutions.add(resolution)
    if (row.kind === 'values') {
      if (!row.values?.length || row.values.some(item => !/^\d+$/.test(item) || !isPositiveSecond(Number(item)))) {
        return error('values', '请输入正整数秒')
      }
    } else {
      if (!isPositiveSecond(row.minimum)) return error('minimum', '请输入正整数秒')
      if (!isPositiveSecond(row.maximum)) return error('maximum', '请输入正整数秒')
      if (row.maximum < row.minimum) return error('maximum', '最长时长必须大于或等于最短时长')
    }
  }
}

function isPositiveSecond(value?: number | null): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0
}

interface DurationFieldsRef {
  nativeElement: HTMLDivElement | null
  focus: () => void
}

const DurationInput = forwardRef<DurationFieldsRef, {
  id?: string
  value?: DurationRow[]
  onChange?: (value: DurationRow[]) => void
}>(function DurationInput({ id, value = [], onChange }, ref) {
  const container = useRef<HTMLDivElement>(null)
  const nextId = useRef(0)
  const { status } = Form.Item.useStatus()
  const issue = status === 'error' ? durationIssue(value) : undefined
  useImperativeHandle(ref, () => ({
    nativeElement: container.current,
    focus: () => {
      const target = container.current?.querySelector<HTMLElement>('[aria-invalid="true"]') ?? container.current
      target?.focus()
    },
  }))
  return <div ref={container} id={id} tabIndex={-1} className="model-cap-duration">
    {value.map((row, index) => {
      const update = (changes: Partial<DurationRow>) => onChange?.(value.map(
        (item, itemIndex) => itemIndex === index ? { ...item, ...changes } : item,
      ))
      const invalid = (field: string) => issue?.index === index && issue.field === field
      return <div key={row.id} className="model-cap-duration-row">
        <Input aria-label={uiText('分辨率')} aria-invalid={invalid('resolution')}
          value={row.resolution} onChange={event => update({ resolution: event.target.value })} placeholder="720p" />
        <Select aria-label={uiText('时长规则')} value={row.kind} onChange={kind => update({ kind })}
          options={[{ value: 'range', label: uiText('时长范围') }, { value: 'values', label: uiText('指定时长') }]} />
        {row.kind === 'range'
          ? <div className="model-cap-duration-range">
            <InputNumber aria-label={uiText('最短时长（秒）')} aria-invalid={invalid('minimum')}
              placeholder={uiText('最短秒数')} value={row.minimum ?? null} onChange={minimum => update({ minimum })} />
            <span aria-hidden="true">–</span>
            <InputNumber aria-label={uiText('最长时长（秒）')} aria-invalid={invalid('maximum')}
              placeholder={uiText('最长秒数')} value={row.maximum ?? null} onChange={maximum => update({ maximum })} />
          </div>
          : <Select mode="tags" tokenSeparators={[',', '，']} value={row.values ?? []} onChange={values => update({ values })}
            aria-label={uiText('指定时长（秒）')} aria-invalid={invalid('values')} placeholder={uiText('输入秒数后按回车')} />}
        <Button type="text" icon={<DeleteOutlined />} aria-label={uiText('移除分辨率')}
          onClick={() => onChange?.(value.filter((_, itemIndex) => itemIndex !== index))} />
      </div>
    })}
    <Button type="dashed" icon={<PlusOutlined />} onClick={() => onChange?.([
      ...value, { id: 'new-' + nextId.current++, resolution: '', kind: 'range' },
    ])}>{uiText('添加分辨率')}</Button>
  </div>
})

export function VideoDurationFields({ mode, fallback }: { mode: string; fallback?: DurationRules }) {
  return <Form.Item name={['videoDurationRules', mode]} label={uiText('分辨率与时长')}
    getValueProps={value => ({ value: value ?? durationRows(fallback) })}
    rules={[{ validator: async (_, value?: DurationRow[]) => {
      const issue = durationIssue(value ?? [])
      if (issue) throw new Error(issue.message)
    } }]}>
    <DurationInput />
  </Form.Item>
}
