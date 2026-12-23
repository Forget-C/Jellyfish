import type { AutomaticReading } from './ReferenceReader'
import { useTranslation } from 'react-i18next'
import { useState } from 'react'
import { Button } from 'antd'
import type { FactTarget, SourceSpan } from '../../../../services/generated'
import { useUiText } from '../../../../uiText'

export const factModes = {
  first: '首次提取', update: '按变化更新', full: '整章重析',
  selection: '指定片段', object: '对象补查', handoff: '交接补查',
}

/** 事实补查可读当前稿背景，写入目标须在发起前明确。 */
export function FactScope({ span, people, disabled, submit, reading }: {
  span?: SourceSpan
  people: (SourceSpan & { id: string; name: string; needs_review?: boolean })[]
  disabled: boolean
  submit: (target: FactTarget) => void
  reading?: AutomaticReading | null
}) {
  const uiText = useUiText()
  const hasFacts = reading?.events?.length || reading?.relations?.length
  const [mode, setMode] = useState<FactTarget['mode']>(hasFacts ? 'full' : 'first')
  const [identity, setIdentity] = useState('')
  const available = new Map(people.filter(row => !row.needs_review).map(row => [row.id, row]))
  const local = ['selection', 'handoff', 'update'].includes(mode)
  const target: FactTarget = local ? { mode, span } : mode === 'object' ? { mode, identity_id: identity } : { mode }
  return <div>
    <label>{uiText('剧情事实目标')} <select aria-label={uiText('剧情事实目标')} value={mode}
      onChange={e => setMode(e.target.value as FactTarget['mode'])}>
      {Object.entries(factModes).map(([value, label]) => <option key={value} value={value}>{uiText(label)}</option>)}
    </select></label>
    {mode === 'object' && <select style={{ maxWidth: '100%' }} aria-label={uiText('补查对象')}
      value={available.has(identity) ? identity : ''} onChange={e => setIdentity(e.target.value)}>
      <option value="">{uiText('补查对象')}</option>
      {[...available.values()].map(row => <option key={row.id} value={row.id}>{row.name} · {row.start + 1}–{row.end}</option>)}
    </select>}
    <p>{uiText('可读本稿全文和有效解释，沿用分类、身份与指代。其他稿件和项目资料需另行授权。')}</p>
    <p>{uiText(mode === 'update' ? '只重核选区内的失效依据和补充判断。未返回的旧项保留。' : '只追加目标内的行动和关系，保留已有判断。')}
      {local && (span ? ` · ${span.start + 1}–${span.end}` : uiText('请在原文选中变化段、疑问或一次交接。'))}</p>
    {mode === 'update' && span && <UpdateScope span={span} reading={reading} names={new Map(people.map(p => [p.id, p.name]))} />}
    <Button disabled={disabled || !available.size || (local && !span) || (mode === 'object' && !available.has(identity))}
      onClick={() => submit(target)}>{uiText('分析剧情事实')}</Button>
  </div>
}

/** 跨选区的合读出处只作提示，不能因主句落在选区内而替换整组判断。 */
function UpdateScope({ span, reading, names }: {
  span: SourceSpan; reading?: AutomaticReading | null; names: Map<string, string>
}) {
  const uiText = useUiText()
  const { i18n } = useTranslation()
  const includes = (item: { start: number; excerpt: string }) =>
    span.start <= item.start && item.start + Array.from(item.excerpt).length <= span.end
  const rows = (reading?.relations ?? []).map(row => {
    const sources = [row, ...(row.joint_sources ?? []), ...(row.event_links ?? [])]
    const label = row.decision ? '保留人工决定' : !sources.every(includes) ? '范围外保留'
      : row.support_issue && !row.pending_review ? '可重新核实' : row.needs_review || row.pending_review ? '待核对' : '沿用'
    return [uiText(label), names.get(row.source), i18n.language.startsWith('en') ? row.forward_en : row.forward,
      names.get(row.target), row.qualifiers?.position, row.support_issue && uiText(row.support_issue),
      ...sources.map(s => s.excerpt)].filter(Boolean).join(' · ')
  })
  for (const event of reading?.events ?? []) {
    rows.push([uiText(!includes(event) ? '范围外保留' : event.needs_review ? '待核对' : '可补充'),
      event.action, event.excerpt].join(' · '))
  }
  return <section style={{ maxHeight: '10rem', overflowY: 'auto' }} aria-label={uiText('本次更新范围')}>
    {rows.map((line, i) => <p key={i}>{line}</p>)}
  </section>
}
