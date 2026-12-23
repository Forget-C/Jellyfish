import { ReviewReferences } from './ReviewReferences'
import { IdentityChanges, type IdentityActions } from './IdentityChanges'
import { ReferenceReader, type AutomaticReading } from './ReferenceReader'
import { useState } from 'react'
import { Button, Checkbox, Input, Select, Space } from 'antd'
import { SourceIdentities } from './SourceIdentities'
import type { SourceIdentity, SourceClassification, SourceSpan } from '../../../../services/generated'
import { useUiText } from '../../../../uiText'
import { sourceSlice } from '../../directing/sourceSelection'

const categories: SourceClassification['category'][] = [
  '剧情正文', '剧本结构', '背景设定', '拍摄要求', '连续性说明', '跨集说明', '待定事项', '文档信息',
]
const uses: NonNullable<SourceClassification['keep']> = ['故事身份', '场次划分', '对象提取', '分镜设计', '连续性']

export function SourceClassifications({ identityActions, reading, items, raw, span, onChange, locate, disabled, identities, onIdentities, background }: {
  identityActions: IdentityActions
  reading?: AutomaticReading | null
  background: (text: string) => void
  identities: SourceIdentity[]
  onIdentities: (items: SourceIdentity[], batch?: boolean) => void
  items: SourceClassification[]
  raw: string
  span?: SourceSpan
  onChange: (items: SourceClassification[], batch?: boolean) => void
  locate: (span: SourceSpan) => void
  disabled: boolean
}) {
  const uiText = useUiText()
  const [tab, setTab] = useState('内容分类')
  const [checked, setChecked] = useState<SourceClassification[]>([])
  const characters = Array.from(raw)
  const matches = (item: SourceClassification) =>
    !item.needs_review && item.end <= characters.length && characters.slice(item.start, item.end).join('') === item.excerpt
  const visible = items.filter(item => tab === '内容分类' || (tab === '待核对'
    ? item.question?.trim() || !matches(item)
    : item.keep?.includes('故事身份'))).sort((a, b) => a.start - b.start || a.end - b.end)

  const selectable = tab === '内容分类' && !identityActions.draft && items.length > 1
  const selected = items.filter(item => checked.includes(item) && matches(item))
  return <aside className="chapter-editor-explanations chapter-classifications" aria-label={uiText("理解结果")}>
    <Space wrap size={4}>
      {['待核对', '故事身份', '内容分类'].map(name => <Button key={name} size="small"
        aria-pressed={tab === name} type={tab === name ? 'primary' : 'text'}
        onClick={() => setTab(name)}>{uiText(name)}</Button>)}
    </Space>
    {tab === '内容分类' && <Button disabled={disabled || !span} onClick={() => {
      if (!span) return
      onChange([...items, { id: crypto.randomUUID(), ...span, excerpt: sourceSlice(raw, span),
        category: '待定事项', keep: [], exclude: [] }])
    }}>{uiText("分类所选原文")}</Button>}
    {selectable && !!selected.length && <Select aria-label={uiText('批量更改类别')}
      placeholder={uiText('批量更改类别')} value={undefined} disabled={disabled}
      options={categories.map(value => ({ value, label: uiText(value) }))}
      onChange={(category: SourceClassification['category']) => {
        onChange(items.map(item => selected.includes(item) ? { ...item, category, marker: undefined } : item), true)
        setChecked([])
      }} />}
    {tab === '待核对' && <ReviewReferences key={raw} empty={!visible.length} {...{ span, raw, identities, reading, locate, onIdentities }}
      disabled={disabled || !!identityActions.draft} />}
    {tab === '故事身份' && <IdentityChanges identities={identities} reading={reading} actions={identityActions} />}
    {tab === '故事身份' && <ReferenceReader identities={identities} raw={raw} reading={reading} />}
    {tab === '故事身份' && <SourceIdentities reading={reading} background={background} identities={identities} onChange={onIdentities}
      raw={raw} span={span} locate={locate} disabled={disabled || !!identityActions.draft} />}
    {tab === '故事身份' && !!visible.length && <p>{uiText("这里列出明确保留作故事身份依据的选段。")}</p>}
    {tab === '内容分类' && !visible.length && <p className="chapter-editor-meta">
      {uiText("选中原文中的词句后添加分类，同一处可多次选择。")}</p>}
    {visible.map(item => {
      const patch = (change: Partial<SourceClassification>) =>
        onChange(items.map(row => row.id === item.id ? { ...row, ...change } : row))
      const located = matches(item)
      return <section key={item.id} className="chapter-classification">
        <Space wrap>
          {selectable && <Checkbox disabled={disabled || !located} checked={selected.includes(item)}
            onChange={event => setChecked(event.target.checked ? [...selected, item] : selected.filter(row => row !== item))}>
            {uiText('选择分类')}
          </Checkbox>}
          <Button type="link" disabled={!located} onClick={() => locate(item)}>
            {uiText("第 {{start}}–{{end}} 字", { start: item.start + 1, end: item.end })}
          </Button>
          <Button type="text" danger disabled={disabled} onClick={() => onChange(items.filter(row => row.id !== item.id))}>
            {uiText("移除分类")}
          </Button>
        </Space>
        {item.marker && <strong>{item.marker}</strong>}
        <blockquote>{item.excerpt}</blockquote>
        {!located && <Button disabled={!span || disabled} onClick={() => span && patch({ ...span, needs_review: undefined, excerpt: sourceSlice(raw, span) })}>
          {uiText("原文已变，重新绑定选段")}
        </Button>}
        <Select aria-label={uiText("内容类别")} value={item.category} disabled={disabled || !located}
          options={categories.map(value => ({ value, label: uiText(value) }))} onChange={category => patch({ category, marker: undefined })} />
        <label>{uiText("适用范围")}
          <Input maxLength={1000} disabled={disabled || !located} value={item.scope ?? ''}
            onChange={event => patch({ scope: event.target.value || undefined })} />
        </label>
        {(['keep', 'exclude'] as const).map(key => {
          const label = key === 'keep' ? uiText("保留用途") : uiText("排除用途")
          return <label key={key}>{label}<Select mode="multiple" aria-label={label} placeholder={label}
            value={item[key]} disabled={disabled || !located} onChange={values => patch({ [key]: values })}
            options={uses.map(value => ({ value, label: uiText(value),
              disabled: item[key === 'keep' ? 'exclude' : 'keep']?.includes(value) }))} /></label>
        })}
        <Input aria-label={uiText("分类疑问")} placeholder={uiText("分类疑问")} maxLength={1000}
          disabled={disabled || !located} value={item.question ?? ''} onChange={event => patch({ question: event.target.value || undefined })} />
      </section>
    })}
  </aside>
}

/** 只在标记层合并交叠范围，编辑器仍保留每条独立决定。 */
export function ClassificationMarks({ raw, items }: { raw: string; items: SourceClassification[] }) {
  const text = Array.from(raw)
  const pieces = []
  let cursor = 0
  for (const item of [...items].sort((a, b) => a.start - b.start)) {
    if (item.needs_review || item.end <= cursor || item.end > text.length || text.slice(item.start, item.end).join('') !== item.excerpt) continue
    if (item.start > cursor) pieces.push(text.slice(cursor, item.start).join(''))
    pieces.push(<mark key={item.id}>{text.slice(Math.max(cursor, item.start), item.end).join('')}</mark>)
    cursor = item.end
  }
  return <>{pieces}{text.slice(cursor).join('')}{'\u200b'}</>
}
