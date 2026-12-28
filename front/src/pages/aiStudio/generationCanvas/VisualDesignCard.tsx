import { uiText, useUiText } from '../../../uiText'
import { Tooltip } from 'antd'
import { useCallback, useLayoutEffect, useRef, useState } from 'react'
import type { CSSProperties, Ref } from 'react'
import type { DesignCardSizing } from './cardGeometry'
import './visualDesignCard.css'
export type DesignSummaryRow = { label: string; text: string; lines?: number; parts?: string[] }

type SummaryProps = { wrapMetadata?: boolean; metadata?: DesignSummaryRow[]; kind: string; title: string; rows: DesignSummaryRow[]; summaryOnly?: boolean; emptyHint?: string }

function DesignSummary({ wrapMetadata, metadata, title, rows, emptyHint, measuring, summaryRef, empty }: SummaryProps & {
  measuring?: boolean; summaryRef?: Ref<HTMLElement>; empty?: boolean
}) {
  useUiText()
  const hasLineBudget = rows.some(row => row.lines)
  const visibleRows = hasLineBudget ? rows : rows.slice(0, 2)
  return <section ref={summaryRef} className="visual-design-card" data-measuring={measuring || undefined} data-multiline={hasLineBudget}
    aria-hidden={measuring || undefined} aria-label={measuring ? undefined : uiText("{{title}}摘要", { title })}>
    {metadata && <small className="shot-overview" style={wrapMetadata ? { flexWrap: 'wrap', rowGap: 4 } : undefined}>{metadata.map(({ label, text }) =>
      <span key={label} title={text} aria-label={measuring ? undefined : `${label}：${text}`}>{label} {text}</span>)}</small>}
    {visibleRows.length ? <dl>{visibleRows.map((row, index) => {
      const definition = <dd tabIndex={measuring ? undefined : 0} aria-label={measuring ? undefined : `${row.label}：${row.text}`}
        data-summary-parts={row.parts ? true : undefined} style={row.lines ? { '--design-summary-lines': row.lines } as CSSProperties : undefined}>
        {row.parts ? row.parts.map(part => <span key={part}>{part}</span>) : row.text}
      </dd>
      return <div key={index}>
        <dt title={row.label}>{row.label}</dt>
        {measuring ? definition : <Tooltip title={row.text} trigger={['hover', 'focus']} overlayStyle={{ pointerEvents: 'none' }}>{definition}</Tooltip>}
      </div>
    })}</dl> : empty && <div className="visual-design-empty"><strong>{uiText("尚未填写{{title}}", { title: uiText(title) })}</strong>{emptyHint && <p>{emptyHint}</p>}</div>}
  </section>
}

/** 正常摘要决定目标档位。锁高时按原版摘要逐行测量，避免临时省略参与选档。 */
export function DesignCardBody({ sizing, emptyHint, ...props }: SummaryProps & { sizing?: DesignCardSizing }) {
  const measureRef = useRef<HTMLElement>(null)
  const lastMeasurement = useRef<{ id: string; height: number }>()
  const [fit, setFit] = useState<{ lines: number[]; hint: boolean }>({ lines: [], hint: true })
  const lastFit = useRef(fit)
  const { locked, cardId, onMeasure } = sizing || {}
  const measure = useCallback(() => {
    const summary = measureRef.current
    const body = summary?.closest<HTMLElement>('.generation-card-body')
    const header = body?.parentElement?.querySelector<HTMLElement>('header')
    if (!summary || !body || !header || !cardId || !onMeasure || !summary.offsetWidth) return
    const style = getComputedStyle(body)
    const padding = parseFloat(style.paddingTop) + parseFloat(style.paddingBottom)
    const chrome = padding + (body.offsetHeight - body.clientHeight) + header.offsetHeight
    const summaryHeight = parseFloat(getComputedStyle(summary).height)
    const requiredHeight = chrome + summaryHeight
    if (lastMeasurement.current?.id !== cardId || lastMeasurement.current.height !== requiredHeight) {
      lastMeasurement.current = { id: cardId, height: requiredHeight }
      onMeasure(cardId, requiredHeight)
    }
    if (!locked) return
    const available = body.clientHeight - padding
    const bounds = summary.getBoundingClientRect()
    const scale = bounds.width / summary.offsetWidth
    const fitted: number[] = []
    for (const row of summary.querySelectorAll('dl > div')) {
      const value = row.querySelector('dd')!
      const rowBounds = row.getBoundingClientRect()
      const top = (rowBounds.top - bounds.top) / scale
      const lineHeight = parseFloat(getComputedStyle(value).lineHeight)
      const lineCount = Math.floor((available - top + .01) / lineHeight)
      if (!Number.isFinite(lineCount) || lineCount < 1) break
      fitted.push(lineCount)
      if ((rowBounds.bottom - bounds.top) / scale > available + .01) break
    }
    const hint = summaryHeight <= available
    const previous = lastFit.current
    if (previous.hint !== hint || previous.lines.length !== fitted.length
      || previous.lines.some((lines, index) => lines !== fitted[index])) {
      lastFit.current = { lines: fitted, hint }
      setFit(lastFit.current)
    }
  }, [locked, cardId, onMeasure])
  useLayoutEffect(measure)
  useLayoutEffect(() => {
    const summary = measureRef.current
    if (!summary || !onMeasure) return
    const observer = new ResizeObserver(measure)
    observer.observe(summary)
    return () => observer.disconnect()
  }, [measure, onMeasure])
  if (!sizing) return <DesignSummary {...props} emptyHint={emptyHint} empty={!props.rows.length} />
  if (!locked) return <DesignSummary {...props} emptyHint={emptyHint} empty={!props.rows.length} summaryRef={measureRef} />
  const rows = props.rows.slice(0, fit.lines.length).map((row, index) => {
    const lines = Math.min(row.parts?.length || row.lines || 1, fit.lines[index])
    return { ...row, lines, parts: row.parts?.slice(0, lines) }
  })
  return <div className="design-summary-fit">
    <div className="design-summary-probe">
      <DesignSummary {...props} emptyHint={emptyHint} empty={!props.rows.length} measuring summaryRef={measureRef} />
    </div>
    <DesignSummary {...props} rows={rows} emptyHint={fit.hint ? emptyHint : undefined} empty={!props.rows.length} />
  </div>
}
