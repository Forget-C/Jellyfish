import { useState } from 'react'
import { useUiText } from '../../../../uiText'
import { EditOutlined, SelectOutlined } from '@ant-design/icons'
import { Button, Input, Space, Tag, Tooltip } from 'antd'
import type { SourceExplanation, SourceSpan } from '../../../../services/generated'
import { selectionSpan, sourceSlice } from '../../directing/sourceSelection'

export const SOURCE_POLICY_VERSION = 2

export async function sourceVersion(text: string) {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
  return Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, '0')).join('')
}

function occurrences(raw: string, excerpt: string) {
  const matches: SourceSpan[] = []
  if (!excerpt) return matches
  for (let offset = raw.indexOf(excerpt); offset !== -1; offset = raw.indexOf(excerpt, offset + 1)) {
    const span = selectionSpan(raw, offset, offset + excerpt.length, true)
    if (span) matches.push(span)
  }
  return matches
}

function lineNumber(raw: string, offset: number) {
  return sourceSlice(raw, { start: 0, end: offset }).split(/\r\n?|\n/).length
}

export function SourceExplanationsEditor({ editing, onEdit, items, savedItems, version, rawText, disabled, onChange, expanded, onExpand, onLocate, onReselect }: {
  editing?: string
  onEdit: (id?: string) => void
  items: SourceExplanation[]
  savedItems: SourceExplanation[]
  version: string
  rawText: string
  disabled: boolean
  onChange: (items: SourceExplanation[]) => void
  expanded?: string
  onExpand: (id?: string, focus?: boolean) => void
  onLocate: (trigger: HTMLButtonElement, span?: SourceSpan) => void
  onReselect: (id: string, span?: SourceSpan) => void
}) {
  const uiText = useUiText()
  const [review, setReview] = useState<{ version: string; items: SourceExplanation[] }>()
  const viewed = review?.version === version ? review.items : []
  const markViewed = (id: string) => setReview({
    version, items: items.filter(item => item.id === id || viewed.includes(item)),
  })
  const openEditor = (id: string) => {
    markViewed(id)
    onEdit(id)
    onExpand(id, true)
  }
  const patch = (id: string, update: Partial<SourceExplanation>) =>
    onChange(items.map(item => item.id === id ? { ...item, policy_version: undefined, ...update } : item))
  const rows = items.map(item => {
    const excerpt = item.excerpt ?? ''
    const matches = occurrences(rawText, excerpt)
    const bound = version && item.source_version === version
      ? matches.find(span => span.start === item.start && span.end === item.end)
      : undefined
    const span = bound || (matches.length === 1 ? matches[0] : undefined)
    const confirmed = (!excerpt || !!span) && !!version && item.source_version === version && item.policy_version === SOURCE_POLICY_VERSION
    let location = uiText(excerpt ? '待定位' : '全章')
    if (span) {
      const first = lineNumber(rawText, span.start)
      const last = lineNumber(rawText, span.end - 1)
      location = uiText("第 {{range}} 行", { range: first === last ? first : `${first}–${last}` })
      if (matches.length > 1) location += uiText(" · 第 {{index}} 处", { index: matches.findIndex(match => match.start === span.start) + 1 })
    }
    return { item, span, confirmed, location, canConfirm: !!item.text.trim() && (!excerpt || !!span) }
  })
  const confirm = (one?: string) => onChange(rows.map(({ item, span }) => !one || item.id === one
    ? { ...item, start: span?.start, end: span?.end, source_version: version, policy_version: SOURCE_POLICY_VERSION }
    : item))

  const title = uiText("原文补充解释（{{count}}）", { count: items.length })
  return <>
    <div className="chapter-explanation-heading">
      <h2 tabIndex={-1}>{title}</h2>
    </div>
    {!items.length && <p className="chapter-editor-meta">{uiText("选中词句或全章，补充解释、项目背景或身份依据。")}</p>}
    {rows.map(({ item, span, confirmed, location, canConfirm }, index) => {
      const open = expanded === item.id
      const status = confirmed ? '已确认' : version && item.source_version === version && typeof item.policy_version === 'number'
        ? '需按文字表达边界复核' : span ? '含义待核对' : '待复核'
      const remove = () => { onChange(items.filter(row => row.id !== item.id)); onExpand(undefined) }
      const saved = savedItems.find(row => row.id === item.id)
      const comparison = saved && !confirmed && <dl className="chapter-explanation-comparison">
        <div><dt>{uiText("保存时的摘录")}</dt><dd>{saved.excerpt || uiText("全章")}</dd></div>
        <div><dt>{uiText("当前选段")}</dt><dd>{span ? sourceSlice(rawText, span) : item.excerpt ? uiText("请选择原文位置") : uiText("全章")}</dd></div>
      </dl>
      return <div className="chapter-explanation-row" key={item.id}>
        <div className="chapter-explanation-actions">
          <button type="button" className="chapter-explanation-summary" aria-expanded={open}
            onClick={() => {
              if (!open) markViewed(item.id)
              onEdit(undefined)
              onExpand(open ? undefined : item.id)
            }}>
            <span><strong>{location}</strong><Tag>{item.kind === 'normal' ? uiText("正常表述确认 · ") : ''}{uiText(status)}</Tag></span>
            <span className="chapter-explanation-preview">{item.text.trim() || uiText("待填写解释")}</span>
          </button>
          <Tooltip title={uiText("编辑解释")} trigger={['hover', 'focus']}>
            <Button type="text" className="chapter-editor-icon" aria-label={uiText("编辑解释 {{value1}}", { value1: index + 1 })} icon={<EditOutlined aria-hidden />}
              disabled={disabled} onClick={() => openEditor(item.id)} />
          </Tooltip>
        </div>
        {open && <div className="chapter-explanation-details chapter-explanation-reading">
          <div className="chapter-explanation-excerpt">
            {comparison || <blockquote>{item.excerpt || uiText("全章")}</blockquote>}
            <Tooltip placement="bottom" title={uiText("重新选段")} trigger={['hover', 'focus']}>
              <Button type="text" className="chapter-editor-icon" aria-label={uiText("重新选段 {{value1}}", { value1: index + 1 })}
                data-reselect-id={item.id} icon={<SelectOutlined aria-hidden />}
                disabled={disabled || !rawText.trim()} onClick={() => onReselect(item.id, span)} />
            </Tooltip>
          </div>
          {editing !== item.id ? <p>{item.text}</p> : <>
            <p className="chapter-editor-meta">{uiText("可说明称呼、叙事视点或有意留白。补写剧情请修改正文。路线、站位、遮挡和机位等拍摄安排请留给分镜设计，不作为原文证据。")}</p>
            <label>{uiText("补充解释")}
              <Input.TextArea data-explanation-editor aria-label={uiText("解释{{value1}}内容", { value1: index + 1 })} placeholder={uiText("说明原意、项目背景或身份依据")} value={item.text}
                autoSize={{ minRows: 2, maxRows: 8 }} disabled={disabled}
                onChange={event => patch(item.id, { text: event.target.value, source_version: item.excerpt ? item.source_version : '' })} />
            </label>
            <Space wrap>
              <Button disabled={disabled || !version || !canConfirm} onClick={() => confirm(item.id)}>{uiText("确认此解释")}</Button>
              <Button disabled={disabled} onClick={() => patch(item.id, {})}>{uiText("退出采用，保留待调整")}</Button>
            </Space>
          </>}
          <div className="chapter-explanation-footer">
            {(span || !item.excerpt) && <Button type="link" disabled={disabled} onClick={event => onLocate(event.currentTarget as HTMLButtonElement, span)}>{uiText("定位原文")}</Button>}
            {!confirmed && item.excerpt && item.kind !== 'normal' && <Button disabled={disabled}
              onClick={() => patch(item.id, { start: undefined, end: undefined, excerpt: '', source_version: '' })}>
              {uiText("转为全章背景")}</Button>}
            <Button type="text" danger disabled={disabled} onClick={event => {
              // The row is removed, so leave focus on the list heading.
              event.currentTarget.closest('aside')?.querySelector('h2')?.focus()
              remove()
            }}>{uiText("移除解释")}</Button>
          </div>
        </div>}
      </div>
    })}
    {items.length > 1 && <Button disabled={disabled || !version || rows.every(row => row.confirmed) || rows.some(row => !row.canConfirm || (!row.confirmed && !viewed.includes(row.item)))}
      onClick={() => confirm()}>{uiText("已查看，全部确认")}</Button>}
  </>
}
