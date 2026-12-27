import { Button, Input } from 'antd'
import type { PlanCarry, PlanRead } from '../../../../services/generated'
import { useUiText } from '../../../../uiText'

/** 来源必须显式选择，只有后场的唯一适用参与者才可预填。 */
export function PlanCarryEditor({ plan, scene, disabled, draft, change, save }: {
  plan: PlanRead
  scene: string
  disabled: boolean
  draft?: PlanCarry
  change: (value?: PlanCarry) => void
  save: (rows: PlanCarry[]) => void
}) {
  const t = useUiText()
  const scenes = plan.structured_script.scenes
  const current = scenes.find(s => s.id === scene)
  const targets = current?.items.filter(item => item.participant_ids?.length) ?? []
  const sources = scenes.flatMap((s, i) => s.id === scene ? [] : s.items.map(item => ({
    id: item.id, label: [t('第 {{count}} 场', { count: i + 1 }), s.story_time, item.text].filter(Boolean).join(' · '),
  })))
  if (!targets.length || !sources.length) return null
  const rows = plan.direction?.carry ?? []
  const needs = { board: t('前场分镜'), script: t('剧本状态'), note: t('承接说明'), look: t('待造型'), footage: t('待选片'), material: t('待承接素材') }
  const people = targets.flatMap(item => (item.participant_ids ?? []).map(id => ({
    target: item.id, participant: id, label: [current?.story_time, item.text,
      current?.participants?.find(p => p.id === id)?.name, id].filter(Boolean).join(' · '),
  })))
  const match = people.findIndex(p => p.target === draft?.target && p.participant === draft?.participant)
  const style = { maxWidth: '100%', minHeight: 40 }
  return <div>
    {rows.map((row, i) => targets.some(item => item.id === row.target) && <p key={i}>
      {row.subject} · {needs[row.need]} · {sources.find(s => s.id === row.source)?.label} →
      {' '}{people.find(p => p.participant === row.participant && p.target === row.target)?.label} {row.explanation}
      <Button size="small" disabled={disabled || !!draft} onClick={() => save(rows.filter(r => r !== row))}>{t('移除承接说明')}</Button>
    </p>)}
    {draft ? <fieldset disabled={disabled} style={{ minWidth: 0 }}>
      <legend>{t('承接说明')}</legend>
      <select aria-label={t('前场条目')} style={style} value={draft.source} onChange={e => change({ ...draft, source: e.target.value })}>
        <option value="">{t('前场条目')}</option>
        {sources.map(s => <option key={s.id} value={s.id}>{s.label}</option>)}
      </select>
      <select aria-label={t('适用条目与参与者')} style={style} value={match} onChange={e => {
        const person = people[Number(e.target.value)]
        change({ ...draft, target: person?.target ?? '', participant: person?.participant ?? '' })
      }}>
        <option value={-1}>{t('适用条目与参与者')}</option>
        {people.map((p, i) => <option key={i} value={i}>{p.label}</option>)}
      </select>
      <Input aria-label={t('承接事项')} placeholder={t('承接事项')} maxLength={100} value={draft.subject}
        onChange={e => change({ ...draft, subject: e.target.value })} />
      <select aria-label={t('所需依据')} style={style} value={draft.need}
        onChange={e => change({ ...draft, need: e.target.value as PlanCarry['need'], explanation: '' })}>
        {Object.entries(needs).map(([key, name]) => <option key={key} value={key}>{name}</option>)}
      </select>
      {draft.need === 'note' && <Input.TextArea aria-label={t('承接说明正文')} maxLength={1000} value={draft.explanation}
        onChange={e => change({ ...draft, explanation: e.target.value })} />}
      {draft.need === 'note' && !draft.explanation.trim() && <p>{draft.subject} · {t('请补充具体状态')}</p>}
      <Button onClick={() => change()}>{t('取消')}</Button>
    </fieldset> : <Button disabled={disabled} onClick={() => change({
      source: '', target: people.length === 1 ? people[0].target : '', participant: people.length === 1 ? people[0].participant : '',
      subject: '', need: 'script', explanation: '',
    })}>{t('新增承接说明')}</Button>}
  </div>
}
