import { itemFields, roles, modes } from './scriptItems'
import { Button, Space } from 'antd'
import { useState } from 'react'
import type { ScriptDraft, ScriptReview, SourceSpan } from '../../../../services/generated'
import { useUiText } from '../../../../uiText'

type Row = { target?: string; spans: SourceSpan[]; text: string; risk: boolean }
export type SemanticReport = {
  mode: ScriptReview['mode']
  items: { index: number; finding: string; intentional: boolean; text: string; sources: { start: number; excerpt: string }[] }[]
  unchecked: { index: number; text: string; sources: { excerpt: string }[] }[]
  authorized: number[][]
}
export type SemanticControl = {
  submit?: (review: ScriptReview) => void
  report?: SemanticReport
}

// 顺序按当前表达。来源、跨场承接与无独立映射的原句分别留作双向核对依据。
function reviewRows(draft: ScriptDraft, risks: Set<string>, gaps: SourceSpan[]) {
  const proof = draft.conversion!
  const rows: Row[] = []
  if (draft.notes || draft.requirements) rows.push({ text: [draft.notes, draft.requirements].filter(Boolean).join(' · '), spans: [], risk: true })
  for (const scene of draft.scenes) {
    for (const row of [scene, ...scene.items.flatMap(item => [...item.joined ?? [], item])]) {
      const links = proof.links.filter(link => link.target === row.id)
      const state = proof.continuity?.filter(c => c.target === row.id) ?? []
      const spans = [...links, ...state].map(({ start, end }) => ({ start, end }))
      const text = 'kind' in row
        ? [row.text, ...Object.entries(row.attributes ?? {}).map(([k, v]) => itemFields(row.kind)[k] + ' ' + v), ...state.map(s => s.kind + ' ' + s.subject),
          ...(scene.participants ?? []).filter(p => row.participant_ids?.includes(p.id))
            .map(p => [p.name, ...(row.participation?.[p.id]?.roles ?? []).map(r => roles[r]),
              ...(row.participation?.[p.id]?.modes ?? []).map(m => modes[m])].join(' '))].filter(Boolean).join(' · ')
        : [scene.heading, scene.title, scene.location, scene.interior_exterior, scene.story_time, scene.time_of_day, scene.narrative_form, scene.notes, scene.requirements].filter(Boolean).join(' · ')
      if (!text && !spans.length) continue
      const risk = risks.has(row.id) || !!state.length || /不|未|无|没|若|如果|除非|才|因为|所以|为了|误以为|以为|认出|得知|揭示|原来|其实|真相|相信|隐瞒|他|她|它/.test(text)
        || links.some(link => ['restriction', 'knowledge', 'viewpoint'].includes(link.field))
      rows.push({ target: row.id, text, spans, risk })
    }
  }
  for (const { start, end } of gaps) rows.push({ text: '', spans: [{ start, end }], risk: true })
  return rows
}

export function ScriptSemantic({ draft, risks, gaps, raw, control, locate }: {
  draft: ScriptDraft; risks: Set<string>; gaps: SourceSpan[]; raw: string[]
  control: SemanticControl; locate: (id: string) => void
}) {
  const t = useUiText()
  const rows = reviewRows(draft, risks, gaps)
  const [full, expand] = useState(false)
  const [selected, choose] = useState<Record<string, boolean>>({})
  const [marked, mark] = useState<Record<string, string | undefined>>({})
  const key = (row: Row) => JSON.stringify([row.target, row.spans])
  const enabled = (row: Row) => selected[key(row)] ?? row.risk
  const items = rows.flatMap(row => full || enabled(row)
    ? [{ text: row.text, spans: row.spans, intentional: marked[key(row)] === row.text }] : [])
  const { report, submit } = control
  const spans = items.flatMap(row => row.spans).sort((a, b) => a.start - b.start)
  const covered = spans.reduce((end, span) => span.start <= end ? Math.max(end, span.end) : end, 0)
  const label = (span: SourceSpan) => '[' + span.start + ',' + span.end + ') ' + raw.slice(span.start, span.end).join('')
  return <div>
    <p>{t('默认勾选风险项，仅发送所选表达及所列原处。另行授权全篇会发送全部原文与剧本表达。核对可能产生费用。')}</p>
    <div style={{ maxHeight: '20vh', overflow: 'auto' }}>
      {rows.map(row => <div key={key(row)}>
        <label><input type="checkbox" disabled={full} checked={full || enabled(row)}
          onChange={e => choose({ ...selected, [key(row)]: e.target.checked })} />
          {row.text || t('核对原文遗漏')} · {row.spans.map(label).join(' / ') || t('无原文映射')}</label>
        <label><input type="checkbox" checked={marked[key(row)] === row.text}
          onChange={e => mark({ ...marked, [key(row)]: e.target.checked ? row.text : undefined })} />{t('有意人工调整')}</label>
      </div>)}
    </div>
    {!spans.length && <p>{t('请选取原处作为核对依据')}</p>}
    {!full && covered === raw.length && <p>{t('覆盖全文，请另行授权全篇核对')}</p>}
    <Space wrap>
      <Button disabled={!submit || !spans.length || (!full && covered === raw.length)}
        onClick={() => { submit?.({ mode: full ? 'full' : 'targeted', items }); expand(false) }}>
        {full ? t('授权全篇核对') : t('授权定向核对')}
      </Button>
      <Button onClick={() => expand(!full)}>{full ? t('放弃全篇核对') : t('考虑全篇核对')}</Button>
    </Space>
    {report && <div>
      <strong>{report.mode === 'full' ? t('全篇核对结果') : t('定向核对结果')}</strong>
      <p>{t('本次授权范围')} {report.authorized.map(([a, b]) => '[' + a + ',' + b + ')').join(' ')}
        · {t('未答项')} {report.unchecked.length} · {t('其余位置未核对')}</p>
      {report.unchecked.map(row => <p key={row.index}>{t('未答项')} · {row.text} · {row.sources.map(s => s.excerpt).join(' / ')}</p>)}
      {report.items.map(item => <div key={item.index}>
        {item.intentional && <strong>{t('有意人工调整')} · </strong>}
        <span>{t(item.finding)} · {item.text} · {item.sources.map(s => '[' + s.start + '] ' + s.excerpt).join(' / ')}</span>
        {rows.filter(row => row.target && row.text === item.text && row.spans.length === item.sources.length &&
          row.spans.every((s, i) => s.start === item.sources[i].start && raw.slice(s.start, s.end).join('') === item.sources[i].excerpt))
          .map(row => <Button key={row.target} onClick={() => locate(row.target!)}>{t('定位剧本内容')}</Button>)}
      </div>)}
      <p>{t('以上仅针对送核时的表达。可保留调整、按出处恢复原表达或局部修正。身份和指代疑问请回故事理解核对。')}</p>
    </div>}
  </div>
}
