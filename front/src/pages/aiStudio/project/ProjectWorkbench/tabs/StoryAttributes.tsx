import { useState } from 'react'
import { Button, Input, Modal } from 'antd'
import type { Attribute, StoryWrite, StoryFact } from '../../../../../services/generated'
import { useUiText } from '../../../../../uiText'

export type Definitions = Record<string, Attribute>
type Statement = NonNullable<StoryFact['statement']>
export const statements = { affirmed: '肯定', denied: '明确否定', disputed: '有冲突' }

type Props = {
  definitions: Definitions
  draft: StoryWrite
  update: (change: StoryWrite) => void
}

export function StoryAttributes({ definitions, draft, update }: Props) {
  const t = useUiText()
  const [query, search] = useState('')
  const kind = String(draft.attributes.kind ?? '')
  if (!kind) return null
  const fields = Object.entries(definitions).filter(([key, spec]) => spec.kinds?.includes(kind)
    && (spec.required || (spec.searchable && (key.includes(query.trim()) || t(spec.label).includes(query.trim())))))
  return <>
    <label>{t('检索专属属性')}<Input allowClear value={query} onChange={event => search(event.target.value)} /></label>
    {!fields.length && <small>{t('没有匹配的属性')}</small>}
    {fields.map(([key, spec]) => {
      const label = t(spec.label)
      const current = draft.attributes[key]
      const entries = Array.isArray(current) && current.length ? current : [String(current ?? '')]
      const states = entries.map((_, index) => draft.statements?.[key]?.[index] ?? 'affirmed')
      function write(values: string[], status: Statement[]) {
        const attributes = { ...draft.attributes }
        const next = { ...draft.statements }
        if (values.length && (values[0] || values.length > 1)) attributes[key] = spec.multiple ? values : values[0]
        else delete attributes[key]
        if (attributes[key] && status.some(item => item !== 'affirmed')) next[key] = status
        else delete next[key]
        update({ ...draft, attributes, statements: next, request_id: crypto.randomUUID() })
      }
      return <div key={key} className="story-property">
        <strong>{label}{spec.required && t('（必填）')}</strong>
        {entries.map((value, index) => {
          const name = spec.multiple ? label + ' ' + (index + 1) : label
          const invalid = (!value.trim() && (spec.required || entries.length > 1 || !!value))
            || (key === 'category' && /^(待定|tbd|pending)$/i.test(value.trim()))
          return <div key={index} className="story-property-row">
            <Input aria-label={name} aria-invalid={invalid} maxLength={255} value={value}
              onChange={event => write(entries.map((item, i) => i === index ? event.target.value : item), states)} />
            {!spec.required && <select aria-label={name + ' ' + t('状态')} disabled={!value}
              value={states[index]} onChange={event => write(entries, states.map((item, i) =>
                i === index ? event.target.value as Statement : item))}>
              {Object.entries(statements).map(([code, title]) => <option key={code} value={code}>{t(title)}</option>)}
            </select>}
            {spec.multiple && entries.length > 1 && <Button aria-label={t('移除') + name}
              onClick={() => write(entries.filter((_, i) => index !== i), states.filter((_, i) => index !== i))}>{t('移除')}</Button>}
            {invalid && <small role="alert">{name} · {t('请填写有效内容')}</small>}
          </div>
        })}
        {spec.multiple && <Button size="small" disabled={!entries[entries.length - 1]?.trim()}
          onClick={() => write([...entries, ''], [...states, 'affirmed'])}>{t('添加') + label}</Button>}
      </div>
    })}
  </>
}

export function KindPreview({ definitions, draft, facts, target, update, cancel }: Props & {
  facts: StoryFact[]
  target: string
  cancel: () => void
}) {
  const t = useUiText()
  const [choices, choose] = useState<Record<string, string>>({})
  const attributes: StoryWrite['attributes'] = { ...draft.attributes, kind: target || null }
  const next = { ...draft.statements }
  const retired = facts.filter(fact => {
    const scope = definitions[fact.field]?.kinds
    return scope?.length && !scope.includes(target)
  })
  for (const fact of retired) {
    delete attributes[fact.field]
    delete next[fact.field]
  }
  const retained = Object.entries(attributes).filter(([key]) => key !== 'kind')
    .map(([key, value]) => t(definitions[key]?.label ?? key) + ' · ' + value)
  const available = Object.entries(definitions).filter(([, spec]) => spec.kinds?.includes(target))
  let issue = ''
  for (const fact of retired) {
    const field = choices[fact.id]
    if (!field || field === 'remove') continue
    const value = String(fact.value)
    const state = fact.statement ?? 'affirmed'
    if (field === 'identification') {
      const note = [attributes.identification, t(definitions[fact.field].label) + '（' + t(statements[state]) + '）' + value]
        .filter(Boolean).join('；')
      if (note.length > 255) issue = t('辨识说明超过 255 字，请调整归类')
      attributes.identification = note
    } else if (definitions[field].multiple) {
      const current = attributes[field]
      const entries = Array.isArray(current) ? current : []
      attributes[field] = [...entries, value]
      next[field] = [...(next[field] ?? entries.map(() => 'affirmed' as const)), state]
    } else if (attributes[field]) {
      issue = t(definitions[field].label) + ' · ' + t('只能有一个值')
    } else {
      attributes[field] = value
      if (state !== 'affirmed') next[field] = [state]
    }
  }
  return <Modal open title={t('改类预览')} cancelText={t('取消改类')} okText={t('应用改类')} onCancel={cancel}
    okButtonProps={{ disabled: !!issue || retired.some(fact => !choices[fact.id]) }}
    onOk={() => update({ ...draft, request_id: crypto.randomUUID(), attributes, statements: next, dispositions: choices })}>
    <div className="story-preview">
      <p>{t('保留')} · {retained.join('、')}</p>
      {!!retired.length && <strong>{t('不再适用的属性')}</strong>}
      {retired.map(fact => <label key={fact.id}>
        {t(definitions[fact.field].label)} · {fact.value} · {t(statements[fact.statement ?? 'affirmed'])}
        <small>{t('原依据')} · {fact.decision_id}</small>
        <select aria-label={t('处理') + ' ' + fact.value} value={choices[fact.id] ?? ''}
          onChange={event => choose({ ...choices, [fact.id]: event.target.value })}>
          <option value="">{t('请选择处理方式')}</option>
          {available.filter(([, spec]) => !spec.required || fact.statement === 'affirmed')
            .map(([key, spec]) => <option key={key} value={key}>{t('归入')} · {t(spec.label)}</option>)}
          <option value="identification">{t('转入辨识说明')}</option>
          <option value="remove">{t('明确移除')}</option>
        </select>
      </label>)}
      {issue && <p role="alert">{issue}</p>}
      <small>{t('应用后仍需保存设定')}</small>
    </div>
  </Modal>
}
