import { BorrowMaterial } from './BorrowMaterial'
import { Alert, Button, Checkbox, Input, Space } from 'antd'
import { bindChatSession } from '../../../../services/chatSession'
import { DiscussionText, pairedConversation } from './PairedConversation'
import { useState } from 'react'
import { StudioChaptersService, type CanvasAssistantExchange, type PlanDiscussion, type PlanExchange, type PlanRead } from '../../../../services/generated'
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
  const [canvas, setCanvas] = useState<CanvasAssistantExchange[]>([])
  const [history, setHistory] = useState<PlanExchange[]>()
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [focus, setFocus] = useState('')
  const [position, setPosition] = useState('')
  const [details, setDetails] = useState(false)
  const [borrow, setBorrow] = useState<PlanDiscussion['borrow']>()
  const [page, setPage] = useState(0)
  const scope = { chapterId: plan.chapter_id, planId: plan.id }
  const scenes = plan.structured_script.scenes
  const topic = focus || department + ':' + target
  const selectedDepartment = topic.startsWith('art:') ? 'art' : 'camera'
  const sceneId = topic.slice(topic.indexOf(':') + 1)
  const index = scenes.findIndex(scene => scene.id === sceneId)
  const scene = scenes[index]
  const positions = (plan.production_objects ?? []).flatMap(obj => obj.uses.flatMap(use => {
    if (use.scene_id !== sceneId || !use.participant_id || !use.item_id) return []
    const participant = scene?.participants?.find(p => p.id === use.participant_id)
    const look = plan.shared_looks?.find(row => row.id === use.look_id)
    const action = scene?.items.find(item => item.id === use.item_id)
    const label = [participant?.name ?? obj.name, use.participant_id, use.position || participant?.position,
      use.item_id, action?.text.slice(0, 18), use.look_photo_unavailable ? t('选图不可用') : (look?.name ?? use.look_photo_name)]
    return [{ key: JSON.stringify([plan.revision, topic, use.participant_id, use.item_id]),
      label: label.filter(Boolean).join(' · '), participant_id: use.participant_id, item_id: use.item_id }]
  }))
  const selected = positions.find(row => row.key === position)
  const pageSize = 4
  const pages = Math.ceil(positions.length / pageSize)
  const currentPage = Math.min(page, Math.max(pages - 1, 0))
  const visible = positions.slice(currentPage * pageSize, (currentPage + 1) * pageSize)
  const available = index >= 0 && order.includes(sceneId) && plan.shooting_order.includes(sceneId) && (!position || !!selected)
  const open = async () => {
    setBorrow(undefined)
    setBusy(true)
    setError('')
    try {
      const { data } = await StudioChaptersService.planAssistantHistory(scope)
      const turns = data ?? []
      if (plan.first_delivery) {
        const { data } = await bindChatSession('canvas', plan.first_delivery.canvas_id).snapshot()
        if (data?.kind === 'canvas' && 'turns' in data.history) {
          const sequences = new Set(data.history.plan_canvas_sequences)
          setCanvas(data.history.turns.filter(turn => sequences.has(turn.sequence)))
        }
      }
      const previous = [...turns].reverse().find(item => item.command.department === department)
      const scene = previous?.command.scene_id ?? order[0]
      if (!target && scene && order.includes(scene)) await choose(scene)
      setHistory(turns)
    } catch (cause) { setError(apiErrorMessage(cause)) }
    finally { setBusy(false) }
  }
  const send = async () => {
    if (borrow === null || !available || !history || busy || !text.trim()) return
    setBusy(true)
    setError('')
    try {
      const { data } = await StudioChaptersService.discussShootingPlan({ ...scope, requestBody: {
        request_id: crypto.randomUUID(), revision: plan.revision, department: selectedDepartment, scene_id: sceneId, text, borrow,
        role_reference: selected && { participant_id: selected.participant_id, item_id: selected.item_id, details },
      } })
      if (data) {
        setBorrow(undefined)
        setHistory([...history, data])
        setText('')
      }
    } catch (cause) { setError(apiErrorMessage(cause)) }
    finally { setBusy(false) }
  }
  const role = selectedDepartment === 'camera' ? t('摄影') : t('美术')
  return <>
    <Button disabled={busy} onClick={() => history ? setHistory(undefined) : void open()}>
      {history ? t('收起方案助手') : department === 'camera' ? t('打开方案助手') : t('与助手讨论美术')}
    </Button>
    {error && <Alert type="error" message={error} />}
    {history && <Space direction="vertical" style={{ width: '100%', overflowWrap: 'anywhere' }}>
      <div role="log" style={{ maxHeight: '35vh', overflowY: 'auto', whiteSpace: 'pre-wrap' }}>
        {pairedConversation(history, canvas).map(item =>
          <DiscussionText key={'command' in item ? 'plan:' + item.command.request_id : item.request_id} item={item} />)}
      </div>
      <strong>{plan.name} · {role} · {available ? t('第 {{count}} 场', { count: index + 1 }) : t('请选择场次')}</strong>
      <label>@{t('专业与场次')} <select aria-label="@专业与场次" value={topic} disabled={busy}
        onChange={event => { setBorrow(undefined); setFocus(event.target.value); setPage(0); setPosition(''); setDetails(false) }}>
        {(['camera', 'art'] as const).flatMap(key => scenes.map((row, i) =>
          order.includes(row.id) && plan.shooting_order.includes(row.id) &&
          <option key={key + ':' + row.id} value={key + ':' + row.id}>
            {key === 'camera' ? t('摄影') : t('美术')} · {t('第 {{count}} 场', { count: i + 1 })} {row.location}
          </option>))}
      </select></label>
      {(positions.length > 0 || position) && <>
        <label>@{t('角色与造型')} <select aria-label="@角色与造型" style={{ maxWidth: '100%' }}
          value={position} disabled={busy} onChange={event => {
            setBorrow(undefined); setFocus(topic); setPosition(event.target.value); setDetails(false)
          }}>
          <option value="">{t('整场讨论')}</option>
          {position && !selected && <option value={position}>{t('引用已过期，请重新选择')}</option>}
          {selected && !visible.includes(selected) && <option value={selected.key}>{selected.label}</option>}
          {visible.map(row =>
            <option value={row.key} key={row.key}>{row.label}</option>)}
        </select></label>
        {pages > 1 && <Space>
          <Button disabled={busy || currentPage === 0} onClick={() => setPage(currentPage - 1)}>{t('上一页')}</Button>
          {currentPage + 1} / {pages}
          <Button disabled={busy || currentPage + 1 >= pages} onClick={() => setPage(currentPage + 1)}>{t('下一页')}</Button>
        </Space>}
        {selected && <Checkbox disabled={busy} checked={details} onChange={event => setDetails(event.target.checked)}>
          {t('读取本次造型详情')}
        </Checkbox>}
        {selected && <span>{details ? t('仅发送本次动作、选角与造型文字，不发送图片。') : t('仅发送选中位置摘要，其他位置与正文未读。')}</span>}
      </>}
      {!position && <BorrowMaterial key={topic + history.length} chapterId={plan.chapter_id} busy={busy} choose={setBorrow} />}
      <span>{t('只讨论已保存内容，不修改设计、不交付或生成媒体。')}</span>
      <Input.TextArea aria-label={t('给方案助手发消息')} maxLength={16000} value={text}
        disabled={busy || !available} onChange={event => setText(event.target.value)} />
      <Button loading={busy} disabled={borrow === null || !available || !text.trim()} onClick={() => void send()}>{t('发送消息')}</Button>
    </Space>}
  </>
}
