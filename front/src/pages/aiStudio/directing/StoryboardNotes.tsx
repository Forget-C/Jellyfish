import { Alert, Button, Input, Space } from 'antd'
import { useEffect, useRef, useState } from 'react'
import { StudioChaptersService, type DraftAnalysis, type DraftRead, type DraftScene, type DraftShootingNote } from '../../../services/generated'
import { apiErrorMessage } from '../../../services/apiErrorMessage'
import { useUiText } from '../../../uiText'
import { selectionSpan, sourceSlice, textareaSpan } from './sourceSelection'
import { xStoryboardWindow } from './storyboardWindow'

export function intersects(note: Pick<DraftShootingNote, 'scope'>, scene: DraftScene) {
  return !note.scope || (note.scope.start < scene.span.end && scene.span.start < note.scope.end)
}

export function appliedNotes(notes: DraftShootingNote[], scene: DraftScene) {
  return notes.filter(note => intersects(note, scene) && !note.excluded?.includes(scene.id) &&
    (note.choice === 'adopt' || note.choice === 'delegate'))
}

export function notesChanged(before: DraftShootingNote[], after: DraftShootingNote[], scene: DraftScene) {
  const applied = (list: DraftShootingNote[]) => JSON.stringify(appliedNotes(list, scene)
    .map(entry => [entry.id, entry.scope, entry.choice, entry.text]))
  return applied(before) !== applied(after)
}

export function StoryboardNotes({ projectId, chapterId, draft, scene, notes, onChange }: {
  projectId: string; chapterId: string; draft: DraftRead; scene: DraftScene
  notes: DraftShootingNote[]; onChange: (notes: DraftShootingNote[]) => void
}) {
  const uiText = useUiText()
  const source = useRef<HTMLTextAreaElement>(null)
  const [reading, setReading] = useState<'select' | 'locate'>()
  const [selecting, setSelecting] = useState<string>()
  const [ranges, setRanges] = useState(new Map<string, DraftShootingNote['scope']>())
  const opener = useRef<HTMLElement>()
  const read = (button: HTMLElement, mode: 'select' | 'locate', issueId?: string) => {
    setSelecting(issueId)
    opener.current = button
    setReading(mode)
    source.current?.focus()
  }
  const closeReader = () => {
    setReading(undefined)
    opener.current?.focus()
  }
  const [reload, setReload] = useState(0)
  const [analysis, setAnalysis] = useState<DraftAnalysis>()
  const [error, setError] = useState('')
  const busy = analysis?.status === 'queued' || analysis?.status === 'running'
  useEffect(() => {
    let active = true
    let timer: ReturnType<typeof setTimeout>
    const poll = async () => {
      try {
        const { data } = await StudioChaptersService.storyboardNoteAnalysis({ projectId, chapterId, draftId: draft.id })
        if (!active || !data) return
        setAnalysis(data)
        if (['queued', 'running'].includes(data.status)) timer = setTimeout(poll, 1000)
      } catch (cause) { if (active) { setError(apiErrorMessage(cause)); setAnalysis(undefined) } }
    }
    void poll()
    return () => { active = false; clearTimeout(timer) }
  }, [chapterId, projectId, draft.id, reload])
  const analyze = async () => {
    setError('')
    setRanges(new Map())
    setReading(undefined)
    setAnalysis({ status: 'queued' })
    try {
      await StudioChaptersService.analyzeStoryboardNotes({ projectId, chapterId, draftId: draft.id,
        revision: draft.revision, requestId: crypto.randomUUID(), xStoryboardWindow })
      setReload(value => value + 1)
    } catch (cause) { setError(apiErrorMessage(cause)); setAnalysis(undefined) }
  }
  const add = (scope?: DraftShootingNote['scope']) => {
    onChange([...notes, { id: crypto.randomUUID(), choice: 'adopt', source: 'user', text: '', scope }])
  }
  const select = () => {
    const input = source.current
    if (!input || !input.value.slice(input.selectionStart, input.selectionEnd).trim()) {
      setError(uiText("请先选择一段原文"))
      return
    }
    const scope = textareaSpan(draft.raw_text, input.selectionStart, input.selectionEnd)
    if (!scope) return
    if (selecting) setRanges(new Map(ranges).set(selecting, scope))
    else add(scope)
    setError('')
    closeReader()
  }
  const locate = (button: HTMLElement, scope: DraftShootingNote['scope']) => {
    read(button, 'locate')
    requestAnimationFrame(() => {
      const input = source.current
      if (!input) return
      const offset = (index: number) => Array.from(draft.raw_text).slice(0, index).join('').replace(/\r\n?/g, '\n').length
      input.focus()
      input.setSelectionRange(scope ? offset(scope.start) : 0, scope ? offset(scope.end) : input.value.length)
    })
  }
  const issues = analysis?.report?.issues ?? []
  const suggestions = issues.filter(issue => !issue.suggestion || !notes.some(note =>
    note.text === issue.suggestion && (note.excerpt || '') === (issue.excerpt || ''))).map(issue => {
    const quote = issue.excerpt ?? ''
    const start = draft.raw_text.indexOf(quote)
    const basis = quote && start >= 0 && start === draft.raw_text.lastIndexOf(quote)
      ? selectionSpan(draft.raw_text, start, start + quote.length) : undefined
    const missing = issue.scope !== 'chapter' && (issue.scope !== 'excerpt' || !basis)
    const scope = missing ? ranges.get(issue.id)
      : issue.scope === 'chapter' ? null : basis
    const target = issue.proposed_change === 'update' ? notes.find(note => note.id === issue.note_id) : undefined
    const canApply = scope !== undefined && (issue.proposed_change === 'add' || !!target)
    const batch = canApply && issue.proposed_change === 'add' && !issue.note_id &&
      (issue.kind === 'optional' || issue.kind === 'supported') &&
      !notes.some(note => note.text === issue.suggestion) && !issues.some(other => other !== issue && other.suggestion === issue.suggestion)
    const decision = (choice: DraftShootingNote['choice']): DraftShootingNote => ({
      id: crypto.randomUUID(), text: issue.suggestion || issue.problem, excerpt: quote, source: 'check', scope, choice,
    })
    const apply = (choice: DraftShootingNote['choice']) => {
      const value = decision(choice)
      if (target && choice !== 'skip') onChange(notes.map(note => note === target ? { ...target, ...value, id: target.id } : note))
      else onChange([...notes, value])
    }
    return { issue, basis, scope, missing, target, canApply, batch, decision, apply }
  })
  const batch = suggestions.filter(item => item.batch)
  return <>
    <Space wrap>
      <Button loading={busy} onClick={() => void analyze()}>{uiText("分析全章解释")}</Button>
      <Button onClick={() => add()}>{uiText("添加全章解释")}</Button>
      <Button onClick={event => read(event.currentTarget, 'select')}>{uiText("添加选段解释")}</Button>
      <span>{uiText("可跳过")}</span>
    </Space>
    {(error || analysis?.error) && <Alert type="error" message={error || analysis?.error} />}
    {!!batch.length && <Button onClick={() => onChange([...notes, ...batch.map(item => item.decision('adopt'))])}>
      {uiText("采用无冲突建议（{{count}}）", { count: batch.length })}
    </Button>}
    {suggestions.map(({ issue, basis, scope, missing, target, canApply, apply }) => <article key={issue.id} aria-label={issue.suggestion || issue.problem}
      style={{ marginBlock: 12, overflowWrap: 'anywhere' }}>
      <strong>{issue.problem}</strong>
      {issue.suggestion && <p>{issue.suggestion}</p>}
      <Space wrap>
        {issue.excerpt ? <span>{uiText("原文依据")} · {issue.excerpt}</span> : uiText("暂无出处")}
        {basis && <Button type="link" onClick={event => locate(event.currentTarget, basis)}>{uiText("定位原文")}</Button>}
      </Space>
      <p>{scope === undefined ? uiText("请选择适用范围") : scope === null ? uiText("全章")
        : <>{uiText("适用场次")} · {draft.scenes.filter(item => intersects({ scope }, item) && !target?.excluded?.includes(item.id)).map(item => item.title).join('、')}</>}</p>
      {missing && scope && <p>{sourceSlice(draft.raw_text, scope)}</p>}
      {target && <p>{uiText("将更新解释")} · {target.text}</p>}
      {issue.kind === 'conflict' && <strong>{uiText("需要核对")}</strong>}
      {issue.proposed_change && <Space wrap>
        {missing && <>
          <Button onClick={event => read(event.currentTarget, 'select', issue.id)}>{uiText("补充范围")}</Button>
          <Button onClick={() => setRanges(new Map(ranges).set(issue.id, null))}>{uiText("适用全章")}</Button>
        </>}
        <Button disabled={!canApply} onClick={() => apply('adopt')}>{uiText("采用解释")}</Button>
        <Button disabled={!canApply} onClick={() => apply('delegate')}>{uiText("交由生成设计")}</Button>
        <Button aria-label={uiText("忽略")} onClick={() => apply('skip')}>{uiText("忽略")}</Button>
      </Space>}
    </article>)}
    {analysis?.report && !analysis.report.issues?.length && <p>{uiText("暂无建议")}</p>}
    {reading && <div onKeyDown={event => {
      if (event.key !== 'Escape') return
      event.stopPropagation()
      closeReader()
    }}>
      <textarea autoFocus ref={source} readOnly style={{ width: '100%', color: 'inherit', background: 'transparent' }}
        aria-label={uiText("解释范围原文")} rows={5} value={draft.raw_text} />
      <Space>{reading === 'select' && <Button onClick={select}>{uiText("确定选段")}</Button>}
        <Button onClick={closeReader}>{uiText("收起原文")}</Button></Space>
    </div>}
    {notes.map(note => {
      if (note.source === 'check' && note.choice === 'skip') return <p key={note.id}>
        {uiText("已忽略")} · {note.text}
        <Button type="link" onClick={() => onChange(notes.filter(item => item !== note))}>{uiText("撤销忽略")}</Button>
      </p>
      const update = (change: Partial<DraftShootingNote>) => onChange(notes.map(item => item === note ? { ...item, ...change } : item))
      const excluded = note.excluded || []
      const omit = excluded.includes(scene.id)
      const applies = draft.scenes.filter(item => intersects(note, item) && !excluded.includes(item.id))
      return <div key={note.id} style={{ marginBlock: 12 }}>
        {note.source === 'check' && note.excerpt && !note.scope && <p>{uiText("原文依据")} · {note.excerpt}</p>}
        <p>{uiText("适用场次")} · {applies.map(item => item.title).join('、') || uiText("无")}</p>
        <Space wrap>
          {note.scope ? Array.from(draft.raw_text).slice(note.scope.start, note.scope.end).join('') : uiText("全章")}
          <Button type="link" onClick={event => locate(event.currentTarget, note.scope)}>{uiText("定位原文")}</Button>
          <Button type="text" danger onClick={() => onChange(notes.filter(item => item !== note))}>{uiText("移除解释")}</Button>
        </Space>
        <Input.TextArea aria-label={uiText("解释内容")} rows={2} maxLength={10000} value={note.text}
          onChange={event => update({ text: event.target.value })} />
        <Space wrap>
          {(['adopt', 'delegate', 'skip'] as const).map(choice =>
            <Button key={choice} type={note.choice === choice ? 'primary' : 'default'} onClick={() => update({ choice })}>
              {{ adopt: uiText("采用解释"), delegate: uiText("交由生成设计"), skip: uiText("忽略") }[choice]}
            </Button>)}
          {intersects(note, scene) ? <Button disabled={note.choice === 'skip'} onClick={() =>
            update({ excluded: omit ? excluded.filter(id => id !== scene.id) : [...excluded, scene.id] })}>
            {omit ? uiText("恢复本场") : uiText("本场排除")}</Button> : uiText("不适用于本场")}
        </Space>
      </div>
    })}
  </>
}
