import { withPieces } from './scriptCuts'
import { ScriptChecklist, type ChecklistSource } from './ScriptChecklist'
import type { AutomaticReading } from './ReferenceReader'
import type { ScriptConversion } from '../../../../services/generated'
import { Button, Space } from 'antd'
import { useState } from 'react'
import type { ScriptDraft } from '../../../../services/generated'
import { useUiText } from '../../../../uiText'
import { contextFields, scriptKinds } from './scriptItems'

const fieldNames: Record<string, string> = {
  ...contextFields, source: '声源', carrier: '文字载体', category: '说明类别',
  ...scriptKinds, heading: '场头', scene_number: '原稿场号', speaker: '说话人', performance: '原稿表演提示',
}

/** 只读转换时的依据，不从最新故事资料反推已保存的剧本。 */
function FactOrigins({ conversion, target }: { conversion: ScriptConversion; target: string }) {
  const t = useUiText()
  const names = new Map<string, string>()
  for (const ref of conversion.references) {
    if (ref.targets?.length === 1 && !names.has(ref.targets[0])) names.set(ref.targets[0], ref.excerpt)
  }
  const includes = (row: { targets: string[] }) => row.targets.includes(target)
  return <>
    {conversion.events?.filter(includes).map(({ fact, targets }, i) => {
      const event = fact as NonNullable<AutomaticReading['events']>[number]
      const { transfer, participants } = event
      const name = (id: string) => participants.find(p => p.identity_id === id)?.name ?? names.get(id)
      return <p key={i}>{t('剧情事实')} [{event.start},{event.end}) · {event.action} · {event.excerpt}
        <br />{participants.map(p => p.name + ' · ' + p.role).join(' / ')}
        {transfer && <><br />{name(transfer.item)} · {name(transfer.ended)}{t('结束持有')} · {name(transfer.started)}{t('开始持有')}</>}
        {event.cognition && <> · {event.cognition.stance} · {event.cognition.excerpt}</>}
        {event.reception && <> · {event.reception.basis.excerpt} · {event.reception.excerpt}</>}
        {targets.length > 1 && <><br />{t('同一事件 · {{count}} 次呈现', { count: targets.length })}</>}
      </p>
    })}
    {conversion.relations?.filter(includes).map(({ fact }, i) =>
      <p key={i}>[{fact.start},{fact.end}) · {names.get(fact.source)} · {fact.forward} · {names.get(fact.target)} · {fact.excerpt}</p>)}
    {conversion.fact_waits?.filter(includes).map(({ fact }, i) =>
      <p key={i}>{t('待核对')} · {fact.need} · {fact.excerpt} · {fact.reason}</p>)}
  </>
}

/** 两个方向使用同一组半开区间。重文按位置区分，手改后的字段保留旧出处。 */
export function ScriptOrigins({ draft: current, ...source }: { draft: ScriptDraft } & ChecklistSource) {
  const t = useUiText()
  const [index, choose] = useState(0)
  const [reverse, show] = useState(false)
  const draft = withPieces(current)
  const { conversion } = draft
  if (!conversion) return null
  const { links, start, end, explanations } = conversion
  const values = new Map<string, { order: number; fields: Record<string, string | undefined> }>()
  draft.scenes.forEach((scene, n) => {
    values.set(scene.id, { order: n + 1, fields: { heading: scene.heading, scene_number: scene.source_number } })
    for (const item of scene.items) {
      for (const header of item.joined ?? []) {
        values.set(header.id, { order: n + 1, fields: { heading: header.heading, scene_number: header.source_number } })
      }
      values.set(item.id, { order: n + 1, fields: { ...item.attributes, [item.kind]: item.text } })
    }
  })
  const selected = links[index] ?? links[0]
  const presentations = selected?.field === 'event' && reverse
    ? links.filter(link => link.field === 'event' && link.start === selected.start && link.end === selected.end
      && values.get(link.target)?.fields.event === link.excerpt).length : 0
  const change = (next: number) => { choose(next); show(false) }
  return <section className="chapter-source-card chapter-script-origins" aria-label={t('逐处出处')}>
    {conversion.guidance?.map((row, index) => row.decisions?.map((decision: { kind: string; against?: string; start: number; end: number; excerpt: string }, n: number) =>
      <article key={index + '-' + n}>
        <strong>{decision.kind === '剧情变更' ? t('此建议会改变剧情或原话，已保留原文。') : t(decision.kind)}</strong>
        <p>{row.text}{decision.against && <> · {decision.against}</>} · [{decision.start},{decision.end}) · {decision.excerpt}</p>
        {decision.kind === '剧情变更' && <p>{t('要调整故事，请先修改原文、核对故事理解，再更新剧本。也可在本机稿中仅手改本剧本。')}</p>}
        {source.locateSource && <Button onClick={() => source.locateSource?.(decision)}>{t('核对建议对应原文')}</Button>}
      </article>))}
    <ScriptChecklist draft={draft} {...source} />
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
      {conversion.continuity?.filter(row => row.target === selected.target).map((row, i) => {
        const source = values.get(row.source)
        const origin = links.findIndex(link => link.target === row.source && link.start <= row.start && link.end >= row.end)
        return <div key={i}>
          <Button type="link" disabled={!source || origin < 0} onClick={() => change(origin)}>
            {source ? t('第 {{count}} 场', { count: source.order }) : t('待核对')} · {t(row.kind)} · {row.subject} · {row.excerpt}
          </Button>
          [{row.start},{row.end})
        </div>
      })}
      <FactOrigins conversion={conversion} target={selected.target} />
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
