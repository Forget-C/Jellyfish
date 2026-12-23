import { Button, Input } from 'antd'
import { useUiText } from '../../../../../uiText'
import type { AliasCondition, StoryIdentity, StoryWrite } from '../../../../../services/generated'

const labels = { speaker: '使用者', occasion: '场合', place: '地点', stage: '阶段', note: '条件说明' }
const fields = Object.keys(labels) as (keyof AliasCondition)[]

export function conditions(item?: StoryIdentity) {
  return item?.facts.filter(f => f.field === 'aliases').map(f => f.condition ?? {}) ?? []
}

export function AliasContext({ value }: { value?: AliasCondition | null }) {
  const t = useUiText()
  return <>{fields.map(key => value?.[key] && <span key={key}> · {t(labels[key])} {value[key]}</span>)}</>
}

export function StoryAliases({ draft, change }: { draft: StoryWrite; change: (draft: StoryWrite) => void }) {
  const t = useUiText()
  const aliases = Array.isArray(draft.attributes.aliases) ? draft.attributes.aliases : []
  const contexts = draft.alias_conditions ?? []
  function update(words: string[], next: AliasCondition[]) {
    change({ ...draft, request_id: crypto.randomUUID(), attributes: { ...draft.attributes, aliases: words }, alias_conditions: next })
  }
  return <>
    {aliases.map((word, i) => <div className="story-alias" key={i}>
      <label>{t('称谓原词')}<Input maxLength={255} value={word}
        onChange={e => update(aliases.map((w, j) => i === j ? e.target.value : w), contexts)} /></label>
      {fields.map(key => <label key={key}>{t(labels[key])}<Input maxLength={255} value={contexts[i]?.[key] ?? ''}
        onChange={e => update(aliases, contexts.map((c, j) => i === j ? { ...c, [key]: e.target.value || null } : c))} /></label>)}
      <Button onClick={() => update(aliases.filter((_, j) => i !== j), contexts.filter((_, j) => i !== j))}>{t('移除此称谓')}</Button>
    </div>)}
    <Button onClick={() => update([...aliases, ''], [...contexts, {}])}>{t('添加称谓')}</Button>
  </>
}
