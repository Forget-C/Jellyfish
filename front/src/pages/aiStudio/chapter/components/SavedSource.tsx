import { useState } from 'react'
import { Alert, Button, InputNumber, Modal, Space } from 'antd'
import { useUiText } from '../../../../uiText'
import { apiErrorMessage } from '../../../../services/apiErrorMessage'
import { StudioChaptersService, type FactUse } from '../../../../services/generated'

export function SavedSource({ projectId }: { projectId: string }) {
  const t = useUiText()
  const [open, setOpen] = useState(false)
  return <>
    <Button onClick={() => setOpen(true)}>{t('查证章节出处')}</Button>
    {open && <SourceDialog key={projectId} projectId={projectId} close={() => setOpen(false)} />}
  </>
}

function SourceDialog({ projectId, close }: { projectId: string; close: () => void }) {
  const t = useUiText()
  const [chapter, setChapter] = useState<number | null>(null)
  const [event, setEvent] = useState<number | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [fact, setFact] = useState<FactUse>()
  const clear = () => { setError(''); setFact(undefined) }
  async function read() {
    if (!chapter || !event) return
    clear()
    setBusy(true)
    try {
      const { data } = await StudioChaptersService.savedChapterSource({ projectId, chapterIndex: chapter, event })
      if (data) setFact(data)
      else setError(t('未找到正式依据'))
    } catch (reason) {
      setError(apiErrorMessage(reason))
    } finally {
      setBusy(false)
    }
  }
  return <Modal open title={t('查证章节出处')} onCancel={close} footer={null}>
    <p>{t('按本项目最新正式稿中的顺序查找，章节和事件都从 1 开始。')}</p>
    <Space wrap>
      <label>{t('章节序号')} <InputNumber min={1} precision={0} disabled={busy}
        value={chapter} onChange={value => { clear(); setChapter(value) }} /></label>
      <label>{t('事件序号')} <InputNumber min={1} precision={0} disabled={busy}
        value={event} onChange={value => { clear(); setEvent(value) }} /></label>
      <Button loading={busy} disabled={!chapter || !event} onClick={read}>{t('读取正式依据')}</Button>
    </Space>
    {error && <Alert type="error" message={error} />}
    {fact && <section aria-live="polite">
      <p>{fact.status}{fact.revision && ` · ${t('正式记录')} #${fact.revision}`}</p>
      {fact.status === '无匹配' && <p>{t('该位置没有可查的正式事件，请核对序号。')}</p>}
      {fact.status === '失效' && <p>{t('原依据已失效，不能引用旧稿。')}</p>}
      <p>{[fact.action, fact.story_time, fact.layer, fact.audience].filter(Boolean).join(' · ')}</p>
      {fact.participants?.map(person => <p key={person.identity_id + person.start + person.role}>
        {person.excerpt} → {person.name} · {[person.role, ...person.additional_roles ?? []].join('、')}
      </p>)}
      {fact.sources?.map(source => <blockquote key={source.start}>
        <span>{source.excerpt}</span> [{source.start}, {source.start + Array.from(source.excerpt).length})
      </blockquote>)}
      {[...fact.restrictions ?? [], ...fact.questions ?? []].map(note => <p key={note}>{note}</p>)}
    </section>}
  </Modal>
}
