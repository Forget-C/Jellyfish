import { Button } from 'antd'
import type { SourceSpan } from '../../../../services/generated'
import { useUiText } from '../../../../uiText'
import type { AutomaticReading } from './ReferenceReader'

/** 原文选区只过滤当前视图，不在正文中插入注解。 */
export function ChapterStoryFacts({ reading, raw, span, locate }: {
  reading?: AutomaticReading | null; raw: string; span?: SourceSpan; locate: (source: SourceSpan) => void
}) {
  const uiText = useUiText()
  const text = Array.from(raw)
  const rows = (reading?.events ?? []).filter(row => !span || row.start < span.end && span.start < row.end)
  return <>
    {span && <strong>{uiText('所选原文的行动')}</strong>}
    {!rows.length && <p>{uiText('暂无对应行动')}</p>}
    {reading?.fact_waits?.filter(row => !span || row.start < span.end && span.start < row.end).map((row, i) =>
      <section className="chapter-classification" key={i}>
        <Button type="link" disabled={row.needs_review || text.slice(row.start, row.end).join('') !== row.excerpt}
          onClick={() => locate(row)}>{uiText('待核对')}</Button>
        <span>{uiText(row.need)} · {uiText(row.status)} · {row.excerpt} · {row.reason}</span>
      </section>)}
    {rows.map((row, i) => {
      const valid = !row.needs_review && text.slice(row.start, row.end).join('') === row.excerpt
      return <section className="chapter-classification" key={i}>
        <Button type="link" disabled={!valid} onClick={() => locate(row)}>{row.action}</Button>
        <span>{valid ? uiText(row.nature) : uiText('待核对')} · {uiText(row.layer)} · {row.story_time}</span>
        <div>{row.participants.map(person => person.name + '（' + person.role + '）').join(' · ')}</div>
        <div>{row.start + 1}–{row.end} · {row.excerpt}</div>
      </section>
    })}
  </>
}
