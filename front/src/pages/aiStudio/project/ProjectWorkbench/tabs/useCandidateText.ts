import { useCallback, useEffect, useRef, useState } from 'react'
import type { CrossSceneItem, DraftRead } from '../../../../../services/generated'
import { apiErrorMessage } from '../../../../../services/apiErrorMessage'
import { useUiText } from '../../../../../uiText'
import type { useCandidateEdits } from '../../../directing/useCandidateEdits'

type Text = { name: string; description: string }
type Pending = { row: CrossSceneItem; text: Text; failed?: boolean }

export type CandidateTextEditor = {
  initial?: Text
  change: (text: Text) => void
  flush?: () => void
  busy: boolean
}

const key = (row: CrossSceneItem) => row.task_id + ':' + row.candidate.id

/** 暂存由全场管理持有，切换详情不会卸载队列。上一批回执只清理发出时的输入版本。 */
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
    void save(entries.map(({ row, text }) => [row, { name: text.name.trim(), description: text.description.trim() }])).then(({ data }) => {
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
    initial: pending[key(row)]?.text,
    busy,
    flush,
    change: text => {
      setPending(current => ({ ...current, [key(row)]: { row, text } }))
      clearTimeout(timer.current)
      timer.current = window.setTimeout(flush, 800)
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
