import { Button, Input, InputNumber, Modal, Radio, Space, message } from 'antd'
import { useRef, useState } from 'react'
import { FilmService, StudioChaptersService, type SourceDecision, type SourceIncrement } from '../../../../services/generated'
import { useUiText } from '../../../../uiText'

type Pending = {
  id: string
  question: string
  excerpt?: string
  events?: number[]
  scope?: SourceIncrement['scope']
  resource?: SourceIncrement['resource']
  increments?: SourceIncrement[]
}

const resources = { requests: '请求次数', input: '输入量', output: '输出量', tools: '工具次数', seconds: '活跃秒数', corrections: '修正次数' }

export function AnalysisQuestion({ taskId, chapterId, editable, canWrite }: {
  taskId: string; chapterId: string; editable: boolean; canWrite: () => boolean
}) {
  const t = useUiText()
  const trigger = useRef<HTMLButtonElement>(null)
  const [pending, setPending] = useState<Pending>()
  const [busy, setBusy] = useState(false)
  const [action, setAction] = useState<SourceDecision['action']>()
  const [answer, setAnswer] = useState('')
  const [amount, setAmount] = useState<number | null>(null)

  const open = async () => {
    setBusy(true)
    try {
      const { data } = await FilmService.getTaskResultApiV1FilmTasksTaskIdResultGet({ taskId })
      const item = data?.result?.pending as Pending | undefined
      if (!item?.id || data?.stage !== 'awaiting_source_answer') return message.info(t('事项已失效'))
      setPending(item)
      setAnswer('')
      setAmount(null)
      setAction(item.resource ? undefined : 'answer')
    } catch {
      message.error(t('读取原文分析失败'))
    } finally {
      setBusy(false)
    }
  }
  const submit = async () => {
    if (!pending || !action || busy || !canWrite()) return
    const decision: SourceDecision = { task_id: taskId, question_id: pending.id, action }
    if (action === 'answer') decision.answer = answer.trim()
    if (action === 'extend') {
      if (pending.increments) decision.increments = pending.increments
      else decision.amount = amount
    }
    setBusy(true)
    try {
      await StudioChaptersService.analyzeChapterSource({ chapterId, requestBody: { request_id: crypto.randomUUID(), decision } })
      setPending(undefined)
    } catch {
      message.error(t('提交失败，请重新核对待答事项和额度'))
    } finally {
      setBusy(false)
    }
  }
  const grant = (row: Pick<SourceIncrement, 'scope' | 'resource'>) =>
    t(row.scope === 'operation' ? '本次操作' : '本次任务') + ' · ' + t(resources[row.resource])
  const close = () => {
    if (busy) return
    setPending(undefined)
    requestAnimationFrame(() => trigger.current?.focus())
  }
  // 外层编辑抽屉也监听 Escape，弹窗处理时不能同时退出章节。
  return <span onKeyDown={event => {
    if (!pending || event.key !== 'Escape' || event.nativeEvent.isComposing) return
    event.stopPropagation()
    close()
  }}>
    <Button ref={trigger} aria-label={t('待答')} loading={busy} onClick={open}>{t('待答')}</Button>
    {pending && <Modal open title={t('分析原文')} closable={!busy} maskClosable={!busy}
      cancelButtonProps={{ disabled: busy }} onCancel={close}
      okText={t('提交答复')} onOk={submit} confirmLoading={busy}
      okButtonProps={{ 'aria-label': t('提交答复'), disabled: !editable || !action || (action === 'answer' && !answer.trim())
        || (action === 'extend' && !pending.increments && !amount) }}>
      {pending.excerpt && <p>{t('待确认参与者')} · <strong>{pending.excerpt}</strong> · {t('事件')} {pending.events?.map(i => i + 1).join(', ')}</p>}
      <p>{pending.question}</p>
      {pending.resource && pending.scope && <>
        <p>{t('追加会新增消耗，费用未知。')}</p>
        {pending.increments ? pending.increments.map(row => <p key={grant(row)}>{grant(row)} +{row.amount}</p>)
          : <label>{grant({ scope: pending.scope, resource: pending.resource })} + <InputNumber disabled={busy} min={1} precision={0} value={amount} onChange={setAmount} /></label>}
      </>}
      <Radio.Group disabled={busy} value={action} onChange={e => setAction(e.target.value)}>
        <Space wrap>
          {pending.resource ? <>
            <Radio value="extend">{t('批准追加')}</Radio><Radio value="reject">{t('拒绝追加')}</Radio>
          </> : <>
            <Radio value="answer">{t('答复')}</Radio><Radio value="deny">{t('否定')}</Radio>
            <Radio value="unknown">{t('无法判断')}</Radio><Radio value="defer">{t('暂缓')}</Radio>
            <Radio value="refuse">{t('拒答')}</Radio>
          </>}
          <Radio value="stop">{t('保留可用成果并结束')}</Radio>
          <Radio value="revoke">{t('撤销本次分析授权')}</Radio>
        </Space>
      </Radio.Group>
      {action === 'answer' && <Input.TextArea readOnly={busy} aria-label={t('答复内容')} maxLength={500} value={answer} onChange={e => setAnswer(e.target.value)} />}
    </Modal>}
  </span>
}
