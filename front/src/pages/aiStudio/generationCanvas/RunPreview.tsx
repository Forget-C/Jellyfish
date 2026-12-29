import { useUiText, uiText as translate } from '../../../uiText'
import { Alert, Space } from 'antd'
import { StudioFilesService } from '../../../services/generated'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { WorkbenchButton as Button } from '../../../components/workbench/WorkbenchButton'
import { WorkbenchDialogActions } from '../../../components/workbench/WorkbenchModal'
import type { CanvasCatalog, CanvasDiagnostic, CanvasDocument, CanvasPrecheck, MediaReference, NamedImageMapping } from '../../../services/generated'
import { referenceLabels } from './referenceLabels'
import { sourceKey } from './promptRules'
import { diagnosticCardAction } from './canvasDiagnosticNavigation'
import { diagnosticRelatedCards } from './canvasRelationNavigation'
import { MediaPreview, PlaybackContent } from './MediaContentEditor'
import { CanvasTextPreview } from '../../../components/workbench/CanvasTextPreview'
import { isEditCapabilityIssue } from './videoCardOptions'

const impactCodes = new Set(['SUBJECT_IMAGE_UNSUPPORTED', 'SUBJECT_IMAGE_AMBIGUOUS', 'SUBJECT_IMAGE_SKIPPED',
  'VIDEO_REFERENCE_COMBINATION_OMITTED', 'VIDEO_REFERENCE_UNAVAILABLE', 'SUBJECT_IMAGE_COUNT_WARNING', 'CREATIVE_REFERENCE_IMAGE_MISSING', 'NATIVE_AUDIO_OUTPUT_UNAVAILABLE'])

function impactsSubmission(issue: CanvasDiagnostic) {
  return !issue.blocks.includes('run') && impactCodes.has(issue.code)
}

function issuesFor(preview: CanvasPrecheck) {
  const issues = new Map((preview.diagnostics || []).map(issue => [JSON.stringify([issue.message, issue.target, issue.blocks]), issue]))
  const priority = (issue: CanvasDiagnostic) => issue.blocks.includes('run') ? 0 : impactsSubmission(issue) ? 1 : 2
  return [...issues.values()].sort((a, b) => priority(a) - priority(b))
}

export function RunPreviewActions({ preview, canvas, submitting, pending, disabledReason, catalog, onLocate, onSubmit, onBack, onCorrect }: {
  preview: CanvasPrecheck; canvas?: CanvasDocument; submitting: boolean; pending: boolean; disabledReason?: string; catalog?: CanvasCatalog
  onLocate: (target: Record<string, unknown>) => void
  onSubmit: () => void; onBack: () => void; onCorrect: () => void
}) {
  const uiText = useUiText()
  const card = canvas?.cards?.find(item => item.id === preview.card_id)
  const type = card?.type
  const allowed = preview.can_run && !!preview.preview_token
  const impacts = allowed ? issuesFor(preview).filter(impactsSubmission) : []
  const generate = card?.type === 'model.video' && 'video_intent' in card && card.video_intent === 'edit' ? '编辑视频' : type === 'model.video' ? (impacts.length ? '仍然生成视频' : '生成视频')
    : type === 'model.image' ? (impacts.length ? '仍然生成图片' : '生成图片') : (impacts.length ? '仍然生成文本' : '生成文本')
  const impactArea = useRef<HTMLDivElement>(null)
  const [impactsReviewed, setImpactsReviewed] = useState(false)
  const readImpacts = () => {
    const area = impactArea.current
    setImpactsReviewed(!area || area.scrollHeight - area.clientHeight - area.scrollTop <= 1)
  }
  useLayoutEffect(() => {
    const area = impactArea.current
    if (area) area.scrollTop = 0
    readImpacts()
    if (!area) return
    const observer = new ResizeObserver(readImpacts)
    observer.observe(area)
    return () => observer.disconnect()
  }, [preview, pending, submitting])
  const editIssue = !allowed && preview.diagnostics?.find(isEditCapabilityIssue)
  const risk = !pending && allowed && preview.duplicate_charge_task_id
  const action = risk ? '承担重复计费风险并另行生成' : pending && !submitting ? '核实运行请求' : allowed ? generate : editIssue ? '更换模型' : '返回修改'
  return <div className="generation-run-preview-footer">
    {pending && !submitting ? <p role="status">{uiText("运行请求结果待核实；将使用原请求身份取得回执")}</p>
      : impacts.length > 0 && <div className="generation-run-preview-impact" ref={impactArea} onScroll={event => {
        if (event.currentTarget.scrollHeight - event.currentTarget.clientHeight - event.currentTarget.scrollTop <= 1) setImpactsReviewed(true)
      }} tabIndex={impactsReviewed ? undefined : 0} aria-label={uiText("提交影响")}>
        <PreviewIssues issues={impacts} preview={preview} canvas={canvas} catalog={catalog} onLocate={onLocate} />
      </div>}
    {risk && <p role="alert">{uiText("原请求可能已收费，另行生成可能重复计费")} · {risk}</p>}
    {(allowed || pending) && disabledReason && <p role="status">{uiText(disabledReason)}</p>}
    {!pending && impacts.length > 0 && !impactsReviewed && <p role="status">{uiText("请查看全部提交影响")}</p>}
    <WorkbenchDialogActions secondary={<Button variant="quiet" onClick={onBack}>{uiText("返回画布")}</Button>}>
      <Button variant="primary" loading={submitting} disabled={((allowed || pending) && !!disabledReason) || (!pending && impacts.length > 0 && !impactsReviewed)}
        onClick={allowed || pending ? onSubmit : editIssue ? () => onLocate(editIssue.target) : onCorrect}>{uiText(action)}</Button>
    </WorkbenchDialogActions>
  </div>
}

/** The published video slots determine the previews. Use a source label only when it can be resolved unambiguously. */
function videoReferences(input: CanvasPrecheck['input'], labels: Map<string, string>) {
  const video = input.video_media
  if (!video) return []
  const media = input.media || []
  const named = (input.mapping || []).filter((item): item is NamedImageMapping => !('source' in item))
  const makeRow = (reference: MediaReference, port: string, position: number, group?: string) => {
    const matches = named.filter(item => item.input_port === port && item.purpose_position === position
      && (item.subject_name || undefined) === group && media[item.media_position - 1]?.file_id === reference.file_id)
    const bySlot = new Set(matches.map(item => media[item.media_position - 1]))
    const sameFile = media.filter(item => item.file_id === reference.file_id && item.modality === reference.media_kind)
    const output = bySlot.size === 1 ? [...bySlot][0] : sameFile.length === 1 ? sameFile[0] : undefined
    const label = output && (labels.get(sourceKey(output.source)) || output.token)
    const automatic = output && group && input.automatic_subject_images?.[output.source.card_id] === group
    return { reference, position, label, automatic }
  }
  const frames = video.frames
  return [
    ...(frames?.first ? [{ key: 'first', label: translate('首帧'), rows: [makeRow(frames.first, 'first_frame', 1)] }] : []),
    ...(frames?.last ? [{ key: 'last', label: translate('尾帧'), rows: [makeRow(frames.last, 'last_frame', 1)] }] : []),
    ...(frames?.keys?.length ? [{ key: 'keys', label: translate('关键帧'), rows: frames.keys.map((ref, index) => makeRow(ref, 'key_frame', index + 1)) }] : []),
    ...(video.base_video ? [{ key: 'base_video', label: translate('待编辑原片'), rows: [makeRow(video.base_video, 'base_video', 1)] }] : []),
    ...(video.reference_videos?.length ? [{ key: 'reference_videos', label: translate('特征参考视频'), rows: video.reference_videos.map((ref, index) => makeRow(ref, 'reference_video', index + 1)) }] : []),
    ...(video.reference_images?.length ? [{ key: 'reference_images', label: translate('普通参考图片'), rows: video.reference_images.map((ref, index) => makeRow(ref, 'reference_image', index + 1)) }] : []),
    ...(video.subjects || []).map(subject => ({ key: 'subject:' + subject.name, label: translate("主体参考") + " · " + subject.name,
      rows: (subject.media || []).map((ref, index) => makeRow(ref, ref.media_kind === 'image' ? 'subject_image' : 'subject_video', index + 1, subject.name)) })),
  ]
}

function RuntimeMedia({ reference, label }: { reference: MediaReference; label: string }) {
  const uiText = useUiText()
  const [open, setOpen] = useState(false)
  return <details className="generation-run-preview-media" onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>
      {reference.media_kind === 'image' && <MediaPreview fileId={reference.file_id} type="image" />}
      <span>{reference.media_kind === 'video' && uiText("视频") + " · "}{label}</span>
      <span className="generation-run-preview-media-expand" aria-hidden>⌄</span>
    </summary>
    {open && (reference.media_kind === 'image' ? <MediaPreview fileId={reference.file_id} type="image" /> : <PlaybackContent fileId={reference.file_id} type="video" />)}
  </details>
}

/** 仅在展开历史输入后核对原件。读取失败不能据此宣告已删除。 */
function HistoricalMedia({ reference, label }: { reference: MediaReference; label: string }) {
  const uiText = useUiText()
  const fileId = reference.file_id
  const [status, setStatus] = useState<'pending' | 'deleted' | 'available' | 'unknown'>()
  useEffect(() => {
    let active = true
    StudioFilesService.getFileDetailApiV1StudioFilesFileIdGet({ fileId }).then(({ data }) => {
      if (active) setStatus(data?.deletion_status ?? (data && !data.deleted ? 'available' : 'unknown'))
    }).catch(() => { if (active) setStatus('unknown') })
    return () => { active = false }
  }, [fileId])
  if (status === 'available') return <RuntimeMedia reference={reference} label={label} />
  const message = status === 'deleted' ? '原件已删除，请重新选择参考、预检并确认生成。'
    : status === 'pending' ? '原件正在删除' : status === 'unknown' ? '原件状态未核清' : '加载中'
  return <p role="status">{label} · {uiText(message)}</p>
}

/** 同一份已编译的素材用途用于预检和历史阅读。 */
export function RunInputReferences({ input, labels, regionLabel, historical }: {
  input: CanvasPrecheck['input']; labels?: Map<string, string>; regionLabel?: string; historical?: boolean
}) {
  const uiText = useUiText()
  const Media = historical ? HistoricalMedia : RuntimeMedia
  const sourceLabels = labels || new Map<string, string>()
  const video = videoReferences(input, sourceLabels)
  const images = input.video_media ? [] : (input.media || []).filter(output => output.modality === 'image' && output.file_id)
  return (video.length > 0 || images.length > 0) ? <section aria-label={regionLabel || uiText("本次参考")} className="generation-run-preview-input">
      <h3>{uiText("本次参考")}</h3>
      {video.map(group => <div key={group.key}>
        <h4>{group.label}</h4>
        {group.rows.map(({ reference, position, label, automatic }) => <Media key={position + reference.file_id} reference={reference}
          label={[group.rows.length > 1 ? position + ' · ' + (label || uiText("参考素材")) : label || uiText("素材 {{position}}", { position }), automatic && uiText("按角色名匹配")].filter(Boolean).join(' · ')} />)}
      </div>)}
      {images.map((output, index) => <Media key={sourceKey(output.source) + output.file_id} reference={{ file_id: output.file_id!, media_kind: 'image' }}
        label={`${index + 1} · ${sourceLabels.get(sourceKey(output.source)) || output.token || uiText("参考图片")}`} />)}
    </section> : null
}

function PreviewIssues({ issues, preview, canvas, catalog, onLocate }: {
  issues: CanvasDiagnostic[]; preview: CanvasPrecheck; canvas?: CanvasDocument; catalog?: CanvasCatalog
  onLocate: (target: Record<string, unknown>) => void
}) {
  const uiText = useUiText()
  const cards = new Map(canvas?.cards?.map(card => [card.id, card]))
  return issues.length > 0 ? <section aria-label={uiText("预检问题")}>
      {issues.map((diagnostic, index) => {
        const { target } = diagnostic
        const related = diagnosticRelatedCards(target)
        const segment = target.segment_id ?? target.reference_id
        const cardId = typeof target.card_id === 'string' ? target.card_id : typeof segment === 'string' ? preview.card_id : undefined
        const card = cardId ? cards.get(cardId) : undefined
        const fields = catalog?.cards.find(definition => definition.type === card?.type)?.fields || []
        const explicitLocation = card && !isEditCapabilityIssue(diagnostic) && diagnosticCardAction(card, target, fields)
        return <Alert key={index} showIcon type={diagnostic.blocks.includes('run') ? 'error' : 'warning'}
          message={uiText(diagnostic.message)} description={cardId && !card ? uiText("问题所指的卡片已不可用") : undefined}
          action={(explicitLocation || related.length > 0) && <Space wrap>
            {explicitLocation && <Button variant="quiet" onClick={() => onLocate(target)}>{uiText(explicitLocation === '查看卡片' ? explicitLocation : '定位问题')}</Button>}
            {related.map((id, position) => {
              const relatedCard = cards.get(id)
              const name = canvas?.display_titles?.['card:' + id] || (relatedCard && 'name' in relatedCard && relatedCard.name?.trim()) || uiText("相关卡片 {{value1}}", { value1: position + 1 })
              return cards.has(id) ? <Button key={id} variant="quiet" onClick={() => onLocate({ card_id: id, path: [] })}>{uiText("定位")} {uiText(name)}</Button>
                : <small key={id}>{name} {uiText("已不可用")}</small>
            })}
          </Space>} />
      })}
    </section> : null
}

export function RunPreview({ preview, canvas, catalog, onLocate, includeImpacts }: {
  includeImpacts?: boolean
  preview: CanvasPrecheck; canvas?: CanvasDocument; catalog?: CanvasCatalog; onLocate: (target: Record<string, unknown>) => void
}) {
  const uiText = useUiText()
  const cards = new Map(canvas?.cards?.map(card => [card.id, card]))
  const cardName = (id: string) => {
    const card = cards.get(id)
    return canvas?.display_titles?.['card:' + id] || (card && 'name' in card && card.name?.trim()) || catalog?.cards.find(definition => definition.type === card?.type)?.title
  }
  const card = cards.get(preview.card_id)
  const type = card?.type
  const editing = type === 'model.video' && card && 'video_intent' in card && card.video_intent === 'edit'
  const params = preview.model?.params || {}
  const specs = [params.ratio ?? params.target_ratio, params.resolution ?? params.resolution_profile].filter(value => typeof value === 'string' && value)
  if (type === 'model.video') {
    if (typeof params.seconds === 'number') specs.push(uiText("{{value}} 秒", { value: params.seconds }))
    specs.push(uiText(params.audio === true ? "音轨开启" : params.audio === false ? "音轨关闭" : "音轨未指定"))
  }
  if (type === 'model.image' && typeof params.count === 'number' && params.count > 0) {
    specs.push(uiText("{{value}} 份产物", { value: params.count }))
  }
  const allowed = preview.can_run && !!preview.preview_token
  const issues = issuesFor(preview)
  const labels = canvas ? referenceLabels(canvas, preview.input.used || [], preview.card_id) : new Map<string, string>()
  const mediaKinds = new Map((preview.input.used || []).map(output => [sourceKey(output.source), output.modality]))
  return <section aria-label={uiText("运行预检")} className="generation-run-preview">
    <header className="generation-run-preview-summary">
      <div><strong>{uiText(cardName(preview.card_id) || "当前生成卡")}</strong><span> · {preview.model?.name || uiText("未选择模型")}</span></div>
      <span className="generation-run-preview-status" data-allowed={allowed}>{uiText(!allowed ? "需要修改" : issues.some(impactsSubmission) ? "有提交警告" : editing ? "可编辑" : "可生成")}</span>
      {specs.length > 0 && <small>{specs.join(' · ')}</small>}
      {!!preview.reused_results?.length && <small>{uiText("复用 {{count}} 项结果", { count: preview.reused_results.length })}</small>}
    </header>
    {preview.input.prompt_basis_status?.filter(item => item.changed).map(item =>
      <p key={item.card_id}>{uiText(item.missing ? '创作依据缺失' : '创作依据已变化')} · {cardName(item.card_id) || item.card_id}</p>)}
    <PreviewIssues issues={allowed && !includeImpacts ? issues.filter(issue => !impactsSubmission(issue)) : issues} preview={preview} canvas={canvas} catalog={catalog} onLocate={onLocate} />
    <RunInputReferences input={preview.input} labels={labels} />
    {(preview.input.text || preview.input.mapping?.length) ? <section aria-label={uiText("提交明细")} className="generation-run-preview-input">
      <h3>{uiText("提交明细")}</h3>
      {!!preview.input.text && <h4>{uiText("实际提交文本")}</h4>}
      {!!preview.input.text && <section aria-label={uiText("实际提交文本")} className="generation-run-preview-input">
      <CanvasTextPreview text={preview.input.text} label={uiText("实际提交文本")} lines={3} />
    </section>}
    {!!preview.input.mapping?.length && <details><summary>{uiText("引用与实际媒体映射")}</summary>
      <section aria-label={uiText("引用与实际媒体映射")}>
        {preview.input.mapping.map((item, index) => 'source' in item
          ? <p key={index}>{item.token}{labels.get(sourceKey(item.source)) && labels.get(sourceKey(item.source)) !== item.token && ` · ${labels.get(sourceKey(item.source))}`} → {item.media_position
            ? `${mediaKinds.get(sourceKey(item.source)) || 'media'} ${item.media_position}` : uiText("文本输入")}</p>
          : <p key={index}>{item.name} → {uiText("参考图片")} {item.media_position}{item.subject_name && ` · ${item.subject_name}`}</p>)}
      </section>
    </details>}
    </section> : null}
    <details><summary>{uiText("技术明细")}</summary>
      <p>revision {preview.revision}</p>
      <pre>{JSON.stringify({ execution_nodes: preview.execution_nodes, reused_results: preview.reused_results,
        model: preview.model, video_media: preview.input.video_media, mapping: preview.input.mapping, diagnostics: preview.diagnostics }, null, 2)}</pre>
    </details>
  </section>
}
