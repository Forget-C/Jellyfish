import { useState } from 'react'
import { Button } from 'antd'
import type { FactTarget, SourceSpan } from '../../../../services/generated'
import { useUiText } from '../../../../uiText'

export const factModes = {
  first: '首次提取', update: '按变化更新', full: '整章重析',
  selection: '指定片段', object: '对象补查', handoff: '交接补查',
}

/** 事实补查可读当前稿背景，写入目标须在发起前明确。 */
export function FactScope({ span, people, disabled, submit, hasFacts }: {
  span?: SourceSpan
  people: (SourceSpan & { id: string; name: string; needs_review?: boolean })[]
  disabled: boolean
  submit: (target: FactTarget) => void
  hasFacts: boolean
}) {
  const uiText = useUiText()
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
    <p>{uiText('只追加目标内的行动和关系，保留已有判断。')}
      {local && (span ? ` · ${span.start + 1}–${span.end}` : uiText('请在原文选中变化段、疑问或一次交接。'))}</p>
    <Button disabled={disabled || !available.size || (local && !span) || (mode === 'object' && !available.has(identity))}
      onClick={() => submit(target)}>{uiText('分析剧情事实')}</Button>
  </div>
}
