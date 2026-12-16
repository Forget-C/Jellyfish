import { EditOutlined, MoreOutlined, DownOutlined } from '@ant-design/icons'
import { StoryboardMenu } from './StoryboardSecondary'
import { Alert, Button, Checkbox, Input, Select, Space } from 'antd'
import { useEffect, useLayoutEffect, useRef, useState, type MutableRefObject, type ReactNode } from 'react'
import type { DraftRead, DraftScene, DraftShootingNote, SourceSpan } from '../../../services/generated'
import { useUiText } from '../../../uiText'
import { intersects } from './StoryboardNotes'
import { readSourceSelection, sourceSlice, textareaSpan } from './sourceSelection'
import './storyboard-reading.css'

/** 在原始字符边界上切段，同一段可命中多条解释。装饰和操作不写入正文。 */
export function StoryboardReading({ chapterScene, initialNotes, draft, scene, full, setFull, actions, suggestions, children,
  editId, value, onEdit, disabled, change, save, cancel, error, field }: {
  chapterScene: MutableRefObject<string | undefined>
  initialNotes?: boolean
  editId?: string; value?: DraftShootingNote; onEdit: (note: DraftShootingNote) => void
  disabled: boolean; change: (value?: DraftShootingNote) => void; save: () => Promise<boolean>
  cancel: () => void; error: string; field: MutableRefObject<HTMLElement | undefined>
  draft: DraftRead; scene: DraftScene; full: boolean; setFull: (full: boolean) => void
  suggestions?: (locate: (span: SourceSpan) => void) => ReactNode
  actions: ReactNode; children: ReactNode
}) {
  const uiText = useUiText()
  const [previousScene] = useState(chapterScene.current)
  const [pane, setPane] = useState<'source' | 'notes'>(initialNotes ? 'notes' : 'source')
  const returnTo = useRef<HTMLElement>()
  const [size, setSize] = useState(16)
  const [view, setView] = useState('scene')
  const [returnPosition, setReturnPosition] = useState<{
    full: boolean; focus?: SourceSpan; sourceTop: number; listTop: number; trigger: HTMLElement
  }>()
  const [sceneSearch, setSceneSearch] = useState('')
  const matches = draft.scenes.filter((item, index) =>
    (String(index + 1) + ' ' + item.title).toLowerCase().includes(sceneSearch.trim().toLowerCase()))
  const [filter, setFilter] = useState<SourceSpan>()
  const normalFocus = useState<SourceSpan>()
  const suggestionFocus = useState<SourceSpan>()
  const [focus, setFocus] = suggestions ? suggestionFocus : normalFocus
  const source = useRef<HTMLDivElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const chars = Array.from(draft.raw_text)
  const notes = draft.shooting_notes ?? []
  const targets = new Map<string, { label: string; target: NonNullable<DraftShootingNote['target']> }>()
  for (const item of draft.scenes) {
    for (const [index, object] of (draft.contexts?.[item.id]?.objects ?? []).entries()) {
      const story = object.story_id || object.id
      const appearance = object.appearance_id || 'default'
      const name = draft.story_names?.[story] || object.name
      const look = draft.appearances?.[story]?.[appearance]?.name || uiText("默认形象")
      // 用首次出现的场次和成员顺序区分同名选项，保存时只写制作身份。
      const origin = ' · ' + item.title + ' #' + (index + 1)
      if (!targets.has(story)) targets.set(story, { label: uiText("对象") + ' · ' + name + origin, target: { story_id: story } })
      const key = story + '/' + appearance
      if (!targets.has(key)) targets.set(key, { label: uiText("形象") + ' · ' + name + ' · ' + look + origin,
        target: { story_id: story, appearance_id: appearance } })
    }
  }
  const sources = draft.source_notes ?? []
  const numbered = sources.filter(item => item.category !== 'excluded')
  const sourceLabel = (item: typeof sources[number]) => item.category === 'excluded'
    ? uiText("主动排除") : uiText("说明 {{n}}", { n: numbered.indexOf(item) + 1 })
  const sourceById = new Map(sources.map(item => [item.id, item]))
  const { start, end } = full ? { start: 0, end: chars.length } : scene.span
  const [selection, setSelection] = useState<SourceSpan>()
  const [selecting, setSelecting] = useState(false)
  const selectionTools = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const tools = selectionTools.current
    if (!tools || !selection) return
    const position = () => {
      const selected = document.getSelection()
      if (!selected?.rangeCount || !source.current) return
      const text = selected.getRangeAt(0).getBoundingClientRect()
      const panel = source.current.getBoundingClientRect()
      const touch = window.matchMedia('(pointer: coarse)').matches
      const left = touch ? panel.left : text.left
      const top = touch || text.height > panel.height - tools.offsetHeight ? panel.bottom - tools.offsetHeight : text.bottom + 8 + tools.offsetHeight < innerHeight
        ? text.bottom + 8 : text.top - tools.offsetHeight - 8
      Object.assign(tools.style, {
        left: Math.max(8, Math.min(left, innerWidth - tools.offsetWidth - 8)) + 'px',
        top: Math.max(8, Math.min(top, innerHeight - tools.offsetHeight - 8)) + 'px',
      })
    }
    position()
    window.addEventListener('scroll', position, true)
    window.addEventListener('resize', position)
    return () => {
      window.removeEventListener('scroll', position, true)
      window.removeEventListener('resize', position)
    }
  }, [selection, selecting])
  const [message, setMessage] = useState('')
  const keyboard = useRef<HTMLTextAreaElement>(null)
  const addTrigger = useRef<HTMLButtonElement>(null)
  const trigger = useRef<HTMLElement>()
  const raw = chars.slice(start, end).join('')
  const chapterSpan = (span: SourceSpan): SourceSpan => ({ start: start + span.start, end: start + span.end })
  const dragging = useRef(false)
  const pressed = useRef<HTMLElement>()
  const pending = useRef<SourceSpan>()
  useEffect(() => {
    const read = () => {
      if (source.current && !dragging.current) setSelection(readSourceSelection(source.current))
    }
    const release = () => {
      if (!dragging.current) return
      pressed.current?.setAttribute('tabindex', '0')
      pressed.current = undefined
      dragging.current = false
      read()
    }
    document.addEventListener('pointerup', release)
    document.addEventListener('pointercancel', release)
    document.addEventListener('selectionchange', read)
    return () => {
      document.removeEventListener('selectionchange', read)
      document.removeEventListener('pointerup', release)
      document.removeEventListener('pointercancel', release)
    }
  }, [])
  const edit = (note: DraftShootingNote) => {
    setPane('notes')
    setSceneSearch('')
    onEdit(note)
  }
  const add = (scope?: SourceSpan) => edit({ id: crypto.randomUUID(), text: '', choice: 'adopt', source: 'user', scope })
  const choose = (button: HTMLElement) => {
    pending.current = undefined
    setPane('source')
    trigger.current = button
    setSelecting(true)
    setMessage('')
  }
  const close = (restore = true) => {
    setSelecting(false)
    setMessage('')
    setPane('notes')
    if (selecting && restore) requestAnimationFrame(() => trigger.current?.focus())
  }
  const confirm = (range?: SourceSpan) => {
    const input = keyboard.current
    const span = range ?? (input && textareaSpan(raw, input.selectionStart, input.selectionEnd))
    if (!span) return setMessage(uiText("请先选择一段原文"))
    const scope = chapterSpan(span)
    close(false)
    document.getSelection()?.removeAllRanges()
    if (value) update({ scope, scene_ids: null })
    else add(scope)
  }
  const cuts = [...new Set([start, end, scene.span.start, ...(focus ? [focus.start, focus.end] : []),
    ...sources.flatMap(item => [item.span.start, item.span.end]), ...notes.flatMap(note =>
    note.scope ? [note.scope.start, note.scope.end] : [])])].filter(n => n >= start && n <= end).sort((a, b) => a - b)
  const related = (span: SourceSpan, range: SourceSpan) => span.start < range.end && span.end > range.start
  const linked = (note: DraftShootingNote, span: SourceSpan) => (note.scope && related(note.scope, span)) ||
    note.source_note_ids?.some(id => {
      const item = sourceById.get(id)
      return item && related(item.span, span)
    })
  const visible = notes.filter(note => note.id === editId || (filter ? linked(note, filter)
    : view === 'review' ? note.choice === 'review' : view === 'all' || intersects(note, scene, draft)))
  const adding = value && !notes.some(item => item.id === editId)
  if (adding) visible.unshift(value)
  const update = (patch: Partial<DraftShootingNote>) => value && change({ ...value, ...patch })
  const key = 'storyboard-reading:' + draft.id + ':'
  const textKey = key + (full ? 'chapter' : 'scene:' + scene.id)
  const notesKey = key + 'notes:' + scene.id
  const remember = (key: string, top: number) => {
    try { localStorage.setItem(key, String(top)) } catch { /* 仍可阅读。 */ }
  }
  const position = (key: string) => {
    try { return Number(localStorage.getItem(key)) || 0 } catch { return 0 }
  }
  useLayoutEffect(() => {
    if (list.current) list.current.scrollTop = filter || view !== 'scene' ? 0 : position(notesKey)
  }, [filter, notesKey, view])
  useLayoutEffect(() => {
    const top = position(textKey)
    const changed = previousScene && previousScene !== scene.id
    if (full) chapterScene.current = scene.id
    if (focus || (full && (!top || changed))) source.current?.querySelector('[data-locate=true]')?.scrollIntoView({ block: focus ? 'nearest' : 'start' })
    else if (source.current) source.current.scrollTop = top
  }, [full, focus, textKey, chapterScene, scene.id, previousScene])
  const locate = (span: SourceSpan) => {
    returnTo.current = document.activeElement instanceof HTMLElement ? document.activeElement : undefined
    setPane('source')
    if (span.start < start || span.end > end) setFull(true)
    setFocus({ ...span })
  }
  // 暂时跳到出处或适用场次的原文，不切换编辑上下文，也不提交当前输入。
  const visit = (span: SourceSpan, trigger: HTMLElement) => {
    setReturnPosition({ full, focus, sourceTop: source.current?.scrollTop ?? 0, listTop: list.current?.scrollTop ?? 0, trigger })
    locate(span)
  }
  const back = () => {
    if (!returnPosition) return
    setPane('notes')
    setFull(returnPosition.full)
    setFocus(returnPosition.focus)
    setReturnPosition(undefined)
    requestAnimationFrame(() => {
      if (source.current) source.current.scrollTop = returnPosition.sourceTop
      if (list.current) list.current.scrollTop = returnPosition.listTop
      returnPosition.trigger.focus({ preventScroll: true })
    })
  }
  const showNotes = (span?: SourceSpan) => {
    setReturnPosition(undefined)
    if (span) {
      setFocus(span)
      if (!suggestions) setFilter(span)
    }
    setPane('notes')
    if (!span && returnTo.current) requestAnimationFrame(() => returnTo.current?.focus({ preventScroll: true }))
  }
  return <section className="storyboard-reading" data-pane={pane}>
    <div className="storyboard-reading-switch">
      <Button aria-label={uiText("原文")} aria-pressed={pane === 'source'} type={pane === 'source' ? 'primary' : 'default'}
        onClick={() => setPane('source')}>{uiText("原文")}</Button>
      <Button aria-pressed={pane === 'notes'} type={pane === 'notes' ? 'primary' : 'default'} disabled={selecting}
        onClick={() => showNotes()}>{uiText("拍摄解释")}</Button>
    </div>
    <section className="storyboard-source-pane">
      <Space wrap>
        <Select aria-label={uiText("原文范围")} disabled={selecting} value={full ? 'chapter' : 'scene'}
          options={[{ label: uiText("本场原文"), value: 'scene' }, { label: uiText("全章原文"), value: 'chapter' }]}
          onChange={value => {
            setSelection(undefined)
            setReturnPosition(undefined)
            setFull(value === 'chapter')
            setFocus(undefined)
            if (!suggestions) setFilter(undefined)
          }} />
        <Select aria-label={uiText("原文字号")} value={size} onChange={setSize}
          options={[14, 16, 18, 20, 24].map(value => ({ value, label: uiText("{{value}} 号", { value }) }))} />
        {returnPosition && <Button onClick={back}>{uiText("返回解释")}</Button>}
        {focus && !returnPosition && <Button onClick={() => { setFocus(undefined); if (!suggestions) setFilter(undefined) }}>{uiText("清除定位")}</Button>}
        {selection && !selecting &&
          <div className="storyboard-selection-actions" role="toolbar" aria-label={uiText("选区操作")}
            ref={selectionTools} onMouseDown={event => event.preventDefault()}>
            <Button onClick={() => void navigator.clipboard.writeText(sourceSlice(raw, selection))
              .catch(() => setMessage(uiText("复制失败，可选中正文手动复制")))}>{uiText("复制选区")}</Button>
            {!suggestions && !disabled && (!editId || value) &&
              <Button onClick={() => confirm(selection)}>{uiText(value ? "确定选段" : "添加解释")}</Button>}
            <Button onClick={() => { document.getSelection()?.removeAllRanges(); setSelection(undefined) }}>
              {uiText(value ? "取消选段" : "取消选区")}
            </Button>
          </div>}
      </Space>
      {message && <Alert type="warning" message={message} />}
      {selecting && <div onKeyDown={event => {
        if (event.key === 'Escape') { event.stopPropagation(); close() }
      }}>
        <textarea autoFocus ref={keyboard} readOnly rows={8} value={raw} aria-label={uiText("解释范围原文")}
          style={{ width: '100%', fontSize: size, background: 'transparent', color: 'inherit' }} />
        <Space><Button disabled={disabled} onPointerDown={() => {
          const input = keyboard.current
          pending.current = input && textareaSpan(raw, input.selectionStart, input.selectionEnd) || undefined
        }} onClick={() => confirm(pending.current)}>{uiText("确定选段")}</Button>
          <Button onClick={() => close()}>{uiText("取消选段")}</Button></Space>
      </div>}
      <div hidden={selecting} ref={source}
        onScroll={event => { if (!focus) remember(textKey, event.currentTarget.scrollTop) }}
        onPointerDown={() => { dragging.current = true }} role="region" aria-label={uiText("原文正文")} className="chapter-source-text" style={{ fontSize: size }}>
        {cuts.slice(1).map((end, i) => {
          const span = { start: cuts[i], end }
          const text = chars.slice(span.start, end).join('')
          const active = focus ? related(span, focus) : false
          const target = span.start === (focus?.start ?? scene.span.start)
          if (!active && !notes.some(note => linked(note, span))) return <span key={end} data-locate={target}>{text}</span>
          return <mark role="button" tabIndex={0} onPointerDown={event => {
            // Chrome 在可聚焦元素上会阻止原生拖选，释放指针后恢复键盘入口。
            pressed.current = event.currentTarget
            pressed.current.removeAttribute('tabindex')
          }} key={end} aria-label={uiText("定位关联解释")}
            data-locate={target} aria-pressed={active} onClick={() => {
              if (document.getSelection()?.isCollapsed !== false) showNotes(span)
            }} onKeyDown={event => {
              if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); showNotes(span) }
            }}>{text}</mark>
        })}
      </div>
    </section>
    {suggestions && <section>{suggestions(locate)}</section>}
    <section style={suggestions ? { display: 'none' } : undefined}>
      <Space wrap>
        <Select id={'notes-' + scene.id} aria-label={uiText("解释范围")} value={view}
          options={[{ label: uiText("本场解释"), value: 'scene' }, { label: uiText("全部解释"), value: 'all' }, { label: uiText("待核对"), value: 'review' }]}
          onChange={value => { setFocus(undefined); setFilter(undefined); setReturnPosition(undefined); setView(value) }} />
        <StoryboardMenu menu={{ items: [
          { key: 'all', label: uiText("添加全章解释"), onClick: () => add() },
          { key: 'excerpt', label: uiText("添加选段解释"), onClick: () => choose(addTrigger.current!) },
        ] }}>
          <Button aria-label={uiText("添加")} ref={addTrigger} disabled={disabled || !!editId || selecting}>{uiText("添加")} <DownOutlined /></Button>
        </StoryboardMenu>
        {actions}
      </Space>
      <div ref={list} onScroll={event => { if (!filter && view === 'scene') remember(notesKey, event.currentTarget.scrollTop) }}
        role="region" aria-label={uiText("解释列表")}>
        {visible.map(note => {
          const editing = note.id === editId
          const current = editing && value ? value : note
          const targetKey = current.target && current.target.story_id + (current.target.appearance_id ? '/' + current.target.appearance_id : '')
          const exclusions = current.excluded ?? []
          const excluded = exclusions.includes(scene.id)
          const unassigned = !!current.removed_scenes?.length && !current.scene_ids && !current.scope
          const applies = unassigned ? [] : draft.scenes.filter(item => intersects(current, item, draft) && !exclusions.includes(item.id))
          return <article key={note.id} data-excluded={!!excluded}>
            <small>{uiText(current.explicit ? "原文明示" : current.source === 'check' ? "AI 建议" : "用户填写")} · {uiText(unassigned ? "解释范围需核对" : current.scene_ids ? "指定场次" : current.scope ? "选段" : "全章")} · {uiText(current.choice === 'delegate' ? "交由生成设计"
              : current.choice === 'skip' ? "已忽略" : current.choice === 'review' ? "待核对" : "采用解释")}</small>
            {!!current.removed_scenes?.length && <small>{uiText("原指定场次")} · {current.removed_scenes.join('、')}</small>}
            {!!current.removed_exclusions?.length && <small>{uiText("原排除场次")} · {current.removed_exclusions.join('、')}</small>}
            {excluded && <small>{uiText("本场已排除")}</small>}
            {!editing && <p>{note.text}</p>}
            {targetKey && <small>{targets.get(targetKey)?.label ?? uiText("对象或形象需核对")}</small>}
            {current.extracted_text && current.extracted_text !== current.text &&
              <small>{uiText("初次提炼")} · {current.extracted_text}</small>}
            {!editing && current.implementation && <p>{uiText("方案实现")} · {current.implementation}</p>}
            {current.scope && <button type="button" aria-label={uiText("定位原文") + ' · ' + note.text}
              onClick={() => locate(current.scope!)}>{sourceSlice(draft.raw_text, current.scope)}</button>}
            {current.conflict_span && <button type="button" disabled={selecting}
              onClick={event => visit(current.conflict_span!, event.currentTarget)}>
              {uiText("正文冲突")} · {sourceSlice(draft.raw_text, current.conflict_span)}
            </button>}
            {sources.map(item => current.source_note_ids?.includes(item.id) && <button type="button" key={item.id}
              aria-label={item.category === 'excluded' ? sourceLabel(item) : uiText("定位说明 {{n}} 原文", { n: numbered.indexOf(item) + 1 })} disabled={selecting}
              onClick={event => visit(item.span, event.currentTarget)}>
              {sourceLabel(item)} · {sourceSlice(draft.raw_text, item.span)}
            </button>)}
            <small>{uiText("适用 {{count}} 场", { count: applies.length })} · {applies.map(item => item.title).join('、') || uiText("无")}</small>
            {!!current.source_note_ids?.length && !!applies.length && <Space wrap>
              {applies.map(item => <Button key={item.id} type="link" size="small" disabled={selecting}
                aria-label={uiText("定位适用场次 · {{title}}", { title: item.title })}
                onClick={event => visit(item.span, event.currentTarget)}>{item.title}</Button>)}
            </Space>}
            {editing ? <div>
              {value ? <>
                <Input.TextArea aria-label={uiText("解释内容")} autoFocus rows={3} maxLength={10000} disabled={disabled}
                  value={value.text} onFocus={event => { field.current = event.target }} onChange={event => update({ text: event.target.value, explicit: false, source: 'user' })} />
                <Input.TextArea aria-label={uiText("方案实现")} placeholder={uiText("方案实现")} rows={2} maxLength={2000}
                  disabled={disabled} value={value.implementation ?? ''} onChange={event => update({ implementation: event.target.value })} />
                {(targets.size > 0 || targetKey) && <Select allowClear showSearch optionFilterProp="label" style={{ width: '100%' }}
                  aria-label={uiText("适用对象或形象")} placeholder={uiText("适用对象或形象")} disabled={disabled || selecting}
                  value={targetKey || undefined} options={Array.from(targets, ([key, item]) => ({ value: key, label: item.label }))}
                  onChange={key => update({ target: targets.get(key)?.target ?? null })} />}
                {!!sources.length && <Select mode="multiple" style={{ width: '100%' }} disabled={disabled || selecting}
                  aria-label={uiText("关联说明")} placeholder={uiText("关联说明")} optionFilterProp="label"
                  options={sources.map(item => ({ value: item.id,
                    label: sourceLabel(item) + ' · ' + sourceSlice(draft.raw_text, item.span) }))}
                  value={value.source_note_ids ?? []} onChange={ids => update({ source_note_ids: ids, explicit: false, source: 'user' })} />}
                <Space wrap>
                  <Button disabled={disabled} onClick={event => choose(event.currentTarget)}>{uiText("调整范围")}</Button>
                  {!value.scene_ids && <Button disabled={disabled || selecting}
                    onClick={() => update({ scope: null, scene_ids: [scene.id] })}>{uiText("指定场次")}</Button>}
                  {(unassigned || value.scope || value.scene_ids) && <Button disabled={disabled || selecting} onClick={() => update({ scope: null, scene_ids: null, removed_scenes: [] })}>{uiText("适用全章")}</Button>}
                  {(['adopt', 'delegate', 'skip'] as const).map(choice =>
                    <Button key={choice} aria-label={choice === 'skip' ? uiText("忽略") : undefined} disabled={disabled || (unassigned && choice !== 'skip')} aria-pressed={value.choice === choice}
                      type={value.choice === choice ? 'primary' : 'default'} onClick={() => update({ choice })}>
                      {{ adopt: uiText("采用解释"), delegate: uiText("交由生成设计"), skip: uiText("忽略") }[choice]}
                    </Button>)}
                  {(!adding || intersects(value, scene, draft)) && <StoryboardMenu menu={{ items: [
                    intersects(value, scene, draft) ? {
                      key: 'exclude', label: excluded ? uiText("恢复本场") : uiText("本场排除"),
                      disabled: value.choice === 'skip', onClick: () => update({
                        excluded: excluded ? exclusions.filter(id => id !== scene.id) : [...exclusions, scene.id],
                      }),
                    } : null,
                    adding ? null : { key: 'remove', danger: true, label: uiText("移除解释"), onClick: () => change() },
                  ] }}>
                    <Button disabled={disabled || selecting} aria-label={uiText("解释操作")} icon={<MoreOutlined />} />
                  </StoryboardMenu>}
                </Space>
                {value.scene_ids && <div role="group" aria-label={uiText("指定场次")}>
                  <Space.Compact block>
                    <Input allowClear aria-label={uiText("搜索场次")} placeholder={uiText("搜索场次")}
                      value={sceneSearch} onChange={event => setSceneSearch(event.target.value)} />
                    <Button aria-label={uiText("全选")} disabled={disabled || !matches.length}
                      onClick={() => update({ scene_ids: draft.scenes.filter(item => matches.includes(item) || value.scene_ids?.includes(item.id))
                        .map(item => item.id) })}>{uiText("全选")}</Button>
                  </Space.Compact>
                  <div className="storyboard-note-scenes">
                    {matches.map(item => <Checkbox key={item.id} disabled={disabled} checked={value.scene_ids?.includes(item.id)}
                      onChange={event => update({ scene_ids: draft.scenes.filter(candidate =>
                        item === candidate ? event.target.checked : value.scene_ids?.includes(candidate.id)).map(candidate => candidate.id) })}>
                      {draft.scenes.indexOf(item) + 1} · {item.title}
                    </Checkbox>)}
                  </div>
                </div>}
              </> : <p>{uiText("移除解释")} · {note.text}</p>}
              {error && <Alert type="error" message={error} />}
              <Space style={{ display: 'flex', justifyContent: 'flex-end' }}>
                <Button disabled={disabled} onClick={() => { close(); cancel() }}>{uiText("取消编辑")}</Button>
                <Button type="primary" disabled={disabled || selecting || value?.scene_ids?.length === 0 || (!!value && !value.text.trim())} onClick={() => void save()}>{uiText("保存共享解释")}</Button>
              </Space>
            </div> : <Button id={'edit-note-' + note.id} type="link" disabled={disabled || selecting || !!editId}
              onClick={() => edit(note)} icon={<EditOutlined />} aria-label={uiText("编辑解释")} />}
          </article>
        })}
        {children}
      </div>
    </section>
  </section>
}
