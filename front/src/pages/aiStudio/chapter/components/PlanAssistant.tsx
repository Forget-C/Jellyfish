import { AssistantDeliveryImpact } from './AssistantDeliveryImpact'
import { deliveryItems } from './deliveryItems'
import { BorrowMaterial } from './BorrowMaterial'
import { Alert, Button, Checkbox, Input, Space } from 'antd'
import { chapterLocation } from '../../directing/chapterNavigation'
import { lookCast } from './lookCast'
import { TextComparison } from '../../../../components/TextComparison'
import { bindChatSession } from '../../../../services/chatSession'
import { DiscussionText, pairedConversation } from './PairedConversation'
import { DesignLocation } from './designFocus'
import { useContext, useState } from 'react'
import { StudioChaptersService, type CanvasAssistantExchange, type ChapterRead, type ScriptScene_Output, type PlanDiscussion, type PlanExchange, type PlanRead } from '../../../../services/generated'
import { apiErrorMessage } from '../../../../services/apiErrorMessage'
import { useUiText } from '../../../../uiText'

function sceneText(scene: ScriptScene_Output) {
  return [scene.heading, scene.location, scene.time_of_day, ...scene.items.map(item => item.text)].filter(Boolean).join('\n')
}

/** 沿用专业区的场次选择。只有未选场次时，打开讨论才恢复该专业上次的位置。 */
export function PlanAssistant({ projectId, plan, department, target, choose, order, designAction }: {
  projectId: string
  plan: PlanRead
  department: PlanDiscussion['department']
  target: string
  choose: (id: string) => Promise<void>
  order: string[]
  designAction?: (canPrepare: boolean) => React.ReactNode
}) {
  const t = useUiText()
  const [canvas, setCanvas] = useState<CanvasAssistantExchange[]>([])
  const [decisions, setDecisions] = useState<PlanRead>()
  const [history, setHistory] = useState<PlanExchange[]>()
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [focus, setFocus] = useState('')
  const [position, setPosition] = useState('')
  const [details, setDetails] = useState(false)
  const [source, setSource] = useState<ChapterRead>()
  const [compare, setCompare] = useState(false)
  const [borrow, setBorrow] = useState<PlanDiscussion['borrow']>()
  const [page, setPage] = useState(0)
  const prepareStoryboard = useContext(DesignLocation)?.prepareStoryboard
  const scope = { chapterId: plan.chapter_id, planId: plan.id }
  const scenes = plan.structured_script.scenes
  const topic = focus || department + ':' + target
  const [borrowTopic, setBorrowTopic] = useState(topic)
  if (borrowTopic !== topic) {
    setBorrowTopic(topic)
    setBorrow(undefined)
  }
  const selectedDepartment = topic.startsWith('art:') ? 'art' : 'camera'
  const sceneId = topic.slice(topic.indexOf(':') + 1)
  const index = scenes.findIndex(scene => scene.id === sceneId)
  const scene = scenes[index]
  const current = source?.structured_script?.scenes.find(row => row.id === sceneId)
  const checkSource = async () => {
    setCompare(false)
    if (source) return setSource(undefined)
    setBusy(true)
    setError('')
    try {
      const { data } = await StudioChaptersService.getChapterApiV1StudioChaptersChapterIdGet({ chapterId: plan.chapter_id })
      if (data) {
        setFocus(topic)
        setSource(data)
      }
    } catch (cause) { setError(apiErrorMessage(cause)) }
    finally { setBusy(false) }
  }
  const actors = new Map<string, string>()
  if (source) for (const obj of plan.production_objects ?? []) for (const use of obj.uses) {
    if (use.scene_id !== sceneId) continue
    const { cast } = lookCast(use, use.character_id ? plan.plan_cast?.[use.character_id] : undefined)
    if (cast) actors.set(cast.id, cast.name)
  }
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
      setDecisions(undefined)
      if (plan.first_delivery) {
        // 仅保留画布的决定不会提升方案修订，重开原讨论时单独查回。
        const latest = (await StudioChaptersService.getShootingPlan(scope)).data
        if (latest?.first_delivery?.canvas_id === plan.first_delivery.canvas_id) setDecisions(latest)
        const { data } = await bindChatSession('canvas', plan.first_delivery.canvas_id).snapshot()
        if (data?.kind === 'canvas' && 'turns' in data.history) {
          const sequences = new Set(data.history.plan_canvas_sequences)
          setCanvas(data.history.turns.filter(turn => sequences.has(turn.sequence)))
        }
      }
      if (!target) {
        const availableScenes = order.filter(id => plan.shooting_order.includes(id))
        const previous = [...turns].reverse().find(({ command }) =>
          command.department === department && availableScenes.includes(command.scene_id))
        const scene = previous?.command.scene_id ?? availableScenes[0]
        if (scene) await choose(scene)
      }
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
        upstream_version: compare ? source?.basis_version : undefined,
        role_reference: selected && { participant_id: selected.participant_id, item_id: selected.item_id, details },
      } })
      if (data) {
        setBorrow(undefined)
        setHistory([...history, data])
        setText('')
        setCompare(false)
      }
    } catch (cause) { setError(apiErrorMessage(cause)) }
    finally { setBusy(false) }
  }
  const designScope = available && !position && !source && borrow === undefined
  const canPrepare = designScope && !busy && !text.trim()
  const sceneShots = plan.shots?.filter(shot => scene?.items.some(item => shot.item_ids.includes(item.id)))
  const structureOptions = canPrepare && prepareStoryboard ? (plan.shots ?? []).flatMap((shot, i, shots) => {
    const inScene = (row: typeof shot) => row.item_ids.every(id => scene?.items.some(item => item.id === id))
    if (!inScene(shot)) return []
    const next = shots[i + 1]
    const label = t('第 {{count}} 镜', { count: i + 1 })
    return [
      ...(!shot.beats?.length && !shot.staging && shot.duration > 0
        ? [{ part: 'split-shot' as const, id: shot.id, label: t('拆镜') + ' · ' + label }] : []),
      ...(next && inScene(next) && shot.technique === next.technique
        ? [{ part: 'merge-shots' as const, id: shot.id, label: t('合并相邻镜头') + ' · ' + label + ' + ' + t('第 {{count}} 镜', { count: i + 2 }) }] : []),
    ]
  }) : []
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
        {decisions?.first_delivery && [decisions.first_delivery, ...(decisions.additions ?? [])].flatMap(deliveryItems).map(row => {
          const camera = decisions.kept_designs?.[row.card_id]?.camera
          if (!camera || !history.some(({ command }) => command.scene_id === row.scene_id && command.department === 'camera')) return null
          return <p key={row.card_id}>{t('摄影取舍记录')} · {row.shot_id} · {t('已保留画布')} · {camera.actual}</p>
        })}
      </div>
      <strong>{plan.name} · {role} · {available ? t('第 {{count}} 场', { count: index + 1 }) : t('请选择场次')}</strong>
      <label>@{t('专业与场次')} <select aria-label={"@" + t('专业与场次')} value={topic} disabled={busy}
        onChange={event => { setBorrow(undefined); setCompare(false); setSource(undefined); setFocus(event.target.value); setPage(0); setPosition(''); setDetails(false) }}>
        {(['camera', 'art'] as const).flatMap(key => scenes.map((row, i) =>
          order.includes(row.id) && plan.shooting_order.includes(row.id) &&
          <option key={key + ':' + row.id} value={key + ':' + row.id}>
            {key === 'camera' ? t('摄影') : t('美术')} · {t('第 {{count}} 场', { count: i + 1 })} {row.location}
          </option>))}
      </select></label>
      {canPrepare && prepareStoryboard && (!sceneShots?.length
        ? <Button onClick={() => prepareStoryboard('draft', sceneId)}>{t('核对本场分镜生成范围')}</Button>
        : <label>{t('在此镜后补镜')} <select value="" onChange={event => {
          if (event.target.value) prepareStoryboard('add-shot', event.target.value)
        }}>
          <option value="">{t('选择单条目镜头，核对后授权')}</option>
          {sceneShots.filter(shot => shot.item_ids.length === 1).map(shot => <option key={shot.id} value={shot.id}>
            {t('第 {{count}} 镜', { count: (plan.shots ?? []).indexOf(shot) + 1 })} · {shot.picture || shot.sound}
          </option>)}
        </select></label>)}
      {prepareStoryboard && !!structureOptions.length && <label>{t('拆镜或合并相邻镜头')}
        <select value="" onChange={event => {
          const option = structureOptions[event.target.selectedIndex - 1]
          if (option) prepareStoryboard(option.part, option.id)
        }}>
          <option value="">{t('请选择镜头')}</option>
          {structureOptions.map(({ part, id, label }) => <option key={part + id} value={part + id}>{label}</option>)}
        </select>
      </label>}
      {available && <AssistantDeliveryImpact key={JSON.stringify([topic, plan.revision])} projectId={projectId} plan={plan} sceneId={sceneId} />}
      {(positions.length > 0 || position) && <>
        <label>@{t('角色与造型')} <select aria-label={"@" + t('角色与造型')} style={{ maxWidth: '100%' }}
          value={position} disabled={busy || !!source} onChange={event => {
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
      {!position && borrow === undefined && scene && <>
        <Button disabled={busy} onClick={() => void checkSource()}>{t(source ? '收起上游资料' : '查证上游资料')}</Button>
        {source && <section aria-label={t('上游查证')}>
          <strong>{t('方案采用')} · {plan.name} · {scene.id}</strong>
          {!compare && <div style={{ whiteSpace: 'pre-wrap' }}>{sceneText(scene)}</div>}
          <Checkbox disabled={busy} checked={compare} onChange={event => setCompare(event.target.checked)}>
            {t('本轮对照当前正式剧本和原文')}
          </Checkbox>
          {compare && <>
            <TextComparison compact title={t('本场正文')} beforeLabel={t('方案采用')} afterLabel={t('当前正式剧本')}
              state={{ before: sceneText(scene), after: current ? sceneText(current) : t('没有对应场次') }} />
            <strong>{t('当前章节原文')}</strong>
            <div style={{ whiteSpace: 'pre-wrap', maxHeight: '22vh', overflowY: 'auto' }}>{source.raw_text || t('暂无原文')}</div>
            <p>{t('仅发送两版同场与当前章节全文，查证不切换剧本。')}</p>
          </>}
          <p>{t('维护入口在新标签页打开，关闭后返回本专业。只查看不会更换采用依据。')}</p>
          <Space wrap>
            <a target="_blank" rel="noopener noreferrer"
              href={chapterLocation(source.project_id) + '&edit=' + encodeURIComponent(plan.chapter_id) + '&panel=story&identity=1'}>
              {t('章节故事身份')}</a>
            <a target="_blank" rel="noopener noreferrer" href={'/projects/' + encodeURIComponent(source.project_id) + '?tab=story'}>
              {t('项目故事图谱')}</a>
            {[...actors].map(([id, name]) => <a key={id} target="_blank" rel="noopener noreferrer"
              href={'/assets/actors/' + encodeURIComponent(id) + '/edit'}>{t('演员原档')} · {name} · {id}</a>)}
            {!actors.size && <a target="_blank" rel="noopener noreferrer" href={'/projects/' + encodeURIComponent(source.project_id) + '?tab=actors'}>
              {t('项目演员原档')}</a>}
          </Space>
        </section>}
      </>}
      {!position && !source && <BorrowMaterial key={topic + history.length} chapterId={plan.chapter_id} busy={busy} choose={setBorrow} />}
      <span>{t('只讨论已保存内容，不修改设计。多步要求仅作讨论，不会连续受理。分镜须经审查，加入画布需另行确认，不会自动生成视频。')}</span>
      <Input.TextArea aria-label={t('给方案助手发消息')} maxLength={16000} value={text}
        placeholder={!position && !source && borrow === undefined ? t('输入“核对本场多专业设计”可一起查阅本场各专业决定') : undefined}
        disabled={busy || !available} onChange={event => setText(event.target.value)} />
      <Button loading={busy} disabled={borrow === null || !available || !text.trim()} onClick={() => void send()}>{t('发送消息')}</Button>
      {designScope && selectedDepartment === department && sceneId === target && designAction?.(canPrepare)}
    </Space>}
  </>
}
