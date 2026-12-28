import { Alert, Button, Checkbox, Modal } from 'antd'
import { useState } from 'react'
import { StudioChaptersService, type DeletionPreview } from '../../../../services/generated'
import { useUiText } from '../../../../uiText'
import { fields } from '../../project/ProjectWorkbench/tabs/StoryEvidence'
import { StoryReviewItems } from '../../project/ProjectWorkbench/tabs/StoryReviewItems'
import { CanvasLossDetails, PlanLossDetails, TaskLossDetails, planBusy } from './PlanLossDetails'
import catalog from '../../storyFields.json'

/** 读取一次正式章源的影响。取消不留选择，提交失配后须重新预览。 */
export function ChapterDeletion({ chapterId, title, disabled, canWrite, done }: {
  chapterId: string; title: string; disabled: boolean; canWrite: () => boolean; done: () => void
}) {
  const t = useUiText()
  const [plan, setPlan] = useState<DeletionPreview>()
  const [settings, setSettings] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const preview = async () => {
    if (!canWrite() || busy || disabled) return
    setBusy(true)
    try {
      const { data } = await StudioChaptersService.chapterDeletionPreview({ chapterId })
      if (!canWrite()) return
      if (data) {
        if (plan?.token !== data.token) setSettings([])
        setChanged(!!plan && plan.token !== data.token)
        setPlan(data)
        setFailed(false)
      }
      else setFailed(true)
    } catch { setFailed(true) }
    finally { setBusy(false) }
  }
  const submit = async () => {
    if (!plan || disabled || busy || failed || !canWrite()) return
    setBusy(true)
    try {
      await StudioChaptersService.confirmChapterDeletion({ chapterId, requestBody: { token: plan.token, settings } })
      done()
    } catch {
      setFailed(true)
      await preview()
    } finally { setBusy(false) }
  }
  const [changed, setChanged] = useState(false)
  const cancel = () => {
    if (busy) return
    setPlan(undefined)
    setSettings([])
    setFailed(false)
  }
  const active = plan?.chapter_tasks?.some(job => ['queued', 'running'].includes(job.status))
  const blocked = active || plan?.plans?.some(planBusy) || plan?.canvases?.some(canvas => !!canvas.blocked)
  const warning = failed && <Alert type="warning" message={t('无法确认删除结果，请检查章节与权限后重新预览。')} />
  return <>
    <Button danger type="text" disabled={disabled || busy} onClick={() => void preview()}>{t('预览删章')}</Button>
    {!plan && warning}
    <Modal styles={{ body: { maxHeight: '55dvh', overflowY: 'auto', overflowWrap: 'anywhere' } }} open={!!plan} destroyOnHidden title={t('删除章节')} onCancel={cancel}
      footer={<><Button disabled={busy} onClick={cancel}>{t('取消')}</Button>
        {failed ? <Button loading={busy} onClick={() => void preview()}>{t('重新预览')}</Button>
          : <Button danger type="primary" disabled={disabled || blocked} loading={busy} onClick={() => void submit()}>{t('确认删除章节')}</Button>}</>}>
      <p>「{title}」{t('的原文、章史和本章画布将一并删除，无法撤销。')}</p>
      <p>{t('章节保存记录')} {plan?.history_count} · {t('剧本')} {t('共 {{count}} 场', { count: plan?.script_scenes ?? 0 })}</p>
      <TaskLossDetails tasks={plan?.chapter_tasks ?? []} />
      {active && <Alert type="warning" message={t('请先结束方案编辑和在途任务，再重新预览')} />}
      {plan?.plans?.map(item => {
        const canvas = plan.canvases?.find(row => plan.canvas_plans?.[row.id] === item.id)
        return <section key={item.id}>
          <PlanLossDetails plan={item} paired={!!canvas} wholeChapter />
          {canvas && <CanvasLossDetails canvas={canvas} />}
        </section>
      })}
      {plan?.canvases?.filter(row => !plan.canvas_plans?.[row.id]).map(canvas => <section key={canvas.id}>
        <strong>{t('独立画布')}</strong>
        <CanvasLossDetails canvas={canvas} />
      </section>)}
      {!!plan?.shared_files?.length && <p>{t('共享引用')} · {plan.shared_files.join('、')}</p>}
      {!!plan?.canvases?.length && <p>{t('解除引用会保留项目文件。')}</p>}
      {warning}
      {changed && <Alert type="warning" message={t('依据已变，请重新核对此项')} />}
      {plan && <SourceChoices plan={plan} settings={settings} setSettings={setSettings} busy={busy || failed} />}
    </Modal>
  </>
}

/** 保存与删章共用逐项独立设定选择，决定由调用方随正式操作提交。 */
export function SourceChoices({ plan, settings, setSettings, busy }: {
  plan: DeletionPreview; settings: string[]; setSettings: (next: string[]) => void; busy: boolean
}) {
  const t = useUiText()
  const definitions: Record<string, { label: string }> = catalog.fields
  return <>
      {plan?.items.length ? <p>{t('勾选要转为独立项目设定的事实。未勾选且失去支持的事实保留原决定，暂停采用，等待复核。')}</p>
        : <p>{t('没有需要撤回的项目出处。')}</p>}
      <StoryReviewItems key={plan.token} items={plan.items} title={item => item.subject + ' · ' + item.value}
        summary={t('受影响事实') + ' ' + plan.items.length + ' · ' + t('转为独立设定') + ' ' + settings.length}>{item => <p key={item.id}>
        <Checkbox disabled={busy || item.effect === '撤回反证'} checked={settings.includes(item.id)}
          onChange={e => setSettings(e.target.checked ? [...settings, item.id] : settings.filter(id => id !== item.id))}>
          {item.subject} · {t(fields[item.field] ?? definitions[item.field]?.label ?? item.field)} · {item.value} · {item.scope} · {t(item.effect)}
        </Checkbox>
      </p>}</StoryReviewItems>
  </>
}
