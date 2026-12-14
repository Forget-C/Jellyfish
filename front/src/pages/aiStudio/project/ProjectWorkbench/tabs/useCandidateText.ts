import { useEffect, useRef, useState } from 'react'
import type { CrossSceneItem, DraftRead } from '../../../../../services/generated'
import { apiErrorMessage } from '../../../../../services/apiErrorMessage'
import { useUiText } from '../../../../../uiText'
import type { useCandidateEdits } from '../../../directing/useCandidateEdits'

type Text = { name: string; description: string }
type Pending = { row: CrossSceneItem; text: Text }

export type CandidateTextEditor = {
  initial?: Text
  change: (text: Text) => void
  flush: () => void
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
  const [failed, setFailed] = useState(false)
  const sending = useRef(false)
  const timer = useRef<number>()
  useEffect(() => () => clearTimeout(timer.current), [])
  const flush = () => {
    clearTimeout(timer.current)
    setDue(true)
  }
  useEffect(() => {
    if (!due || sending.current || writing || blocked) return
    setDue(false)
    const entries = Object.values(pending)
    if (!entries.length) return
    sending.current = true
    setWriting(true)
    void save(entries.map(({ row, text }) => [row, text])).then(({ data }) => {
      if (!data) throw new Error(uiText("草稿保存失败"))
      setFailed(false)
      onUpdate(data)
      setPending(current => Object.fromEntries(Object.entries(current).filter(([id, item]) => pending[id] !== item)))
    }).catch(error => {
      setFailed(true)
      onError(apiErrorMessage(error))
    }).finally(() => { sending.current = false; setWriting(false) })
  }, [due, writing, blocked, pending, save, onUpdate, onError, uiText])

  const busy = writing || (!failed && !!Object.keys(pending).length)
  const editor = (row: CrossSceneItem): CandidateTextEditor => ({
    initial: pending[key(row)]?.text,
    busy,
    flush,
    change: text => {
      if (!text.name.trim()) return
      setFailed(false)
      setPending(current => ({ ...current, [key(row)]: { row, text: { name: text.name.trim(), description: text.description.trim() } } }))
      clearTimeout(timer.current)
      timer.current = window.setTimeout(flush, 800)
    },
  })
  return { busy, failed, editor, flush, discard: () => { setFailed(false); setPending({}) } }
}
