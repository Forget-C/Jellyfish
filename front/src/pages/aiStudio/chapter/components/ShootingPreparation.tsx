import { DeliveryScopeImpact } from './DeliveryScopeImpact'
import { canvasDraftKey, readLegacyCanvasItem } from '../../generationCanvas/canvasDraft'
import { canvasRecoveryKey } from '../../generationCanvas/useGenerationCanvasEditor'
import { useDeliveryRequest, type DeliveryPreview } from './useDeliveryRequest'
import { PlanDesignComparison } from './PlanDesignComparison'
import { ProductionImpact } from './ProductionImpact'
import { UndeliveredProgress } from './UndeliveredProgress'
import { BatchWriting } from './BatchWriting'
import { PromptBatch } from './PromptComparison'
import { WritingContext } from './PromptWriting'
import { ShotStructure } from './ShotStructure'
import { boardReady } from './planBoards'
import { PlanCarryEditor } from './PlanCarryEditor'
import { useToolAdmission } from '../../directing/StoryboardToolAdmission'
import { PlanShots } from './PlanShots'
import { confirmPlanDiscard } from './confirmPlanDiscard'
import { FirstPlanDelivery } from './FirstPlanDelivery'
import { chapterCanvasLocation } from '../../directing/chapterNavigation'
import { useLocation, useNavigate } from 'react-router-dom'
import { DesignLocation, useDesignFocus, type DesignFocus } from './designFocus'
import { ShootingHandoff } from './ShootingHandoff'
import { ShootingCues } from './ShootingCues'
import { ShootingScriptChanges, ScriptSync } from './ShootingScriptChanges'
import { ShootingContinuity } from './ShootingContinuity'
import { ShootingTeam } from './ShootingTeam'
import { useLossWarning, usePlanDraft, type DirectionEntry, type DirectionInput } from './planDraft'
import type { AutomaticReading } from './ReferenceReader'
import { ShootingSpaces } from './ShootingSpaces'
import { ShootingBlocking } from './ShootingBlocking'
import { ShootingDecision } from './ShootingDecision'
import { ShootingArt } from './ShootingArt'
import { DesignReviews, removedDesigns } from './ShootingImpact'
import { ShootingDirection } from './ShootingDirection'
import { ShootingObjectCheck } from './ShootingObjectCheck'
import { ShootingObjects } from './ShootingObjects'
import { usePlanName } from './ShootingPlanName'
import { Alert, Button, Checkbox, Modal, Space } from 'antd'
import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { FilmService, StudioChaptersService, StudioProjectsService, type ProjectRead, type ShotReview, type PlanCarry, type PlanRead, type ChapterRead } from '../../../../services/generated'
import { apiErrorMessage } from '../../../../services/apiErrorMessage'
import { useUiText } from '../../../../uiText'
import { headerFields, itemFields, modes, pendingScriptTargets, roles, scriptKinds, scriptRows } from './scriptItems'
import { BasisComparison } from './ScriptBasis'
import { withPieces } from './scriptCuts'

export function OpenShootingPlan({ discard, directionTask, chapterId, edit, planId, close }: {
  discard?: PreparationProps['discard']; directionTask?: string; chapterId: string; edit: (panel: 'script' | 'story', planId?: string, focus?: DesignFocus) => void; planId: string; close: () => void
}) {
  const t = useUiText()
  const [chapter, setChapter] = useState<ChapterRead>()
  const [plan, setPlan] = useState<PlanRead>()
  const [error, setError] = useState('')
  useEffect(() => {
    const request = StudioChaptersService.getChapterApiV1StudioChaptersChapterIdGet({ chapterId })
    void request.then(async ({ data }) => {
      if (!data || request.isCancelled) return
      if (planId !== 'new') {
        const result = await StudioChaptersService.getShootingPlan({ chapterId, planId })
        if (!result.data) throw new Error(t('读取方案失败'))
        setPlan(result.data)
      }
      setChapter(data)
    }).catch(cause => { if (!request.isCancelled) setError(apiErrorMessage(cause)) })
    return () => request.cancel()
  }, [chapterId, planId, t])
  return chapter ? <ShootingPreparation discard={discard} directionTask={directionTask} initial={plan} chapter={chapter} close={close} edit={edit} />
    : <Modal open title={t('拍摄准备')} onCancel={close} footer={error ? <Button onClick={close}>{t('返回画布列表')}</Button> : null}>
      {error ? <Alert type="error" message={error} /> : t('加载中…')}
    </Modal>
}

// 任务状态只用于解释缺项，资格只取正式剧本留存的身份依据。
function MissingBasis({ chapter }: { chapter: ChapterRead }) {
  const t = useUiText()
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    const request = FilmService.listTasksApiV1FilmTasksGet({
      projectId: chapter.project_id, targetType: 'chapter_analysis', targetId: chapter.id, limit: 1,
    })
    void request.then(({ data }) => {
      if (!request.isCancelled) setFailed(data?.items[0]?.status === 'failed')
    }).catch(() => undefined)
    return () => request.cancel()
  }, [chapter])
  return <>{t('剧本缺少有效的全文身份依据')}{failed && <p>{t('最近一次章节分析失败，请前往故事理解核对。')}</p>}</>
}

type PreparationProps = {
  discard?: (planId: string, canvasId: string) => void
  directionTask?: string
  initial?: PlanRead
  onSaved?: () => void
  chapter: ChapterRead
  close: () => void
  edit?: (panel: 'script' | 'story', planId?: string, focus?: DesignFocus) => void
}

// 两个入口共用一次项目预填。已建方案（包括旧稿）只读自己的要求。
export function ShootingPreparation(props: PreparationProps) {
  const t = useUiText()
  const projectId = !props.initial && props.chapter.structured_script?.identity_basis?.status === 'confirmed'
    ? props.chapter.project_id : undefined
  const [project, setProject] = useState<ProjectRead>()
  const [error, setError] = useState('')
  useEffect(() => {
    if (!projectId) return
    const request = StudioProjectsService.getProjectApiV1StudioProjectsProjectIdGet({ projectId })
    void request.then(({ data }) => {
      if (!data) throw new Error(t('读取项目失败'))
      if (!request.isCancelled) setProject(data)
    }).catch(cause => { if (!request.isCancelled) setError(apiErrorMessage(cause)) })
    return () => request.cancel()
  }, [projectId, t])
  if (projectId && !project) return <Modal open title={t('拍摄准备')} onCancel={props.close} footer={null}>
    {error ? <Alert type="error" message={error} /> : t('加载中…')}
  </Modal>
  return <PreparationEditor {...props} project={project} />
}

function PreparationEditor({ discard, directionTask, chapter, close, edit, initial, onSaved, project }: PreparationProps & { project?: ProjectRead }) {
  const t = useUiText()
  const writingAdmission = useToolAdmission()
  const script = initial ? initial.structured_script : chapter.structured_script
  const { recordAddition, latestTask, ownership, key, plan, busy, changed, reviewing, risk: settingsRisk, startDirection, savePrompt, changeShot, applyDesign, reviewObjects, adopt, decide, saveLook, saveDesign, saveLocalCast, saveCast, saveCharacter, saveLookPhoto, savePhoto, arrange, addObject, editor, shootingOrder, setShootingOrder } =
    usePlanName(chapter, initial, script?.scenes, project)
  const navigate = useNavigate()
  const { state } = useLocation()
  const returning: DesignFocus | undefined = !directionTask && state?.returnPlan === initial?.id ? state?.designFocus : undefined
  const fromCard = returning?.part === 'shot' && initial?.first_delivery && state?.sourceCard
  const valid = returning?.part === 'shot' ? initial?.shots?.some(shot => shot.id === returning.target)
    : !returning || script?.scenes.some(scene => shootingOrder.includes(scene.id) && (scene.id === returning.target ||
    scene.items.some(item => item.id === returning.target) || scene.participants?.some(person => person.id === returning.target)))
  const [focus, setFocus] = useState<DesignFocus | undefined>(valid ? returning : undefined)
  // 助手预选只供本次定位。采用后按新修订重建结构区时不能再次选回旧锚点。
  useEffect(() => {
    if (focus && ['draft', 'add-shot', 'split-shot', 'merge-shots'].includes(focus.part)) setFocus(undefined)
  }, [focus])
  const last = useRef<DesignFocus>()
  const [draftTask, setDraftTask] = useState<string>()
  // 仅在从同一版方案的定位操作返回时恢复范围，不复用任何提交凭据。
  const restored = initial && state?.returnPlan === initial.id && state?.scope?.revision === initial.revision ? state.scope : undefined
  const restoreScenes = (ids: string[] = []) => shootingOrder.filter(id => ids.includes(id))
  const [work, setWork] = useState<string[]>(() => restoreScenes(restored?.work))
  const openDelivered = (id: string, card?: string, shot?: string, preview?: DeliveryPreview) => leave(() => navigate(chapterCanvasLocation(chapter.project_id, chapter.id, id) +
    (card ? '?' + new URLSearchParams({ card }) : ''), card && plan && shot ? {
      state: { planOrigin: { id: plan.id, canvasId: id, scope: { revision: plan.revision, work, delivery, preview },
        designFocus: { part: 'shot', target: shot } } },
    } : undefined))
  const canvasId = plan?.first_delivery?.canvas_id
  const canvasPending = useSyncExternalStore(subscribeCanvasDraft, () => {
    if (!canvasId) return false
    try {
      const key = canvasDraftKey(chapter.project_id, canvasId, 'recovery')
      return localStorage.getItem(key) !== null || localStorage.getItem(key + ':previous') !== null ||
        readLegacyCanvasItem(canvasRecoveryKey(chapter.project_id, canvasId)) !== null
    } catch { return true }
  })
  const request = useDeliveryRequest(key, plan, chapter.project_id, ownership.editToken, recordAddition, openDelivered)
  const [delivery, setDelivery] = useState<string[]>(() => restored ? restoreScenes(restored.delivery) : request.scenes)
  const changeOrder = (order: string[]) => {
    setWork(ids => ids.filter(id => order.includes(id)))
    setDelivery(ids => ids.filter(id => order.includes(id)))
    setShootingOrder(order)
  }
  const validEntry = (input: DirectionEntry) =>
    typeof input?.target === 'string' && typeof input.text === 'string' &&
    (input.sharing === undefined || (input.sharing &&
      (input.sharing.common === undefined || typeof input.sharing.common === 'boolean') &&
      (input.sharing.reason === undefined || typeof input.sharing.reason === 'string') &&
      (input.sharing.extra === undefined || (Array.isArray(input.sharing.extra) && input.sharing.extra.every(id => typeof id === 'string'))))) &&
    (input.candidate === undefined || (Number.isInteger(input.candidate?.revision)
      && typeof input.candidate.taskId === 'string' && typeof input.candidate.basis === 'string'
      && Array.isArray(input.candidate.options) && input.candidate.options.every(option => typeof option === 'string')))
  const direction = usePlanDraft<DirectionInput>(key && key + 'direction', input =>
    validEntry(input) && (input.others === undefined || (Array.isArray(input.others) && input.others.every(validEntry))))
  const [editingDirection, setEditingDirection] = useState(!!direction.restored)
  const [directionInput, setDirectionInput] = useState(direction.restored)
  const deliveryArea = useRef<HTMLElement>(null)
  const fields = useRef<HTMLFieldSetElement>(null)
  const pausedInputs = useRef<string[]>([])
  const [copy, setCopy] = useState<string>()
  const showInputs = () => {
    const inputs = fields.current?.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>('input:not([type=checkbox]), textarea')
    const values = Array.from(inputs ?? [], field => field.value)
    setCopy([...values, ...pausedInputs.current, ...directionInput?.others?.map(row => row.text) ?? []].filter(Boolean).join('\n'))
  }
  const [objectRisk, setObjectRisk] = useState(false)
  const [spaceRisk, setSpaceRisk] = useState(false)
  const [artRisk, setArtRisk] = useState(false)
  const [blockingRisk, setBlockingRisk] = useState(false)
  const [editingRisk, setEditingRisk] = useState(false)
  const [soundRisk, setSoundRisk] = useState(false)
  const [cameraRisk, setCameraRisk] = useState(false)
  const [actingRisk, setActingRisk] = useState(false)
  const [cueRisk, setCueRisk] = useState(false)
  const [shotRisk, setShotRisk] = useState(false)
  const risk = shotRisk || cueRisk || actingRisk || blockingRisk || editingRisk || soundRisk || spaceRisk || cameraRisk || artRisk || objectRisk || settingsRisk || (!!directionInput && (!plan || direction.failed))
  useLossWarning(risk)
  const deliveryDisabled = canvasPending || request.blocked || !ownership.writable || busy || changed || reviewing || risk || editingDirection
  const leave = async (next: () => void) => {
    if (busy || (risk && !await confirmPlanDiscard(t('方案尚未保存，放弃修改？')))) return
    if (plan) onSaved?.()
    void ownership.release().then(next)
  }
  const basis = script?.identity_basis
  const ready = basis?.status === 'confirmed'
  const missing = script && (!basis || basis.status === 'missing')
  const waits = script && pendingScriptTargets(script)
  const proof = script && withPieces(script).conversion
  const continuity = proof?.continuity
  const positions = new Map(script?.scenes.flatMap((scene, n) =>
    scene.items.map((item, i) => [item.id, t('第 {{count}} 场', { count: n + 1 }) + ' · ' + (i + 1)] as const)))
  return <Modal open title={t('拍摄准备')} width={720} onCancel={() => leave(close)}
    styles={{ body: { maxHeight: '65dvh', overflowY: 'auto', overflowWrap: 'anywhere', whiteSpace: 'pre-wrap' } }}
    footer={<Space wrap>
      {discard && plan?.first_delivery && <Button danger disabled={busy || risk || changed || reviewing || editingDirection || request.blocked || !ownership.writable}
        onClick={() => leave(() => { close(); discard(plan.id, plan.first_delivery!.canvas_id) })}>{t('删除方案与画布')}</Button>}
      {fromCard && <Button disabled={busy} onClick={() => leave(() => navigate(-1))}>{t('返回画布')}</Button>}
      {edit && <Button disabled={busy} onClick={() => leave(close)}>{t('返回画布列表')}</Button>}
      <Button disabled={busy} onClick={() => leave(() => edit ? edit(missing ? 'story' : 'script', plan?.id, last.current) : close())}>
        {missing ? t('前往故事理解补齐身份') : edit && !ready ? t('前往剧本') : t('返回剧本')}
      </Button>
    </Space>}>
    <Alert type={ready ? 'success' : 'warning'} showIcon
      message={!script ? t('尚未采用正式剧本') : missing ? <MissingBasis chapter={chapter} />
        : !ready ? t('剧本身份待确认') : basis.assignments.length ? t('剧本身份已确认') : t('已确认空清单，可准备空镜')}
      description={ready ? t('可准备专业设计和文字分镜。') : t('请先补齐依据，再准备专业设计或自动生成文字分镜。')} />
    {initial && <ShootingScriptChanges fixed={!!initial.first_delivery} previous={initial.structured_script} current={chapter.structured_script}>
      {plan && !plan.first_delivery && chapter.structured_script?.identity_basis?.status === 'confirmed' &&
        <ScriptSync plan={plan} chapterVersion={chapter.basis_version} editToken={ownership.editToken} finish={() => leave(close)}
          disabled={!ownership.writable || busy || changed || reviewing || risk || editingDirection} />}
    </ShootingScriptChanges>}
    {!!plan?.sync_reviews?.length && <details open>
      <summary>{t('同步前的决定，仅供核对')}</summary>
      {plan.sync_reviews.map((row, i) => <p key={i}>{row}</p>)}
    </details>}
    {plan && <p>{t('正在编辑拍摄方案，保存不会改动当前画布设计。试拍和画布修改也不会自动写回方案。')}</p>}
    {plan && request.notice}
    {plan?.first_delivery && <DeliveryScopeImpact plan={plan} withdrawal={{
      projectId: chapter.project_id, editToken: ownership.editToken,
      disabled: deliveryDisabled,
    }} />}
    {canvasPending && <Alert type="warning" message={t('本机画布有未保存的输入，或无法核实保存状态。预览和差异只依据已保存内容。请先在画布窗口保存，再核对交付。')} />}
    {plan?.first_delivery && <PlanDesignComparison recheck={ownership.recheck} owner={key} locate={setFocus} deliver={request.deliver} recordAddition={recordAddition} editToken={ownership.editToken}
      disabled={deliveryDisabled}
      pausedInputs={ownership.paused ? pausedInputs : undefined}
      key={[plan.id, plan.revision, plan.additions?.length].join('-')} plan={plan} projectId={chapter.project_id} />}
    {plan?.first_delivery && <Button disabled={busy}
      onClick={() => leave(() => navigate(chapterCanvasLocation(chapter.project_id, chapter.id, plan.first_delivery!.canvas_id), { state: { openCanvasDesign: true } }))}>
      {t('当前画布设计')}
    </Button>}
    {plan && !!plan.shots?.length && <details>
      <summary>{t(plan.first_delivery ? '查看分镜成果' : '查看未交付成果')}</summary>
      <UndeliveredProgress plan={plan} locate={setFocus} />
    </details>}
    {ownership.status}
    {ownership.paused && <>
      <Button onClick={showInputs}>{t('核对并复制输入')}</Button>
      {copy !== undefined && <textarea readOnly aria-label={t('本窗口输入')} value={copy}
        rows={5} style={{ width: '100%' }} onFocus={event => event.target.select()} />}
    </>}
    {!valid && <p role="status">{t('原设计位置已变化，请在当前方案中重新选择。')}</p>}
    <DesignLocation.Provider value={{ location: focus, last,
      prepareStoryboard: work.length || delivery.length || busy || reviewing || risk || changed ||
        !ownership.writable || editingDirection || directionInput ? undefined : (part, target) => setFocus({ part, target }),
      prepareDelivery: delivery.length || deliveryDisabled ? undefined : sceneId => {
        setDelivery([sceneId])
        requestAnimationFrame(() => {
          deliveryArea.current?.focus()
          deliveryArea.current?.scrollIntoView({ block: 'start' })
        })
      },
    }}>
    <fieldset ref={fields} disabled={!ownership.writable} style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}>
    {ready && editor}
    {ready && plan && <DesignReviews plan={plan} />}
    {ready && script && <ShootingScope adopt={adopt} locate={setFocus} start={startDirection} submitted={setDraftTask}
      disabled={busy || reviewing || risk || changed || !ownership.writable || editingDirection || !!directionInput} plan={plan} scenes={script.scenes} order={shootingOrder} change={changeOrder}
      positions={positions} waits={waits} work={work} delivery={delivery} setWork={setWork} setDelivery={setDelivery}>
      {script.scenes.filter(scene => work.includes(scene.id) || delivery.includes(scene.id)).map(scene =>
        scene.items.map(item => {
          const pending = script.recipient_edits?.some(edit => edit.pending.includes(item.id))
          const wait = proof?.fact_waits?.find(row => row.targets.includes(item.id))
          const missingEvent = proof && item.kind === 'action' && !proof.events?.some(row => row.targets.includes(item.id))
            && !continuity?.some(edge => edge.target === item.id)
          const reason = pending ? t('交接未决') : wait ? [wait.fact.need, wait.fact.reason].join(' · ')
            : waits?.has(item.id) ? t('参与者待核对') : missingEvent ? t('缺少事件判断') : t('可准备')
          return <div key={item.id}>
            <p>{positions.get(item.id)} · {reason} · {item.text}
              {missingEvent && !waits?.has(item.id) && <> · {t('可按正文准备')}</>}</p>
            {proof?.events?.map(({ fact, targets }, index) => {
              // 跨项交接只在结果项展示一次，不能在递出时就认定接住。
              if (!targets.includes(item.id)) return null
              const { transfer, participants, outcome } = fact as NonNullable<AutomaticReading['events']>[number]
              if (!transfer || !outcome || !proof.links.some(link => link.target === item.id &&
                link.field === item.kind && link.start < outcome.end && outcome.end <= link.end)) return null
              const decision = script.recipient_edits?.find(row => row.event_index === index)
              const name = (id: string) => participants.find(p => p.identity_id === id)?.name
              const recipient = decision ? script.scenes.flatMap(s => s.participants ?? [])
                .find(p => p.identity_id === decision.started)?.name : name(transfer.started)
              return <p key={index}>{decision && t('人工调整') + ' · '}{name(transfer.item)} · {name(transfer.ended)}{t('结束持有')} · {recipient}{t('开始持有')}</p>
            })}
          </div>
        }))}
      {plan && !!delivery.length && <section ref={deliveryArea} tabIndex={-1} aria-label={t('交付准备预览')}>
        <strong>{t('交付准备预览')}</strong>
        <UndeliveredProgress key={plan.id + ':' + plan.revision} plan={plan} locate={setFocus} delivery={delivery} projectId={chapter.project_id}
          restored={request.preview ?? restored?.preview} confirm={(selection, preview) => <FirstPlanDelivery plan={plan} selection={selection} projectId={chapter.project_id}
            deliver={selection => request.deliver(selection, preview)}
            disabled={deliveryDisabled}
            recordAddition={recordAddition}
            open={(id, card, shot) => openDelivered(id, card, shot, preview)} />} />
        <Button onClick={() => setDelivery([])}>{t('取消拟交付')}</Button>
      </section>}
      {plan && !!delivery.length && <ShootingHandoff plan={plan} delivery={delivery} positions={positions} waits={waits}>
        {proof && <ShootingContinuity handoff script={script} proof={proof} order={delivery} waits={waits}
          positions={positions} plan={plan} busy adopt={adopt} />}
      </ShootingHandoff>}
    </ShootingScope>}
    {ready && script && proof && <ShootingContinuity script={script} proof={proof}
      order={work.length ? work : shootingOrder} waits={waits} positions={positions} plan={plan}
      busy={busy || reviewing || changed || !ownership.writable} adopt={adopt} />}
    {ready && script && <ShootingDirection draftKey={key && key + 'direction-suggestions'} scenes={script.scenes} order={shootingOrder} value={plan?.direction}
      requirements={script.requirements} start={startDirection} revision={plan?.revision} changed={changed} pending={waits}
      restored={direction.restored} recoverable={!!plan && !direction.failed}
      remember={input => { setDirectionInput(input); direction.persist(input) }}
      busy={busy || reviewing} editing={editingDirection} edit={setEditingDirection} adopt={adopt} />}
    <WritingContext.Provider value={{ draftKey: key, writable: ownership.writable, plan, start: startDirection, submitted: setDraftTask, ...writingAdmission }}>
    <PromptBatch save={savePrompt} disabled={busy || reviewing || changed || !ownership.writable}>
    {ready && script && <ShootingTeam choose={changeShot} adoptDraft={(id, structure) => changeShot(structure ? { adopt_structure: id } : { adopt_draft: id })} editing={risk || editingDirection || !!directionInput} projectId={chapter.project_id} latestTask={latestTask} locate={setFocus} directionTask={draftTask ?? directionTask} waits={waits} scenes={script.scenes} work={work} draftKey={key && key + 'team-request'} plan={plan} order={shootingOrder} start={startDirection}
      busy={busy || reviewing || changed || !ownership.writable} adopt={adopt} />}
    {ready && script && <ShootingArt draftKey={key && key + 'art-suggestions'} projectId={chapter.project_id} scenes={script.scenes} order={shootingOrder}
      plan={plan} changed={changed} start={startDirection} busy={busy || reviewing || !ownership.writable} adopt={adopt} reportRisk={setArtRisk} />}
    {ready && plan?.direction?.art && <ShootingSpaces plan={plan} order={shootingOrder}
      busy={busy || reviewing || !ownership.writable} adopt={adopt} reportRisk={setSpaceRisk} />}
    {ready && script && <ShootingBlocking draftKey={key && key + 'blocking-suggestions'} start={startDirection}
      changed={changed} scenes={script.scenes} order={shootingOrder} plan={plan}
      busy={busy || reviewing || !ownership.writable} adopt={adopt} reportRisk={setBlockingRisk} />}
    {ready && script && <ShootingCues scenes={script.scenes} order={shootingOrder} plan={plan}
      busy={busy || reviewing || !ownership.writable} adopt={adopt} reportRisk={setCueRisk} />}
    {ready && script && <ShootingDecision draftKey={key && key + 'sound-suggestions'} start={startDirection}
      changed={changed} scenes={script.scenes} order={shootingOrder} plan={plan}
      busy={busy || reviewing || !ownership.writable} adopt={adopt} reportRisk={setSoundRisk} />}
    {ready && script && <ShootingDecision editing draftKey={key && key + 'editing-suggestions'} start={startDirection}
      changed={changed} scenes={script.scenes} order={shootingOrder} plan={plan}
      busy={busy || reviewing || !ownership.writable} adopt={adopt} reportRisk={setEditingRisk} />}
    {ready && script && <ShootingArt camera draftKey={key && key + 'camera-suggestions'} projectId={chapter.project_id} scenes={script.scenes} order={shootingOrder}
      plan={plan} changed={changed} start={startDirection} busy={busy || reviewing || !ownership.writable} adopt={adopt} reportRisk={setCameraRisk} />}
    {ready && script && <ShootingArt acting draftKey={key && key + 'acting-suggestions'} projectId={chapter.project_id} scenes={script.scenes} order={shootingOrder}
      plan={plan} changed={changed} start={startDirection} busy={busy || reviewing || !ownership.writable} adopt={adopt} reportRisk={setActingRisk} />}
    {ready && plan && !!plan.shots?.length && <ShotStructure key={plan.revision} plan={plan} start={startDirection}
      submitted={setDraftTask} disabled={risk || editingDirection || busy || reviewing || changed || !ownership.writable} />}
    {ready && plan && <BatchWriting key={plan.id} plan={plan} save={changeShot}
      disabled={risk || editingDirection || busy || reviewing || changed || !ownership.writable} />}
    {ready && plan && <PlanShots draftKey={key} writable={ownership.writable} projectId={chapter.project_id} plan={plan} save={changeShot} apply={applyDesign} locate={setFocus} navigatingDisabled={risk || editingDirection} reportRisk={setShotRisk}
      busy={busy || reviewing || changed || !ownership.writable} />}
    </PromptBatch>
    </WritingContext.Provider>
    {ready && plan && <ShootingObjectCheck locate={setFocus} plan={plan} start={startDirection} save={reviewObjects}
      busy={busy || reviewing || changed || !ownership.writable} />}
    {ready && script && <ShootingObjects projectId={chapter.project_id} draftKey={key && key + 'objects'} reportRisk={setObjectRisk}
      chapterId={chapter.id} basisVersion={chapter.basis_version} saveLocalCast={saveLocalCast} saveCast={saveCast} saveCharacter={saveCharacter} planChanged={changed}
      script={script} plan={plan} writable={ownership.writable} busy={busy || reviewing || !ownership.writable} add={addObject} saveLookPhoto={saveLookPhoto} savePhoto={savePhoto} arrange={arrange} decide={decide} saveLook={saveLook} saveDesign={saveDesign} />}
    </fieldset>
    </DesignLocation.Provider>
    {script && <>
      {missing ? <p>{t('请在故事理解中补齐全文身份，再主动更新剧本。')}</p>
        : script.source_text !== chapter.raw_text && <>
          <p>{ready ? t('当前原文已变化，可继续使用正式剧本已确认的身份依据。')
            : t('当前原文已变化，请按正式剧本留存的依据确认身份。')}</p>
          <details>
            <summary>{t('核对正式剧本与当前原文的身份依据')}</summary>
            <BasisComparison chapter={{ ...chapter, structured_script: script }} />
          </details>
        </>}
      <strong>{chapter.title} · {initial ? t('方案留存稿') : t('正式剧本')}</strong>
      {script.notes && <p>{script.notes}</p>}
      {script.requirements && <p>{t('拍摄要求')} · {script.requirements}</p>}
      {script.scenes.map((scene, index) => <section key={scene.id}>
        <h4>{t('第 {{count}} 场', { count: index + 1 })} · {scene.heading || scene.title}</h4>
        {!!scene.participants?.length && <p>{t('参与者')} · {scene.participants.map(p => [p.name, p.position].filter(Boolean).join(' ')).join(' / ')}</p>}
        {scriptRows(scene).map(row => {
          if (!('kind' in row)) {
            const fields = headerFields(row)
            const text = [row === scene ? '' : row.heading, row === scene && !scene.heading ? '' : row.title,
              fields.scene_number, fields.location, fields.interior_exterior, fields.time_of_day, fields.story_time,
              fields.narrative_form, fields.notes, row.requirements && t('拍摄要求') + ' ' + row.requirements].filter(Boolean).join(' · ')
            return text && <p key={row.id}>{text}</p>
          }
          return <div key={row.id}>
            <strong>{positions.get(row.id)} · {t(scriptKinds[row.kind])}</strong>
            {scene.participants?.filter(p => row.participant_ids?.includes(p.id)).map(p =>
              <span key={p.id}> · {[p.name, ...row.participation?.[p.id]?.roles?.map(r => t(roles[r])) ?? [],
                ...row.participation?.[p.id]?.modes?.map(m => t(modes[m])) ?? []].join(' ')}</span>)}
            <p>{row.text}</p>
            {Object.entries(row.attributes ?? {}).map(([key, value]) => value && <p key={key}>{t(itemFields(row.kind)[key])} · {value}</p>)}
            {continuity?.filter(edge => edge.target === row.id).map((edge, i) =>
              <div key={i}>{t('连续性')} · {positions.get(edge.source)} · {t(edge.kind)} · {edge.subject}
                {script.recipient_edits?.some(edit => proof?.events?.[edit.event_index]?.targets.includes(edge.source))
                  ? <details><summary>{t('原判仅作出处')}</summary>{edge.excerpt}</details> : ' · ' + edge.excerpt}</div>)}
            {waits?.has(row.id) && <p>{t('仅依赖未决判断的操作需等待')} · {row.text}</p>}
          </div>
        })}
      </section>)}
    </>}
  </Modal>
}

type DraftApproval = {
  adopt: ReturnType<typeof usePlanName>['adopt']
  plan?: PlanRead | null
  start: ReturnType<typeof usePlanName>['startDirection']
  submitted: (taskId: string) => void
  disabled: boolean
}

function AuthorizeReview({ plan, start, submitted, disabled, work }: Omit<DraftApproval, 'adopt' | 'plan'> & {
  plan: PlanRead; work: string[]
}) {
  const t = useUiText()
  const { reason, retry } = useToolAdmission()
  const [focus, setFocus] = useState<ShotReview['focus']>('all')
  const [shot, setShot] = useState('')
  const [issue, setIssue] = useState('')
  const [paired, setPaired] = useState<NonNullable<ShotReview['package']>>([])
  const [allowRetry, setAllowRetry] = useState(false)
  const [restart, setRestart] = useState(false)
  const canCorrect = !!shot && work.length === 1 && (focus === 'sound' || focus === 'blocking')
  const correction = canCorrect ? issue.trim() || undefined : undefined
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const [request, setRequest] = useState(() => crypto.randomUUID())
  const [receipt, setReceipt] = useState('')
  const scenes = plan.structured_script.scenes.filter(scene => work.includes(scene.id))
  const items = new Set(scenes.flatMap(scene => scene.items.map(item => item.id)))
  const choices = (plan.shots ?? []).map((row, index) => ({ row, index }))
  const targets = choices.filter(({ row }) => row.item_ids.some(id => items.has(id)))
  const selected = targets.filter(({ row }) => !shot || row.id === shot)
  const indices = new Set(selected.map(({ index }) => index))
  const neighbors = choices.filter(({ index }) => !indices.has(index) && (indices.has(index - 1) || indices.has(index + 1)))
  const numbers = (rows: typeof choices) => rows.map(({ index }) => index + 1).join('、') || t('无')
  const labels: Record<ShotReview['focus'], string> = {
    all: t('全面审查'), coverage: t('覆盖'), camera: t('摄影'), editing: t('剪辑'), sound: t('声音'),
    direction: t('导演'), performance: t('表演'), art: t('美术'), blocking: t('走位'),
  }
  function changed() {
    setRestart(false)
    setAllowRetry(false)
    setRequest(crypto.randomUUID())
    setReceipt('')
    setError('')
  }
  async function submit() {
    setPending(true)
    setError('')
    try {
      const result = await start(work[0], request, false, {
        storyboard: true, shotReview: { focus, correction, restart, retry: correction && allowRetry ? true : undefined, package: correction && paired.length
          ? [{ shot_id: shot, focus: focus === 'sound' ? 'sound' : 'blocking' }, ...paired] : undefined, shot_id: shot || null, scenes: work.slice(1) },
      })
      if (result) {
        setReceipt(result.taskId)
        submitted(result.taskId)
      }
    } catch (cause) {
      setError(apiErrorMessage(cause))
    } finally { setPending(false) }
  }
  if (!targets.length) return null
  return <fieldset disabled={disabled || pending}>
    <legend>{t('已保存分镜审查')}</legend>
    <Space wrap>
      <label>{t('审查专业')} <select value={focus} onChange={e => { changed(); setIssue(''); setPaired([]); setFocus(e.target.value as ShotReview['focus']) }}>
        {Object.entries(labels).map(([key, name]) => <option key={key} value={key}>{name}</option>)}
      </select></label>
      {work.length === 1 && <label>{t('审查镜头')} <select value={shot} onChange={e => { changed(); setIssue(''); setPaired([]); setShot(e.target.value) }}>
        <option value="">{t('整场')}</option>
        {targets.map(({ row, index }) => <option value={row.id} key={row.id}>{t('第 {{count}} 镜', { count: index + 1 })}</option>)}
      </select></label>}
    </Space>
    <p>{t('审查镜头')} · {numbers(selected)} · {t('仅查阅邻镜')} · {numbers(neighbors)}</p>
    {canCorrect && <label>{t('遗漏问题与已有尝试')} <input value={issue} maxLength={500}
      onChange={e => { changed(); setIssue(e.target.value) }} /></label>}
    {correction && <details>
      <summary>{t('配套修改')} · {paired.length}</summary>
      <p>{t('各项分别授权，填写相同问题并勾选其余配套位置。全部通过后才能共同采用。')}</p>
      {targets.map(({ row, index }) => <div key={row.id}>
        {t('第 {{count}} 镜', { count: index + 1 })}
        {(['sound', 'blocking'] as const).map(part => {
          const entry = paired.find(item => item.shot_id === row.id && item.focus === part)
          return <Checkbox key={part} disabled={row.id === shot && part === focus}
            checked={!!entry || (row.id === shot && part === focus)} onChange={() => {
              changed()
              setPaired(entry ? paired.filter(item => item !== entry) : [...paired, { shot_id: row.id, focus: part }])
            }}>{labels[part]}</Checkbox>
        })}
      </div>)}
    </details>}
    {correction && <label><input type="checkbox" checked={allowRetry}
      onChange={e => { changed(); setAllowRetry(e.target.checked) }} />
      {t('有新依据或实质进展且额度足够时，允许再补一次并复查')}</label>}
    <p>{correction && allowRetry ? t('只补本镜遗漏，最多修正两次。默认文本模型最多请求六次，费用未知。采用前不改稿。')
      : correction ? t('仅补本镜遗漏，复查候选和邻镜。默认文本模型最多请求三次，费用未知。采用前不改稿。')
      : t('只读本次工作场次的剧本、设计与要求及上述镜头，不改稿。默认文本模型请求两次，费用未知。')}</p>
    {reason && <p>{t(reason)} <Button onClick={retry}>{t('重试')}</Button></p>}
    {restart && !receipt && <p>{t('重新授权后将从当前稿开始，不携带已有尝试。')}</p>}
    {receipt && correction && <Space wrap>
      <Button disabled={pending || !!reason} onClick={changed}>{t('继续修正，保留尝试')}</Button>
      <Button disabled={pending || !!reason} onClick={() => { changed(); setRestart(true) }}>{t('重新执行，不带已有尝试')}</Button>
    </Space>}
    {receipt ? <p role="status">{t('已提交，请在设计进度查看')} · {receipt.slice(0, 8)}</p>
      : <Button disabled={disabled || !!reason || !selected.length} loading={pending} onClick={() => void submit()}>{correction
        ? focus === 'sound' ? t('授权补声音并复查') : t('授权补动作收尾并复查')
        : t('授权只读审查')}</Button>}
    {error && <p role="alert">{error}</p>}
  </fieldset>
}

function AuthorizeDraft({ adopt, plan, start, submitted, disabled, scene, blocked }: DraftApproval & { scene: string; blocked: boolean }) {
  const t = useUiText()
  const { reason, retry } = useToolAdmission()
  const [waitForScene, setWaitForScene] = useState('')
  const scenes = plan?.structured_script.scenes ?? []
  const [draft, setDraft] = useState<PlanCarry>()
  const carry = draft && [...(plan?.direction?.carry ?? []), {
    ...draft, subject: draft.subject.trim(), explanation: draft.explanation.trim(),
  }]
  const items = new Set(scenes.find(row => row.id === scene)?.items.map(item => item.id))
  const boards = [
    ...(carry ?? plan?.direction?.carry ?? []).filter(row => row.need === 'board'),
    ...(plan?.direction?.continuity ?? []).filter(row => row.need === 'board').map(row => row.edge),
  ].filter(row => items.has(row.target)).map(row => ({
    subject: row.subject, source: scenes.find(s => s.items.some(item => item.id === row.source)),
  }))
  const missing = boards.filter(row => !plan || !row.source || !boardReady(plan, row.source.id))
  const earlier = scenes.slice(0, scenes.findIndex(row => row.id === scene)).filter(row =>
    plan?.shooting_order.includes(row.id) && !boardReady(plan, row.id)
    && boards.every(board => board.source?.id === row.id))
  const incomplete = !!draft && (!draft.source || !draft.target || !draft.subject.trim() ||
    (draft.need === 'note' && !draft.explanation.trim()))
  const [request, setRequest] = useState(() => crypto.randomUUID())
  const [pending, setPending] = useState(false)
  const [task, setTask] = useState('')
  const [error, setError] = useState('')
  const [suggestion, setSuggestion] = useState('')
  // 保存并继续时修订先递增，保留同一次授权与失败重试的请求号。
  const saving = useRef(false)
  useEffect(() => {
    setDraft(undefined)
    setWaitForScene('')
    if (!saving.current) {
      setTask('')
      setError('')
      setRequest(crypto.randomUUID())
    }
  }, [plan?.revision])
  const submit = async () => {
    saving.current = true
    setPending(true)
    setError('')
    try {
      const result = await start(scene, request, false, { storyboard: true, carry, suggestion: suggestion.trim() || undefined, waitForScene: waitForScene || undefined })
      if (result) {
        setTask(result.taskId)
        setSuggestion('')
        submitted(result.taskId)
      }
    } catch (cause) {
      setError(apiErrorMessage(cause))
    } finally {
      saving.current = false
      setPending(false)
    }
  }
  return task ? <p role="status">{t('已提交，请在设计进度查看')} · {task.slice(0, 8)}</p> : <>
    <label>{t('本次分镜生成建议')}
      <textarea maxLength={2000} value={suggestion} disabled={disabled || pending}
        style={{ display: 'block', width: '100%' }} onChange={e => setSuggestion(e.target.value)} />
    </label>
    <p>{t('生成时发送本场剧本、明确引用的前场状态、相关设计与要求及本次建议。首审还会读取相邻场次的边界镜头。默认文本模型独立审查生成结果，直接细化含审查最多请求三次，含原稿镜号或至少三条的场次先安排再分批细化，含截断续作最多请求三十次。不改正式分镜。')}</p>
    {reason && <p>{t(reason)} <Button onClick={retry}>{t('重试')}</Button></p>}
    {missing.map(({ subject, source }, i) => <p key={i}>{subject} · {source && t('第 {{count}} 场', { count: scenes.indexOf(source) + 1 })}
      {' '}{t('须补齐正式分镜，覆盖全部条目、拆开跨场共用镜并通过规则核对。')}</p>)}
    {boards.length > 0 && !missing.length && <p>{t('前场分镜已齐备，请核对后手动授权继续。')}</p>}
    {!!earlier.length && <label>{t('等待前场正式分镜')}{' '}
      <select value={waitForScene} disabled={disabled || pending || !!draft} onChange={e => setWaitForScene(e.target.value)}>
        <option value="">{t('不等待')}</option>
        {earlier.map(row => <option key={row.id} value={row.id}>{t('第 {{count}} 场', { count: scenes.indexOf(row) + 1 })} · {row.heading || row.location || row.items[0]?.text}</option>)}
      </select></label>}
    {waitForScene && <p>{t('第 {{count}} 场', { count: scenes.findIndex(row => row.id === scene) + 1 })} · {t('仅在前场正式分镜覆盖全部条目并通过规则核对后，读取该场镜头。离页后仍可自动启动一次，等待期间可撤销。')}</p>}
    {plan && !waitForScene && <PlanCarryEditor plan={plan} scene={scene} draft={draft} change={setDraft} disabled={disabled || pending}
      save={rows => void adopt({ ...plan.direction, carry: rows })} />}
    {carry && <Button disabled={disabled || incomplete || pending} onClick={() => void adopt({ ...plan?.direction, carry })}>
      {t('仅保存说明')}</Button>}
    <Button disabled={disabled || blocked || incomplete || (!!missing.length && !waitForScene) || reason !== ''} loading={pending} onClick={() => void submit()}>{waitForScene ? t('授权等待并自动生成一次') : carry ? t('保存并授权生成本场分镜草案') : t('授权生成本场分镜草案')}</Button>
    {error && <p role="alert">{error}</p>}
  </>
}

function ShootingScope({ adopt, locate, start, submitted, disabled, positions, waits, plan, scenes, order, change, work, delivery, setWork, setDelivery, children }: DraftApproval & {
  locate: (focus: DesignFocus) => void
  positions: Map<string, string>
  waits?: Set<string> | null
  children: React.ReactNode
  work: string[]; delivery: string[]; setWork: (ids: string[]) => void; setDelivery: (ids: string[]) => void
  scenes: PlanRead['structured_script']['scenes']; order: string[]; change: (order: string[]) => void
}) {
  const t = useUiText()
  const [preview, setPreview] = useState(false)
  const [reading, setReading] = useState<string[]>([])
  const [generate, setGenerate] = useState<string[]>([])
  const draftArea = useDesignFocus('draft', scene => {
    if (!order.includes(scene) || work.length || delivery.length) return
    setReading([])
    setWork([scene])
    setGenerate([scene])
    setPreview(true)
  }, disabled, '')
  const target = generate[0]
  const direction = plan?.direction
  const space = direction?.spaces?.find(row => row.targets.includes(target))
  const needsPassage = !space?.passage && scenes.find(row => row.id === target)?.items.some(
    item => direction?.blocking?.[item.id]?.moves.some(move => move.needs_passage))
  const gap = space?.conflict ? t('请先核对共享拍摄空间，再授权分镜')
    : needsPassage ? t('本场走位依赖通道，请先补齐共享拍摄空间的人物通行') : ''
  // 移出工作范围时丢弃预选，重新加入场次不恢复此前的写入意向。
  useEffect(() => {
    setReading(ids => ids.filter(id => order.includes(id) && !work.includes(id)))
    setGenerate(ids => ids.filter(id => work.includes(id)))
  }, [order, work])
  const [checking, setChecking] = useState('')
  const [error, setError] = useState('')
  const [removal, setRemoval] = useState<{ id: string; lines: string[]; tasks: string[]; shots: PlanRead['shots'] }>()
  const remove = async (scene: typeof scenes[number]) => {
    const next = order.filter(id => id !== scene.id)
    if (!plan) return change(next)
    const lines = removedDesigns(scene, plan)
    const items = new Set(scene.items.map(item => item.id))
    const shots = plan.shots?.filter(shot => shot.item_ids.some(id => items.has(id)))
    setChecking(scene.id)
    setError('')
    try {
      const tasks: string[] = []
      let cursor: string | undefined
      do {
        const { data } = await FilmService.listTasksApiV1FilmTasksGet({
          targetType: 'shooting_direction', targetId: plan.id, statuses: ['queued', 'running'], cursor,
        })
        if (!data) throw new Error(t('读取任务失败'))
        for (const task of data.items) {
          if (task.source?.chapter_id === plan.chapter_id) tasks.push(task.title + ' · ' + task.task_id)
        }
        cursor = data.next_cursor ?? undefined
      } while (cursor)
      if (!shots?.length && !lines.length && !tasks.length) change(next)
      else setRemoval({ id: scene.id, lines, tasks, shots })
    } catch (cause) {
      setError(apiErrorMessage(cause))
    } finally { setChecking('') }
  }
  const numbers = new Map(scenes.map((scene, index) => [scene.id, index + 1]))
  const list = (ids: string[]) => order.filter(id => ids.includes(id)).map(id => numbers.get(id)).join('、') || t('未选择场次')
  const toggle = (ids: string[], id: string) => ids.includes(id) ? ids.filter(value => value !== id) : [...ids, id]
  const move = (id: string, rank: number) => {
    const next = order.filter(value => value !== id)
    next.splice(rank - 1, 0, id)
    change(next)
  }
  return <section aria-label={t('方案范围')} style={{ marginBottom: 16 }}>
    <strong>{t('方案范围')} · {order.length} / {scenes.length}</strong>
    <p>{t('计划拍摄顺序')} · <bdi>{order.map(id => numbers.get(id)).join(' → ') || t('未选择场次')}</bdi></p>
    <section ref={draftArea} tabIndex={-1} aria-label={t('本次范围')}>
      <strong>{t('本次工作')} · {list(work)}</strong>
      <p>{t('拟交付')} · {list(delivery)}</p>
      <small>{t('仅本次有效，退出清空。选择不会启动任务或交付。')}</small>
      {!!(work.length || delivery.length) && <p>{t('未决或缺少判断时，仅依赖该判断的操作需等待，独立空镜仍可准备。')}</p>}
      <div><Button size="small" aria-expanded={preview} onClick={() => setPreview(!preview)}>
        {preview ? t('收起分镜预览') : t('预览分镜范围与费用')}
      </Button></div>
      {preview && <section aria-label={t('分镜范围预览')}>
        <p>{t('本次工作')} · {list(work)}<br />{t('仅查阅')} · {list(reading)}<br />
          {t('拟生成')} · {list(generate)}<br />{t('拟交付')} · {list(delivery)}</p>
        <p>{t('尚未授权，查阅不允许改动。')} {t('预计处理 {{count}} 个剧本条目', {
          count: scenes.filter(scene => generate.includes(scene.id)).reduce((sum, scene) => sum + scene.items.length, 0),
        })} · {t('费用未知')}</p>
        <p>{t('目标视频模型')} · {t('意向')} · {plan?.requirements?.target_video_model || t('未指定')}</p>
        {plan && scenes.map((scene, index) => work.includes(scene.id) && <p key={scene.id}>
          {t('第 {{count}} 场', { count: index + 1 })} · {plan.video_models?.[scene.id] ?? t('仅生成分镜设计')}
        </p>)}
        {scenes.map((scene, index) => reading.includes(scene.id) && <details open key={scene.id}>
          <summary>{t('仅查阅第 {{count}} 场', { count: index + 1 })}</summary>
          {scene.items.map(item => <p key={item.id}>{item.text}</p>)}
        </details>)}
        {plan && !!work.length && <ShootingHandoff preview plan={plan} delivery={work} positions={positions} waits={waits} />}
        {plan && !!work.length && <AuthorizeReview key={JSON.stringify([plan.revision, work])}
          plan={plan} work={work} start={start} submitted={submitted} disabled={disabled} />}
        {generate.length === 1 && work.includes(target) && order.includes(target) && <>
          {gap ? <p>{gap} <Button disabled={disabled} onClick={() => locate({
            part: direction?.art?.[target] ? 'spaces' : 'art', target,
          })}>{direction?.art?.[target] ? t('补齐本场空间安排') : t('先补本场美术决定')}</Button></p>
            : <p>{t('可直接细化镜头，无需补图或重做专业设计。')}</p>}
          <p>{t('新增费用、扩大范围或调整导演方向、剧情及揭示需另行确认。')}</p>
          <AuthorizeDraft adopt={adopt} plan={plan} key={target} scene={target} start={start} submitted={submitted}
            disabled={disabled} blocked={!!gap || !!scenes.find(scene => scene.id === target)?.items.some(item => waits?.has(item.id))} /></>}
        {plan && generate.length > 1 && <p>{t('请单独选择一场生成分镜草案')}</p>}
        {!plan && !!work.length && <p>{t('首次授权将保存方案，暂无可复用的专业设计。')}</p>}
      </section>}
      {children}
    </section>
    {error && <Alert type="error" message={error} />}
    {removal && <Modal open title={t('移出第 {{count}} 场', { count: numbers.get(removal.id) })}
      styles={{ body: { overflowWrap: 'anywhere', maxHeight: '55dvh', overflowY: 'auto' } }}
      cancelText={t('取消')} okText={t('移出并保留成果')} onCancel={() => setRemoval(undefined)}
      onOk={() => { change(order.filter(id => id !== removal.id)); setRemoval(undefined) }}>
      <p>{t('仅调整拍摄范围，保留设计、剧本和画布内容。')}</p>
      <p>{removal.tasks.length ? t('方案在途任务可能受影响，结果需重新核对。') + ' ' + removal.tasks.join('、') : t('方案暂无在途专业任务')}</p>
      {plan && !!removal.shots?.length && <ProductionImpact plan={plan} stages={removal.shots}
        exit={t('镜头、制作安排、正文和引用仍保存在方案中。重新纳入后可继续核对。')} />}
      {plan && <DeliveryScopeImpact plan={plan} removing={removal.shots ?? []} />}
      {removal.lines.map((line, index) => <p key={index}>{line}</p>)}
    </Modal>}
    {scenes.map(({ id, heading, title }, index) => {
      const count = index + 1
      const rank = order.indexOf(id) + 1
      return <div key={id} style={{ display: 'flex', flexWrap: 'wrap', paddingBlock: 6, alignItems: 'center', gap: 8, minHeight: 40 }}>
        <Checkbox disabled={!!checking} checked={!!rank && checking !== id} aria-label={t('纳入第 {{count}} 场', { count })}
          onChange={({ target }) => target.checked ? change([...order, id]) : void remove(scenes[index])}>
          {t('第 {{count}} 场', { count })} {[heading, title].filter(Boolean).join(' · ')}
        </Checkbox>
        {!!rank && <>
          <Checkbox aria-label={t('本次工作第 {{count}} 场', { count })} checked={work.includes(id)}
            onChange={() => setWork(toggle(work, id))}>{t('本次工作')}</Checkbox>
          {work.includes(id)
            ? <Checkbox aria-label={t('拟生成第 {{count}} 场', { count })} checked={generate.includes(id)}
              onChange={() => setGenerate(toggle(generate, id))}>{t('拟生成')}</Checkbox>
            : <Checkbox aria-label={t('仅查阅第 {{count}} 场', { count })} checked={reading.includes(id)}
              onChange={() => setReading(toggle(reading, id))}>{t('仅查阅')}</Checkbox>}
          <Checkbox aria-label={t('拟交付第 {{count}} 场', { count })} checked={delivery.includes(id)}
            onChange={() => setDelivery(toggle(delivery, id))}>{t('拟交付')}</Checkbox>
        </>}
        {!!rank && <select disabled={!!checking} aria-label={t('第 {{count}} 场拍摄顺序', { count })} value={rank}
          style={{ marginInlineStart: 'auto', minHeight: 32 }} onChange={event => move(id, Number(event.target.value))}>
          {order.map((_, n) => <option key={n} value={n + 1}>{t('第 {{count}} 位', { count: n + 1 })}</option>)}
        </select>}
      </div>
    })}
  </section>
}

// 只观察同一用户和画布的恢复记录，浏览偏好、临时选择和远端草稿不参与判断。
function subscribeCanvasDraft(refresh: () => void) {
  window.addEventListener('storage', refresh)
  return () => window.removeEventListener('storage', refresh)
}
