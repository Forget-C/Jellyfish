import { Button, Input, Space } from 'antd'
import { useLayoutEffect, useRef, useState } from 'react'
import { TextComparison } from '../../../../components/TextComparison'
import type { ChapterRelationDecision, SourceSpan } from '../../../../services/generated'
import { useUiText } from '../../../../uiText'
import type { EvidenceReading } from './IdentityEvidence'
import type { ChapterRelation } from './ChapterRelations'

export type UnsubmittedReason = { included?: boolean; label: string; reason: string; action: ChapterRelationDecision['action'] }
export type UnsubmittedReasons = Map<string, UnsubmittedReason>

export type RelationActions = {
  unsubmitted: UnsubmittedReasons
  updateReasons: (next: UnsubmittedReasons) => void
  drafts: ChapterRelationDecision[]
  stage: (changes: ChapterRelationDecision[]) => void
  explain: (span: SourceSpan) => void
  allowNotes?: boolean
  disabled: boolean
}

type Event = NonNullable<EvidenceReading['events']>[number]
type Subject = Exclude<ChapterRelationDecision['subject'], 'relation' | undefined>
export const eventSubjects: Record<Subject, string> = {
  event: '处理事件', cognition: '处理认知', statement: '处理陈述', reception: '处理接收', transfer: '处理交接',
}

export function RelationDecision(props: ({ subject: Subject; evidence: [Event] } |
  { subject?: undefined; evidence: ChapterRelation[] }) & {
  hideExplanation?: boolean
  actions: RelationActions
  label: string
}) {
  const { subject, evidence, actions, label } = props
  const t = useUiText()
  const [opened, show] = useState(false)
  // 以整组原判和处理对象关联。过滤、切页和切换读法都可能卸载表单。
  const id = JSON.stringify([subject, evidence])
  const savedInput = actions.unsubmitted.get(id)
  const [selected, choose] = useState<ChapterRelationDecision['action']>('确认当前判断')
  const action = savedInput?.action ?? selected
  const reason = savedInput?.reason ?? ''
  const edit = (value: string, choice = action) => {
    const next = new Map(actions.unsubmitted)
    if (value) next.set(id, { label: [label, t(choice)].join(' · '), reason: value, action: choice })
    else next.delete(id)
    actions.updateReasons(next)
  }
  const row = evidence[0]
  const relation = props.subject ? undefined : props.evidence[0]
  const saved = props.subject ? props.evidence[0].judgments?.[props.subject] : undefined
  const draft = actions.drafts.find(change => change.subject === subject && JSON.stringify(change.evidence) === JSON.stringify(evidence))
  const decision = saved ?? relation?.decision ?? draft
  const undo = useRef<HTMLButtonElement>(null)
  // 只在本次提交替换表单时接续焦点，重开已有草稿不抢焦点。
  useLayoutEffect(() => {
    if (draft && opened) undo.current?.focus()
  }, [draft, opened])
  const pending = saved?.pending_review || relation?.pending_review
  const paused = pending || !['确认当前判断', '分期保留', '补充适用限制'].includes(action)
  const restriction = action === '补充适用限制'
  const impact = action === '核实不存在并移除' ? '保存后移除本组自动关系，保留原判和理由'
    : paused ? '暂停原判自动使用' : restriction ? '在原有限制上追加，不解除原限制' : '沿用原有依据与范围'
  if (decision) return <div>
    <strong>{[subject && t(eventSubjects[subject]), t('人工决定'), t(decision.action), decision.reason].filter(Boolean).join(' · ')}</strong>
    {pending && <div>{t('暂停原判自动使用')}</div>}
    {draft && <div>{t('仅撤回这组待保存决定，保留其他意见和原判的使用限制。')}</div>}
    {draft && <Button ref={undo} disabled={actions.disabled} type="link"
      onClick={() => actions.stage(actions.drafts.filter(change => change !== draft))}>{t('撤回待保存决定')}</Button>}
  </div>
  return <details onToggle={e => show(e.currentTarget.open)}>
    <summary>{t(subject ? eventSubjects[subject] : '处理判断')}</summary>
    {opened && <>
      <Space wrap>
        <label>{t('处理方式')} <select disabled={actions.disabled} value={action} onChange={e => {
          const choice = e.target.value as typeof action
          choose(choice)
          if (reason) edit(reason, choice)
        }}>
          {['确认当前判断', '分期保留', ...(relation ? ['补充适用限制', '核实不存在并移除'] : []), '纠正理解', '有意留白', '暂缓', '明确排除'].map(value =>
            <option key={value} value={value} disabled={value === '分期保留' && !relation?.period}>{t(value)}</option>)}
        </select></label>
        {!props.hideExplanation && <Button size="small" disabled={actions.disabled} onClick={() => actions.explain(row)}>{t('补充原意解释')}</Button>}
      </Space>
      <Input.TextArea aria-label={t(restriction ? action : '决定理由')} maxLength={1000} readOnly={actions.disabled && !actions.allowNotes} value={reason}
        placeholder={t(restriction ? '在原有限制上追加，不解除原限制' : action === '纠正理解' ? '填写纠正后的理解及理由' : '决定理由')} onChange={e => edit(e.target.value)} />
      <TextComparison compact title={t('人工决定')} beforeLabel={t('原判')} afterLabel={t('本次待核对')}
        state={{ before: [label, relation?.scope, ...Object.values(relation?.qualifiers ?? {}), relation?.period?.when, relation?.period?.until,
          row.restriction].filter(Boolean).join(' · '), after: [t(action), reason, t(impact)].join(' · ') }} />
      <div>{t('仅处理本章这一组依据，其他时期和正文不变。新增剧情请修改正文。')}</div>
      <Button disabled={actions.disabled || !reason.trim()} onClick={() => {
        edit('')
        actions.stage([...actions.drafts, { subject, action, reason: reason.trim(), evidence }])
      }}>{t('采用本章决定')}</Button>
    </>}
  </details>
}
