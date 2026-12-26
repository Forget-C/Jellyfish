import { Button, Checkbox, Modal, Select, Space } from 'antd'
import { useState } from 'react'
import type { SourceAnalysisRequest, SourceClassification, SourceIdentity, SourceSpan } from '../../../../services/generated'
import { useUiText } from '../../../../uiText'
import type { AutomaticReading } from './ReferenceReader'

type Options = Pick<SourceAnalysisRequest, 'scope' | 'spans'>

export function analysisGaps(text: string[], items: SourceClassification[]) {
  const gaps: SourceSpan[] = []
  let cursor = 0
  for (const { start, end } of [...items.filter(row => !row.needs_review && !row.question?.trim()
    && text.slice(row.start, row.end).join('') === row.excerpt).sort((a, b) => a.start - b.start),
    { start: text.length, end: text.length }]) {
    let endOfGap = start
    while (cursor < endOfGap && !text[cursor].trim()) cursor++
    while (cursor < endOfGap && !text[endOfGap - 1].trim()) endOfGap--
    if (cursor < endOfGap) gaps.push({ start: cursor, end: endOfGap })
    cursor = Math.max(cursor, end)
  }
  return gaps
}

/** 在用户确认前只读当前文本与理解，关联证据随身份一并展示。 */
export function AnalysisScope({ raw, items, identities, reading, selected, disabled, submit }: {
  raw: string; items: SourceClassification[]; identities: SourceIdentity[]; reading: AutomaticReading
  selected?: SourceSpan; disabled: boolean; submit: (options: Options) => void
}) {
  const uiText = useUiText()
  const [open, setOpen] = useState(false)
  const [person, setPerson] = useState<string>()
  const [checked, setChecked] = useState<number[]>([])
  const text = Array.from(raw)
  const gaps = analysisGaps(text, items)
  const people = new Map<string, string>()
  const linked: SourceSpan[] = []
  for (const identity of identities.filter(row => !row.needs_review)) {
    people.set(identity.id, identity.name)
    if (identity.id !== person) continue
    linked.push(identity, ...identity.aliases?.filter(row => !row.needs_review) ?? [])
    for (const ref of identity.references ?? []) {
      if (!ref.needs_review) linked.push(ref, ...ref.evidence ?? [])
    }
  }
  for (const row of reading.identity_reading?.identities ?? []) {
    if (row.needs_review) continue
    people.set(row.id, row.name)
    if (row.id === person) linked.push(row, ...[...row.evidence ?? [], ...row.aliases ?? []].filter(item => !item.needs_review))
  }
  for (const row of reading.mentions ?? []) {
    if (row.needs_review) continue
    people.set(row.identity_id, row.name)
    if (row.identity_id === person || row.target === person && person) linked.push(row, ...row.clues ?? [])
  }
  for (const row of reading.source_mentions ?? []) {
    if (!person || row.needs_review) continue
    for (const candidate of row.candidates) {
      if (candidate.target === person && !candidate.evidence.needs_review) linked.push(row, candidate.evidence)
    }
  }
  for (const ref of reading.references ?? []) {
    if (person && !ref.needs_review && ref.targets?.includes(person)) linked.push(ref, ...ref.evidence ?? [])
  }
  const spans = (rows: SourceSpan[]) => rows.map(({ start, end }) => ({ start, end }))
  const label = ({ start, end }: SourceSpan) => `${start + 1}–${end} · ${text.slice(start, Math.min(start + 80, end)).join('')}${end - start > 80 ? '…' : ''}`
  const run = (scope: Options['scope'], rows: SourceSpan[]) => {
    setOpen(false)
    submit({ scope, spans: spans(rows) })
  }
  return <>
    <Button disabled={disabled} onClick={() => {
      setChecked(gaps.map((_, index) => index))
      setPerson(undefined)
      setOpen(true)
    }}>{uiText(gaps.length ? '更新分析' : '重新分析')}</Button>
    <Modal open={open} title={uiText('选择分析范围')} onCancel={() => setOpen(false)}
      footer={<Button onClick={() => setOpen(false)}>{uiText('暂不分析')}</Button>}>
      <p>{uiText('仅重新判断所列范围内的自动结果，保留人工决定。全章解释会一同提供。')}</p>
      <Space direction="vertical" style={{ width: '100%', maxHeight: '55dvh', overflowY: 'auto' }}>
        <p>{uiText('以下各项均独立分析，会新增消耗，费用未知。')}</p>
        {!!gaps.length && <>
          <strong>{uiText('未完成范围')}</strong>
          {gaps.map((row, index) => <Checkbox key={index} checked={checked.includes(index)}
            onChange={e => setChecked(e.target.checked ? [...checked, index] : checked.filter(i => i !== index))}>
            {label(row)}</Checkbox>)}
          <Button type="primary" disabled={disabled || !checked.length}
            onClick={() => run('update', gaps.filter((_, index) => checked.includes(index)))}>{uiText('补查所选缺口')}</Button>
        </>}
        {selected && <div>{label(selected)}</div>}
        <Button disabled={disabled || !selected} onClick={() => selected && run('selection', [selected])}>{uiText('重新分析选段')}</Button>
        <Select style={{ width: '100%' }} value={person} placeholder={uiText('选择故事身份')} onChange={setPerson}
          options={Array.from(people, ([value, name]) => ({ value, label: name }))} />
        {linked.map((row, i) => <div key={i}>{label(row)}</div>)}
        <p>{uiText('局部补查只读所列原文和全章解释。跨段归属需另行授权重读全文身份。')}</p>
        <Button disabled={disabled || !linked.length} onClick={() => run('identity', linked)}>{uiText('补查身份及关联依据')}</Button>
        {gaps.reduce((total, row) => total + row.end - row.start, 0) > text.length / 2 &&
          <p>{uiText('改写超过半章，建议全章重新分析。也可以只补查缺口。')}</p>}
        <Button disabled={disabled} onClick={() => run('full', [])}>{uiText('全章重新分析')}</Button>
      </Space>
    </Modal>
  </>
}
