import { MediaPreview, PlaybackContent } from './MediaContentEditor'
import { useUiText } from '../../../uiText'
import type { ReactNode } from 'react'
import type { CanvasCheckBasis, CanvasCheckContent, CanvasCheckMaterial, CanvasCheckItem, CanvasCheckReportRead, ModelRead } from '../../../services/generated'
import { CheckRepairs } from './CheckRepairs'
import type { RepairContext } from './CheckRepairs'
import { HistoricalCheckProduct, ReportMedia } from './HistoricalCheckProduct'
import { CanvasTextPreview } from '../../../components/workbench/CanvasTextPreview'
import './checkCard.css'

const executionStates = { queued: '排队中', running: '检查中', succeeded: '已完成', failed: '执行失败', cancelled: '已取消' }
const videoPhases = { before: '前态', during: '过程', after: '后态' }
const outcomes = { conforming: '符合', nonconforming: '明确问题', risk: '风险建议', indeterminate: '无法判断' }
const parameterLabels: Record<string, string> = {
  seconds: '时长（秒）', ratio: '画幅', target_ratio: '画幅', count: '数量', seed: '种子', resolution_profile: '分辨率',
}

export function StandardScope({ item }: { item: CanvasCheckItem }) {
  const uiText = useUiText()
  const standard = item.standard
  if (!standard) return null
  return <p>{uiText(standard.stage === 'pre' ? '生成前' : standard.stage === 'post' ? '生成后' : '生成前后')}
    {standard.scope && <> · {uiText("适用范围")} {standard.scope}</>}
    {standard.source && <> · {uiText("来源")} {standard.source}</>}</p>
}

export function VideoAudioBasis({ basis }: { basis: CanvasCheckBasis }) {
  const uiText = useUiText()
  const { native_audio_output: supported, audio } = basis.parameters
  if (supported === undefined) return null
  return <p>{uiText("原生声音输出：")}{uiText(supported === null ? '未声明' : supported ? '支持' : '不支持')}
    {' · '}{uiText("生成请求")}{' '}{uiText(audio === null || audio === undefined ? '音轨未指定' : audio ? '音轨开启' : '音轨关闭')}
    {' · '}{uiText("音轨和声画同步未核验")}</p>
}

export function BasisDetails({ basis, label }: { basis: CanvasCheckBasis; label: string }) {
  const uiText = useUiText()
  return <details className="generation-check-basis"><summary>{label}</summary>
    <p>{uiText("生成目标")} {basis.target_card_id} {uiText("· 修订")} {basis.revision}{basis.model_id && uiText(" · 模型 {{model_id}}", { model_id: basis.model_id })}</p>
    <VideoAudioBasis basis={basis} />
    <dl>{Object.entries(basis.parameters).filter(([key, value]) => value !== null && !('native_audio_output' in basis.parameters && ['native_audio_output', 'audio'].includes(key))).map(([key, value]) =>
      <div key={key}><dt>{uiText(parameterLabels[key] || key)}</dt><dd>{String(value)}</dd></div>)}</dl>
    {basis.capability && <p>{uiText("已接入输入：")}{basis.capability.input_ports.join('、') || uiText("无")}</p>}
    <section aria-label={uiText("实际提交文本")}><CanvasTextPreview text={basis.input.text || uiText("尚未填写生成文本")} label={uiText("实际提交文本")} /></section>
    <p>{uiText("已采用来源：")}{basis.input.used?.map(item => item.source.card_id).join('、') || uiText("无")}</p>
    {!!basis.input.mapping?.length && <ul aria-label={uiText("实际参考素材及用途")}>{basis.input.mapping.map((item, index) =>
      <li key={index}>{'source' in item ? `${item.source.card_id} · ${item.media_position === null ? '文本' : `素材 ${item.media_position}`}`
        : uiText("{{value1}} · {{value2}} · 素材 {{media_position}}", { value1: item.name || item.object_id, value2: item.input_port || '参考图片', media_position: item.media_position })}</li>)}</ul>}
    {basis.input.video_media && <details><summary>{uiText("实际视频素材用途")}</summary><pre>{JSON.stringify(basis.input.video_media, null, 2)}</pre></details>}
    {!!basis.input.diagnostics?.length && <ul aria-label={uiText("默认技术诊断")}>{basis.input.diagnostics.map((issue, index) =>
      <li key={index}>{issue.message}</li>)}</ul>}
  </details>
}

export function CheckReportDetails({ report, notes, applicability, repairContext, itemId, models, showContext = !itemId, sourceAction, active }: {
  itemId?: string
  models?: ModelRead[]
  report: CanvasCheckReportRead
  notes?: Record<string, string>
  applicability?: (item: CanvasCheckItem | undefined) => string
  repairContext?: RepairContext
  showContext?: boolean
  sourceAction?: (item: CanvasCheckItem) => ReactNode
  active?: boolean
}) {
  const uiText = useUiText()
  const materials = [report.product, report.content, ...(report.joint_products ?? []), ...(report.materials ?? [])]
  const annotated = [...new Set(materials.map(item => item?.file_id).filter((id): id is string => !!id && !!notes?.[id]))]
  const selected = itemId && report.items.find(item => item.id === itemId)
  const standards = report.items.filter(item => item.standard)
  const uncovered = standards.filter(item => !report.results.some(result => result.item_id === item.id && result.outcome !== 'indeterminate'))
  return <>
    {showContext && <p>{report.scope === 'item' ? uiText("单项检查") : uiText("整卡检查")} {uiText("· 本轮已有")} {report.results.length} {uiText("项结论")}
      {report.enabled_item_ids !== null && report.enabled_item_ids !== undefined && uiText(" · 执行时启用 {{length}} 项", { length: report.enabled_item_ids.length })}
      {report.check_model_id && uiText(" · 检查模型 {{value1}}", { value1: models?.find(model => model.id === report.check_model_id)?.name || report.check_model_id })}</p>}
    {showContext && !!report.executions?.length && <small>{uiText('费用未知')}</small>}
    {showContext && annotated.map(id => <p key={id} style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
      {uiText('素材备注')} · {id} <span>{notes?.[id]}</span>
    </p>)}
    {showContext && standards.length > 0 && <p>{uiText("必须")} {standards.filter(item => item.standard?.importance !== 'advisory').length}
      {' · '}{uiText("建议")} {standards.filter(item => item.standard?.importance === 'advisory').length}
      {' · '}{uiText("尚无明确判断")} {uncovered.length}</p>}
    {report.recheck && <details>
      <summary>{uiText("原报告复核 ·")} {report.recheck.report_id}</summary>
      <p>{uiText("原结论")} {uiText(outcomes[report.recheck.original_result.outcome])} · {report.recheck.original_result.message}</p>
      <p>{uiText("本次复核说明")} {report.recheck.clarification}</p>
    </details>}
    {showContext && report.automatic && <p>{uiText("完整交付后自动检查")}</p>}
    {showContext && (report.joint_products?.length ? <ol aria-label={uiText("接缝顺序")}>
      {report.joint_products.map((product, index) => <li key={index}>
        {index + 1} · {product.source.card_id}
        {'run_id' in product ? <> · {product.run_id.slice(0, 8)}
          <HistoricalCheckProduct product={product} active={active} /></>
          : <FixedContent content={{ ...product, modality: "video", card_id: product.source.card_id }} active={active} />}
      </li>)}
    </ol> : report.product && <HistoricalCheckProduct product={report.product} active={active} />)}
    {showContext && selected && !report.results.some(result => result.item_id === selected.id) && <>
      <p>{selected.label !== '专业审看' && uiText("本报告要求 ·")} {uiText(selected.label)} · {selected.requirement}</p>{sourceAction?.(selected)}
    </>}
    {!!report.executions?.length && <ul aria-label={uiText("模型检查执行状态")}>
      {report.executions.filter(execution => !itemId || execution.item_id === itemId).map(execution => {
        const item = report.items.find(row => row.id === execution.item_id)
        return <li key={execution.item_id}>
          {item && <span>{item.label} · </span>}
          <span role="status">{execution.status === 'running' && execution.cancel_requested
            ? uiText("已请求取消，等待执行结束") : uiText(executionStates[execution.status])}</span>
          {!!report.joint_products?.length && item && <p>{item.requirement}</p>}
          {execution.reason && ` · ${execution.reason}`}
          {!selected && item && !report.results.some(result => result.item_id === item.id) && sourceAction?.(item)}
        </li>
      })}
    </ul>}
    {report.results.filter(result => !itemId || result.item_id === itemId).map(result => {
      const item = report.items.find(row => row.id === result.item_id)
      const status = applicability?.(item)
      return <article key={result.item_id}><strong>{uiText(outcomes[result.outcome])}</strong>
        {report.product && <p>{uiText("此结论仅适用于固定历史产物")}</p>}
        {status && <p role="status">{uiText(status)}</p>}
        {item && <><p>{item.label !== '专业审看' && uiText("本报告要求 ·")} {uiText(item.label)} · {item.requirement}</p><details><summary>{uiText("历史来源身份")}</summary><p>{item.source.card_id} / {item.field_id}</p></details>{sourceAction?.(item)}</>}
        {item?.scope_editable && item.scope_note && <p>{uiText("本轮检查范围：")}{item.scope_note}</p>}
        {item?.standard && <StandardScope item={item} />}
        <p>{result.message}</p>
        {result.suggestion && <p>{result.suggestion}</p>}
        {!!result.text_evidence?.length && <ul aria-label={uiText("要求证据")}>
          {result.text_evidence.map(evidence => <li key={`${evidence.source.card_id}:${evidence.field_id}`}>
            <details><summary>{uiText("证据来源")}</summary><p>{evidence.source.card_id} / {evidence.field_id}</p></details>
            <blockquote>{evidence.excerpt}</blockquote>
          </li>)}
        </ul>}
        {result.submitted_excerpt && <blockquote aria-label={report.product || report.content ? uiText("产物片段") : uiText("提交片段")}>{result.submitted_excerpt}</blockquote>}
        {!!result.observed_media?.length && <ul aria-label={uiText("本轮观察素材")}>
          {result.observed_media.map((media, index) => <li key={index}>
            {report.materials?.filter(row => row.file_id)[index]?.token}{' '}
            {media.video_range ? uiText("提交视频区间 {{start_ms}}–{{end_ms}} 毫秒 · 请求 {{sampling_fps}} 帧/秒", { start_ms: media.video_range.start_ms, end_ms: media.video_range.end_ms, sampling_fps: media.video_range.sampling_fps })
              : media.frame_at_ms !== null && media.frame_at_ms !== undefined ? uiText("视频静帧 {{frame_at_ms}} 毫秒", { frame_at_ms: media.frame_at_ms })
                : media.modality === 'image' ? uiText("已读取图片") : uiText("已读取视频")} · {media.file_id}
            {media.evidence_range && <p>{uiText("模型估计证据区间")} {media.evidence_range.start_ms}–{media.evidence_range.end_ms} {uiText("毫秒")}</p>}
            {media.description && <span> · {media.description}</span>}
            {!!media.moments?.length && <ol aria-label={uiText("模型估计的可见时刻")}>
              {media.moments.map(moment => <li key={moment.phase}>
                {uiText(videoPhases[moment.phase])} · {moment.at_ms} {uiText("毫秒 ·")} {moment.description}
              </li>)}
            </ol>}
          </li>)}
        </ul>}
        <small>{result.boundary}</small>
        {result.outcome !== 'conforming' && <CheckRepairs key={`repairs-${report.id}`} report={report} itemId={result.item_id} repairContext={repairContext} />}
      </article>
    })}
    {!!report.omitted?.length && <ul aria-label={uiText("本轮未执行")}>
      {report.omitted.filter(item => !itemId || item.item_id === itemId).map(item => <li key={item.item_id}>{item.label} · {item.source_card_id} · {report.items.find(entry => entry.id === item.item_id)?.requirement} {item.reason}</li>)}
    </ul>}
    {showContext && !!report.materials?.length && <MaterialList materials={report.materials} active={active} />}
    {showContext && report.content && <details>
      <summary>{uiText("本报告固定依据")} · {report.content.card_id}</summary>
      <FixedContent content={report.content} active={active} />
    </details>}
    {showContext && !report.content && !report.materials?.length && !report.joint_products?.length && <BasisDetails basis={report.basis} label={uiText("本报告固定依据")} />}
  </>
}

export function FixedContent({ content, active }: { content: CanvasCheckContent; active?: boolean }) {
  const uiText = useUiText()
  if (!content.file_id) return <CanvasTextPreview text={content.text || ''} label={uiText("文本内容卡")} />
  return <div>
    <p>{content.file_id}</p>
    {active && <ReportMedia key={content.file_id} fileId={content.file_id}>{content.modality === 'video'
      ? <PlaybackContent key={content.file_id} fileId={content.file_id} type="video" />
      : <MediaPreview key={content.file_id} fileId={content.file_id} type="image" />}</ReportMedia>}
  </div>
}

export function MaterialList({ materials, active }: { materials: CanvasCheckMaterial[]; active?: boolean }) {
  const t = useUiText()
  return <ol aria-label={t("对照材料")}>{materials.map(row => <li key={row.token}>
    <details>
      <summary>{row.token} · {row.source.card_id} · {t("位置 {{position}}", { position: row.source.position + 1 })}
        {row.result_set_id && <> · {row.result_set_id.slice(0, 8)}</>}
        {row.duration_ms && <> · {row.duration_ms} {t("毫秒")}</>}
      </summary>
      <FixedContent content={{ ...row, card_id: row.source.card_id }} active={active} />
    </details>
  </li>)}</ol>
}
