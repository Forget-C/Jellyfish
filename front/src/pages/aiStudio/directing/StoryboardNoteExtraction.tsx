import { useModelConfirmation, useStoryboardToolsBlocked } from './StoryboardToolAdmission'
import { Button, Checkbox, Popover, Space } from 'antd'
import { useEffect, useState } from 'react'
import { apiErrorMessage } from '../../../services/apiErrorMessage'
import { StudioChaptersService, type DraftRead, type DraftShootingNote } from '../../../services/generated'
import { useUiText } from '../../../uiText'
import { sourceSlice } from './sourceSelection'
import { xStoryboardWindow } from './storyboardWindow'

/** 只提炼所选说明，结果经原有保存入口核对影响后再写入草稿。 */
export function StoryboardNoteExtraction({ draft, projectId, chapterId, disabled, save, saveError }: {
  draft: DraftRead; projectId: string; chapterId: string; disabled: boolean; saveError: string
  save: (items: DraftShootingNote[]) => Promise<boolean>
}) {
  const uiText = useUiText()
  const withModel = useModelConfirmation()
  const toolsBlocked = useStoryboardToolsBlocked()
  const [open, setOpen] = useState(false)
  const [selected, setSelected] = useState<string[]>([])
  const [taskId, setTaskId] = useState('')
  const [sending, setSending] = useState(false)
  const [error, setError] = useState('')
  const [pending, setPending] = useState<DraftShootingNote[]>()
  const start = async () => {
    setSending(true)
    setError('')
    try {
      const receipt = await withModel(xStoryboardModel => StudioChaptersService.extractStoryboardNotes({ xStoryboardModel,
        projectId, chapterId, draftId: draft.id, xStoryboardWindow, requestId: crypto.randomUUID(),
        requestBody: { revision: draft.revision, source_note_ids: selected },
      }))
      if (!receipt) return
      const { data } = receipt
      if (!data) throw new Error(uiText("提炼失败"))
      setTaskId(data.task_id)
    } catch (cause) { setError(apiErrorMessage(cause)) }
    finally { setSending(false) }
  }
  useEffect(() => {
    if (!taskId) return
    let active = true
    let timer: ReturnType<typeof setTimeout>
    const poll = async () => {
      try {
        const { data } = await StudioChaptersService.storyboardNoteExtractionPreview({ projectId, chapterId, draftId: draft.id, taskId })
        if (!active) return
        if (data && ['queued', 'running'].includes(data.status)) {
          timer = setTimeout(poll, 900)
          return
        }
        if (data?.status !== 'succeeded') throw new Error(uiText("提炼失败"))
        setPending(data.notes ?? [])
      } catch (cause) { if (active) setError(apiErrorMessage(cause)) }
    }
    void poll()
    return () => { active = false; clearTimeout(timer) }
  }, [projectId, chapterId, draft.id, taskId, uiText])
  const busy = sending || (!!taskId && !error && !pending)
  const close = () => {
    setOpen(false)
    setTaskId('')
    setPending(undefined)
    setSelected([])
    setError('')
  }
  const apply = async () => {
    if (pending && await save([...(draft.shooting_notes ?? []), ...pending])) close()
  }
  return <Popover trigger="click" placement="bottomRight" open={open} onOpenChange={setOpen} content={
    <div style={{ width: 'min(360px, calc(100vw - 48px))' }}>
      <div style={{ maxHeight: '45dvh', overflowY: 'auto', overflowWrap: 'anywhere' }}>
        {pending ? pending.length ? pending.map(item => <p key={item.id}>
          {uiText(item.conflict_span ? "正文冲突" : item.explicit ? "确认后生效" : "待采用")} · {item.text}<br />
          <small>{item.scene_ids ? draft.scenes.filter(s => item.scene_ids?.includes(s.id)).map(s => s.title).join('、') : uiText("全章")}</small>
        </p>) : <p>{uiText("没有新增解释")}</p> : draft.source_notes?.filter(item => item.category !== 'excluded').map((item, i) =>
          <div key={item.id}><Checkbox disabled={disabled || busy} checked={selected.includes(item.id)}
            onChange={event => setSelected(event.target.checked ? [...selected, item.id] : selected.filter(id => id !== item.id))}>
            {uiText("说明 {{n}}", { n: i + 1 })} · {sourceSlice(draft.raw_text, item.span)}
          </Checkbox></div>)}
      </div>
      {(error || saveError) && <small role="status">{error || saveError}</small>}
      <Space wrap style={{ marginTop: 8 }}>
        <Button onClick={close} disabled={busy || disabled}>{uiText(pending?.length ? "放弃建议" : "关闭")}</Button>
        {pending ? !!pending.length && <Button type="primary" disabled={disabled} onClick={() => void apply()}>
          {uiText("应用提炼结果")}
        </Button> : <Button type="primary" loading={busy} disabled={toolsBlocked || disabled || !selected.length} onClick={() => void start()}>
          {uiText(error ? "重试提炼" : "开始提炼")}
        </Button>}
      </Space>
    </div>
  }>
    <Button disabled={toolsBlocked || disabled}>{uiText("提炼解释")}</Button>
  </Popover>
}
