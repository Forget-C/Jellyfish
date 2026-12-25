import { useState } from 'react'
import { Button, Image, Select, Space } from 'antd'
import type { CandidateReference } from '../../../../services/generated'
import { useUiText } from '../../../../uiText'
import { buildFileDownloadUrl } from '../utils'
import { FileLibraryImagePicker } from './FileLibraryImagePicker'

const purposes = {
  appearance: '外貌', role: '角色要求', look: '造型', costume_prop: '服装道具', other: '其他参考',
}

/** 提示词与提交均按可见列表排序，不受图片加载次序影响。 */
export function referencePrompt(references: CandidateReference[]) {
  return references.map((item, index) => '参考图 ' + (index + 1) + '：' + purposes[item.purpose])
}

export function CandidateReferences({ projectId, value, disabled, onChange }: {
  projectId?: string
  value: CandidateReference[]
  disabled?: boolean
  onChange?: (items: CandidateReference[]) => void
}) {
  const t = useUiText()
  const [picking, setPicking] = useState(false)
  const move = (index: number, delta: number) => {
    const next = [...value]
    const [item] = next.splice(index, 1)
    next.splice(index + delta, 0, item)
    onChange?.(next)
  }
  if (!onChange && !value.length) return null
  return <section className="space-y-2">
    <strong>{t('参考图片')} · {value.length}</strong>
    {value.map(({ file_id, purpose }, index) => {
      const number = { number: index + 1 }
      return <div key={file_id + '-' + index}><Space wrap>
        <Image width={64} alt={t('参考图 {{number}}', number)} src={buildFileDownloadUrl(file_id)} />
        <span>{index + 1}</span>
        {onChange ? <>
          <Select aria-label={t('参考图 {{number}} 用途', number)} style={{ minWidth: 128 }}
            disabled={disabled} value={purpose} options={Object.entries(purposes).map(([value, label]) => ({ value, label: t(label) }))}
            onChange={purpose => onChange(value.map((item, i) => i === index ? { ...item, purpose } : item))} />
          <Button aria-label={t('上移参考图 {{number}}', number)} disabled={disabled || !index}
            onClick={() => move(index, -1)}>{t('上移')}</Button>
          <Button aria-label={t('下移参考图 {{number}}', number)} disabled={disabled || index === value.length - 1}
            onClick={() => move(index, 1)}>{t('下移')}</Button>
          <Button aria-label={t('移除参考图 {{number}}', number)} disabled={disabled}
            onClick={() => onChange(value.filter((_, i) => i !== index))}>{t('移除')}</Button>
        </> : <span>{t(purposes[purpose])}</span>}
      </Space></div>
    })}
    {onChange && <div>
      <Button disabled={disabled} aria-expanded={picking} onClick={() => setPicking(!picking)}>
        {picking ? t('收起图片列表') : t('添加参考图')}
      </Button>
      {picking && <FileLibraryImagePicker projectId={projectId} currentScopeOnly disabled={!!disabled}
        onSelect={file_id => onChange([...value, { file_id, purpose: 'appearance' }])} />}
    </div>}
  </section>
}
