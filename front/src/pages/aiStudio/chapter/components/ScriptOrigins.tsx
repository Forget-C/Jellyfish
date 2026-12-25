import { Button, Space } from 'antd'
import { useState } from 'react'
import type { ScriptDraft } from '../../../../services/generated'
import { useUiText } from '../../../../uiText'
import { contextFields, scriptKinds } from './scriptItems'

const fieldNames: Record<string, string> = {
  ...contextFields, source: '声源', carrier: '文字载体', category: '说明类别',
  ...scriptKinds, heading: '场头', scene_number: '原稿场号', speaker: '说话人', performance: '原稿表演提示',
}

/** 两个方向使用同一组半开区间。重文按位置区分，手改后的字段保留旧出处。 */
export function ScriptOrigins({ draft }: { draft: ScriptDraft }) {
  const t = useUiText()
  const [index, choose] = useState(0)
  const [reverse, show] = useState(false)
  const { conversion } = draft
  if (!conversion) return null
  const { links, start, end, explanations } = conversion
  const values = new Map<string, { order: number; fields: Record<string, string | undefined> }>()
  draft.scenes.forEach((scene, n) => {
    values.set(scene.id, { order: n + 1, fields: { heading: scene.heading, scene_number: scene.source_number } })
    for (const item of scene.items) {
      values.set(item.id, { order: n + 1, fields: { ...item.attributes, [item.kind]: item.text } })
    }
  })
  const selected = links[index] ?? links[0]
  const presentations = selected?.field === 'event' && reverse
    ? links.filter(link => link.field === 'event' && link.start === selected.start && link.end === selected.end
      && values.get(link.target)?.fields.event === link.excerpt).length : 0
  const change = (next: number) => { choose(next); show(false) }
  return <section className="chapter-source-card chapter-script-origins" aria-label={t('逐处出处')}>
    <strong>{t('原稿范围')} [{start},{end})</strong>
    {explanations.map((note, i) => <p key={i}>{t('有效解释')} · {note.text}</p>)}
    <Space wrap>
      {links.map((link, i) => {
        const value = values.get(link.target)?.fields[link.field]
        return <Button key={i} size="small" type={link === selected ? 'primary' : 'default'} onClick={() => change(i)}>
          {t('查看{{kind}}出处', { kind: t(fieldNames[link.field]) })}
          {value !== link.excerpt && t(' · 已手改')}
        </Button>
      })}
    </Space>
    {selected && <>
      <p>{t('原文')} [{selected.start},{selected.end}) · {selected.excerpt}</p>
      <label>{t('原文位置')}
        <select value={index} onChange={event => change(Number(event.target.value))}>
          {links.map((link, i) => <option key={i} value={i}>[{link.start},{link.end}) · {link.excerpt}</option>)}
        </select>
      </label>
      <Button type="link" onClick={() => show(true)}>{t('从原处查看剧本')}</Button>
      {presentations > 1 && <p>{t('同一事件 · {{count}} 次呈现', { count: presentations })}</p>}
      {reverse && links.map((link, i) => {
        const target = values.get(link.target)
        if (!target || link.start >= selected.end || link.end <= selected.start) return null
        return <p key={i}>{t('第 {{count}} 场', { count: target.order })} · {t(fieldNames[link.field])} · {target.fields[link.field]}</p>
      })}
    </>}
  </section>
}
