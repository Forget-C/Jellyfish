import { Button, Space } from 'antd'
import type { SourceClassification, SourceSpan } from '../../../../services/generated'
import { useUiText } from '../../../../uiText'
import { analysisGaps } from './AnalysisScope'

export type ClassificationReceipt = {
  rules: SourceSpan[]
  reused: SourceSpan[]
  unchanged: SourceSpan[]
}

/** 正文按非空白字符计一次。相同用途的同类交集单列，不把结构标记当作整行覆盖。 */
export function ClassificationProgress({ text, rows, locate, receipt }: {
  text: string[]
  rows: SourceClassification[]
  locate: (span: SourceSpan) => void
  receipt?: ClassificationReceipt
}) {
  const uiText = useUiText()
  const valid = rows.filter(row => !row.question?.trim())
  const gaps = analysisGaps(text, valid)
  // 有疑问的位置尚不能计为完成，但已经提交过判断。
  const unprocessed = analysisGaps(text, rows.map(row => ({ ...row, question: undefined })))
  const count = (characters: string[]) => characters.filter(c => c.trim()).length
  const total = count(text)
  const missing = gaps.reduce((n, gap) => n + count(text.slice(gap.start, gap.end)), 0)
  const duplicates: SourceSpan[] = []
  const ends = new Map<string, number>()
  const purposes = new Set<string>()
  for (const row of valid) {
    const key = JSON.stringify([row.category, row.marker, row.scope, [...row.keep ?? []].sort(), [...row.exclude ?? []].sort()])
    const stop = ends.get(key) ?? 0
    if (stop > row.start) duplicates.push({ start: row.start, end: Math.min(stop, row.end) })
    ends.set(key, Math.max(row.end, stop))
    for (const use of row.keep ?? []) purposes.add(use)
  }
  const ranges = (label: string, spans: SourceSpan[]) => spans.map(({ start, end }, index) =>
    <Button key={label + index} size="small" onClick={() => locate({ start, end })}>
      {uiText(label)} {start + 1}–{end}
    </Button>)
  return <details>
    <summary>{uiText('分类覆盖')} {total - missing}/{total}</summary>
    <p>{uiText('结构标记')} {valid.filter(row => row.marker).length} · {uiText('保留用途')} {purposes.size}
      {' · '}{uiText('分类覆盖按非空白字符统计，身份和指代需另行核对。')}</p>
    <Space wrap>
      {receipt && ranges('规则已处理', receipt.rules)}
      {receipt && ranges('可靠复用', receipt.reused)}
      {receipt && ranges('核实无新增', receipt.unchanged)}
      {ranges('同类重复', duplicates)}
      {ranges('未处理', unprocessed)}
      {ranges('待核对', rows.filter(row => row.question?.trim()))}
    </Space>
  </details>
}
