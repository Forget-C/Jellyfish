import { Button, Input, Space } from 'antd'
import { useState } from 'react'
import { TextComparison } from '../../../../components/TextComparison'
import type { ChapterRelationDecision, SourceSpan } from '../../../../services/generated'
import { useUiText } from '../../../../uiText'
import type { ChapterRelation } from './ChapterRelations'

export type RelationActions = {
  drafts: ChapterRelationDecision[]
  stage: (changes: ChapterRelationDecision[]) => void
  explain: (span: SourceSpan) => void
  disabled: boolean
}

export function RelationDecision({ evidence, actions, label }: {
  evidence: ChapterRelation[]
  actions: RelationActions
  label: string
}) {
  const t = useUiText()
  const [opened, show] = useState(false)
  const [action, choose] = useState<ChapterRelationDecision['action']>('确认当前判断')
  const [reason, describe] = useState('')
  const row = evidence[0]
  const draft = actions.drafts.find(change => JSON.stringify(change.evidence) === JSON.stringify(evidence))
  const decision = row.decision ?? draft
  const paused = row.pending_review || !['确认当前判断', '分期保留'].includes(action)
  if (decision) return <div>
    <strong>{[t('人工决定'), t(decision.action), decision.reason].join(' · ')}</strong>
    {row.pending_review && <div>{t('暂停原判自动使用')}</div>}
    {draft && <Button disabled={actions.disabled} type="link"
      onClick={() => actions.stage(actions.drafts.filter(change => change !== draft))}>{t('撤回待保存决定')}</Button>}
  </div>
  return <details onToggle={e => show(e.currentTarget.open)}>
    <summary>{t('处理判断')}</summary>
    {opened && <>
      <Space wrap>
        <label>{t('处理方式')} <select value={action} onChange={e => choose(e.target.value as typeof action)}>
          {['确认当前判断', '分期保留', '纠正理解', '有意留白', '暂缓', '明确排除'].map(value =>
            <option key={value} value={value} disabled={value === '分期保留' && !row.period}>{t(value)}</option>)}
        </select></label>
        <Button size="small" disabled={actions.disabled} onClick={() => actions.explain(row)}>{t('补充原意解释')}</Button>
      </Space>
      <Input.TextArea aria-label={t('决定理由')} maxLength={1000} value={reason}
        placeholder={t(action === '纠正理解' ? '填写纠正后的理解及理由' : '决定理由')} onChange={e => describe(e.target.value)} />
      <TextComparison compact title={t('人工决定')} beforeLabel={t('原判')} afterLabel={t('本次待核对')}
        state={{ before: [label, row.scope, ...Object.values(row.qualifiers), row.period?.when, row.period?.until,
          row.restriction].filter(Boolean).join(' · '), after: [t(action), reason, t(paused ? '暂停原判自动使用' : '沿用原有依据与范围')].join(' · ') }} />
      <div>{t('仅处理本章这一组依据，其他时期和正文不变。新增剧情请修改正文。')}</div>
      <Button disabled={actions.disabled || !reason.trim()} onClick={() =>
        actions.stage([...actions.drafts, { action, reason: reason.trim(), evidence }])}>{t('采用本章决定')}</Button>
    </>}
  </details>
}
