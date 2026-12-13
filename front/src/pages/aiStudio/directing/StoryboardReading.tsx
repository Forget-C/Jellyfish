import { Button, Select, Space } from 'antd'
import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import type { DraftRead, DraftScene, SourceSpan } from '../../../services/generated'
import { useUiText } from '../../../uiText'
import { intersects } from './StoryboardNotes'
import { sourceSlice } from './sourceSelection'
import './storyboard-reading.css'

/** 在原始字符边界上切段，同一段可命中多条解释。装饰和操作不写入正文。 */
export function StoryboardReading({ draft, scene, full, setFull, actions, children }: {
  draft: DraftRead; scene: DraftScene; full: boolean; setFull: (full: boolean) => void
  actions: ReactNode; children: ReactNode
}) {
  const uiText = useUiText()
  const [size, setSize] = useState(16)
  const [all, setAll] = useState(false)
  const [focus, setFocus] = useState<SourceSpan>()
  const source = useRef<HTMLDivElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const chars = Array.from(draft.raw_text)
  const notes = draft.shooting_notes ?? []
  const { start, end } = full ? { start: 0, end: chars.length } : scene.span
  const cuts = [...new Set([start, end, scene.span.start, ...notes.flatMap(note =>
    note.scope ? [note.scope.start, note.scope.end] : [])])].filter(n => n >= start && n <= end).sort((a, b) => a - b)
  const related = (span: SourceSpan, range: SourceSpan) => span.start < range.end && span.end > range.start
  const visible = notes.filter(note => focus ? note.scope && related(note.scope, focus) : all || intersects(note, scene))
  useLayoutEffect(() => {
    if (list.current) list.current.scrollTop = 0
    if (full || focus) source.current?.querySelector('[data-locate=true]')?.scrollIntoView({ block: 'nearest' })
    else if (source.current) source.current.scrollTop = 0
  }, [full, focus, scene.id, all])
  const locate = (span: SourceSpan) => {
    if (span.start < start || span.end > end) setFull(true)
    setFocus(span)
  }
  return <section className="storyboard-reading">
    <section>
      <Space wrap>
        <h4>{uiText("场次原文")}</h4>
        <Button onClick={() => { setFull(!full); setFocus(undefined) }}>{uiText(full ? "本场原文" : "全章原文")}</Button>
        <Select aria-label={uiText("原文字号")} value={size} onChange={setSize}
          options={[14, 16, 18, 20, 24].map(value => ({ value, label: uiText("{{value}} 号", { value }) }))} />
        {focus && <Button onClick={() => setFocus(undefined)}>{uiText("清除定位")}</Button>}
      </Space>
      <div ref={source} role="region" aria-label={uiText("原文正文")} className="chapter-source-text" style={{ fontSize: size }}>
        {cuts.slice(1).map((end, i) => {
          const span = { start: cuts[i], end }
          const text = chars.slice(span.start, end).join('')
          const active = focus ? related(span, focus) : false
          const target = span.start === (focus?.start ?? scene.span.start)
          if (!notes.some(note => note.scope && related(note.scope, span))) return <span key={end} data-locate={target}>{text}</span>
          return <mark role="button" tabIndex={0} key={end} aria-label={uiText("定位关联解释")}
            data-locate={target} aria-pressed={active} onClick={() => {
              if (document.getSelection()?.isCollapsed !== false) locate(span)
            }} onKeyDown={event => {
              if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); locate(span) }
            }}>{text}</mark>
        })}
      </div>
    </section>
    <section>
      <Space wrap>
        <h4 tabIndex={-1} id={'notes-' + scene.id}>{uiText("拍摄解释")}</h4>
        <Button onClick={() => { setFocus(undefined); setAll(!all) }}>{uiText(all ? "本场解释" : "全部解释")}</Button>
        {actions}
      </Space>
      <div ref={list} role="region" aria-label={uiText("解释列表")}>
        {visible.map(note => {
          const excluded = note.excluded?.includes(scene.id)
          const applies = draft.scenes.filter(item => intersects(note, item) && !note.excluded?.includes(item.id))
          return <article key={note.id} data-excluded={!!excluded}>
            <small>{uiText(note.scope ? "选段" : "全章")} · {uiText(note.choice === 'delegate' ? "交由生成设计"
              : note.choice === 'skip' ? "已忽略" : note.choice === 'review' ? "待核对" : "采用解释")}</small>
            {excluded && <small>{uiText("本场已排除")}</small>}
            <p>{note.text}</p>
            {note.scope && <button type="button" aria-label={uiText("定位原文") + ' · ' + note.text}
              onClick={() => locate(note.scope!)}>{sourceSlice(draft.raw_text, note.scope)}</button>}
            <small>{uiText("适用 {{count}} 场", { count: applies.length })} · {applies.map(item => item.title).join('、') || uiText("无")}</small>
          </article>
        })}
        {!focus && children}
      </div>
    </section>
  </section>
}
