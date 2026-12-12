import { Alert, Button, Input, Space } from 'antd'
import { useEffect, useRef, useState } from 'react'
import { StudioChaptersService, type DraftAnalysis, type DraftRead, type DraftScene, type DraftShootingNote } from '../../../services/generated'
import { apiErrorMessage } from '../../../services/apiErrorMessage'
import { useUiText } from '../../../uiText'
import { textareaSpan } from './sourceSelection'
import { xStoryboardWindow } from './storyboardWindow'

export function intersects(note: DraftShootingNote, scene: DraftScene) {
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
  const opener = useRef<HTMLElement>()
  const read = (button: HTMLElement, mode: 'select' | 'locate') => {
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
    setAnalysis({ status: 'queued' })
    try {
      await StudioChaptersService.analyzeStoryboardNotes({ projectId, chapterId, draftId: draft.id,
        revision: draft.revision, requestId: crypto.randomUUID(), xStoryboardWindow })
      setReload(value => value + 1)
    } catch (cause) { setError(apiErrorMessage(cause)); setAnalysis(undefined) }
  }
  const add = (text = '', scope?: DraftShootingNote['scope']) => {
    onChange([...notes, { id: crypto.randomUUID(), choice: 'adopt', source: text ? 'check' : 'user', text, scope }])
  }
  const select = () => {
    const input = source.current
    if (!input || !input.value.slice(input.selectionStart, input.selectionEnd).trim()) {
      setError(uiText("请先选择一段原文"))
      return
    }
    const scope = textareaSpan(draft.raw_text, input.selectionStart, input.selectionEnd)
    if (!scope) return
    add('', scope)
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
  return <>
    <Space wrap>
      <Button loading={busy} onClick={() => void analyze()}>{uiText("分析全章解释")}</Button>
      <Button onClick={() => add()}>{uiText("添加全章解释")}</Button>
      <Button onClick={event => read(event.currentTarget, 'select')}>{uiText("添加选段解释")}</Button>
      <span>{uiText("可跳过")}</span>
    </Space>
    {(error || analysis?.error) && <Alert type="error" message={error || analysis?.error} />}
    {analysis?.report?.issues?.map(issue => <p key={issue.id}>{issue.problem} {issue.excerpt}
      {issue.suggestion && <Button disabled={notes.some(item => item.text === issue.suggestion)}
        onClick={() => add(issue.suggestion)}>{uiText("添加建议")} · {issue.suggestion}</Button>}</p>)}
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
      const update = (change: Partial<DraftShootingNote>) => onChange(notes.map(item => item === note ? { ...item, ...change } : item))
      const excluded = note.excluded || []
      const omit = excluded.includes(scene.id)
      const applies = draft.scenes.filter(item => intersects(note, item) && !excluded.includes(item.id))
      return <div key={note.id} style={{ marginBlock: 12 }}>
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
