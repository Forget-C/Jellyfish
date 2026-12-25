import { Alert, Button, Modal, Spin } from 'antd'
import { useEffect, useRef, useState } from 'react'
import { ApiError, StudioChaptersService, type ChapterRead } from '../../../../services/generated'
import { useUiText } from '../../../../uiText'

type Props = {
  chapterId: string; projectId: string; start: number; excerpt: string; judgment: string
  verify: () => Promise<boolean>
  onUnavailable: () => void
}

/** 保留原入口及其未保存表单。每次打开和切回窗口先核对正式判断，拒绝按同名或章序回退。 */
export function ChapterSourceLink({ chapterId, projectId, start, excerpt, judgment, verify, onUnavailable }: Props) {
  const t = useUiText()
  const [open, setOpen] = useState(false)
  const [record, setRecord] = useState<ChapterRead>()
  const [error, setError] = useState('')
  const trigger = useRef<HTMLButtonElement>(null)
  const mark = useRef<HTMLElement>(null)
  useEffect(() => {
    if (!open) return
    let generation = 0
    async function read() {
      const ticket = ++generation
      setRecord(undefined)
      setError('')
      try {
        const { data } = await StudioChaptersService.getChapterApiV1StudioChaptersChapterIdGet({ chapterId })
        const current = data && data.id === chapterId && data.project_id === projectId && excerpt &&
          Array.from(data.raw_text ?? '').slice(start, start + Array.from(excerpt).length).join('') === excerpt &&
          await verify()
        if (ticket !== generation) return
        if (current) setRecord(data)
        else setError(t('原位置或判断已变更，请返回重新核对'))
      } catch (reason) {
        if (ticket !== generation) return
        setError(t(reason instanceof ApiError && [401, 403, 404].includes(reason.status)
          ? '原章已移除或无权查阅' : '原章出处暂不可读'))
      }
    }
    void read()
    window.addEventListener('focus', read)
    return () => { generation++; window.removeEventListener('focus', read) }
  }, [open, chapterId, projectId, start, excerpt, verify, t])
  useEffect(() => { if (record) mark.current?.scrollIntoView({ block: 'center' }) }, [record])
  const text = Array.from(record?.raw_text ?? '')
  const close = () => {
    setOpen(false)
    setRecord(undefined)
    if (error) onUnavailable()
    setError('')
  }
  return <>
    <Button size="small" ref={trigger} onClick={() => setOpen(true)}>{t('定位章内原句')}</Button>
    <Modal title={t('章内原句')} open={open} onCancel={close} centered focusTriggerAfterClose={false}
      afterClose={() => trigger.current?.focus({ preventScroll: true })}
      styles={{ mask: error ? { background: 'var(--app-bg, #fff)' } : undefined, body: { maxHeight: 'max(64px, calc(100dvh - 180px))', overflowY: 'auto', overflowWrap: 'anywhere' } }}
      footer={<Button onClick={close}>{t('返回原条目')}</Button>}>
      {error ? <Alert type="warning" message={error} /> : !record ? <Spin /> :
        <article tabIndex={0}>
          <h3>{record.index}. {record.title} · #{start + 1}</h3>
          <p>{judgment}</p>
          <div style={{ whiteSpace: 'pre-wrap' }}>{text.slice(0, start).join('')}<mark ref={mark}>{excerpt}</mark>{text.slice(start + Array.from(excerpt).length).join('')}</div>
        </article>}
    </Modal>
  </>
}
