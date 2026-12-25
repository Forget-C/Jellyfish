import { Alert, Button, Checkbox, Modal } from 'antd'
import { useState } from 'react'
import { StudioChaptersService, type DeletionPreview } from '../../../../services/generated'
import { useUiText } from '../../../../uiText'
import { fields } from '../../project/ProjectWorkbench/tabs/StoryEvidence'
import catalog from '../../storyFields.json'

/** 读取一次正式章源的影响。取消不留选择，提交失配后须重新预览。 */
export function ChapterDeletion({ chapterId, title, disabled, done }: {
  chapterId: string; title: string; disabled: boolean; done: () => void
}) {
  const t = useUiText()
  const [plan, setPlan] = useState<DeletionPreview>()
  const [settings, setSettings] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const preview = async () => {
    setBusy(true)
    setSettings([])
    setFailed(false)
    try {
      const { data } = await StudioChaptersService.chapterDeletionPreview({ chapterId })
      if (data) setPlan(data)
      else setFailed(true)
    } catch { setFailed(true) }
    finally { setBusy(false) }
  }
  const submit = async () => {
    if (!plan || disabled || busy) return
    setBusy(true)
    try {
      await StudioChaptersService.confirmChapterDeletion({ chapterId, requestBody: { token: plan.token, settings } })
      done()
    } catch {
      setFailed(true)
      setPlan(undefined)
    } finally { setBusy(false) }
  }
  const definitions: Record<string, { label: string }> = catalog.fields
  return <>
    <Button danger type="text" disabled={disabled || busy} onClick={() => void preview()}>{t('预览删章')}</Button>
    {failed && <Alert type="warning" message={t('无法确认删除结果，请检查章节与权限后重新预览。')} />}
    <Modal open={!!plan} title={t('删除章节')} onCancel={() => !busy && setPlan(undefined)}
      footer={<><Button disabled={busy} onClick={() => setPlan(undefined)}>{t('取消')}</Button>
        <Button danger type="primary" disabled={disabled} loading={busy} onClick={() => void submit()}>{t('确认删除章节')}</Button></>}>
      <p>「{title}」{t('的原文、章史和本章画布将一并删除，无法撤销。')}</p>
      {plan?.items.length ? <p>{t('勾选要转为独立项目设定的事实。未勾选且失去支持的事实保留原决定，暂停采用，等待复核。')}</p>
        : <p>{t('没有需要撤回的项目出处。')}</p>}
      {plan?.items.map(item => <p key={item.id}>
        <Checkbox disabled={busy || item.effect === '撤回反证'} checked={settings.includes(item.id)}
          onChange={e => setSettings(e.target.checked ? [...settings, item.id] : settings.filter(id => id !== item.id))}>
          {item.subject} · {t(fields[item.field] ?? definitions[item.field]?.label ?? item.field)} · {item.value} · {item.scope} · {t(item.effect)}
        </Checkbox>
      </p>)}
    </Modal>
  </>
}
