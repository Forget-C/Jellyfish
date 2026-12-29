import { Alert, Button, Input, Space } from 'antd'
import { useState } from 'react'
import { StudioChaptersService, type PlanDiscussion, type PlanExchange, type PlanRead } from '../../../../services/generated'
import { apiErrorMessage } from '../../../../services/apiErrorMessage'
import { useUiText } from '../../../../uiText'

/** 沿用专业区的场次选择。只有未选场次时，打开讨论才恢复该专业上次的位置。 */
export function PlanAssistant({ plan, department, target, choose, order }: {
  plan: PlanRead
  department: PlanDiscussion['department']
  target: string
  choose: (id: string) => Promise<void>
  order: string[]
}) {
  const t = useUiText()
  const [history, setHistory] = useState<PlanExchange[]>()
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const scope = { chapterId: plan.chapter_id, planId: plan.id }
  const index = plan.structured_script.scenes.findIndex(scene => scene.id === target)
  const available = index >= 0 && order.includes(target) && plan.shooting_order.includes(target)
  const open = async () => {
    setBusy(true)
    setError('')
    try {
      const { data } = await StudioChaptersService.planAssistantHistory(scope)
      const turns = data ?? []
      const previous = [...turns].reverse().find(item => item.command.department === department)
      const scene = previous?.command.scene_id ?? order[0]
      if (!target && scene && order.includes(scene)) await choose(scene)
      setHistory(turns)
    } catch (cause) { setError(apiErrorMessage(cause)) }
    finally { setBusy(false) }
  }
  const send = async () => {
    if (!available || !history || busy || !text.trim()) return
    setBusy(true)
    setError('')
    try {
      const { data } = await StudioChaptersService.discussShootingPlan({ ...scope, requestBody: {
        request_id: crypto.randomUUID(), revision: plan.revision, department, scene_id: target, text,
      } })
      if (data) {
        setHistory([...history, data])
        setText('')
      }
    } catch (cause) { setError(apiErrorMessage(cause)) }
    finally { setBusy(false) }
  }
  const role = department === 'camera' ? t('摄影') : t('美术')
  return <>
    <Button disabled={busy} onClick={() => history ? setHistory(undefined) : void open()}>
      {history ? t('收起方案助手') : department === 'camera' ? t('打开方案助手') : t('与助手讨论美术')}
    </Button>
    {error && <Alert type="error" message={error} />}
    {history && <Space direction="vertical" style={{ width: '100%', overflowWrap: 'anywhere' }}>
      <div role="log" style={{ maxHeight: '35vh', overflowY: 'auto', whiteSpace: 'pre-wrap' }}>
        {history.map(item => <article key={item.command.request_id}>
          <strong>{item.label}</strong>
          <p>{item.command.text}</p>
          <p>{item.reply ?? t('尚未收到完整回复')}</p>
        </article>)}
      </div>
      <strong>{plan.name} · {role} · {available ? t('第 {{count}} 场', { count: index + 1 }) : t('请选择场次')}</strong>
      <span>{t('只讨论已保存内容，不修改设计、不交付或生成媒体。')}</span>
      <Input.TextArea aria-label={t('给方案助手发消息')} maxLength={16000} value={text}
        disabled={busy || !available} onChange={event => setText(event.target.value)} />
      <Button loading={busy} disabled={!available || !text.trim()} onClick={() => void send()}>{t('发送消息')}</Button>
    </Space>}
  </>
}
