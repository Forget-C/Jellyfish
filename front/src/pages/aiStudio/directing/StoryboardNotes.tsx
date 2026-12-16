import { Alert, Button, Input, Space } from 'antd'
import { useEffect, useRef, useState } from 'react'
import { StudioChaptersService, type SourceSpan, type DraftAnalysis, type DraftRead, type DraftScene, type DraftShootingNote } from '../../../services/generated'
import { apiErrorMessage } from '../../../services/apiErrorMessage'
import { useUiText } from '../../../uiText'
import { selectionSpan, sourceSlice, textareaSpan } from './sourceSelection'
import { useModelConfirmation } from './StoryboardToolAdmission'
import { xStoryboardWindow } from './storyboardWindow'

export function intersects(note: Pick<DraftShootingNote, 'scope' | 'scene_ids' | 'target'>, scene: DraftScene, draft: DraftRead) {
  const target = note.target
  if (target && !draft.contexts?.[scene.id]?.objects?.some(obj => (obj.story_id || obj.id) === target.story_id &&
    (!target.appearance_id || (obj.appearance_id || 'default') === target.appearance_id))) return false
  if (note.scene_ids) return note.scene_ids.includes(scene.id)
  return !note.scope || (note.scope.start < scene.span.end && scene.span.start < note.scope.end)
}

export function appliedNotes(notes: DraftShootingNote[], scene: DraftScene, draft: DraftRead) {
  return notes.filter(note => intersects(note, scene, draft) && !note.excluded?.includes(scene.id) &&
    (note.choice === 'adopt' || note.choice === 'delegate'))
}

export function notesChanged(before: DraftShootingNote[], after: DraftShootingNote[], scene: DraftScene, draft: DraftRead) {
  const applied = (list: DraftShootingNote[]) => JSON.stringify(appliedNotes(list, scene, draft)
    .map(entry => [entry.choice, entry.text.trim(), entry.implementation || '', entry.scope, entry.target, entry.source_note_ids || [], !!entry.explicit]))
  return applied(before) !== applied(after)
}

export function useStoryboardAnalysis(projectId: string, chapterId: string, draft: DraftRead, enabled: boolean) {
  const withModel = useModelConfirmation()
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
    if (enabled) void poll()
    return () => { active = false; clearTimeout(timer) }
  }, [chapterId, projectId, draft.id, reload, enabled])
  const analyze = async () => {
    setError('')
    setAnalysis({ status: 'queued' })
    try {
      await withModel(xStoryboardModel => StudioChaptersService.analyzeStoryboardNotes({ xStoryboardModel, projectId, chapterId, draftId: draft.id,
        revision: draft.revision, requestId: crypto.randomUUID(), xStoryboardWindow }))
      setReload(value => value + 1)
    } catch (cause) { setError(apiErrorMessage(cause)); setAnalysis(undefined) }
  }
  return { analysis, busy, error: error || analysis?.error, analyze }
}

export function pendingSuggestions(analysis: DraftAnalysis, notes: DraftShootingNote[]) {
  return (analysis.report?.issues ?? []).filter(issue => !issue.suggestion || !notes.some(note =>
    note.text === issue.suggestion && (note.excerpt || '') === (issue.excerpt || '')))
}

export function StoryboardNotes({ analysis, draft, notes, onChange, locate, saveBatch, dirty, readOnly }: {
  analysis: DraftAnalysis; draft: DraftRead; dirty: boolean; readOnly: boolean
  notes: DraftShootingNote[]; onChange: (notes: DraftShootingNote[]) => void
  locate: (scope: SourceSpan) => void; saveBatch: (items: DraftShootingNote[]) => Promise<boolean>
}) {
  const uiText = useUiText()
  const [confirming, setConfirming] = useState(false)
  const [error, setError] = useState('')
  const source = useRef<HTMLTextAreaElement>(null)
  const [selecting, setSelecting] = useState<string>()
  const [ranges, setRanges] = useState(new Map<string, DraftShootingNote['scope']>())
  const opener = useRef<HTMLElement>()
  const closeReader = () => {
    setSelecting(undefined)
    setError('')
    opener.current?.focus()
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
    setError('')
    closeReader()
  }
  const issues = analysis?.report?.issues ?? []
  const suggestions = pendingSuggestions(analysis, notes).map(issue => {
    const quote = issue.excerpt ?? ''
    const start = draft.raw_text.indexOf(quote)
    const basis = quote && start >= 0 && start === draft.raw_text.lastIndexOf(quote)
      ? selectionSpan(draft.raw_text, start, start + quote.length) : undefined
    const missing = issue.scope !== 'chapter' && (issue.scope !== 'excerpt' || !basis)
    const scope = missing ? ranges.get(issue.id)
      : issue.scope === 'chapter' ? null : basis
    const target = issue.proposed_change === 'update' ? notes.find(note => note.id === issue.note_id) : undefined
    const canApply = scope !== undefined && (issue.proposed_change === 'add' || !!target)
    const batch = canApply && !missing && !!issue.suggestion && issue.proposed_change === 'add' && !issue.note_id &&
      (issue.kind === 'optional' || issue.kind === 'supported') &&
      !notes.some(note => note.text === issue.suggestion) && !issues.some(other => other !== issue && other.suggestion === issue.suggestion)
    const decision = (choice: DraftShootingNote['choice']): DraftShootingNote => ({
      id: crypto.randomUUID(), text: issue.suggestion || issue.problem, excerpt: quote, source: 'check', scope, choice,
    })
    const apply = (choice: DraftShootingNote['choice']) => {
      const value = decision(choice)
      if (target && choice !== 'skip') onChange(notes.map(note => note === target ? { ...target, ...value, id: target.id, ...(target.scene_ids && { scope: null }) } : note))
      else onChange([...notes, value])
    }
    return { issue, basis, scope, missing, target, canApply, batch, decision, apply }
  })
  const batch = suggestions.filter(item => item.batch)
  return <>
    {error && <Alert type="error" message={error} />}
    {!!batch.length && !confirming && <Button disabled={dirty || readOnly} onClick={() => setConfirming(true)}>
      {uiText("采用无冲突建议（{{count}}）", { count: batch.length })}
    </Button>}
    {confirming && <div>
      <ul>{batch.map(({ issue }) => <li key={issue.id}>{issue.suggestion}</li>)}</ul>
      <Space wrap>
        <Button onClick={() => setConfirming(false)}>{uiText("取消采用")}</Button>
        <Button type="primary" disabled={readOnly} onClick={() => void saveBatch([...notes, ...batch.map(item => item.decision('adopt'))])}>
          {uiText("确认采用")}
        </Button>
      </Space>
    </div>}
    <fieldset disabled={confirming} style={{ border: 0, padding: 0, minWidth: 0 }}>
    {suggestions.map(({ issue, basis, scope, missing, target, canApply, apply }) => <article key={issue.id} aria-label={issue.suggestion || issue.problem}
      style={{ marginBlock: 12, overflowWrap: 'anywhere' }}>
      <strong>{issue.problem}</strong>
      {issue.suggestion && <p>{issue.suggestion}</p>}
      <Space wrap>
        {issue.excerpt ? <span>{uiText("原文依据")} · {issue.excerpt}</span> : uiText("暂无出处")}
        {basis && <Button type="link" onClick={() => locate(basis)}>{uiText("定位原文")}</Button>}
      </Space>
      <p>{scope === undefined ? uiText("请选择适用范围") : scope === null ? uiText("全章")
        : <>{uiText("适用场次")} · {draft.scenes.filter(item => intersects({ scope }, item, draft) && !target?.excluded?.includes(item.id)).map(item => item.title).join('、')}</>}</p>
      {missing && scope && <p>{sourceSlice(draft.raw_text, scope)}</p>}
      {target && <p>{uiText("将更新解释")} · {target.text}</p>}
      {issue.kind === 'conflict' && <strong>{uiText("需要核对")}</strong>}
      {issue.proposed_change && <Space wrap>
        {missing && <>
          <Button disabled={readOnly} onClick={event => { opener.current = event.currentTarget; setSelecting(issue.id) }}>{uiText("补充范围")}</Button>
          <Button disabled={readOnly} onClick={() => setRanges(new Map(ranges).set(issue.id, null))}>{uiText("适用全章")}</Button>
        </>}
        <Button disabled={readOnly || !canApply} onClick={() => apply('adopt')}>{uiText("采用解释")}</Button>
        <Button disabled={readOnly || !canApply} onClick={() => apply('delegate')}>{uiText("交由生成设计")}</Button>
        <Button disabled={readOnly} aria-label={uiText("忽略")} onClick={() => apply('skip')}>{uiText("忽略")}</Button>
      </Space>}
    </article>)}
    {analysis?.report && !analysis.report.issues?.length && <p>{uiText("暂无建议")}</p>}
    {selecting && <div onKeyDown={event => {
      if (event.key !== 'Escape') return
      event.stopPropagation()
      closeReader()
    }}>
      <textarea autoFocus ref={source} readOnly style={{ width: '100%', color: 'inherit', background: 'transparent' }}
        aria-label={uiText("解释范围原文")} rows={5} value={draft.raw_text} />
      <Space><Button disabled={readOnly} onClick={select}>{uiText("确定选段")}</Button>
        <Button onClick={closeReader}>{uiText("收起原文")}</Button></Space>
    </div>}
    {notes.map(note => {
      if (note.source === 'check' && note.choice === 'skip') return <p key={note.id}>
        {uiText("已忽略")} · {note.text}
        <Button disabled={readOnly} type="link" onClick={() => onChange(notes.filter(item => item !== note))}>{uiText("撤销忽略")}</Button>
      </p>
      return <div key={note.id}>
        {note.source === 'check' && note.excerpt && !note.scope && <p>{uiText("原文依据")} · {note.excerpt}</p>}
        <Input.TextArea readOnly aria-label={uiText("解释内容")} rows={2} value={note.text} />
      </div>
    })}
    </fieldset>
  </>
}
