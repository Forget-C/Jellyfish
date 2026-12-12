import { useUiText } from '../../../uiText'
import { useEffect, useRef, useState } from 'react'
import { Alert, Checkbox, Space } from 'antd'
import { StudioGenerationCanvasesService as Canvases } from '../../../services/generated'
import type { CanvasContinuitySuspension, CanvasModelCapability, CanvasRead, ImageContentCard, VideoModelCard } from '../../../services/generated'
import { VideoFramePicker } from '../generationCanvas/VideoFramePicker'
import { useVideoSourceStatus } from '../generationCanvas/videoSourceStatus'
import { buildFileDownloadUrl } from '../assets/utils'
import type { WorkbenchModelMenuContext } from '../generationCanvas/GenerationCanvasWorkspace'
import { StoryboardContinuityRemoval } from './StoryboardContinuityRemoval'
import { apiErrorMessage } from '../../../services/apiErrorMessage'
import { WorkbenchButton as Button } from '../../../components/workbench/WorkbenchButton'
import { WorkbenchDialogActions, WorkbenchModal } from '../../../components/workbench/WorkbenchModal'
import { activeVisualContinuity, applyVisualContinuity, continuityPorts, continuityResults, isAdoptedContinuityResult, newContinuityResult, plannedTailPredecessor, planSubjectSuspension, storyboardShotIndex, subjectSuspensionLabels } from './visualContinuityRules'
import type { ContinuityPort } from './visualContinuityRules'

export function StoryboardVisualContinuity(context: WorkbenchModelMenuContext) {
  const uiText = useUiText()
  const [open, setOpen] = useState(false)
  const { card, document, disabled, closeMenu } = context
  const choice = document.storyboard?.visual_continuity?.[card.id]
  const shotIndex = storyboardShotIndex(document, card.id)
  if (card.type !== 'model.video' ||
    (shotIndex <= 0 && !plannedTailPredecessor(document, card.id) && !activeVisualContinuity(document, card.id)
      && (!choice?.suspended || choice.restored))) return null
  return <>
    <Button disabled={disabled} onClick={() => setOpen(true)}>{uiText("视觉承接")}</Button>
    {open && <ContinuityPicker {...context} target={card as VideoModelCard} onClose={() => { setOpen(false); closeMenu() }} />}
  </>
}

type TailPreview = { resultId: string; requestId: string; frame: ImageContentCard }
type SwitchOffer = { key: string; revision: number; capability: string; suspension: CanvasContinuitySuspension; labels: string[] }

function ContinuityPicker(context: WorkbenchModelMenuContext & {
  target: VideoModelCard
  onClose: () => void
}) {
  const uiText = useUiText()
  const { target, document, runs, disabled, prepare, commit, onClose } = context
  const projectId = (document.project_id || ''), canvasId = document.id
  const requiresTail = Boolean(plannedTailPredecessor(document, target.id))
  const results = continuityResults(document, target.id, runs)
  const adopted = activeVisualContinuity(document, target.id)
  const update = adopted && newContinuityResult(results, adopted.origin, runs)
  const savedResult = adopted && results.find(item => isAdoptedContinuityResult(item, adopted.origin))
  const recommendation = update?.id ?? savedResult?.id ?? results[0]?.id
  const [resultId, setResultId] = useState(recommendation ?? '')
  const result = results.find(item => item.id === resultId)
  const resultStatus = useVideoSourceStatus(result?.source.source_file_id)
  const adoptedPort = adopted?.binding.input_port as ContinuityPort | undefined
  useEffect(() => {
    if (recommendation) setResultId(previous => previous || recommendation)
  }, [recommendation])
  const startingPurpose = requiresTail ? 'first_frame' : adoptedPort ?? ''
  const [purpose, setPurpose] = useState<ContinuityPort | ''>(startingPurpose)
  const [sameMotion, setSameMotion] = useState(false)
  const [subject, setSubject] = useState(adopted?.binding.subject_name ?? '')
  const [atMs, setAtMs] = useState<number>()
  const [tailPreview, setTailPreview] = useState<TailPreview>()
  const previewRequest = useRef<Pick<TailPreview, 'resultId' | 'requestId'>>()
  const [switchOffer, setSwitchOffer] = useState<SwitchOffer>()
  const [error, setError] = useState('')
  const [capability, setCapability] = useState<CanvasModelCapability>()
  const [busy, setBusy] = useState(false)
  const [removing, setRemoving] = useState(false)
  const submitting = useRef(false)
  const prepared = useRef<{ key: string; id: string; before: CanvasRead; frame?: ImageContentCard }>()
  useEffect(() => {
    setCapability(undefined)
    if (!target.model_id) return
    const request = Canvases.canvasModelCapability({ projectId, canvasId, modelId: target.model_id })
    let active = true
    void request.then(response => { if (active) setCapability(response.data ?? undefined) })
      .catch(cause => { if (active) setError(apiErrorMessage(cause)) })
    return () => { active = false; request.cancel() }
  }, [projectId, canvasId, target.model_id])
  const ports = (Object.keys(continuityPorts) as ContinuityPort[]).filter(port => capability?.input_ports.includes(port)
    && (!requiresTail || port === 'first_frame'))
  const fixedTail = tailPreview?.resultId === result?.id ? tailPreview : undefined
  const position = requiresTail ? fixedTail?.frame.frame_origin?.at_ms : atMs
  const sameFrame = result && adopted && isAdoptedContinuityResult(result, adopted.origin) && position === adopted.origin.at_ms
  const valid = result && resultStatus === 'available' && position !== undefined && purpose && ports.includes(purpose) && !sameFrame
    && (purpose !== 'subject_image' || subject.trim())
  const previewTail = async () => {
    if (!result || busy || submitting.current || disabled || removing) return
    submitting.current = true
    setBusy(true); setError('')
    try {
      const requestId = previewRequest.current?.resultId === result.id ? previewRequest.current.requestId : crypto.randomUUID()
      previewRequest.current = { resultId: result.id, requestId }
      const response = await Canvases.canvasPrepareVideoFrame({ projectId, canvasId,
        requestBody: { ...result.source, boundary: 'end', request_id: requestId } })
      if (!response.data?.file_id || response.data.frame_origin?.boundary !== 'end') throw new Error(uiText("无法读取选帧素材"))
      setTailPreview({ resultId: result.id, requestId, frame: response.data })
    } catch (cause) {
      setError(apiErrorMessage(cause))
    } finally {
      submitting.current = false
      setBusy(false)
    }
  }
  const submit = async (approval?: SwitchOffer) => {
    if (!result || position === undefined || !purpose || !valid || !capability || submitting.current || disabled || removing) return
    const key = JSON.stringify([result.id, position, purpose, subject.trim(), capability.model_id])
    submitting.current = true
    setBusy(true); setError('')
    try {
      const before = await prepare()
      if (!before) throw new Error(uiText("请先保存当前画布，再采用承接画面"))
      const current = before.document.cards?.find(card => card.id === target.id) as VideoModelCard | undefined
      if (current?.type !== 'model.video' || !current.model_id || current.model_id !== capability.model_id)
        throw new Error(uiText("当前镜头模型已变化，请重新选择参考用途"))
      const replacing = activeVisualContinuity(before.document, target.id)
      if (replacing?.frame.id !== adopted?.frame.id || (replacing && replacing.binding.input_port !== purpose))
        throw new Error(uiText("当前承接已变化，请重新选择画面"))
      const [capabilityResponse, compilation] = await Promise.all([
        Canvases.canvasModelCapability({ projectId, canvasId, modelId: current.model_id }),
        Canvases.canvasCompile({ projectId, canvasId, cardId: target.id }),
      ])
      const currentCapability = capabilityResponse.data
      if (!currentCapability || !currentCapability.input_ports.includes(purpose)) {
        setCapability(currentCapability ?? undefined); setSwitchOffer(undefined)
        throw new Error(uiText("当前模型的参考能力已变化，请重新选择用途"))
      }
      const compiled = compilation.data
      if (compiled?.revision !== before.revision) {
        setSwitchOffer(undefined)
        throw new Error(uiText("画布已有新修订，请重新打开后采用"))
      }
      const media = compiled.video_media
      if (requiresTail && !media?.frames?.last && currentCapability.video_modes?.first_frame?.supported === false)
        throw new Error(uiText("当前模型不支持已采用素材对应的视频模式"))
      const frameInputs = !!(media?.frames?.first || media?.frames?.last || media?.frames?.keys?.length)
      const first = media?.frames?.first, last = media?.frames?.last
      const occupied = purpose === 'first_frame' ? first : purpose === 'last_frame' ? last : undefined
      if (occupied && occupied.file_id !== replacing?.frame.file_id)
        throw new Error(uiText("此用途已有输入，请先解除后再采用"))
      const plan = !replacing && !currentCapability.supports_subject_reference_with_frame_reference && purpose === 'first_frame'
        ? planSubjectSuspension(current) : undefined
      const previous = before.document.storyboard?.visual_continuity?.[target.id]
      if (plan && previous?.suspended && !previous.restored) throw new Error(uiText("请先核对当前已停用的主体参考"))
      if (plan) {
        const nextOffer = { key, revision: before.revision, capability: JSON.stringify(currentCapability),
          suspension: plan.suspension, labels: subjectSuspensionLabels(before.document, current, plan.suspension) }
        if (!approval || JSON.stringify(approval) !== JSON.stringify(nextOffer)) {
          setSwitchOffer(nextOffer)
          if (approval) setError(uiText("参考冲突已变化，请重新核对"))
          return
        }
      } else if (approval) {
        setSwitchOffer(undefined)
        throw new Error(uiText("参考冲突已变化，请重新确认采用"))
      } else if (!currentCapability.supports_subject_reference_with_frame_reference &&
        (purpose === 'subject_image' ? frameInputs : media?.subjects?.length)) {
        throw new Error(uiText("当前模型不支持同时采用主体参考和帧参考，请保留当前输入或选择其他用途"))
      }
      let pending = prepared.current?.key === key && prepared.current.before.revision === before.revision ? prepared.current : undefined
      if (!pending) {
        pending = { key, id: fixedTail?.requestId ?? crypto.randomUUID(), before, frame: fixedTail?.frame }
        prepared.current = pending
      }
      if (!pending.frame) {
        const response = await Canvases.canvasPrepareVideoFrame({ projectId, canvasId,
          requestBody: { ...result.source, at_ms: position, request_id: pending.id } })
        if (!response.data) throw new Error(uiText("无法读取选帧素材"))
        pending.frame = response.data
      }
      const { frame, id } = pending
      if (await commit(before.revision, id, (saved, catalog) =>
        applyVisualContinuity(saved, catalog, currentCapability, target.id, frame, purpose, subject.trim(), id, plan?.suspension))) onClose()
      else {
        setError(uiText("承接尚未确认，请关闭浮层并核对画布保存状态后重试"))
      }
    } catch (cause) {
      setError(apiErrorMessage(cause))
    } finally {
      submitting.current = false
      setBusy(false)
    }
  }
  const keepReference = async () => {
    if (!adopted?.stale || submitting.current || disabled || removing) return
    submitting.current = true
    setBusy(true)
    try {
      const before = await prepare()
      if (!before) throw new Error(uiText("请先保存当前画布，再核对承接"))
      const saved = await commit(before.revision, crypto.randomUUID(), current => {
        const latest = activeVisualContinuity(current, target.id)
        if (!current.storyboard || !latest?.stale || latest.binding.id !== adopted.binding.id)
          throw new Error(uiText("视觉承接已变化，请重新打开后核对"))
        const choices = { ...current.storyboard.visual_continuity }
        if (latest.record?.suspended) choices[target.id] = { ...latest.record, binding_id: null }
        else delete choices[target.id]
        return { ...current, storyboard: { ...current.storyboard, visual_continuity: choices } }
      })
      if (saved) onClose()
      else setError(uiText("承接尚未确认，请关闭浮层并核对画布保存状态后重试"))
    } catch (cause) {
      setError(apiErrorMessage(cause))
    } finally {
      submitting.current = false
      setBusy(false)
    }
  }
  return <WorkbenchModal title={uiText("视觉承接")} open width={640} closable={!busy && !removing} maskClosable={!busy && !removing} keyboard={!busy && !removing} onCancel={onClose}
    footer={<WorkbenchDialogActions secondary={<Button disabled={busy || removing} onClick={onClose}>{switchOffer ? uiText("保留主体参考并取消采用") : adopted ? uiText("保留当前采用") : uiText("取消")}</Button>}>
      <Button variant="primary" disabled={disabled || removing || !valid} loading={busy && position !== undefined} onClick={() => void submit(switchOffer)}>
        {switchOffer ? uiText("切换为首帧并停用主体参考") : adopted ? uiText("确认重新采用") : uiText("确认采用")}
      </Button>
    </WorkbenchDialogActions>}>
    <Space direction="vertical" size={12} style={{ width: '100%' }}>
      {switchOffer && <section aria-label={uiText("参考组合冲突")}>
        <Alert type="warning" message={uiText("当前模型不能同时使用首帧与主体参考")} />
        <p>{uiText("切换只停用此视频卡中的以下采用及相关引用，原卡片和素材保留。")}</p>
        <ul>{switchOffer.labels.map((label, index) => <li key={index}>{label}</li>)}</ul>
      </section>}
      {adopted?.stale && <Alert type="warning" message={uiText("制作顺序已变化，请重新选择承接画面或保留原参考")}
        action={<Button disabled={disabled || busy || removing} onClick={() => void keepReference()}>{uiText("保留原参考")}</Button>} />}
      <StoryboardContinuityRemoval {...context} disabled={disabled || busy} onComplete={onClose} onBusy={setRemoving} />
      {adopted && <section aria-label={uiText("当前采用画面")}>
        <p>{uiText("已采用")} {adoptedPort && continuityPorts[adoptedPort]} · {(adopted.origin.at_ms / 1000).toFixed(3)} {uiText("秒")}</p>
        {adopted.frame.file_id && <img src={buildFileDownloadUrl(adopted.frame.file_id)} alt={uiText("当前固定画面")}
          style={{ display: 'block', maxHeight: 120, maxWidth: '100%' }} />}
      </section>}
      {update && <Alert type="info" showIcon message={uiText("来源镜头有新结果")} description={uiText("可切换查看已采用的成果和新成果，确认后沿用当前参考用途并替换固定画面。")} />}
      {!results.length ? <p>{adopted ? uiText("来源镜头已不可用，仍使用已保存的固定画面。") : requiresTail
        ? uiText("前一片段尚无成功视频，请先生成前一片段。") : uiText("前镜尚无成功视频，可先生成当前镜头。")}</p> : <>
        <label>{uiText("视频来源")} <select aria-label={uiText("视频来源")} value={result?.id ?? ''} disabled={busy || removing || !!switchOffer} onChange={event => {
          setResultId(event.currentTarget.value); setAtMs(undefined); setTailPreview(undefined); setPurpose(startingPurpose); setSameMotion(false); setError('')
        }}>
          <option value="" disabled>{uiText("请选择完整视频结果")}</option>
          {results.map(item => <option key={item.id} value={item.id}>{adopted && isAdoptedContinuityResult(item, adopted.origin) ? uiText("已采用的成果 · ") : item.id === update?.id ? uiText("新成果 · ") : item.recommended ? uiText("推荐前镜 · ") : ''}{item.label}</option>)}
        </select></label>
        {result && resultStatus === 'unavailable' && <Alert type="warning" message={uiText("视频暂不可播放，无法选帧")} />}
        {result && resultStatus === 'pending' && <p>{uiText("正在核对来源视频。")}</p>}
        {result && resultStatus === 'available' && (requiresTail ? <>
          <p>{uiText("确认后将实际末帧固定为本片段首帧。请在成片中核对动作、运镜和声音。")}</p>
          {fixedTail?.frame.file_id ? <section>
            <img src={buildFileDownloadUrl(fixedTail.frame.file_id)} alt={uiText("前一片段的实际末帧")}
              style={{ display: 'block', maxHeight: 240, maxWidth: '100%' }} />
            <span>{((position ?? 0) / 1000).toFixed(3)} {uiText("秒")}</span>
          </section> : <Button disabled={disabled || removing} loading={busy} onClick={() => void previewTail()}>{uiText("预览实际末帧")}</Button>}
        </> : <>
          {(!adopted || adoptedPort === 'first_frame') && ports.includes('first_frame') && <Checkbox checked={sameMotion} disabled={busy || removing || !!switchOffer} onChange={event => setSameMotion(event.target.checked)}>
            {uiText("同机位接续连续动作")}
          </Checkbox>}
          <VideoFramePicker key={result.id} fileId={result.source.source_file_id} disabled={busy || removing || !!switchOffer} onPosition={at => { if (!busy && !removing && !switchOffer) setAtMs(at) }}
            onUseTail={sameMotion ? () => setPurpose('first_frame') : undefined} />
        </>)}
        {!target.model_id ? <p>{uiText("请先在当前视频卡选择模型。")}</p> : capability && !ports.length ? <p>{uiText("当前模型不支持采用图片画面。")}</p> : null}
        <label>{uiText("参考用途")} <select aria-label={uiText("参考用途")} value={purpose} disabled={busy || removing || !!switchOffer || !ports.length || !!adopted || requiresTail}
          onChange={event => { setPurpose(event.currentTarget.value as ContinuityPort | ''); setError('') }}>
          <option value="">{uiText("请选择用途")}</option>
          {ports.map(port => <option key={port} value={port}>{continuityPorts[port]}</option>)}
        </select></label>
        {purpose === 'subject_image' && <label>{uiText("主体名称")} <input aria-label={uiText("主体名称")} value={subject} disabled={busy || removing || !!adopted}
          onChange={event => setSubject(event.currentTarget.value)} /></label>}
      </>}
      {error && <Alert type="error" message={error} />}
    </Space>
  </WorkbenchModal>
}
