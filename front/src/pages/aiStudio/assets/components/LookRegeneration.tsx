import { useState } from 'react'
import { Alert, Button, Modal, Space } from 'antd'
import { StudioCharacterLooksService, type LookTaskBasis, type LookRegenerationPreview } from '../../../../services/generated'
import { apiErrorMessage } from '../../../../services/apiErrorMessage'
import { useUiText } from '../../../../uiText'
import { LookTaskDetails } from './LookTaskDetails'

type Mode = 'original' | 'latest' | 'retry'
type Preview = LookRegenerationPreview & { mode: Mode; requestId: string }

/** 每次预览独立分配请求号，同一预览提交回执丢失后仍使用原号。 */
export function LookRegeneration({ taskId, basis, retry }: {
  taskId: string
  basis: Pick<LookTaskBasis, 'look_id' | 'character_id'>
  retry?: { disabled: boolean; setBusy: (value: boolean) => void; onCommitted: (label: string) => void }
}) {
  const t = useUiText()
  const target = { taskId, characterId: basis.character_id, lookId: basis.look_id }
  const [preview, setPreview] = useState<Preview>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [created, setCreated] = useState('')
  const open = async (mode: Mode) => {
    setBusy(true)
    setError('')
    try {
      const { data } = await StudioCharacterLooksService.previewLookRegeneration({ ...target, mode })
      if (!data) throw new Error(t('预览结果缺失'))
      setPreview({ ...data, mode, requestId: crypto.randomUUID() })
    } catch (reason) { setError(apiErrorMessage(reason)) }
    finally { setBusy(false) }
  }
  const submit = async () => {
    if (!preview || busy) return
    retry?.setBusy(true)
    setBusy(true)
    setError('')
    try {
      const { data } = await StudioCharacterLooksService.submitLookRegeneration({
        ...target, mode: preview.mode, requestBody: { request_id: preview.requestId, render_id: preview.render_id },
      })
      if (!data?.task_id) throw new Error(t('任务结果加载失败'))
      setCreated(data.task_id)
      retry?.onCommitted(t('定妆照生成任务'))
      setPreview(undefined)
    } catch (reason) { setError(apiErrorMessage(reason)) }
    finally { setBusy(false); retry?.setBusy(false) }
  }
  const warning = error && <Alert type="warning" message={error} />
  return <>
    {retry ? <Button size="small" disabled={busy || retry.disabled}
      onClick={() => open('retry')}>{t('重试此角度')}</Button> : <Space wrap>
      <Button disabled={busy} onClick={() => open('original')}>{t('按原参数再生')}</Button>
      <Button disabled={busy} onClick={() => open('latest')}>{t('按最新资料再生')}</Button>
    </Space>}
    {created && <p className="break-all">{t('已提交新任务')} · {created}</p>}
    {!preview && warning}
    {preview && <Modal open centered title={t('新任务预览')} zIndex={1500} width={660}
      okText={t('确认生成新任务')} onOk={submit} confirmLoading={busy} maskClosable={false}
      onCancel={() => { setPreview(undefined); setError('') }} keyboard={!busy} closable={!busy} cancelButtonProps={{ disabled: busy }}>
      <div className="max-h-[60vh] overflow-y-auto break-all">
        <strong>{t(retry ? '重试此角度' : preview.mode === 'original' ? '按原参数再生' : '按最新资料再生')} · {t('原任务')} {taskId}</strong>
        <p>{t('目标套别')} · {target.lookId}</p>
        <LookTaskDetails basis={preview.basis} />
      </div>
      {warning}
    </Modal>}
  </>
}
