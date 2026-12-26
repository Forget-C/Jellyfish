import { Button, Input, Space } from 'antd'
import { useState } from 'react'
import type { ScriptGuidance, ScriptDraft, SourceSpan } from '../../../../services/generated'
import { useUiText } from '../../../../uiText'
import { sourceSlice } from '../../directing/sourceSelection'

type Props = {
  rows: ScriptGuidance[]
  change: (value: ScriptGuidance[]) => void
  current: string
  previous?: string
  setCurrent: (value: string) => void
  draft?: ScriptDraft
  disabled: boolean
  raw: string
  selection?: SourceSpan
}

/** 本次输入与可复用建议分别维护，绑定已选原文或现有剧本标识。 */
export function ScriptGuidanceEditor({ previous, rows, change, current, setCurrent, draft, disabled, raw, selection }: Props) {
  const t = useUiText()
  const [open, show] = useState(false)
  const [key, choose] = useState('chapter')
  function pauseReason(row: ScriptGuidance) {
    if (row.scope !== 'selection' || !row.excerpt) return
    const first = raw.indexOf(row.excerpt)
    if (first < 0) return t('建议已暂停，原选段已改写或删除')
    if (typeof row.start === 'number') return
    return first !== raw.lastIndexOf(row.excerpt)
      ? t('建议已暂停，原文有多处匹配') : t('建议已暂停，请重新确认选段')
  }
  const options = [
    { key: 'chapter', label: t('全章'), scope: 'chapter' as const },
    ...(selection ? [{ key: 'selection', label: t('原文选段') + ' · ' + sourceSlice(raw, selection),
      scope: 'selection' as const, start: selection.start, excerpt: sourceSlice(raw, selection) }] : []),
    ...draft?.scenes.flatMap((scene, index) => {
      const name = t('第 {{count}} 场', { count: index + 1 })
      return [{ key: 'scene-' + scene.id, label: name + ' · ' + scene.heading, scope: 'scene' as const, target: scene.id },
        ...scene.items.map((item, position) => ({ key: 'item-' + item.id,
          label: name + ' · ' + (position + 1) + ' · ' + item.text, scope: 'item' as const, target: item.id }))]
    }) ?? [],
  ]
  const selected = options.find(option => option.key === key)
  return <section className="chapter-source-card">
    <Button aria-expanded={open} onClick={() => show(!open)}>{t('剧本生成建议')}</Button>
    {!open && rows.some(pauseReason) && <span role="status">{t('有暂停的建议，请展开核对')}</span>}
    {open && <fieldset disabled={disabled}>
      <p>{t('建议仅指导剧本表达，不改变剧情事实。长期建议随章节保存，选段请先在原文中选取。')}</p>
      {rows.map((row, i) => <div key={i}>
        {row.scope === 'selection' ? row.excerpt : options.find(option => option.key ===
          (row.target ? row.scope + '-' + row.target : 'chapter'))?.label ?? t('待核对')}
        {row.scope === 'selection' && <>
          <span role="status">{pauseReason(row)}</span>
          <Button disabled={disabled || !selection} onClick={() => {
            if (selection) change(rows.map((item, n) => n === i
              ? { ...item, start: selection.start, excerpt: sourceSlice(raw, selection) } : item))
          }}>{t('改用当前选段')}</Button>
        </>}
        <Input.TextArea aria-label={t('长期建议') + (i + 1)} value={row.text} maxLength={2000} disabled={disabled}
          onChange={e => change(rows.map((value, n) => n === i ? { ...value, text: e.target.value } : value))} />
        <Button disabled={disabled} onClick={() => change(rows.filter((_, n) => n !== i))}>{t('删除建议')}</Button>
      </div>)}
      {previous && <p>{t('上次剧本建议')} · {previous}
        <Button disabled={disabled} onClick={() => setCurrent(previous)}>{t('复用上次建议')}</Button>
      </p>}
      <Space wrap>
        <Input.TextArea aria-label={t('本次剧本建议')} placeholder={t('本次剧本建议')} value={current} maxLength={2000}
          disabled={disabled} onChange={e => setCurrent(e.target.value)} />
        <select aria-label={t('长期建议范围')} value={key} onChange={e => choose(e.target.value)}>
          {options.map(option => <option key={option.key} value={option.key}>{option.label}</option>)}
        </select>
        <Button disabled={!current.trim() || !selected || disabled} onClick={() => {
          if (!selected) return
          const { key: _key, label: _label, ...binding } = selected
          change([...rows, { ...binding, text: current }])
          setCurrent('')
        }}>{t('转为长期建议')}</Button>
      </Space>
    </fieldset>}
  </section>
}
