import { Button, Tag } from 'antd'
import { StudioGenerationTasksService, type CharacterLookRead, type LookTaskRead } from '../../../../services/generated'
import { apiErrorMessage } from '../../../../services/apiErrorMessage'
import { useUiText } from '../../../../uiText'
import { angleLabels } from './ResourceReferencePage'
import { LookRegeneration } from './LookRegeneration'
import { LookDelivery } from './LookDelivery'

export function lookTaskLabel(task: LookTaskRead) {
  if (task.submission_unknown) return '外发受理未知，请先核实原任务。再次生成可能重复消耗。'
  if (task.archive_successor) return '已尝试取回，请查看归档任务'
  if (task.archived_file_id && task.delivery_status !== 'published') return '已归档，未写入套别'
  if (task.delivery_status === 'published') return '生成成功'
  if (task.archive_action === 'unavailable') return '原图无法取回'
  if (task.archive_action) return '已成图，未归档'
  return ({
    queued: '排队中', running: '生成中', succeeded: task.delivery_status === 'published' ? '生成成功' : '生成成功，结果未写入', failed: '生成失败', cancelled: '已取消',
  } as Record<string, string>)[task.status] ?? task.status
}

export function LookTasks({ selected, looks, saving, setSaving, generationDisabled, setError, onCommitted, showRecord, recordLabel }: {
  selected: CharacterLookRead
  looks: CharacterLookRead[]
  saving: boolean
  setSaving: (value: boolean) => void
  generationDisabled: boolean
  setError: (error: string) => void
  onCommitted: (label: string) => void
  showRecord: (id: string) => void
  recordLabel: string
}) {
  const t = useUiText()
  return <>
    {selected.tasks?.map(task => <div key={task.task_id} className="mb-2 break-all" role="status">
      {t(angleLabels[task.view_angle] ?? task.view_angle)} · <Tag>{t(lookTaskLabel(task))}</Tag>{!task.submission_unknown && task.error} {task.task_id}
      <LookDelivery task={task} look={selected} looks={looks} busy={saving} setBusy={setSaving} onCommitted={onCommitted} />
      {task.archive_source && <span>{t('原任务')} · {task.archive_source}</span>}
      {task.archive_action && task.archive_action !== 'unavailable' &&
        <Button size="small" disabled={saving} onClick={async () => {
          setSaving(true)
          try {
            await StudioGenerationTasksService.recoverAppearanceArchive({ taskId: task.task_id })
            onCommitted(t('生成记录'))
          }
          catch (e) { setError(apiErrorMessage(e)) }
          finally { setSaving(false) }
        }}>{t(task.archive_action === 'retrieve' ? '取回原图并重新归档' : '检查留存并重新归档')}</Button>}
      {task.status === 'failed' && !task.archive_action && !task.archive_successor && !task.archived_file_id && task.generation && selected.tasks?.find(item => item.view_angle === task.view_angle) === task &&
        <LookRegeneration taskId={task.task_id} basis={{ character_id: selected.character_id, look_id: selected.id }}
          retry={{ disabled: saving || generationDisabled, setBusy: setSaving, onCommitted }} />}
      {task.generation && <Button type="link" onClick={() => showRecord(task.task_id)}>{recordLabel}</Button>}
    </div>)}
  </>
}
