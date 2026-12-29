import { useState } from 'react'
import { Button, Input, Modal, Select } from 'antd'
import { useUiText } from '../../../../uiText'

export type FileRanges = {
  order?: 'generated_at' | 'size_bytes'
  isDesc?: boolean
  generatedFrom?: string
  generatedUntil?: string
  minSizeBytes?: number
  maxSizeBytes?: number
}

export function FileRangeFilter({ value, onChange }: {
  value?: FileRanges
  onChange: (ranges?: FileRanges) => void
}) {
  const uiText = useUiText()
  const [open, setOpen] = useState(false)
  const [sort, setSort] = useState('')
  const [invalid, setInvalid] = useState(false)
  const label = uiText('时间与大小')
  return <>
    <Button type={value ? 'primary' : 'default'} onClick={() => {
      setInvalid(false)
      setSort(value?.order ? value.order + (value.isDesc ? '-desc' : '-asc') : '')
      setOpen(true)
    }}>{label}</Button>
    <Modal open={open} title={label} width={380} footer={null} destroyOnHidden onCancel={() => setOpen(false)}>
      <form className="grid gap-3" onSubmit={event => {
        event.preventDefault()
        const fields = new FormData(event.currentTarget)
        const time = (key: string) => fields.get(key) ? new Date(fields.get(key) + 'Z').toISOString() : undefined
        const size = (key: string) => fields.get(key) ? Number(fields.get(key)) : undefined
        const generatedFrom = time('from'), generatedUntil = time('until')
        const minSizeBytes = size('min'), maxSizeBytes = size('max')
        if ((generatedFrom && generatedUntil && generatedFrom > generatedUntil)
          || (minSizeBytes !== undefined && maxSizeBytes !== undefined && minSizeBytes > maxSizeBytes)) {
          setInvalid(true)
          return
        }
        const next: FileRanges = { generatedFrom, generatedUntil, minSizeBytes, maxSizeBytes }
        if (sort) {
          next.order = sort.startsWith('size_bytes') ? 'size_bytes' : 'generated_at'
          next.isDesc = sort.endsWith('-desc')
        }
        onChange(Object.values(next).some(v => v !== undefined) ? next : undefined)
        setOpen(false)
      }}>
        <small>{uiText('按完整生成输出登记时间（UTC）筛选。包含边界，未知值不参与对应范围筛选。')}</small>
        <Select aria-label={uiText('文件排序')} value={sort} onChange={setSort} options={[
          { value: '', label: uiText('最近更新优先') },
          { value: 'generated_at-desc', label: uiText('生成时间降序') },
          { value: 'generated_at-asc', label: uiText('生成时间升序') },
          { value: 'size_bytes-desc', label: uiText('文件大小降序') },
          { value: 'size_bytes-asc', label: uiText('文件大小升序') },
        ]} />
        <label>{uiText('生成起始时间')}<Input name="from" type="datetime-local" step={1} defaultValue={value?.generatedFrom?.slice(0, 19)} /></label>
        <label>{uiText('生成结束时间')}<Input name="until" type="datetime-local" step={1} defaultValue={value?.generatedUntil?.slice(0, 19)} /></label>
        <label>{uiText('最小字节数')}<Input name="min" type="number" min={0} max={Number.MAX_SAFE_INTEGER} defaultValue={value?.minSizeBytes} /></label>
        <label>{uiText('最大字节数')}<Input name="max" type="number" min={0} max={Number.MAX_SAFE_INTEGER} defaultValue={value?.maxSizeBytes} /></label>
        {invalid && <span role="alert">{uiText('下限不能大于上限')}</span>}
        <Button htmlType="submit" type="primary">{uiText('应用筛选')}</Button>
      </form>
    </Modal>
  </>
}
