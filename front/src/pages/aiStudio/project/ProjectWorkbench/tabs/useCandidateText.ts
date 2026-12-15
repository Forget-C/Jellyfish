import { useCallback, useEffect, useRef, useState } from 'react'
import type { CandidateEdit, CrossSceneItem, DraftRead } from '../../../../../services/generated'
import { apiErrorMessage } from '../../../../../services/apiErrorMessage'
import { useUiText } from '../../../../../uiText'
import type { useCandidateEdits } from '../../../directing/useCandidateEdits'

type Text = { name: string; description: string }
type Pending = { row: CrossSceneItem; text: Text; choice?: CandidateEdit; failed?: boolean }

export type CandidateTextEditor = {
  initial?: Text & Pick<CandidateEdit, 'appearance_id' | 'appearance_name'>
  change: (text: Text, choice?: CandidateEdit) => void
  flush?: () => void
  busy: boolean
}

const key = (row: CrossSceneItem) => row.task_id + ':' + row.candidate.id

/** 明确选择与尚未发出的文字一起暂存，避免使用相同修订并发写入。上一批回执只清理发出时的输入版本。 */
export function useCandidateText(save: ReturnType<typeof useCandidateEdits>['save'], onUpdate: (draft: DraftRead) => void,
  blocked: boolean, onError: (message: string) => void) {
  const uiText = useUiText()
  const [pending, setPending] = useState<Record<string, Pending>>({})
  const [due, setDue] = useState(false)
  const [writing, setWriting] = useState(false)
  const sending = useRef(false)
  const timer = useRef<number>()
  useEffect(() => () => clearTimeout(timer.current), [])
  const flush = () => {
    clearTimeout(timer.current)
    setDue(true)
  }
  const valid = (item: Pending) => !!item.text.name.trim() && !item.failed
  useEffect(() => {
    if (!due || sending.current || writing || blocked) return
    setDue(false)
    const entries = Object.values(pending).filter(valid)
    if (!entries.length) return
    sending.current = true
    setWriting(true)
    void save(entries.map(({ row, text, choice }) => [row, { ...choice, name: text.name.trim(), description: text.description.trim() }])).then(({ data }) => {
      if (!data) throw new Error(uiText("草稿保存失败"))
      onUpdate(data)
      setPending(current => Object.fromEntries(Object.entries(current).filter(([id, item]) => !valid(item) || pending[id] !== item)))
    }).catch(error => {
      setPending(current => Object.fromEntries(Object.entries(current).map(([id, item]) =>
        [id, valid(item) && pending[id] === item ? { ...item, failed: true } : item])))
      onError(apiErrorMessage(error))
    }).finally(() => { sending.current = false; setWriting(false) })
  }, [due, writing, blocked, pending, save, onUpdate, onError, uiText])

  const unsaved = Object.values(pending)
  const busy = writing || unsaved.some(valid)
  const failed = unsaved.filter(item => item.failed).length
  const invalid = unsaved.filter(item => !item.text.name.trim())
  const retry = async () => {
    onError('')
    setPending(current => Object.fromEntries(Object.entries(current).map(([id, item]) =>
      [id, item.failed ? { ...item, failed: false } : item])))
    flush()
    return true
  }
  const editor = (row: CrossSceneItem): CandidateTextEditor => ({
    initial: pending[key(row)] && { ...pending[key(row)].choice, ...pending[key(row)].text },
    busy,
    flush,
    change: (text, choice) => {
      const id = key(row)
      setPending(current => ({ ...current, [id]: { row, text, choice: { ...current[id]?.choice, ...choice } } }))
      clearTimeout(timer.current)
      if (choice) flush()
      else timer.current = window.setTimeout(flush, 800)
    },
  })
  const problem = (row: CrossSceneItem) => {
    const item = pending[key(row)]
    return item && !valid(item)
  }
  const discard = useCallback((keys?: Set<string>) => setPending(current => keys
    ? Object.fromEntries(Object.entries(current).filter(([, item]) => !keys.has(item.row.candidate.id))) : {}), [])
  return { busy, failed, invalid, problem, editor, flush, retry, discard, unsaved }
}
