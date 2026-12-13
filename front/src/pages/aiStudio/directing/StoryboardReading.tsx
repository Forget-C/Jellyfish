import { Alert, Button, Input, Select, Space } from 'antd'
import { useLayoutEffect, useRef, useState, type MutableRefObject, type ReactNode } from 'react'
import type { DraftRead, DraftScene, DraftShootingNote, SourceSpan } from '../../../services/generated'
import { useUiText } from '../../../uiText'
import { intersects } from './StoryboardNotes'
import { sourceSlice } from './sourceSelection'
import './storyboard-reading.css'

/** 在原始字符边界上切段，同一段可命中多条解释。装饰和操作不写入正文。 */
export function StoryboardReading({ draft, scene, full, setFull, actions, children,
  editId, value, onEdit, disabled, change, save, cancel, error, field }: {
  editId?: string; value?: DraftShootingNote; onEdit: (note: DraftShootingNote) => void
  disabled: boolean; change: (value?: DraftShootingNote) => void; save: () => Promise<boolean>
  cancel: () => void; error: string; field: MutableRefObject<HTMLElement | undefined>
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
  const visible = notes.filter(note => note.id === editId || (focus ? note.scope && related(note.scope, focus) : all || intersects(note, scene)))
  const adding = value && !notes.some(item => item.id === editId)
  if (adding) visible.unshift(value)
  const update = (patch: Partial<DraftShootingNote>) => value && change({ ...value, ...patch })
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
        <Button disabled={disabled || !!editId} onClick={() => onEdit({
          id: crypto.randomUUID(), text: '', choice: 'adopt', source: 'user',
        })}>{uiText("添加全章解释")}</Button>
        {actions}
      </Space>
      <div ref={list} role="region" aria-label={uiText("解释列表")}>
        {visible.map(note => {
          const editing = note.id === editId
          const current = editing && value ? value : note
          const exclusions = current.excluded ?? []
          const excluded = exclusions.includes(scene.id)
          const applies = draft.scenes.filter(item => intersects(current, item) && !exclusions.includes(item.id))
          return <article key={note.id} data-excluded={!!excluded}>
            <small>{uiText(note.scope ? "选段" : "全章")} · {uiText(note.choice === 'delegate' ? "交由生成设计"
              : note.choice === 'skip' ? "已忽略" : note.choice === 'review' ? "待核对" : "采用解释")}</small>
            {excluded && <small>{uiText("本场已排除")}</small>}
            {!editing && <p>{note.text}</p>}
            {note.scope && <button type="button" aria-label={uiText("定位原文") + ' · ' + note.text}
              onClick={() => locate(note.scope!)}>{sourceSlice(draft.raw_text, note.scope)}</button>}
            <small>{uiText("适用 {{count}} 场", { count: applies.length })} · {applies.map(item => item.title).join('、') || uiText("无")}</small>
            {editing ? <div>
              {value ? <>
                <Input.TextArea aria-label={uiText("解释内容")} autoFocus rows={3} maxLength={10000} disabled={disabled}
                  value={value.text} onFocus={event => { field.current = event.target }} onChange={event => update({ text: event.target.value })} />
                <Space wrap>
                  {(['adopt', 'delegate', 'skip'] as const).map(choice =>
                    <Button key={choice} aria-label={choice === 'skip' ? uiText("忽略") : undefined} disabled={disabled} aria-pressed={value.choice === choice}
                      type={value.choice === choice ? 'primary' : 'default'} onClick={() => update({ choice })}>
                      {{ adopt: uiText("采用解释"), delegate: uiText("交由生成设计"), skip: uiText("忽略") }[choice]}
                    </Button>)}
                  {intersects(value, scene) && <Button disabled={disabled || value.choice === 'skip'} onClick={() =>
                    update({ excluded: excluded ? exclusions.filter(id => id !== scene.id) : [...exclusions, scene.id] })}>
                    {excluded ? uiText("恢复本场") : uiText("本场排除")}
                  </Button>}
                  {!adding && <Button danger disabled={disabled} onClick={() => change()}>{uiText("移除解释")}</Button>}
                </Space>
              </> : <p>{uiText("移除解释")} · {note.text}</p>}
              {error && <Alert type="error" message={error} />}
              <Space>
                <Button disabled={disabled} onClick={cancel}>{uiText("取消编辑")}</Button>
                <Button type="primary" disabled={disabled || (!!value && !value.text.trim())} onClick={() => void save()}>{uiText("保存共享解释")}</Button>
              </Space>
            </div> : <Button id={'edit-note-' + note.id} type="link" disabled={disabled || !!editId}
              onClick={() => onEdit(note)}>{uiText("编辑解释")}</Button>}
          </article>
        })}
        {children}
      </div>
    </section>
  </section>
}
