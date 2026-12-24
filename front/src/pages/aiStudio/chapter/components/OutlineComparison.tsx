import { useLayoutEffect, useRef, useState, type ComponentProps } from 'react'
import { Button, Input } from 'antd'
import { LinkedComparison } from '../../../../components/LinkedComparison'
import { useUiText } from '../../../../uiText'
import type { AutomaticReading } from './ReferenceReader'

type Outline = NonNullable<AutomaticReading['outline']>
type Group = ComponentProps<typeof LinkedComparison>['groups'][number]
type Submission = Parameters<ComponentProps<typeof LinkedComparison>['onSubmit']>[0]

/** 只按章节给定的范围操作，展示层差异和筛选均不改变采用边界。 */
export function OutlineComparison({ outline, disabled, onEdit, reviewButton }: {
  reviewButton: ComponentProps<typeof Button>['ref']
  outline: Outline; disabled: boolean; onEdit: (next: Outline) => void
}) {
  const t = useUiText()
  const [open, setOpen] = useState(false)
  const [trial, setTrial] = useState<Submission>()
  const heading = useRef<HTMLElement>(null)
  const trigger = useRef<HTMLElement | null>(null)
  useLayoutEffect(() => {
    if (trial) heading.current?.focus()
    else {
      trigger.current?.focus()
      trigger.current = null
    }
  }, [trial])
  const rows = [outline, ...(outline.items ?? [])]
  const subject = rows.map((row, index) => 'kind' in row ? t(row.kind) + ' ' + index : t('大纲概述'))
  const whole = outline.proposal?.items ? outline.proposal as Outline : undefined
  const wording = (draft: Outline) => [draft.summary, ...(draft.items ?? []).map(item =>
    t(item.kind) + ' · ' + item.text)].join('\n')
  const groups: Group[] = []
  rows.forEach((row, index) => {
    if (whole && index === 0) {
      groups.push({ id: '0', allowed: ['before', 'after'],
        manual: { label: t('自定义'), open: () => {
          trigger.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
          setTrial({ intent: 'submit', targets: ['0'], decisions: [
            { id: '0', choice: 'custom', values: [{ id: '0', value: wording(whole) }] },
          ] })
        } },
        items: [{ id: '0', subject: t('完整大纲'), before: wording(outline), after: wording(whole) }] })
      return
    }
    if (!row.proposal) return
    const positions = row.proposal_group ?? [index]
    if (positions[0] !== index) return
    const restricted = positions.some(i => !rows[i]?.proposal)
    groups.push({
      id: String(index),
      allowed: ['before', 'after', 'custom'],
      blocked: restricted ? t('关联建议已失效，请重新核对') : undefined,
      items: positions.map(i => {
        const current = rows[i]
        return {
          id: String(i), subject: subject[i],
          before: 'text' in current ? current.text : current.summary,
          after: current.proposal?.text ?? current.proposal?.summary ?? t('依据已变化，待核对'),
        }
      }),
    })
  })
  const decisions = new Map(trial?.decisions.flatMap(decision =>
    decision.values.map(entry => [Number(entry.id), { choice: decision.choice, text: entry.value }] as const)))
  const [custom, setCustom] = useState<Outline>()
  if (!groups.length) return null
  const choice = decisions.get(0)?.choice
  const complete = whole && (choice === 'custom' ? custom ?? whole : choice === 'after' ? whole : outline)
  const preview = rows.map((row, i) => {
    const decision = decisions.get(i)
    const change = decision && decision.choice !== 'before'
    const current = 'text' in row ? row.text : row.summary
    const text = change ? decision.text : current
    const label = !row.proposal ? t('未改动') : !decision ? t('未决定')
      : t(decision.choice === 'before' ? '保留当前' : decision.choice === 'custom' ? '自定义' : '采用建议')
    return { text, label, change, manual: decision?.choice === 'custom' }
  })
  const apply = () => {
    const first = preview[0]
    const summary = first.change
      ? { ...outline.proposal, summary: first.text, manual: first.manual }
      : outline
    const items = outline.items?.map((row, i) => {
      const entry = preview[i + 1]
      return entry.change ? { ...row.proposal, kind: row.kind, text: entry.text, manual: entry.manual } : row
    })
    trigger.current = null
    onEdit(complete ? { ...complete } : { ...summary, items })
    setTrial(undefined)
    setOpen(false)
  }
  return <>
    <Button ref={reviewButton} onClick={() => setOpen(!open)}>{t(open ? '收起核对' : '核对大纲更新')}</Button>
    <section hidden={!open} aria-label={t('核对大纲更新')}>
      <div hidden={!!trial}>
        <p>{t('共享依据的更新一并处理。保留原文不会恢复失效依据。')}</p>
        <LinkedComparison groups={groups} processing={disabled} onSubmit={submission => {
          trigger.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
          setTrial(submission)
        }} deferLabel={t('暂缓核对')}
          labels={{ before: t('当前内容'), after: t('更新建议'), custom: t('自定义'), filter: t('筛选大纲'),
            pending: t('未决定'), submit: t('预览完整大纲'), change: t('核对大纲更新'),
            keep: t('保留当前'), accept: t('采用建议') }} />
      </div>
      {trial && <section aria-label={t('完整大纲')}>
        <strong ref={heading} tabIndex={-1}>{t('完整大纲')}</strong>
        {complete ? choice === 'custom' ? <>
          <Input.TextArea aria-label={t('大纲概述')} autoSize value={complete.summary}
            onChange={event => setCustom({ ...complete, summary: event.target.value, manual: true })} />
          {complete.items?.map((item, i) => <label key={i}>{t(item.kind)} {i + 1}
            <Input.TextArea autoSize value={item.text} onChange={event => setCustom({ ...complete,
              items: complete.items?.map((row, j) => i === j ? { ...row, text: event.target.value, manual: true } : row) })} />
          </label>)}
        </> : <p style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{wording(complete)}</p>
          : preview.map((entry, i) => <p key={i} style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
          {subject[i]} · {entry.label}<br />{entry.text}
        </p>)}
        <p>{t('应用只改变编辑稿，保存后才会更新章节列表。')}</p>
        <Button onClick={() => setTrial(undefined)}>{t('关闭预览')}</Button>
        <Button disabled={disabled || (complete
          ? !complete.summary.trim() || complete.items?.some(item => !item.text.trim())
          : preview.some(entry => !entry.text.trim()))} onClick={apply}>{t('应用到编辑稿')}</Button>
      </section>}
    </section>
  </>
}
